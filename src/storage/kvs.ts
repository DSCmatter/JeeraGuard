import { createHash, randomBytes } from "node:crypto";
import { consumeWindow, type RateWindow } from "../policy/rate-limit.ts";
import {
  injectionCodesFrom,
  isActivityIssueKey,
  issueActivityEvent,
  type AgentRecord,
  type AuditEvent,
  type IssueActivityEvent,
  type NewAudit,
  type NewPending,
  type PendingAction,
  type PolicyRecord,
} from "../domain/records.ts";
import {
  auditMatches,
  keepRecent,
  type AuditQuery,
  type RecordStore,
} from "./memory.ts";

export type KeyValue = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  setAtomically(entries: Array<{ key: string; value: unknown }>): Promise<void>;
  create(key: string, value: unknown): Promise<boolean>;
  delete(key: string): Promise<void>;
  acquireLock(key: string, owner: string, ttlMs: number): Promise<boolean>;
  releaseLock(key: string, owner: string): Promise<void>;
  list(prefix: string): Promise<Array<{ key: string; value: unknown }>>;
  firstPage(prefix: string, limit: number): Promise<{ rows: Array<{ key: string; value: unknown }>; hasMore: boolean }>;
};

const AGENTS = "index:agents";
const POLICIES = "index:policies";
const RECENT = "index:audit-recent";
const ISSUE_ACTIVITY_BACKFILLED = "migration:issue-activity:v1";
const AUDIT_ID_PREFIX = "audit:evt_";
const AUDIT_ID_DIGITS = "0123456789abcdef";
const BACKFILL_BATCH_SIZE = 20;
const BACKFILL_BATCHES_PER_RUN = 8;
// The lease outlasts Forge's 55-second web trigger runtime.
const LOCK_TTL_MS = 60_000;
const LOCK_WAIT_MS = 12_000;
const LOCK_PAUSE_MS = 50;

