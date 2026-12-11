import { getDictionary, type Dictionary, type Lang } from "./i18n";
import {
  calculateEtaSeconds,
  decodeTextFile,
  formatEta,
  isCaptionFilename,
  parseCaptions,
  parseScript,
  slugifyFilename,
  type InlineToken,
  type ParsedScript,
} from "./scriptParser";
import { ScrollEngine, type PauseReason } from "./scrollEngine";
import {
  deleteScript,
  isIndexedDbUnavailable,
  listScripts,
  loadDraft,
  loadSettings,
  restoreScript,
  saveDraft,
  saveSettings,
  ScriptUndoStack,
  SETTING_LIMITS,
  upsertScript,
  type AppSettings,
  type DraftState,
  type SavedScript,
  type Theme,
} from "./state";
import { VoicePanel } from "./voicePanel";

const LIVE_SYNC_DEBOUNCE_MS = 180;
const UNDO_TOAST_MS = 5000;
const SCRIPT_UNDO_TOAST_MS = 10000;
const STANDARD_TOAST_MS = 3000;
const WPM_STEP = 5;

interface ToastOptions {
  kind?: "info" | "success" | "error";
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

function requireEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

export class TeleprompterUI {
  private settings: AppSettings;
  private draft: DraftState;
  private parsed: ParsedScript;
  private savedScripts: SavedScript[] = [];
  private presentationMode = false;
  private readonly supportsNativeFullscreen: boolean;

  private draftDebounceTimer: number | null = null;
  private hudAwakeTimer: number | null = null;
  private presFeedbackTimer: number | null = null;
  private activeToastTimer: number | null = null;

  // Touch tap tracking in Presentation Mode
  private tapPointerStart: { x: number; y: number; time: number } | null = null;

  private readonly engine: ScrollEngine;
  private readonly voicePanel: VoicePanel;
  private readonly scriptUndo = new ScriptUndoStack();
  private scriptSelection: { start: number; end: number } | null = null;
  private pendingReplaceText: string | null = null;

  // DOM References
  private readonly shell = requireEl<HTMLElement>("shell");
  private readonly sidebar = requireEl<HTMLElement>("sidebar");
  private readonly textDropzone = requireEl<HTMLLabelElement>("textDropzone");
  private readonly textFile = requireEl<HTMLInputElement>("textFile");
  private readonly scriptInput = requireEl<HTMLTextAreaElement>("scriptInput");
  private readonly insertSectionBtn = requireEl<HTMLButtonElement>("insertSectionBtn");
  private readonly undoScriptBtn = requireEl<HTMLButtonElement>("undoScriptBtn");
  private readonly clearTextBtn = requireEl<HTMLButtonElement>("clearText");

  private readonly speedInput = requireEl<HTMLInputElement>("speedInput");
  private readonly speedValue = requireEl<HTMLElement>("speedValue");
  private readonly fontSizeInput = requireEl<HTMLInputElement>("fontSizeInput");
  private readonly fontValue = requireEl<HTMLElement>("fontValue");
  private readonly readingWidthInput = requireEl<HTMLInputElement>("readingWidthInput");
  private readonly readingWidthValue = requireEl<HTMLElement>("readingWidthValue");
  private readonly guideOffsetInput = requireEl<HTMLInputElement>("guideOffsetInput");
  private readonly guideOffsetValue = requireEl<HTMLElement>("guideOffsetValue");
  private readonly darkThemeBtn = requireEl<HTMLButtonElement>("darkThemeBtn");
  private readonly lightThemeBtn = requireEl<HTMLButtonElement>("lightThemeBtn");
  private readonly themeSegmented = requireEl<HTMLElement>("themeSegmented");
  private readonly countdownToggle = requireEl<HTMLInputElement>("countdownToggle");
  private readonly focusModeToggle = requireEl<HTMLInputElement>("focusModeToggle");
  private readonly presentSidebarBtn = requireEl<HTMLButtonElement>("presentSidebarBtn");
  private readonly fullscreenBtn = requireEl<HTMLButtonElement>("fullscreenBtn");

  private readonly sectionSelect = requireEl<HTMLSelectElement>("sectionSelect");
  private readonly noHeadingsHint = requireEl<HTMLElement>("noHeadingsHint");
  private readonly scriptNameInput = requireEl<HTMLInputElement>("scriptNameInput");
  private readonly saveScriptBtn = requireEl<HTMLButtonElement>("saveScriptBtn");
  private readonly exportScriptBtn = requireEl<HTMLButtonElement>("exportScriptBtn");
  private readonly savedScriptsEl = requireEl<HTMLElement>("savedScripts");

  private readonly playBtn = requireEl<HTMLButtonElement>("playBtn");
  private readonly rewindBtn = requireEl<HTMLButtonElement>("rewindBtn");
  private readonly prevSectionBtn = requireEl<HTMLButtonElement>("prevSectionBtn");
  private readonly nextSectionBtn = requireEl<HTMLButtonElement>("nextSectionBtn");
  private readonly topbarWpm = requireEl<HTMLElement>("topbarWpm");
  private readonly progressBar = requireEl<HTMLElement>("progressBar");
  private readonly progressPercent = requireEl<HTMLElement>("progressPercent");
  private readonly presentTopBtn = requireEl<HTMLButtonElement>("presentTopBtn");
  private readonly langEnBtn = requireEl<HTMLButtonElement>("langEnBtn");
  private readonly langRuBtn = requireEl<HTMLButtonElement>("langRuBtn");
  private readonly shortcutsBtn = requireEl<HTMLButtonElement>("shortcutsBtn");

  private readonly reader = requireEl<HTMLElement>("reader");
  private readonly content = requireEl<HTMLElement>("content");
  private readonly exitPresentBtn = requireEl<HTMLButtonElement>("exitPresentBtn");
  private readonly presHud = requireEl<HTMLElement>("presHud");
  private readonly presFeedback = requireEl<HTMLElement>("presFeedback");
  private readonly hudPlayBtn = requireEl<HTMLButtonElement>("hudPlayBtn");
  private readonly hudRewindBtn = requireEl<HTMLButtonElement>("hudRewindBtn");
  private readonly hudSpeedDownBtn = requireEl<HTMLButtonElement>("hudSpeedDownBtn");
  private readonly hudSpeedUpBtn = requireEl<HTMLButtonElement>("hudSpeedUpBtn");
  private readonly hudWpmValue = requireEl<HTMLElement>("hudWpmValue");
  private readonly hudProgress = requireEl<HTMLElement>("hudProgress");

