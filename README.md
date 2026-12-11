# Teleprompter PWA

A calm, camera-ready offline **Progressive Web App (PWA)** teleprompter built with **Vite + TypeScript + plain CSS** and optional **Vercel Serverless Functions** for a **Voice Brain-Dump → AI Cleanup → Teleprompter** workflow.

The teleprompter itself runs **100% client-side and works without any login**. Only the optional AI transcription and cleanup endpoints (`/api/transcribe` and `/api/clean`) are protected by a lightweight personal PIN.

---

## Key Features

- **Camera-Friendly Presentation Mode:** Pure CSS full-viewport (`100dvh`, safe-area-aware) mode that hides sidebars and centers a narrow reading column directly under your MacBook webcam or iPhone front camera with a default **22% eye-line guide** (configurable from `15%` to `50%`). Includes an always-visible **Exit** button so iOS users are never trapped, optional desktop native Fullscreen, **3-2-1 countdown**, and **Screen Wake Lock** so the display never dims mid-take.
- **Smooth Sub-Pixel WPM Scroll Engine:** Float scroll accumulator prevents low-speed stuttering on 60Hz and 120Hz displays. Pace is controlled in **WPM (`80–220 WPM`)**, dynamically recalculated from actual rendered content height (`ResizeObserver`) and spoken word count. Manual wheel, trackpad, or touch scrolling automatically pauses playback instead of fighting you.
- **Bilingual Interface (`EN / RU`):** Instant language toggle in the top bar (persisted in `localStorage`) with full English and Russian localization, plus automatic non-breaking space gluing after short Russian prepositions/conjunctions so lines never end on dangling words.
- **Offline-Ready Installable PWA:** Install to your iPhone Home Screen (Safari → Share → *Add to Home Screen*) or macOS Dock (Chrome/Safari → *Install App / Add to Dock*). Scripts are stored locally in IndexedDB via `idb-keyval` with no artificial cap, live draft autosave, a 20-step Undo stack, and 5-second Undo toasts on script deletion.
- **Voice Brain-Dump → AI Cleanup Diff:** Record directly in the browser (iOS Safari-safe with automatic < 4 MB chunking for long takes) or upload audio / Telegram voice notes (`.oga` / `.ogg`), transcribe via Groq Whisper, clean filler words while preserving your authentic voice & inline English terms, review a side-by-side word-level **Diff**, and send straight to the teleprompter.

---

## Script Formatting Guide

Write or paste Markdown directly in the Script editor (live-synced to the stage as you type), or click **`+ Section`** to insert a new heading at your cursor.

| Syntax | Behavior on Stage | Counted in WPM / ETA? |
| --- | --- | --- |
| `# Heading`, `## Section`, `### Sub` | Rendered as muted non-spoken section markers (strips `#`) and populates the **Sections** jump dropdown | No |
| `**bold text**` | High-contrast emphasis | Yes |
| `*italic text*` | Soft accent emphasis | Yes |
| `- item` / `* item` | Clean hanging bullet point | Yes |
| `[pause]`, `[smile]` | Highlighted amber stage-direction pill | No |

### Import & Export

- **Import:** Drag and drop or pick `.md`, `.txt`, `.srt`, or `.vtt` files.
  - Files are decoded as strict UTF-8 first, with automatic fallback to `windows-1251` for legacy Cyrillic text files.
  - Subtitle cue numbers, `WEBVTT` / `NOTE` headers, and timestamps (`HH:MM:SS.mmm` and `MM:SS.mmm`) are stripped **only** for `.srt` and `.vtt` files — numeric lines in `.md` / `.txt` scripts are never stripped.
- **Export:** Click **Export .md** to download `<slugified-title>-YYYY-MM-DD.md`.

---

## Keyboard Shortcuts & Mobile Touch Controls

All keyboard bindings use physical key codes (`event.code`), so they work identically on **English and Russian keyboard layouts** as well as **Bluetooth arrow-key foot pedals**.

### Desktop & Foot Pedal

| Key | Action |
| --- | --- |
| `Space` | Play / Pause (or cancel countdown) |
| `↑` / `↓` | Increase / decrease speed (`±5 WPM`) |
| `←` / `→` | Jump to previous / next Markdown section |
| `R` | Rewind to top |
| `P` | Toggle Presentation Mode |
| `F` | Toggle native Fullscreen (supported desktop browsers) |
| `Esc` | Exit Presentation Mode or close open modal |
| `?` | Toggle Keyboard Shortcuts legend |

### Mobile / iPhone Touch Controls (Presentation Mode)

- **Tap center (middle 60%):** Play / Pause
- **Tap top 20% edge:** Faster (`+5 WPM`)
- **Tap bottom 20% edge:** Slower (`-5 WPM`)
- **Swipe vertically:** Pause auto-scroll and scroll manually
- **Floating HUD / Top-right Exit:** Always-reachable controls with `env(safe-area-inset-*)` spacing around the Dynamic Island and Home Indicator

