import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { randomUUID, webcrypto } from "node:crypto";

const source = (await readFile("index.js", "utf8"))
  .replace(/^export default\s*\{/, "const worker = {")
  + "\nglobalThis.__worker = worker;";

function makeWorker(fetchMock = async () => {
  throw new Error("Unexpected outbound request in test");
}) {
  const sandbox = {
    Request,
    Response,
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    ReadableStream,
    crypto: webcrypto,
    fetch: fetchMock,
    console: { log() {}, warn() {}, error() {} }
  };
  vm.runInNewContext(source, sandbox, { timeout: 1000 });
  return sandbox.__worker;
}

function request(path, { method = "GET", origin, body, headers = {} } = {}) {
  const requestHeaders = new Headers(headers);
  if (origin) requestHeaders.set("Origin", origin);
  if (body !== undefined) requestHeaders.set("Content-Type", "application/json");
  return new Request("https://worker.test" + path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
}

const allowedOrigin = "https://vamshikumar17.github.io";
const turnstileOK = async () => new Response(JSON.stringify({
  success: true,
  hostname: "vamshikumar17.github.io"
}), { status: 200 });

test("health route returns healthy response and CORS for the website", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/health", { origin: allowedOrigin }), {
    AI: { run: async () => ({ response: "mock" }) },
    JOBS_KV: { async get() { return null; }, async put() {} }
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
  const data = await response.json();
  assert.equal(data.ok, true);
  assert.equal(data.service, "ai-video-backend");
  assert.equal(data.aiBindingConfigured, true);
  assert.equal(data.jobStorageConfigured, true);
});

test("unapproved browser origin is rejected", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/health", { origin: "https://example.com" }), {});
  assert.equal(response.status, 403);
});

test("CORS preflight allows only the configured website and expected headers", async () => {
  const worker = makeWorker();
  const allowed = await worker.fetch(new Request("https://worker.test/generate", {
    method: "OPTIONS",
    headers: {
      "Origin": allowedOrigin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type"
    }
  }), {});
  assert.equal(allowed.status, 204);
  assert.equal(allowed.headers.get("Access-Control-Allow-Origin"), allowedOrigin);
  assert.match(allowed.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.match(allowed.headers.get("Access-Control-Allow-Headers"), /Content-Type/i);
  assert.equal(allowed.headers.get("Cache-Control"), "no-store");

  const denied = await worker.fetch(new Request("https://worker.test/generate", {
    method: "OPTIONS",
    headers: { "Origin": "https://untrusted.example" }
  }), {});
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get("Access-Control-Allow-Origin"), null);
});

test("requests without an Origin header remain usable by non-browser clients without wildcard CORS", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(new Request("https://worker.test/health"), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal(response.headers.get("Vary"), "Origin");
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("job creation and status server errors are non-cacheable", async () => {
  const worker = makeWorker(turnstileOK);
  const create = await worker.fetch(request("/create-job", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "Test error path", turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    JOBS_KV: { async put() { throw new Error("simulated KV failure"); } }
  });
  assert.equal(create.status, 500);
  assert.equal(create.headers.get("Cache-Control"), "no-store");

  const status = await worker.fetch(request("/job-status", { origin: allowedOrigin }), {});
  assert.equal(status.status, 503);
  assert.equal(status.headers.get("Cache-Control"), "no-store");
});

test("video model status does not claim provider readiness without a live check", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/video-model-test"), {});
  assert.equal(response.status, 200);
  const data = await response.json();
  assert.equal(data.routeConfigured, true);
  assert.equal(data.readinessVerified, false);
  assert.equal(data.generation, false);
  assert.match(data.message, /readiness has not been tested/i);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
});

test("video generation remains disabled without explicit environment flag", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/generate-video", {
    method: "POST",
    body: { testGeneration: true, prompt: "safe test" },
    headers: { "X-Video-Test-Secret": "test-secret" }
  }), { VIDEO_TEST_SECRET: "test-secret", CLOUDFLARE_VIDEO_GENERATION_ENABLED: "false" });
  assert.equal(response.status, 403);
  assert.match((await response.json()).error, /disabled/i);
});

test("AI plan route rejects malformed JSON before verification or AI call", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(new Request("https://worker.test/generate", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: "{not-json"
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 400);
});

test("video validation route rejects malformed JSON with 400", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(new Request("https://worker.test/create-video-check", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: "{not-json"
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 400);
});

test("simulated job route rejects malformed JSON with 400", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(new Request("https://worker.test/create-job", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: "{not-json"
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 400);
});

