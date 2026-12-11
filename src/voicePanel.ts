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
  onSendToTeleprompter: (text: string, mode: "replace" | "append") => void;
  onNotify: (message: string, kind?: "info" | "success" | "error") => void;
}

const PIN_STORAGE_KEY = "teleprompter:voice:pin:v1";
const MODE_STORAGE_KEY = "teleprompter:voice:mode:v1";
const TERMS_STORAGE_KEY = "teleprompter:voice:terms:v1";
const MAX_UPLOAD_BYTES = 4_200_000;
const MAX_LCS_TOKENS = 1800;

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
  private pendingOriginal = "";
  private pendingCleaned = "";
  private pendingProvider: CleanProvider | null = null;

  // DOM references
  private readonly pinInput = requireEl<HTMLInputElement>("voicePinInput");
  private readonly pinToggleBtn = requireEl<HTMLButtonElement>("voicePinToggleBtn");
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

  public updateLanguage(): void {
    const dict = this.t();
    this.pinInput.placeholder = dict.voicePinPlaceholder;
    this.pinInput.setAttribute("aria-label", dict.voicePinLabel);
    this.customTermsInput.placeholder = dict.voiceCustomTermsPlaceholder;
    this.customTermsInput.setAttribute("aria-label", dict.voiceCustomTermsSummary);
    this.transcriptInput.placeholder = dict.voiceTranscriptPlaceholder;
    this.transcriptInput.setAttribute("aria-label", dict.voiceTranscriptAria);
    this.diffCloseBtn.setAttribute("aria-label", dict.shortcutsClose);
    this.pinToggleBtn.setAttribute(
      "aria-label",
      this.pinInput.type === "password" ? dict.voicePinShow : dict.voicePinHide
    );
    this.pinToggleBtn.title =
      this.pinInput.type === "password" ? dict.voicePinShow : dict.voicePinHide;

    this.updateRecordButtonLabel();
    this.updateProviderBadge();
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

    this.recordBtn.disabled = this.busy || (!isRecording && !isRecordingSupported());
    this.transcribeBtn.disabled = this.busy || isRecording || !this.hasAudioReady();
    this.cleanBtn.disabled = this.busy || isRecording || !hasTranscript;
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
    if (code === "UNSUPPORTED") {
      this.callbacks.onNotify(dict.toastMicUnsupported, "error");
    } else if (code === "PERMISSION_DENIED") {
      this.callbacks.onNotify(dict.toastMicDenied, "error");
    } else {
      this.callbacks.onNotify(dict.toastMicFailed, "error");
    }
    this.updateRecordButtonLabel();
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

    if (this.recorder.isRecording()) {
      this.recorder.stop();
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      this.callbacks.onNotify(this.t().toastAudioTooLarge, "error");
      return;
    }

    this.recorder.clear();
    this.recordedChunks = [];
    this.clearUploadedFile();

    this.uploadedFile = file;
    this.uploadedPreviewUrl = URL.createObjectURL(file);
    this.audioPreview.src = this.uploadedPreviewUrl;
    this.audioPreview.hidden = false;

    this.selectedFileInfo.textContent = `${file.name} (${formatBytes(file.size)})`;
    this.selectedFileInfo.hidden = false;
    this.updateActionStates();
  }

  private promptInvalidPin(): void {
    this.callbacks.onNotify(this.t().toastInvalidPin, "error");
    this.pinInput.classList.add("input-error");
    this.pinInput.focus();
    window.setTimeout(() => {
      this.pinInput.classList.remove("input-error");
    }, 2400);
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

    if (response.status === 401) {
      throw new Error("INVALID_PIN");
    }
    if (response.status === 413) {
      throw new Error("FILE_TOO_LARGE");
    }
    if (response.status === 429) {
      throw new Error("RATE_LIMITED");
    }
    if (!response.ok) {
      throw new Error(data.error || "TRANSCRIBE_FAILED");
    }

    return { text: typeof data.text === "string" ? data.text.trim() : "" };
  }

  private async handleTranscribe(): Promise<void> {
    if (this.busy || !this.hasAudioReady()) return;

    const dict = this.t();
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
      const msg = error instanceof Error ? error.message : "";
      if (msg === "INVALID_PIN") {
        this.promptInvalidPin();
      } else if (msg === "FILE_TOO_LARGE") {
        this.callbacks.onNotify(dict.toastAudioTooLarge, "error");
      } else if (msg === "RATE_LIMITED") {
        this.callbacks.onNotify(dict.toastRateLimited, "error");
      } else {
        this.callbacks.onNotify(dict.toastTranscribeError, "error");
      }
    } finally {
      this.setBusy(false, "");
    }
  }

  private async handleCleanUp(sourceText?: string): Promise<void> {
    if (this.busy) return;

    const rawText = (sourceText ?? this.transcriptInput.value).trim();
    const dict = this.t();
    if (!rawText) {
      this.callbacks.onNotify(dict.toastEmptyTranscript, "error");
      return;
    }

    if (!this.pin.trim()) {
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
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        cleanedText?: string;
        provider?: CleanProvider;
        error?: string;
      };

      if (response.status === 401) {
        this.promptInvalidPin();
        return;
      }
      if (response.status === 429) {
        this.callbacks.onNotify(dict.toastRateLimited, "error");
        return;
      }
      if (!response.ok || typeof data.cleanedText !== "string") {
        this.callbacks.onNotify(dict.toastCleanError, "error");
        return;
      }

      this.pendingOriginal = rawText;
      this.pendingCleaned = data.cleanedText.trim();
      this.pendingProvider = data.provider === "groq" ? "groq" : "gemini";
      this.openDiffReview();
    } catch {
      this.callbacks.onNotify(dict.toastCleanError, "error");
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

  private bindEvents(): void {
    // PIN input
    this.pinInput.addEventListener("input", () => {
      this.pin = this.pinInput.value;
      this.pinInput.classList.remove("input-error");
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