---

## Voice Brain-Dump Workflow

Turn rough spoken ideas into a camera-ready script without leaving the app:

1. Enter your personal **Access PIN** in the **Voice Brain-Dump** panel (saved locally in `localStorage` and sent only as `X-App-Pin` to `/api/*`).
2. Choose a speech language mode:
   - **`RU + EN` (default):** Optimized for Russian speech containing inline English tech/business terms (`deploy`, `roadmap`, `MVP`, `API`, `prompt`, `Vercel`, etc.). Sends `language: "ru"` with a bilingual prompt hint to Whisper and instructs the cleanup LLM to keep English terms in Latin script instead of transliterating them into Cyrillic.
   - **`EN`:** Pure English transcription and cleanup.
   - **`Auto`:** Lets Whisper auto-detect language and preserves the original language(s) during cleanup.
3. *(Optional)* Open **Custom terms** to save recurring project names, product names, or jargon (comma-separated). These terms are forwarded to **both** `/api/transcribe` (Whisper prompt hint) and `/api/clean` (glossary reference) to prevent phonetic misspellings.
4. Click **Record** (or upload/drop an audio file: `.m4a`, `.mp3`, `.wav`, `.webm`, `.ogg`, `.oga`, `.mp4`, `.flac` up to `4.2 MB`).
   - **Telegram voice messages (`.oga` / `.ogg`):** Drag `.oga` files straight from Telegram Desktop or iOS Files; the server automatically normalizes `.oga` to `.ogg` (`audio/ogg`) before forwarding to Groq Whisper.
   - **Long live recordings:** Recordings automatically chunk before `3.5 MB` / `9 min` and transcribe sequentially so you never hit Vercel's `4.5 MB` body limit.
5. Click **Transcribe** → review or edit the raw transcript → click **Clean Up** to open the side-by-side **Diff Review** (`Accept`, `Regenerate`, or `Keep Original`).
6. Send the result to the stage with **Insert after line #N** (click any paragraph on the main stage to choose the exact target line), **Append**, or **Replace script** (protected by a confirmation modal and 20-step Undo history + 10-second Undo toast), or use the compact **Copy** / **Clear** buttons above the transcript box.

### Security Model

- The teleprompter stage, script editor, IndexedDB library, themes, and PWA offline shell are **100% public and client-side**.
- Only `POST /api/transcribe` and `POST /api/clean` require `X-App-Pin` matching the server-side `APP_ACCESS_PIN` (verified in constant time via SHA-256 + `timingSafeEqual`).
- Provider API keys live strictly in Vercel server environment variables and are never exposed to the browser bundle.

---

## Local Development

```bash
npm install
```

### Frontend Only (Teleprompter PWA)

```bash
npm run dev
```

Runs the Vite dev server (no API keys required for the core teleprompter).

### Full Stack (Frontend + `/api/transcribe` & `/api/clean`)

1. Copy `.env.example` to `.env.local` and fill in your keys and chosen PIN:
   ```bash
   cp .env.example .env.local
   ```
2. Run Vercel local development server:
   ```bash
   npx vercel dev
   ```
   `vercel dev` serves both the Vite frontend and the `/api/*` serverless functions using `.env.local`.

### Typecheck & Production Build

```bash
npx tsc --noEmit
npm run build
```

---

## Vercel Deployment & Environment Variables

Deploy this repository directly on Vercel (Framework Preset: **Vite**). `vercel.json` automatically configures `maxDuration: 60` for `api/*.ts` (Hobby-plan compatible).

Add the following **server-only** Environment Variables in **Vercel Project → Settings → Environment Variables** (see [`.env.example`](./.env.example); never prefix any secret with `VITE_`):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `APP_ACCESS_PIN` | Yes (for AI voice) | — | Personal PIN required in `X-App-Pin` header for `/api/transcribe` and `/api/clean` |
| `GROQ_API_KEY` | Yes (for AI voice) | — | Groq API key used for Whisper transcription and Groq LLM cleanup/fallback |
| `GEMINI_API_KEY` | Yes if `AI_PROVIDER=gemini` | — | Google Gemini API key used for primary cleanup or automatic fallback |
| `AI_PROVIDER` | No | `gemini` | Primary cleanup LLM provider: `gemini` or `groq` (the other acts as automatic fallback on timeout, `429`, or `5xx`) |
| `GROQ_WHISPER_MODEL` | No | `whisper-large-v3-turbo` | Groq Whisper model ID used by `/api/transcribe` |
| `GROQ_LLM_MODEL` | No | `openai/gpt-oss-120b` | Groq chat model ID used by `/api/clean` |
| `GEMINI_MODEL` | No | `gemini-3.5-flash` | Gemini model ID used by `/api/clean` |
