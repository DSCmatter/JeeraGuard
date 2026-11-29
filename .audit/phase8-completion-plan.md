# Phase 8 proof run

- [x] Read the Principles section of the poteto-mode skill.
- [x] Phase A: Frame.
- [x] Phase B: Design the workflow.
- [ ] Phase C: Run the loop.
  - [x] Run the live adversarial matrix. All 54 cases passed with zero policy bypasses, including next-request denial after a real revocation. [Run results](../docs/evidence/phase8/complete-run/adversarial-results.json)
  - [ ] Verify the persisted token hash with a live storage read.
- [ ] Phase D: Keep the audit trail.
  - [x] Save evidence of the pending and approved audit events for the live Jira comment. [Approval evidence](../docs/REQUIREMENTS_CHECK.md)
  - [ ] Verify exact audit event counts, write before-and-after details, and agent, outcome, and date filters. Capture the rejected event in the admin tab.
- [ ] Phase E: Verify and hand back.
  - [x] Record the independent fresh-site install, passing smoke test, and successful comment approval. [Reviewer evidence](../docs/REQUIREMENTS_CHECK.md#independent-fresh-site-review)
  - [ ] Confirm the setup time against the acceptance target. The reviewer reported approximately ten minutes with the Jira site, project, and issue prepared beforehand.
  - [ ] Close the [remaining Phase 8 acceptance checks](../docs/REQUIREMENTS_CHECK.md#remaining-phase-8-gates).

Done means every P0 acceptance line has live evidence, actual policy bypasses are zero across the named adversarial cases, and the independent reviewer completes README setup on a fresh site within ten minutes. A blocked reviewer or inaccessible site is not a pass.

1. Record a repeatable adversarial request table with unique IDs and explicit assertions.
2. Verify existing seed values and a real forbidden-project fixture.
3. Test actual transition, assignment and permitted field change, recording and restoring fixture values.
4. Verify approve, reject, deny and allow behavior, registry hashes and next-request revocation.
5. Correlate requests with stored audit rows and exercise admin filters. Inspect before/after data directly.
6. Complete the optional proof-bootstrap regression, build and prepare production distribution.
7. Hand the install link and README to the independent friend. Record their run rather than claiming to be that tester.
8. Refresh requirements evidence, run relevant checks and independently audit the result.

Throughput checkpoint. One script covers at least fifty named adversarial cases. Browser work is reserved for admin state and confirmations. Evidence is captured in small request batches so the newest-fifty audit limit cannot silently invalidate a count.

Scope is the Phase 8 proof. Keep rejected actions terminal. Use SPIKE-1 as the existing disposable fixture and restore its assignment/status/labels. Raw tokens stay outside committed files. Production deployment and distribution controls need their applicable final approval after preparation.
