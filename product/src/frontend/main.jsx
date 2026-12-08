import React from "react";
import { createRoot } from "react-dom/client";
import { view } from "@forge/bridge";
import App from "./App.jsx";
import IssueActivity from "./IssueActivity.jsx";
import "./styles.css";

const host = document.getElementById("root");
if (host) {
  const root = createRoot(host);
  void view.theme.enable().catch(() => undefined);
  function render(Panel) {
    root.render(<React.StrictMode><Panel /></React.StrictMode>);
  }
  void view.getContext().then(
    (context) => render(context.moduleKey === "jiraguard-issue-activity" ? IssueActivity : App),
    () => render(App),
  );
}
