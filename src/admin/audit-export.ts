import type { AuditEvent } from "../domain/records.ts";

export type AuditFormat = "json" | "csv";

export function serializeAudit(events: AuditEvent[], format: AuditFormat): string {
  const ordered = [...events].sort((left, right) => right.ts.localeCompare(left.ts));
  if (format === "json") {
    return JSON.stringify(ordered, null, 2) + "\n";
  }
  const columns = [
    "id", "ts", "agentId", "tool", "issueKey", "project", "outcome", "reason",
    "before", "after", "injectionFlagged", "injectionCodes", "requestId",
  ] as const satisfies readonly (keyof AuditEvent)[];
  const rows = ordered.map((event) => columns.map((column) => csvCell(event[column])).join(","));
  return [columns.join(","), ...rows].join("\r\n") + "\r\n";
}

function csvCell(value: AuditEvent[keyof AuditEvent]): string {
  const text = value === null ? "" : typeof value === "string" ? value : JSON.stringify(value);
  const safe = /^\s*[=+\-@\t\r\n]/u.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
