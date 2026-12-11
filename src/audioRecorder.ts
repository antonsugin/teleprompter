export interface RecordedChunk {
  blob: Blob;
  filename: string;
  mimeType: string;
  size: number;
}

export interface RecorderStatus {
  recording: boolean;
  elapsedMs: number;
  totalBytes: number;
  chunkCount: number;
  mimeType: string;
  previewUrl: string | null;
}

export interface AudioRecorderCallbacks {
  onStatusChange: (status: RecorderStatus) => void;
  onComplete: (chunks: RecordedChunk[], previewUrl: string | null) => void;
  onError: (code: "UNSUPPORTED" | "PERMISSION_DENIED" | "FAILED") => void;
}

const MIME_PROBE_ORDER = [
  "audio/mp4; codecs=mp4a.40.2",
  "audio/mp4",
  "audio/webm; codecs=opus",
  "audio/webm",
] as const;

const AUDIO_BITRATE_BPS = 32_000; // ~240 KB/min for mono voice
const MAX_CHUNK_BYTES = 3_500_000; // Safely under Vercel's 4.5 MB body limit
const MAX_CHUNK_DURATION_MS = 9 * 60 * 1000; // 9 minutes per chunk
const TIMESLICE_MS = 1000;

function extensionForMime(mimeType: string): string {
  const base = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (base === "audio/mp4" || base === "audio/m4a") return "m4a";
  if (base === "audio/ogg") return "ogg";
  if (base === "audio/mpeg") return "mp3";
  if (base === "audio/wav") return "wav";
  return "webm";
}

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return "";
  }
  for (const mime of MIME_PROBE_ORDER) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
}

export function isRecordingSupported(): boolean {
  return (
    typeof navigator !== "undefined" &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== "undefined"
  );
}

export class VoiceAudioRecorder {
  private readonly callbacks: AudioRecorderCallbacks;

  private stream: MediaStream | null = null;
  private activeRecorder: MediaRecorder | null = null;
  private activeMimeType = "";

  private currentSliceBlobs: Blob[] = [];
  private currentChunkBytes = 0;
  private currentChunkStartedAt = 0;

  private completedChunks: RecordedChunk[] = [];
  private completedBytes = 0;

  private recording = false;
  private rotating = false;
  private stopping = false;
  private recordingStartedAt = 0;
  private timerInterval: number | null = null;
  private previewUrl: string | null = null;

  constructor(callbacks: AudioRecorderCallbacks) {
    this.callbacks = callbacks;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public getChunks(): RecordedChunk[] {
    return [...this.completedChunks];
  }

  /**
   * MUST be invoked synchronously inside a user click/tap event handler (no prior await)
   * so iOS Safari preserves the user-gesture chain for microphone permission & MediaRecorder.
   */
  public start(): void {
    if (this.recording) return;

    if (!isRecordingSupported()) {
      this.callbacks.onError("UNSUPPORTED");
      return;
    }

    this.revokePreviewUrl();
    this.completedChunks = [];
    this.completedBytes = 0;
    this.currentSliceBlobs = [];
    this.currentChunkBytes = 0;
    this.stopping = false;
    this.rotating = false;

    const mimeType = pickSupportedMimeType();
    this.activeMimeType = mimeType;

    // Initiate getUserMedia synchronously inside the click handler
    const streamPromise = navigator.mediaDevices.getUserMedia({ audio: true });

    void streamPromise.then(
      (stream) => {
        if (this.stopping) {
          this.stopTracks(stream);
          return;
        }
        this.stream = stream;
        this.recording = true;
        this.recordingStartedAt = Date.now();
        this.startNewChunkRecorder();
        this.startTimer();
        this.emitStatus();
      },
      (err: unknown) => {
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          this.callbacks.onError("PERMISSION_DENIED");
        } else {
          this.callbacks.onError("FAILED");
        }
      }
    );
  }

  public stop(): void {
    if (!this.recording) {
      this.stopping = true;
      return;
    }

    this.stopping = true;
    this.clearTimer();

    if (this.activeRecorder && this.activeRecorder.state !== "inactive") {
      try {
        this.activeRecorder.stop();
      } catch {
        this.finalizeSession();
      }
    } else {
      this.finalizeSession();
    }
  }

  public clear(): void {
    if (this.recording) {
      this.stop();
    }
    this.revokePreviewUrl();
    this.completedChunks = [];
    this.completedBytes = 0;
    this.currentSliceBlobs = [];
    this.currentChunkBytes = 0;
    this.emitStatus();
  }

