# Developer guide

Build JeeraGuard from source and verify it on a Jira Cloud test site. Use Node.js 24 and npm for local checks. For deployment, you also need the Forge CLI, access to a Forge app, and Jira admin access on the test site.

## Build and test locally

Open the root of the [JeeraGuard repository](https://github.com/DSCmatter/JeeraGuard) and run the same app checks used in CI.

```sh
npm ci
npm ci --prefix product
npm run lint
npm run typecheck
npm test
npm run bundle
npm run build --prefix product
```

Change Forge handlers and their tests in `src/`. The bundle command generates `product/src/index.js`. Change the Jira interface in `product/src/frontend/`. The product build generates `product/static/admin-ui/`. Commit the affected generated files with their source changes. CI rebuilds both and checks for differences. The Forge modules and permissions live in `product/manifest.yml`.

## Install a development build

Install the Forge CLI and sign in. From the repository root, run the following commands.

```sh
npm install -g @forge/cli@latest
forge login
cd product
```

If you need your own Forge app, run `forge register` from `product/` before deploying. Use the development environment on a Jira Cloud test site. Replace `YOUR-SITE.atlassian.net` with the Jira site's hostname.

```sh
npm run deploy
forge install --environment development --site YOUR-SITE.atlassian.net --product jira
```

For an existing development installation, add `--upgrade` to the `forge install` command. Open JeeraGuard in Jira and follow the [user guide](user-guide.md#connect-an-mcp-agent) to create a test agent.

## Smoke-test the MCP endpoint

Grant `guard_whoami` and `jira_search_issues` to the test agent. For a single-issue read, also grant `jira_get_issue` and use an issue from the agent's allowed project.

Set `JIRAGUARD_ENDPOINT` and `JIRAGUARD_TOKEN` in the environment, with `JIRAGUARD_ISSUE` as an optional issue key. From the repository root, run `node scripts/mcp-smoke.mjs`. Check the output for successful initialization, tool discovery, and search. The final requests with an invalid token and with no token should each return HTTP `401`. The script prints results for you to inspect.

To test the approval flow, set the agent's write mode to `approve`, grant `jira_add_comment`, and set `JIRAGUARD_ISSUE` to a disposable issue. The script submits a test comment and should report `pending_approval`. Check the proposed comment under **Approvals** and the result under **Audit** after you approve or reject it.

## Configure the Rovo reader

On a Rovo-enabled test site, create a dedicated agent in JeeraGuard. Restrict it to your test project, grant `jira_get_issue`, and set **Write mode** to `deny`. From `product/`, run the following commands. Enter the agent token at the Forge prompt.

```sh
forge variables set --encrypt --environment development JIRAGUARD_ROVO_AGENT_TOKEN
npm run deploy
```

Agent records belong to a Jira installation. The token variable belongs to a Forge app environment. Use a separate Forge environment or app for each site that needs its own reader token. To verify the setup, [read a test issue in Rovo Chat](user-guide.md#read-an-issue-with-rovo).

## Preview the documentation

With `uv` installed, run the MkDocs development server from the repository root and open `http://127.0.0.1:8000/`.

```sh
uvx --from mkdocs-material mkdocs serve --config-file mkdocs-site/mkdocs.yml
```

Edit pages under `mkdocs-site/docs/` and menu entries in `mkdocs-site/mkdocs.yml`. To build the site and check the legal pages, run the following commands from the repository root.

```sh
uvx --from mkdocs-material mkdocs build --strict --config-file mkdocs-site/mkdocs.yml
npm run check:policy
```
