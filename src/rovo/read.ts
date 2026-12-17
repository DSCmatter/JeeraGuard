import { randomUUID } from "node:crypto";
import { DEFAULT_ISSUE_FIELDS, handleMcp, type GateDeps } from "../gate/handle.ts";

// The token is supplied only by server-side configuration, never by the model.
export async function rovoReadIssue(
  input: unknown,
  configuredToken: string | undefined,
  accountId: string | undefined,
  deps: GateDeps,
  canReadAsUser: (issueKey: string) => Promise<boolean>,
): Promise<unknown> {
  if (!configuredToken || !accountId) {
    try {
      await deps.store.appendAudit({
        agentId: "unknown",
        tool: "jira_get_issue",
        issueKey: null,
        project: null,
        outcome: "denied",
        reason: !configuredToken ? "Rovo agent token missing" : "Rovo user identity missing",
        before: null,
        after: null,
        injectionFlagged: false,
        requestId: `rovo:${randomUUID()}`,
      });
    } catch {
      return { status: "error", message: "JeeraGuard could not process this request." };
    }
    return { status: "denied", message: "JeeraGuard is not configured for this request." };
  }
  const issueKey = typeof input === "object" && input !== null && "issueKey" in input
    ? (input as { issueKey?: unknown }).issueKey : undefined;
  // The JeeraGuard policy and validation run before this wrapper calls Jira.
  const jira = {
    ...deps.jira,
    async getIssue(key: string, fields: string[]) {
      if (!(await canReadAsUser(key))) throw new Error("Issue unavailable");
      return deps.jira.getIssue(key, fields);
    },
  };
  try {
    const response = await handleMcp({
      method: "POST",
      headers: { authorization: [`Bearer ${configuredToken}`] },
      body: JSON.stringify({ jsonrpc: "2.0", id: `rovo:${randomUUID()}`, method: "tools/call",
        params: { name: "jira_get_issue", arguments: { issueKey, fields: [...DEFAULT_ISSUE_FIELDS, "comment"] } } }),
    }, { ...deps, jira });
    const payload = JSON.parse(response.body) as { result?: { structuredContent?: unknown }; error?: unknown };
    return payload.result?.structuredContent ?? { status: "denied", message: "JeeraGuard could not process this request." };
  } catch {
    return { status: "error", message: "JeeraGuard could not process this request." };
  }
}
