import { isActivityIssueKey } from "../domain/records.ts";
import type { RecordStore } from "../storage/memory.ts";

export async function issueActivity(
  store: RecordStore,
  issueKey: unknown,
  mayView: (issueKey: string) => Promise<boolean>,
) {
  if (!isActivityIssueKey(issueKey) || !(await mayView(issueKey))) {
    return { error: "JeeraGuard could not load activity for this issue." };
  }
  const events = await store.recentIssueActivity(issueKey);
  const ids = new Set(events.map((event) => event.agentId));
  const agents = await Promise.all([...ids].map((id) => store.getAgent(id)));
  const names = new Map(agents.flatMap((agent) => agent ? [[agent.id, agent.name]] : []));
  return {
    events: events.filter((event) => names.has(event.agentId))
      .map(({ id, ts, agentId, tool, outcome, injectionFlagged }) => ({
        id, ts, agent: names.get(agentId), tool, outcome, injectionFlagged,
      })),
  };
}
