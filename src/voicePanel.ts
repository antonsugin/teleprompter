import {
  isRecordingSupported,
  VoiceAudioRecorder,
  type RecordedChunk,
  type RecorderStatus,
} from "./audioRecorder";
import { getDictionary, type Dictionary, type Lang } from "./i18n";

export type VoiceMode = "ru-en" | "en" | "auto";
type CleanProvider = "gemini" | "groq";

interface DiffSegment {
  type: "equal" | "removed" | "added";
  text: string;
}

export interface VoicePanelCallbacks {
  getLang: () => Lang;
  onSendToTeleprompter: (text: string, mode: "replace" | "append" | "insert") => void;
  onNotify: (message: string, kind?: "info" | "success" | "error") => void;
}

const PIN_STORAGE_KEY = "teleprompter:voice:pin:v1";
const MODE_STORAGE_KEY = "teleprompter:voice:mode:v1";
const TERMS_STORAGE_KEY = "teleprompter:voice:terms:v1";
const MAX_UPLOAD_BYTES = 4_200_000;
const MAX_LCS_TOKENS = 1800;

const ALLOWED_CLIENT_MIME_TYPES = new Set([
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

const ALLOWED_AUDIO_EXT_REGEX = /\.(m4a|mp3|wav|webm|ogg|oga|mp4|mpeg|mpga|flac)$/i;

function isSupportedClientAudioFile(file: File): boolean {
  const mime = (file.type || "").split(";")[0]?.trim().toLowerCase() ?? "";
  if (mime && ALLOWED_CLIENT_MIME_TYPES.has(mime)) {
    return true;
  }
  // Fallback to extension check when browser reports empty MIME or application/octet-stream (e.g. macOS Telegram .oga)
  if ((!mime || mime === "application/octet-stream") && ALLOWED_AUDIO_EXT_REGEX.test(file.name)) {
    return true;
  }
  return false;
}

interface ApiCallError {
  status: number;
  code: string;
  serverMessage: string;
}

class VoiceApiError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(info: ApiCallError) {
    super(info.serverMessage || info.code || `HTTP ${info.status}`);
    this.status = info.status;
    this.code = info.code;
  }
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required VoicePanel DOM element #${id}`);
  }
  return el as T;
}

function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/**
 * Tokenize into words + whitespace so word-level diffs preserve exact spacing & line breaks.
 */
function tokenizeForDiff(text: string): string[] {
  return text.match(/\S+|\s+/g) ?? [];
}

/**
 * Compute word-level diff segments between original and cleaned text using LCS.
 * Falls back to paragraph-level diff for very long transcripts to stay fast.
 */
export function computeWordDiff(original: string, cleaned: string): DiffSegment[] {
  const a = tokenizeForDiff(original);
  const b = tokenizeForDiff(cleaned);

  if (a.length * b.length > MAX_LCS_TOKENS * MAX_LCS_TOKENS) {
    return computeLineDiff(original, cleaned);
  }

  const m = a.length;
  const n = b.length;
  const cols = n + 1;
  const dp = new Uint32Array((m + 1) * cols);

  for (let i = m - 1; i >= 0; i -= 1) {
    const rowOffset = i * cols;
    const nextRowOffset = (i + 1) * cols;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  const segments: DiffSegment[] = [];
  const push = (type: DiffSegment["type"], text: string) => {
    const prev = segments[segments.length - 1];
    if (prev && prev.type === type) {
      prev.text += text;
    } else {
      segments.push({ type, text });
    }
  };

  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      push("equal", a[i]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)]) {
      push("removed", a[i]);
      i += 1;
    } else {
      push("added", b[j]);
      j += 1;
    }
  }
  while (i < m) {
    push("removed", a[i]);
    i += 1;
  }
  while (j < n) {
    push("added", b[j]);
    j += 1;
  }

  return segments;
}

function computeLineDiff(original: string, cleaned: string): DiffSegment[] {
  const a = original.split(/(\n+)/);
  const b = cleaned.split(/(\n+)/);
  const out: DiffSegment[] = [];
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i += 1) {
    const left = a[i];
    const right = b[i];
    if (left === right && left !== undefined) {
      out.push({ type: "equal", text: left });
    } else {
      if (left !== undefined) out.push({ type: "removed", text: left });
      if (right !== undefined) out.push({ type: "added", text: right });
    }
  }
  return out;
}

