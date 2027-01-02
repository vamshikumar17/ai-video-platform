async function verifyTurnstile(token, secret) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ secret, response: token }),
        signal: controller.signal
      }
    );
    if (!response.ok) return false;
    const result = await response.json();
    return result?.success === true &&
      result.hostname === "vamshikumar17.github.io";
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function readJsonBody(request, maxBytes = 16 * 1024) {
  const contentType = request.headers.get("Content-Type") || "";
  if (!/^application\/json(?:\s*;|\s*$)/i.test(contentType)) {
    throw Object.assign(new Error("Content-Type must be application/json."), { status: 415 });
  }

  const declaredLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    throw Object.assign(new Error("Request body is too large."), { status: 413 });
  }
  if (!request.body) {
    throw Object.assign(new Error("A JSON request body is required."), { status: 400 });
  }

  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw Object.assign(new Error("Request body is too large."), { status: 413 });
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    const parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw Object.assign(new Error("A JSON object is required."), { status: 400 });
    }
    return parsed;
  } catch (error) {
    if (error.status) throw error;
    throw Object.assign(new Error("Invalid JSON request body."), { status: 400 });
  }
}

export default {
  async fetch(request, env) {
    const requestOrigin = request.headers.get("Origin");
    const corsHeaders = {
      ...(requestOrigin === "https://vamshikumar17.github.io"
        ? {
            "Access-Control-Allow-Origin": requestOrigin,
            "Vary": "Origin"
          }
        : {}),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Video-Test-Secret"
    };

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        headers: corsHeaders
      });
    }

    const url = new URL(request.url);

    // =========================================================
    // HEALTH CHECK
    // =========================================================

    if (
      url.pathname === "/health" &&
      request.method === "GET"
    ) {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "ai-video-backend",
          aiBindingConfigured: Boolean(env.AI),
          aiConnectivityVerified: false
        }),
        {
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders
          }
        }
      );
    }

    // =========================================================
    // SAFE VIDEO MODEL TEST
    // Does NOT generate a video.
    // =========================================================

    if (
      url.pathname === "/video-model-test" &&
      request.method === "GET"
    ) {
      return new Response(
        JSON.stringify({
          ok: true,
          model: "pruna/p-video",
          ready: true,
          generation: false,
          message:
            "Video model route is configured. No video was generated."
        }),
        {
          headers: {
            "Content-Type": "application/json",
            ...corsHeaders
          }
        }
      );
    }

    // =========================================================
    // CLOUDFLARE P-VIDEO TEST ROUTE
    // Protected by VIDEO_TEST_SECRET.
    // =========================================================

    if (
      url.pathname === "/generate-video" &&
      request.method === "POST"
    ) {
      try {
        const providedSecret =
          request.headers.get("X-Video-Test-Secret");

        if (
          !env.VIDEO_TEST_SECRET ||
          providedSecret !== env.VIDEO_TEST_SECRET
        ) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Unauthorized video generation request."
            }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        // SAFETY LOCK: reject before parsing request data or invoking AI.
        if (env.CLOUDFLARE_VIDEO_GENERATION_ENABLED !== "true") {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Video generation is currently disabled."
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A JSON object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (body.testGeneration !== true) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Real video generation requires testGeneration: true."
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const prompt =
          typeof body.prompt === "string" ? body.prompt.trim() : "";

        if (!prompt || prompt.length > 1500) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Prompt is required."
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const video = await env.AI.run(
          "pruna/p-video",
          {
            prompt,
            duration: 5,
            resolution: "720p",
            aspect_ratio: "16:9",
            draft: true
          }
        );

        return new Response(
          JSON.stringify({
            ok: true,
            status: "video-generated",
            video
          }),
          {
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );

      } catch (error) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Video generation failed."
          }),
          {
            status: error.status || 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      }
    }

    // =========================================================
    // AI PRODUCTION PLAN
    // This uses Workers AI and does NOT call Magic Hour.
    // =========================================================

    if (
  url.pathname === "/generate" &&
  request.method === "POST"
) {
      try {
        if (!env.TURNSTILE_SECRET_KEY) {
          return new Response(
            JSON.stringify({ ok: false, error: "Security verification is not configured." }),
            { status: 500, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A JSON object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const sessionId =
          typeof body.sessionId === "string" ? body.sessionId.trim() : "";
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
          return new Response(
            JSON.stringify({ ok: false, error: "Please refresh the page and try again." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const prompt =
          typeof body.prompt === "string" ? body.prompt.trim() : "";

        if (!prompt || prompt.length > 1500) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Prompt must contain 1–1500 characters."
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const allowedOptions = {
          style: ["", "cinematic", "cartoon", "anime", "realistic", "3d"],
          voice: ["", "male", "female", "child"],
          music: ["", "cinematic", "happy", "emotional", "adventure", "calm"],
          sound: ["", "none", "nature", "city", "action", "magic", "funny"],
          duration: ["", "5", "10", "15", "30"]
        };

        for (const [field, allowedValues] of Object.entries(allowedOptions)) {
          const value = body[field] === undefined || body[field] === null
            ? ""
            : body[field];
          if (typeof value !== "string" || !allowedValues.includes(value)) {
            return new Response(
              JSON.stringify({ ok: false, error: `Invalid ${field} selection.` }),
              { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
            );
          }
        }

        if (body.hasImage !== undefined && typeof body.hasImage !== "boolean") {
          return new Response(
            JSON.stringify({ ok: false, error: "Invalid image selection." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const style = body.style || "default";
        const voice = body.voice || "default";
        const music = body.music || "default";
        const sound = body.sound || "default";
        const duration = body.duration || "default";
        const hasImage = body.hasImage === true;

        const turnstileToken =
          String(body.turnstileToken || "").trim();

        if (!turnstileToken) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification is required."
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const verified = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY);
        if (!verified) {
          return new Response(
            JSON.stringify({ ok: false, error: "Security verification failed." }),
            { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        if (!env.AI_PLAN_LIMITER) {
          return new Response(
            JSON.stringify({ ok: false, error: "The AI service is temporarily unavailable. Please try again later." }),
            { status: 503, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const rateLimit = await env.AI_PLAN_LIMITER.limit({ key: `generate:${sessionId}` });
        if (!rateLimit.success) {
          return new Response(
            JSON.stringify({ ok: false, error: "You've reached the request limit. Please wait a minute before trying again." }),
            { status: 429, headers: { "Content-Type": "application/json", "Retry-After": "60", ...corsHeaders } }
          );
        }

        const aiPrompt = `
You are the AI director for an advanced AI video-generation platform.

Create a concise production plan for this video request.

User prompt:
${prompt}

Video style:
${style}

Voice:
${voice}

Music:
${music}

Sound effects:
${sound}

Duration:
${duration} seconds

Image selection:
${hasImage ? "A local preview is selected, but its image data has NOT been uploaded or analyzed. Do not infer or describe image contents. Treat it only as a future visual reference." : "No image selected."}

Return:
1. Video concept
2. Scene description
3. Camera movement
4. Visual style
5. Voice direction
6. Music direction
7. Sound effects
8. Final generation prompt

Keep the answer practical for a future video-generation engine.
`;

        const aiResponse = await env.AI.run(
          "@cf/meta/llama-3.2-3b-instruct",
          {
            messages: [
              {
                role: "system",
                content:
                  "You are a professional AI video director. Create clear, useful production plans for video generation."
              },
              {
                role: "user",
                content: aiPrompt
              }
            ]
          }
        );

        return new Response(
          JSON.stringify({
            ok: true,
            status: "ai-generated",
            message:
              aiResponse.response ||
              "AI generated the video plan.",
            settings: {
              style,
              voice,
              music,
              sound,
              duration,
              hasImage
            }
          }),
          {
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );

      } catch (error) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "AI generation failed."
          }),
          {
            status: error.status || 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      }
    }
    
    // =========================================================
    // SAFE VIDEO CREATION CHECK — NO GENERATION
    // =========================================================
    if (
      url.pathname === "/create-video-check" &&
      request.method === "POST"
    ) {
      try {
        if (!env.TURNSTILE_SECRET_KEY) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification is not configured."
            }),
            {
              status: 500,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A JSON object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
        const token = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";

        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId)) {
          return new Response(JSON.stringify({ ok: false, error: "Please refresh the page and try again." }), {
            status: 400, headers: { "Content-Type": "application/json", ...corsHeaders }
          });
        }

        if (!token) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification is required. Please complete the check again."
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        if (!prompt || prompt.length > 1500) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Prompt must contain 1–1500 characters."
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const verified = await verifyTurnstile(token, env.TURNSTILE_SECRET_KEY);
        if (!verified) {
          return new Response(
            JSON.stringify({ ok: false, error: "Security verification failed." }),
            { status: 403, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        if (!env.AI_PLAN_LIMITER) {
          return new Response(JSON.stringify({ ok: false, error: "The validation service is temporarily unavailable. Please try again later." }), {
            status: 503, headers: { "Content-Type": "application/json", ...corsHeaders }
          });
        }
        const validationRateLimit = await env.AI_PLAN_LIMITER.limit({ key: `create-video-check:session:${sessionId}` });
        if (!validationRateLimit.success) {
          return new Response(JSON.stringify({ ok: false, error: "Too many validation requests. Please wait a minute before trying again." }), {
            status: 429, headers: { "Content-Type": "application/json", "Retry-After": "60", ...corsHeaders }
          });
        }

        return new Response(
          JSON.stringify({
            ok: true,
            status: "validated",
            generation: false,
            message: "Request validated. No video was generated and no Magic Hour credits were used."
          }),
          {
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      } catch (error) {
        console.error("Create-video validation failed:", error);

        return new Response(
          JSON.stringify({
            ok: false,
            error: "Request validation failed."
          }),
          {
            status: error.status || 400,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      }
    }
    
     // =========================================================
    // MAGIC HOUR TEXT-TO-VIDEO
    //
    // Protected by VIDEO_TEST_SECRET.
    // The public website cannot call this without the secret.
    //
    // IMPORTANT:
    // This submits ONE Magic Hour generation job and returns
    // the project ID.
    // =========================================================

    if (
      url.pathname === "/magic-hour-generate" &&
      request.method === "POST"
    ) {
      try {
        const providedSecret =
          request.headers.get("X-Video-Test-Secret");

        if (
          !env.VIDEO_TEST_SECRET ||
          providedSecret !== env.VIDEO_TEST_SECRET
        ) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Unauthorized Magic Hour request."
            }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        // SAFETY LOCK: Magic Hour generation is disabled by default.
        if (env.MAGIC_HOUR_GENERATION_ENABLED !== "true") {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Video generation is currently disabled."
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        if (!env.MAGIC_HOUR_API_KEY) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Magic Hour API key is not configured."
            }),
            {
              status: 500,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }


        
        const body = await readJsonBody(request);
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A JSON object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const prompt =
          typeof body.prompt === "string" ? body.prompt.trim() : "";

        if (!prompt || prompt.length > 1500) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Prompt is required."
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const magicHourResponse = await fetch(
          "https://api.magichour.ai/v1/text-to-video",
          {
            method: "POST",
            headers: {
              "Authorization":
                `Bearer ${env.MAGIC_HOUR_API_KEY}`,
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({
              name: "AI Video Studio test",
              end_seconds: 5,
              aspect_ratio: "16:9",
              resolution: "720p",
              model: "kling-3.0",
              audio: true,
              style: {
                prompt
              }
            })
          }
        );

        const result =
          await magicHourResponse.json();

        if (!magicHourResponse.ok) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Magic Hour video request failed."
            }),
            {
              status: magicHourResponse.status,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        return new Response(
          JSON.stringify({
            ok: true,
            status: "submitted",
            projectId: result.id,
            magicHour: result
          }),
          {
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );

      } catch (error) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Magic Hour request failed."
          }),
          {
            status: error.status || 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      }
    }

    // =========================================================
    // MAGIC HOUR PROJECT STATUS
    //
    // This checks an existing project.
    // It does NOT create another video.
    // =========================================================

    if (
      url.pathname === "/magic-hour-status" &&
      request.method === "GET"
    ) {
      try {
        const providedSecret =
          request.headers.get("X-Video-Test-Secret");

        if (
          !env.VIDEO_TEST_SECRET ||
          providedSecret !== env.VIDEO_TEST_SECRET
        ) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Unauthorized Magic Hour status request."
            }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        if (!env.MAGIC_HOUR_API_KEY) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "Magic Hour API key is not configured."
            }),
            {
              status: 500,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const projectId =
          url.searchParams.get("projectId");

        if (!projectId || projectId.length > 200) {
          return new Response(
            JSON.stringify({
              ok: false,
              error:
                "projectId is required."
            }),
            {
              status: 400,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        let statusResponse;
        try {
          statusResponse = await fetch(
            `https://api.magichour.ai/v1/video-projects/${encodeURIComponent(projectId)}`,
            {
              method: "GET",
              headers: {
                "Authorization": `Bearer ${env.MAGIC_HOUR_API_KEY}`,
                "Accept": "application/json"
              },
              signal: controller.signal
            }
          );
        } finally {
          clearTimeout(timeout);
        }

        if (!statusResponse.ok) {
          return new Response(
            JSON.stringify({ ok: false, error: "Magic Hour status provider returned an error." }),
            {
              status: statusResponse.status >= 400 && statusResponse.status < 500 ? statusResponse.status : 502,
              headers: { "Content-Type": "application/json", ...corsHeaders }
            }
          );
        }

        let result;
        try {
          result = await statusResponse.json();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Magic Hour returned an invalid response." }),
            { status: 502, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        return new Response(
          JSON.stringify({ ok: true, project: result }),
          { status: 200, headers: { "Content-Type": "application/json", ...corsHeaders } }
        );

      } catch (error) {
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Magic Hour status request failed."
          }),
          {
            status: 500,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      }
    }
    // =========================================================
    // SIMULATED VIDEO JOB — NO VIDEO GENERATION
    // =========================================================

    // =========================================================
    // SIMULATED VIDEO JOB — PERSISTENT METADATA ONLY
    // No video generation, Workers AI, or paid API is used here.
    // =========================================================

    if (
      url.pathname === "/create-job" &&
      request.method === "POST"
    ) {
      try {
        if (!env.TURNSTILE_SECRET_KEY) {
          return new Response(
            JSON.stringify({ ok: false, error: "Security verification is not configured." }),
            { status: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        const body = await readJsonBody(request);
        const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim() : "";
        const turnstileToken = typeof body.turnstileToken === "string" ? body.turnstileToken.trim() : "";
        const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

        if (!prompt || prompt.length > 1500) {
          return new Response(
            JSON.stringify({ ok: false, error: "Prompt must contain 1–1500 characters." }),
            { status: 400, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }
        if (!uuidV4Pattern.test(sessionId)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid session ID is required." }),
            { status: 400, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }
        if (!turnstileToken) {
          return new Response(
            JSON.stringify({ ok: false, error: "A fresh security verification is required." }),
            { status: 403, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        // Confirm the limiter binding exists before external verification.
        // Apply the actual quota only after Turnstile succeeds so unverified
        // callers cannot exhaust a shared customer's allowance.
        if (!env.AI_PLAN_LIMITER) {
          return new Response(
            JSON.stringify({ ok: false, error: "Job creation is temporarily unavailable." }),
            { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        const verified = await verifyTurnstile(turnstileToken, env.TURNSTILE_SECRET_KEY);
        if (!verified) {
          return new Response(
            JSON.stringify({ ok: false, error: "Security verification failed. Please complete the check again." }),
            { status: 403, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        // Use the validated session ID rather than IP addresses, which can
        // be shared by many legitimate users on mobile networks or proxies.
        const jobRateLimit = await env.AI_PLAN_LIMITER.limit({
          key: `create-job:session:${sessionId}`
        });
        if (!jobRateLimit.success) {
          return new Response(
            JSON.stringify({ ok: false, error: "Too many job requests. Please wait a minute before trying again." }),
            { status: 429, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "60", ...corsHeaders } }
          );
        }

        if (!env.JOBS_KV) {
          return new Response(
            JSON.stringify({ ok: false, error: "Job storage is not configured." }),
            { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        const jobId = crypto.randomUUID();
        const createdAt = new Date().toISOString();
        // Store operational metadata only. Never persist the user's prompt.
        const job = {
          version: 1,
          id: jobId,
          status: "queued",
          simulated: true,
          exists: true,
          generation: false,
          persistent: true,
          createdAt,
          expiresInSeconds: 86400,
          message: "Simulated job metadata was saved. No video was generated and no credits were used."
        };

        await env.JOBS_KV.put(
          `job:${jobId}`,
          JSON.stringify(job),
          { expirationTtl: 86400 }
        );

        return new Response(
          JSON.stringify({ ok: true, job }),
          { status: 202, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      } catch (error) {
        return new Response(
          JSON.stringify({ ok: false, error: error.status ? error.message : "Could not create the simulated job." }),
          { status: error.status || 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      }
    }

    // =========================================================
    // SIMULATED JOB STATUS — READS PERSISTED METADATA ONLY
    // =========================================================

    if (
      url.pathname === "/job-status" &&
      request.method === "GET"
    ) {
      const jobId = String(url.searchParams.get("id") || "").trim();
      const uuidV4Pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

      if (!uuidV4Pattern.test(jobId)) {
        return new Response(
          JSON.stringify({ ok: false, error: "A valid job ID is required." }),
          { status: 400, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      }
      if (!env.JOBS_KV) {
        return new Response(
          JSON.stringify({ ok: false, error: "Job storage is not configured." }),
          { status: 503, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      }

      try {
        const job = await env.JOBS_KV.get(`job:${jobId}`, "json");
        if (job === null) {
          return new Response(
            JSON.stringify({ ok: false, error: "Job not found or expired." }),
            { status: 404, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        const validRecord =
          job && typeof job === "object" &&
          job.version === 1 &&
          job.id === jobId &&
          job.status === "queued" &&
          job.simulated === true &&
          job.exists === true &&
          job.generation === false &&
          job.persistent === true &&
          typeof job.createdAt === "string" &&
          Number.isFinite(Date.parse(job.createdAt)) &&
          job.expiresInSeconds === 86400 &&
          typeof job.message === "string";

        if (!validRecord) {
          return new Response(
            JSON.stringify({ ok: false, error: "Stored job data is invalid." }),
            { status: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
          );
        }

        // Return an explicit allowlist rather than echoing the KV object.
        // This prevents unexpected fields (including legacy prompt data) from
        // being exposed if a stored record is modified or malformed.
        const publicJob = {
          version: job.version,
          id: job.id,
          status: job.status,
          simulated: job.simulated,
          exists: job.exists,
          generation: job.generation,
          persistent: job.persistent,
          createdAt: job.createdAt,
          expiresInSeconds: job.expiresInSeconds,
          message: job.message
        };

        return new Response(
          JSON.stringify({ ok: true, job: publicJob }),
          { headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      } catch {
        return new Response(
          JSON.stringify({ ok: false, error: "Could not retrieve job status." }),
          { status: 500, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...corsHeaders } }
        );
      }
    }

    // =========================================================
    // DEFAULT RESPONSE
    // =========================================================

    return new Response(
      "AI Video Platform backend is online.",
      {
        headers: corsHeaders
      }
    );
  }
};
