import { asApp, asUser, route, webTrigger } from "@forge/api";
import { makeResolver, type Request } from "@forge/resolver";
import { Filter, FilterConditions, ForgeKvsAPIError, kvs, WhereConditions } from "@forge/kvs";
import { handleAdmin, parseAccountId } from "../admin/desk.ts";
import { issueActivity } from "../admin/issue-activity.ts";
import { handleMcp, type WebtriggerRequest, type WebtriggerResponse } from "../gate/handle.ts";
import { rovoReadIssue } from "../rovo/read.ts";
import { createCloudJira, type JiraHttp } from "../jira/cloud.ts";
import { ensureProofAgent } from "./proof.ts";
import { createKvsStore } from "../storage/kvs.ts";

const lockEntity = "storage-lock";
type StorageLock = { owner: string; expires: string };
const locks = kvs.entity<StorageLock>(lockEntity);

const store = createKvsStore({
  async get(key) {
    return kvs.get(key);
  },
  async set(key, value) {
    await kvs.set(key, value);
  },
  async setAtomically(entries) {
    const transaction = kvs.transact();
    for (const { key, value } of entries) transaction.set(key, value);
    await transaction.execute();
  },
  async create(key, value) {
    try {
      await kvs.set(key, value, { keyPolicy: "FAIL_IF_EXISTS" });
      return true;
    } catch (error) {
      if (error instanceof ForgeKvsAPIError && error.code === "KEY_CONFLICT") {
        return false;
      }
      throw error;
    }
  },
  async delete(key) {
    await kvs.delete(key);
  },
  async acquireLock(key, owner, ttlMs) {
    const current = await locks.get(key);
    const now = Date.now();
    if (current && Date.parse(current.expires) > now) {
      return false;
    }
    const next = { owner, expires: new Date(now + ttlMs).toISOString() };
    try {
      if (current) {
        await kvs.transact().set(key, next, {
          entityName: lockEntity,
          conditions: new Filter<StorageLock>().and("owner", FilterConditions.equalTo(current.owner)),
        }).execute();
      } else {
        await locks.set(key, next, { keyPolicy: "FAIL_IF_EXISTS" });
      }
      return true;
    } catch (error) {
      if (error instanceof ForgeKvsAPIError) {
        if (error.code === "KEY_CONFLICT") {
          return false;
        }
        if (current && (await locks.get(key))?.owner !== current.owner) {
          return false;
        }
      }
      throw error;
    }
  },
  async releaseLock(key, owner) {
    try {
      await kvs.transact().delete(key, {
        entityName: lockEntity,
        conditions: new Filter<StorageLock>().and("owner", FilterConditions.equalTo(owner)),
      }).execute();
    } catch (error) {
      if (!(error instanceof ForgeKvsAPIError) || (await locks.get(key))?.owner === owner) {
        throw error;
      }
    }
  },
  async list(prefix) {
    const rows: Array<{ key: string; value: unknown }> = [];
    let cursor: string | undefined;
    do {
      let query = kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(100);
      if (cursor) {
        query = query.cursor(cursor);
      }
      const page = await query.getMany();
      for (const result of page.results) {
        rows.push({ key: result.key, value: result.value });
      }
      cursor = page.nextCursor;
    } while (cursor);
    return rows;
  },
  async firstPage(prefix, limit) {
    const page = await kvs.query().where("key", WhereConditions.beginsWith(prefix)).limit(limit).getMany();
    return { rows: page.results, hasMore: Boolean(page.nextCursor) };
  },
});

export async function mcpHandler(request: WebtriggerRequest): Promise<WebtriggerResponse> {
  const tokenHash = process.env.JIRAGUARD_PROOF_TOKEN_HASH ?? "";
  const project = process.env.JIRAGUARD_PROOF_PROJECT ?? "";
  const name = process.env.JIRAGUARD_PROOF_NAME || "proof";
  try {
    await ensureProofAgent(store, { tokenHash, project, name });
  } catch {
    return {
      statusCode: 500,
      headers: { "Content-Type": ["application/json"] },
      body: JSON.stringify({ error: "JeeraGuard proof agent is not configured." }),
    };
  }
  return handleMcp(request, { store, jira: createCloudJira(requestJira) });
}

