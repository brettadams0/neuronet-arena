// The page's Content-Security-Policy: same-origin only, no inline code, and nothing in the page that it refuses.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

/** @param {string} p */
const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
const html = read("../index.html");
const policy = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html)?.[1] ?? "";
const directives = Object.fromEntries(
  policy
    .split(";")
    .map((d) => d.trim().split(/\s+/))
    .filter((d) => d[0])
    .map(([name, ...values]) => [name, values.join(" ")]),
);

test("the policy comes straight after <meta charset>", () => {
  assert.match(html, /<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy"/);
});

test("scripts, connections, styles and fonts are same-origin, with no unsafe-* or blob:", () => {
  for (const name of ["default-src", "script-src", "connect-src", "style-src", "font-src"]) {
    assert.equal(directives[name], "'self'", name);
  }
  assert.doesNotMatch(policy, /unsafe-|blob:/);
  assert.equal(directives["img-src"], "'self' data:"); // the favicon is a data: SVG
  assert.equal(directives["object-src"], "'none'");
  assert.equal(directives["base-uri"], "'self'");
  assert.equal(directives["form-action"], "'none'");
});

test("no inline scripts, styles or handlers in the page or the UI's markup", () => {
  /** @type {Record<string, string>} */
  const files = { "index.html": html };
  for (const f of readdirSync(new URL("../ui/", import.meta.url))) files[`ui/${f}`] = read(`../ui/${f}`);
  for (const [name, text] of Object.entries(files)) {
    assert.doesNotMatch(text, /<script>|<style|style="|\son[a-z]+="/, name);
  }
});
