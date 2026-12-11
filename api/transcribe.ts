import { jsonResponse, verifyPin } from "./_auth.js";

export type VoiceMode = "ru-en" | "en" | "auto";

const MAX_AUDIO_BYTES = 4_200_000;
const TRANSCRIBE_TIMEOUT_MS = 52_000;
const GROQ_TRANSCRIBE_URL = "https://api.groq.com/openai/v1/audio/transcriptions";

const ALLOWED_MIME_TYPES = new Set([
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/webm",
  "audio/ogg",
  "audio/oga",
  "application/ogg",
  "audio/flac",
  "audio/x-flac",
  "video/mp4",
  "video/webm",
]);

const ALLOWED_EXT_REGEX = /\.(m4a|mp3|wav|webm|ogg|oga|mp4|mpeg|mpga|flac)$/i;

function normalizeMime(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? "";
}

function isSupportedAudio(file: Blob, filename: string): boolean {
  const mime = normalizeMime(file.type || "");
  if (mime && ALLOWED_MIME_TYPES.has(mime)) {
    return true;
  }
  if ((!mime || mime === "application/octet-stream") && ALLOWED_EXT_REGEX.test(filename)) {
    return true;
  }
  return false;
}

function ensureFilenameWithExtension(file: Blob, rawName: string): string {
  const cleanName = rawName.trim().replace(/[^a-zA-Z0-9._-]+/g, "_");
  if (cleanName && ALLOWED_EXT_REGEX.test(cleanName)) {
    // Groq Whisper accepts .ogg but rejects .oga (Telegram voice messages)
    if (/\.oga$/i.test(cleanName)) {
      return cleanName.replace(/\.oga$/i, ".ogg");
    }
    return cleanName;
  }
  const mime = normalizeMime(file.type || "");
  if (mime === "audio/mp4" || mime === "audio/m4a" || mime === "audio/x-m4a") {
    return "recording.m4a";
  }
  if (mime === "video/mp4") return "recording.mp4";
  if (mime === "audio/mpeg" || mime === "audio/mp3") return "recording.mp3";
  if (mime === "audio/wav" || mime === "audio/x-wav" || mime === "audio/wave") {
    return "recording.wav";
  }
  if (mime === "audio/ogg" || mime === "audio/oga" || mime === "application/ogg") {
    return "recording.ogg";
  }
  if (mime === "audio/flac" || mime === "audio/x-flac") return "recording.flac";
  return "recording.webm";
}

function parseMode(raw: FormDataEntryValue | null): VoiceMode {
  if (raw === "en" || raw === "auto" || raw === "ru-en") {
    return raw;
  }
  return "ru-en";
}

function sanitizeCustomTerms(raw: FormDataEntryValue | null): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const trimmed = part.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(trimmed.slice(0, 48));
    if (terms.length >= 25) break;
  }
  return terms;
}

function buildWhisperPrompt(mode: VoiceMode, customTerms: string[]): string | null {
  const MAX_PROMPT_CHARS = 520; // Safely well under Whisper's 224-token limit even for Cyrillic
  const termsText = customTerms.join(", ");

  if (mode === "ru-en") {
    const base =
      "Привет! Сегодня обсудим deploy, roadmap, MVP, API, GitHub, Vercel, workflow, prompt, frontend, backend и следующие шаги.";
    const combined = termsText ? `${base} Термины: ${termsText}.` : base;
    return combined.slice(0, MAX_PROMPT_CHARS);
  }

  if (termsText) {
    return `Vocabulary and names: ${termsText}.`.slice(0, MAX_PROMPT_CHARS);
  }

  return null;
}

export async function POST(request: Request): Promise<Response> {
  const authError = verifyPin(request);
  if (authError) return authError;

  const groqApiKey = process.env.GROQ_API_KEY?.trim();
  if (!groqApiKey) {
    return jsonResponse(
      {
        error: "Transcription service is not configured",
        code: "SERVICE_NOT_CONFIGURED",
      },
      500
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonResponse(
      {
        error: "Expected multipart/form-data payload",
        code: "INVALID_BODY",
      },
      400
    );
  }

  const fileEntry = formData.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    return jsonResponse(
      {
        error: "Audio file is required",
        code: "MISSING_FILE",
      },
      400
    );
  }

  const audioBlob = fileEntry as File;
  if (audioBlob.size <= 0) {
    return jsonResponse(
      {
        error: "Audio file is empty",
        code: "EMPTY_FILE",
      },
      400
    );
  }

  if (audioBlob.size > MAX_AUDIO_BYTES) {
    return jsonResponse(
      {
        error: "Audio file exceeds the 4.2 MB upload limit",
        code: "FILE_TOO_LARGE",
      },
      413
    );
  }

  const rawFilename = typeof audioBlob.name === "string" ? audioBlob.name : "";
  if (!isSupportedAudio(audioBlob, rawFilename)) {
    return jsonResponse(
      {
        error:
          "Unsupported audio format. Use .m4a, .mp3, .wav, .webm, .ogg, .oga, .mp4, or .flac.",
        code: "UNSUPPORTED_MEDIA_TYPE",
      },
      415
    );
  }

  const mode = parseMode(formData.get("mode"));
  const customTerms = sanitizeCustomTerms(formData.get("customTerms"));
  const whisperModel =
    process.env.GROQ_WHISPER_MODEL?.trim() || "whisper-large-v3-turbo";

  const upstreamForm = new FormData();
  const safeFilename = ensureFilenameWithExtension(audioBlob, rawFilename);
  const isOgaInput =
    /\.oga$/i.test(rawFilename) ||
    normalizeMime(audioBlob.type || "") === "audio/oga" ||
    normalizeMime(audioBlob.type || "") === "application/ogg";

  const uploadBlob = isOgaInput
    ? new Blob([await audioBlob.arrayBuffer()], { type: "audio/ogg" })
    : audioBlob;

  upstreamForm.append("file", uploadBlob, safeFilename);
  upstreamForm.append("model", whisperModel);
  upstreamForm.append("response_format", "json");
  upstreamForm.append("temperature", "0");

  if (mode === "ru-en") {
    upstreamForm.append("language", "ru");
  } else if (mode === "en") {
    upstreamForm.append("language", "en");
  }

  const promptHint = buildWhisperPrompt(mode, customTerms);
  if (promptHint) {
    upstreamForm.append("prompt", promptHint);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TRANSCRIBE_TIMEOUT_MS);

  try {
    const upstreamResponse = await fetch(GROQ_TRANSCRIBE_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${groqApiKey}`,
      },
      body: upstreamForm,
      signal: controller.signal,
    });

    if (upstreamResponse.status === 429) {
      return jsonResponse(
        {
          error: "Transcription rate limit reached. Please wait a moment and try again.",
          code: "RATE_LIMITED",
        },
        429
      );
    }

    if (!upstreamResponse.ok) {
      return jsonResponse(
        {
          error: "Transcription provider returned an error. Please try again.",
          code: "UPSTREAM_ERROR",
        },
        upstreamResponse.status >= 400 && upstreamResponse.status < 500 ? 400 : 502
      );
    }

    const payload = (await upstreamResponse.json()) as { text?: unknown };
    const text = typeof payload.text === "string" ? payload.text.trim() : "";
    return jsonResponse({ text }, 200);
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      return jsonResponse(
        {
          error: "Transcription timed out. Try a shorter audio clip.",
          code: "TIMEOUT",
        },
        504
      );
    }

    return jsonResponse(
      {
        error: "Failed to reach transcription service.",
        code: "NETWORK_ERROR",
      },
      502
    );
  } finally {
    clearTimeout(timer);
  }
}
