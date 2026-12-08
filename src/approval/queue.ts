import type { Json, PendingAction } from "../domain/records.ts";
import { completedWriteAfter, executeAllowed, executedIssueKey, readBefore, targetOf, type IssueTypeRef, type JiraWork, type ToolCall } from "../gate/handle.ts";
import { decide } from "../policy/decide.ts";
import type { RecordStore } from "../storage/memory.ts";

export type QueueRow = {
  id: string;
  agentId: string;
  agentName: string;
  issueKey: string | null;
  project: string | null;
  tool: string;
  diff: PendingAction["diff"];
  status: "pending" | "claimed" | "uncertain";
};

export type DecisionResult = { ok: true } | { ok: false; reason: string };

const NOT_WAITING = "That action is not waiting for approval.";
const ISSUE_GONE = "That issue is no longer available.";
const ISSUE_CHANGED = "The issue changed since this action was requested.";

export async function listApprovalQueue(store: RecordStore): Promise<QueueRow[]> {
  const actions = await store.listPending();
  const rows: QueueRow[] = [];
  for (const action of actions) {
    if (action.status !== "pending" && action.status !== "claimed" && action.status !== "uncertain") {
      continue;
    }
    const agent = await store.getAgent(action.agentId);
    rows.push({
      id: action.id,
      agentId: action.agentId,
      agentName: agent?.name ?? "unknown",
      issueKey: action.issueKey,
      project: actionProject(action),
      tool: action.tool,
      diff: action.diff,
      status: action.status,
    });
  }
  return rows;
}

export async function approvePending(
  store: RecordStore,
  jira: JiraWork,
  actionId: string,
  decidedBy: string,
): Promise<DecisionResult> {
  const pending = await store.getPending(actionId);
  if (pending?.status !== "pending") {
    return { ok: false, reason: NOT_WAITING };
  }
  return store.withAgentLock(pending.agentId, async () => {
    const action = await store.claimPending(actionId);
    return action ? approveClaimed(store, jira, action, decidedBy) : { ok: false, reason: NOT_WAITING };
  });
}

async function approveClaimed(
  store: RecordStore,
  jira: JiraWork,
  action: PendingAction,
  decidedBy: string,
): Promise<DecisionResult> {
  const call = callFrom(action);
  const agent = await store.getAgent(action.agentId);
  const policy = agent ? await store.getPolicy(agent.policy_id) : null;
  const storedBefore = snapshot(action.args.before);
  if (!call || agent?.status !== "active" || !policy || decide(policy, targetOf(call)).kind === "deny") {
    await store.finishPending(action.id, "rejected", decidedBy);
    await store.appendAudit(audit(action, "rejected", "policy_changed", storedBefore, null));
    return { ok: false, reason: "The agent's current policy no longer permits this write." };
  }
  if (storedBefore) {
    let current: Record<string, Json> | null;
    try {
      current = await readBefore(jira, call);
    } catch {
      await store.finishPending(action.id, "rejected", decidedBy);
      return { ok: false, reason: ISSUE_GONE };
    }
    if (JSON.stringify(current) !== JSON.stringify(storedBefore)) {
      await store.finishPending(action.id, "rejected", decidedBy);
      return { ok: false, reason: ISSUE_CHANGED };
    }
  } else if ("issueKey" in call) {
    try {
      await jira.getIssue(call.issueKey, ["summary"]);
    } catch {
      await store.finishPending(action.id, "rejected", decidedBy);
      return { ok: false, reason: ISSUE_GONE };
    }
  }
  let createdKey: string | null = null;
  let after = afterFrom(action);
  try {
    const result = await executeAllowed(call, agent, policy, jira);
    if (call.tool === "jira_create_issue") createdKey = executedIssueKey(result);
    after = completedWriteAfter(result, after);
  } catch {
    await store.finishPending(action.id, "uncertain", decidedBy);
    await store.appendAudit(audit(action, "uncertain", "uncertain", storedBefore, afterFrom(action)));
    return { ok: false, reason: "The write did not finish. Jira may already have changed." };
  }
  const completion = audit(action, "approved", null, storedBefore, after, createdKey);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      if (await store.completeApproval(action.id, decidedBy, completion)) return { ok: true };
      break;
    } catch {
      console.error("Approval completion storage failed", action.id);
    }
  }
  try {
    if (await store.finishPending(action.id, "uncertain", decidedBy)) {
      await store.appendAudit({ ...completion, outcome: "uncertain", reason: "completion_failed" });
    }
  } catch {
    console.error("Approval recovery storage failed", action.id);
  }
  return { ok: false, reason: "Jira applied this write, but JeeraGuard could not confirm the completion audit. Check Jira and the audit log." };
}

