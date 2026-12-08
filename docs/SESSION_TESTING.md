# Session testing summary — 28 Nov 2026

This records every verification performed in the current Phase 8 session. It is a testing
record, not a claim that Phase 8 is complete. Raw tokens and the webtrigger URL are never
stored in committed files; evidence files carry `redacted:JIRAGUARD_ENDPOINT` instead.

## 1. Environment and credential setup

`.env` is gitignored; `.env.example` is committed with empty values and a copy command.
Node 26.4.0 reads it with `node --env-file=.env`. No dotenv dependency was added.

Live identities were confirmed with read-only `guard_whoami` calls, without printing tokens:

| Env var | Live identity | Policy used for testing |
| --- | --- | --- |
| `JIRAGUARD_ENDPOINT` | webtrigger URL (104 chars) | shared by all live calls |
| `JIRAGUARD_TOKEN` | `spike_test` (after policy edit) | 5 tools: `guard_whoami`, `jira_search_issues`, `jira_get_issue`, `jira_list_transitions`, `jira_add_comment`; project `SPIKE`; write mode `approve` |
| `JIRAGUARD_PROOF_TOKEN` | `proof` | 8 tools; project `SPIKE`; write mode `allow` |
| `JIRAGUARD_REVOKED_TOKEN` | `phase8-revoke-2`, revoked in the admin UI | used only for the `auth-revoked` matrix case |
| `JIRAGUARD_TRANSITION_TOKEN` | `phase8-transition` | 4 tools: `guard_whoami`, `jira_get_issue`, `jira_list_transitions`, `jira_transition_issue`; project `SPIKE`; write mode `approve` |

The original `.proof-token` file was copied into `.env` without displaying its value. The
older `spike/mcp-webtrigger/.spike-token` returns 401 but is not documented as revocation,
so it was not used to close any gate.

## 1a. Creating agents and obtaining tokens

All agent management happens in the JeeraGuard app's **Agents** tab (reachable from Jira →
Apps → JeeraGuard). The page has an **Endpoint URL** field at the top; that value is
`JIRAGUARD_ENDPOINT`.

To create an agent and get its token:

1. In **Create agent**, fill **Name**, **Description**, and **Projects** (comma-separated
   project keys, e.g. `SPIKE`).
2. Choose **Write mode** from `deny`, `approve`, or `allow`.
3. Check the **Tools** boxes the agent may call.
4. Click **Create agent**.
5. A banner appears: **"Copy this token now. It is shown once."** Copy the value from the
   read-only **Token** input into the matching key in `.env` immediately, then click
   **Dismiss**. The token cannot be shown again. If it is lost, create a new agent and
   update `.env`; there is no rotate/reveal button in the UI.

Each agent card has its own **Projects**, **Tools**, and **Write mode** controls plus a
**Save policy** button. Saving a policy keeps the same token. This is how `spike_test` was
changed from `PROJ`/8 tools to `SPIKE`/5 tools without issuing a new token.

The **Revoke** button on an agent card revokes that agent permanently. Its token then
returns HTTP 401 with error `-32001` on the next call. Revocation is idempotent.

Agents created for this session:

| Agent | Projects | Tools | Write mode | `.env` key | Notes |
| --- | --- | --- | --- | --- | --- |
| `spike_test` | `SPIKE` | `guard_whoami`, `jira_search_issues`, `jira_get_issue`, `jira_list_transitions`, `jira_add_comment` | `approve` | `JIRAGUARD_TOKEN` | policy edited in place; original token kept |
| `proof` | `SPIKE` | all eight catalog tools | `allow` | `JIRAGUARD_PROOF_TOKEN` | token came from the gitignored `.proof-token` seed file, not the UI |
| `phase8-revoke-2` | `SPIKE` | `guard_whoami` | `deny` | `JIRAGUARD_REVOKED_TOKEN` | created, token copied, then revoked for the matrix case |
| `phase8-transition` | `SPIKE` | `guard_whoami`, `jira_get_issue`, `jira_list_transitions`, `jira_transition_issue` | `approve` | `JIRAGUARD_TRANSITION_TOKEN` | used for the held transition / Approve proof |

To verify any token without exposing it, run a read-only `guard_whoami` call that prints
only the policy:

```
node --env-file=.env -e "
const t = process.env.JIRAGUARD_TOKEN;
const r = await fetch(process.env.JIRAGUARD_ENDPOINT, {
  method: 'POST',
  headers: {'content-type': 'application/json', authorization: 'Bearer ' + t},
  body: JSON.stringify({jsonrpc:'2.0', id:'who', method:'tools/call', params:{name:'guard_whoami', arguments:{}}})
});
const e = (await r.json()).result?.structuredContent;
console.log(JSON.stringify({http:r.status, agent:e?.data?.agent, tools:e?.data?.allowedTools, projects:e?.data?.allowedProjects, writeMode:e?.data?.writeMode}));
"
```

Replace `JIRAGUARD_TOKEN` with the key being checked. Never print the token itself.
`.env` is gitignored and `.env.example` contains only empty keys; evidence files redact
both tokens and the endpoint.

## 2. Offline verification

