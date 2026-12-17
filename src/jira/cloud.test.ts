import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createCloudJira, type JiraHttp, type JiraRequest } from "./cloud.ts";

function http(status: number, body: string): JiraHttp {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return body;
    },
  };
}

describe("cloud jira", () => {
  it("passes a digit-only issue type name as a name", async () => {
    const request: JiraRequest = async (_path, init) => {
      assert.deepEqual(init?.body, {
        fields: { project: { key: "SPIKE" }, issuetype: { name: "10001" }, summary: "Numeric name" },
      });
      return http(201, '{"key":"SPIKE-42"}');
    };
    await createCloudJira(request).createIssue({
      project: "SPIKE", issueType: { name: "10001" }, summary: "Numeric name",
    });
  });

  it("creates an issue with Jira REST fields and a multiline description", async () => {
    const request: JiraRequest = async (path, init) => {
      assert.equal(path, "/issue");
      assert.equal(init?.method, "POST");
      assert.deepEqual(init?.body, { fields: {
        project: { key: "SPIKE" },
        issuetype: { id: "10001" },
        summary: "Phase 10 proof",
        description: {
          type: "doc", version: 1, content: [
            { type: "paragraph", content: [{ type: "text", text: "First" }] },
            { type: "paragraph", content: [{ type: "text", text: "Second" }] },
          ],
        },
      } });
      return http(201, '{"key":"SPIKE-42"}');
    };
    assert.deepEqual(await createCloudJira(request).createIssue({
      project: "SPIKE", issueType: { id: "10001" }, summary: "Phase 10 proof", description: "First\nSecond",
    }), { issueKey: "SPIKE-42" });
  });

  it("returns the destination status for a transition executed by ID", async () => {
    const request: JiraRequest = async (path, init) => {
      assert.equal(path, "/issue/SPIKE-1/transitions");
      if (!init) return http(200, '{"transitions":[{"id":"31","name":"Start","to":{"name":"In Progress"}}]}');
      assert.equal(init.method, "POST");
      assert.deepEqual(init.body, { transition: { id: "31" } });
      return http(204, "");
    };
    assert.equal(await createCloudJira(request).transition("SPIKE-1", { transitionId: "31" }), "In Progress");
  });

  it("reads an issue without a projection and preserves explicit fields", async () => {
    const paths: string[] = [];
    const request: JiraRequest = async (path) => {
      paths.push(path);
      return http(200, JSON.stringify({ key: "SPIKE-1", fields: { summary: "notes" } }));
    };
    const jira = createCloudJira(request);
    const issue = await jira.getIssue("SPIKE-1", []);
    assert.deepEqual(issue, { key: "SPIKE-1", fields: { summary: "notes" } });
    await jira.getIssue("SPIKE-1", ["summary", "status"]);
    assert.deepEqual(paths, ["/issue/SPIKE-1", "/issue/SPIKE-1?fields=summary,status"]);
  });

  it("keeps field names for values Jira returned in a full issue read", async () => {
    const request: JiraRequest = async (path) => {
      assert.equal(path, "/issue/SPIKE-1?fields=*all");
      return http(200, JSON.stringify({
        key: "SPIKE-1",
        fields: { labels: [], customfield_10001: "Demo", customfield_10002: null },
        names: { labels: "Labels", customfield_10001: "Release", customfield_10002: "Reviewer", customfield_10003: "Absent" },
      }));
    };
    assert.deepEqual(await createCloudJira(request).getIssue("SPIKE-1", ["*all"]), {
      key: "SPIKE-1",
      fields: { labels: [], customfield_10001: "Demo", customfield_10002: null },
      fieldNames: { labels: "Labels", customfield_10001: "Release", customfield_10002: "Reviewer" },
    });
  });

  it("sends the search jql and reads issue keys", async () => {
    const paths: string[] = [];
    const request: JiraRequest = async (path, init) => {
      paths.push(`${init?.method ?? "GET"} ${path}`);
      return http(200, JSON.stringify({ issues: [{ key: "SPIKE-1", fields: { summary: "notes" } }], isLast: true }));
    };
    const page = await createCloudJira(request).search({
      jql: 'project in ("SPIKE")',
      fields: ["summary"],
      limit: 10,
      startAt: 0,
    });
    assert.deepEqual(paths, ['POST /search/jql']);
    assert.deepEqual(page.issues.map((issue) => issue.key), ["SPIKE-1"]);
    assert.equal(page.total, null);
  });

  it("reaches startAt 200 and keeps Jira's total", async () => {
    let calls = 0;
    const request: JiraRequest = async (_path, init) => {
      calls += 1;
      const max = typeof init?.body === "object" && init.body && !Array.isArray(init.body) && typeof init.body.maxResults === "number"
        ? init.body.maxResults
        : 0;
      const issues = Array.from({ length: max }, (_item, index) => ({ key: `SPIKE-${calls}-${index}`, fields: {} }));
      return http(200, JSON.stringify({ issues, nextPageToken: "next", total: 5000 }));
    };
    const page = await createCloudJira(request).search({
      jql: "order by created",
      fields: ["summary"],
      limit: 10,
      startAt: 200,
    });
    assert.equal(page.issues.length, 10);
    assert.equal(page.total, 5000);
    assert.ok(calls < 21);
  });

  it("hides the Jira body when the status is not ok", async () => {
    const request: JiraRequest = async () => http(400, "project SECRET does not exist");
    await assert.rejects(
      () => createCloudJira(request).getIssue("SPIKE-1", ["summary"]),
      (error: unknown) => error instanceof Error && error.message === "Jira 400" && !error.message.includes("SECRET"),
    );
  });
});