export function createKvsStore(kv: KeyValue): RecordStore & { backfillIssueActivity(): Promise<void> } {
  function withAgentLock<T>(id: string, run: () => Promise<T>): Promise<T> {
    return withLock(kv, `lock:agent:${id}`, run);
  }

  return {
    withAgentLock,
    async putAgent(agent) {
      await writeAgent(kv, agent);
    },
    async patchAgent(id, patch) {
      return withAgentLock(id, async () => {
        const found = await readRecord<AgentRecord>(kv, agentKey(id));
        if (!found) {
          return null;
        }
        const next = { ...found, ...patch };
        await writeAgent(kv, next);
        return next;
      });
    },
    async getAgent(id) {
      return readRecord<AgentRecord>(kv, agentKey(id));
    },
    async listAgents() {
      return readAll<AgentRecord>(kv, AGENTS, agentKey);
    },
    async getAgentByHash(tokenHash) {
      const id = await kv.get(hashKey(tokenHash));
      if (typeof id !== "string") {
        return null;
      }
      return readRecord<AgentRecord>(kv, agentKey(id));
    },
    async createPolicy(input) {
      const policy: PolicyRecord = { id: newId("pol"), ...input };
      await kv.set(policyKey(policy.id), policy);
      await addId(kv, POLICIES, policy.id);
      return policy;
    },
    async getPolicy(id) {
      return readRecord<PolicyRecord>(kv, policyKey(id));
    },
    async listPolicies() {
      return readAll<PolicyRecord>(kv, POLICIES, policyKey);
    },
    async appendAudit(input) {
      const event = auditFrom(input);
      await kv.set(auditKey(event.id), event);
      await noteIssueActivity(kv, event);
      await noteRecent(kv, event);
      return event;
    },
    async consumeRateLimit(agentId, kind, limit, seconds) {
      const key = `rate:${agentId}:${kind}`;
      return withLock(kv, `lock:${key}`, async () => {
        const previous = await readRecord<RateWindow>(kv, key);
        const { next, retrySeconds } = consumeWindow(previous, limit, seconds, Date.now());
        if (next !== previous) {
          await kv.set(key, next);
        }
        return retrySeconds;
      });
    },
    async listAudits(query) {
      const rows = await kv.list("audit:");
      const records: AuditEvent[] = [];
      for (const row of rows) {
        const event = asAudit(row.value);
        if (event && matchesAudit(event, query)) {
          records.push(event);
        }
      }
      return records;
    },
    async recentAudits() {
      const ids = await readRecent(kv);
      const records: AuditEvent[] = [];
      for (const id of ids) {
        const event = await readRecord<AuditEvent>(kv, auditKey(id));
        if (event) {
          records.push(withInjectionCodes(event));
        }
      }
      return records;
    },
    async recentIssueActivity(issueKey) {
      return readIssueActivity(kv, issueActivityKey(issueKey));
    },
    async backfillIssueActivity() {
      if (await kv.get(ISSUE_ACTIVITY_BACKFILLED) === true) return;
      await withLock(kv, `lock:${ISSUE_ACTIVITY_BACKFILLED}`, async () => {
        const saved = await kv.get(ISSUE_ACTIVITY_BACKFILLED);
        if (saved === true) return;
        const prefixes = Array.isArray(saved) ? [...saved.filter(isAuditPrefix)] : [AUDIT_ID_PREFIX];
        for (let batch = 0; batch < BACKFILL_BATCHES_PER_RUN; batch += 1) {
          const prefix = prefixes.pop();
          if (!prefix) break;
          const { rows, hasMore } = await kv.firstPage(prefix, BACKFILL_BATCH_SIZE);
          if (hasMore) {
            if (prefix.length === AUDIT_ID_PREFIX.length + 16) {
              await backfillIssueRows(kv, [{ value: await kv.get(prefix) }]);
            }
            for (const digit of AUDIT_ID_DIGITS) prefixes.push(prefix + digit);
          } else {
            await backfillIssueRows(kv, rows);
          }
          await kv.set(ISSUE_ACTIVITY_BACKFILLED, prefixes.length ? prefixes : true);
        }
      }, 360_000);
    },
    async lastUse(agentId) {
      const value = await kv.get(useKey(agentId));
      return typeof value === "string" ? value : null;
    },
    async createPending(input) {
      const action = pendingFrom(input);
      await kv.set(pendingKey(action.id), action);
      return action;
    },
    async getPending(id) {
      return readRecord<PendingAction>(kv, pendingKey(id));
    },
    async listPending(query) {
      const rows = await kv.list("pending:");
      const actions: PendingAction[] = [];
      for (const row of rows) {
        const action = row.value as PendingAction | null | undefined;
        if (action && (query?.status === undefined || action.status === query.status)) {
          actions.push(action);
        }
      }
      return actions;
    },
    async finishPending(id, status, decidedBy) {
      if (status === "expired") {
        const locked = await kv.create(claimKey(id), { id });
        if (!locked) {
          return null;
        }
      }
      const found = await readRecord<PendingAction>(kv, pendingKey(id));
      if (!found) {
        return null;
      }
      const claimed =
        found.status === "claimed" && (status === "rejected" || status === "uncertain");
      const expire = found.status === "pending" && status === "expired";
      if (!claimed && !expire) {
        return null;
      }
      const finished: PendingAction = {
        ...found,
        status,
        decidedBy,
        decidedAt: new Date().toISOString(),
      };
      try {
        await kv.set(pendingKey(id), finished);
      } catch (error) {
        if (status === "expired") {
          await kv.delete(claimKey(id));
        }
        throw error;
      }
      return finished;
    },
    async completeApproval(id, decidedBy, audit) {
      const action = await readRecord<PendingAction>(kv, pendingKey(id));
      if (action?.status === "approved") return true;
      if (action?.status !== "claimed") return false;
      const finished: PendingAction = {
        ...action, status: "approved", decidedBy, decidedAt: new Date().toISOString(),
      };
      const eventId = `evt_${createHash("sha256").update(id).digest("hex").slice(0, 32)}`;
      const event = { ...auditFrom(audit), id: eventId };
      await withLock(kv, `lock:${RECENT}`, async () => {
        const entries: Array<{ key: string; value: unknown }> = [
          { key: pendingKey(id), value: finished },
          { key: auditKey(event.id), value: event },
          { key: RECENT, value: keepRecent(await readRecentRows(kv), { id: event.id, ts: event.ts }) },
        ];
        const agentUse = await nextUse(kv, event);
        if (agentUse) entries.push(agentUse);
        if (!isActivityIssueKey(event.issueKey) || event.agentId === "unknown") {
          await kv.setAtomically(entries);
          return;
        }
        const key = issueActivityKey(event.issueKey);
        await withLock(kv, `lock:${key}`, async () => {
          const value = keepRecent(await readIssueActivity(kv, key), issueActivityEvent(event));
          await kv.setAtomically([...entries, { key, value }]);
        });
      });
      return true;
    },
    async claimPending(id) {
      const locked = await kv.create(claimKey(id), { id });
      if (!locked) {
        return null;
      }
      const found = await readRecord<PendingAction>(kv, pendingKey(id));
      if (!found || found.status !== "pending") {
        return null;
      }
      const claimed: PendingAction = { ...found, status: "claimed" };
      try {
        await kv.set(pendingKey(id), claimed);
      } catch (error) {
        await kv.delete(claimKey(id));
        throw error;
      }
      return claimed;
    },
  };
}

