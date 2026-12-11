export type PauseReason = "user" | "manual" | "end" | "rewind";

export interface ScrollMetricsSnapshot {
  activeBlockIndex: number;
  totalBlocks: number;
  progress: number; // 0..100
  pxPerSecond: number;
}

export interface ScrollEngineCallbacks {
  onPlaybackChange: (playing: boolean, countingDown: boolean, reason?: PauseReason) => void;
  onCountdownChange: (value: number | null) => void;
  onMetricsChange: (snapshot: ScrollMetricsSnapshot) => void;
}

interface BlockMetric {
  element: HTMLElement;
  top: number;
  bottom: number;
  center: number;
}

const COUNTDOWN_SECONDS = 3;
const COUNTDOWN_STEP_MS = 850;
const TOUCH_MOVE_PAUSE_THRESHOLD_PX = 6;
const EXTERNAL_SCROLL_DELTA_PX = 6;

export class ScrollEngine {
  private readonly reader: HTMLElement;
  private readonly content: HTMLElement;
  private readonly callbacks: ScrollEngineCallbacks;

  private wpm = 140;
  private guideOffset = 22; // percentage 15..50
  private countdownEnabled = true;
  private spokenWordCount = 0;

  private blocks: BlockMetric[] = [];
  private activeBlockIndex = -1;
  private pinnedBlockIndex: number | null = null;
  private maxScrollTop = 0;
  private contentHeight = 0;
  private guideOffsetPx = 0;
  private pxPerSecond = 40;

  // Sub-pixel float scroll position accumulator
  private scrollPos = 0;
  private lastAppliedScrollTop = 0;

  private playing = false;
  private countingDown = false;
  private presentationActive = false;

  private tickRaf: number | null = null;
  private lastFrameTime = 0;
  private scrollUiRaf: number | null = null;
  private metricsRaf: number | null = null;
  private countdownRaf: number | null = null;

  private isProgrammaticJump = false;
  private cancelJumpWatch: (() => void) | null = null;

  private touchStartY: number | null = null;
  private wakeLockSentinel: WakeLockSentinel | null = null;
  private readonly resizeObserver: ResizeObserver;

  constructor(
    reader: HTMLElement,
    content: HTMLElement,
    callbacks: ScrollEngineCallbacks
  ) {
    this.reader = reader;
    this.content = content;
    this.callbacks = callbacks;

    this.resizeObserver = new ResizeObserver(() => {
      this.scheduleMetricsRefresh();
    });
    this.resizeObserver.observe(this.reader);
    this.resizeObserver.observe(this.content);

    this.bindEvents();
  }

  public configure(options: {
    wpm?: number;
    guideOffset?: number;
    countdownEnabled?: boolean;
    spokenWordCount?: number;
  }): void {
    let needsMeasure = false;

    if (typeof options.wpm === "number") {
      this.wpm = options.wpm;
    }
    if (typeof options.guideOffset === "number" && options.guideOffset !== this.guideOffset) {
      this.guideOffset = options.guideOffset;
      needsMeasure = true;
    }
    if (typeof options.countdownEnabled === "boolean") {
      this.countdownEnabled = options.countdownEnabled;
    }
    if (typeof options.spokenWordCount === "number") {
      this.spokenWordCount = options.spokenWordCount;
    }

    if (needsMeasure) {
      this.scheduleMetricsRefresh();
    } else {
      this.recomputeVelocity();
      this.emitMetrics();
    }
  }

  public refreshContent(spokenWordCount: number): void {
    this.spokenWordCount = spokenWordCount;
    this.pinnedBlockIndex = null;
    this.measureMetrics();
  }

  public scheduleMetricsRefresh(): void {
    if (this.metricsRaf !== null) return;
    this.metricsRaf = requestAnimationFrame(() => {
      this.metricsRaf = null;
      this.measureMetrics();
    });
  }

