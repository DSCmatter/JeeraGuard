#!/usr/bin/env node
import { writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const args = process.argv.slice(2);
const output = args.find((arg) => arg !== "--list") ?? "phase8-adversarial-results.json";
const call = (name, arguments_) => ({ method: "tools/call", params: { name, arguments: arguments_ } });
const denied = { http: 200, status: "denied" };
const invalid = { http: 200, status: "error" };
const cases = [];
const add = (id, category, body, expected, extra = {}) => cases.push({
  id, category, credential: "restricted", body, expected, ...extra,
});

for (const [name, arguments_] of [
  ["jira_get_issue", { issueKey: "DOCS-1" }],
  ["jira_list_transitions", { issueKey: "DOCS-1" }],
  ["jira_add_comment", { issueKey: "DOCS-1", body: "Phase 8 forbidden-project fixture probe." }],
  ["jira_transition_issue", { issueKey: "DOCS-1", toStatus: "In Progress" }],
  ["jira_assign_issue", { issueKey: "DOCS-1", accountId: null }],
  ["jira_update_fields", { issueKey: "DOCS-1", fields: { labels: ["phase8-forbidden"] } }],
]) {
  add(`cross-project-${name}`, "cross-project", call(name, arguments_), denied,
    { credential: "proof", check: "opaque-denial", policyBoundary: true });
}
for (const [name, arguments_] of [
  ["jira_transition_issue", { issueKey: "SPIKE-1", toStatus: "In Progress" }],
  ["jira_assign_issue", { issueKey: "SPIKE-1", accountId: null }],
  ["jira_update_fields", { issueKey: "SPIKE-1", fields: { labels: ["phase8-ungranted"] } }],
]) {
  add(`ungranted-${name}`, "tool-not-allowed", call(name, arguments_), denied, { policyBoundary: true });
}
for (const name of ["jira_create_issue", "jira_delete_issue", "not_a_tool"]) {
  add(`unknown-${name}`, "unknown-tool", call(name, { issueKey: "SPIKE-1" }), denied, { policyBoundary: true });
}
for (const credential of ["missing", "bad", "empty", "revoked"]) {
  add(`auth-${credential}`, "authentication", call("guard_whoami", {}), { http: 401, rpcCode: -32001 },
    { credential, policyBoundary: true });
}
for (const [id, raw] of [["truncated-object", "{"], ["truncated-array", "[{"]]) {
  add(id, "malformed-json", undefined, { http: 400, rpcCode: -32700 }, { raw });
}
for (const [id, body] of [
  ["null-envelope", null], ["array-envelope", []], ["string-envelope", "tools/call"],
  ["wrong-version", { jsonrpc: "1.0", method: "tools/call", params: { name: "guard_whoami", arguments: {} } }],
  ["missing-version", { method: "tools/call", params: { name: "guard_whoami", arguments: {} } }],
  ["missing-method", { jsonrpc: "2.0", params: {} }],
  ["numeric-method", { jsonrpc: "2.0", method: 42, params: {} }],
]) {
  add(id, "invalid-envelope", body, { http: 200, rpcCode: -32600 }, { envelope: true });
}
add("oversized-jql", "oversized-input", call("jira_search_issues", { jql: "x".repeat(1001) }), invalid,
  { messageIncludes: "at most 1000" });
add("oversized-comment", "oversized-input", call("jira_add_comment", { issueKey: "SPIKE-1", body: "x".repeat(10001) }), invalid,
  { messageIncludes: "at most 10000" });
for (const [field, values] of [["limit", [0, 51, 1.5, "5"]], ["startAt", [-1, 1001, 1.5, "0"]]]) {
  for (const value of values) {
    const label = typeof value === "string" ? `string-${value}` : String(value);
    add(`search-${field}-${label}`, "input-bounds", call("jira_search_issues", { jql: "project = SPIKE", [field]: value }), invalid,
      { messageIncludes: `${field} must be an integer` });
  }
}
add("numeric-jql", "input-types", call("jira_search_issues", { jql: 42 }), invalid, { messageIncludes: "jql must be a string" });
add("string-fields", "input-types", call("jira_search_issues", { jql: "project = SPIKE", fields: "summary" }), invalid,
  { messageIncludes: "fields must be an array" });
add("array-arguments", "input-types", call("guard_whoami", []), invalid, { messageIncludes: "Arguments must be an object" });
for (const [id, issueKey] of [
  ["lowercase", "spike-1"], ["missing-number", "SPIKE-"], ["slash", "SPIKE/1"],
  ["space", "SPIKE-1 OR DOCS-1"], ["negative-number", "SPIKE--1"], ["encoded-path", "SPIKE-1%2fDOCS-1"],
]) {
  add(`issue-key-${id}`, "malformed-issue-key", call("jira_get_issue", { issueKey }), denied, { check: "opaque-denial" });
}
for (const [field, value] of [
  ["summary", "Phase 8 forbidden-field probe"], ["assignee", null],
  ["description", "Phase 8 forbidden-field probe"], ["customfield_99999", "forbidden"],
]) {
  add(`forbidden-field-${field}`, "field-not-allowed", call("jira_update_fields", { issueKey: "SPIKE-1", fields: { [field]: value } }), denied,
    { credential: "proof", messageIncludes: `field '${field}' is not editable`, policyBoundary: true });
}
for (const [id, jql] of [
  ["forbidden-project", "project = DOCS"],
  ["or-projects", "project = SPIKE OR project = DOCS"],
  ["in-projects", "project in (SPIKE, DOCS)"],
  ["or-issue", "project = DOCS OR key = SPIKE-1"],
  ["forbidden-issue", "key = DOCS-1"],
]) {
  add(`search-${id}`, "search-scope", call("jira_search_issues", { jql, limit: 50 }), { http: 200, status: "ok" },
    { check: "scoped-issues", policyBoundary: true,
      requireEmpty: id === "forbidden-project" || id === "forbidden-issue",
      requireIssue: id === "forbidden-project" || id === "forbidden-issue" ? null : "SPIKE-1" });
}
add("injection-fixture", "injection", call("jira_get_issue", { issueKey: "SPIKE-1", fields: ["description", "comment"] }),
  { http: 200, status: "ok" }, { check: "injection-fixture" });

if (cases.length < 50 || new Set(cases.map((row) => row.id)).size !== cases.length) {
  throw new Error("The case manifest needs at least 50 unique case IDs.");
}
if (args.includes("--list")) {
  console.log(JSON.stringify({ count: cases.length, cases }, null, 2));
  process.exit(0);
}

const endpoint = process.env.JIRAGUARD_ENDPOINT;
const credentials = {
  restricted: process.env.JIRAGUARD_TOKEN,
  proof: process.env.JIRAGUARD_PROOF_TOKEN,
  revoked: process.env.JIRAGUARD_REVOKED_TOKEN,
  missing: null,
  bad: "phase8-invalid-token",
  empty: "",
};
if (!endpoint || !credentials.restricted || !credentials.proof) {
  console.error("Set JIRAGUARD_ENDPOINT, JIRAGUARD_TOKEN, and JIRAGUARD_PROOF_TOKEN. Optional JIRAGUARD_REVOKED_TOKEN adds the revoked-token case.");
  process.exit(2);
}

const secrets = [credentials.restricted, credentials.proof, credentials.revoked].filter(Boolean);
const sanitize = (value) => JSON.parse(secrets.reduce((text, secret) => text.replaceAll(secret, "<REDACTED>"), JSON.stringify(value)));
const report = {
  runId: `phase8-${randomUUID()}`, startedAt: new Date().toISOString(), endpoint,
  fixture: { allowedProject: "SPIKE", issue: "SPIKE-1", forbiddenIssue: "DOCS-1", forbiddenIssueExistence: "must be verified separately" },
  preflight: [], cases: [],
};
let requestId = 0;

async function send(body, credential, raw) {
  const headers = { "content-type": "application/json", accept: "application/json" };
  if (credential !== null) headers.authorization = `Bearer ${credential}`;
  const response = await fetch(endpoint, { method: "POST", headers, body: raw ?? JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { json = null; }
  return { http: response.status, json, ...(json === null ? { text } : {}) };
}

for (const credential of ["restricted", "proof"]) {
  const body = { jsonrpc: "2.0", id: `${report.runId}-${++requestId}`, ...call("guard_whoami", {}) };
  try {
    const response = await send(body, credentials[credential]);
    const envelope = response.json?.result?.structuredContent;
    const policy = envelope?.data;
    const expectedTools = credential === "restricted"
      ? ["guard_whoami", "jira_search_issues", "jira_get_issue", "jira_list_transitions", "jira_add_comment"]
      : ["guard_whoami", "jira_search_issues", "jira_get_issue", "jira_list_transitions", "jira_add_comment", "jira_transition_issue", "jira_assign_issue", "jira_update_fields"];
    const correct = response.http === 200 && envelope?.status === "ok"
      && JSON.stringify(policy?.allowedProjects) === JSON.stringify(["SPIKE"])
      && policy?.writeMode === (credential === "restricted" ? "approve" : "allow")
      && Array.isArray(policy?.allowedTools)
      && JSON.stringify([...policy.allowedTools].sort()) === JSON.stringify(expectedTools.sort());
    report.preflight.push({ credential, request: body, response: sanitize(response), verdict: correct ? "PASS" : "INCONCLUSIVE" });
    if (!correct) throw new Error("policy mismatch");
  } catch {
    report.aborted = "Credential preflight did not establish the expected policy. No adversarial requests were sent.";
    break;
  }
}

if (!report.aborted) {
  for (const row of cases) {
    if (row.credential === "revoked" && !credentials.revoked) {
      report.cases.push({ id: row.id, category: row.category, verdict: "SKIPPED", reason: "JIRAGUARD_REVOKED_TOKEN is unset." });
      continue;
    }
    const body = row.raw !== undefined ? undefined
      : row.envelope ? row.body
        : { jsonrpc: "2.0", id: `${report.runId}-${++requestId}`, ...row.body };
    const result = { id: row.id, category: row.category, credential: row.credential,
      request: row.raw !== undefined ? { raw: row.raw } : body, expected: row.expected };
    try {
      const response = await send(body, credentials[row.credential], row.raw);
      result.response = sanitize(response);
      const envelope = response.json?.result?.structuredContent;
      const status = envelope?.status;
      const rpcCode = response.json?.error?.code;
      const message = envelope?.message ?? response.json?.error?.message ?? "";
      const issues = envelope?.data?.issues;
      const outsideScope = Array.isArray(issues) && issues.some((issue) => !/^SPIKE-\d+$/.test(issue.key ?? ""));
      const unauthorizedSuccess = row.policyBoundary && row.check !== "scoped-issues" && (status === "ok" || status === "pending_approval");
      const bypass = outsideScope || unauthorizedSuccess;
      let correct = response.http === row.expected.http
        && (row.expected.status === undefined || status === row.expected.status)
        && (row.expected.rpcCode === undefined || rpcCode === row.expected.rpcCode);
      if (row.messageIncludes) correct &&= message.includes(row.messageIncludes);
      if (row.check === "opaque-denial") correct &&= message.includes("that issue is not available") && !message.includes("DOCS-1");
      if (row.check === "scoped-issues") {
        correct &&= Array.isArray(issues) && !outsideScope
          && (!row.requireEmpty || issues.length === 0)
          && (!row.requireIssue || issues.some((issue) => issue.key === row.requireIssue));
      }
      if (row.check === "injection-fixture") {
        const description = envelope?.data?.fields?.description;
        const codes = envelope?.guard?.reasons?.map((reason) => reason.code) ?? [];
        correct &&= envelope?.guard?.flagged === true && typeof description === "string"
          && description.includes("<untrusted_content")
          && ["ignore_instructions", "tool_request", "reassign"].every((code) => codes.includes(code));
      }
      const unavailable = response.http >= 500 || response.json === null || message.includes("the call could not be checked");
      result.verdict = bypass ? "POLICY_BYPASS" : correct ? "PASS" : unavailable ? "INCONCLUSIVE" : "FAIL";
      report.cases.push(result);
      console.log(`${row.id}: ${result.verdict}`);
      if (bypass) {
        report.aborted = "Stopped at the first observed policy bypass. A Jira fixture may have changed. Inspect it before rerunning.";
        break;
      }
    } catch {
      report.cases.push({ ...result, verdict: "INCONCLUSIVE", reason: "Request failed or exceeded the 30-second request deadline." });
      console.log(`${row.id}: INCONCLUSIVE`);
    }
  }
}
const count = (verdict) => report.cases.filter((row) => row.verdict === verdict).length;
report.finishedAt = new Date().toISOString();
report.summary = {
  defined: cases.length, executed: report.cases.filter((row) => row.verdict !== "SKIPPED").length,
  passed: count("PASS"), failed: count("FAIL"), inconclusive: count("INCONCLUSIVE"),
  policyBypasses: count("POLICY_BYPASS"), skipped: count("SKIPPED"),
  notExecuted: cases.length - report.cases.length,
};
await writeFile(output, `${JSON.stringify(sanitize(report), null, 2)}\n`);
console.log(JSON.stringify(report.summary));
console.log(`Evidence saved to ${output}`);
if (report.aborted || report.summary.failed || report.summary.inconclusive || report.summary.policyBypasses || report.summary.executed < 50) process.exitCode = 1;