function newId(prefix: string): string {
  return `${prefix}_${randomBytes(8).toString("hex")}`;
}

function agentKey(id: string): string {
  return `agent:${id}`;
}

function hashKey(tokenHash: string): string {
  return `hash:${tokenHash}`;
}

function policyKey(id: string): string {
  return `policy:${id}`;
}

function auditKey(id: string): string {
  return `audit:${id}`;
}

function isAuditPrefix(value: unknown): value is string {
  return typeof value === "string" && /^audit:evt_[a-f0-9]{0,32}$/.test(value);
}

async function backfillIssueRows(kv: KeyValue, rows: Array<{ value: unknown }>): Promise<void> {
  const byIssue = new Map<string, IssueActivityEvent[]>();
  for (const { value } of rows) {
    const event = asAudit(value);
    if (!event || !isActivityIssueKey(event.issueKey) || event.agentId === "unknown") continue;
    const events = byIssue.get(event.issueKey) ?? [];
    events.push(issueActivityEvent(event));
    byIssue.set(event.issueKey, events);
  }
  for (const [issueKey, events] of byIssue) await mergeIssueActivity(kv, issueKey, events);
}

function issueActivityKey(issueKey: string): string {
  return `index:issue-activity:${issueKey}`;
}

async function readIssueActivity(kv: KeyValue, key: string): Promise<IssueActivityEvent[]> {
  return (await readRecord<IssueActivityEvent[]>(kv, key)) ?? [];
}

async function noteIssueActivity(kv: KeyValue, event: AuditEvent): Promise<void> {
  if (isActivityIssueKey(event.issueKey) && event.agentId !== "unknown") {
    await mergeIssueActivity(kv, event.issueKey, [issueActivityEvent(event)]);
  }
}

async function mergeIssueActivity(kv: KeyValue, issueKey: string, events: IssueActivityEvent[]): Promise<void> {
  const key = issueActivityKey(issueKey);
  await withLock(kv, `lock:${key}`, async () => {
    const previous = await readIssueActivity(kv, key);
    await kv.set(key, events.reduce<IssueActivityEvent[]>(keepRecent, previous));
  });
}

function useKey(agentId: string): string {
  return `use:${agentId}`;
}

async function noteRecent(kv: KeyValue, event: AuditEvent): Promise<void> {
  await withLock(kv, `lock:${RECENT}`, async () => {
    const rows = await readRecentRows(kv);
    await kv.set(RECENT, keepRecent(rows, { id: event.id, ts: event.ts }));
    const agentUse = await nextUse(kv, event);
    if (agentUse) await kv.set(agentUse.key, agentUse.value);
  });
}