export async function rejectPending(
  store: RecordStore,
  actionId: string,
  decidedBy: string,
): Promise<DecisionResult> {
  const action = await store.claimPending(actionId);
  if (!action) {
    return { ok: false, reason: NOT_WAITING };
  }
  const finished = await store.finishPending(action.id, "rejected", decidedBy);
  if (!finished) {
    return { ok: false, reason: NOT_WAITING };
  }
  await store.appendAudit(audit(action, "rejected", null, snapshot(action.args.before), null));
  return { ok: true };
}

function callFrom(action: PendingAction): ToolCall | null {
  const args = action.args;
  if (action.tool === "jira_create_issue") {
    const { project, summary, description } = args;
    const issueType = storedIssueType(args.issueType);
    if (typeof project === "string" && issueType && typeof summary === "string" &&
        (description === undefined || typeof description === "string")) {
      return { tool: action.tool, project, issueType, summary, description };
    }
    return null;
  }
  if (!action.issueKey) {
    return null;
  }
  switch (action.tool) {
    case "jira_add_comment":
      return typeof args.body === "string"
        ? { tool: "jira_add_comment", issueKey: action.issueKey, body: args.body }
        : null;
    case "jira_transition_issue":
      if (typeof args.transitionId === "string") {
        return { tool: "jira_transition_issue", issueKey: action.issueKey, target: { transitionId: args.transitionId } };
      }
      if (typeof args.toStatus === "string") {
        return { tool: "jira_transition_issue", issueKey: action.issueKey, target: { toStatus: args.toStatus } };
      }
      return null;
    case "jira_assign_issue":
      if (typeof args.accountId === "string" || args.accountId === null) {
        return { tool: "jira_assign_issue", issueKey: action.issueKey, accountId: args.accountId };
      }
      return null;
    case "jira_update_fields":
      if (args.fields && typeof args.fields === "object" && !Array.isArray(args.fields)) {
        return { tool: "jira_update_fields", issueKey: action.issueKey, fields: args.fields };
      }
      return null;
    default:
      return null;
  }
}

function storedIssueType(value: Json | undefined): IssueTypeRef | null {
  if (typeof value === "string") return /^\d+$/.test(value) ? { id: value } : { name: value };
  const ref = snapshot(value);
  if (typeof ref?.name === "string" && ref.id === undefined) return { name: ref.name };
  if (typeof ref?.id === "string" && ref.name === undefined && /^\d+$/.test(ref.id)) return { id: ref.id };
  return null;
}

function snapshot(value: Json | undefined): Record<string, Json> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value;
}

function afterFrom(action: PendingAction): Record<string, Json> {
  const after: Record<string, Json> = {};
  for (const entry of action.diff) {
    after[entry.field] = entry.after;
  }
  return after;
}

function audit(
  action: PendingAction,
  outcome: "approved" | "rejected" | "uncertain",
  reason: string | null,
  before: Record<string, Json> | null,
  after: Record<string, Json> | null,
  createdKey: string | null = null,
) {
  return {
    agentId: action.agentId,
    tool: action.tool,
    issueKey: createdKey ?? action.issueKey,
    project: actionProject(action),
    outcome,
    reason,
    before,
    after,
    injectionFlagged: false,
    requestId: action.id,
  };
}

function actionProject(action: PendingAction): string | null {
  if (action.tool === "jira_create_issue" && typeof action.args.project === "string") {
    return action.args.project;
  }
  return action.issueKey?.match(/^([A-Z][A-Z0-9_]+)-\d+$/)?.[1] ?? null;
}
