![JeeraGuard logo](docs/jeeraguard-logo.png)

JeeraGuard gives Jira Cloud admins control over what AI agents can read and change. Give each agent a revocable token and a policy for projects, tools, and writes. Review proposed changes in Jira and see the outcome in the audit log.

Built on Atlassian Forge for Codegeist 2026. [MIT license](LICENSE).

<a href="https://youtu.be/NMk6d3TNA6A">
  <img src="docs/images/youtube-thumbnail-cute.png" alt="JeeraGuard Codegeist demo thumbnail" width="420">
  <br>
  
  <strong>▶ Play demo on YouTube</strong>
</a>

See the [JeeraGuard documentation](https://dscmatter.me/JeeraGuard/) for the user guide, developer guide, and policies.

## Try it in Jira

Use a Jira Cloud test site, a project with a disposable issue, and a Jira admin for setup and approvals. Ask the app owner for the Forge installation link, or use the developer setup below. From the link, select your test site and Jira, then review and grant the requested permissions.

Open **Apps → JeeraGuard**. The app follows your Jira appearance setting, including dark mode.

![JeeraGuard Agents tab with the form for setting an agent's projects, write mode, rate limits, and tools](docs/images/Overview.png)

### Review an MCP agent's proposed change

1. Open **Agents** in JeeraGuard. Create an agent for the test project and choose **approve** as its write mode. Grant `guard_whoami`, `jira_search_issues`, `jira_get_issue`, and `jira_add_comment`.
2. Copy **Endpoint URL** and the token from the one-time banner. In your Model Context Protocol (MCP) client, use the URL as a remote HTTP endpoint and send the token in the `Authorization: Bearer <AGENT_TOKEN>` header. Store the token in the client's secret store when available.
3. Call `guard_whoami` to confirm the saved policy. Read the test issue with `jira_get_issue`, then call `jira_add_comment` with the same issue key and a harmless body such as `JeeraGuard demo comment.` The result is `pending_approval`.
4. Open **Approvals** in JeeraGuard. Review the proposed comment and select **Approve** to post it. Select **Reject** to leave the issue unchanged.

   ![Approvals tab with a proposed Jira comment and Approve and Reject buttons](docs/images/Approval.png)

5. Open **Audit** to verify the outcome. On the issue itself, open **JeeraGuard activity** to see recent agent events. To end the demo, revoke the agent from **Agents**.

   ![Audit tab with filters and recent agent events, including the approved comment](docs/images/Audit.png)

See the [admin guide](docs/ADMIN_GUIDE.md) for audit exports, rate limits, and injection handling.

### Read an issue in Rovo

On a Rovo-enabled site where a developer has configured the reader, open **Rovo Chat**, select **Browse agents**, and choose **JeeraGuard Reader**. Ask it to read a test issue such as `DEMO-1`. Replace that key with one from your site.

The reader checks both your Jira access and its own JeeraGuard policy. Ask for an issue you can read outside the reader's allowed projects to see the policy deny the request. The Rovo reader is read-only.

![JeeraGuard Reader summarizes issue TEST-3 and its recent comments in Rovo Chat](docs/images/rovo%20agent.png)

## Build and demo it as a developer

Use Node.js 24, npm, and the Forge CLI. You need access to the Forge app and admin access to a Jira Cloud test site. If you use your own Forge app, register it from `product/` with `forge register` before deploying.

From the repository root, install both packages and verify the code.

```sh
npm install -g @forge/cli@latest
forge login
npm ci
npm ci --prefix product
npm run lint
npm run typecheck
npm test
npm run bundle
```

Deploy and install the development build.

```sh
cd product
npm run deploy
forge install --environment development --site YOUR-SITE.atlassian.net --product jira
```

Replace `YOUR-SITE.atlassian.net` with your Jira hostname. If your site already has this development installation, use `forge install --upgrade --environment development --site YOUR-SITE.atlassian.net --product jira`.

If you need a site with Jira and Rovo, run `forge site provision`. When it is active, install the development build from `product/` with `forge install --demo-site --product jira -e development`. See [Atlassian's demo-site guide](https://developer.atlassian.com/platform/forge/provision-a-demo-development-site/) for provisioning and limits.

### Configure the Rovo reader

On the target site, create a separate agent for the reader. Restrict it to the test project, grant `jira_get_issue`, and set its write mode to `deny`. From `product/`, set its token as an encrypted Forge variable. The CLI prompts for the value.

```sh
forge variables set --encrypt --environment development JIRAGUARD_ROVO_AGENT_TOKEN
npm run deploy
```

Agent records belong to an installation, while the variable belongs to a Forge app environment. Use a separate environment or app for each demo site that needs its own reader token. In Rovo Chat, repeat the read demo above to verify the setup.

### Smoke-test the deployment

From the repository root, pass the endpoint and token through the environment as `JIRAGUARD_ENDPOINT` and `JIRAGUARD_TOKEN`. Run `node scripts/mcp-smoke.mjs` to check initialization, tool discovery, policy, search, and token rejection.

To include the held-comment check, use a test agent with write mode `approve` and set `JIRAGUARD_ISSUE` to a disposable issue in its allowed project. Check for `pending_approval`, then verify the result in **Approvals** and **Audit**. Use temporary demo tokens and keep them out of source control and shell history.

### Where to make changes

- `src/` contains the TypeScript policy, storage, and Forge handlers. Run `npm run bundle` from the root to regenerate `product/src/index.js`.
- `product/src/frontend/` contains the Jira Custom UI. Run `npm run build` from `product/` to regenerate `product/static/admin-ui/`. The deploy script rebuilds the UI, and CI checks the generated files.
- `product/manifest.yml` defines the Forge modules, runtime, and permissions.

See the [architecture overview](docs/ARCHITECTURE.md), [MCP tool reference](docs/MCP_TOOL_SPEC.md), [privacy policy](https://dscmatter.me/JeeraGuard/privacy/), and [terms of service](https://dscmatter.me/JeeraGuard/terms/).