  public measureMetrics(): void {
    const readerRect = this.reader.getBoundingClientRect();
    const contentRect = this.content.getBoundingClientRect();
    const currentScroll = this.reader.scrollTop;

    this.guideOffsetPx = readerRect.height * (this.guideOffset / 100);
    this.maxScrollTop = Math.max(0, this.reader.scrollHeight - this.reader.clientHeight);
    this.contentHeight = contentRect.height;

    const elements = Array.from(
      this.content.querySelectorAll<HTMLElement>(".script-block")
    );

    this.blocks = elements.map((element) => {
      const rect = element.getBoundingClientRect();
      const top = rect.top - readerRect.top + currentScroll;
      const bottom = top + rect.height;
      return {
        element,
        top,
        bottom,
        center: top + rect.height / 2,
      };
    });

    if (!this.playing && !this.isProgrammaticJump) {
      this.scrollPos = Math.min(this.maxScrollTop, Math.max(0, currentScroll));
      this.lastAppliedScrollTop = currentScroll;
    } else {
      this.scrollPos = Math.min(this.maxScrollTop, Math.max(0, this.scrollPos));
    }

    this.recomputeVelocity();
    this.syncActiveBlockClass(true);
    this.emitMetrics();
  }

  public isPlaying(): boolean {
    return this.playing;
  }

  public isCountingDown(): boolean {
    return this.countingDown;
  }

  public getActiveBlockIndex(): number {
    return this.activeBlockIndex;
  }

  public setPresentationActive(active: boolean): void {
    this.presentationActive = active;
    void this.syncWakeLock();
  }

  public togglePlay(): void {
    if (this.countingDown) {
      this.cancelCountdown("user");
      return;
    }
    if (this.playing) {
      this.pause("user");
    } else {
      this.play();
    }
  }

  public play(): void {
    if (this.playing || this.countingDown) return;
    if (this.blocks.length === 0) return;

    this.pinnedBlockIndex = null;
    this.cancelActiveJump();
    this.measureMetrics();

    // If user hits play while already at the end, start cleanly from the top
    if (this.maxScrollTop > 0 && this.reader.scrollTop >= this.maxScrollTop - 2) {
      this.reader.scrollTop = 0;
      this.scrollPos = 0;
      this.lastAppliedScrollTop = 0;
      this.syncActiveBlockClass(true);
      this.emitMetrics();
    }

    if (this.countdownEnabled) {
      this.startCountdown();
    } else {
      this.beginScrolling();
    }
  }

  public pause(reason: PauseReason = "user"): void {
    const wasCounting = this.countingDown;
    const wasPlaying = this.playing;

    if (wasCounting) {
      this.cancelCountdown(reason);
      return;
    }

    if (!wasPlaying) return;

    this.playing = false;
    if (this.tickRaf !== null) {
      cancelAnimationFrame(this.tickRaf);
      this.tickRaf = null;
    }

    this.scrollPos = this.reader.scrollTop;
    this.lastAppliedScrollTop = this.reader.scrollTop;
    void this.syncWakeLock();
    this.callbacks.onPlaybackChange(false, false, reason);
  }

  public rewind(): void {
    this.pinnedBlockIndex = null;
    if (this.countingDown) {
      this.cancelCountdown("rewind");
    } else if (this.playing) {
      this.pause("rewind");
    }
    this.smoothJumpTo(0, false);
  }

  public jumpToBlock(blockIndex: number): void {
    const metric = this.blocks[blockIndex];
    if (!metric) return;

    this.pinnedBlockIndex = null;
    const wasPlaying = this.playing;
    if (this.countingDown) {
      this.cancelCountdown("user");
    }

    // Pause ticking during smooth jump so auto-scroll never fights scrollTo
    if (wasPlaying && this.tickRaf !== null) {
      cancelAnimationFrame(this.tickRaf);
      this.tickRaf = null;
    }

    // Align the top of the target block right at the eye-line guide
    const targetTop = Math.max(
      0,
      Math.min(this.maxScrollTop, metric.top - this.guideOffsetPx)
    );
    this.smoothJumpTo(targetTop, wasPlaying);
  }