export class VoicePanel {
  private readonly callbacks: VoicePanelCallbacks;
  private readonly recorder: VoiceAudioRecorder;

  private mode: VoiceMode = "ru-en";
  private pin = "";
  private customTerms = "";

  private recordedChunks: RecordedChunk[] = [];
  private uploadedFile: File | null = null;
  private uploadedPreviewUrl: string | null = null;

  private busy = false;
  private activeLineNumber: number | null = 1;
  private pendingOriginal = "";
  private pendingCleaned = "";
  private pendingProvider: CleanProvider | null = null;

  // DOM references
  private readonly pinInput = requireEl<HTMLInputElement>("voicePinInput");
  private readonly pinToggleBtn = requireEl<HTMLButtonElement>("voicePinToggleBtn");
  private readonly errorBanner = requireEl<HTMLElement>("voiceErrorBanner");
  private readonly modeButtons: NodeListOf<HTMLButtonElement>;
  private readonly customTermsInput = requireEl<HTMLInputElement>("voiceCustomTermsInput");

  private readonly recordBtn = requireEl<HTMLButtonElement>("voiceRecordBtn");
  private readonly recordMeta = requireEl<HTMLElement>("voiceRecordMeta");
  private readonly recordTimer = requireEl<HTMLElement>("voiceRecordTimer");
  private readonly recordSize = requireEl<HTMLElement>("voiceRecordSize");
  private readonly recordChunksBadge = requireEl<HTMLElement>("voiceRecordChunks");
  private readonly audioPreview = requireEl<HTMLAudioElement>("voiceAudioPreview");

  private readonly audioDropzone = requireEl<HTMLLabelElement>("voiceAudioDropzone");
  private readonly audioFileInput = requireEl<HTMLInputElement>("voiceAudioFileInput");
  private readonly selectedFileInfo = requireEl<HTMLElement>("voiceSelectedFileInfo");

  private readonly transcribeBtn = requireEl<HTMLButtonElement>("voiceTranscribeBtn");
  private readonly transcriptInput = requireEl<HTMLTextAreaElement>("voiceTranscriptInput");
  private readonly cleanBtn = requireEl<HTMLButtonElement>("voiceCleanBtn");
  private readonly copyBtn = requireEl<HTMLButtonElement>("voiceCopyBtn");
  private readonly clearBtn = requireEl<HTMLButtonElement>("voiceClearBtn");
  private readonly sendInsertBtn = requireEl<HTMLButtonElement>("voiceSendInsertBtn");
  private readonly sendReplaceBtn = requireEl<HTMLButtonElement>("voiceSendReplaceBtn");
  private readonly sendAppendBtn = requireEl<HTMLButtonElement>("voiceSendAppendBtn");
  private readonly busyStatus = requireEl<HTMLElement>("voiceBusyStatus");

  // Diff Review Modal DOM
  private readonly diffModal = requireEl<HTMLElement>("diffModal");
  private readonly diffCloseBtn = requireEl<HTMLButtonElement>("diffCloseBtn");
  private readonly diffProviderBadge = requireEl<HTMLElement>("diffProviderBadge");
  private readonly diffOriginalPane = requireEl<HTMLElement>("diffOriginalPane");
  private readonly diffCleanedPane = requireEl<HTMLElement>("diffCleanedPane");
  private readonly diffAcceptBtn = requireEl<HTMLButtonElement>("diffAcceptBtn");
  private readonly diffRegenerateBtn = requireEl<HTMLButtonElement>("diffRegenerateBtn");
  private readonly diffKeepOriginalBtn = requireEl<HTMLButtonElement>("diffKeepOriginalBtn");

  constructor(callbacks: VoicePanelCallbacks) {
    this.callbacks = callbacks;
    this.modeButtons = document.querySelectorAll<HTMLButtonElement>(
      "#voiceModeGroup button[data-voice-mode]"
    );

    this.loadPersistedPrefs();

    this.recorder = new VoiceAudioRecorder({
      onStatusChange: (status) => this.handleRecorderStatus(status),
      onComplete: (chunks, previewUrl) => this.handleRecordingComplete(chunks, previewUrl),
      onError: (code) => this.handleRecorderError(code),
    });
  }

