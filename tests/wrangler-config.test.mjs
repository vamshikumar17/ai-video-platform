import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const configText = await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const config = JSON.parse(configText);

test("Wrangler configuration keeps required production bindings declared", () => {
  assert.equal(config.name, "old-mountain-daf9");
  assert.equal(config.ai?.binding, "AI");

  const kv = config.kv_namespaces?.find(binding => binding.binding === "JOBS_KV");
  assert.ok(kv, "JOBS_KV binding must be declared");
  assert.equal(kv.id, "88f5f73ddd204776b8ed8a84299e4fe5");

  const limiter = config.ratelimits?.find(binding => binding.name === "AI_PLAN_LIMITER");
  assert.ok(limiter, "AI_PLAN_LIMITER binding must be declared");
  assert.equal(limiter.namespace_id, "827126041");
  assert.deepEqual(limiter.simple, { limit: 10, period: 60 });
});

test("Wrangler configuration does not enable real video generation", () => {
  assert.notEqual(config.vars?.CLOUDFLARE_VIDEO_GENERATION_ENABLED, "true");
  assert.notEqual(config.vars?.MAGIC_HOUR_GENERATION_ENABLED, "true");
});