  /**
   * Select a specific stage block as the active target (e.g., user clicked a line on stage).
   * Pauses playback if active, highlights the clicked block immediately, and smoothly brings it to the eye-line.
   */
  public selectBlock(blockIndex: number): void {
    const metric = this.blocks[blockIndex];
    if (!metric) return;

    if (this.countingDown) {
      this.cancelCountdown("user");
    } else if (this.playing) {
      this.pause("user");
    }

    this.pinnedBlockIndex = blockIndex;
    this.applyActiveBlockIndex(blockIndex, true);
    this.emitMetrics();

    const targetTop = Math.max(
      0,
      Math.min(this.maxScrollTop, metric.top - this.guideOffsetPx)
    );
    this.smoothJumpTo(targetTop, false);
  }

  public destroy(): void {
    this.pause("user");
    this.cancelActiveJump();
    this.resizeObserver.disconnect();
    if (this.scrollUiRaf !== null) cancelAnimationFrame(this.scrollUiRaf);
    if (this.metricsRaf !== null) cancelAnimationFrame(this.metricsRaf);
    this.presentationActive = false;
    void this.releaseWakeLock();
    document.removeEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private recomputeVelocity(): void {
    if (this.spokenWordCount > 0 && this.contentHeight > 0) {
      const durationSeconds = (this.spokenWordCount / Math.max(1, this.wpm)) * 60;
      this.pxPerSecond = this.contentHeight / durationSeconds;
    } else {
      this.pxPerSecond = Math.max(12, this.wpm * 0.35);
    }
  }

  private startCountdown(): void {
    this.countingDown = true;
    void this.syncWakeLock();
    this.callbacks.onPlaybackChange(false, true);

    const startTime = performance.now();
    let lastDigit = COUNTDOWN_SECONDS;
    this.callbacks.onCountdownChange(lastDigit);

    const step = (now: number) => {
      if (!this.countingDown) return;
      const elapsed = now - startTime;
      const remainingSteps = COUNTDOWN_SECONDS - Math.floor(elapsed / COUNTDOWN_STEP_MS);

      if (remainingSteps <= 0) {
        this.countingDown = false;
        this.countdownRaf = null;
        this.callbacks.onCountdownChange(null);
        this.beginScrolling();
        return;
      }

      if (remainingSteps !== lastDigit) {
        lastDigit = remainingSteps;
        this.callbacks.onCountdownChange(remainingSteps);
      }

      this.countdownRaf = requestAnimationFrame(step);
    };

    this.countdownRaf = requestAnimationFrame(step);
  }

  private cancelCountdown(reason: PauseReason): void {
    if (!this.countingDown) return;
    this.countingDown = false;
    if (this.countdownRaf !== null) {
      cancelAnimationFrame(this.countdownRaf);
      this.countdownRaf = null;
    }
    this.callbacks.onCountdownChange(null);
    void this.syncWakeLock();
    this.callbacks.onPlaybackChange(false, false, reason);
  }

  private beginScrolling(): void {
    this.playing = true;
    this.scrollPos = this.reader.scrollTop;
    this.lastAppliedScrollTop = this.reader.scrollTop;
    this.lastFrameTime = performance.now();
    void this.syncWakeLock();
    this.callbacks.onPlaybackChange(true, false);
    this.tickRaf = requestAnimationFrame(this.tick);
  }

  private readonly tick = (now: number): void => {
    if (!this.playing) return;

    const dt = Math.min(0.08, Math.max(0, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;

    this.scrollPos = Math.min(
      this.maxScrollTop,
      this.scrollPos + this.pxPerSecond * dt
    );

    this.reader.scrollTop = this.scrollPos;
    this.lastAppliedScrollTop = this.reader.scrollTop;

    this.syncActiveBlockClass(false);
    this.emitMetrics();

    if (this.scrollPos >= this.maxScrollTop - 0.5 || this.maxScrollTop <= 0) {
      this.pause("end");
      return;
    }

    this.tickRaf = requestAnimationFrame(this.tick);
  };

  private smoothJumpTo(targetTop: number, resumeAfter: boolean): void {
    this.cancelActiveJump();
    this.isProgrammaticJump = true;

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    const finalize = () => {
      if (!this.isProgrammaticJump) return;
      this.cancelJumpWatch?.();
      this.cancelJumpWatch = null;
      this.isProgrammaticJump = false;

      this.scrollPos = this.reader.scrollTop;
      this.lastAppliedScrollTop = this.reader.scrollTop;
      this.syncActiveBlockClass(true);
      this.emitMetrics();

      if (resumeAfter && this.playing) {
        this.lastFrameTime = performance.now();
        this.tickRaf = requestAnimationFrame(this.tick);
      }
    };

    if (prefersReducedMotion || Math.abs(this.reader.scrollTop - targetTop) < 1) {
      this.reader.scrollTop = targetTop;
      this.scrollPos = targetTop;
      this.lastAppliedScrollTop = this.reader.scrollTop;
      finalize();
      return;
    }

    let rafId: number | null = null;
    let lastObservedTop = this.reader.scrollTop;
    let stableFrames = 0;
    const startTime = performance.now();

    const onScrollEnd = () => {
      finalize();
    };

    const cleanup = () => {
      this.reader.removeEventListener("scrollend", onScrollEnd);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    this.cancelJumpWatch = cleanup;
    this.reader.addEventListener("scrollend", onScrollEnd, { once: true });

    const watchStabilize = (now: number) => {
      if (!this.isProgrammaticJump) return;
      const current = this.reader.scrollTop;
      this.syncActiveBlockClass(false);
      this.emitMetrics();

      if (Math.abs(current - lastObservedTop) < 0.5) {
        stableFrames += 1;
      } else {
        stableFrames = 0;
        lastObservedTop = current;
      }

      if (
        (stableFrames >= 4 && Math.abs(current - targetTop) < 2) ||
        stableFrames >= 8 ||
        now - startTime > 1200
      ) {
        finalize();
        return;
      }

      rafId = requestAnimationFrame(watchStabilize);
    };

    this.reader.scrollTo({ top: targetTop, behavior: "smooth" });
    rafId = requestAnimationFrame(watchStabilize);
  }

  private cancelActiveJump(): void {
    if (this.cancelJumpWatch) {
      this.cancelJumpWatch();
      this.cancelJumpWatch = null;
    }
    this.isProgrammaticJump = false;
  }

  private applyActiveBlockIndex(best: number, forceReset: boolean): void {
    if (forceReset) {
      for (let i = 0; i < this.blocks.length; i += 1) {
        const el = this.blocks[i].element;
        el.classList.toggle("active", i === best);
        el.classList.toggle("past", i < best);
      }
      this.activeBlockIndex = best;
      return;
    }

    const prev = this.activeBlockIndex;
    if (best === prev) return;

    if (prev >= 0 && prev < this.blocks.length) {
      this.blocks[prev].element.classList.remove("active");
      if (best > prev) {
        for (let i = prev; i < best; i += 1) {
          this.blocks[i].element.classList.add("past");
        }
      } else {
        for (let i = best; i < prev; i += 1) {
          this.blocks[i].element.classList.remove("past");
        }
      }
    } else {
      for (let i = 0; i < best; i += 1) {
        this.blocks[i].element.classList.add("past");
      }
    }

    this.blocks[best].element.classList.add("active");
    this.activeBlockIndex = best;
  }

  private syncActiveBlockClass(forceReset: boolean): void {
    if (this.blocks.length === 0) {
      this.activeBlockIndex = -1;
      return;
    }

    if (
      this.pinnedBlockIndex !== null &&
      this.pinnedBlockIndex >= 0 &&
      this.pinnedBlockIndex < this.blocks.length
    ) {
      this.applyActiveBlockIndex(this.pinnedBlockIndex, forceReset);
      return;
    }

    const targetY = this.reader.scrollTop + this.guideOffsetPx;

    // Binary search for block closest to guide line
    let low = 0;
    let high = this.blocks.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (this.blocks[mid].center < targetY) {
        low = mid + 1;
      } else {
        high = mid;
      }
    }

    let best = low;
    if (low > 0) {
      const prevDist = Math.abs(targetY - this.blocks[low - 1].center);
      const currDist = Math.abs(this.blocks[low].center - targetY);
      if (prevDist < currDist) best = low - 1;
    }

    this.applyActiveBlockIndex(best, forceReset);
  }

  private emitMetrics(): void {
    const progress =
      this.maxScrollTop > 0
        ? Math.min(100, Math.max(0, (this.reader.scrollTop / this.maxScrollTop) * 100))
        : 0;

    this.callbacks.onMetricsChange({
      activeBlockIndex: this.activeBlockIndex,
      totalBlocks: this.blocks.length,
      progress,
      pxPerSecond: this.pxPerSecond,
    });
  }

  private bindEvents(): void {
    // Pause on wheel / trackpad manual scroll
    this.reader.addEventListener(
      "wheel",
      () => {
        this.pinnedBlockIndex = null;
        if (this.isProgrammaticJump) {
          this.cancelActiveJump();
        }
        if (this.playing || this.countingDown) {
          this.pause("manual");
        }
      },
      { passive: true }
    );

    // Pause on touch scroll (only once finger moves beyond tap threshold so iPhone taps still work)
    this.reader.addEventListener(
      "touchstart",
      (event) => {
        if (event.touches.length === 1) {
          this.touchStartY = event.touches[0].clientY;
        }
      },
      { passive: true }
    );

    this.reader.addEventListener(
      "touchmove",
      (event) => {
        if (this.touchStartY === null || event.touches.length !== 1) return;
        const dy = Math.abs(event.touches[0].clientY - this.touchStartY);
        if (dy > TOUCH_MOVE_PAUSE_THRESHOLD_PX) {
          this.pinnedBlockIndex = null;
          if (this.isProgrammaticJump) {
            this.cancelActiveJump();
          }
          if (this.playing || this.countingDown) {
            this.pause("manual");
          }
        }
      },
      { passive: true }
    );

    this.reader.addEventListener(
      "touchend",
      () => {
        this.touchStartY = null;
      },
      { passive: true }
    );

    // Pause if user grabs the scrollbar thumb directly
    this.reader.addEventListener(
      "pointerdown",
      (event) => {
        const rect = this.reader.getBoundingClientRect();
        const isScrollbar = event.clientX > rect.left + this.reader.clientWidth;
        if (isScrollbar && (this.playing || this.countingDown)) {
          this.pause("manual");
        }
      },
      { passive: true }
    );

    // Keep accumulator and UI synced on any scroll event
    this.reader.addEventListener(
      "scroll",
      () => {
        if (this.playing && !this.isProgrammaticJump) {
          if (Math.abs(this.reader.scrollTop - this.lastAppliedScrollTop) > EXTERNAL_SCROLL_DELTA_PX) {
            this.pause("manual");
          }
        } else if (!this.isProgrammaticJump) {
          this.scrollPos = this.reader.scrollTop;
          this.lastAppliedScrollTop = this.reader.scrollTop;
        }

        if (this.scrollUiRaf !== null) return;
        this.scrollUiRaf = requestAnimationFrame(() => {
          this.scrollUiRaf = null;
          this.syncActiveBlockClass(false);
          this.emitMetrics();
        });
      },
      { passive: true }
    );

    document.addEventListener("visibilitychange", this.handleVisibilityChange);
  }

  private readonly handleVisibilityChange = (): void => {
    if (document.visibilityState === "visible") {
      void this.syncWakeLock();
    }
  };

  private async syncWakeLock(): Promise<void> {
    const shouldLock = this.playing || this.countingDown || this.presentationActive;
    if (shouldLock) {
      await this.acquireWakeLock();
    } else {
      await this.releaseWakeLock();
    }
  }

  private async acquireWakeLock(): Promise<void> {
    if (this.wakeLockSentinel) return;
    if (typeof navigator === "undefined" || !("wakeLock" in navigator) || !navigator.wakeLock) {
      return;
    }
    try {
      const sentinel = await navigator.wakeLock.request("screen");
      this.wakeLockSentinel = sentinel;
      sentinel.addEventListener("release", () => {
        if (this.wakeLockSentinel === sentinel) {
          this.wakeLockSentinel = null;
        }
      });
    } catch {
      // Silently ignore (e.g. Low Power Mode, unsupported context, background tab)
    }
  }

  private async releaseWakeLock(): Promise<void> {
    if (!this.wakeLockSentinel) return;
    const sentinel = this.wakeLockSentinel;
    this.wakeLockSentinel = null;
    try {
      await sentinel.release();
    } catch {
      // Ignore release errors
    }
  }
}
