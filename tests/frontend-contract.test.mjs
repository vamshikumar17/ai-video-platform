import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../index.html", import.meta.url), "utf8");

test("frontend inline JavaScript has valid syntax", () => {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)]
    .map(match => match[1].trim())
    .filter(Boolean);

  assert.ok(scripts.length > 0, "Expected at least one inline script");
  for (const [index, script] of scripts.entries()) {
    assert.doesNotThrow(
      () => new vm.Script(script, { filename: `index.html:inline-script-${index + 1}` }),
      `Inline script ${index + 1} should parse`
    );
  }
});

test("frontend simulated-job flow matches Worker route contract", () => {
  assert.match(html, /\/create-job/);
  assert.match(html, /\/job-status\?id=/);
  assert.match(html, /createData\.job\?\.id/);
  assert.match(html, /statusData\.job\.id/);
  assert.match(html, /statusData\.job\.status/);
  assert.match(html, /Mock status only: /);
  assert.match(html, /not stored or processed/);
  assert.match(html, /No video generated\. No credits used\./);
});

test("frontend footer uses valid semantic markup", () => {
  assert.match(html, /<footer>\s*AI Video Studio © 2026\s*<\/footer>/);
  assert.doesNotMatch(html, /<\/>\s*AI Video Studio © 2026/);
});
