import { jsonResponse, verifyPin } from "./_auth.js";

type CleanProvider = "gemini" | "groq";
type VoiceMode = "ru-en" | "en" | "auto";

interface CleanRequestBody {
  text?: unknown;
  mode?: unknown;
  customTerms?: unknown;
}

class ProviderError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const MAX_TEXT_CHARS = 40_000;
const GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions";

const SYSTEM_PROMPT = `You clean raw spoken voice transcripts into a natural, camera-ready teleprompter script in the speaker's original language.

Rules:
1. REMOVE filler words ("эээ", "мээ", "ну", "как бы", "типа", "вот", "короче", "значит", "в общем", "um", "uh", "like", "you know", "I mean"), stutters, false starts, and immediate accidental repetitions.
2. PRESERVE the speaker's exact voice, vocabulary, opinions, personality, and casual/natural tone.
3. KEEP all English terms, product names, and acronyms in English Latin script (e.g. deploy, roadmap, MVP, API, prompt, workflow, Vercel, GitHub). Never translate or transliterate English words into Russian Cyrillic, and never translate Russian into English.
4. DO NOT summarize, DO NOT rewrite into formal or corporate prose, DO NOT add intro/outro fluff, and DO NOT invent facts or points the speaker did not say.
5. If unsure whether a phrase is a false start or intentional emphasis, KEEP it.
6. Format the result into short, camera-friendly paragraphs (1 to 3 sentences per paragraph) in clean plain text or light Markdown.
7. Return ONLY the cleaned script text. No commentary, no preamble, no labels, no code fences.`;

function sanitizeCustomTerms(raw: unknown): string[] {
  if (typeof raw !== "string") return [];
  const seen = new Set<string>();
  const terms: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const trimmed = part.trim().replace(/\s+/g, " ");
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(trimmed.slice(0, 60));
    if (terms.length >= 30) break;
  }
  return terms;
}

function buildUserPrompt(
  text: string,
  mode: VoiceMode,
  customTerms: string[]
): string {
  const glossaryBlock =
    customTerms.length > 0
      ? `\n\nGlossary of exact preferred spellings for domain/product/English terms (only use these to fix phonetic speech-to-text slips where the speaker actually said the term; never invent or insert unused terms):\n${customTerms.join(", ")}`
      : "";

  if (mode === "ru-en") {
    return `Clean this spoken Russian/English transcript for a teleprompter. Keep every English term in Latin script.${glossaryBlock}\n\nTranscript:\n${text}`;
  }
  if (mode === "en") {
    return `Clean this spoken English transcript for a teleprompter.${glossaryBlock}\n\nTranscript:\n${text}`;
  }
  return `Clean this spoken transcript for a teleprompter, preserving its original language(s) and script.${glossaryBlock}\n\nTranscript:\n${text}`;
}

/**
 * Strip any leaked reasoning tags or wrapping markdown code fences from model output.
 */
function sanitizeModelOutput(raw: string): string {
  let cleaned = raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, "")
    .trim();

  // Unwrap accidental ```markdown ... ``` wrapper if the whole reply was fenced
  const fenced = /^```(?:markdown|md|text)?\s*\n([\s\S]*?)\n```$/i.exec(cleaned);
  if (fenced) {
    cleaned = fenced[1].trim();
  }

  return cleaned;
}

