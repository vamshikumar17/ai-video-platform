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
  assert.equal(data.job.status, "not-tracked");
  assert.equal(data.job.simulated, true);
  assert.equal(data.job.exists, false);
  assert.equal(data.job.generation, false);
  assert.equal(data.job.persistent, false);
  assert.match(data.job.message, /does not store or track jobs/i);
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
  assert.equal(data.job.status, "not-tracked");
  assert.equal(data.job.simulated, true);
  assert.equal(data.job.exists, false);
  assert.equal(data.job.generation, false);
  assert.equal(data.job.persistent, false);
  assert.match(data.job.message, /no job record was stored or tracked/i);
  assert.match(data.job.message, /no video was generated/i);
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
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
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


test("Cloudflare video route rejects missing and incorrect authentication before parsing", async () => {
  for (const env of [{ VIDEO_TEST_SECRET: "expected" }, { VIDEO_TEST_SECRET: "" }]) {
    const response = await call("/generate-video", {
      method: "POST",
      headers: { "X-Video-Test-Secret": "wrong", "Content-Type": "application/json" },
      body: "{ invalid json"
    }, env);
    assert.equal(response.status, 401);
  }
});

test("Cloudflare video generation lock rejects before parsing malformed JSON", async () => {
  const response = await call("/generate-video", {
    method: "POST",
    headers: { "X-Video-Test-Secret": "test-secret", "Content-Type": "application/json" },
    body: "{ invalid json"
  }, { VIDEO_TEST_SECRET: "test-secret" });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /disabled/i);
});

test("Magic Hour generation lock rejects before checking API credentials or parsing body", async () => {
  const response = await call("/magic-hour-generate", {
    method: "POST",
    headers: { "X-Video-Test-Secret": "test-secret", "Content-Type": "application/json" },
    body: "{ invalid json"
  }, { VIDEO_TEST_SECRET: "test-secret" });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /disabled/i);
});

test("Magic Hour generation requires authentication before revealing lock or key state", async () => {
  const response = await call("/magic-hour-generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}"
  }, { MAGIC_HOUR_GENERATION_ENABLED: "true", MAGIC_HOUR_API_KEY: "dummy" });
  assert.equal(response.status, 401);
});

test("Magic Hour generation reports missing API key only after explicit enable flag", async () => {
  const response = await call("/magic-hour-generate", {
    method: "POST",
    headers: { "X-Video-Test-Secret": "test-secret", "Content-Type": "application/json" },
    body: "{}"
  }, { VIDEO_TEST_SECRET: "test-secret", MAGIC_HOUR_GENERATION_ENABLED: "true" });
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /API key is not configured/i);
});

test("Magic Hour status requires authentication before validation", async () => {
  const response = await call("/magic-hour-status");
  assert.equal(response.status, 401);
});

test("Magic Hour status rejects missing and oversized project IDs before provider access", async () => {
  const env = { VIDEO_TEST_SECRET: "test-secret", MAGIC_HOUR_API_KEY: "dummy" };
  for (const path of ["/magic-hour-status", "/magic-hour-status?projectId=" + "x".repeat(201)]) {
    const response = await call(path, {
      headers: { "X-Video-Test-Secret": "test-secret" }
    }, env);
    assert.equal(response.status, 400);
  }
});

test("AI plan route fails closed when Turnstile secret is missing", async () => {
  const response = await call("/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{ invalid json"
  }, {});
  assert.equal(response.status, 500);
  assert.match((await response.json()).error, /not configured/i);
});

test("AI plan route rejects non-object JSON before external verification", async () => {
  const response = await call("/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "[]"
  }, { TURNSTILE_SECRET_KEY: "dummy" });
  assert.equal(response.status, 400);
});

test("Create-video-check rejects non-object JSON without external verification", async () => {
  const response = await call("/create-video-check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "[]"
  }, { TURNSTILE_SECRET_KEY: "dummy" });
  assert.equal(response.status, 400);
});

test("Simulated job creation rejects non-object JSON and non-string prompts", async () => {
  for (const body of ["[]", JSON.stringify({ prompt: { unexpected: true } })]) {
    const response = await call("/create-job", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    });
    assert.equal(response.status, 400);
  }
});

