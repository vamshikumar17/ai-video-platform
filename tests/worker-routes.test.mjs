import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../index.js", import.meta.url), "utf8");
const workerModule = await import(
  "data:text/javascript;base64," + Buffer.from(source).toString("base64")
);
const worker = workerModule.default;

async function call(path, options = {}, env = {}) {
  return worker.fetch(
    new Request("https://worker.test" + path, options),
    env
  );
}

test("GET /job-status rejects a missing ID", async () => {
  const response = await call("/job-status");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).ok, false);
});

test("GET /job-status rejects a malformed ID", async () => {
  const response = await call("/job-status?id=not-a-uuid");
  assert.equal(response.status, 400);
  assert.equal((await response.json()).ok, false);
});

test("GET /job-status returns an explicitly simulated response for UUID v4", async () => {
  const id = "550e8400-e29b-41d4-a716-446655440000";
  const response = await call("/job-status?id=" + id);
  const data = await response.json();

  assert.equal(response.status, 200);
  assert.equal(data.ok, true);
  assert.equal(data.job.id, id);
  assert.equal(data.job.status, "queued");
  assert.equal(data.job.simulated, true);
  assert.equal(data.job.generation, false);
  assert.equal(data.job.persistent, false);
  assert.match(data.job.message, /no video was generated/i);
});

test("POST /create-job returns a simulated UUID v4 without generating video", async () => {
  const response = await call("/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Test prompt" })
  });
  const data = await response.json();

  assert.equal(response.status, 202);
  assert.equal(data.ok, true);
  assert.match(
    data.job.id,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );
  assert.equal(data.job.status, "queued");
  assert.equal(data.job.generation, false);
});

test("POST /create-job rejects an empty prompt", async () => {
  const response = await call("/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "   " })
  });
  assert.equal(response.status, 400);
});

test("OPTIONS preflight remains available", async () => {
  const response = await call("/job-status", { method: "OPTIONS" });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), "*");
});


test("POST /generate-video stays locked when its enable flag is absent", async () => {
  const response = await call("/generate-video", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Video-Test-Secret": "test-secret"
    },
    body: JSON.stringify({ prompt: "Safety test", testGeneration: true })
  }, { VIDEO_TEST_SECRET: "test-secret" });

  assert.equal(response.status, 403);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /disabled/i);
});

test("POST /magic-hour-generate stays locked when its enable flag is absent", async () => {
  const response = await call("/magic-hour-generate", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Video-Test-Secret": "test-secret"
    },
    body: JSON.stringify({ prompt: "Safety test" })
  }, {
    VIDEO_TEST_SECRET: "test-secret",
    MAGIC_HOUR_API_KEY: "test-api-key"
  });

  assert.equal(response.status, 403);
  const data = await response.json();
  assert.equal(data.ok, false);
  assert.match(data.error, /disabled/i);
});
