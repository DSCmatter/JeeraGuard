# JeeraGuard admin guide

## Review and export audit events

Open **Audit** and choose **View change** to inspect the values recorded before and after a write. Select **Open in Jira** to check the current issue before deciding whether to restore a previous value manually.

Apply the audit filters, then select **Export JSON** or **Export CSV**. Open **JeeraGuard activity** on a Jira issue to see recent agent events for that issue.

Jira records the write as the app. Use the JeeraGuard audit log to identify the agent that made the change.

## Set injection handling and rate limits

In the agent policy, choose an **Injection mode**.

- **Annotate** is the default. It wraps the original text and flags matches.
- **Redact flagged text** replaces matched spans.
- **Withhold flagged fields** withholds each flagged field.

The scanner uses heuristic matchers and can miss instruction-like text.

Under **Rate limits**, set the agent's read quota, write quota, and window length. Use **Refresh audit** to see recent throttling alerts on the admin page.

## Grant issue creation

Grant `jira_create_issue` to agents that need to create issues. The call takes a project key, a summary, and either `issueType` for a name or `issueTypeId` for an ID. The description is optional. The agent's project scope and write mode apply. See the [MCP tool specification](MCP_TOOL_SPEC.md#tools).

See the [Phase 10 requirements check](REQUIREMENTS_CHECK.md#phase-10-acceptance) for development deployment and acceptance status.