test("Simulated job creation rejects prompts longer than 1500 characters", async () => {
  const response = await call("/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(1501) })
  });
  assert.equal(response.status, 400);
});


test("CORS allows only the published GitHub Pages origin", async () => {
  const allowed = await call("/health", { headers: { Origin: "https://vamshikumar17.github.io" } });
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), "https://vamshikumar17.github.io");
  const denied = await call("/health", { headers: { Origin: "https://evil.example" } });
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
});

test("JSON routes reject missing or incorrect content type", async () => {
  const response = await call("/create-job", {
    method: "POST",
    body: JSON.stringify({ prompt: "test" })
  });
  assert.equal(response.status, 415);
});

test("JSON routes reject oversized request bodies", async () => {
  const response = await call("/create-job", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(17000) })
  });
  assert.equal(response.status, 413);
});

test("Generate route rejects failed Turnstile verification without calling Workers AI", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: false,
    hostname: "vamshikumar17.github.io"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const response = await call("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Test", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "fake-token" })
    }, {
      TURNSTILE_SECRET_KEY: "dummy-secret",
      AI: { run: async () => { aiCalls++; return { response: "should not run" }; } }
    });
    assert.equal(response.status, 403);
    assert.equal(aiCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Generate route runs AI only after successful Turnstile verification for the expected hostname", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true,
    hostname: "vamshikumar17.github.io"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const response = await call("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Test", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "fake-token" })
    }, {
      TURNSTILE_SECRET_KEY: "dummy-secret",
      AI_PLAN_LIMITER: { limit: async () => ({ success: true }) },
      AI: { run: async () => { aiCalls++; return { response: "Mock plan" }; } }
    });
    assert.equal(response.status, 200);
    assert.equal(aiCalls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Generate route rejects non-string prompts and invalid option values before Turnstile", async () => {
  const cases = [
    { prompt: { unexpected: true }, sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" },
    { prompt: "Test", style: "unknown-style", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" },
    { prompt: "Test", voice: ["female"], sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" },
    { prompt: "Test", duration: "999", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" },
    { prompt: "Test", hasImage: "true", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" }
  ];

  let externalCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    externalCalls++;
    return new Response(JSON.stringify({ success: true, hostname: "vamshikumar17.github.io" }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };
  try {
    for (const body of cases) {
      const response = await call("/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      }, { TURNSTILE_SECRET_KEY: "dummy-secret" });
      assert.equal(response.status, 400);
    }
    assert.equal(externalCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Generate route validates prompt length before Turnstile or rate limiter", async () => {
  let externalCalls = 0;
  let limiterCalls = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    externalCalls++;
    return new Response(JSON.stringify({ success: true, hostname: "vamshikumar17.github.io" }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };
  try {
    const response = await call("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        prompt: "x".repeat(1501),
        sessionId: "550e8400-e29b-41d4-a716-446655440000",
        turnstileToken: "token"
      })
    }, {
      TURNSTILE_SECRET_KEY: "dummy-secret",
      AI_PLAN_LIMITER: { limit: async () => { limiterCalls++; return { success: true }; } }
    });
    assert.equal(response.status, 400);
    assert.equal(externalCalls, 0);
    assert.equal(limiterCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("Generate route rejects malformed anonymous session IDs before external verification", async () => {
  const response = await call("/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "Test", sessionId: "not-a-uuid", turnstileToken: "fake-token" })
  }, { TURNSTILE_SECRET_KEY: "dummy-secret" });
  assert.equal(response.status, 400);
});

test("Generate route returns a friendly 429 before calling Workers AI when the session limit is reached", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  let limiterKey = "";
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true, hostname: "vamshikumar17.github.io"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const sessionId = "550e8400-e29b-41d4-a716-446655440000";
    const response = await call("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Test", sessionId, turnstileToken: "fake-token" })
    }, {
      TURNSTILE_SECRET_KEY: "dummy-secret",
      AI_PLAN_LIMITER: { limit: async ({ key }) => { limiterKey = key; return { success: false }; } },
      AI: { run: async () => { aiCalls++; return { response: "should not run" }; } }
    });
    assert.equal(response.status, 429);
    assert.equal(response.headers.get("Retry-After"), "60");
    assert.equal(limiterKey, "generate:" + sessionId);
    assert.equal(aiCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("100 distinct anonymous sessions can pass the mocked limiter concurrently", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  const keys = [];
  globalThis.fetch = async () => new Response(JSON.stringify({
    success: true, hostname: "vamshikumar17.github.io"
  }), { status: 200, headers: { "Content-Type": "application/json" } });
  try {
    const requests = Array.from({ length: 100 }, (_, index) => {
      const sessionId = `550e8400-e29b-41d4-${(0x8000 + index).toString(16).padStart(4,"0")}-446655440000`;
      return call("/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "Mock load test", sessionId, turnstileToken: "fake-token" })
      }, {
        TURNSTILE_SECRET_KEY: "dummy-secret",
        AI_PLAN_LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: true }; } },
        AI: { run: async () => { aiCalls++; return { response: "Mock plan" }; } }
      });
    });
    const responses = await Promise.all(requests);
    assert.equal(responses.filter(response => response.status === 200).length, 100);
    assert.equal(aiCalls, 100);
    assert.equal(new Set(keys).size, 100);
  } finally {
    globalThis.fetch = originalFetch;
  }
});



test("Both Turnstile-protected routes fail closed on hostname mismatch", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return new Response(JSON.stringify({ success: true, hostname: "attacker.example" }), {
      status: 200, headers: { "Content-Type": "application/json" }
    });
  };
  try {
    for (const [path, body] of [
      ["/generate", { prompt: "Test", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" }],
      ["/create-video-check", { prompt: "Test", turnstileToken: "token" }]
    ]) {
      const response = await call(path, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      }, { TURNSTILE_SECRET_KEY: "dummy" });
      assert.equal(response.status, 403);
    }
    assert.equal(calls, 2);
  } finally { globalThis.fetch = originalFetch; }
});

test("Both Turnstile routes reject provider HTTP and malformed JSON responses without running AI", async () => {
  const originalFetch = globalThis.fetch;
  let aiCalls = 0;
  const replies = [
    new Response("upstream unavailable", { status: 503 }),
    new Response("not-json", { status: 200 })
  ];
  globalThis.fetch = async () => replies.shift();
  try {
    const response = await call("/generate", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Test", sessionId: "550e8400-e29b-41d4-a716-446655440000", turnstileToken: "token" })
    }, { TURNSTILE_SECRET_KEY: "dummy", AI: { run: async () => { aiCalls++; return {}; } } });
    assert.equal(response.status, 403);
    const check = await call("/create-video-check", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "Test", turnstileToken: "token" })
    }, { TURNSTILE_SECRET_KEY: "dummy" });
    assert.equal(check.status, 403);
    assert.equal(aiCalls, 0);
  } finally { globalThis.fetch = originalFetch; }
});

