# Privacy policy — test draft

!!! warning "Draft for reviewer evaluation"
    This is a short test draft published so a reviewer can complete the JiraGuard
    installation check. It is not a final legal policy and will be replaced before public
    submission.

**Effective date:** 28 November 2026  
**App owner:** Vasant Mogia, Pisionics  
**Contact:** vasant.mogia@pisionics.tech

## What the app accesses

JiraGuard is installed as a Forge app in Jira Cloud. With permission from the site admin,
it reads Jira issues only in the projects configured in an agent's policy. It calls the
Jira REST API through Atlassian's Forge platform; it does not access other sites or
products.

Jira issue descriptions are treated as untrusted content. Before they are sent to an
agent, they are wrapped with provenance and flagged when injection-like instructions are
detected.

## What the app stores

JiraGuard stores the following in the Atlassian site's Forge Key-Value Store:

- **Agent registry:** agent ID, name, description, allowed projects, allowed tools, write
  mode, status, and a SHA-256 hash of the agent token.
- **Audit events:** agent, tool, target issue, outcome, timestamp, injection flags, and
  before/after values for approved writes.
- **Approval queue:** pending, approved, and rejected write actions with their diffs.

Raw agent tokens are displayed once when an agent is created and are not stored. Only
their hashes are kept, so a revoked token cannot be used again.

## What the app does not do

- It does not sell personal data.
- It does not use data for advertising or third-party analytics.
- It does not send Jira content to an external service controlled by the app owner; all
  app code and storage run inside Atlassian's Forge platform.

## Retention and control

Data remains in the site's Forge storage until the app is uninstalled. A site admin can
revoke any agent at any time, which blocks its token immediately. Uninstalling the app
removes the site's app data through Forge's normal data lifecycle.

## Contact

Questions about this draft can be sent to vasant.mogia@pisionics.tech.
