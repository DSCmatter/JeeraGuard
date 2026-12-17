# JeeraGuard Marketplace listing draft

## Listing fields

| Field | Draft value |
| --- | --- |
| App name | JeeraGuard |
| Product | Jira Cloud |
| Categories | Security and compliance, Administrative tools |
| Keywords | Audit, User permissions, Automation |
| Payment model | Free |
| Documentation | [JeeraGuard docs](https://dscmatter.me/JeeraGuard/) |
| Privacy policy | [Privacy policy](https://dscmatter.me/JeeraGuard/privacy/) |
| Terms | [Terms of service](https://dscmatter.me/JeeraGuard/terms/) |
| Contact | [vasantmogia05@gmail.com](mailto:vasantmogia05@gmail.com) |
| App logo | [144 × 144 PNG](jeeraguard-icon.png) |

**Tagline**

Set Jira access for AI agents, review proposed changes, and see what each agent did.

**Summary**

JeeraGuard gives Jira Cloud admins a revocable token and policy for each connected AI agent. Limit access by project and tool, review proposed writes in Jira, and trace outcomes in the audit log.

**More details**

Connect an AI agent through the Model Context Protocol (MCP) and give it its own revocable token. Choose which Jira projects and tools the agent can use. Set writes to run immediately, wait for a Jira admin to approve them, or be denied.

Review proposed comments and other issue changes in Jira. Use the audit log and issue activity panel to see what happened, then filter and export events as CSV or JSON. Set read and write quotas per agent. Configure how JeeraGuard handles issue text that matches its instruction-detection rules.

**Release summary**

Per-agent Jira access, write approvals, and audit history.

## Highlights and screenshots

Capture these views on a Jira test site with sample issues. Keep tokens and customer data out of the images. Atlassian specifies three highlights, with a 1840 × 900 or 920 × 450 screenshot and a 580 × 330 crop for each. The existing logo is ready. The Jira screenshots and Marketplace banner still need to be prepared. [Atlassian asset specifications](https://developer.atlassian.com/platform/marketplace/building-your-presence-on-marketplace/)

| Highlight | Summary | Screenshot caption |
| --- | --- | --- |
| Set access for each agent | Choose the Jira projects and tools an agent can use. Revoke its token when it no longer needs access. | In Agents, a Jira admin limits an agent to a test project and selects the tools it can call. |
| Review proposed Jira changes | Hold a permitted write until a Jira admin approves or rejects it. | In Approvals, a Jira admin reviews a proposed comment and its target issue before deciding whether to post it. |
| See what each agent did | Trace agent outcomes, inspect recorded changes, and export filtered events. | In Audit, a Jira admin filters activity and expands an event to inspect the recorded change. |

## Reviewer walkthrough

1. Install the production Forge app on a clean Jira Cloud test site. Open **Apps > JeeraGuard** as a Jira admin.
2. In **Agents**, create a test agent with access to one project. Grant `guard_whoami`, `jira_get_issue`, and `jira_add_comment`. Set **Write mode** to `approve`.
3. Connect an MCP client using the endpoint and the agent token. Confirm the configured policy with `guard_whoami`, then read an issue in the allowed project with `jira_get_issue`.
4. Propose a harmless comment on that issue. The tool should return `pending_approval`. In **Approvals**, approve the proposal and check that the comment appears in Jira.
5. Find the result under **Audit** and on the issue's **JeeraGuard activity** panel. Revoke the test agent when finished.

See the [user guide](https://dscmatter.me/JeeraGuard/user-guide/) and [developer guide](https://dscmatter.me/JeeraGuard/developer-guide/) for setup and smoke-test instructions.

## Privacy and security notes for the form

| Scope | Why JeeraGuard requests it |
| --- | --- |
| `read:jira-work` | Search and read issues, check project and issue permissions, and read values for approval and audit views. |
| `write:jira-work` | Post comments, transition and assign issues, update permitted fields, or create issues when the agent's policy permits the action. |
| `storage:app` | Store agent policies, token hashes, pending changes, audit events, and issue-activity indexes in Forge. |

- The app runs on Forge and the production manifest declares no external egress. The app returns permitted Jira results to the MCP client that calls it. Disclose that client data flow separately from the app's storage and outbound requests.
- Pending actions and audit snapshots can retain proposed comment text and assignee or reviewer account IDs. Confirm the applicable personal-data reporting, erasure, and retention requirements before answering the Marketplace questionnaire. The current manifest has no `report:personal-data` scope. [Forge user privacy guide](https://developer.atlassian.com/platform/forge/user-privacy-guidelines/)
- The Forge production workflow completed successfully for `e3fbb6c`. Forge reports an up-to-date Jira test-site installation on production version 2. A fresh install and the reviewer walkthrough still need verification. Confirm the correct app and distribution setting in the Atlassian Developer Console. [Production workflow run](https://github.com/DSCmatter/JeeraGuard/actions/runs/48147892876) · [Forge listing requirements](https://developer.atlassian.com/platform/marketplace/listing-forge-apps/)
- Confirm the Marketplace Partner profile and support channel before submitting. Complete the Privacy and Security tab with the reviewed disclosures. [Atlassian app approval guidelines](https://developer.atlassian.com/platform/marketplace/app-approval-guidelines/)