  private readonly countdownOverlay = requireEl<HTMLElement>("countdownOverlay");
  private readonly countdownDigit = requireEl<HTMLElement>("countdownDigit");

  private readonly lineStatus = requireEl<HTMLElement>("lineStatus");
  private readonly wordCount = requireEl<HTMLElement>("wordCount");
  private readonly readingTime = requireEl<HTMLElement>("readingTime");

  private readonly shortcutsModal = requireEl<HTMLElement>("shortcutsModal");
  private readonly closeShortcutsBtn = requireEl<HTMLButtonElement>("closeShortcutsBtn");
  private readonly confirmReplaceModal = requireEl<HTMLElement>("confirmReplaceModal");
  private readonly confirmReplaceCloseBtn = requireEl<HTMLButtonElement>("confirmReplaceCloseBtn");
  private readonly confirmReplaceCancelBtn = requireEl<HTMLButtonElement>("confirmReplaceCancelBtn");
  private readonly confirmReplaceProceedBtn = requireEl<HTMLButtonElement>("confirmReplaceProceedBtn");
  private readonly toastRegion = requireEl<HTMLElement>("toastRegion");

  constructor() {
    this.settings = loadSettings();
    this.draft = loadDraft(this.settings.lang);
    this.parsed = parseScript(this.draft.text, this.t().sectionStart);

    // Feature-detect native Fullscreen API; hide on iPhone Safari and unsupported browsers
    this.supportsNativeFullscreen = Boolean(
      document.fullscreenEnabled &&
        typeof document.documentElement.requestFullscreen === "function"
    );

    this.engine = new ScrollEngine(this.reader, this.content, {
      onPlaybackChange: (playing, countingDown, reason) =>
        this.handlePlaybackChange(playing, countingDown, reason),
      onCountdownChange: (digit) => this.handleCountdownChange(digit),
      onMetricsChange: (snapshot) => this.handleMetricsChange(snapshot),
    });

    this.voicePanel = new VoicePanel({
      getLang: () => this.settings.lang,
      onSendToTeleprompter: (text, mode) => this.applyVoiceScriptToStage(text, mode),
      onNotify: (message, kind) => this.showToast(message, { kind }),
    });
  }

  public async init(): Promise<void> {
    this.fullscreenBtn.hidden = !this.supportsNativeFullscreen;

    this.applyTheme(this.settings.theme);
    this.applyLanguage();
    this.syncControlsFromSettings();

    this.scriptInput.value = this.draft.text;
    this.scriptNameInput.value = this.draft.title;

    this.engine.configure({
      wpm: this.settings.wpm,
      guideOffset: this.settings.guideOffset,
      countdownEnabled: this.settings.countdownEnabled,
      spokenWordCount: this.parsed.spokenWordCount,
    });

    this.renderStage();
    this.updateUndoButton();
    this.voicePanel.init();
    this.bindEvents();

    this.savedScripts = await listScripts();
    this.renderSavedScripts();

    if (isIndexedDbUnavailable()) {
      this.showToast(this.t().toastStorageFallback, { kind: "info" });
    }
  }

  private t(): Dictionary {
    return getDictionary(this.settings.lang);
  }

  private applyLanguage(): void {
    const dict = this.t();
    document.documentElement.lang = this.settings.lang;
    document.title = dict.appTitle;

    // Update all static [data-i18n] elements via textContent
    document.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
      const key = el.dataset.i18n as keyof Dictionary | undefined;
      if (!key) return;
      const value = dict[key];
      if (typeof value === "string") {
        el.textContent = value;
      }
    });

    // Update placeholders, aria-labels, and titles
    this.sidebar.setAttribute("aria-label", dict.sidebarAria);
    this.reader.setAttribute("aria-label", dict.readerAria);
    this.scriptInput.placeholder = dict.scriptPlaceholder;
    this.scriptInput.setAttribute("aria-label", dict.scriptAria);
    this.insertSectionBtn.title = dict.addSectionTitle;
    this.undoScriptBtn.title = dict.undoScriptTitle;
    this.clearTextBtn.title = dict.clearTitle;
    this.confirmReplaceCloseBtn.setAttribute("aria-label", dict.shortcutsClose);
    this.themeSegmented.setAttribute("aria-label", dict.themeAria);
    this.sectionSelect.setAttribute("aria-label", dict.sectionSelectAria);
    this.scriptNameInput.placeholder = dict.scriptNamePlaceholder;
    this.scriptNameInput.setAttribute("aria-label", dict.scriptNameAria);
    this.rewindBtn.title = dict.rewindTitle;
    this.rewindBtn.setAttribute("aria-label", dict.rewindTitle);
    this.hudRewindBtn.title = dict.rewindTitle;
    this.hudRewindBtn.setAttribute("aria-label", dict.rewindTitle);
    this.prevSectionBtn.title = dict.prevSectionTitle;
    this.prevSectionBtn.setAttribute("aria-label", dict.prevSectionTitle);
    this.nextSectionBtn.title = dict.nextSectionTitle;
    this.nextSectionBtn.setAttribute("aria-label", dict.nextSectionTitle);
    this.shortcutsBtn.title = dict.shortcutsBtnTitle;
    this.shortcutsBtn.setAttribute("aria-label", dict.shortcutsBtnTitle);
    this.closeShortcutsBtn.setAttribute("aria-label", dict.shortcutsClose);
    this.hudSpeedDownBtn.title = dict.hudSpeedDownTitle;
    this.hudSpeedDownBtn.setAttribute("aria-label", dict.hudSpeedDownTitle);
    this.hudSpeedUpBtn.title = dict.hudSpeedUpTitle;
    this.hudSpeedUpBtn.setAttribute("aria-label", dict.hudSpeedUpTitle);

