import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import { revokeAgent } from "../auth/token.ts";
import { handleAdmin, parseAccountId } from "../admin/desk.ts";
import { handleMcp } from "../gate/handle.ts";
import { createCloudJira } from "../jira/cloud.ts";
import { createMemoryStore } from "../storage/memory.ts";
import { ensureProofAgent } from "./proof.ts";

const HASH = createHash("sha256").update("proof-token").digest("hex");

describe("proof agent", () => {
  it("lets an admin-created agent call MCP when proof seeding is disabled", async () => {
    const store = createMemoryStore();
    const jira = createCloudJira(async () => {
      throw new Error("unexpected Jira request");
    });
    await ensureProofAgent(store, { tokenHash: "", project: "", name: "proof" });
    const created = await handleAdmin(
      { store, jira, endpointUrl: "https://example.test/mcp", actor: parseAccountId("admin") },
      {
        type: "createAgent",
        name: "fresh-site-reader",
        description: "",
        allowedProjects: ["SPIKE"],
        allowedTools: ["guard_whoami"],
        writeMode: "approve",
      },
    );
    assert.equal(created.type, "created");
    if (created.type !== "created") {
      assert.fail("admin did not create the agent");
    }
    const response = await handleMcp(
      {
        method: "POST",
        headers: { authorization: [`Bearer ${created.token}`] },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "guard_whoami", arguments: {} } }),
      },
      { store, jira },
    );
    assert.equal(response.statusCode, 200);
    const payload = JSON.parse(response.body);
    assert.equal(payload.result.structuredContent.status, "ok");
    assert.equal(payload.result.structuredContent.data.agent, "fresh-site-reader");
    const agents = await store.listAgents();
    assert.equal(agents.length, 1);
    assert.notEqual(agents[0]?.id, "agt_proof");
  });

  it("rejects incomplete or invalid proof settings without creating an agent", async () => {
    const store = createMemoryStore();
    for (const spec of [
      { tokenHash: HASH, project: "", name: "proof" },
      { tokenHash: "", project: "SPIKE", name: "proof" },
      { tokenHash: "not-a-hash", project: "SPIKE", name: "proof" },
      { tokenHash: HASH, project: "invalid-project", name: "proof" },
      { tokenHash: HASH, project: "SPIKE", name: "" },
    ]) {
      await assert.rejects(() => ensureProofAgent(store, spec), /proof agent is not configured/);
    }
    assert.deepEqual(await store.listAgents(), []);
    assert.deepEqual(await store.listPolicies(), []);
  });

  it("creates one agent and leaves a revoked row revoked", async () => {
    const store = createMemoryStore();
    await ensureProofAgent(store, { tokenHash: HASH, project: "SPIKE", name: "proof" });
    await ensureProofAgent(store, { tokenHash: HASH, project: "SPIKE", name: "proof" });
    const agents = await store.listAgents();
    assert.equal(agents.length, 1);
    const agent = agents[0];
    assert.ok(agent);
    await revokeAgent(store, agent.id);
    await ensureProofAgent(store, { tokenHash: HASH, project: "SPIKE", name: "proof" });
    assert.equal((await store.getAgent(agent.id))?.status, "revoked");
  });
});