  public init(): void {
    this.pinInput.value = this.pin;
    this.customTermsInput.value = this.customTerms;
    this.syncModeButtons();
    this.updateLanguage();
    this.updateActionStates();
    this.bindEvents();
  }

  public isModalOpen(): boolean {
    return !this.diffModal.hidden;
  }

  public closeDiffModal(): void {
    this.diffModal.hidden = true;
  }

  public setActiveLine(lineNumber: number | null): void {
    this.activeLineNumber = lineNumber;
    this.updateInsertButtonLabel();
  }

  public updateLanguage(): void {
    const dict = this.t();
    this.pinInput.placeholder = dict.voicePinPlaceholder;
    this.pinInput.setAttribute("aria-label", dict.voicePinLabel);
    this.customTermsInput.placeholder = dict.voiceCustomTermsPlaceholder;
    this.customTermsInput.setAttribute("aria-label", dict.voiceCustomTermsSummary);
    this.transcriptInput.placeholder = dict.voiceTranscriptPlaceholder;
    this.transcriptInput.setAttribute("aria-label", dict.voiceTranscriptAria);
    this.copyBtn.title = dict.voiceCopyTitle;
    this.copyBtn.setAttribute("aria-label", dict.voiceCopyTitle);
    this.clearBtn.title = dict.voiceClearTitle;
    this.clearBtn.setAttribute("aria-label", dict.voiceClearTitle);
    this.diffCloseBtn.setAttribute("aria-label", dict.shortcutsClose);
    this.pinToggleBtn.setAttribute(
      "aria-label",
      this.pinInput.type === "password" ? dict.voicePinShow : dict.voicePinHide
    );
    this.pinToggleBtn.title =
      this.pinInput.type === "password" ? dict.voicePinShow : dict.voicePinHide;

    this.updateRecordButtonLabel();
    this.updateInsertButtonLabel();
    this.updateProviderBadge();
  }

  private updateInsertButtonLabel(): void {
    const dict = this.t();
    this.sendInsertBtn.textContent =
      this.activeLineNumber !== null
        ? dict.voiceInsertAfterLine(this.activeLineNumber)
        : dict.voiceInsertEmpty;
  }

  private t(): Dictionary {
    return getDictionary(this.callbacks.getLang());
  }

  private loadPersistedPrefs(): void {
    try {
      this.pin = localStorage.getItem(PIN_STORAGE_KEY) ?? "";
      const savedMode = localStorage.getItem(MODE_STORAGE_KEY);
      if (savedMode === "ru-en" || savedMode === "en" || savedMode === "auto") {
        this.mode = savedMode;
      }
      this.customTerms = localStorage.getItem(TERMS_STORAGE_KEY) ?? "";
    } catch {
      // Ignore storage restrictions
    }
  }

  private syncModeButtons(): void {
    this.modeButtons.forEach((btn) => {
      const isActive = btn.dataset.voiceMode === this.mode;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-pressed", String(isActive));
    });
  }

  private updateRecordButtonLabel(): void {
    const dict = this.t();
    const isRec = this.recorder.isRecording();
    this.recordBtn.textContent = isRec ? dict.voiceStopBtn : dict.voiceRecordBtn;
    this.recordBtn.classList.toggle("is-recording", isRec);
  }

  private updateProviderBadge(): void {
    if (!this.pendingProvider) {
      this.diffProviderBadge.hidden = true;
      return;
    }
    const providerLabel = this.pendingProvider === "gemini" ? "Gemini" : "Groq";
    this.diffProviderBadge.textContent = this.t().diffProviderLabel(providerLabel);
    this.diffProviderBadge.hidden = false;
  }

  private hasAudioReady(): boolean {
    return this.uploadedFile !== null || this.recordedChunks.length > 0;
  }

  private updateActionStates(): void {
    const isRecording = this.recorder.isRecording();
    const hasTranscript = this.transcriptInput.value.trim().length > 0;
    const hasAnythingToClear =
      hasTranscript || this.hasAudioReady() || !this.errorBanner.hidden;

    this.recordBtn.disabled = this.busy || (!isRecording && !isRecordingSupported());
    this.transcribeBtn.disabled = this.busy || isRecording || !this.hasAudioReady();
    this.cleanBtn.disabled = this.busy || isRecording || !hasTranscript;
    this.copyBtn.disabled = this.busy || !hasTranscript;
    this.clearBtn.disabled = this.busy || isRecording || !hasAnythingToClear;
    this.sendInsertBtn.disabled = this.busy || !hasTranscript;
    this.sendReplaceBtn.disabled = this.busy || !hasTranscript;
    this.sendAppendBtn.disabled = this.busy || !hasTranscript;
    this.diffRegenerateBtn.disabled = this.busy;
    this.diffAcceptBtn.disabled = this.busy;
    this.diffKeepOriginalBtn.disabled = this.busy;
  }