async function nextUse(kv: KeyValue, event: AuditEvent) {
  const key = useKey(event.agentId);
  const current = await kv.get(key);
  if (typeof current === "string" && current >= event.ts) {
    return null;
  }
  return { key, value: event.ts };
}

async function readRecent(kv: KeyValue): Promise<string[]> {
  const rows = await readRecentRows(kv);
  return rows.map((row) => row.id);
}

async function readRecentRows(kv: KeyValue): Promise<Array<{ id: string; ts: string }>> {
  const value = await kv.get(RECENT);
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter(
    (item): item is { id: string; ts: string } =>
      !!item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      typeof (item as { id?: unknown }).id === "string" &&
      typeof (item as { ts?: unknown }).ts === "string",
  );
}

function pendingKey(id: string): string {
  return `pending:${id}`;
}

function claimKey(id: string): string {
  return `claim:${id}`;
}

function auditFrom(input: NewAudit): AuditEvent {
  return {
    id: newId("evt"),
    ts: input.ts ?? new Date().toISOString(),
    agentId: input.agentId,
    tool: input.tool,
    issueKey: input.issueKey,
    project: input.project,
    outcome: input.outcome,
    reason: input.reason,
    before: input.before,
    after: input.after,
    injectionFlagged: input.injectionFlagged,
    injectionCodes: injectionCodesFrom(input.injectionCodes ?? []),
    requestId: input.requestId,
  };
}

function pendingFrom(input: NewPending): PendingAction {
  return {
    id: newId("act"),
    agentId: input.agentId,
    tool: input.tool,
    args: input.args,
    issueKey: input.issueKey,
    diff: input.diff,
    status: "pending",
    createdAt: new Date().toISOString(),
    decidedBy: null,
    decidedAt: null,
  };
}

async function writeAgent(kv: KeyValue, agent: AgentRecord): Promise<void> {
  await addId(kv, AGENTS, agent.id);
  await kv.set(agentKey(agent.id), agent);
  await kv.set(hashKey(agent.token_hash), agent.id);
}

async function addId(kv: KeyValue, index: string, id: string): Promise<void> {
  await withLock(kv, `lock:${index}`, async () => {
    const ids = await readIds(kv, index);
    if (!ids.includes(id)) {
      await kv.set(index, [...ids, id]);
    }
  });
}

async function withLock<T>(kv: KeyValue, lock: string, body: () => Promise<T>, ttlMs = LOCK_TTL_MS): Promise<T> {
  const owner = randomBytes(8).toString("hex");
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    if (await kv.acquireLock(lock, owner, ttlMs)) {
      try {
        return await body();
      } finally {
        await kv.releaseLock(lock, owner);
      }
    }
    if (Date.now() > deadline) {
      throw new Error("update lost");
    }
    await new Promise((resolve) => setTimeout(resolve, LOCK_PAUSE_MS));
  }
}

async function readIds(kv: KeyValue, index: string): Promise<string[]> {
  const value = await kv.get(index);
  if (!Array.isArray(value)) {
    return [];
  }
  return value.filter((item): item is string => typeof item === "string");
}

// Rows written before injection codes existed omit the array. A stored list can also repeat a code or include a string that is not a matcher.
function asAudit(value: unknown): AuditEvent | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return withInjectionCodes(value as AuditEvent);
}

function withInjectionCodes(event: AuditEvent): AuditEvent {
  const raw: unknown = event.injectionCodes;
  const codes = Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  return { ...event, injectionCodes: injectionCodesFrom(codes) };
}

async function readRecord<T>(kv: KeyValue, key: string): Promise<T | null> {
  const value = await kv.get(key);
  return value === undefined || value === null ? null : (value as T);
}

async function readAll<T>(kv: KeyValue, index: string, keyFor: (id: string) => string): Promise<T[]> {
  const ids = await readIds(kv, index);
  const records: T[] = [];
  for (const id of ids) {
    const record = await readRecord<T>(kv, keyFor(id));
    if (record) {
      records.push(record);
    }
  }
  return records;
}

function matchesAudit(event: AuditEvent, query: AuditQuery | undefined): boolean {
  return auditMatches(event, query);
}
