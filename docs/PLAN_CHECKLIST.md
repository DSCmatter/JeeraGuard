# JiraGuard plan checklist

Checked against [PLAN.md](../PLAN.md) on 30 Nov 2026. A checked implementation item can rely on local tests. Phase completion boxes require the evidence specified in the plan. An unchecked item names the missing work or evidence.

## Invariants

- [x] Forge hosts the product and storage. Agent Jira calls use `asApp()`. The admin and issue-panel permission checks use the requesting Jira user's identity. [Manifest](../product/manifest.yml) and [Forge handler](../src/product/handler.ts).
- [ ] Fail closed on all audit storage failures. Reads withhold results and pending writes do not enter the queue if the audit append fails. Immediate writes can reach Jira before their audit append, and durable admin reporting of those failures remains open. [MCP handler](../src/gate/handle.ts).
- [x] Agent policy restricts projects, tools, and editable fields. [Policy](../src/policy/decide.ts) and [MCP handler](../src/gate/handle.ts).
- [ ] Exactly one audit event per MCP call under all conditions. Normal paths are tested. Exact deployed counts and behavior when audit storage itself fails remain open. [MCP tests](../src/gate/handle.test.ts) and [requirements check](REQUIREMENTS_CHECK.md).
- [x] Agent records store SHA-256 hashes, and agent creation displays the raw token once. Live inspection of the stored hash remains open under Phase 8. [Token code](../src/auth/token.ts) and [admin tests](../src/admin/desk.test.ts).
- [x] Search adds the project clause and filters returned issue keys. [Policy](../src/policy/decide.ts) and [MCP tests](../src/gate/handle.test.ts).
- [x] Approval-mode writes wait for an admin decision. [Approval tests](../src/approval/queue.test.ts) and [live transition evidence](evidence/phase8/complete-run/verify-transition.json).
- [x] Recognized Jira prose fields are wrapped in the untrusted-content marker. [Guard tests](../src/guard/untrusted.test.ts).

## Starting requirements

- [ ] Confirm Codegeist's prior-work rule. The question remains open in [PRD §7](PRD.md#7-open-questions).
- [x] Establish Forge access and a Jira development site. The product manifest and saved development deployment evidence supersede the starting snapshot. [Deployment record](evidence/phase8/approval-fix-deploy.txt).
- [x] Locate the current runtime modules. The Forge entry point is `src/product/handler.ts`. MCP dispatch is `src/gate/handle.ts`. The product manifest lives in `product/`. [Manifest](../product/manifest.yml).

## Phase 0. Prove the transport

- [x] Scaffold and deploy the Forge spike.
- [x] Implement stateless HTTP JSON-RPC for initialize, tool listing, and tool calls.
- [x] Require a bearer token and return the documented 401 response. Invalid and revoked cases also have later product evidence.
- [x] Ship `guard_whoami`.
- [x] Try the MCP SDK in Forge and record the decision to use direct JSON-RPC dispatch.
- [x] Run MCP Inspector against the deployed spike.
- [ ] Record all measured limits and clear the verification placeholders. The webtrigger timeout was not exercised to termination. The admin-page placeholder still describes spike-era status.
- [ ] Completion. The Inspector round trip and 401 are recorded. The timeout measurement remains open.

Evidence is in the [spike](../spike/mcp-webtrigger/) and [architecture, sections 3, 4, 7, and 10](ARCHITECTURE.md).

## Marketplace track

- [ ] Prepare the listing packet. The description, data-handling notes, and admin screenshots exist. A completed packet with scope justification is unrecorded.
- [ ] Hand off the listing or review ticket to the submitter. No handoff is recorded.
- [ ] Add the link or ticket to both submission documents.
- [ ] Completion. No listing link or review ticket appears in the repo.

See the [submission draft](SUBMISSION.md) and [requirements check](REQUIREMENTS_CHECK.md).

## Phase 1. Storage and domain types

- [ ] Add the four records and the planned Forge entity indexes. The four records use KVS and memory. The manifest declares a custom entity for locks only.
- [x] Implement the record operations used by P0. Audit writes append entries. Phase 10 adds keyed audit lookup for Revert.
- [x] Generate tokens, resolve stored hashes, and revoke agents.
- [x] Wire `npm test` and exercise token hashing and revocation.
- [x] Completion. The local record round trips and hash-only storage assertions pass. The custom indexes remain an open item above.

See [record types](../src/domain/records.ts), [memory tests](../src/storage/memory.test.ts), [KVS tests](../src/storage/kvs.test.ts), and the [manifest](../product/manifest.yml).

## Phase 2. Registry and policy

