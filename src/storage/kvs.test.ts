import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createKvsStore, type KeyValue } from "./kvs.ts";
import { RECENT_AUDIT_LIMIT } from "./memory.ts";

function memoryKv(values = new Map<string, unknown>()): KeyValue {
  const locks = new Map<string, { owner: string; expires: number }>();
  return {
    async get(key) {
      return values.get(key);
    },
    async set(key, value) {
      values.set(key, value);
    },
    async setAtomically(entries) {
      for (const { key, value } of entries) values.set(key, value);
    },
    async create(key, value) {
      if (values.has(key)) {
        return false;
      }
      values.set(key, value);
      return true;
    },
    async delete(key) {
      values.delete(key);
    },
    async acquireLock(key, owner, ttlMs) {
      const now = Date.now();
      if ((locks.get(key)?.expires ?? 0) > now) {
        return false;
      }
      locks.set(key, { owner, expires: now + ttlMs });
      return true;
    },
    async releaseLock(key, owner) {
      if (locks.get(key)?.owner === owner) {
        locks.delete(key);
      }
    },
    async list(prefix) {
      return [...values.entries()]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value }));
    },
    async firstPage(prefix, limit) {
      const rows = await this.list(prefix);
      return { rows: rows.slice(0, limit), hasMore: rows.length > limit };
    },
  };
}

