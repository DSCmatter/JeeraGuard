# User guide

Use JeeraGuard to give an AI agent access to specific Jira projects and tools. To try the full workflow, use a Jira Cloud test site and an issue where you can post a test comment.

## Open JeeraGuard in Jira

If the app is already installed, open **Apps** and choose **JeeraGuard**. To install it on a test site, ask the app owner for a Forge installation link. Open the link, choose your site and Jira, then review and grant the requested permissions. A Jira admin sets up agent access and decides on proposed changes.

## Connect an MCP agent

1. Open **Agents**. Under **Create agent**, enter a name and the Jira project key for your test issue. Separate multiple project keys with commas.
2. Set **Write mode** to `approve`. Under **Tools**, select `guard_whoami`, `jira_get_issue`, and `jira_add_comment`. Add `jira_search_issues` if the agent needs to look up issues.
3. Select **Create agent**. Copy the token from the banner and save it in your client's secret store. JeeraGuard displays the token once.
4. Copy **Endpoint URL**. In your Model Context Protocol (MCP) client, configure a remote HTTP connection to that URL with the header `Authorization: Bearer <AGENT_TOKEN>`. Replace `<AGENT_TOKEN>` with the token you saved.
5. Call `guard_whoami` to confirm the agent's projects, tools, and write mode. Call `jira_get_issue` with a test issue key such as `DEMO-1`. Replace the example key with one from your allowed project.

Use `deny` for a read-only agent. Use `allow` when permitted writes can run immediately. The `approve` mode holds permitted writes for a Jira admin to review.

## Review a proposed change

1. Call `jira_add_comment` with the test issue key and a body such as `JeeraGuard demo comment.` The agent receives `pending_approval`.
2. Open **Approvals** in JeeraGuard and review the issue key and proposed comment.
3. Select **Approve** to post the comment or **Reject** to dismiss it. Check the outcome under **Audit**.

## Inspect agent activity

- In **Audit**, use **View change** to inspect recorded values before and after a write. Use **Open in Jira** to check the issue's current state before restoring a value manually.
- To download audit events, apply the filters you need, then select **Export JSON** or **Export CSV**.
- On a Jira issue, open **JeeraGuard activity** to see recent events for that issue. Jira attributes MCP writes to the app. Use **Audit** to identify the agent.

## Adjust access or revoke a token

Open **Agents** to edit the agent's policy. Use **Rate limits** to set read and write quotas and their time window. Use **Injection mode** to choose whether JeeraGuard annotates suspicious issue text, redacts matched snippets, or withholds flagged fields. The scanner uses heuristics and can miss instruction-like text.

If a token is lost or exposed, select **Revoke** on the agent. Create a replacement agent if the client still needs access, then update the client's token.

## Read an issue with Rovo

On a Rovo-enabled site with a [configured reader](developer-guide.md#configure-the-rovo-reader), open **Rovo Chat**, select **Browse agents**, and choose **JeeraGuard Reader**. Ask it to read an issue. The reader is read-only and checks both your Jira access and its own JeeraGuard policy.
