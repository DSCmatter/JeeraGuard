# Privacy policy

This policy explains how JeeraGuard handles information when it is installed on a Jira
Cloud site. JeeraGuard runs entirely on Atlassian's Forge platform. It does not operate its
own servers and does not send Jira content to a service controlled by the app owner.

## Information the app accesses

With permission granted by the site administrator, JeeraGuard reads Jira issues in the
projects configured in an agent's policy. It calls the Jira REST API through Forge and does
not access other Atlassian sites, products, or projects outside that policy.

Issue descriptions are treated as untrusted content. Before an agent receives them,
JeeraGuard wraps them with provenance and flags text that looks like injected instructions.
The agent cannot use that text to bypass its policy.

## Information the app stores

JeeraGuard stores the following in the site's Forge Key-Value Store:

- **Agent registry:** agent ID, name, description, allowed projects, allowed tools, write
  mode, status, and a SHA-256 hash of the agent token.
- **Audit events:** the agent, tool, target issue, outcome, timestamp, injection flags, and
  before/after values for writes that were executed.
- **Approval queue:** pending, approved, and rejected write actions together with their
  proposed changes.

Raw agent tokens are shown once when an agent is created and are never stored. Only their
hashes are kept, so a revoked token cannot be used again.

## How the information is used

The stored information is used to decide whether a call is allowed, to hold writes for
approval, to show the admin console, and to produce the audit log. It is not sold, used for
advertising, or used for third-party analytics.

## Retention

Data remains in the site's Forge storage until the app is uninstalled. A site administrator
can revoke an agent at any time; revocation takes effect on the next request. Uninstalling
the app removes site data through Forge's normal data lifecycle.

## Security

Access to the app is controlled by the site administrator's Jira permissions and by each
agent's token and policy. Tokens are hashed at rest. Because a token is displayed only once,
anyone who has a token must keep it private; a lost token requires creating a new agent.

## Your choices

Site administrators control which projects and tools agents may use, choose the write mode
for each agent, revoke agents, and uninstall the app. Issues outside an agent's allowed
projects are not readable by that agent.

## Contact

Questions about this policy can be sent to [vasantmogia05@gmail.com](mailto:vasantmogia05@gmail.com).
