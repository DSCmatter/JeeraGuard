import type { Json } from "../domain/records.ts";
import type {
  CommentDocument,
  IssueView,
  JiraWork,
  SearchPage,
  TransitionChoice,
} from "../gate/handle.ts";

export type JiraHttp = {
  ok: boolean;
  status: number;
  text(): Promise<string>;
};

export type JiraRequest = (path: string, init?: { method?: string; body?: Json }) => Promise<JiraHttp>;

const PAGE_SIZE = 100;
const MAX_WALKS = 21;

export function createCloudJira(request: JiraRequest): JiraWork {
  return {
    async search(query) {
      return searchPages(request, query);
    },
    async getIssue(issueKey, fields) {
      const projection = fields.length > 0 ? `?fields=${fields.join(",")}` : "";
      const payload = await send(request, `/issue/${encodeURIComponent(issueKey)}${projection}`);
      return issueFrom(payload);
    },
    async listTransitions(issueKey) {
      const payload = await send(request, `/issue/${encodeURIComponent(issueKey)}/transitions`);
      return transitionsFrom(payload);
    },
    async addComment(issueKey, body) {
      await send(request, `/issue/${encodeURIComponent(issueKey)}`, {
        method: "PUT",
        body: { update: { comment: [{ add: { body: documentJson(body) } }] } },
      });
      const payload = await send(request, `/issue/${encodeURIComponent(issueKey)}?fields=comment`);
      return { id: latestCommentId(payload) };
    },
    async transition(issueKey, target) {
      const path = `/issue/${encodeURIComponent(issueKey)}/transitions`;
      const choices = transitionsFrom(await send(request, path));
      const choice = choices.find((item) =>
        "transitionId" in target ? item.id === target.transitionId : item.to === target.toStatus,
      );
      if (!choice) throw new Error("Jira transition was not found");
      await send(request, path, {
        method: "POST",
        body: { transition: { id: choice.id } },
      });
      return choice.to;
    },
    async assign(issueKey, accountId) {
      await send(request, `/issue/${encodeURIComponent(issueKey)}/assignee`, {
        method: "PUT",
        body: { accountId },
      });
    },
    async updateFields(issueKey, fields) {
      await send(request, `/issue/${encodeURIComponent(issueKey)}`, {
        method: "PUT",
        body: { fields },
      });
    },
    async createIssue({ project, issueType, summary, description }) {
      const fields: Record<string, Json> = {
        project: { key: project },
        issuetype: issueType,
        summary,
      };
      if (description !== undefined && description !== "") {
        fields.description = {
          type: "doc",
          version: 1,
          content: description.split(/\r?\n/).map((line) => ({
            type: "paragraph",
            content: line ? [{ type: "text", text: line }] : [],
          })),
        };
      }
      const issue = await send(request, "/issue", { method: "POST", body: { fields } });
      return { issueKey: stringField(issue, "key") };
    },
  };
}

async function searchPages(
  request: JiraRequest,
  query: { jql: string; fields: string[]; limit: number; startAt: number },
): Promise<SearchPage> {
  let skipped = 0;
  let pageToken: string | null = null;
  for (let walk = 0; walk < MAX_WALKS; walk += 1) {
    const body: { [key: string]: Json } = {
      jql: query.jql,
      maxResults: PAGE_SIZE,
      fields: query.fields,
    };
    if (pageToken) {
      body.nextPageToken = pageToken;
    }
    const payload = await send(request, "/search/jql", { method: "POST", body });
    const issues = issuesFrom(payload);
    const next = optionalString(payload, "nextPageToken");
    const total = readTotal(payload);
    if (skipped + issues.length <= query.startAt) {
      skipped += issues.length;
      if (!next) {
        return { issues: [], total, nextStartAt: null };
      }
      pageToken = next;
      continue;
    }
    const start = query.startAt - skipped;
    const slice = issues.slice(start, start + query.limit);
    const moreInPage = start + query.limit < issues.length;
    return {
      issues: slice,
      total,
      nextStartAt: next || moreInPage ? query.startAt + slice.length : null,
    };
  }
  throw new Error("search offset is too large");
}

async function send(request: JiraRequest, path: string, init?: { method?: string; body?: Json }): Promise<unknown> {
  const response = await request(path, init);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Jira ${response.status}`);
  }
  if (text === "") {
    return null;
  }
  return JSON.parse(text) as unknown;
}

function issuesFrom(payload: unknown): IssueView[] {
  if (!isRecord(payload) || !Array.isArray(payload.issues)) {
    return [];
  }
  return payload.issues.map((issue) => issueFrom(issue));
}

function issueFrom(payload: unknown): IssueView {
  if (!isRecord(payload) || typeof payload.key !== "string") {
    throw new Error("Jira issue has no key");
  }
  const fields = isRecord(payload.fields) ? (payload.fields as Record<string, Json>) : {};
  if (!isRecord(payload.names)) return { key: payload.key, fields };
  const fieldNames = Object.fromEntries(Object.entries(payload.names)
    .filter((entry): entry is [string, string] => typeof entry[1] === "string" && Object.hasOwn(fields, entry[0])));
  return { key: payload.key, fields, fieldNames };
}

function transitionsFrom(payload: unknown): TransitionChoice[] {
  if (!isRecord(payload) || !Array.isArray(payload.transitions)) {
    return [];
  }
  return payload.transitions.map((item) => {
    if (!isRecord(item) || typeof item.id !== "string" || typeof item.name !== "string") {
      throw new Error("Jira transition is incomplete");
    }
    const to = isRecord(item.to) && typeof item.to.name === "string" ? item.to.name : "";
    return { id: item.id, name: item.name, to };
  });
}

function documentJson(body: CommentDocument): Json {
  return body;
}

function latestCommentId(payload: unknown): string {
  if (!isRecord(payload) || !isRecord(payload.fields) || !isRecord(payload.fields.comment)) {
    throw new Error("Jira comment was not stored");
  }
  const comments = payload.fields.comment.comments;
  if (!Array.isArray(comments) || comments.length === 0) {
    throw new Error("Jira comment was not stored");
  }
  const last = comments[comments.length - 1];
  return stringField(last, "id");
}

function stringField(payload: unknown, key: string): string {
  if (!isRecord(payload) || typeof payload[key] !== "string") {
    throw new Error("Jira response is incomplete");
  }
  return payload[key];
}

function readTotal(payload: unknown): number | null {
  if (!isRecord(payload) || typeof payload.total !== "number") {
    return null;
  }
  return payload.total;
}

function optionalString(payload: unknown, key: string): string | null {
  if (!isRecord(payload) || typeof payload[key] !== "string" || payload[key] === "") {
    return null;
  }
  return payload[key];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
