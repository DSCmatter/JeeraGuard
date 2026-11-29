import { isDeepStrictEqual } from "node:util";
import type { AuditEvent, Json, NewAudit } from "../domain/records.ts";
import type { JiraWork } from "../gate/handle.ts";
import type { RecordStore } from "../storage/memory.ts";

type Change = {
  issueKey: string;
  before: Record<string, Json>;
  after: Record<string, Json>;
};

function changeFrom(event: AuditEvent): Change | null {
  const { issueKey, outcome, tool, before, after } = event;
  if (!issueKey || !before || !after || (outcome !== "allowed" && outcome !== "approved")) {
    return null;
  }
  if (tool === "jira_update_fields") {
    const fields = Object.keys(after);
    if (fields.length && fields.every((field) => Object.hasOwn(before, field)) &&
        fields.length === Object.keys(before).length && !isDeepStrictEqual(before, after)) {
      return { issueKey, before, after };
    }
  }
  if (tool === "jira_assign_issue" && isAccountId(before.accountId) && isAccountId(after.accountId) &&
      before.accountId !== after.accountId) {
    return { issueKey, before: { accountId: before.accountId }, after: { accountId: after.accountId } };
  }
  if (tool === "jira_transition_issue") {
    const status = after.status ?? after.toStatus;
    if (typeof before.status === "string" && typeof status === "string" && before.status !== status) {
      return { issueKey, before: { status: before.status }, after: { status } };
    }
  }
  return null;
}

function isAccountId(value: Json | undefined): value is string | null {
  return value === null || typeof value === "string";
}

export function canRevert(event: AuditEvent): boolean {
  return changeFrom(event) !== null;
}

export async function revertAudit(
  store: RecordStore,
  jira: JiraWork,
  id: string,
  actor: string,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const event = await store.getAudit(id);
  const change = event && changeFrom(event);
  if (!event || !change) {
    return { ok: false, reason: "This audit row has no reversible field change." };
  }
  if (!(await store.claimRevert(event.id, actor))) {
    return { ok: false, reason: "JiraGuard already started a revert for this audit row. Check Jira and the audit log." };
  }
  const { before, after, issueKey } = change;
  let restore: (() => Promise<unknown>) | undefined;
  let current: Record<string, Json>;
  try {
    if (event.tool === "jira_assign_issue" && isAccountId(before.accountId)) {
      const accountId = before.accountId;
      const issue = await jira.getIssue(issueKey, ["assignee"]);
      const assignee = issue.fields.assignee;
      current = assignee === null ? { accountId: null } : { accountId: property(assignee, "accountId") };
      restore = () => jira.assign(issueKey, accountId);
    } else if (event.tool === "jira_transition_issue" && typeof before.status === "string") {
      const transitions = await jira.listTransitions(issueKey);
      const transition = transitions.find((choice) => choice.to === before.status);
      const issue = await jira.getIssue(issueKey, ["status"]);
      current = { status: property(issue.fields.status, "name") };
      if (transition) {
        restore = () => jira.transition(issueKey, { transitionId: transition.id });
      }
    } else {
      const names = Object.keys(after);
      const issue = await jira.getIssue(issueKey, names);
      current = Object.fromEntries(names.filter((name) => Object.hasOwn(issue.fields, name))
        .map((name) => [name, issue.fields[name]]));
      restore = () => jira.updateFields(issueKey, before);
    }
  } catch {
    await store.releaseRevert(event.id);
    return { ok: false, reason: "JiraGuard could not check the current Jira values." };
  }
  if (!isDeepStrictEqual(current, after)) {
    await store.releaseRevert(event.id);
    return { ok: false, reason: "Jira changed after this audit event. The current values differ from the recorded values." };
  }
  if (!restore) {
    await store.releaseRevert(event.id);
    return { ok: false, reason: "Jira has no available transition back to the previous status." };
  }
  const audit: NewAudit = {
    agentId: event.agentId,
    tool: event.tool,
    issueKey,
    project: event.project,
    outcome: "reverted",
    reason: null,
    before: after,
    after: before,
    injectionFlagged: false,
    requestId: event.id,
  };
  let outcome: "reverted" | "uncertain" = "reverted";
  try {
    await restore();
  } catch {
    outcome = "uncertain";
  }
  try {
    await store.appendAudit(outcome === "reverted" ? audit : { ...audit, outcome, reason: "revert_write_uncertain" });
  } catch {
    console.error("Revert audit append failed", event.id);
    return { ok: false, reason: "Jira may have changed. JiraGuard could not confirm the audit entry." };
  }
  return outcome === "reverted"
    ? { ok: true }
    : { ok: false, reason: "JiraGuard could not confirm the revert. Check the issue before making another change." };
}

function property(value: Json | undefined, key: string): Json {
  if (value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, key)) {
    return value[key];
  }
  return {};
}
