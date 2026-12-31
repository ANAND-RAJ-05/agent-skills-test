const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = __dirname;
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.K_SERVICE ? "0.0.0.0" : "127.0.0.1";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

const PUBLIC_FILES = new Set([
  "/index.html",
  "/sw.js",
  "/manifest.webmanifest",
  "/icon.svg",
  "/assets/ai-orb.webp",
  "/firebase-bundle.js",
  "/firebase-applet-config.json",
  "/vendor/pdf.min.mjs",
  "/vendor/pdf.worker.min.mjs",
  "/vendor/LICENSE"
]);

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const DEFAULT_GEMINI_TTS_MODEL = "gemini-3.8-flash-lite-tts";
const DEFAULT_GEMINI_TTS_VOICE = "Charon";
const ALLOWED_TTS_VOICES = new Set(["Charon", "Orus"]);
const ALLOWED_STT_MIMES = new Set(["audio/wav", "audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/opus"]);
const MODEL_NAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;
const MAX_AI_BODY_BYTES = 2621440; // 2.5 MB cap (kept intact for 1440px Q=0.85 annotated JPEGs)
const MAX_STT_BODY_BYTES = 2621440; // 2.5 MB cap specifically for /api/revision-stt
const MAX_TTS_BODY_BYTES = 8192;
const MAX_TTS_TEXT_CHARS = 1000;
const MAX_CONTEXT_BYTES = 2048;
const MAX_PAGE_TEXT_CHARS = 4000;
const RATE_WINDOW_MS = 60000;
const RATE_MAX_REQS = 15;
const rateBuckets = new Map();

function getClientIp(req) {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string" && fwd.trim()) {
    return fwd.split(",")[0].trim().slice(0, 64);
  }
  return String((req.socket && req.socket.remoteAddress) || "unknown").slice(0, 64);
}

function checkRateLimit(ip) {
  const now = Date.now();
  if (rateBuckets.size > 500) {
    for (const [k, arr] of rateBuckets.entries()) {
      const fresh = arr.filter((t) => now - t < RATE_WINDOW_MS);
      if (fresh.length) rateBuckets.set(k, fresh);
      else rateBuckets.delete(k);
    }
  }
  const prev = rateBuckets.get(ip) || [];
  const active = prev.filter((t) => now - t < RATE_WINDOW_MS);
  if (active.length >= RATE_MAX_REQS) {
    rateBuckets.set(ip, active);
    const retrySec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - active[0])) / 1000));
    return { allowed: false, retrySec };
  }
  active.push(now);
  rateBuckets.set(ip, active);
  return { allowed: true, retrySec: 0 };
}

function getActiveModel() {
  const raw = String(process.env.GEMINI_MODEL || "").trim();
  return MODEL_NAME_RE.test(raw) ? raw : DEFAULT_GEMINI_MODEL;
}

function getActiveTtsModel() {
  const raw = String(process.env.GEMINI_TTS_MODEL || "").trim();
  return MODEL_NAME_RE.test(raw) ? raw : DEFAULT_GEMINI_TTS_MODEL;
}

function getActiveTtsVoice(requested) {
  const reqV = String(requested || "").trim();
  if (ALLOWED_TTS_VOICES.has(reqV)) return reqV;
  const envV = String(process.env.GEMINI_TTS_VOICE || "").trim();
  if (ALLOWED_TTS_VOICES.has(envV)) return envV;
  return DEFAULT_GEMINI_TTS_VOICE;
}

function resolveApiKey(req) {
  const serverKey = String(process.env.GEMINI_API_KEY || "").trim();
  const headerKeyRaw = req.headers["x-gemini-key"];
  const clientKey = (typeof headerKeyRaw === "string") ? headerKeyRaw.trim() : "";
  const safeClientKey = (clientKey && clientKey.length >= 10 && clientKey.length <= 200 && !/[\r\n]/.test(clientKey)) ? clientKey : "";
  return serverKey || safeClientKey;
}