test("locked video endpoints reject malformed JSON safely before any provider call", async () => {
  const worker = makeWorker(async () => {
    throw new Error("Provider call must not occur");
  });
  const malformed = "{not-json";
  const cloudflare = await worker.fetch(new Request("https://worker.test/generate-video", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Video-Test-Secret": "test-secret" },
    body: malformed
  }), {
    VIDEO_TEST_SECRET: "test-secret",
    CLOUDFLARE_VIDEO_GENERATION_ENABLED: "true"
  });
  assert.equal(cloudflare.status, 400);

  const magicHour = await worker.fetch(new Request("https://worker.test/magic-hour-generate", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Video-Test-Secret": "test-secret" },
    body: malformed
  }), {
    VIDEO_TEST_SECRET: "test-secret",
    MAGIC_HOUR_API_KEY: "mock-key",
    MAGIC_HOUR_GENERATION_ENABLED: "true"
  });
  assert.equal(magicHour.status, 400);
});

test("AI plan route rejects unsupported settings before AI call", async () => {
  let aiCalls = 0;
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: {
      prompt: "A sunset over the sea",
      style: "unknown-style",
      turnstileToken: "valid-test-token"
    }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => { aiCalls++; return { response: "unexpected" }; } }
  });
  assert.equal(response.status, 400);
  assert.equal(aiCalls, 0);
});

test("AI plan route rejects invalid prompt and settings before Turnstile request", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => {
    outboundCalls++;
    return turnstileOK();
  });
  const cases = [
    { prompt: "   ", turnstileToken: "test-token" },
    { prompt: "A valid prompt", style: "not-supported", turnstileToken: "test-token" }
  ];

  for (const body of cases) {
    const response = await worker.fetch(request("/generate", {
      method: "POST",
      origin: allowedOrigin,
      body
    }), {
      TURNSTILE_SECRET_KEY: "test-secret",
      AI: { run: async () => { throw new Error("AI must not run"); } }
    });
    assert.equal(response.status, 400);
  }

  assert.equal(outboundCalls, 0);
});

test("AI plan route rejects oversized request bodies before verification or AI", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => {
    outboundCalls++;
    return turnstileOK();
  });
  const response = await worker.fetch(new Request("https://worker.test/generate", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(17000), turnstileToken: "test-token" })
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => { throw new Error("AI must not run"); } }
  });
  assert.equal(response.status, 413);
  assert.equal(outboundCalls, 0);
});

test("job creation rejects oversized request bodies before Turnstile or KV", async () => {
  let outboundCalls = 0;
  let writes = 0;
  const worker = makeWorker(async () => { outboundCalls++; return turnstileOK(); });
  const response = await worker.fetch(new Request("https://worker.test/create-job", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(17000), turnstileToken: "test-token" })
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    JOBS_KV: { async put() { writes++; } }
  });
  assert.equal(response.status, 413);
  assert.equal(outboundCalls, 0);
  assert.equal(writes, 0);
});

test("video validation rejects oversized request bodies before Turnstile", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => { outboundCalls++; return turnstileOK(); });
  const response = await worker.fetch(new Request("https://worker.test/create-video-check", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt: "x".repeat(17000), turnstileToken: "test-token" })
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 413);
  assert.equal(outboundCalls, 0);
});

test("AI plan route reports missing AI binding without throwing", async () => {
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A sunset over the sea", turnstileToken: "valid-test-token" }
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 503);
});

test("AI plan route applies a bounded completion-token limit", async () => {
  let receivedOptions;
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A short product video", turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async (_model, options) => {
      receivedOptions = options;
      return { response: "1. Video concept: A cinematic product story.\n2. Scene description: A subject moves through a carefully lit environment.\n3. Camera movement: Slow tracking shot with a gentle push-in.\n4. Visual style: Rich contrast and natural textures.\n5. Voice direction: Clear, warm narration.\n6. Music direction: Subtle cinematic score.\n7. Sound effects: Restrained environmental details.\n8. Final generation prompt: Create a polished cinematic sequence with coherent motion and lighting." };
    } }
  });
  assert.equal(response.status, 200);
  assert.equal(receivedOptions.max_completion_tokens, 512);
});

test("AI plan route rejects oversized model output", async () => {
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A short product video", turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => ({ response: "x".repeat(12001) }) }
  });
  assert.equal(response.status, 502);
});

test("AI plan route rejects a placeholder instead of reporting a completed plan", async () => {
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A cinematic walking scene", turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => ({ response: "AI generated the video plan." }) }
  });
  assert.equal(response.status, 502);
  assert.match((await response.json()).error, /incomplete production plan/i);
});