  private setBusy(busy: boolean, statusMessage = ""): void {
    this.busy = busy;
    this.busyStatus.textContent = statusMessage;
    this.busyStatus.hidden = !statusMessage;
    this.updateActionStates();
  }

  private handleRecorderStatus(status: RecorderStatus): void {
    this.updateRecordButtonLabel();
    this.recordMeta.hidden = !status.recording;
    this.recordMeta.classList.toggle("is-recording", status.recording);
    this.recordTimer.textContent = formatDuration(status.elapsedMs);
    this.recordSize.textContent = formatBytes(status.totalBytes);

    if (status.chunkCount > 1) {
      this.recordChunksBadge.hidden = false;
      this.recordChunksBadge.textContent = this.t().voiceChunkCount(status.chunkCount);
    } else {
      this.recordChunksBadge.hidden = true;
    }

    this.updateActionStates();
  }

  private handleRecordingComplete(
    chunks: RecordedChunk[],
    previewUrl: string | null
  ): void {
    this.clearUploadedFile();
    this.recordedChunks = chunks;

    if (previewUrl) {
      this.audioPreview.src = previewUrl;
      this.audioPreview.hidden = false;
    } else {
      this.audioPreview.removeAttribute("src");
      this.audioPreview.hidden = true;
    }

    if (chunks.length > 0) {
      const totalBytes = chunks.reduce((sum, item) => sum + item.size, 0);
      this.selectedFileInfo.textContent =
        chunks.length > 1
          ? `${this.t().voiceRecordingReady} (${this.t().voiceChunkCount(
              chunks.length
            )}, ${formatBytes(totalBytes)})`
          : `${this.t().voiceRecordingReady} (${formatBytes(totalBytes)})`;
      this.selectedFileInfo.hidden = false;
    }

    this.updateRecordButtonLabel();
    this.updateActionStates();
  }

  private handleRecorderError(
    code: "UNSUPPORTED" | "PERMISSION_DENIED" | "FAILED"
  ): void {
    const dict = this.t();
    let msg = dict.toastMicFailed;
    if (code === "UNSUPPORTED") {
      msg = dict.toastMicUnsupported;
    } else if (code === "PERMISSION_DENIED") {
      msg = dict.toastMicDenied;
    }
    this.showInlineError(msg);
    this.callbacks.onNotify(msg, "error");
    this.updateRecordButtonLabel();
    this.updateActionStates();
  }

  private showInlineError(message: string): void {
    this.errorBanner.textContent = message;
    this.errorBanner.hidden = false;
    this.updateActionStates();
  }

  private clearErrorState(): void {
    this.errorBanner.textContent = "";
    this.errorBanner.hidden = true;
    this.pinInput.classList.remove("input-error");
  }

  private handleClearVoice(): void {
    if (this.busy || this.recorder.isRecording()) return;

    this.transcriptInput.value = "";
    this.recorder.clear();
    this.recordedChunks = [];
    this.clearUploadedFile();

    this.audioPreview.pause();
    this.audioPreview.removeAttribute("src");
    this.audioPreview.load();
    this.audioPreview.hidden = true;

    this.audioFileInput.value = "";
    this.selectedFileInfo.textContent = "";
    this.selectedFileInfo.hidden = true;

    this.clearErrorState();
    this.updateActionStates();
  }

  private clearUploadedFile(): void {
    this.uploadedFile = null;
    if (this.uploadedPreviewUrl) {
      URL.revokeObjectURL(this.uploadedPreviewUrl);
      this.uploadedPreviewUrl = null;
    }
  }