describe("kvs store", () => {
  it("commits an approved action with its audit and both indexes", async () => {
    const kv = memoryKv();
    let available = false;
    const store = createKvsStore({
      ...kv,
      async setAtomically(entries) {
        if (!available) throw new Error("storage unavailable");
        return kv.setAtomically(entries);
      },
    });
    const action = await store.createPending({
      agentId: "agt_1", tool: "jira_update_fields", issueKey: "SPIKE-1", diff: [], args: {},
    });
    assert.equal((await store.claimPending(action.id))?.status, "claimed");
    const audit = {
      agentId: action.agentId, tool: action.tool, issueKey: action.issueKey, project: "SPIKE",
      outcome: "approved" as const, reason: null, before: null, after: null,
      injectionFlagged: false, requestId: action.id,
    };
    await assert.rejects(store.completeApproval(action.id, "admin", audit), /storage unavailable/);
    assert.equal((await store.getPending(action.id))?.status, "claimed");
    assert.deepEqual(await store.listAudits(), []);
    available = true;
    assert.equal(await store.completeApproval(action.id, "admin", audit), true);
    assert.equal(await store.completeApproval(action.id, "admin", audit), true);
    assert.equal((await store.getPending(action.id))?.status, "approved");
    const [event] = await store.recentAudits();
    assert.equal(event?.requestId, action.id);
    assert.deepEqual((await store.recentIssueActivity("SPIKE-1")).map((row) => row.id), [event.id]);
    assert.equal((await store.listAudits()).length, 1);
  });

  it("loads the bounded issue index and resumes legacy backfill after an interruption", async () => {
    const kv = memoryKv();
    const prefixes: string[] = [];
    let failNext = false;
    const store = createKvsStore({
      ...kv,
      async list() { return assert.fail("scanned full audit history"); },
      async firstPage(prefix, limit) {
        prefixes.push(prefix);
        if (failNext) throw new Error("interrupted");
        const page = await kv.firstPage(prefix, limit);
        assert.ok(page.rows.length <= 20);
        return page;
      },
    });
    const old = {
      id: "evt_0000000000000000",
      ts: "2026-11-10T00:00:00.000Z",
      agentId: "agt_1",
      tool: "jira_get_issue",
      issueKey: "SPIKE-1",
      project: "SPIKE",
      outcome: "allowed" as const,
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
      requestId: "old",
    };
    await kv.set(`audit:${old.id}`, old);
    const latest = await store.appendAudit({ ...old, ts: "2026-11-30T00:00:00.000Z", requestId: "new" });
    for (let i = 0; i <= RECENT_AUDIT_LIMIT; i += 1) {
      const id = `evt_${(i % 16).toString(16)}${(i + 1).toString(16).padStart(15, "0")}`;
      await kv.set(`audit:${id}`, {
        ...old, id, issueKey: "SPIKE-2", ts: new Date(Date.UTC(2026, 10, 30, 0, i)).toISOString(), requestId: `other-${i}`,
      });
    }
    assert.deepEqual((await store.recentIssueActivity("SPIKE-1")).map((event) => event.id), [latest.id]);
    assert.deepEqual(prefixes, []);
    await store.backfillIssueActivity();
    assert.equal(prefixes.length, 8);
    failNext = true;
    await assert.rejects(store.backfillIssueActivity(), /interrupted/);
    failNext = false;
    await store.backfillIssueActivity();
    assert.equal(prefixes[8], prefixes[9]);
    await store.backfillIssueActivity();
    assert.equal(prefixes.filter((prefix) => prefix === "audit:evt_").length, 1);
    const activity = await store.recentIssueActivity("SPIKE-1");
    assert.deepEqual(activity.map((event) => event.id), [latest.id, old.id]);
    assert.equal(Object.hasOwn(activity[0], "after"), false);
    const busyIssue = await store.recentIssueActivity("SPIKE-2");
    assert.equal(busyIssue.length, RECENT_AUDIT_LIMIT);
    assert.ok(busyIssue[0].ts > busyIssue.at(-1)!.ts);
    const pages = prefixes.length;
    await store.backfillIssueActivity();
    assert.equal(prefixes.length, pages);
  });

  it("resolves an agent by token hash", async () => {
    const store = createKvsStore(memoryKv());
    const policy = await store.createPolicy({
      allowedTools: ["jira_get_issue"],
      allowedProjects: ["SPIKE"],
      writeMode: "allow",
      fieldAllowList: [],
      rateLimit: { reads: 1, writes: 1, windowSeconds: 60 },
      maxResults: 10,
      injectionMode: "annotate",
    });
    await store.putAgent({
      id: "agt_proof",
      name: "proof",
      description: "",
      token_hash: "ab".repeat(32),
      status: "active",
      created_by: "proof",
      created_at: "2026-11-10T00:00:00.000Z",
      last_used_at: null,
      policy_id: policy.id,
    });
    const agent = await store.getAgentByHash("ab".repeat(32));
    assert.equal(agent?.name, "proof");
    assert.equal((await store.getPolicy(policy.id))?.allowedProjects[0], "SPIKE");
  });

  it("lists both audits when the writes overlap", async () => {
    const values = new Map<string, unknown>();
    let gate = Promise.resolve();
    const kv: KeyValue = {
      ...memoryKv(values),
      async set(key, value) {
        const turn = gate;
        let release: () => void = () => undefined;
        gate = new Promise((resolve) => {
          release = resolve;
        });
        await turn;
        values.set(key, value);
        release();
      },
    };
    const store = createKvsStore(kv);
    const draft = {
      agentId: "agt_1",
      tool: "jira_get_issue",
      project: "SPIKE",
      outcome: "allowed" as const,
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
    };
    await Promise.all([
      store.appendAudit({ ...draft, issueKey: "SPIKE-1", requestId: "a" }),
      store.appendAudit({ ...draft, issueKey: "SPIKE-2", requestId: "b" }),
    ]);
    const listed = await store.listAudits();
    assert.deepEqual(listed.map((event) => event.issueKey).sort(), ["SPIKE-1", "SPIKE-2"]);
  });

  it("reads injection codes from audit rows written before the field existed", async () => {
    const kv = memoryKv();
    const older = {
      id: "evt_old",
      ts: "2026-11-15T12:44:00.000Z",
      agentId: "agt_1",
      tool: "jira_get_issue",
      issueKey: "SPIKE-1",
      project: "SPIKE",
      outcome: "allowed" as const,
      reason: null,
      before: null,
      after: null,
      injectionFlagged: true,
      requestId: "req_old",
    };
    const messy = {
      ...older,
      id: "evt_messy",
      ts: "2026-11-15T12:47:00.000Z",
      tool: "jira_search_issues",
      issueKey: null,
      injectionCodes: ["reassign", "not-a-code", "tool_request", "tool_request"],
    };
    await kv.set("audit:evt_old", older);
    await kv.set("audit:evt_messy", messy);
    await kv.set("index:audit-recent", [
      { id: "evt_messy", ts: messy.ts },
      { id: "evt_old", ts: older.ts },
    ]);
    const store = createKvsStore(kv);
    const listed = await store.listAudits();
    const byId = new Map(listed.map((event) => [event.id, event.injectionCodes]));
    assert.deepEqual(byId.get("evt_old"), []);
    assert.deepEqual(byId.get("evt_messy"), ["tool_request", "reassign"]);
    const recent = await store.recentAudits();
    assert.deepEqual(
      recent.map((event) => event.injectionCodes),
      [["tool_request", "reassign"], []],
    );
  });

  it("keeps both actions when two holds overlap", async () => {
    const store = createKvsStore(memoryKv());
    const draft = {
      agentId: "agt_1",
      tool: "jira_add_comment",
      args: {},
      diff: [],
    };
    await Promise.all([
      store.createPending({ ...draft, issueKey: "ALPHA-1" }),
      store.createPending({ ...draft, issueKey: "ALPHA-2" }),
    ]);
    const listed = await store.listPending({ status: "pending" });
    assert.deepEqual(listed.map((action) => action.issueKey).sort(), ["ALPHA-1", "ALPHA-2"]);
  });

  it("lets one claim win when two claims overlap", async () => {
    const store = createKvsStore(memoryKv());
    const action = await store.createPending({
      agentId: "agt_1",
      tool: "jira_transition_issue",
      args: {},
      issueKey: "ALPHA-1",
      diff: [],
    });
    const claimed = await Promise.all([store.claimPending(action.id), store.claimPending(action.id)]);
    assert.equal(claimed.filter((row) => row !== null).length, 1);
    assert.equal((await store.getPending(action.id))?.status, "claimed");
  });

  it("keeps a revoke and a policy change that overlap", async () => {
    const store = createKvsStore(memoryKv());
    await store.putAgent({
      id: "agt_race",
      name: "race",
      description: "",
      token_hash: "cd".repeat(32),
      status: "active",
      created_by: "admin",
      created_at: "2026-11-14T00:00:00.000Z",
      last_used_at: null,
      policy_id: "pol_old",
    });
    await Promise.all([
      store.patchAgent("agt_race", { status: "revoked" }),
      store.patchAgent("agt_race", { policy_id: "pol_new" }),
    ]);
    const agent = await store.getAgent("agt_race");
    assert.equal(agent?.status, "revoked");
    assert.equal(agent?.policy_id, "pol_new");
  });

  it("lists both agents when two creates overlap", async () => {
    const store = createKvsStore(memoryKv());
    await Promise.all([
      store.putAgent({
        id: "agt_a",
        name: "a",
        description: "",
        token_hash: "aa".repeat(32),
        status: "active",
        created_by: "admin",
        created_at: "2026-11-14T00:00:00.000Z",
        last_used_at: null,
        policy_id: "pol_a",
      }),
      store.putAgent({
        id: "agt_b",
        name: "b",
        description: "",
        token_hash: "bb".repeat(32),
        status: "active",
        created_by: "admin",
        created_at: "2026-11-14T00:00:00.000Z",
        last_used_at: null,
        policy_id: "pol_b",
      }),
    ]);
    const ids = (await store.listAgents()).map((agent) => agent.id).sort();
    assert.deepEqual(ids, ["agt_a", "agt_b"]);
  });

  it("keeps both patches when callers compete for an expired agent lock", async () => {
    const kv = memoryKv();
    const store = createKvsStore(kv);
    await store.putAgent({
      id: "agt_stale",
      name: "stale",
      description: "",
      token_hash: "ee".repeat(32),
      status: "active",
      created_by: "admin",
      created_at: "2026-11-14T00:00:00.000Z",
      last_used_at: null,
      policy_id: "pol_old",
    });
    await kv.acquireLock("lock:agent:agt_stale", "dead", 0);
    await Promise.all([
      store.patchAgent("agt_stale", { status: "revoked" }),
      store.patchAgent("agt_stale", { policy_id: "pol_new" }),
    ]);
    const agent = await store.getAgent("agt_stale");
    assert.equal(agent?.status, "revoked");
    assert.equal(agent?.policy_id, "pol_new");
  });
});