test("Magic Hour status handles provider HTTP errors without leaking provider body", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ secret: "do-not-leak" }), {
    status: 502, headers: { "Content-Type": "application/json" }
  });
  try {
    const response = await call("/magic-hour-status?projectId=project-123", {
      headers: { "X-Video-Test-Secret": "secret" }
    }, { VIDEO_TEST_SECRET: "secret", MAGIC_HOUR_API_KEY: "dummy" });
    assert.equal(response.status, 502);
    const data = await response.json();
    assert.equal(data.ok, false);
    assert.equal(JSON.stringify(data).includes("do-not-leak"), false);
  } finally { globalThis.fetch = originalFetch; }
});

test("Magic Hour status handles malformed provider responses and network failures safely", async () => {
  const originalFetch = globalThis.fetch;
  const replies = [
    new Response("not-json", { status: 200 }),
    new Error("network detail must not leak")
  ];
  globalThis.fetch = async () => {
    const item = replies.shift();
    if (item instanceof Error) throw item;
    return item;
  };
  try {
    for (let i = 0; i < 2; i++) {
      const response = await call("/magic-hour-status?projectId=project-123", {
        headers: { "X-Video-Test-Secret": "secret" }
      }, { VIDEO_TEST_SECRET: "secret", MAGIC_HOUR_API_KEY: "dummy" });
      assert.equal(response.status, i === 0 ? 502 : 500);
      const data = await response.json();
      assert.equal(JSON.stringify(data).includes("network detail"), false);
    }
  } finally { globalThis.fetch = originalFetch; }
});
