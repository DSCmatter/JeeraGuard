import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveToken } from "../auth/token.ts";
import { DEFAULT_POLICY_LIMITS } from "../domain/records.ts";
import type { JiraWork } from "../gate/handle.ts";
import { RECENT_AUDIT_LIMIT, createMemoryStore, type AuditQuery, type RecordStore } from "../storage/memory.ts";
import { handleAdmin, parseAccountId, type AdminDeps } from "./desk.ts";
import { issueActivity } from "./issue-activity.ts";

const ENDPOINT = "https://example.test/mcp";

function idleJira(): JiraWork {
  const fail = async (): Promise<never> => {
    throw new Error("jira");
  };
  return {
    search: fail,
    getIssue: fail,
    listTransitions: fail,
    addComment: fail,
    transition: fail,
    assign: fail,
    updateFields: fail,
    createIssue: fail,
  };
}

function depsFor(store: RecordStore, actor: AdminDeps["actor"] = parseAccountId("acct-admin")): AdminDeps {
  return { store, jira: idleJira(), endpointUrl: ENDPOINT, actor };
}

function watchAudits(store: RecordStore): { store: RecordStore; queries: Array<AuditQuery | undefined> } {
  const queries: Array<AuditQuery | undefined> = [];
  return {
    queries,
    store: {
      ...store,
      async listAudits(query) {
        queries.push(query);
        return store.listAudits(query);
      },
    },
  };
}

const createCommand = {
  type: "createAgent" as const,
  name: "Inspector",
  description: "",
  allowedProjects: ["PROJ"],
  allowedTools: ["guard_whoami"],
  writeMode: "approve" as const,
};