async function callGemini(
  text: string,
  mode: VoiceMode,
  customTerms: string[],
  apiKey: string,
  timeoutMs: number
): Promise<string> {
  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: SYSTEM_PROMPT }],
        },
        contents: [
          {
            role: "user",
            parts: [{ text: buildUserPrompt(text, mode, customTerms) }],
          },
        ],
        generationConfig: {
          temperature: 0.2,
        },
      }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      throw new ProviderError("Rate limited", 429, "RATE_LIMITED");
    }
    if (!response.ok) {
      throw new ProviderError("Gemini upstream error", response.status, "UPSTREAM_ERROR");
    }

    const data = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: unknown; thought?: unknown }>;
        };
      }>;
    };

    const parts = data.candidates?.[0]?.content?.parts ?? [];
    const visibleText = parts
      .filter((part) => !part.thought && typeof part.text === "string")
      .map((part) => part.text as string)
      .join("");

    const cleaned = sanitizeModelOutput(visibleText);
    if (!cleaned) {
      throw new ProviderError("Empty Gemini response", 502, "EMPTY_RESPONSE");
    }
    return cleaned;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new ProviderError("Gemini timeout", 504, "TIMEOUT");
    }
    throw new ProviderError("Gemini network failure", 502, "NETWORK_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

async function callGroq(
  text: string,
  mode: VoiceMode,
  customTerms: string[],
  apiKey: string,
  timeoutMs: number
): Promise<string> {
  const model = process.env.GROQ_LLM_MODEL?.trim() || "openai/gpt-oss-120b";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(GROQ_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          { role: "system", content: SYSTEM_PROMPT },
          { role: "user", content: buildUserPrompt(text, mode, customTerms) },
        ],
      }),
      signal: controller.signal,
    });

    if (response.status === 429) {
      throw new ProviderError("Rate limited", 429, "RATE_LIMITED");
    }
    if (!response.ok) {
      throw new ProviderError("Groq upstream error", response.status, "UPSTREAM_ERROR");
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: unknown;
        };
      }>;
    };

    // Strictly read choices[0].message.content only (never reasoning fields)
    const rawContent = data.choices?.[0]?.message?.content;
    if (typeof rawContent !== "string") {
      throw new ProviderError("Empty Groq response", 502, "EMPTY_RESPONSE");
    }

    const cleaned = sanitizeModelOutput(rawContent);
    if (!cleaned) {
      throw new ProviderError("Empty Groq response", 502, "EMPTY_RESPONSE");
    }
    return cleaned;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    if (error instanceof Error && error.name === "AbortError") {
      throw new ProviderError("Groq timeout", 504, "TIMEOUT");
    }
    throw new ProviderError("Groq network failure", 502, "NETWORK_ERROR");
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(request: Request): Promise<Response> {
  const authError = verifyPin(request);
  if (authError) return authError;

  let body: CleanRequestBody;
  try {
    body = (await request.json()) as CleanRequestBody;
  } catch {
    return jsonResponse(
      { error: "Expected JSON body", code: "INVALID_BODY" },
      400
    );
  }

  const rawText = typeof body.text === "string" ? body.text.trim() : "";
  if (!rawText) {
    return jsonResponse(
      { error: "Transcript text is required", code: "EMPTY_TEXT" },
      400
    );
  }

  if (rawText.length > MAX_TEXT_CHARS) {
    return jsonResponse(
      {
        error: `Transcript exceeds the ${MAX_TEXT_CHARS.toLocaleString()} character limit`,
        code: "TEXT_TOO_LONG",
      },
      413
    );
  }

  const mode: VoiceMode =
    body.mode === "en" || body.mode === "auto" || body.mode === "ru-en"
      ? body.mode
      : "ru-en";

  const customTerms = sanitizeCustomTerms(body.customTerms);

  const geminiKey = process.env.GEMINI_API_KEY?.trim() || "";
  const groqKey = process.env.GROQ_API_KEY?.trim() || "";

  const preferred: CleanProvider =
    process.env.AI_PROVIDER?.trim().toLowerCase() === "groq" ? "groq" : "gemini";
  const secondary: CleanProvider = preferred === "gemini" ? "groq" : "gemini";

  const candidates: Array<{ provider: CleanProvider; apiKey: string }> = [];
  for (const provider of [preferred, secondary]) {
    const apiKey = provider === "gemini" ? geminiKey : groqKey;
    if (apiKey) {
      candidates.push({ provider, apiKey });
    }
  }

  if (candidates.length === 0) {
    return jsonResponse(
      {
        error: "No AI cleanup provider is configured",
        code: "SERVICE_NOT_CONFIGURED",
      },
      500
    );
  }

  // Fit both primary + fallback comfortably inside Vercel's 60s maxDuration
  const timeoutPerAttempt = candidates.length > 1 ? 26_000 : 50_000;
  let lastError: ProviderError | null = null;

  for (const candidate of candidates) {
    try {
      const cleanedText =
        candidate.provider === "gemini"
          ? await callGemini(
              rawText,
              mode,
              customTerms,
              candidate.apiKey,
              timeoutPerAttempt
            )
          : await callGroq(
              rawText,
              mode,
              customTerms,
              candidate.apiKey,
              timeoutPerAttempt
            );

      return jsonResponse({ cleanedText, provider: candidate.provider }, 200);
    } catch (error) {
      lastError =
        error instanceof ProviderError
          ? error
          : new ProviderError("Cleanup failed", 502, "UPSTREAM_ERROR");
      // Automatically continue to fallback provider on timeout, 429, 5xx, or upstream failure
    }
  }

  if (lastError?.status === 429) {
    return jsonResponse(
      {
        error: "AI cleanup rate limit reached. Please wait a moment and try again.",
        code: "RATE_LIMITED",
      },
      429
    );
  }

  if (lastError?.status === 504) {
    return jsonResponse(
      {
        error: "AI cleanup timed out. Try a shorter transcript.",
        code: "TIMEOUT",
      },
      504
    );
  }

  return jsonResponse(
    {
      error: "AI cleanup failed. Please try again.",
      code: "UPSTREAM_ERROR",
    },
    502
  );
}
