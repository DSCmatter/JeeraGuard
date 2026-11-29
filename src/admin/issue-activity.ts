import { RECENT_AUDIT_LIMIT, type RecordStore } from "../storage/memory.ts";

export async function issueActivity(
  store: RecordStore,
  issueKey: unknown,
  mayView: (issueKey: string) => Promise<boolean>,
) {
  if (typeof issueKey !== "string" || !/^[A-Z][A-Z0-9_]+-\d+$/.test(issueKey) || !(await mayView(issueKey))) {
    return { error: "JiraGuard could not load activity for this issue." };
  }
  const events = await store.listAudits({ issueKey });
  const agents = await store.listAgents();
  const names = new Map(agents.map((agent) => [agent.id, agent.name]));
  return {
    events: events.filter((event) => names.has(event.agentId))
      .sort((left, right) => right.ts.localeCompare(left.ts))
      .slice(0, RECENT_AUDIT_LIMIT)
      .map(({ id, ts, agentId, tool, outcome, injectionFlagged }) => ({
        id, ts, agent: names.get(agentId), tool, outcome, injectionFlagged,
      })),
  };
}