  public destroy(): void {
    this.clearTimer();
    this.stopping = true;
    if (this.activeRecorder && this.activeRecorder.state !== "inactive") {
      try {
        this.activeRecorder.stop();
      } catch {
        // Ignore
      }
    }
    if (this.stream) {
      this.stopTracks(this.stream);
      this.stream = null;
    }
    this.revokePreviewUrl();
  }

  private startNewChunkRecorder(): void {
    if (!this.stream) return;

    this.currentSliceBlobs = [];
    this.currentChunkBytes = 0;
    this.currentChunkStartedAt = Date.now();

    const options: MediaRecorderOptions = {
      audioBitsPerSecond: AUDIO_BITRATE_BPS,
    };
    if (this.activeMimeType) {
      options.mimeType = this.activeMimeType;
    }

    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(this.stream, options);
    } catch {
      recorder = new MediaRecorder(this.stream);
    }

    const effectiveMime = recorder.mimeType || this.activeMimeType || "audio/webm";
    this.activeMimeType = effectiveMime;
    this.activeRecorder = recorder;

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        this.currentSliceBlobs.push(event.data);
        this.currentChunkBytes += event.data.size;
        this.emitStatus();

        // Seamlessly rotate into a fresh standalone chunk before hitting 4 MB / 9 min
        if (
          !this.stopping &&
          !this.rotating &&
          (this.currentChunkBytes >= MAX_CHUNK_BYTES ||
            Date.now() - this.currentChunkStartedAt >= MAX_CHUNK_DURATION_MS)
        ) {
          this.rotateChunk();
        }
      }
    };

    recorder.onerror = () => {
      this.finalizeSession();
      this.callbacks.onError("FAILED");
    };

    recorder.onstop = () => {
      if (this.currentSliceBlobs.length > 0) {
        const mime = recorder.mimeType || this.activeMimeType || "audio/webm";
        const blob = new Blob(this.currentSliceBlobs, { type: mime });
        if (blob.size > 0) {
          const ext = extensionForMime(mime);
          const partIndex = this.completedChunks.length + 1;
          this.completedChunks.push({
            blob,
            filename: `voice-dump-part-${partIndex}.${ext}`,
            mimeType: mime,
            size: blob.size,
          });
          this.completedBytes += blob.size;
        }
      }

      this.currentSliceBlobs = [];
      this.currentChunkBytes = 0;

      if (this.rotating && !this.stopping && this.stream) {
        this.rotating = false;
        this.startNewChunkRecorder();
        this.emitStatus();
        return;
      }

      this.finalizeSession();
    };

    recorder.start(TIMESLICE_MS);
  }

  private rotateChunk(): void {
    if (!this.activeRecorder || this.activeRecorder.state === "inactive") return;
    this.rotating = true;
    try {
      this.activeRecorder.stop();
    } catch {
      this.rotating = false;
    }
  }

  private finalizeSession(): void {
    this.clearTimer();
    this.recording = false;
    this.rotating = false;
    this.activeRecorder = null;

    if (this.stream) {
      this.stopTracks(this.stream);
      this.stream = null;
    }

    this.revokePreviewUrl();
    if (this.completedChunks.length > 0) {
      // Preview the recorded clip (for single-chunk recordings, this is the entire take;
      // for multi-chunk takes, preview the latest chunk since separate containers cannot be raw-concatenated)
      const previewBlob = this.completedChunks[this.completedChunks.length - 1].blob;
      this.previewUrl = URL.createObjectURL(previewBlob);
    }

    this.emitStatus();
    this.callbacks.onComplete([...this.completedChunks], this.previewUrl);
  }

  private startTimer(): void {
    this.clearTimer();
    this.timerInterval = window.setInterval(() => {
      if (!this.recording) return;
      this.emitStatus();
      if (
        !this.stopping &&
        !this.rotating &&
        Date.now() - this.currentChunkStartedAt >= MAX_CHUNK_DURATION_MS
      ) {
        this.rotateChunk();
      }
    }, 500);
  }

  private clearTimer(): void {
    if (this.timerInterval !== null) {
      window.clearInterval(this.timerInterval);
      this.timerInterval = null;
    }
  }

  private stopTracks(stream: MediaStream): void {
    for (const track of stream.getTracks()) {
      track.stop();
    }
  }

  private revokePreviewUrl(): void {
    if (this.previewUrl) {
      URL.revokeObjectURL(this.previewUrl);
      this.previewUrl = null;
    }
  }

  private emitStatus(): void {
    this.callbacks.onStatusChange({
      recording: this.recording,
      elapsedMs: this.recording ? Date.now() - this.recordingStartedAt : 0,
      totalBytes: this.completedBytes + this.currentChunkBytes,
      chunkCount: this.completedChunks.length + (this.recording ? 1 : 0),
      mimeType: this.activeMimeType,
      previewUrl: this.previewUrl,
    });
  }
}