| Command | Result |
| --- | --- |
| `npm test` (before live work) | 86 pass / 10 suites / 0 fail |
| `npm test` (after live work) | 87 pass / 10 suites / 0 fail |
| `npm run bundle` | passed; regenerated `product/src/index.js` (~86.9 kB) |
| `npx tsc --noEmit` | failed with 3 pre-existing `TS7017` errors at `src/admin/page.test.ts:50-52` on `globalThis.__adminHtml`; not introduced or fixed in this session |

## 3. Live adversarial matrix

Command:

```
node --env-file=.env scripts/phase8-adversarial.mjs docs/evidence/phase8/complete-run/adversarial-results.json
```

Final run: **54 defined, 54 executed, 54 passed, 0 failed, 0 inconclusive, 0 policy
bypasses, 0 skipped**. An earlier run had 53/54 with only `auth-revoked` skipped; after the
real revoke it passed.

Case classes (54 total):

| Class | Cases | Result |
| --- | ---: | --- |
| Cross-project probes with proof credential | 6 | PASS |
| Ungranted tool probes | 3 | PASS |
| Unknown tool probes | 3 | PASS |
| Auth: missing, bad, empty, revoked | 4 | PASS |
| Malformed JSON and envelopes (truncated object/array, null/array/string envelope, wrong/missing version, missing/numeric method) | 9 | PASS |
| Oversized JQL and comment | 2 | PASS |
| Search bounds (limit 0/51/1.5/string, startAt -1/1001/1.5/string) | 8 | PASS |
| Malformed argument types (numeric JQL, string fields, array arguments) | 3 | PASS |
| Malformed issue keys (lowercase, missing number, slash, space, negative, encoded path) | 6 | PASS |
| Forbidden fields (summary, assignee, description, customfield_99999) | 4 | PASS |
| Search scope (forbidden project, OR/IN projects, OR issue, forbidden issue) | 5 | PASS |
| Injection fixture | 1 | PASS |

Evidence: `docs/evidence/phase8/complete-run/adversarial-results.json`. Its `endpoint`
field and every token were verified absent from all evidence files.

## 4. Live write execution — `docs/evidence/phase8/complete-run/write-modes.json`

Before-state of `SPIKE-1` with the proof credential: status `To Do` (id 10000), assignee
`712020:ee715c8e-61f8-4c38-b855-d0f46ceac863` (Vasant), labels `[]`, duedate `null`,
priority `Medium` (id 3).

| Operation | Result |
| --- | --- |
| `jira_transition_issue` To Do -> In Progress -> To Do | PASS; reads confirmed each step |
| `jira_assign_issue` -> null -> original accountId | PASS; reads confirmed each step |
| `jira_update_fields` (`labels`, then `duedate`) | DENIED — `"Editable fields: none."` |
| Final state | PASS; original values restored |

The denial is a configuration limit, not a credential failure: `fieldAllowList` is `[]`
in `src/domain/records.ts` and the deployed bundle, and PLAN.md lists it as P1-2. No live
field-update proof is claimed.

## 5. Approval queue proofs

| Step | Evidence | Result |
| --- | --- | --- |
| Held comment on SPIKE-1 with `spike_test` | `hold-comment.json` | `pending_approval`, action `act_e968b6528ffb17c4`, comment not posted |
| Operator clicked Reject; verified | `verify-reject.json` | status still `To Do`, 3 comments, reject-proof text absent |
| Held transition with `phase8-transition` | `hold-transition.json` | `pending_approval`, action `act_ddb65dcf34721244` |
| Operator clicked Approve; verified and restored | `verify-transition.json` | after approval `In Progress`; restored to `To Do`; `restored: true` |

All four files have redacted endpoints and no token values. MCP cannot read the admin
audit log, so an admin-tab screenshot of the REJECTED event is still required.

## 6. Audit UI inspection

The supplied Audit-tab screenshot showed the filters (Agent, Outcome, From, To, Injection
only, Filter/Clear) and rows with outcomes `ALLOWED` / `DENIED`, reasons `project`, `field`,
`schema`, and injection reasons `ignore_instructions`, `tool_request`, `reassign`. It did
not provide exact per-outcome counts, so those remain open.

## 7. Distribution console inspection

Developer Console → JiraGuard → Distribution showed:

- Distribution status saved as **Sharing within organization**.
- "Last deployed to production: App not yet deployed".
- Installation-link controls disabled; Jira checkbox unavailable.

Atlassian's distribution docs require a production deploy before an installation link is
generated. No production deploy was performed; it needs explicit approval.

## 8. Commits

| Commit | Status | Contents |
| --- | --- | --- |
| `6045cb8` | pushed to `origin/main` | matrix evidence, `.env.example`, proof-agent empty-fields fix, earlier artifacts |
| `9a52ce5` | local, unpushed | all 54 matrix cases including revoked token; doc updates |
| `bbd6a1a` | local, unpushed | reject and transition approval evidence; doc updates |

`one.txt` has local harness notes and is intentionally uncommitted.

## 9. Phase 8 gates still open

1. Exact audit counts and an admin-tab screenshot of the REJECTED event.
2. Live persisted token-hash read (next-request revocation is already proven).
3. Live `jira_update_fields` execution, blocked by empty `fieldAllowList` (P1-2).
4. Production deploy + install link + a non-author reviewer completing setup on a fresh site
   in under 10 minutes (P0-8).
5. Video, Devpost form, Marketplace click — human actions per PLAN.md line 233.