- [x] Implement pure `decide` with allow, deny, and approval outcomes.
- [x] Enforce tool, project, and write-mode rules, including empty allow-lists.
- [x] Test actionable denial text and the opaque project denial.
- [x] Create, list, and revoke agents. Show the token once. Reject the next call after revocation.
- [x] Table-test allowed and forbidden projects, an ungranted tool, all write modes, and revoked credentials.
- [x] Completion. Policy tests pass and the revoked-token case also has live evidence.

See [policy tests](../src/policy/decide.test.ts), [admin tests](../src/admin/desk.test.ts), and the [live revocation result](evidence/phase8/complete-run/adversarial-results.json).

## Phase 3. Jira tools

- [x] Return agent and policy details through `guard_whoami`.
- [x] Implement the seven P0 Jira tools.
- [x] Validate issue keys, JQL and body sizes, and result limits.
- [x] Prefix Jira comments with the agent name.
- [x] Restrict `tools/list` to granted tools and publish their annotations.
- [x] Parse, authenticate, and apply policy before denying, holding, or executing. Audit malformed requests.
- [x] Completion. The plan records the historical scoped read and comment proof. MCP tests check the catalog and the forbidden-project denial.

See the [Phase 3 record](../PLAN.md#phase-3--jira-tools), [MCP tests](../src/gate/handle.test.ts), and [requirements check](REQUIREMENTS_CHECK.md).

## Phase 4. Audit

- [x] Record call outcome, agent, tool, target, timestamp, and request ID on normal paths.
- [x] Store before and after data for executed field writes. Phase 10 adds the admin disclosure.
- [x] Support agent, outcome, and date filters over the recent audit page.
- [ ] Verify audit failure handling end to end. Immediate writes can precede the final append. A post-write failure is logged or returned to the caller, and durable admin reporting remains open.
- [ ] Completion. A local test verifies the allowed read, denial, and auth failure. Exact live counts, filter results, and before/after detail are open.

See [MCP tests](../src/gate/handle.test.ts), [admin tests](../src/admin/desk.test.ts), and [P0-5 evidence](REQUIREMENTS_CHECK.md#p0-acceptance-evidence).

## Phase 5. Approvals

- [x] Persist a pending action and show its ID and diff before any Jira write.
- [x] Render the admin queue with agent, target, and diff.
- [x] Recheck the active agent and current policy on approval. Apply an authorized action once and record the result. Rejecting leaves Jira unchanged.
- [x] Refuse a missing issue or a before-state conflict before writing.
- [x] Return the specified held-for-approval instructions.
- [ ] Completion. The live transition was held then applied, and explicit rejection left Jira unchanged. Capture the transition's exact audit pair and the rejected row in the admin UI.

See [queue tests](../src/approval/queue.test.ts), [transition proof](evidence/phase8/complete-run/verify-transition.json), and [rejection proof](evidence/phase8/complete-run/verify-reject.json).

## Phase 6. Content guard

- [x] Wrap supported user-authored fields in the untrusted-content marker and default to annotate.
- [x] Flag matching content in MCP responses and the audit log with reason codes.
- [x] Keep the test corpus and report the measured hit rate. The local fixture rate is 8 of 10.
- [x] Store the policy mode. Phase 10 implements redact and block.
- [ ] Completion. Live results show a flagged description and the audit flag. Capture the plan's exact seeded-comment case.

See the [guard corpus](../src/guard/untrusted.test.ts) and [P0-7 evidence](REQUIREMENTS_CHECK.md#p0-acceptance-evidence).

## Phase 7. Admin page

- [x] Create agents, show the token once, edit policy, revoke, and show last use.
- [x] List approvals and their diffs. Provide Approve and Reject.
- [x] Show audit rows, filters, and injection flags. Phase 10 adds before/after details locally.
- [x] Show the setup hint for an empty audit.
- [x] Show the MCP endpoint on the Agents tab.
- [ ] Completion. The independent fresh-site review took about 10 minutes with Jira setup prepared. The exact README-to-Inspector-to-audit path and under-10-minute target lack direct proof.

See the [admin UI](../product/src/frontend/App.jsx), [reviewer quick start](../README.md#11-reviewer-quick-start-on-a-fresh-site), and [P0-8 evidence](REQUIREMENTS_CHECK.md#p0-acceptance-evidence).

## Phase 8. P0 proof

- [ ] Record a seed that matches the planned comment fixture and answer the MCP evaluation questions. Project and issue keys are recorded. Existing live injection proof uses a description.
- [ ] Verify all P0-1 through P0-8 acceptance lines on the same deployed app. The tracked gaps include stored hash inspection, audit counts and filters, the rejected admin row, and setup timing.
- [x] Prove the two demo flows. An allowed read/comment and a held/approved write have live evidence.
- [ ] Verify the exact malicious comment, flag, and held write sequence. The recorded sequence uses flagged description text and a held comment.
- [x] Run the adversarial matrix. Checked-in results record 54 of 54 passes and zero policy bypasses.
- [ ] Completion. Local tests pass and the matrix is recorded. The remaining P0 live evidence is open.

See the [requirements check](REQUIREMENTS_CHECK.md), [session notes](SESSION_TESTING.md), and [54-case result](evidence/phase8/complete-run/adversarial-results.json).

## Phase 9. Rovo modules

- [ ] Confirm the separate owner's Rovo action and skill in the integration branch.
- [ ] Confirm the Rovo denial and audit outcome match MCP.
- [ ] Completion. Confirm allowed and denied Rovo calls and record the module keys in the requirements check.

The Phase 9 owner is handling this work. This checkout contains no Rovo modules and does not establish the separate branch's status. [Manifest](../product/manifest.yml).

## Phase 10. P1

### P1-1. Revert

- [x] Show recorded before and after values and a Revert action for eligible audit rows.
- [x] Restore stored values and record a linked `reverted` event. Refuse existing conflicts and duplicate attempts.
- [ ] On development, update labels, revert them from Audit, and capture the restored Jira value and linked audit row. Repeat after editing the field in Jira and capture the refusal.

Revert uses Jira's read and update endpoints. A human edit between those requests can race the update. Legacy transition rows that record only the transition ID lack the destination status needed for comparison. [Revert code](../src/admin/revert.ts) and [admin tests](../src/admin/desk.test.ts).

### P1-2. Field allow-list

- [x] An agent with labels permission can update `labels`. The MCP test accepts the allowed path and rejects an update containing `assignee` before queueing it.
- [ ] On the team's development installation, capture a labels-only update and the exact denial for `assignee`, with the editable list and unchanged assignee. The reviewer-owned deployment proved labels and denied `summary`. [Reviewer PR](https://github.com/DSCmatter/JiraGuard/pull/11).

### P1-3. Rate limits

- [x] Enforce per-agent read and write quotas, return the retry wait, and show an alert for throttles recorded in the recent audit.
- [ ] On development, exceed one test agent's read quota, capture the response and retry wait, and refresh the admin page to capture the alert.

### P1-4. Issue panel

- [x] Declare a Jira issue panel backed by a bounded per-issue index and Jira-user access checks. New events are indexed as they arrive. Existing events appear after the scheduled backfill runs.
- [ ] On development, open two issues and verify each panel lists only that issue's events.

### P1-5. Injection modes

- [x] Set the mode per agent. Annotate is the default, redact replaces every matched span, and block withholds the flagged field. All three record guard reasons.
- [ ] On development, run the same seeded read in all three modes and capture the field and matching audit flag.

### P1-6. Audit export

- [x] Export audit history in JSON and CSV using the last applied admin filters. Local tests cover excluded rows and CSV escaping.
- [ ] On development, apply filters, download both formats, and compare the matching rows and values.

### Issue creation

- [x] Scope issue creation to granted projects and reuse deny, approve, and allow write modes. Record the created issue key when available.
- [ ] On development, capture project denial, a held request that creates nothing before approval, a single creation after approval, and immediate creation with allow mode.

### Completion

- [x] Run `npm test` on the Phase 10 branch.
- [x] Record the implementation and deployment evidence separately in [REQUIREMENTS_CHECK.md](REQUIREMENTS_CHECK.md#phase-10-acceptance).
- [ ] Complete all development-site acceptance checks above on the PR build.

## Phase 11. Submission package

- [ ] Add the complete third-party and AI-use disclosure table. The README has a short disclosure.
- [ ] Update the judge instructions to match the deployed controls and seed. The draft names a Triager preset and a malicious comment absent from the recorded run.
- [x] An independent reviewer reported installing on a fresh site and completing the README smoke test and approval against commit `152a385`. Repeat if the submission installation or instructions change. [Fresh-site smoke](evidence/phase8/fresh-site-smoke.txt).
- [ ] Publish a public demo under five minutes with the attack beat and deployed behaviors. Record the URL.
- [ ] Record the repo secrets scan and review the video for credentials.
- [ ] Select Apps for Software Teams and the Atlassian MCP bonus in the submission. Confirm the Agents and Marketplace bonus evidence first.
- [ ] Update the requirements check to the submission-day snapshot.
- [ ] Completion. The public video URL and several submission checkboxes are open.

See [SUBMISSION.md](SUBMISSION.md) and [REQUIREMENTS_CHECK.md](REQUIREMENTS_CHECK.md).

## Schedule and ownership

- [ ] Close the remaining P0 proof and Marketplace handoff ahead of submission work. The Phase 9 owner is working separately.
- [ ] Protect the 19 Dec package date. All seven Phase 10 items fit the local implementation pass on 30 Nov. The schedule still depends on development-site acceptance and the remaining submission tasks.