test("AI plan route rejects empty AI response", async () => {
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A sunset over the sea", turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => ({}) }
  });
  assert.equal(response.status, 502);
});

test("AI plan route rejects missing Turnstile token before AI call", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A sunset over the sea" }
  }), { TURNSTILE_SECRET_KEY: "test-secret", AI: { run: async () => { throw new Error("AI must not run"); } } });
  assert.equal(response.status, 403);
});

test("AI plan route rejects prompts over 1500 characters before AI call", async () => {
  let aiCalls = 0;
  const worker = makeWorker(turnstileOK);
  const response = await worker.fetch(request("/generate", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "x".repeat(1501), turnstileToken: "valid-test-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    AI: { run: async () => { aiCalls++; return { response: "unexpected" }; } }
  });
  assert.equal(response.status, 400);
  assert.equal(aiCalls, 0);
});

test("frontend resets the AI-plan Turnstile token after success or failure", async () => {
  const html = await readFile("index.html", "utf8");
  assert.match(
    html,
    /finally\s*\{[\s\S]*?turnstile\.reset\(\);[\s\S]*?generationInProgress = false;/
  );
  assert.match(html, /Could not reset Turnstile after the AI plan attempt/);
});

test("frontend resets Turnstile after consuming a simulated-job token", async () => {
  const html = await readFile("index.html", "utf8");
  assert.match(
    html,
    /resolve\(token\);[\s\S]*?turnstile\.reset\(\);[\s\S]*?return;/
  );
  assert.match(html, /Security verification timed out/);
  assert.match(html, /Security check expired/);
  assert.match(html, /Security verification failed to load/);
});

test("frontend provides an accessible image-size error and preview failure handling", async () => {
  const html = await readFile("index.html", "utf8");
  assert.match(html, /id="imageStatus"[^>]*aria-live="polite"/);
  assert.match(html, /file\.size > maxImageBytes/);
  assert.match(html, /Image too large\. Please choose an image 5 MB or smaller\./);
  assert.match(html, /imagePreview[\s\S]*?addEventListener\("error"/);
});

test("simulated job is written to KV with a 24-hour TTL and can be read back", async () => {
  const values = new Map();
  let putOptions;
  const kv = {
    async put(key, value, options) { values.set(key, value); putOptions = options; },
    async get(key) { return values.has(key) ? JSON.parse(values.get(key)) : null; }
  };
  const worker = makeWorker(turnstileOK);
  const created = await worker.fetch(request("/create-job", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "A harmless simulated job", turnstileToken: "one-time-test-token" }
  }), { TURNSTILE_SECRET_KEY: "test-secret", JOBS_KV: kv });
  assert.equal(created.status, 202);
  assert.equal(created.headers.get("Cache-Control"), "no-store");
  assert.equal(putOptions.expirationTtl, 86400);
  const createdData = await created.json();
  assert.equal(createdData.ok, true);
  assert.equal(createdData.job.generation, false);
  assert.equal(Object.hasOwn(createdData.job, "prompt"), false);
  assert.match(createdData.job.message, /No video was generated/);

  const status = await worker.fetch(request("/job-status?id=" + encodeURIComponent(createdData.job.id), {
    origin: allowedOrigin
  }), { JOBS_KV: kv });
  assert.equal(status.status, 200);
  assert.equal(status.headers.get("Cache-Control"), "no-store");
  const statusData = await status.json();
  assert.equal(statusData.job.id, createdData.job.id);
  assert.equal(statusData.job.status, "queued");
});