    this.langEnBtn.classList.toggle("active", this.settings.lang === "en");
    this.langRuBtn.classList.toggle("active", this.settings.lang === "ru");
    this.langEnBtn.setAttribute("aria-pressed", String(this.settings.lang === "en"));
    this.langRuBtn.setAttribute("aria-pressed", String(this.settings.lang === "ru"));

    this.updatePlaybackButtons();
    this.updateFullscreenButtonLabel();
    this.updateSpeedDisplays();
    this.updateWordAndEtaDisplays();
    this.voicePanel.updateLanguage();
  }

  private setLanguage(lang: Lang): void {
    if (this.settings.lang === lang) return;
    this.settings.lang = lang;
    saveSettings(this.settings);

    // If the user hasn't edited the default sample yet, swap to the matching language sample
    if (this.draft.isSample) {
      const dict = getDictionary(lang);
      this.draft = {
        title: dict.sampleTitle,
        text: dict.sampleScript,
        updatedAt: Date.now(),
        isSample: true,
      };
      this.scriptInput.value = this.draft.text;
      this.scriptNameInput.value = this.draft.title;
      saveDraft(this.draft);
    }

    this.applyLanguage();
    this.renderStage();
    this.renderSavedScripts();
  }

  private applyTheme(theme: Theme): void {
    this.settings.theme = theme;
    document.documentElement.dataset.theme = theme;

    const themeColorMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    if (themeColorMeta) {
      themeColorMeta.content = theme === "light" ? "#f7f8f9" : "#0b0d10";
    }

    this.darkThemeBtn.classList.toggle("active", theme === "dark");
    this.lightThemeBtn.classList.toggle("active", theme === "light");
    this.darkThemeBtn.setAttribute("aria-pressed", String(theme === "dark"));
    this.lightThemeBtn.setAttribute("aria-pressed", String(theme === "light"));
  }

  private syncControlsFromSettings(): void {
    const root = document.documentElement;
    root.style.setProperty("--reader-size", `${this.settings.fontSize}px`);
    root.style.setProperty("--reader-width", `${this.settings.readingWidth}%`);
    root.style.setProperty("--guide-offset", String(this.settings.guideOffset));

    this.speedInput.value = String(this.settings.wpm);
    this.fontSizeInput.value = String(this.settings.fontSize);
    this.readingWidthInput.value = String(this.settings.readingWidth);
    this.guideOffsetInput.value = String(this.settings.guideOffset);

    this.fontValue.textContent = `${this.settings.fontSize}px`;
    this.readingWidthValue.textContent = `${this.settings.readingWidth}%`;
    this.guideOffsetValue.textContent = `${this.settings.guideOffset}%`;

    this.countdownToggle.checked = this.settings.countdownEnabled;
    this.focusModeToggle.checked = this.settings.focusMode;
    this.reader.classList.toggle("focus-mode", this.settings.focusMode);

    this.updateSpeedDisplays();
    this.updateWordAndEtaDisplays();
  }

  private updateSpeedDisplays(): void {
    const label = `${this.settings.wpm} ${this.t().wpmUnit}`;
    this.speedValue.textContent = label;
    this.topbarWpm.textContent = label;
    this.hudWpmValue.textContent = label;
  }

  private updateWordAndEtaDisplays(): void {
    const dict = this.t();
    const spoken = this.parsed.spokenWordCount;
    const etaSeconds = calculateEtaSeconds(spoken, this.settings.wpm);
    this.wordCount.textContent = dict.wordsCount(spoken);
    this.readingTime.textContent = dict.etaLabel(
      formatEta(etaSeconds, this.settings.lang)
    );
  }

  private updatePlaybackButtons(): void {
    const dict = this.t();
    let label = dict.playBtn;
    if (this.engine.isCountingDown()) {
      label = dict.cancelCountdownBtn;
    } else if (this.engine.isPlaying()) {
      label = dict.pauseBtn;
    }
    this.playBtn.textContent = label;
    this.hudPlayBtn.textContent = label;
    this.shell.classList.toggle("is-playing", this.engine.isPlaying());
  }

  private updateFullscreenButtonLabel(): void {
    if (!this.supportsNativeFullscreen) return;
    const dict = this.t();
    this.fullscreenBtn.textContent = document.fullscreenElement
      ? dict.exitFullscreenBtn
      : dict.fullscreenBtn;
  }

  private renderStage(): void {
    this.parsed = parseScript(this.draft.text, this.t().sectionStart);

    // Clear content cleanly without innerHTML
    this.content.replaceChildren();

    if (this.parsed.blocks.length === 0) {
      const emptyEl = document.createElement("div");
      emptyEl.className = "empty";
      emptyEl.textContent = this.t().emptyStage;
      this.content.append(emptyEl);
    } else {
      const fragment = document.createDocumentFragment();
      this.parsed.blocks.forEach((block, index) => {
        if (block.type === "heading") {
          const headingEl = document.createElement("div");
          headingEl.className = `script-block heading level-${block.level}`;
          headingEl.dataset.index = String(index);
          headingEl.textContent = block.text;
          fragment.append(headingEl);
          return;
        }

        const blockEl = document.createElement("div");
        blockEl.className =
          block.type === "bullet" ? "script-block bullet" : "script-block paragraph";
        blockEl.dataset.index = String(index);
        this.appendInlineTokens(blockEl, block.tokens);
        fragment.append(blockEl);
      });
      this.content.append(fragment);
    }

    this.renderSections();
    this.updateWordAndEtaDisplays();
    this.engine.refreshContent(this.parsed.spokenWordCount);
  }

  private appendInlineTokens(container: HTMLElement, tokens: InlineToken[]): void {
    for (const token of tokens) {
      if (token.type === "text") {
        container.append(document.createTextNode(token.text));
      } else if (token.type === "bold") {
        const strong = document.createElement("strong");
        strong.textContent = token.text;
        container.append(strong);
      } else if (token.type === "italic") {
        const em = document.createElement("em");
        em.textContent = token.text;
        container.append(em);
      } else if (token.type === "direction") {
        const pill = document.createElement("span");
        pill.className = "stage-direction";
        pill.textContent = token.text;
        container.append(pill);
      }
    }
  }

  private renderSections(): void {
    this.sectionSelect.replaceChildren();
    let hasExplicitHeadings = false;

    for (const section of this.parsed.sections) {
      if (section.level > 0) hasExplicitHeadings = true;
      const option = document.createElement("option");
      option.value = String(section.blockIndex);
      const prefix = section.level >= 2 ? "  ".repeat(section.level - 1) + "↳ " : "";
      option.textContent = `${prefix}${section.title}`;
      this.sectionSelect.append(option);
    }

    this.noHeadingsHint.hidden = hasExplicitHeadings;
  }

  private renderSavedScripts(): void {
    this.savedScriptsEl.replaceChildren();

    if (this.savedScripts.length === 0) {
      const empty = document.createElement("div");
      empty.className = "status";
      empty.textContent = this.t().emptyLibrary;
      this.savedScriptsEl.append(empty);
      return;
    }

    const locale = this.settings.lang === "ru" ? "ru-RU" : "en-US";
    const fragment = document.createDocumentFragment();

    for (const script of this.savedScripts) {
      const item = document.createElement("div");
      item.className = "script-item";

      const loadBtn = document.createElement("button");
      loadBtn.type = "button";
      loadBtn.className = "load-script";
      loadBtn.dataset.id = script.id;

      const titleEl = document.createElement("strong");
      titleEl.textContent = script.name;

      const dateEl = document.createElement("small");
      dateEl.textContent = new Date(script.updatedAt).toLocaleString(locale, {
        dateStyle: "medium",
        timeStyle: "short",
      });

      loadBtn.append(titleEl, dateEl);

      const deleteBtn = document.createElement("button");
      deleteBtn.type = "button";
      deleteBtn.className = "tool-button danger delete-script";
      deleteBtn.dataset.id = script.id;
      const delLabel = this.t().deleteScriptLabel(script.name);
      deleteBtn.title = delLabel;
      deleteBtn.setAttribute("aria-label", delLabel);
      deleteBtn.textContent = "×";

      item.append(loadBtn, deleteBtn);
      fragment.append(item);
    }

    this.savedScriptsEl.append(fragment);
  }

  private handlePlaybackChange(
    _playing: boolean,
    _countingDown: boolean,
    reason?: PauseReason
  ): void {
    this.updatePlaybackButtons();

    if (reason === "end") {
      this.showToast(this.t().toastEndOfScript, { kind: "info" });
    } else if (reason === "manual") {
      this.showToast(this.t().toastManualPause, { kind: "info", durationMs: 1800 });
    }
  }

  private handleCountdownChange(digit: number | null): void {
    if (digit === null) {
      this.countdownOverlay.hidden = true;
    } else {
      this.countdownDigit.textContent = String(digit);
      this.countdownOverlay.hidden = false;
    }
    this.updatePlaybackButtons();
  }

  private handleMetricsChange(snapshot: {
    activeBlockIndex: number;
    totalBlocks: number;
    progress: number;
  }): void {
    const pct = Math.round(snapshot.progress);
    this.progressBar.style.width = `${snapshot.progress.toFixed(1)}%`;
    this.progressPercent.textContent = `${pct}%`;
    this.hudProgress.textContent = `${pct}%`;

    if (snapshot.totalBlocks === 0 || snapshot.activeBlockIndex < 0) {
      this.lineStatus.textContent = this.t().noLinesStatus;
      this.voicePanel.setActiveLine(null);
      return;
    }

    const activeLineNum = snapshot.activeBlockIndex + 1;
    this.lineStatus.textContent = this.t().lineStatus(
      activeLineNum,
      snapshot.totalBlocks
    );
    this.voicePanel.setActiveLine(activeLineNum);

    // Highlight matching section in select dropdown
    let matchedSectionValue: string | null = null;
    for (const section of this.parsed.sections) {
      if (section.blockIndex <= snapshot.activeBlockIndex) {
        matchedSectionValue = String(section.blockIndex);
      } else {
        break;
      }
    }
    if (matchedSectionValue !== null && this.sectionSelect.value !== matchedSectionValue) {
      this.sectionSelect.value = matchedSectionValue;
    }
  }

  private setWpm(nextWpm: number, showPresFeedback = false): void {
    const clamped = Math.min(
      SETTING_LIMITS.wpm.max,
      Math.max(SETTING_LIMITS.wpm.min, Math.round(nextWpm))
    );
    if (clamped === this.settings.wpm && !showPresFeedback) return;

    this.settings.wpm = clamped;
    this.speedInput.value = String(clamped);
    saveSettings(this.settings);

    this.engine.configure({ wpm: clamped });
    this.updateSpeedDisplays();
    this.updateWordAndEtaDisplays();

    if (showPresFeedback && this.presentationMode) {
      this.flashPresFeedback(`${clamped} ${this.t().wpmUnit}`);
    }
  }

  private jumpSection(direction: -1 | 1): void {
    const sections = this.parsed.sections;
    if (sections.length === 0) return;

    const current = this.engine.getActiveBlockIndex();
    let target = sections[0];

    if (direction > 0) {
      target =
        sections.find((section) => section.blockIndex > current) ??
        sections[sections.length - 1];
    } else {
      const reversed = [...sections].reverse();
      target =
        reversed.find((section) => section.blockIndex < current) ?? sections[0];
    }

    this.engine.jumpToBlock(target.blockIndex);
  }

  private enterPresentationMode(): void {
    if (this.presentationMode) return;
    this.presentationMode = true;
    this.shell.classList.add("presentation");
    document.body.classList.add("presentation-locked");
    this.engine.setPresentationActive(true);
    this.wakePresentationHud();
    this.engine.scheduleMetricsRefresh();
    this.reader.focus({ preventScroll: true });
  }

  private exitPresentationMode(): void {
    if (!this.presentationMode) return;
    this.presentationMode = false;
    this.shell.classList.remove("presentation", "hud-awake");
    document.body.classList.remove("presentation-locked");
    this.engine.setPresentationActive(false);

    if (document.fullscreenElement && typeof document.exitFullscreen === "function") {
      void document.exitFullscreen().catch(() => {});
    }

    this.engine.scheduleMetricsRefresh();
  }

  private togglePresentationMode(): void {
    if (this.presentationMode) {
      this.exitPresentationMode();
    } else {
      this.enterPresentationMode();
    }
  }

  private async toggleNativeFullscreen(): Promise<void> {
    if (!this.supportsNativeFullscreen) {
      this.togglePresentationMode();
      return;
    }

    try {
      if (!document.fullscreenElement) {
        this.enterPresentationMode();
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fallback safely to CSS Presentation Mode if browser denies fullscreen
      this.enterPresentationMode();
    } finally {
      this.updateFullscreenButtonLabel();
    }
  }

  private wakePresentationHud(): void {
    if (!this.presentationMode) return;
    this.shell.classList.add("hud-awake");
    if (this.hudAwakeTimer !== null) {
      window.clearTimeout(this.hudAwakeTimer);
    }
    this.hudAwakeTimer = window.setTimeout(() => {
      this.shell.classList.remove("hud-awake");
      this.hudAwakeTimer = null;
    }, 2400);
  }

  private flashPresFeedback(message: string): void {
    this.presFeedback.textContent = message;
    this.presFeedback.hidden = false;
    if (this.presFeedbackTimer !== null) {
      window.clearTimeout(this.presFeedbackTimer);
    }
    this.presFeedbackTimer = window.setTimeout(() => {
      this.presFeedback.hidden = true;
      this.presFeedbackTimer = null;
    }, 950);
  }

  private setShortcutsOpen(open: boolean): void {
    this.shortcutsModal.hidden = !open;
    this.shortcutsBtn.setAttribute("aria-expanded", String(open));
    if (open) {
      this.closeShortcutsBtn.focus();
    }
  }

  private showToast(message: string, options: ToastOptions = {}): void {
    if (this.activeToastTimer !== null) {
      window.clearTimeout(this.activeToastTimer);
      this.activeToastTimer = null;
    }

    this.toastRegion.replaceChildren();

    const toast = document.createElement("div");
    toast.className = `toast toast-${options.kind ?? "info"}`;

    const text = document.createElement("span");
    text.textContent = message;
    toast.append(text);

    if (options.actionLabel && options.onAction) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "toast-action";
      btn.textContent = options.actionLabel;
      btn.addEventListener("click", () => {
        if (this.activeToastTimer !== null) {
          window.clearTimeout(this.activeToastTimer);
          this.activeToastTimer = null;
        }
        this.toastRegion.replaceChildren();
        options.onAction?.();
      });
      toast.append(btn);
    }

    this.toastRegion.append(toast);

    const duration = options.durationMs ?? STANDARD_TOAST_MS;
    this.activeToastTimer = window.setTimeout(() => {
      this.toastRegion.replaceChildren();
      this.activeToastTimer = null;
    }, duration);
  }

  private updateDraftLive(text: string, title?: string): void {
    this.draft = {
      title: typeof title === "string" ? title : this.draft.title,
      text,
      updatedAt: Date.now(),
      isSample: false,
    };

    if (this.draftDebounceTimer !== null) {
      window.clearTimeout(this.draftDebounceTimer);
    }

    this.draftDebounceTimer = window.setTimeout(() => {
      this.draftDebounceTimer = null;
      saveDraft(this.draft);
      this.renderStage();
    }, LIVE_SYNC_DEBOUNCE_MS);
  }

  private async importFile(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      const buffer = await file.arrayBuffer();
      const decoded = decodeTextFile(buffer);
      const text = isCaptionFilename(file.name) ? parseCaptions(decoded) : decoded;

      const baseTitle = file.name.replace(/\.[^.]+$/, "").trim();
      if (this.scriptInput.value.trim()) {
        this.pushUndoSnapshot();
      }
      this.draft = {
        title: baseTitle || this.draft.title,
        text,
        updatedAt: Date.now(),
        isSample: false,
      };
      this.scriptInput.value = text;
      if (baseTitle) {
        this.scriptNameInput.value = baseTitle;
      }
      saveDraft(this.draft);
      this.renderStage();
      this.engine.rewind();
      this.showToast(this.t().toastImported(file.name), { kind: "success" });
    } catch {
      this.showToast(this.t().toastImportError, { kind: "error" });
    }
  }

  private async handleSaveScript(): Promise<void> {
    const text = this.scriptInput.value;
    if (!text.trim()) {
      this.showToast(this.t().toastEmptySave, { kind: "error" });
      return;
    }

    const locale = this.settings.lang === "ru" ? "ru-RU" : "en-US";
    const fallbackName = this.t().defaultScriptName(
      new Date().toLocaleDateString(locale)
    );
    const name = this.scriptNameInput.value.trim() || fallbackName;
    this.scriptNameInput.value = name;

    try {
      const { script, scripts } = await upsertScript(name, text);
      this.savedScripts = scripts;
      this.draft = {
        title: script.name,
        text: script.text,
        updatedAt: script.updatedAt,
        isSample: false,
      };
      saveDraft(this.draft);
      this.renderSavedScripts();
      this.showToast(this.t().toastSaved(script.name), { kind: "success" });
    } catch {
      this.showToast(this.t().toastEmptySave, { kind: "error" });
    }
  }

  private async handleDeleteScript(id: string): Promise<void> {
    const result = await deleteScript(id);
    if (!result) return;

    this.savedScripts = result.scripts;
    this.renderSavedScripts();

    this.showToast(this.t().toastDeleted(result.deleted.name), {
      kind: "info",
      durationMs: UNDO_TOAST_MS,
      actionLabel: this.t().toastUndo,
      onAction: () => {
        void (async () => {
          this.savedScripts = await restoreScript(result.deleted, result.index);
          this.renderSavedScripts();
          this.showToast(this.t().toastRestored(result.deleted.name), {
            kind: "success",
          });
        })();
      },
    });
  }

  private handleExportScript(): void {
    const text = this.scriptInput.value;
    if (!text.trim()) {
      this.showToast(this.t().toastEmptyExport, { kind: "error" });
      return;
    }

    const date = new Date().toISOString().slice(0, 10);
    const slug = slugifyFilename(this.scriptNameInput.value || this.draft.title);
    const filename = `${slug}-${date}.md`;

    const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();

    // Delayed revoke prevents WebKit / Safari from aborting the download
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);

    this.showToast(this.t().toastExported(filename), { kind: "success" });
  }

  private updateUndoButton(): void {
    this.undoScriptBtn.disabled = !this.scriptUndo.canUndo();
  }

  private pushUndoSnapshot(): void {
    if (this.draftDebounceTimer !== null) {
      window.clearTimeout(this.draftDebounceTimer);
      this.draftDebounceTimer = null;
    }
    this.scriptUndo.push({
      title: this.scriptNameInput.value,
      text: this.scriptInput.value,
      isSample: this.draft.isSample,
    });
    this.updateUndoButton();
  }

  private undoLastScriptChange(): void {
    const previous = this.scriptUndo.pop();
    this.updateUndoButton();
    if (!previous) return;

    if (this.draftDebounceTimer !== null) {
      window.clearTimeout(this.draftDebounceTimer);
      this.draftDebounceTimer = null;
    }

    this.draft = {
      title: previous.title,
      text: previous.text,
      updatedAt: Date.now(),
      isSample: previous.isSample,
    };
    this.scriptInput.value = previous.text;
    this.scriptNameInput.value = previous.title;
    saveDraft(this.draft);
    this.renderStage();
    this.showToast(this.t().toastScriptUndone, { kind: "info" });
  }

  private captureScriptSelection(): void {
    this.scriptSelection = {
      start: this.scriptInput.selectionStart ?? this.scriptInput.value.length,
      end: this.scriptInput.selectionEnd ?? this.scriptInput.value.length,
    };
  }

  private handleInsertSection(): void {
    const current = this.scriptInput.value;
    const start = this.scriptSelection
      ? Math.min(this.scriptSelection.start, current.length)
      : current.length;
    const end = this.scriptSelection
      ? Math.min(this.scriptSelection.end, current.length)
      : current.length;

    const before = current.slice(0, start);
    const after = current.slice(end);
    const placeholder = this.t().sectionTitlePlaceholder;

    let prefix = "";
    if (before.trim().length > 0) {
      if (before.endsWith("\n\n")) prefix = "";
      else if (before.endsWith("\n")) prefix = "\n";
      else prefix = "\n\n";
    }

    const suffix = after.length > 0 && !after.startsWith("\n") ? "\n\n" : "\n";
    const headingLine = `## ${placeholder}`;
    const nextText = `${before}${prefix}${headingLine}${suffix}${after}`;

    const titleStart = before.length + prefix.length + 3; // after "## "
    const titleEnd = titleStart + placeholder.length;

    this.scriptInput.value = nextText;
    this.draft = {
      title: this.draft.title,
      text: nextText,
      updatedAt: Date.now(),
      isSample: false,
    };
    saveDraft(this.draft);
    this.renderStage();

    this.scriptInput.focus();
    this.scriptInput.setSelectionRange(titleStart, titleEnd);
    this.scriptSelection = { start: titleStart, end: titleEnd };
  }

  private openConfirmReplaceModal(incomingText: string): void {
    this.pendingReplaceText = incomingText;
    this.confirmReplaceModal.hidden = false;
    this.confirmReplaceProceedBtn.focus();
  }

  private closeConfirmReplaceModal(): void {
    this.pendingReplaceText = null;
    this.confirmReplaceModal.hidden = true;
  }

  private applyVoiceScriptToStage(
    text: string,
    mode: "replace" | "append" | "insert"
  ): void {
    const currentText = this.scriptInput.value;

    if (
      mode === "replace" &&
      currentText.trim().length > 0 &&
      currentText.trim() !== text.trim()
    ) {
      this.openConfirmReplaceModal(text);
      return;
    }

    this.commitVoiceScriptChange(text, mode);
  }

  private commitVoiceScriptChange(
    text: string,
    mode: "replace" | "append" | "insert"
  ): void {
    const current = this.scriptInput.value;
    this.pushUndoSnapshot();

    let nextText: string;
    let toastMessage: string;
    let focusBlockIndex: number | null = null;

    if (mode === "replace") {
      nextText = text;
      toastMessage = this.t().toastReplacedScript;
      this.scriptSelection = { start: 0, end: 0 };
    } else if (mode === "insert") {
      if (this.parsed.blocks.length === 0 || !current.trim()) {
        nextText = text;
        toastMessage = this.t().toastReplacedScript;
        focusBlockIndex = 0;
      } else {
        const rawActive = this.engine.getActiveBlockIndex();
        const targetBlockIndex = Math.max(
          0,
          Math.min(this.parsed.blocks.length - 1, rawActive >= 0 ? rawActive : 0)
        );
        const sourceLineIndex = this.parsed.blocks[targetBlockIndex].sourceLineIndex;
        const rawLines = current.replace(/\r\n?/g, "\n").split("\n");
        const before = rawLines.slice(0, sourceLineIndex + 1).join("\n").trimEnd();
        const after = rawLines.slice(sourceLineIndex + 1).join("\n").trimStart();

        const parts = [before, text, after].filter((part) => part.length > 0);
        nextText = parts.join("\n\n");
        focusBlockIndex = targetBlockIndex + 1;
        toastMessage = this.t().toastInsertedAfterLine(targetBlockIndex + 1);
      }
      this.scriptSelection = { start: nextText.length, end: nextText.length };
    } else {
      nextText = current.trim() ? `${current.trimEnd()}\n\n${text}` : text;
      this.scriptSelection = { start: nextText.length, end: nextText.length };
      toastMessage = this.t().toastAppendedScript;
    }

    this.draft = {
      title: this.draft.title,
      text: nextText,
      updatedAt: Date.now(),
      isSample: false,
    };

    this.scriptInput.value = nextText;
    saveDraft(this.draft);
    this.renderStage();

    if (mode === "replace") {
      this.engine.rewind();
    } else if (focusBlockIndex !== null) {
      this.engine.selectBlock(
        Math.min(focusBlockIndex, Math.max(0, this.parsed.blocks.length - 1))
      );
    }
    this.reader.focus({ preventScroll: true });

    this.showToast(toastMessage, {
      kind: "success",
      durationMs: SCRIPT_UNDO_TOAST_MS,
      actionLabel: this.t().toastUndo,
      onAction: () => this.undoLastScriptChange(),
    });
  }

  private handleClearScript(): void {
    if (!this.scriptInput.value.trim()) return;

    this.engine.pause("user");
    this.pushUndoSnapshot();
    this.draft = {
      title: "",
      text: "",
      updatedAt: Date.now(),
      isSample: false,
    };
    this.scriptInput.value = "";
    this.scriptNameInput.value = "";
    this.scriptSelection = { start: 0, end: 0 };
    saveDraft(this.draft);
    this.renderStage();

    this.showToast(this.t().toastCleared, {
      kind: "info",
      durationMs: SCRIPT_UNDO_TOAST_MS,
      actionLabel: this.t().toastUndo,
      onAction: () => this.undoLastScriptChange(),
    });
  }

  private bindEvents(): void {
    // Script input live debounced sync + cursor selection tracking
    this.scriptInput.addEventListener("input", () => {
      this.captureScriptSelection();
      this.updateDraftLive(this.scriptInput.value);
    });
    this.scriptInput.addEventListener("select", () => this.captureScriptSelection());
    this.scriptInput.addEventListener("keyup", () => this.captureScriptSelection());
    this.scriptInput.addEventListener("click", () => this.captureScriptSelection());
    this.scriptInput.addEventListener("blur", () => this.captureScriptSelection());

    this.insertSectionBtn.addEventListener("click", () => this.handleInsertSection());
    this.undoScriptBtn.addEventListener("click", () => this.undoLastScriptChange());

    this.scriptNameInput.addEventListener("input", () => {
      this.draft = {
        ...this.draft,
        title: this.scriptNameInput.value,
        updatedAt: Date.now(),
      };
      saveDraft(this.draft);
    });

    this.clearTextBtn.addEventListener("click", () => this.handleClearScript());

    // File import & drag-and-drop
    this.textFile.addEventListener("change", () => {
      const file = this.textFile.files?.[0];
      void this.importFile(file);
      this.textFile.value = "";
    });

    this.textDropzone.addEventListener("dragover", (event) => {
      event.preventDefault();
      this.textDropzone.classList.add("drag-over");
    });

    this.textDropzone.addEventListener("dragleave", () => {
      this.textDropzone.classList.remove("drag-over");
    });

    this.textDropzone.addEventListener("drop", (event) => {
      event.preventDefault();
      this.textDropzone.classList.remove("drag-over");
      const file = event.dataTransfer?.files?.[0];
      void this.importFile(file);
    });

    // Display & pace controls
    this.speedInput.addEventListener("input", () => {
      this.setWpm(Number(this.speedInput.value));
    });

    this.fontSizeInput.addEventListener("input", () => {
      this.settings.fontSize = Number(this.fontSizeInput.value);
      saveSettings(this.settings);
      this.syncControlsFromSettings();
      this.engine.scheduleMetricsRefresh();
    });

    this.readingWidthInput.addEventListener("input", () => {
      this.settings.readingWidth = Number(this.readingWidthInput.value);
      saveSettings(this.settings);
      this.syncControlsFromSettings();
      this.engine.scheduleMetricsRefresh();
    });

    this.guideOffsetInput.addEventListener("input", () => {
      this.settings.guideOffset = Number(this.guideOffsetInput.value);
      saveSettings(this.settings);
      this.syncControlsFromSettings();
      this.engine.configure({ guideOffset: this.settings.guideOffset });
    });

    this.darkThemeBtn.addEventListener("click", () => {
      this.applyTheme("dark");
      saveSettings(this.settings);
    });

    this.lightThemeBtn.addEventListener("click", () => {
      this.applyTheme("light");
      saveSettings(this.settings);
    });

    this.countdownToggle.addEventListener("change", () => {
      this.settings.countdownEnabled = this.countdownToggle.checked;
      saveSettings(this.settings);
      this.engine.configure({ countdownEnabled: this.settings.countdownEnabled });
    });

    this.focusModeToggle.addEventListener("change", () => {
      this.settings.focusMode = this.focusModeToggle.checked;
      saveSettings(this.settings);
      this.reader.classList.toggle("focus-mode", this.settings.focusMode);
    });

    // Presentation & Native Fullscreen
    this.presentSidebarBtn.addEventListener("click", () => this.enterPresentationMode());
    this.presentTopBtn.addEventListener("click", () => this.enterPresentationMode());
    this.exitPresentBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      this.exitPresentationMode();
    });

    this.fullscreenBtn.addEventListener("click", () => {
      void this.toggleNativeFullscreen();
    });

    document.addEventListener("fullscreenchange", () => {
      this.updateFullscreenButtonLabel();
      this.engine.scheduleMetricsRefresh();
    });

    // Language switcher
    this.langEnBtn.addEventListener("click", () => this.setLanguage("en"));
    this.langRuBtn.addEventListener("click", () => this.setLanguage("ru"));

    // Playback & section controls
    this.playBtn.addEventListener("click", () => this.engine.togglePlay());
    this.rewindBtn.addEventListener("click", () => this.engine.rewind());
    this.prevSectionBtn.addEventListener("click", () => this.jumpSection(-1));
    this.nextSectionBtn.addEventListener("click", () => this.jumpSection(1));

    this.sectionSelect.addEventListener("change", () => {
      this.engine.jumpToBlock(Number(this.sectionSelect.value));
    });

    // Presentation Mode floating HUD buttons (stop propagation so tap zones don't double-fire)
    this.presHud.addEventListener("pointerdown", (event) => event.stopPropagation());
    this.presHud.addEventListener("click", (event) => event.stopPropagation());

    this.hudPlayBtn.addEventListener("click", () => {
      this.engine.togglePlay();
      this.wakePresentationHud();
    });
    this.hudRewindBtn.addEventListener("click", () => {
      this.engine.rewind();
      this.wakePresentationHud();
    });
    this.hudSpeedDownBtn.addEventListener("click", () => {
      this.setWpm(this.settings.wpm - WPM_STEP, true);
      this.wakePresentationHud();
    });
    this.hudSpeedUpBtn.addEventListener("click", () => {
      this.setWpm(this.settings.wpm + WPM_STEP, true);
      this.wakePresentationHud();
    });

    // Click any line/block on the big stage (outside Presentation Mode) to pause & select as active target line
    this.content.addEventListener("click", (event) => {
      if (this.presentationMode) return;
      if (window.getSelection()?.toString()) return;

      const target = event.target as HTMLElement | null;
      const blockEl = target?.closest<HTMLElement>(".script-block");
      if (!blockEl || typeof blockEl.dataset.index !== "string") return;

      const index = Number(blockEl.dataset.index);
      if (Number.isInteger(index) && index >= 0) {
        this.engine.selectBlock(index);
      }
    });

    // Presentation Mode touch/click zones on reader:
    // Top 20% = faster (+5 WPM), Bottom 20% = slower (-5 WPM), Center 60% = Play/Pause
    this.reader.addEventListener("pointerdown", (event) => {
      if (!this.presentationMode || event.button !== 0) return;
      this.tapPointerStart = {
        x: event.clientX,
        y: event.clientY,
        time: performance.now(),
      };
    });

    this.reader.addEventListener("pointerup", (event) => {
      if (!this.presentationMode || !this.tapPointerStart) return;
      const start = this.tapPointerStart;
      this.tapPointerStart = null;

      const dx = Math.abs(event.clientX - start.x);
      const dy = Math.abs(event.clientY - start.y);
      const elapsed = performance.now() - start.time;

      // Ignore drags / scrolls / long presses
      if (dx > 12 || dy > 12 || elapsed > 450) return;

      const rect = this.reader.getBoundingClientRect();
      const relY = (event.clientY - rect.top) / Math.max(1, rect.height);

      this.wakePresentationHud();

      if (relY < 0.2) {
        this.setWpm(this.settings.wpm + WPM_STEP, true);
      } else if (relY > 0.8) {
        this.setWpm(this.settings.wpm - WPM_STEP, true);
      } else {
        this.engine.togglePlay();
      }
    });

    // Saved scripts library
    this.saveScriptBtn.addEventListener("click", () => {
      void this.handleSaveScript();
    });
    this.exportScriptBtn.addEventListener("click", () => this.handleExportScript());

    this.savedScriptsEl.addEventListener("click", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;

      const loadBtn = target.closest<HTMLButtonElement>(".load-script");
      if (loadBtn?.dataset.id) {
        const script = this.savedScripts.find((s) => s.id === loadBtn.dataset.id);
        if (script) {
          if (this.scriptInput.value.trim()) {
            this.pushUndoSnapshot();
          }
          this.draft = {
            title: script.name,
            text: script.text,
            updatedAt: Date.now(),
            isSample: false,
          };
          this.scriptInput.value = script.text;
          this.scriptNameInput.value = script.name;
          this.scriptSelection = { start: 0, end: 0 };
          saveDraft(this.draft);
          this.renderStage();
          this.engine.rewind();
        }
        return;
      }

      const delBtn = target.closest<HTMLButtonElement>(".delete-script");
      if (delBtn?.dataset.id) {
        void this.handleDeleteScript(delBtn.dataset.id);
      }
    });

    // Shortcuts legend modal
    this.shortcutsBtn.addEventListener("click", () => {
      this.setShortcutsOpen(this.shortcutsModal.hidden);
    });
    this.closeShortcutsBtn.addEventListener("click", () => {
      this.setShortcutsOpen(false);
    });
    this.shortcutsModal.addEventListener("click", (event) => {
      if (event.target === this.shortcutsModal) {
        this.setShortcutsOpen(false);
      }
    });

    // Safe Replace confirmation modal
    this.confirmReplaceCancelBtn.addEventListener("click", () => {
      this.closeConfirmReplaceModal();
    });
    this.confirmReplaceCloseBtn.addEventListener("click", () => {
      this.closeConfirmReplaceModal();
    });
    this.confirmReplaceModal.addEventListener("click", (event) => {
      if (event.target === this.confirmReplaceModal) {
        this.closeConfirmReplaceModal();
      }
    });
    this.confirmReplaceProceedBtn.addEventListener("click", () => {
      const nextText = this.pendingReplaceText;
      this.closeConfirmReplaceModal();
      if (nextText !== null) {
        this.commitVoiceScriptChange(nextText, "replace");
      }
    });

    // Layout-independent keyboard & Bluetooth foot-pedal shortcuts via event.code
    document.addEventListener("keydown", (event) => {
      if (event.code === "Escape") {
        if (!this.confirmReplaceModal.hidden) {
          event.preventDefault();
          this.closeConfirmReplaceModal();
          return;
        }
        if (this.voicePanel.isModalOpen()) {
          event.preventDefault();
          this.voicePanel.closeDiffModal();
          return;
        }
        if (!this.shortcutsModal.hidden) {
          event.preventDefault();
          this.setShortcutsOpen(false);
          return;
        }
        if (this.presentationMode) {
          event.preventDefault();
          this.exitPresentationMode();
          return;
        }
      }

      // Never hijack browser shortcuts (Cmd/Ctrl/Alt combinations)
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      const active = document.activeElement as HTMLElement | null;
      const isEditing =
        active !== null &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName) ||
          active.isContentEditable);

      if (isEditing) return;

      switch (event.code) {
        case "Space":
          event.preventDefault();
          this.engine.togglePlay();
          break;
        case "ArrowUp":
          event.preventDefault();
          this.setWpm(this.settings.wpm + WPM_STEP, true);
          break;
        case "ArrowDown":
          event.preventDefault();
          this.setWpm(this.settings.wpm - WPM_STEP, true);
          break;
        case "ArrowRight":
          event.preventDefault();
          this.jumpSection(1);
          break;
        case "ArrowLeft":
          event.preventDefault();
          this.jumpSection(-1);
          break;
        case "KeyR":
          event.preventDefault();
          this.engine.rewind();
          break;
        case "KeyP":
          event.preventDefault();
          this.togglePresentationMode();
          break;
        case "KeyF":
          event.preventDefault();
          void this.toggleNativeFullscreen();
          break;
        case "Slash":
          if (event.shiftKey) {
            event.preventDefault();
            this.setShortcutsOpen(this.shortcutsModal.hidden);
          }
          break;
        default:
          break;
      }
    });
  }
}
