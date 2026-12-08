import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const siteDir = path.resolve("mkdocs-site/site");
const pages = {
  home: path.join(siteDir, "index.html"),
  privacy: path.join(siteDir, "privacy/index.html"),
  terms: path.join(siteDir, "terms/index.html"),
};

for (const [name, file] of Object.entries(pages)) {
  assert.ok(existsSync(file), `Built ${name} page is missing: ${file}`);
}

const html = Object.fromEntries(
  Object.entries(pages).map(([name, file]) => [name, readFileSync(file, "utf8")]),
);

assert.match(html.home, /JeeraGuard/);
assert.match(html.home, /Psionics/);
assert.match(html.home, /Privacy policy/);
assert.match(html.home, /Terms of service/);
assert.match(html.privacy, /Privacy policy/);
assert.match(html.terms, /Terms of service/);

const forbidden = ["Pisionics", "test draft", "Draft for", "reviewer evaluation", "will be replaced"];
for (const [name, text] of Object.entries(html)) {
  for (const phrase of forbidden) {
    assert.ok(!text.includes(phrase), `${name} page still contains forbidden phrase: ${phrase}`);
  }
}

console.log("Policy pages: 3 built pages, no misspelling or draft language.");