test("job creation rejects failed Turnstile verification and does not write KV", async () => {
  let writes = 0;
  const worker = makeWorker(async () => new Response(JSON.stringify({
    success: false, hostname: "vamshikumar17.github.io"
  }), { status: 200 }));
  const response = await worker.fetch(request("/create-job", {
    method: "POST",
    origin: allowedOrigin,
    body: { prompt: "Do not create", turnstileToken: "invalid-token" }
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    JOBS_KV: { async put() { writes++; } }
  });
  assert.equal(response.status, 403);
  assert.equal(writes, 0);
});

test("real Magic Hour generation remains disabled", async () => {
  const worker = makeWorker();
  const response = await worker.fetch(request("/magic-hour-generate", {
    method: "POST",
    body: { prompt: "test" },
    headers: { "X-Video-Test-Secret": "test-secret" }
  }), {
    VIDEO_TEST_SECRET: "test-secret",
    MAGIC_HOUR_API_KEY: "mock-key",
    MAGIC_HOUR_GENERATION_ENABLED: "false"
  });
  assert.notEqual(response.status, 200);
  assert.equal(response.status, 403);
});

test("Cloudflare video route rejects oversized request bodies before AI call", async () => {
  let aiCalls = 0;
  const worker = makeWorker();
  const response = await worker.fetch(request("/generate-video", {
    method: "POST",
    body: { testGeneration: true, prompt: "x".repeat(17000) },
    headers: { "X-Video-Test-Secret": "test-secret" }
  }), {
    VIDEO_TEST_SECRET: "test-secret",
    CLOUDFLARE_VIDEO_GENERATION_ENABLED: "true",
    AI: { run: async () => { aiCalls++; return {}; } }
  });
  assert.equal(response.status, 413);
  assert.equal(aiCalls, 0);
});

test("Magic Hour route rejects oversized request bodies before provider call", async () => {
  let providerCalls = 0;
  const worker = makeWorker(async () => { providerCalls++; throw new Error("Provider must not be called"); });
  const response = await worker.fetch(request("/magic-hour-generate", {
    method: "POST",
    body: { prompt: "x".repeat(17000) },
    headers: { "X-Video-Test-Secret": "test-secret" }
  }), {
    VIDEO_TEST_SECRET: "test-secret",
    MAGIC_HOUR_API_KEY: "mock-key",
    MAGIC_HOUR_GENERATION_ENABLED: "true"
  });
  assert.equal(response.status, 413);
  assert.equal(providerCalls, 0);
});

test("API responses are not cacheable, including rejected-origin responses", async () => {
  const worker = makeWorker();
  const health = await worker.fetch(request("/health", { origin: allowedOrigin }), {});
  assert.equal(health.headers.get("Cache-Control"), "no-store");

  const rejected = await worker.fetch(request("/health", { origin: "https://untrusted.example" }), {});
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get("Cache-Control"), "no-store");

  const missingJob = await worker.fetch(request("/job-status?id=00000000-0000-4000-8000-000000000000"), {
    JOBS_KV: { async get() { return null; } }
  });
  assert.equal(missingJob.headers.get("Cache-Control"), "no-store");
});

test("streaming body limit rejects oversized chunked bodies without Content-Length", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => { outboundCalls++; return turnstileOK(); });
  const oversized = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"prompt":"' + "x".repeat(9000) + '"}'));
      controller.enqueue(new TextEncoder().encode("x".repeat(9000)));
      controller.close();
    }
  });
  const response = await worker.fetch(new Request("https://worker.test/create-job", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: oversized,
    duplex: "half"
  }), {
    TURNSTILE_SECRET_KEY: "test-secret",
    JOBS_KV: { async put() { throw new Error("KV must not be written"); } }
  });
  assert.equal(response.status, 413);
  assert.equal(outboundCalls, 0);
});

test("streaming body limit counts UTF-8 bytes rather than JavaScript characters", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => { outboundCalls++; return turnstileOK(); });
  const payload = new TextEncoder().encode(JSON.stringify({
    prompt: "😀".repeat(5000),
    turnstileToken: "test-token"
  }));
  assert.ok(payload.byteLength > 16384);
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(payload.slice(0, 8000));
      controller.enqueue(payload.slice(8000));
      controller.close();
    }
  });
  const response = await worker.fetch(new Request("https://worker.test/generate", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: stream,
    duplex: "half"
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 413);
  assert.equal(outboundCalls, 0);
});

test("streaming body reader rejects invalid UTF-8 safely", async () => {
  let outboundCalls = 0;
  const worker = makeWorker(async () => { outboundCalls++; return turnstileOK(); });
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([0x7b, 0x22, 0x70, 0x72, 0x6f, 0x6d, 0x70, 0x74, 0x22, 0x3a, 0xff, 0x7d]));
      controller.close();
    }
  });
  const response = await worker.fetch(new Request("https://worker.test/create-job", {
    method: "POST",
    headers: { "Origin": allowedOrigin, "Content-Type": "application/json" },
    body: stream,
    duplex: "half"
  }), { TURNSTILE_SECRET_KEY: "test-secret" });
  assert.equal(response.status, 400);
  assert.equal(outboundCalls, 0);
});


test("job status rejects malformed UUIDs without reading KV", async () => {
  let reads = 0;
  const worker = makeWorker();
  const response = await worker.fetch(request("/job-status?id=aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"), {
    JOBS_KV: { async get() { reads++; return null; } }
  });
  assert.equal(response.status, 400);
  assert.equal(reads, 0);
});
