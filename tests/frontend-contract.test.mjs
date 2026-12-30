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

test("frontend refreshes Turnstile before creating a persistent simulated job", () => {
  assert.match(html, /pendingSimulatedJobPrompt = prompt/);
  assert.match(html, /turnstile\.reset\(\)/);
  assert.match(html, /createSimulatedJob\(prompt, token\)/);
  assert.match(html, /turnstileToken: turnstileToken/);
  assert.match(html, /persistent !== true/);
  assert.match(html, /Metadata expires in 24 hours/);
  assert.match(html, /No video generated\. No credits used\./);
  assert.match(html, /Selected \(preview only; not uploaded or analyzed\)/);
  assert.match(html, /accept="image\/jpeg,image\/png,image\/webp,image\/gif"/);
  assert.match(html, /const maxImageBytes = 10 \* 1024 \* 1024/);
  assert.match(html, /allowedImageTypes\.includes\(file\.type\)/);
  assert.match(html, /URL\.revokeObjectURL\(imagePreviewObjectUrl\)/);
  assert.match(html, /function clearImagePreview\(\)/);
  assert.match(html, /Please choose a JPG, PNG, WEBP, or GIF image up to 10 MB/);
  assert.match(html, /\/job-status\?id=/);
  assert.match(html, /encodeURIComponent\(data\.job\.id\)/);
  assert.match(html, /new AbortController\(\)/);
  assert.match(html, /controller\.abort\(\)/);
  assert.match(html, /Verified status:/);
  assert.match(html, /Simulated job was saved, but its status could not be verified/);
  assert.match(html, /savedJobId/);
  assert.match(html, /Simulated job status verification failed/);
  assert.match(html, /let savedJobId = null/);
  assert.match(html, /if \(savedJobId\)/);
  assert.match(html, /Simulated job creation failed/);
  assert.match(html, /aiPlanRequestInProgress \|\| pendingSimulatedJobPrompt \|\| simulatedJobRequestInProgress/);
  assert.match(html, /if \(simulatedJobRequestInProgress\) return/);
  assert.match(html, /simulatedJobRequestInProgress = true/);
  assert.match(html, /simulatedJobRequestInProgress = false/);
  assert.match(html, /let simulatedJobRequestInProgress = false/);
  assert.match(html, /function onTurnstileExpired\(\)/);
  assert.match(html, /Security check expired\. Complete it again to save the simulated job record\./);
  assert.match(html, /Security check expired\. Complete it again to continue request validation\./);
  assert.match(html, /pendingSimulatedJobPrompt && statusText/);
  assert.match(html, /validationWaitingForToken && statusText/);
  assert.match(html, /data-error-callback="onTurnstileError"/);
  assert.match(html, /function onTurnstileError\(\)/);
  assert.match(html, /Security verification encountered an error/);
  assert.match(html, /let validationRequestInProgress = false/);
  assert.match(html, /if \(validationRequestInProgress\) return/);
  assert.match(html, /validationRequestInProgress = true/);
  assert.match(html, /validationRequestInProgress = false/);
  assert.match(html, /response\.json\(\)\.catch\(\(\) => null\)/);
  assert.match(html, /result\.ok !== true/);
  assert.match(html, /result\?\.errorCodes/);
  assert.match(html, /result\?\.error \|\|/);
  assert.match(html, /response\.json\(\)\.catch\(\(\) => null\)/);
  assert.match(html, /The AI service returned an invalid response/);
  assert.match(html, /The job service returned an invalid response/);
  assert.match(html, /statusData\.ok !== true/);
  assert.doesNotMatch(html, /setInterval\(/);
});

test("frontend footer uses valid semantic markup", () => {
  assert.match(html, /<footer>\s*AI Video Studio © 2026\s*<\/footer>/);
  assert.doesNotMatch(html, /<\/>\s*AI Video Studio © 2026/);
});
