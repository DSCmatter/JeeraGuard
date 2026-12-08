import React, { useEffect, useState } from "react";
import { invoke } from "@forge/bridge";

export default function IssueActivity() {
  const [activity, setActivity] = useState(null);

  useEffect(() => {
    let active = true;
    void invoke("loadIssueActivity").then(
      (result) => { if (active) setActivity(result); },
      () => { if (active) setActivity({ error: "JeeraGuard could not load activity for this issue." }); },
    );
    return () => { active = false; };
  }, []);

  if (!activity) return <p role="status">Loading agent activity.</p>;
  if (activity.error) return <p role="alert">{activity.error}</p>;
  if (!activity.events.length) return <p>No agent events for this issue.</p>;

  return (
    <div className="table-wrap">
      <table className="table" aria-label="Recent agent activity">
        <thead>
          <tr>
            <th scope="col">When</th>
            <th scope="col">Agent</th>
            <th scope="col">Tool</th>
            <th scope="col">Outcome</th>
            <th scope="col">Injection</th>
          </tr>
        </thead>
        <tbody>
          {activity.events.map((event) => (
            <tr key={event.id}>
              <td>{new Date(event.ts).toLocaleString()}</td>
              <td>{event.agent}</td>
              <td>{event.tool}</td>
              <td>{event.outcome}</td>
              <td>{event.injectionFlagged ? "Flagged" : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