// Rovo uses a server-configured agent token and the invoking user's Jira access.
export async function rovoReadHandler(
  payload: unknown,
  context: { principal?: { accountId?: string } },
): Promise<unknown> {

  return rovoReadIssue(
    payload,
    process.env.JIRAGUARD_ROVO_AGENT_TOKEN,
    context?.principal?.accountId,
    { store, jira: createCloudJira(requestJiraAsUser) },
    async () => true,
  );
}

// Read the actual result as the invoking user, not as the more privileged app.
async function requestJiraAsUser(path: string): Promise<JiraHttp> {
  const withFields = /^\/issue\/([^/]+)\?fields=(.+)$/.exec(path);
  if (withFields) {
    const issueKey = decodeURIComponent(withFields[1]);
    const fields = decodeURIComponent(withFields[2]);
    return asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields}&expand=names`, { headers: { Accept: "application/json" } });
  }
  const issue = /^\/issue\/([^/]+)$/.exec(path);
  if (issue) {
    const issueKey = decodeURIComponent(issue[1]);
    return asUser().requestJira(route`/rest/api/3/issue/${issueKey}`, { headers: { Accept: "application/json" } });
  }
  throw new Error("unsupported Jira user read");
}

export const adminResolver = makeResolver({
  async run(request: Request) {
    if (!(await callerIsAdmin())) {
      return { type: "rejected", reason: "Jira admin permission is required.", desk: null };
    }
    return handleAdmin(
      {
        store,
        jira: createCloudJira(requestJira),
        endpointUrl: await endpointUrlOrBlank(),
        actor: parseAccountId(request.context?.accountId),
      },
      request.payload,
    );
  },
});

export const issueActivityResolver = makeResolver({
  async loadIssueActivity(request: Request) {
    const extension = request.context.extension as { issue?: { key?: unknown } } | undefined;
    return issueActivity(store, extension?.issue?.key, async (key) => {
      const response = await asUser().requestJira(route`/rest/api/3/issue/${key}?fields=project`);
      return response.ok;
    });
  },
});

export async function backfillIssueActivity(): Promise<void> {
  await store.backfillIssueActivity();
}

async function callerIsAdmin(): Promise<boolean> {
  try {
    const response = await asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return false;
    }
    const body = (await response.json()) as {
      permissions?: { ADMINISTER?: { havePermission?: boolean } };
    };
    return body.permissions?.ADMINISTER?.havePermission === true;
  } catch {
    return false;
  }
}

async function endpointUrlOrBlank(): Promise<string> {
  try {
    const url = await webTrigger.getUrl("mcp-endpoint");
    return typeof url === "string" ? url : "";
  } catch {
    return "";
  }
}

async function requestJira(path: string, init?: { method?: string; body?: unknown }): Promise<JiraHttp> {
  const method = init?.method ?? "GET";
  const options = {
    method,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  };
  if (path === "/search/jql") {
    return asApp().requestJira(route`/rest/api/3/search/jql`, options);
  }
  if (path === "/issue" && method === "POST") {
    return asApp().requestJira(route`/rest/api/3/issue`, options);
  }
  const comment = /^\/issue\/([^/]+)\/comment$/.exec(path);
  if (comment) {
    const issueKey = decodeURIComponent(comment[1]);
    return asApp().requestJira(route`/rest/api/3/issue/${issueKey}/comment`, options);
  }
  const transitions = /^\/issue\/([^/]+)\/transitions$/.exec(path);
  if (transitions) {
    const issueKey = decodeURIComponent(transitions[1]);
    return asApp().requestJira(route`/rest/api/3/issue/${issueKey}/transitions`, options);
  }
  const assignee = /^\/issue\/([^/]+)\/assignee$/.exec(path);
  if (assignee) {
    const issueKey = decodeURIComponent(assignee[1]);
    return asApp().requestJira(route`/rest/api/3/issue/${issueKey}/assignee`, options);
  }
  const withFields = /^\/issue\/([^/]+)\?fields=(.+)$/.exec(path);
  if (withFields) {
    const issueKey = decodeURIComponent(withFields[1]);
    const fields = decodeURIComponent(withFields[2]);
    return asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fields}`, options);
  }
  const issue = /^\/issue\/([^/]+)$/.exec(path);
  if (issue) {
    const issueKey = decodeURIComponent(issue[1]);
    return asApp().requestJira(route`/rest/api/3/issue/${issueKey}`, options);
  }
  throw new Error("unsupported jira path");
}

