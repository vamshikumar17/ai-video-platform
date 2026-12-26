export default {
  async fetch(request, env) {
    const allowedOrigins = new Set([
      "https://vamshikumar17.github.io"
    ]);
    const requestOrigin = request.headers.get("Origin");
    const originAllowed = !requestOrigin || allowedOrigins.has(requestOrigin);
    const corsHeaders = {
      ...(requestOrigin && originAllowed
        ? { "Access-Control-Allow-Origin": requestOrigin }
        : {}),
      "Vary": "Origin",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers":
        "Content-Type, X-Video-Test-Secret"
    };

    // Reject browser requests from unapproved origins.
    if (!originAllowed) {
      return new Response(
        JSON.stringify({ ok: false, error: "Origin not allowed." }),
        {
          status: 403,
          headers: { "Content-Type": "application/json", "Vary": "Origin" }
        }
      );
    }

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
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
          jobStorageConfigured: Boolean(env.JOBS_KV)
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

        let rawBody;
        try {
          const declaredLength = Number(request.headers.get("Content-Length") || 0);
          if (declaredLength > 16384) {
            return new Response(
              JSON.stringify({ ok: false, error: "Request body is too large." }),
              { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
            );
          }
          rawBody = await request.text();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body could not be read." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (rawBody.length > 16384) {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body is too large." }),
            { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
// SAFETY LOCK: Cloudflare video generation is disabled by default.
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

        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request body is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const prompt =
          String(body.prompt || "").trim();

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
    // AI PRODUCTION PLAN
    // This uses Workers AI and does NOT call Magic Hour.
    // =========================================================

    if (
  url.pathname === "/generate" &&
  request.method === "POST"
) {
      try {
        let rawBody;
        try {
          rawBody = await request.text();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body could not be read." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        // 16 KiB character cap bounds JSON parsing and protects this AI route.
        if (rawBody.length > 16384) {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body is too large." }),
            { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        // Reject invalid inputs before contacting Turnstile or Workers AI.
        const earlyPrompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
        if (!earlyPrompt || earlyPrompt.length > 1500) {
          return new Response(
            JSON.stringify({ ok: false, error: "Prompt must contain 1–1500 characters." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const earlySettings = {
          style: String(body.style || "default"),
          voice: String(body.voice || "default"),
          music: String(body.music || "default"),
          sound: String(body.sound || "default"),
          duration: String(body.duration || "default")
        };
        const earlyAllowed = {
          style: ["default", "cinematic", "cartoon", "anime", "realistic", "3d"],
          voice: ["default", "male", "female", "child"],
          music: ["default", "cinematic", "happy", "emotional", "adventure", "calm"],
          sound: ["default", "none", "nature", "city", "action", "magic", "funny"],
          duration: ["default", "5", "10", "15", "30"]
        };
        if (Object.keys(earlySettings).some(key => !earlyAllowed[key].includes(earlySettings[key]))) {
          return new Response(
            JSON.stringify({ ok: false, error: "One or more video settings are invalid." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const turnstileToken =
          String(body.turnstileToken || "").trim();

        if (!env.TURNSTILE_SECRET_KEY) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification is not configured."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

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

        const turnstileResponse = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            headers: {
              "Content-Type":
                "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
              secret: env.TURNSTILE_SECRET_KEY,
              response: turnstileToken
            })
          }
        );

        if (!turnstileResponse.ok) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification service is unavailable."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const turnstileResult =
          await turnstileResponse.json();

        if (
          !turnstileResult.success ||
          turnstileResult.hostname !== "vamshikumar17.github.io"
        ) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification failed."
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
          String(body.prompt || "").trim();

        const style =
          String(body.style || "default");

        const voice =
          String(body.voice || "default");

        const music =
          String(body.music || "default");

        const sound =
          String(body.sound || "default");

        const duration =
          String(body.duration || "default");

        const hasImage =
          Boolean(body.hasImage);

        const allowedStyles = ["default", "cinematic", "cartoon", "anime", "realistic", "3d"];
        const allowedVoices = ["default", "male", "female", "child"];
        const allowedMusic = ["default", "cinematic", "happy", "emotional", "adventure", "calm"];
        const allowedSounds = ["default", "none", "nature", "city", "action", "magic", "funny"];
        const allowedDurations = ["default", "5", "10", "15", "30"];
        if (
          !allowedStyles.includes(style) ||
          !allowedVoices.includes(voice) ||
          !allowedMusic.includes(music) ||
          !allowedSounds.includes(sound) ||
          !allowedDurations.includes(duration)
        ) {
          return new Response(
            JSON.stringify({ ok: false, error: "One or more video settings are invalid." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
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

Image provided:
${hasImage ? "Yes" : "No"}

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

        if (!env.AI || typeof env.AI.run !== "function") {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "AI service is not configured."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const aiResponse = await env.AI.run(
          "@cf/google/gemma-4-26b-a4b-it",
          {
            messages: [
              {
                role: "system",
                content:
                  "You are a professional AI video director. Produce a useful, specific production plan, not a confirmation sentence or placeholder. Return all eight sections with these exact headings: 1. Video concept; 2. Scene description; 3. Camera movement; 4. Visual style; 5. Voice direction; 6. Music direction; 7. Sound effects; 8. Final generation prompt. Tailor every section to the user's prompt and selected settings. If a detail is unspecified, make a reasonable creative choice and label it. Do not claim that a video, image, voice, or audio has been generated."
              },
              {
                role: "user",
                content: aiPrompt
              }
            ],
            // Bound generated output to limit inference usage and response size.
            max_completion_tokens: 512
          }
        );

        const planText = typeof aiResponse?.response === "string"
          ? aiResponse.response.trim()
          : "";

        if (planText.length > 12000) {
          return new Response(
            JSON.stringify({ ok: false, error: "AI response exceeded the allowed size." }),
            {
              status: 502,
              headers: { "Content-Type": "application/json", ...corsHeaders }
            }
          );
        }

        if (!planText || planText.length < 200 || /^AI generated the video plan\\.?$/i.test(planText)) {
          return new Response(
            JSON.stringify({ ok: false, error: "AI returned an incomplete production plan. Please try again." }),
            {
              status: 502,
              headers: { "Content-Type": "application/json", ...corsHeaders }
            }
          );
        }

        return new Response(
          JSON.stringify({
            ok: true,
            status: "ai-generated",
            message: planText,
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

        let rawBody;
        try {
          rawBody = await request.text();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body could not be read." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (rawBody.length > 16384) {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body is too large." }),
            { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        const prompt = String(body.prompt || "").trim();
        const token = String(body.turnstileToken || "").trim();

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

        const verifyResponse = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
              secret: env.TURNSTILE_SECRET_KEY,
              response: token
            })
          }
        );

        if (!verifyResponse.ok) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification service is unavailable."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const verification = await verifyResponse.json();

        if (!verification.success) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification failed."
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

        if (verification.hostname !== "vamshikumar17.github.io") {
  console.error("Unexpected Turnstile hostname:", verification.hostname);

  return new Response(
    JSON.stringify({
      ok: false,
      error: "Security hostname did not match."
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
        
        let rawBody;
        try {
          const declaredLength = Number(request.headers.get("Content-Length") || 0);
          if (declaredLength > 16384) {
            return new Response(
              JSON.stringify({ ok: false, error: "Request body is too large." }),
              { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
            );
          }
          rawBody = await request.text();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body could not be read." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (rawBody.length > 16384) {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body is too large." }),
            { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }

        const prompt =
          String(body.prompt || "").trim();

        if (!prompt) {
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
              error:
                "Magic Hour video request failed.",
              magicHour: result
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
            error:
              "Magic Hour request failed."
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

        if (!projectId) {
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

        const statusResponse = await fetch(
          `https://api.magichour.ai/v1/video-projects/${encodeURIComponent(projectId)}`,
          {
            method: "GET",
            headers: {
              "Authorization":
                `Bearer ${env.MAGIC_HOUR_API_KEY}`,
              "Accept": "application/json"
            }
          }
        );

        const result =
          await statusResponse.json();

        return new Response(
          JSON.stringify({
            ok: statusResponse.ok,
            project: result
          }),
          {
            status: statusResponse.status,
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
            error:
              "Magic Hour status request failed."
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

    if (
      url.pathname === "/create-job" &&
      request.method === "POST"
    ) {
      try {
        let rawBody;
        try {
          rawBody = await request.text();
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body could not be read." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (rawBody.length > 16384) {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body is too large." }),
            { status: 413, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        let body;
        try {
          body = JSON.parse(rawBody);
        } catch {
          return new Response(
            JSON.stringify({ ok: false, error: "Request body must be valid JSON." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          return new Response(
            JSON.stringify({ ok: false, error: "A valid JSON request object is required." }),
            { status: 400, headers: { "Content-Type": "application/json", ...corsHeaders } }
          );
        }
        const prompt = String(body.prompt || "").trim();
        const turnstileToken = String(body.turnstileToken || "").trim();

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

        if (!env.TURNSTILE_SECRET_KEY || !turnstileToken) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "A fresh security verification is required."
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

        const verifyResponse = await fetch(
          "https://challenges.cloudflare.com/turnstile/v0/siteverify",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({
              secret: env.TURNSTILE_SECRET_KEY,
              response: turnstileToken
            })
          }
        );

        if (!verifyResponse.ok) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification service is unavailable."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const verification = await verifyResponse.json();

        if (!verification.success ||
            verification.hostname !== "vamshikumar17.github.io") {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Security verification failed."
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

        if (!env.JOBS_KV) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Job storage is not configured."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const jobId = crypto.randomUUID();
        // Store only operational metadata; do not retain the user's prompt in KV.
        const job = {
          id: jobId,
          status: "queued",
          generation: false,
          createdAt: new Date().toISOString(),
          message: "Simulated job created. No video was generated and no credits were used."
        };

        await env.JOBS_KV.put(
          `job:${jobId}`,
          JSON.stringify(job),
          { expirationTtl: 86400 }
        );

        return new Response(
          JSON.stringify({
            ok: true,
            job
          }),
          {
            status: 202,
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      } catch (error) {
        console.error("Simulated job creation failed:", error);
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Could not create the simulated job."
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
    // SIMULATED JOB STATUS — READS KV ONLY; NO VIDEO GENERATION
    // =========================================================

    if (
      url.pathname === "/job-status" &&
      request.method === "GET"
    ) {
      try {
        if (!env.JOBS_KV) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Job storage is not configured."
            }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                ...corsHeaders
              }
            }
          );
        }

        const jobId = String(url.searchParams.get("id") || "").trim();

        if (!jobId || jobId.length > 64 || !/^[0-9a-f-]{36}$/i.test(jobId)) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "A valid job ID is required."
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

        const job = await env.JOBS_KV.get(`job:${jobId}`, "json");

        if (!job) {
          return new Response(
            JSON.stringify({
              ok: false,
              error: "Job not found or expired."
            }),
            {
              status: 404,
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
            job
          }),
          {
            headers: {
              "Content-Type": "application/json",
              ...corsHeaders
            }
          }
        );
      } catch (error) {
        console.error("Job status lookup failed:", error);
        return new Response(
          JSON.stringify({
            ok: false,
            error: "Could not retrieve job status."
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