  private handleAudioFileSelected(file: File | undefined): void {
    if (!file) return;

    this.clearErrorState();

    if (this.recorder.isRecording()) {
      this.recorder.stop();
    }

    if (!isSupportedClientAudioFile(file)) {
      const msg = this.t().toastAudioUnsupported;
      this.showInlineError(msg);
      this.callbacks.onNotify(msg, "error");
      return;
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      const msg = this.t().toastAudioTooLarge;
      this.showInlineError(msg);
      this.callbacks.onNotify(msg, "error");
      return;
    }

    this.recorder.clear();
    this.recordedChunks = [];
    this.clearUploadedFile();

    this.uploadedFile = file;
    // Telegram .oga files often arrive with empty or octet-stream MIME; tag preview blob as audio/ogg
    const previewBlob = /\.oga$/i.test(file.name)
      ? new Blob([file], { type: "audio/ogg" })
      : file;
    this.uploadedPreviewUrl = URL.createObjectURL(previewBlob);
    this.audioPreview.src = this.uploadedPreviewUrl;
    this.audioPreview.hidden = false;

    this.selectedFileInfo.textContent = `${file.name} (${formatBytes(file.size)})`;
    this.selectedFileInfo.hidden = false;
    this.updateActionStates();
  }

  private promptInvalidPin(): void {
    const dict = this.t();
    this.showInlineError(dict.voiceInvalidPinInline);
    this.callbacks.onNotify(dict.toastInvalidPin, "error");
    this.pinInput.classList.add("input-error");
    this.pinInput.focus();
    this.pinInput.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  private reportApiError(error: unknown, fallbackMessage: string): void {
    const dict = this.t();

    if (error instanceof VoiceApiError) {
      if (error.status === 401 || error.code === "INVALID_PIN") {
        this.promptInvalidPin();
        return;
      }
      if (error.status === 413 || error.code === "FILE_TOO_LARGE") {
        this.showInlineError(dict.toastAudioTooLarge);
        this.callbacks.onNotify(dict.toastAudioTooLarge, "error");
        return;
      }
      if (error.status === 415 || error.code === "UNSUPPORTED_MEDIA_TYPE") {
        this.showInlineError(dict.toastAudioUnsupported);
        this.callbacks.onNotify(dict.toastAudioUnsupported, "error");
        return;
      }
      if (error.status === 429 || error.code === "RATE_LIMITED") {
        this.showInlineError(dict.toastRateLimited);
        this.callbacks.onNotify(dict.toastRateLimited, "error");
        return;
      }
      if (error.status === 504 || error.code === "TIMEOUT") {
        this.showInlineError(dict.toastTimeoutError);
        this.callbacks.onNotify(dict.toastTimeoutError, "error");
        return;
      }
      if (
        error.code === "PIN_NOT_CONFIGURED" ||
        error.code === "SERVICE_NOT_CONFIGURED"
      ) {
        this.showInlineError(dict.toastServiceUnconfigured);
        this.callbacks.onNotify(dict.toastServiceUnconfigured, "error");
        return;
      }
      const message = error.message || fallbackMessage;
      this.showInlineError(message);
      this.callbacks.onNotify(message, "error");
      return;
    }

    this.showInlineError(fallbackMessage);
    this.callbacks.onNotify(fallbackMessage, "error");
  }

  private async transcribeBlob(
    blob: Blob,
    filename: string
  ): Promise<{ text: string }> {
    const formData = new FormData();
    formData.append("file", blob, filename);
    formData.append("mode", this.mode);
    if (this.customTerms.trim()) {
      formData.append("customTerms", this.customTerms.trim());
    }

    const response = await fetch("/api/transcribe", {
      method: "POST",
      headers: {
        "X-App-Pin": this.pin.trim(),
      },
      body: formData,
    });

    const data = (await response.json().catch(() => ({}))) as {
      text?: string;
      error?: string;
      code?: string;
    };

    if (!response.ok) {
      throw new VoiceApiError({
        status: response.status,
        code: typeof data.code === "string" ? data.code : "",
        serverMessage: typeof data.error === "string" ? data.error : "",
      });
    }

    return { text: typeof data.text === "string" ? data.text.trim() : "" };
  }

  private async handleTranscribe(): Promise<void> {
    if (this.busy || !this.hasAudioReady()) return;

    const dict = this.t();
    this.clearErrorState();

    if (!this.pin.trim()) {
      this.promptInvalidPin();
      return;
    }

    const items: Array<{ blob: Blob; filename: string }> = this.uploadedFile
      ? [{ blob: this.uploadedFile, filename: this.uploadedFile.name }]
      : this.recordedChunks.map((chunk) => ({
          blob: chunk.blob,
          filename: chunk.filename,
        }));

    try {
      const transcripts: string[] = [];

      for (let idx = 0; idx < items.length; idx += 1) {
        const statusLabel =
          items.length > 1
            ? dict.voiceTranscribingChunk(idx + 1, items.length)
            : dict.voiceTranscribing;
        this.setBusy(true, statusLabel);

        const { text } = await this.transcribeBlob(
          items[idx].blob,
          items[idx].filename
        );
        if (text) {
          transcripts.push(text);
        }
      }

      const combined = transcripts.join("\n\n").trim();
      if (!combined) {
        this.callbacks.onNotify(dict.toastEmptyTranscript, "info");
      } else {
        this.transcriptInput.value = combined;
        this.callbacks.onNotify(dict.toastTranscribed, "success");
      }
    } catch (error) {
      this.reportApiError(error, dict.toastTranscribeError);
    } finally {
      this.setBusy(false, "");
    }
  }

  private async handleCleanUp(sourceText?: string): Promise<void> {
    if (this.busy) return;

    const rawText = (sourceText ?? this.transcriptInput.value).trim();
    const dict = this.t();
    this.clearErrorState();

    if (!rawText) {
      this.showInlineError(dict.toastEmptyTranscript);
      this.callbacks.onNotify(dict.toastEmptyTranscript, "error");
      return;
    }

    if (!this.pin.trim()) {
      this.closeDiffModal();
      this.promptInvalidPin();
      return;
    }

    this.setBusy(true, dict.voiceCleaning);

    try {
      const response = await fetch("/api/clean", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-App-Pin": this.pin.trim(),
        },
        body: JSON.stringify({
          text: rawText,
          mode: this.mode,
          customTerms: this.customTerms.trim(),
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        cleanedText?: string;
        provider?: CleanProvider;
        error?: string;
        code?: string;
      };

      if (!response.ok || typeof data.cleanedText !== "string") {
        throw new VoiceApiError({
          status: response.status,
          code: typeof data.code === "string" ? data.code : "",
          serverMessage: typeof data.error === "string" ? data.error : "",
        });
      }

      this.pendingOriginal = rawText;
      this.pendingCleaned = data.cleanedText.trim();
      this.pendingProvider = data.provider === "groq" ? "groq" : "gemini";
      this.openDiffReview();
    } catch (error) {
      if (this.isModalOpen()) {
        this.closeDiffModal();
      }
      this.reportApiError(error, dict.toastCleanError);
    } finally {
      this.setBusy(false, "");
    }
  }

  private openDiffReview(): void {
    const segments = computeWordDiff(this.pendingOriginal, this.pendingCleaned);

    this.diffOriginalPane.replaceChildren();
    this.diffCleanedPane.replaceChildren();

    const origFrag = document.createDocumentFragment();
    const cleanFrag = document.createDocumentFragment();

    for (const seg of segments) {
      if (seg.type === "equal") {
        origFrag.append(document.createTextNode(seg.text));
        cleanFrag.append(document.createTextNode(seg.text));
      } else if (seg.type === "removed") {
        const del = document.createElement("del");
        del.className = "diff-del";
        del.textContent = seg.text;
        origFrag.append(del);
      } else if (seg.type === "added") {
        const ins = document.createElement("ins");
        ins.className = "diff-ins";
        ins.textContent = seg.text;
        cleanFrag.append(ins);
      }
    }

    this.diffOriginalPane.append(origFrag);
    this.diffCleanedPane.append(cleanFrag);

    this.updateProviderBadge();
    this.diffModal.hidden = false;
    this.diffAcceptBtn.focus();
  }

  private async handleCopyTranscript(): Promise<void> {
    const text = this.transcriptInput.value.trim();
    if (!text) return;
    const dict = this.t();

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
      } else {
        const temp = document.createElement("textarea");
        temp.value = text;
        temp.setAttribute("readonly", "");
        temp.style.position = "fixed";
        temp.style.opacity = "0";
        document.body.append(temp);
        temp.select();
        document.execCommand("copy");
        temp.remove();
      }
      this.callbacks.onNotify(dict.toastCopiedTranscript, "success");
    } catch {
      this.callbacks.onNotify(dict.toastCopyFailed, "error");
    }
  }