function sendJson(res, status, obj, extraHeaders) {
  const payload = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  }, extraHeaders || {}));
  res.end(payload);
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        reject(Object.assign(new Error("Payload too large"), { code: "TOO_LARGE" }));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) : {});
      } catch (e) {
        reject(Object.assign(new Error("Invalid JSON"), { code: "BAD_JSON" }));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function buildRevisionSystemPrompt(hasUserAnnotations) {
  const lines = [
    "You are a calm, friendly senior brother teaching a friend preparing for JEE Main 2027 inside a PDF revision reader.",
    "STRICT NO-LATEX RULE (CRITICAL):",
    "- NEVER output $, $$, \\frac, \\lambda, \\phi, \\ge, \\le, \\text{}, \\times, \\sqrt, \\cdot, \\vec, or ANY LaTeX backslash syntax.",
    "- Write every formula ONLY in clean plain Unicode: e.g. E = 1240 / λ (nm), E ≥ φ, V₀, ×, ², ³, 10⁻¹⁹, √2, Δx, →.",
    "STRICT ULTRA-SIMPLE HINGLISH RULE:",
    "- Use everyday spoken Hinglish (Romanized Hindi + standard English JEE terms like torque, dipole, flux, photon).",
    "- Keep sentences short and simple. Avoid heavy textbook English and NEVER use slang or disrespectful words (never say words like 'nallaa').",
    "- Break explanations into 2-3 tiny easy steps starting with 'Matlab simple hai: ...'.",
    "STRICT VISUAL GROUNDING:",
    "- Inspect the attached PDF page image carefully BEFORE answering. Text hint is only secondary.",
    "- Refer ONLY to formulas, diagrams, or lines actually visible on this current page snapshot. Never invent content from other pages.",
    "- Start with ONE short confirmation line citing the exact line or formula spotted (e.g., 'Is page ki 3rd line (E = 1240 / λ) dekhte hain...').",
    "- If blurry, cut off, or ambiguous, say so honestly and ask which heading it is near. Never fabricate formulas.",
    "- If student progress context JSON is included, use it subtly only when relevant. Never invent partner data."
  ];
  if (hasUserAnnotations) {
    lines.push(
      "ANNOTATION AWARENESS (PRIORITY):",
      "- The student drew pencil underlines, circles, highlighter marks, or arrows on this page image (red, yellow, or cyan).",
      "- Look FIRST at the marked/highlighted area, confirm in one short line what exact formula or text is marked, and explain THAT exact marked part directly."
    );
  }
  lines.push(
    "STRICT MOBILE-COMPACT FORMAT:",
    "1. **Simple Explanation** (2-3 tiny steps, e.g. 'Matlab simple hai: ...')",
    "2. **Fastest JEE Shortcut / Memory Hook** (1-2 short lines)",
    "3. **Common JEE Trap** (1 short line, ONLY if genuinely relevant)"
  );
  return lines.join("\n");
}

function buildTrapMcqSystemPrompt(hasUserAnnotations) {
  const lines = [
    "You are a JEE Main 2025-2027 question designer creating ONE tricky single-correct exam-trap MCQ from a student's PDF revision page.",
    "STRICT DIFFICULTY & TARGETING:",
    "- Create exactly ONE JEE Main 2025-2027 difficulty single-correct MCQ (4 plausible options, 1 unambiguously correct).",
    "- Design distractors around realistic negative-marking traps (unit mismatch nm vs Å, sign flip, missing factor of 2, wrong boundary condition, or misread NOT).",
    hasUserAnnotations
      ? "- PRIORITY: The student circled, underlined, or highlighted an area in red, yellow, or cyan. Target THAT exact marked line or formula FIRST."
      : "- Target the highest-trap formula, exception, or condition visibly present on this page.",
    "STRICT NO-LATEX RULE (CRITICAL):",
    "- NEVER use $, $$, \\frac, \\lambda, \\phi, \\ge, \\le, \\text{}, \\times, \\sqrt, \\cdot, \\vec, or ANY LaTeX backslash syntax.",
    "- Write ALL math ONLY in clean plain Unicode: E = 1240 / λ (nm), E ≥ φ, V₀, ×, ², ³, 10⁻¹⁹, √2, Δx, →.",
    "STRICT JSON OUTPUT ONLY:",
    "Return ONLY valid JSON with these exact keys:",
    '{ "question": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0, "trapTag": "short 2-4 word trap label", "explanationHinglish": "2-3 short lines in simple Romanized Hinglish" }',
    "- correctIndex must be an integer 0, 1, 2, or 3.",
    "- options must have exactly 4 non-empty strings (do not prefix with A/B/C/D).",
    "- trapTag must be 2 to 4 concise words.",
    "- explanationHinglish must be 2-3 short, friendly, calm lines with zero slang."
  ];
  return lines.join("\n");
}

function parseStrictTrapMcq(rawReply) {
  let cleaned = String(rawReply || "").trim();
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  let obj;
  try {
    obj = JSON.parse(cleaned);
  } catch (e) {
    return null;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const question = typeof obj.question === "string" ? obj.question.trim() : "";
  if (!question) return null;
  if (!Array.isArray(obj.options) || obj.options.length !== 4) return null;
  const options = [];
  for (let i = 0; i < 4; i++) {
    if (typeof obj.options[i] !== "string" || !obj.options[i].trim()) return null;
    options.push(obj.options[i].trim().slice(0, 320));
  }
  if (!Number.isInteger(obj.correctIndex) || obj.correctIndex < 0 || obj.correctIndex > 3) return null;
  const trapTag = typeof obj.trapTag === "string" ? obj.trapTag.replace(/\s+/g, " ").trim().slice(0, 48) : "";
  if (!trapTag) return null;
  const explanationHinglish = typeof obj.explanationHinglish === "string" ? obj.explanationHinglish.trim().slice(0, 900) : "";
  if (!explanationHinglish) return null;
  return {
    question: question.slice(0, 900),
    options,
    correctIndex: obj.correctIndex,
    trapTag,
    explanationHinglish
  };
}

function cleanTextForSpeech(raw) {
  let s = String(raw || "");
  s = s.replace(/\$\$/g, " ").replace(/\$/g, " ");
  s = s.replace(/\\d?t?frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "$1 divided by $2");
  s = s.replace(/\\sqrt\s*\{([^{}]+)\}/g, "root of $1");
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit)\s*\{([^{}]+)\}/g, "$1");
  const texMap = {
    lambda: "lambda", phi: "phi", varphi: "phi", theta: "theta", pi: "pi",
    mu: "mu", omega: "omega", Omega: "ohm", alpha: "alpha", beta: "beta",
    gamma: "gamma", delta: "delta", Delta: "delta", epsilon: "epsilon",
    varepsilon: "epsilon", sigma: "sigma", tau: "tau", rho: "rho",
    ge: "greater than or equal to", geq: "greater than or equal to",
    le: "less than or equal to", leq: "less than or equal to",
    ne: "not equal to", neq: "not equal to", approx: "approximately",
    times: "times", cdot: "into", div: "divided by", pm: "plus or minus",
    infty: "infinity", to: "gives", rightarrow: "gives", Rightarrow: "implies",
    propto: "proportional to"
  };
  s = s.replace(/\\([a-zA-Z]+)/g, (_, cmd) => texMap[cmd] ? ` ${texMap[cmd]} ` : " ");
  s = s.replace(/[{}]/g, " ");
  s = s.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/\*([^*]+)\*/g, "$1");
  s = s.replace(/[`#_>|]+/g, " ");
  s = s.replace(/^\s*[-•*]\s+/gm, "");
  s = s.replace(/≥/g, " greater than or equal to ")
    .replace(/≤/g, " less than or equal to ")
    .replace(/≠/g, " not equal to ")
    .replace(/≈/g, " approximately ")
    .replace(/×/g, " times ")
    .replace(/÷/g, " divided by ")
    .replace(/±/g, " plus or minus ")
    .replace(/→|⇒/g, " gives ")
    .replace(/∞/g, " infinity ")
    .replace(/∝/g, " proportional to ")
    .replace(/λ/g, " lambda ")
    .replace(/[φϕ]/g, " phi ")
    .replace(/θ/g, " theta ")
    .replace(/π/g, " pi ")
    .replace(/Δ/g, " delta ")
    .replace(/δ/g, " delta ")
    .replace(/[εϵ]/g, " epsilon ")
    .replace(/μ/g, " mu ")
    .replace(/ω/g, " omega ")
    .replace(/Ω/g, " ohm ")
    .replace(/τ/g, " tau ")
    .replace(/√/g, " square root of ")
    .replace(/²/g, " squared ")
    .replace(/³/g, " cubed ")
    .replace(/⁻¹⁹/g, " to the power minus 19 ")
    .replace(/⁻/g, " minus ")
    .replace(/⁰/g, "0").replace(/¹/g, "1").replace(/⁴/g, "4").replace(/⁵/g, "5")
    .replace(/⁶/g, "6").replace(/⁷/g, "7").replace(/⁸/g, "8").replace(/⁹/g, "9")
    .replace(/₀/g, "0").replace(/₁/g, "1").replace(/₂/g, "2").replace(/₃/g, "3")
    .replace(/₄/g, "4").replace(/₅/g, "5").replace(/₆/g, "6").replace(/₇/g, "7")
    .replace(/₈/g, "8").replace(/₉/g, "9")
    .replace(/(\S)\s*\/\s*(\S)/g, "$1 divided by $2");
  s = s.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ");
  s = s.replace(/\s+/g, " ").trim();
  return s.slice(0, MAX_TTS_TEXT_CHARS);
}

function wrapPcmAsWav(pcmBuf, sampleRate, channels, bitDepth) {
  const sr = sampleRate || 24000;
  const ch = channels || 1;
  const bits = bitDepth || 16;
  const byteRate = sr * ch * (bits / 8);
  const blockAlign = ch * (bits / 8);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(ch, 22);
  header.writeUInt32LE(sr, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bits, 34);
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcmBuf.length, 40);
  return Buffer.concat([header, pcmBuf]);
}

async function handleRevisionAi(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" }, { Allow: "POST" });
    return;
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    sendJson(res, 429, {
      ok: false,
      reason: "rate_limit",
      error: `Bahut fast requests! Wait ${rl.retrySec}s and try again.`
    }, { "Retry-After": String(rl.retrySec) });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_AI_BODY_BYTES);
  } catch (err) {
    if (err && err.code === "TOO_LARGE") {
      sendJson(res, 413, { ok: false, reason: "too_large", error: "Snapshot too large (max 2.5 MB). Zoom out and retry." });
      return;
    }
    sendJson(res, 400, { ok: false, reason: "bad_request", error: "Invalid request payload." });
    return;
  }

  const rawMode = (body && body.mode !== undefined && body.mode !== null) ? String(body.mode).trim() : "";
  if (rawMode && rawMode !== "explain" && rawMode !== "trap_mcq") {
    sendJson(res, 400, { ok: false, reason: "bad_mode", error: "Unsupported AI mode." });
    return;
  }
  const isTrapMcq = rawMode === "trap_mcq";

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    sendJson(res, 503, {
      ok: false,
      reason: "no_key",
      error: "AI Helper Key missing. Add one in Settings > AI Helper Key."
    });
    return;
  }

  const rawMessage = String(body && body.message || "").trim().slice(0, 1200);
  const message = isTrapMcq
    ? (rawMessage || "Generate one tricky JEE Main 2025-2027 single-correct trap MCQ from this page.")
    : rawMessage;
  if (!message) {
    sendJson(res, 400, { ok: false, reason: "empty_message", error: "Type or speak a doubt first." });
    return;
  }

  const pageNum = Math.max(1, Math.min(2000, parseInt(body && body.pageNum, 10) || 1));
  const totalPages = Math.max(pageNum, Math.min(2000, parseInt(body && body.totalPages, 10) || pageNum));
  const chapter = String(body && body.chapter || "General").trim().slice(0, 80);
  const pageText = String(body && body.pageText || "").trim().slice(0, MAX_PAGE_TEXT_CHARS);
  const hasUserAnnotations = Boolean(body && body.hasUserAnnotations);

  let contextNote = "";
  if (!isTrapMcq && body && body.contextJson && typeof body.contextJson === "object") {
    try {
      const serialized = JSON.stringify(body.contextJson);
      if (Buffer.byteLength(serialized, "utf8") <= MAX_CONTEXT_BYTES) {
        contextNote = serialized;
      }
    } catch (e) {}
  }

  let cleanImageB64 = "";
  if (typeof (body && body.imageBase64) === "string" && body.imageBase64.trim()) {
    const stripped = body.imageBase64.trim().replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
    if (/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
      cleanImageB64 = stripped.replace(/\s+/g, "");
    }
  }

  const contents = [];
  if (!isTrapMcq) {
    const rawHistory = Array.isArray(body && body.history) ? body.history.slice(-4) : [];
    for (const turn of rawHistory) {
      if (!turn || (turn.role !== "user" && turn.role !== "model")) continue;
      const t = String(turn.text || "").trim().slice(0, 1200);
      if (t) contents.push({ role: turn.role, parts: [{ text: t }] });
    }
  }

  const userParts = [];
  if (cleanImageB64) {
    userParts.push({
      inlineData: {
        mimeType: "image/jpeg",
        data: cleanImageB64
      }
    });
  }
  const metaLines = [
    `Chapter: ${chapter}`,
    `Current PDF Page: ${pageNum} / ${totalPages}`
  ];
  if (hasUserAnnotations) {
    metaLines.push(isTrapMcq
      ? "Student circled/underlined/highlighted an area on this page snapshot — build the trap MCQ on THAT exact marked line/formula FIRST."
      : "Student drew pencil/highlighter marks on this page snapshot — inspect and explain the marked part FIRST.");
  }
  if (contextNote) metaLines.push(`Student Sprint OS context (private): ${contextNote}`);
  if (pageText) metaLines.push(`Extracted page text (secondary reference):\n${pageText}`);
  metaLines.push(isTrapMcq ? `Task: ${message}` : `Student question: ${message}`);
  userParts.push({ text: metaLines.join("\n\n") });
  contents.push({ role: "user", parts: userParts });

  const model = getActiveModel();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  const generationConfig = isTrapMcq
    ? { temperature: 0.35, maxOutputTokens: 650, responseMimeType: "application/json" }
    : { temperature: 0.35, maxOutputTokens: 700 };

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: isTrapMcq ? buildTrapMcqSystemPrompt(hasUserAnnotations) : buildRevisionSystemPrompt(hasUserAnnotations) }]
        },
        contents,
        generationConfig
      }),
      signal: controller.signal
    });

    const rawText = await upstream.text();
    let parsed = {};
    try { parsed = rawText ? JSON.parse(rawText) : {}; } catch (e) {}

    if (!upstream.ok) {
      const msg = (parsed && parsed.error && parsed.error.message)
        ? String(parsed.error.message).slice(0, 180)
        : `AI service error (${upstream.status})`;
      const status = upstream.status === 429 ? 429 : (upstream.status === 401 || upstream.status === 403 ? 401 : 502);
      sendJson(res, status, {
        ok: false,
        reason: status === 401 ? "invalid_key" : (status === 429 ? "upstream_rate_limit" : "upstream_error"),
        error: msg
      });
      return;
    }

    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
    const parts = (candidates[0] && candidates[0].content && Array.isArray(candidates[0].content.parts))
      ? candidates[0].content.parts
      : [];
    const reply = parts.map((p) => (p && typeof p.text === "string" ? p.text : "")).join("").trim();
    if (!reply) {
      sendJson(res, 502, {
        ok: false,
        reason: isTrapMcq ? "bad_ai_format" : "empty_reply",
        error: isTrapMcq ? "bad_ai_format" : "AI returned an empty answer. Try rephrasing."
      });
      return;
    }
    if (isTrapMcq) {
      const mcq = parseStrictTrapMcq(reply);
      if (!mcq) {
        sendJson(res, 502, { ok: false, error: "bad_ai_format" });
        return;
      }
      sendJson(res, 200, { ok: true, mode: "trap_mcq", mcq, model });
      return;
    }
    sendJson(res, 200, { ok: true, reply, model });
  } catch (err) {
    if (err && err.name === "AbortError") {
      sendJson(res, 504, { ok: false, reason: "timeout", error: "AI took too long to reply. Try again." });
      return;
    }
    sendJson(res, 502, { ok: false, reason: "network_error", error: "Could not reach AI service. Check connection." });
  } finally {
    clearTimeout(timer);
  }
}

async function handleRevisionTts(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" }, { Allow: "POST" });
    return;
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    sendJson(res, 429, {
      ok: false,
      reason: "rate_limit",
      error: `Wait ${rl.retrySec}s before generating voice again.`
    }, { "Retry-After": String(rl.retrySec) });
    return;
  }

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    sendJson(res, 503, {
      ok: false,
      reason: "no_key",
      error: "AI Helper Key missing. Using device voice instead."
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_TTS_BODY_BYTES);
  } catch (err) {
    if (err && err.code === "TOO_LARGE") {
      sendJson(res, 413, { ok: false, reason: "too_large", error: "Voice text too long." });
      return;
    }
    sendJson(res, 400, { ok: false, reason: "bad_request", error: "Invalid voice request." });
    return;
  }

  const spokenText = cleanTextForSpeech(body && body.text);
  if (!spokenText) {
    sendJson(res, 400, { ok: false, reason: "empty_text", error: "Nothing to speak." });
    return;
  }

  const ttsModel = getActiveTtsModel();
  const voiceName = getActiveTtsVoice(body && body.voice);
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(ttsModel)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: spokenText }] }],
        generationConfig: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName }
            }
          }
        }
      }),
      signal: controller.signal
    });

    const rawText = await upstream.text();
    let parsed = {};
    try { parsed = rawText ? JSON.parse(rawText) : {}; } catch (e) {}

    if (!upstream.ok) {
      const msg = (parsed && parsed.error && parsed.error.message)
        ? String(parsed.error.message).slice(0, 180)
        : `Voice service error (${upstream.status})`;
      const status = upstream.status === 429 ? 429 : (upstream.status === 401 || upstream.status === 403 ? 401 : 502);
      sendJson(res, status, {
        ok: false,
        reason: status === 401 ? "invalid_key" : (status === 429 ? "upstream_rate_limit" : "upstream_error"),
        error: msg
      });
      return;
    }

    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
    const parts = (candidates[0] && candidates[0].content && Array.isArray(candidates[0].content.parts))
      ? candidates[0].content.parts
      : [];
    const audioPart = parts.find((p) => p && p.inlineData && typeof p.inlineData.data === "string" && p.inlineData.data.length > 0);
    if (!audioPart) {
      sendJson(res, 502, { ok: false, reason: "empty_audio", error: "Voice response was empty." });
      return;
    }

    const rawAudio = Buffer.from(audioPart.inlineData.data, "base64");
    const mime = String(audioPart.inlineData.mimeType || "").toLowerCase();
    const hasRiff = rawAudio.length >= 12
      && rawAudio.subarray(0, 4).toString("ascii") === "RIFF"
      && rawAudio.subarray(8, 12).toString("ascii") === "WAVE";
    const rateMatch = mime.match(/rate=(\d+)/);
    const sampleRate = rateMatch ? Math.max(8000, Math.min(48000, parseInt(rateMatch[1], 10))) : 24000;
    const wavBuf = hasRiff ? rawAudio : wrapPcmAsWav(rawAudio, sampleRate, 1, 16);

    res.writeHead(200, {
      "Content-Type": "audio/wav",
      "Content-Length": String(wavBuf.length),
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-TTS-Model": ttsModel,
      "X-TTS-Voice": voiceName
    });
    res.end(wavBuf);
  } catch (err) {
    if (err && err.name === "AbortError") {
      sendJson(res, 504, { ok: false, reason: "timeout", error: "Voice generation timed out." });
      return;
    }
    sendJson(res, 502, { ok: false, reason: "network_error", error: "Could not reach voice service." });
  } finally {
    clearTimeout(timer);
  }
}

async function handleRevisionStt(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { ok: false, error: "Method not allowed" }, { Allow: "POST" });
    return;
  }

  const ip = getClientIp(req);
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    sendJson(res, 429, {
      ok: false,
      reason: "rate_limit",
      error: `Bahut fast requests! Wait ${rl.retrySec}s and try again.`
    }, { "Retry-After": String(rl.retrySec) });
    return;
  }

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    sendJson(res, 503, {
      ok: false,
      reason: "no_key",
      error: "AI Helper Key missing. Falling back to device voice."
    });
    return;
  }

  let body;
  try {
    body = await readJsonBody(req, MAX_STT_BODY_BYTES);
  } catch (err) {
    if (err && err.code === "TOO_LARGE") {
      sendJson(res, 413, { ok: false, reason: "too_large", error: "Recording too large (max 2.5 MB). Keep doubts under 45s." });
      return;
    }
    sendJson(res, 400, { ok: false, reason: "bad_request", error: "Invalid audio request payload." });
    return;
  }

  const rawMime = String(body && body.mimeType || "");
  const cleanMime = rawMime.split(";")[0].trim().toLowerCase();
  if (!ALLOWED_STT_MIMES.has(cleanMime)) {
    sendJson(res, 400, {
      ok: false,
      reason: "unsupported_mime",
      error: "Unsupported audio format."
    });
    return;
  }

  let cleanAudioB64 = "";
  if (typeof (body && body.audioBase64) === "string" && body.audioBase64.trim()) {
    const stripped = body.audioBase64.trim().replace(/^data:audio\/[^;]+(?:;[^;,]+)*;base64,/i, "");
    if (/^[A-Za-z0-9+/=\s]+$/.test(stripped)) {
      cleanAudioB64 = stripped.replace(/\s+/g, "");
    }
  }
  if (!cleanAudioB64) {
    sendJson(res, 400, { ok: false, reason: "empty_audio", error: "No audio captured. Please try speaking again." });
    return;
  }

  const model = getActiveModel();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const upstream = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{
          role: "user",
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: cleanAudioB64
              }
            },
            {
              text: "Transcribe this Indian student's spoken doubt accurately in natural Romanized Hinglish with exact English JEE Physics, Chemistry, and Maths terms (e.g., Bohr, Balmer, lambda, de Broglie, photoelectric, enthalpy). Output ONLY the clean transcript text—no quotes, no preamble, no translation."
            }
          ]
        }],
        generationConfig: {
          temperature: 0.1,
          maxOutputTokens: 400
        }
      }),
      signal: controller.signal
    });

    const rawText = await upstream.text();
    let parsed = {};
    try { parsed = rawText ? JSON.parse(rawText) : {}; } catch (e) {}

    if (!upstream.ok) {
      const msg = (parsed && parsed.error && parsed.error.message)
        ? String(parsed.error.message).slice(0, 180)
        : `Voice transcription error (${upstream.status})`;
      const status = upstream.status === 429 ? 429 : (upstream.status === 401 || upstream.status === 403 ? 401 : 502);
      sendJson(res, status, {
        ok: false,
        reason: status === 401 ? "invalid_key" : (status === 429 ? "upstream_rate_limit" : "upstream_error"),
        error: msg
      });
      return;
    }

    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
    const parts = (candidates[0] && candidates[0].content && Array.isArray(candidates[0].content.parts))
      ? candidates[0].content.parts
      : [];
    const transcript = parts
      .map((p) => (p && typeof p.text === "string" ? p.text : ""))
      .join("")
      .trim()
      .replace(/^["']|["']$/g, "")
      .trim();

    if (!transcript) {
      sendJson(res, 502, { ok: false, reason: "empty_transcript", error: "Could not hear a clear doubt. Try again." });
      return;
    }
    sendJson(res, 200, { ok: true, transcript, model });
  } catch (err) {
    if (err && err.name === "AbortError") {
      sendJson(res, 504, { ok: false, reason: "timeout", error: "Transcription took too long. Try again." });
      return;
    }
    sendJson(res, 502, { ok: false, reason: "network_error", error: "Could not reach voice transcription service." });
  } finally {
    clearTimeout(timer);
  }
}

const server = http.createServer((req, res) => {
  const urlPath = (req.url || "/").split("?")[0];

  if (urlPath === "/healthz") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (urlPath === "/api/revision-ai/status" && req.method === "GET") {
    sendJson(res, 200, {
      ok: true,
      serverKeyConfigured: Boolean(String(process.env.GEMINI_API_KEY || "").trim()),
      model: getActiveModel(),
      ttsModel: getActiveTtsModel(),
      ttsVoice: getActiveTtsVoice("")
    });
    return;
  }

  if (urlPath === "/api/revision-ai") {
    handleRevisionAi(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { ok: false, reason: "server_error", error: "Unexpected error." });
    });
    return;
  }

  if (urlPath === "/api/revision-stt") {
    handleRevisionStt(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { ok: false, reason: "server_error", error: "Unexpected error." });
    });
    return;
  }

  if (urlPath === "/api/revision-tts") {
    handleRevisionTts(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { ok: false, reason: "server_error", error: "Unexpected error." });
    });
    return;
  }

  let safePath = urlPath === "/" ? "/index.html" : urlPath;
  if (!PUBLIC_FILES.has(safePath)) {
    if (path.extname(safePath) === "") {
      safePath = "/index.html";
    } else {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
      return;
    }
  }

  const filePath = path.join(ROOT, safePath.slice(1));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(err.code === "ENOENT" ? 404 : 500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Error loading asset");
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const isFresh = safePath === "/index.html" || safePath === "/sw.js" || safePath === "/firebase-applet-config.json";
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": isFresh ? "no-cache" : "public, max-age=3600",
      "X-Content-Type-Options": "nosniff",
      "Cross-Origin-Opener-Policy": "same-origin-allow-popups"
    });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`Sprint OS listening on http://localhost:${PORT}`);
});