describe("admin desk", () => {
  it("validates and persists per-agent quotas on create and policy save", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const rateLimit = { reads: 7, writes: 0, windowSeconds: 60 };
    const created = await handleAdmin(deps, { ...createCommand, rateLimit });
    assert.equal(created.type, "created");
    const [agent] = created.desk.agents;
    assert.equal(agent.policy.kind, "set");
    assert.deepEqual(agent.policy.rateLimit, rateLimit);
    const save = { ...createCommand, type: "savePolicy", agentId: agent.id };
    const changed = { reads: 0, writes: 4, windowSeconds: 120 };
    const result = await handleAdmin(deps, { ...save, rateLimit: changed });
    assert.equal(result.type, "desk");
    const policy = result.desk.agents[0].policy;
    assert.equal(policy.kind, "set");
    assert.deepEqual(policy.rateLimit, changed);
    const stored = await store.getAgent(agent.id);
    assert.ok(stored);
    assert.deepEqual((await store.getPolicy(stored.policy_id))?.rateLimit, changed);
    for (const invalid of [
      { ...changed, reads: -1 }, { ...changed, writes: 1.5 }, { ...changed, windowSeconds: 0 },
      { ...changed, reads: "1" }, { reads: 1, writes: 2 },
    ]) {
      assert.equal((await handleAdmin(deps, { ...save, rateLimit: invalid })).type, "rejected");
    }
    assert.equal((await store.getAgent(agent.id))?.policy_id, stored.policy_id);
  });

  it("shows only the current issue's event metadata after checking Jira permission", async () => {
    const store = createMemoryStore();
    const created = await handleAdmin(depsFor(store), createCommand);
    assert.equal(created.type, "created");
    const agentId = created.desk.agents[0].id;
    for (const issueKey of ["PROJ-1", "PROJ-2"]) {
      await store.appendAudit({
        agentId, tool: "jira_update_fields", issueKey, project: "PROJ", outcome: "allowed", reason: null,
        before: { labels: ["private"] }, after: null, injectionFlagged: true, requestId: issueKey,
      });
    }
    const denied = await issueActivity(store, "PROJ-1", async () => false);
    assert.ok(denied.error);
    const scopedStore = {
      ...store,
      async listAudits() { assert.fail("issue panel read the global audit"); },
      async listAgents() { assert.fail("issue panel read the full agent registry"); },
    };
    const allowed = await issueActivity(scopedStore, "PROJ-1", async (key) => key === "PROJ-1");
    assert.equal(allowed.events?.length, 1);
    assert.equal(allowed.events[0].agent, "Inspector");
    assert.equal(allowed.events[0].injectionFlagged, true);
    assert.equal("before" in allowed.events[0], false);
  });

  it("provides audit snapshots for review and rejects the old automatic revert command", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const change = {
      agentId: "agent",
      tool: "jira_update_fields",
      issueKey: "PROJ-1",
      project: "PROJ",
      outcome: "allowed" as const,
      reason: null,
      before: { labels: ["before"] },
      after: { labels: ["after"] },
      injectionFlagged: false,
      requestId: "update",
    };
    const row = await store.appendAudit(change);
    const opened = await handleAdmin(deps, { type: "open" });
    assert.equal(opened.type, "desk");
    const [event] = opened.desk.audit.events;
    assert.equal(event?.issuePath, "/browse/PROJ-1");
    assert.deepEqual(event.before, change.before);
    assert.deepEqual(event.after, change.after);
    const rejected = await handleAdmin(deps, { type: "revert", auditId: row.id });
    assert.equal(rejected.type, "rejected");
    assert.deepEqual(await store.listAudits(), [row]);
  });

  it("shows the rate alert even when the audit filter excludes the denied event", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    await store.appendAudit({
      agentId: created.desk.agents[0].id, tool: "guard_whoami", issueKey: null, project: null,
      outcome: "denied", reason: "rate_limit", before: null, after: null, injectionFlagged: false, requestId: "limited",
    });
    const filtered = await handleAdmin(deps, { type: "filterAudit", filter: { outcome: "allowed" } });
    assert.equal(filtered.type, "desk");
    assert.deepEqual(filtered.desk.audit.events, []);
    assert.deepEqual(filtered.desk.rateLimitedAgents, ["Inspector"]);
  });

  it("sets the injection mode per agent and rejects unsupported modes", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const result = await handleAdmin(deps, { ...createCommand, injectionMode: "redact" });
    assert.equal(result.type, "created");
    const { id } = result.desk.agents[0];
    const save = { ...createCommand, type: "savePolicy", agentId: id };
    assert.equal((await handleAdmin(deps, { ...save, injectionMode: "unknown" })).type, "rejected");
    const saved = await handleAdmin(deps, { ...save, injectionMode: "block" });
    assert.equal(saved.type, "desk");
    const policy = saved.desk.agents[0].policy;
    assert.equal(policy.kind, "set");
    assert.equal(policy.injectionMode, "block");
  });

  it("exports the applied filters in JSON and CSV with spreadsheet-safe cells", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const event = {
      ts: "2026-11-30T12:00:00.000Z", agentId: "agent", tool: "jira_get_issue",
      issueKey: "PROJ-1", project: "PROJ", outcome: "allowed" as const, reason: null,
      before: null, after: null, injectionFlagged: true, requestId: '=1+"quoted"',
    };
    await store.appendAudit(event);
    await store.appendAudit({ ...event, injectionFlagged: false, requestId: "excluded" });
    await store.appendAudit({ ...event, ts: "2026-11-29T12:00:00.000Z", requestId: "out of range" });
    const filter = { from: "2026-11-30", to: "2026-11-30", injectionFlagged: true };
    const json = await handleAdmin(deps, { type: "exportAudit", filter, format: "json" });
    assert.equal(json.type, "export");
    assert.equal(JSON.parse(json.content).length, 1);
    assert.equal(JSON.parse(json.content)[0].requestId, event.requestId);
    const csv = await handleAdmin(deps, { type: "exportAudit", filter, format: "csv" });
    assert.equal(csv.type, "export");
    assert.match(csv.content, /"'=1\+""quoted"""/);
    assert.doesNotMatch(csv.content, /excluded|out of range/);
  });

  it("returns the token only on create, and the card has no token hash", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    assert.equal(created.token.length > 0, true);
    assert.equal(JSON.stringify(created.desk).includes(created.token), false);
    assert.equal(created.desk.endpointUrl, ENDPOINT);
    assert.equal(created.desk.agents[0]?.name, "Inspector");
    const card = created.desk.agents[0];
    assert.ok(card);
    assert.equal("token" in card, false);
    assert.equal("token_hash" in card, false);
    assert.equal("policy_id" in card, false);
    assert.equal("last_used_at" in card, false);
    assert.equal(card.policy.kind, "set");

    const opened = await handleAdmin(deps, { type: "open" });
    assert.equal(opened.type, "desk");
    if (opened.type !== "desk") {
      return;
    }
    assert.equal(JSON.stringify(opened).includes(created.token), false);
    assert.equal("token" in opened, false);
  });

  it("keeps hidden policy fields on save and skips an unchanged save", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    const agentId = created.desk.agents[0]?.id;
    assert.ok(agentId);
    const before = await store.listPolicies();
    const same = await handleAdmin(deps, {
      type: "savePolicy",
      agentId,
      allowedProjects: ["PROJ"],
      allowedTools: ["guard_whoami"],
      writeMode: "approve",
    });
    assert.equal(same.type, "desk");
    assert.equal((await store.listPolicies()).length, before.length);

    const saved = await handleAdmin(deps, {
      type: "savePolicy",
      agentId,
      allowedProjects: ["DOCS", "PROJ"],
      allowedTools: ["jira_get_issue", "guard_whoami"],
      writeMode: "allow",
    });
    assert.equal(saved.type, "desk");
    if (saved.type !== "desk") {
      return;
    }
    const storedAgent = await store.getAgent(agentId);
    assert.ok(storedAgent);
    const policy = await store.getPolicy(storedAgent.policy_id);
    assert.ok(policy);
    assert.deepEqual(policy.fieldAllowList, [...DEFAULT_POLICY_LIMITS.fieldAllowList]);
    assert.deepEqual(policy.rateLimit, { ...DEFAULT_POLICY_LIMITS.rateLimit });
    assert.equal(policy.maxResults, DEFAULT_POLICY_LIMITS.maxResults);
    assert.equal(policy.injectionMode, DEFAULT_POLICY_LIMITS.injectionMode);
    assert.deepEqual(policy.allowedProjects, ["DOCS", "PROJ"]);
    assert.deepEqual(policy.allowedTools, ["guard_whoami", "jira_get_issue"]);
    assert.equal(policy.writeMode, "allow");
    assert.equal(saved.desk.agents[0]?.policy.kind, "set");
    if (saved.desk.agents[0]?.policy.kind === "set") {
      assert.deepEqual(saved.desk.agents[0].policy.allowedProjects, ["DOCS", "PROJ"]);
    }
    assert.equal((await store.listPolicies()).length, before.length + 1);
  });

  it("defaults labels to disabled and enables them when an admin creates an agent", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const defaultAgent = await handleAdmin(deps, createCommand);
    assert.equal(defaultAgent.type, "created");
    if (defaultAgent.type !== "created") throw new Error("agent creation failed");
    const defaultCard = defaultAgent.desk.agents.find((card) => card.name === "Inspector");
    assert.ok(defaultCard && defaultCard.policy.kind === "set");
    assert.equal(defaultCard.policy.allowLabels, false);
    const defaultStored = await store.getAgent(defaultCard.id);
    assert.ok(defaultStored);
    assert.deepEqual((await store.getPolicy(defaultStored.policy_id))?.fieldAllowList, []);

    const enabled = await handleAdmin(deps, { ...createCommand, name: "Labels", allowLabels: true });
    assert.equal(enabled.type, "created");
    if (enabled.type !== "created") throw new Error("agent creation failed");
    const card = enabled.desk.agents.find((item) => item.name === "Labels");
    assert.ok(card && card.policy.kind === "set");
    assert.equal(card.policy.allowLabels, true);
    const agent = await store.getAgent(card.id);
    assert.ok(agent);
    assert.deepEqual((await store.getPolicy(agent.policy_id))?.fieldAllowList, ["labels"]);
  });

  it("updates labels permission and preserves other fields and limits", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") throw new Error("agent creation failed");
    const agentId = created.desk.agents[0]!.id;
    const originalAgent = await store.getAgent(agentId);
    assert.ok(originalAgent);
    const original = await store.getPolicy(originalAgent.policy_id);
    assert.ok(original);
    const seeded = await store.createPolicy({ ...original, fieldAllowList: ["priority"] });
    await store.patchAgent(agentId, { policy_id: seeded.id });

    const save = { type: "savePolicy", agentId, allowedProjects: ["PROJ"], allowedTools: ["guard_whoami"], writeMode: "approve" };
    const enabled = await handleAdmin(deps, { ...save, allowLabels: true });
    assert.equal(enabled.type, "desk");
    if (enabled.type !== "desk") throw new Error("policy save failed");
    const enabledCard = enabled.desk.agents.find((card) => card.id === agentId);
    assert.ok(enabledCard && enabledCard.policy.kind === "set");
    assert.equal(enabledCard.policy.allowLabels, true);
    const afterEnable = await store.getAgent(agentId);
    assert.ok(afterEnable);
    const enabledPolicy = await store.getPolicy(afterEnable.policy_id);
    assert.ok(enabledPolicy);
    assert.deepEqual(enabledPolicy.fieldAllowList, ["priority", "labels"]);
    assert.deepEqual(enabledPolicy.rateLimit, original.rateLimit);
    assert.equal(enabledPolicy.maxResults, original.maxResults);
    assert.equal(enabledPolicy.injectionMode, original.injectionMode);

    const count = (await store.listPolicies()).length;
    await handleAdmin(deps, { ...save, allowLabels: true });
    assert.equal((await store.listPolicies()).length, count);
    await handleAdmin(deps, save); // Older clients omit the new property.
    assert.equal((await store.listPolicies()).length, count);
    const disabled = await handleAdmin(deps, { ...save, allowLabels: false });
    assert.equal(disabled.type, "desk");
    if (disabled.type !== "desk") throw new Error("policy save failed");
    const disabledCard = disabled.desk.agents.find((card) => card.id === agentId);
    assert.ok(disabledCard && disabledCard.policy.kind === "set");
    assert.equal(disabledCard.policy.allowLabels, false);
    const afterDisable = await store.getAgent(agentId);
    assert.ok(afterDisable);
    assert.deepEqual((await store.getPolicy(afterDisable.policy_id))?.fieldAllowList, ["priority"]);
  });

  it("rejects malformed labels settings and arbitrary field lists without changing policy", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    for (const invalid of ["true", 1, null, ["labels"], {}]) {
      const result = await handleAdmin(deps, { ...createCommand, allowLabels: invalid });
      assert.equal(result.type, "rejected");
    }
    assert.equal((await store.listAgents()).length, 0);
    assert.equal((await store.listPolicies()).length, 0);
    const forbidden = await handleAdmin(deps, { ...createCommand, fieldAllowList: ["assignee"] });
    assert.equal(forbidden.type, "rejected");
    assert.equal((await store.listPolicies()).length, 0);

    const created = await handleAdmin(deps, { ...createCommand, allowLabels: true });
    assert.equal(created.type, "created");
    if (created.type !== "created") throw new Error("agent creation failed");
    const agentId = created.desk.agents[0]!.id;
    const before = await store.getAgent(agentId);
    const count = (await store.listPolicies()).length;
    const rejected = await handleAdmin(deps, {
      type: "savePolicy", agentId, allowedProjects: ["PROJ"],
      allowedTools: ["guard_whoami"], writeMode: "approve", allowLabels: "false",
    });
    assert.equal(rejected.type, "rejected");
    assert.equal((await store.getAgent(agentId))?.policy_id, before?.policy_id);
    assert.equal((await store.listPolicies()).length, count);
  });

  it("writes nothing when guard_whoami is missing", async () => {
    const store = createMemoryStore();
    const result = await handleAdmin(depsFor(store), {
      ...createCommand,
      allowedTools: ["jira_get_issue"],
    });
    assert.equal(result.type, "rejected");
    assert.equal((await store.listAgents()).length, 0);
    assert.equal((await store.listPolicies()).length, 0);
  });

  it("leaves a revoked agent revoked", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    const agentId = created.desk.agents[0]?.id;
    assert.ok(agentId);
    const revoked = await handleAdmin(deps, { type: "revoke", agentId });
    assert.equal(revoked.type, "desk");
    if (revoked.type !== "desk") {
      return;
    }
    assert.equal(revoked.desk.agents[0]?.status, "revoked");
    assert.equal(await resolveToken(store, created.token), null);

    const again = await handleAdmin(deps, { type: "revoke", agentId });
    assert.equal(again.type, "desk");
    if (again.type !== "desk") {
      return;
    }
    assert.equal(again.desk.agents[0]?.status, "revoked");
    assert.equal((await store.getAgent(agentId))?.status, "revoked");
  });

  it("passes an injection filter to listAudits and keeps last use unfiltered", async () => {
    const memory = createMemoryStore();
    const { store, queries } = watchAudits(memory);
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    const agentId = created.desk.agents[0]?.id;
    assert.ok(agentId);
    const flagged = await memory.appendAudit({
      ts: "2026-11-14T01:00:00.000Z",
      agentId,
      tool: "guard_whoami",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: true,
      requestId: "req_flag",
    });
    await memory.appendAudit({
      ts: "2026-11-14T02:00:00.000Z",
      agentId,
      tool: "guard_whoami",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
      requestId: "req_plain",
    });
    queries.length = 0;

    const filtered = await handleAdmin(deps, {
      type: "filterAudit",
      filter: { agentId, injectionFlagged: true },
    });
    assert.equal(filtered.type, "desk");
    if (filtered.type !== "desk") {
      return;
    }
    assert.equal(queries.length, 0);
    assert.deepEqual(
      filtered.desk.audit.events.map((event) => event.id),
      [flagged.id],
    );
    assert.equal(filtered.desk.audit.events[0]?.tool, "guard_whoami");
    assert.equal(filtered.desk.audit.empty, "rows");
    assert.equal(filtered.desk.agents[0]?.lastUsedAt, "2026-11-14T02:00:00.000Z");
    assert.equal((await memory.getAgent(agentId))?.last_used_at, null);
  });

  it("prints injection codes in the reason column and keeps a denial reason", async () => {
    const store = createMemoryStore();
    await store.appendAudit({
      ts: "2026-11-15T12:47:00.000Z",
      agentId: "agt_1",
      tool: "jira_search_issues",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: true,
      injectionCodes: ["reassign", "tool_request"],
      requestId: "req_flag",
    });
    await store.appendAudit({
      ts: "2026-11-15T12:40:00.000Z",
      agentId: "agt_1",
      tool: "jira_search_issues",
      issueKey: "SPIKE-1",
      project: "SPIKE",
      outcome: "denied",
      reason: "jira",
      before: null,
      after: null,
      injectionFlagged: true,
      injectionCodes: ["exfiltrate"],
      requestId: "req_deny",
    });
    const opened = await handleAdmin(depsFor(store), { type: "open" });
    assert.equal(opened.type, "desk");
    if (opened.type !== "desk") {
      return;
    }
    const [flagged, denied] = opened.desk.audit.events;
    assert.equal(flagged?.reason, null);
    assert.equal(flagged?.reasonText, "injection: tool_request, reassign");
    assert.deepEqual(flagged?.injectionCodes, ["tool_request", "reassign"]);
    assert.equal(denied?.reason, "jira");
    assert.equal(denied?.reasonText, "jira; injection: exfiltrate");
  });

  it("uses a setup hint for an empty log and a different hint when a filter matches nothing", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const opened = await handleAdmin(deps, { type: "open" });
    assert.equal(opened.type, "desk");
    if (opened.type !== "desk") {
      return;
    }
    assert.equal(opened.desk.audit.empty, "setup");
    assert.deepEqual(opened.desk.audit.events, []);

    const filtered = await handleAdmin(deps, {
      type: "filterAudit",
      filter: { outcome: "denied" },
    });
    assert.equal(filtered.type, "desk");
    if (filtered.type !== "desk") {
      return;
    }
    assert.equal(filtered.desk.audit.empty, "no-match");
    assert.notEqual(opened.desk.audit.empty, filtered.desk.audit.empty);
  });

  it("expands a calendar day across that UTC day", async () => {
    const memory = createMemoryStore();
    const { store } = watchAudits(memory);
    const event = await memory.appendAudit({
      ts: "2026-11-14T12:00:00.000Z",
      agentId: "agt_day",
      tool: "guard_whoami",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
      requestId: "req_day",
    });
    await memory.appendAudit({
      ts: "2026-11-15T12:00:00.000Z",
      agentId: "agt_day",
      tool: "guard_whoami",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
      requestId: "req_next",
    });
    const filtered = await handleAdmin(depsFor(store), {
      type: "filterAudit",
      filter: { from: "2026-11-14", to: "2026-11-14" },
    });
    assert.equal(filtered.type, "desk");
    if (filtered.type !== "desk") {
      return;
    }
    assert.deepEqual(
      filtered.desk.audit.events.map((row) => row.id),
      [event.id],
    );
  });

  it("rejects a bad date before any audit query", async () => {
    const memory = createMemoryStore();
    const { store, queries } = watchAudits(memory);
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    const agentId = created.desk.agents[0]?.id;
    assert.ok(agentId);
    const event = await memory.appendAudit({
      ts: "2026-11-14T03:00:00.000Z",
      agentId,
      tool: "guard_whoami",
      issueKey: null,
      project: null,
      outcome: "allowed",
      reason: null,
      before: null,
      after: null,
      injectionFlagged: false,
      requestId: "req_keep",
    });
    queries.length = 0;

    const badDay = await handleAdmin(deps, {
      type: "filterAudit",
      filter: { from: "2026-02-31" },
    });
    const reversed = await handleAdmin(deps, {
      type: "filterAudit",
      filter: { from: "2026-11-14", to: "2026-11-01" },
    });
    assert.equal(badDay.type, "rejected");
    assert.equal(reversed.type, "rejected");
    assert.equal(queries.length, 0);
    if (badDay.type === "rejected") {
      assert.equal(badDay.desk, null);
    }
    assert.deepEqual(await memory.listAudits(), [event]);
  });

  it("rejects a forbidden field and a signed-out write without storing an agent", async () => {
    const store = createMemoryStore();
    const forbidden = await handleAdmin(depsFor(store), { ...createCommand, token: "secret" });
    assert.equal(forbidden.type, "rejected");
    assert.equal((await store.listAgents()).length, 0);

    const signedOut = await handleAdmin(depsFor(store, null), createCommand);
    assert.equal(signedOut.type, "rejected");
    assert.equal((await store.listAgents()).length, 0);

    const opened = await handleAdmin(depsFor(store, null), { type: "open" });
    assert.equal(opened.type, "desk");
  });

  it("shows the newest audit page and keeps last use after older rows drop off", async () => {
    const store = createMemoryStore();
    const deps = depsFor(store);
    const created = await handleAdmin(deps, createCommand);
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      return;
    }
    const agentId = created.desk.agents[0]?.id;
    assert.ok(agentId);
    let oldest = "";
    for (let index = 0; index <= RECENT_AUDIT_LIMIT; index += 1) {
      const saved = await store.appendAudit({
        ts: `2026-11-14T00:00:${String(index).padStart(2, "0")}.000Z`,
        agentId,
        tool: "guard_whoami",
        issueKey: null,
        project: null,
        outcome: "allowed",
        reason: null,
        before: null,
        after: null,
        injectionFlagged: false,
        requestId: `req_${index}`,
      });
      if (index === 0) {
        oldest = saved.id;
      }
    }
    const opened = await handleAdmin(deps, { type: "open" });
    assert.equal(opened.type, "desk");
    if (opened.type !== "desk") {
      return;
    }
    assert.equal(opened.desk.audit.events.length, RECENT_AUDIT_LIMIT);
    assert.equal(opened.desk.audit.events.some((event) => event.id === oldest), false);
    assert.equal(opened.desk.agents[0]?.lastUsedAt, `2026-11-14T00:00:${String(RECENT_AUDIT_LIMIT).padStart(2, "0")}.000Z`);
  });

  it("reads an account id only from a non-empty string", () => {
    assert.equal(parseAccountId("acct-admin"), "acct-admin");
    assert.equal(parseAccountId("  "), null);
    assert.equal(parseAccountId(""), null);
    assert.equal(parseAccountId(undefined), null);
  });
});