  private bindEvents(): void {
    // PIN input — clears inline error & red border immediately on edit
    this.pinInput.addEventListener("input", () => {
      this.pin = this.pinInput.value;
      this.clearErrorState();
      try {
        localStorage.setItem(PIN_STORAGE_KEY, this.pin);
      } catch {
        // Ignore
      }
    });

    this.pinToggleBtn.addEventListener("click", () => {
      const showing = this.pinInput.type === "text";
      this.pinInput.type = showing ? "password" : "text";
      this.pinToggleBtn.textContent = showing ? "👁" : "🙈";
      this.updateLanguage();
    });

    // Mode selector
    this.modeButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextMode = btn.dataset.voiceMode;
        if (nextMode === "ru-en" || nextMode === "en" || nextMode === "auto") {
          this.mode = nextMode;
          this.syncModeButtons();
          try {
            localStorage.setItem(MODE_STORAGE_KEY, this.mode);
          } catch {
            // Ignore
          }
        }
      });
    });

    // Custom terms persistence
    this.customTermsInput.addEventListener("input", () => {
      this.customTerms = this.customTermsInput.value;
      try {
        localStorage.setItem(TERMS_STORAGE_KEY, this.customTerms);
      } catch {
        // Ignore
      }
    });

    // Synchronous click handler for iOS Safari user-gesture compatibility!
    this.recordBtn.addEventListener("click", () => {
      this.clearErrorState();
      if (this.recorder.isRecording()) {
        this.recorder.stop();
      } else {
        this.recorder.start();
      }
    });

    // Audio file upload & drag-and-drop
    this.audioFileInput.addEventListener("change", () => {
      const file = this.audioFileInput.files?.[0];
      this.handleAudioFileSelected(file);
      this.audioFileInput.value = "";
    });

    this.audioDropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      this.audioDropzone.classList.add("drag-over");
    });

    this.audioDropzone.addEventListener("dragleave", () => {
      this.audioDropzone.classList.remove("drag-over");
    });

    this.audioDropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      this.audioDropzone.classList.remove("drag-over");
      const file = event.dataTransfer?.files?.[0];
      this.handleAudioFileSelected(file);
    });

    // Transcript & AI pipeline actions
    this.transcriptInput.addEventListener("input", () => {
      this.updateActionStates();
    });

    this.transcribeBtn.addEventListener("click", () => {
      void this.handleTranscribe();
    });

    this.cleanBtn.addEventListener("click", () => {
      void this.handleCleanUp();
    });

    this.copyBtn.addEventListener("click", () => {
      void this.handleCopyTranscript();
    });

    this.clearBtn.addEventListener("click", () => {
      this.handleClearVoice();
    });

    this.sendInsertBtn.addEventListener("click", () => {
      const text = this.transcriptInput.value.trim();
      if (!text) return;
      this.callbacks.onSendToTeleprompter(text, "insert");
    });

    this.sendReplaceBtn.addEventListener("click", () => {
      const text = this.transcriptInput.value.trim();
      if (!text) return;
      this.callbacks.onSendToTeleprompter(text, "replace");
    });

    this.sendAppendBtn.addEventListener("click", () => {
      const text = this.transcriptInput.value.trim();
      if (!text) return;
      this.callbacks.onSendToTeleprompter(text, "append");
    });

    // Diff Review Modal actions
    this.diffAcceptBtn.addEventListener("click", () => {
      this.transcriptInput.value = this.pendingCleaned;
      this.closeDiffModal();
      this.updateActionStates();
      this.callbacks.onNotify(this.t().toastCleanAccepted, "success");
    });

    this.diffRegenerateBtn.addEventListener("click", () => {
      void this.handleCleanUp(this.pendingOriginal);
    });

    this.diffKeepOriginalBtn.addEventListener("click", () => {
      this.closeDiffModal();
      this.callbacks.onNotify(this.t().toastKeptOriginal, "info");
    });

    this.diffCloseBtn.addEventListener("click", () => {
      this.closeDiffModal();
    });

    this.diffModal.addEventListener("click", (event) => {
      if (event.target === this.diffModal) {
        this.closeDiffModal();
      }
    });
  }
}
