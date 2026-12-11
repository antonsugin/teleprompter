export type Lang = "en" | "ru";

export interface Dictionary {
  appTitle: string;
  brandTitle: string;
  brandSubtitle: string;
  offlineBadge: string;
  // Sections
  panelScript: string;
  panelVoice: string;
  panelDisplay: string;
  panelSections: string;
  panelLibrary: string;
  // Voice Brain-Dump panel
  voicePinLabel: string;
  voicePinPlaceholder: string;
  voicePinShow: string;
  voicePinHide: string;
  voiceModeAria: string;
  voiceModeRuEn: string;
  voiceModeEn: string;
  voiceModeAuto: string;
  voiceCustomTermsSummary: string;
  voiceCustomTermsPlaceholder: string;
  voiceRecordBtn: string;
  voiceStopBtn: string;
  voiceMobileHint: string;
  voiceChunkCount: (count: number) => string;
  voiceRecordingReady: string;
  voiceAudioDropTitle: string;
  voiceAudioDropHint: string;
  voiceTranscribeBtn: string;
  voiceCleanBtn: string;
  voiceTranscriptLabel: string;
  voiceTranscriptPlaceholder: string;
  voiceTranscriptAria: string;
  voiceSendReplaceBtn: string;
  voiceSendAppendBtn: string;
  voiceInsertAfterLine: (lineNumber: number) => string;
  voiceInsertEmpty: string;
  voiceCopyBtn: string;
  voiceCopyTitle: string;
  voiceClearBtn: string;
  voiceClearTitle: string;
  // Replace confirmation modal
  confirmReplaceHeading: string;
  confirmReplaceBody: string;
  confirmReplaceCancel: string;
  confirmReplaceProceed: string;
  voiceTranscribing: string;
  voiceTranscribingChunk: (current: number, total: number) => string;
  voiceCleaning: string;
  // Diff Review modal
  diffHeading: string;
  diffOriginalLabel: string;
  diffCleanedLabel: string;
  diffProviderLabel: (provider: string) => string;
  diffAcceptBtn: string;
  diffRegenerateBtn: string;
  diffKeepOriginalBtn: string;
  // Script panel
  dropzoneTitle: string;
  dropzoneHint: string;
  scriptPlaceholder: string;
  scriptAria: string;
  addSectionBtn: string;
  addSectionTitle: string;
  sectionTitlePlaceholder: string;
  undoScriptBtn: string;
  undoScriptTitle: string;
  scriptFormatHint: string;
  clearBtn: string;
  clearTitle: string;
  liveSyncBadge: string;
  // Display panel
  speedLabel: string;
  wpmUnit: string;
  fontSizeLabel: string;
  readingWidthLabel: string;
  eyeLineLabel: string;
  themeAria: string;
  themeDark: string;
  themeLight: string;
  countdownLabel: string;
  focusModeLabel: string;
  presentBtn: string;
  fullscreenBtn: string;
  exitFullscreenBtn: string;
  // Sections panel
  sectionStart: string;
  sectionSelectAria: string;
  noHeadingsHint: string;
  // Library panel
  scriptNamePlaceholder: string;
  scriptNameAria: string;
  saveScriptBtn: string;
  exportMdBtn: string;
  emptyLibrary: string;
  deleteScriptLabel: (name: string) => string;
  // Topbar / Controls
  playBtn: string;
  pauseBtn: string;
  cancelCountdownBtn: string;
  rewindTitle: string;
  prevSectionTitle: string;
  nextSectionTitle: string;
  shortcutsBtnTitle: string;
  presentTopBtn: string;
  exitPresentBtn: string;
  // Footer / Stage
  readerAria: string;
  sidebarAria: string;
  emptyStage: string;
  lineStatus: (current: number, total: number) => string;
  noLinesStatus: string;
  wordsCount: (count: number) => string;
  etaLabel: (formatted: string) => string;
  // Presentation HUD
  hudSpeedDownTitle: string;
  hudSpeedUpTitle: string;
  hudTapHint: string;
  // Shortcuts modal
  shortcutsHeading: string;
  shortcutsClose: string;
  shortcutPlayPause: string;
  shortcutSpeed: string;
  shortcutSections: string;
  shortcutRewind: string;
  shortcutPresent: string;
  shortcutFullscreen: string;
  shortcutExit: string;
  shortcutPedalHint: string;
  // Toasts
  toastSaved: (name: string) => string;
  toastEmptySave: string;
  toastDeleted: (name: string) => string;
  toastRestored: (name: string) => string;
  toastCleared: string;
  toastUndo: string;
  toastImported: (filename: string) => string;
  toastImportError: string;
  toastExported: (filename: string) => string;
  toastEmptyExport: string;
  toastEndOfScript: string;
  toastManualPause: string;
  toastStorageFallback: string;
  toastInvalidPin: string;
  voiceInvalidPinInline: string;
  toastAudioTooLarge: string;
  toastAudioUnsupported: string;
  toastRateLimited: string;
  toastTimeoutError: string;
  toastServiceUnconfigured: string;
  toastMicUnsupported: string;
  toastMicDenied: string;
  toastMicFailed: string;
  toastTranscribed: string;
  toastEmptyTranscript: string;
  toastTranscribeError: string;
  toastCleanError: string;
  toastCleanAccepted: string;
  toastKeptOriginal: string;
  toastSentToStage: string;
  toastReplacedScript: string;
  toastAppendedScript: string;
  toastInsertedAfterLine: (lineNumber: number) => string;
  toastScriptUndone: string;
  toastCopiedTranscript: string;
  toastCopyFailed: string;
  // Defaults
  defaultScriptName: (dateStr: string) => string;
  sampleTitle: string;
  sampleScript: string;
}

const EN_SAMPLE = `# Camera-Ready Intro

Hi everyone! Today we are recording a **calm, clear video** straight to camera. [smile]

The goal of this teleprompter is to keep your text *large, clean, and right near the lens* so your eye line stays natural.

## Key Delivery Tips

- Keep sentences short and conversational.
- Pause briefly at markers like [pause] so your edits breathe.
- Adjust **WPM speed** anytime with the Up and Down arrow keys or a foot pedal.

## Wrap-Up

Summarize the main takeaway, thank your viewers, and end with a confident call to action. [hold eye contact]`;

const RU_SAMPLE = `# Вступление для записи

Привет! Сегодня мы спокойно и понятно запишем **чистый ролик для YouTube** прямо на камеру. [улыбка]

Главная цель телесуфлера — держать текст *крупным, контрастным и рядом с объективом*, чтобы взгляд оставался естественным.

## Советы по подаче

- Говорите короткими и живыми фразами.
- Делайте спокойную паузу на метках [пауза], чтобы речь звучала уверенно.
- Меняйте **скорость в WPM** стрелками вверх и вниз или с помощью педали.

## Финал

Подведите короткий итог, добавьте призыв к действию и уверенно завершите дубль. [взгляд в камеру]`;

function ruWordPlural(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 > 10 && mod100 < 20) return "слов";
  if (mod10 === 1) return "слово";
  if (mod10 >= 2 && mod10 <= 4) return "слова";
  return "слов";
}

function ruChunkPlural(count: number): string {
  const mod100 = count % 100;
  const mod10 = count % 10;
  if (mod100 > 10 && mod100 < 20) return "частей";
  if (mod10 === 1) return "часть";
  if (mod10 >= 2 && mod10 <= 4) return "части";
  return "частей";
}

export const DICTIONARIES: Record<Lang, Dictionary> = {
  en: {
    appTitle: "Teleprompter",
    brandTitle: "Teleprompter",
    brandSubtitle: "Camera-ready studio",
    offlineBadge: "Offline",
    panelScript: "Script",
    panelVoice: "Voice Brain-Dump",
    panelDisplay: "Display & Pace",
    panelSections: "Sections",
    panelLibrary: "Saved Scripts",
    voicePinLabel: "Access PIN",
    voicePinPlaceholder: "Enter PIN for AI voice",
    voicePinShow: "Show PIN",
    voicePinHide: "Hide PIN",
    voiceModeAria: "Speech language mode",
    voiceModeRuEn: "RU + EN",
    voiceModeEn: "EN",
    voiceModeAuto: "Auto",
    voiceCustomTermsSummary: "Custom terms (optional)",
    voiceCustomTermsPlaceholder: "Vercel, roadmap, brand or project names...",
    voiceRecordBtn: "Record",
    voiceStopBtn: "Stop",
    voiceMobileHint: "Keep screen open while recording",
    voiceChunkCount: (count) => `${count} ${count === 1 ? "part" : "parts"}`,
    voiceRecordingReady: "Recording ready",
    voiceAudioDropTitle: "Upload audio",
    voiceAudioDropHint: ".m4a, .mp3, .wav, .webm, .ogg, .oga, .mp4, .flac (max 4.2 MB)",
    voiceTranscribeBtn: "Transcribe",
    voiceCleanBtn: "Clean Up",
    voiceTranscriptLabel: "Transcript",
    voiceTranscriptPlaceholder: "Raw transcript appears here. You can also paste rough notes to clean up...",
    voiceTranscriptAria: "Voice transcript",
    voiceSendReplaceBtn: "Replace script",
    voiceSendAppendBtn: "Append",
    voiceInsertAfterLine: (lineNumber) => `Insert after line ${lineNumber}`,
    voiceInsertEmpty: "Insert into script",
    voiceCopyBtn: "Copy",
    voiceCopyTitle: "Copy transcript to clipboard",
    voiceClearBtn: "Clear",
    voiceClearTitle: "Clear audio and transcript",
    confirmReplaceHeading: "Replace current script?",
    confirmReplaceBody:
      "This will replace your current script in the editor. You can still undo right afterward with one click.",
    confirmReplaceCancel: "Cancel",
    confirmReplaceProceed: "Replace",
    voiceTranscribing: "Transcribing audio...",
    voiceTranscribingChunk: (current, total) => `Transcribing part ${current} of ${total}...`,
    voiceCleaning: "Cleaning transcript...",
    diffHeading: "Review Cleaned Script",
    diffOriginalLabel: "Original",
    diffCleanedLabel: "Cleaned",
    diffProviderLabel: (provider) => `via ${provider}`,
    diffAcceptBtn: "Accept",
    diffRegenerateBtn: "Regenerate",
    diffKeepOriginalBtn: "Keep Original",
    dropzoneTitle: "Import file",
    dropzoneHint: ".md, .txt, .srt, .vtt (UTF-8 / Windows-1251)",
    scriptPlaceholder: "Paste or write your Markdown script here...",
    scriptAria: "Script editor",
    addSectionBtn: "+ Section",
    addSectionTitle: "Insert Markdown section heading at cursor",
    sectionTitlePlaceholder: "Section Title",
    undoScriptBtn: "Undo",
    undoScriptTitle: "Undo last script change",
    scriptFormatHint: "## Section · **bold** · *italic* · [pause]",
    clearBtn: "Clear",
    clearTitle: "Clear script",
    liveSyncBadge: "Live sync",
    speedLabel: "Reading speed",
    wpmUnit: "WPM",
    fontSizeLabel: "Text size",
    readingWidthLabel: "Column width",
    eyeLineLabel: "Eye-line position",
    themeAria: "Color theme",
    themeDark: "Dark",
    themeLight: "Light",
    countdownLabel: "3-2-1 Countdown",
    focusModeLabel: "Focus Mode",
    presentBtn: "Present",
    fullscreenBtn: "Fullscreen",
    exitFullscreenBtn: "Exit Fullscreen",
    sectionStart: "Start",
    sectionSelectAria: "Jump to section",
    noHeadingsHint: "Add # or ## headings in your script for quick jumps.",
    scriptNamePlaceholder: "Script title",
    scriptNameAria: "Script title",
    saveScriptBtn: "Save script",
    exportMdBtn: "Export .md",
    emptyLibrary: "No saved scripts yet.",
    deleteScriptLabel: (name) => `Delete ${name}`,
    playBtn: "Play",
    pauseBtn: "Pause",
    cancelCountdownBtn: "Cancel",
    rewindTitle: "Rewind to start (R)",
    prevSectionTitle: "Previous section (←)",
    nextSectionTitle: "Next section (→)",
    shortcutsBtnTitle: "Keyboard shortcuts (?)",
    presentTopBtn: "Present",
    exitPresentBtn: "Exit",
    readerAria: "Teleprompter stage",
    sidebarAria: "Teleprompter controls",
    emptyStage: "Add or import a script to begin",
    lineStatus: (current, total) => `Block ${current} of ${total}`,
    noLinesStatus: "No script",
    wordsCount: (count) => `${count} ${count === 1 ? "word" : "words"}`,
    etaLabel: (formatted) => `ETA ${formatted}`,
    hudSpeedDownTitle: "Slower (-5 WPM)",
    hudSpeedUpTitle: "Faster (+5 WPM)",
    hudTapHint: "Tap center to play/pause · Top/bottom edge for speed",
    shortcutsHeading: "Keyboard & Pedal Shortcuts",
    shortcutsClose: "Close",
    shortcutPlayPause: "Play / Pause",
    shortcutSpeed: "Adjust speed (±5 WPM)",
    shortcutSections: "Previous / Next section",
    shortcutRewind: "Rewind to top",
    shortcutPresent: "Presentation Mode",
    shortcutFullscreen: "Native Fullscreen",
    shortcutExit: "Exit Presentation / Close",
    shortcutPedalHint:
      "Layout-independent bindings (works on EN & RU keyboards and Bluetooth arrow-key foot pedals).",
    toastSaved: (name) => `Saved “${name}”`,
    toastEmptySave: "Cannot save an empty script.",
    toastDeleted: (name) => `Deleted “${name}”`,
    toastRestored: (name) => `Restored “${name}”`,
    toastCleared: "Script cleared",
    toastUndo: "Undo",
    toastImported: (filename) => `Imported ${filename}`,
    toastImportError: "Could not read that file.",
    toastExported: (filename) => `Exported ${filename}`,
    toastEmptyExport: "Nothing to export.",
    toastEndOfScript: "Reached end of script",
    toastManualPause: "Paused on manual scroll",
    toastStorageFallback: "IndexedDB unavailable; scripts kept for this session.",
    toastInvalidPin: "Invalid or missing PIN. Check your Access PIN.",
    voiceInvalidPinInline: "Invalid or missing PIN",
    toastAudioTooLarge: "Audio file exceeds the 4.2 MB upload limit.",
    toastAudioUnsupported:
      "Unsupported audio format. Use .m4a, .mp3, .wav, .webm, .ogg, .oga, .mp4, or .flac.",
    toastRateLimited: "Rate limit reached. Wait a moment and try again.",
    toastTimeoutError: "Request timed out. Try a shorter audio clip or transcript.",
    toastServiceUnconfigured: "Server API or PIN is not configured yet.",
    toastMicUnsupported: "Microphone recording is not supported in this browser.",
    toastMicDenied: "Microphone permission was denied.",
    toastMicFailed: "Recording failed. Please try again.",
    toastTranscribed: "Audio transcribed",
    toastEmptyTranscript: "No speech detected in audio.",
    toastTranscribeError: "Transcription failed. Please try again.",
    toastCleanError: "Could not clean transcript. Please try again.",
    toastCleanAccepted: "Cleaned script accepted",
    toastKeptOriginal: "Kept original transcript",
    toastSentToStage: "Sent to teleprompter",
    toastReplacedScript: "Script replaced",
    toastAppendedScript: "Appended to script",
    toastInsertedAfterLine: (lineNumber) => `Inserted after line ${lineNumber}`,
    toastScriptUndone: "Reverted last script change",
    toastCopiedTranscript: "Transcript copied",
    toastCopyFailed: "Could not copy to clipboard.",
    defaultScriptName: (dateStr) => `Script ${dateStr}`,
    sampleTitle: "Sample YouTube Script",
    sampleScript: EN_SAMPLE,
  },
  ru: {
    appTitle: "Телесуфлёр",
    brandTitle: "Телесуфлёр",
    brandSubtitle: "Запись в камеру",
    offlineBadge: "Офлайн",
    panelScript: "Сценарий",
    panelVoice: "Голос → Сценарий",
    panelDisplay: "Вид и темп",
    panelSections: "Разделы",
    panelLibrary: "Библиотека",
    voicePinLabel: "PIN-код доступа",
    voicePinPlaceholder: "Введите PIN для AI-голоса",
    voicePinShow: "Показать PIN",
    voicePinHide: "Скрыть PIN",
    voiceModeAria: "Режим языка речи",
    voiceModeRuEn: "RU + EN",
    voiceModeEn: "EN",
    voiceModeAuto: "Авто",
    voiceCustomTermsSummary: "Свои термины (опционально)",
    voiceCustomTermsPlaceholder: "Vercel, roadmap, названия проектов...",
    voiceRecordBtn: "Запись",
    voiceStopBtn: "Стоп",
    voiceMobileHint: "Не блокируйте экран во время записи",
    voiceChunkCount: (count) => `${count} ${ruChunkPlural(count)}`,
    voiceRecordingReady: "Запись готова",
    voiceAudioDropTitle: "Загрузить аудио",
    voiceAudioDropHint: ".m4a, .mp3, .wav, .webm, .ogg, .oga, .mp4, .flac (до 4.2 МБ)",
    voiceTranscribeBtn: "Расшифровать",
    voiceCleanBtn: "Очистить текст",
    voiceTranscriptLabel: "Расшифровка",
    voiceTranscriptPlaceholder: "Расшифровка появится здесь. Также можно вставить черновой текст для очистки...",
    voiceTranscriptAria: "Расшифровка голоса",
    voiceSendReplaceBtn: "Заменить сценарий",
    voiceSendAppendBtn: "Добавить",
    voiceInsertAfterLine: (lineNumber) => `Вставить после стр. ${lineNumber}`,
    voiceInsertEmpty: "Вставить в сценарий",
    voiceCopyBtn: "Копировать",
    voiceCopyTitle: "Скопировать текст в буфер обмена",
    voiceClearBtn: "Очистить",
    voiceClearTitle: "Очистить аудио и расшифровку",
    confirmReplaceHeading: "Заменить текущий сценарий?",
    confirmReplaceBody:
      "Текущий текст сценария будет заменён. После замены его всё равно можно вернуть в один клик через «Отменить».",
    confirmReplaceCancel: "Отмена",
    confirmReplaceProceed: "Заменить",
    voiceTranscribing: "Расшифровываю аудио...",
    voiceTranscribingChunk: (current, total) => `Расшифровка части ${current} из ${total}...`,
    voiceCleaning: "Очищаю текст от слов-паразитов...",
    diffHeading: "Проверка очищенного текста",
    diffOriginalLabel: "Оригинал",
    diffCleanedLabel: "Очищенный",
    diffProviderLabel: (provider) => `через ${provider}`,
    diffAcceptBtn: "Принять",
    diffRegenerateBtn: "Перегенерировать",
    diffKeepOriginalBtn: "Оставить оригинал",
    dropzoneTitle: "Загрузить файл",
    dropzoneHint: ".md, .txt, .srt, .vtt (UTF-8 / Windows-1251)",
    scriptPlaceholder: "Вставьте или напишите сценарий в Markdown...",
    scriptAria: "Редактор сценария",
    addSectionBtn: "+ Раздел",
    addSectionTitle: "Вставить заголовок раздела Markdown в курсор",
    sectionTitlePlaceholder: "Название раздела",
    undoScriptBtn: "Отменить",
    undoScriptTitle: "Отменить последнее изменение сценария",
    scriptFormatHint: "## Раздел · **жирный** · *курсив* · [пауза]",
    clearBtn: "Очистить",
    clearTitle: "Очистить сценарий",
    liveSyncBadge: "Автообновление",
    speedLabel: "Скорость речи",
    wpmUnit: "сл/мин",
    fontSizeLabel: "Размер текста",
    readingWidthLabel: "Ширина колонки",
    eyeLineLabel: "Линия взгляда",
    themeAria: "Тема оформления",
    themeDark: "Тёмная",
    themeLight: "Светлая",
    countdownLabel: "Отсчёт 3-2-1",
    focusModeLabel: "Режим фокуса",
    presentBtn: "Презентация",
    fullscreenBtn: "Полный экран",
    exitFullscreenBtn: "Выйти из экрана",
    sectionStart: "Начало",
    sectionSelectAria: "Перейти к разделу",
    noHeadingsHint: "Добавьте заголовки # или ## для быстрого перехода.",
    scriptNamePlaceholder: "Название сценария",
    scriptNameAria: "Название сценария",
    saveScriptBtn: "Сохранить",
    exportMdBtn: "Экспорт .md",
    emptyLibrary: "Сохранённых сценариев пока нет.",
    deleteScriptLabel: (name) => `Удалить ${name}`,
    playBtn: "Старт",
    pauseBtn: "Пауза",
    cancelCountdownBtn: "Отмена",
    rewindTitle: "В начало (R)",
    prevSectionTitle: "Предыдущий раздел (←)",
    nextSectionTitle: "Следующий раздел (→)",
    shortcutsBtnTitle: "Горячие клавиши (?)",
    presentTopBtn: "Презентация",
    exitPresentBtn: "Выход",
    readerAria: "Поле чтения телесуфлёра",
    sidebarAria: "Панель управления телесуфлёром",
    emptyStage: "Введите или загрузите сценарий",
    lineStatus: (current, total) => `Блок ${current} из ${total}`,
    noLinesStatus: "Нет текста",
    wordsCount: (count) => `${count} ${ruWordPlural(count)}`,
    etaLabel: (formatted) => `Время ${formatted}`,
    hudSpeedDownTitle: "Медленнее (-5 WPM)",
    hudSpeedUpTitle: "Быстрее (+5 WPM)",
    hudTapHint: "Тап по центру — старт/пауза · Верх/низ — скорость",
    shortcutsHeading: "Клавиши и педаль",
    shortcutsClose: "Закрыть",
    shortcutPlayPause: "Старт / Пауза",
    shortcutSpeed: "Скорость (±5 WPM)",
    shortcutSections: "Предыдущий / Следующий раздел",
    shortcutRewind: "В начало сценария",
    shortcutPresent: "Режим презентации",
    shortcutFullscreen: "Полный экран",
    shortcutExit: "Выход / Закрыть",
    shortcutPedalHint:
      "Привязка по физическим клавишам: работает на русской и английской раскладках и с Bluetooth-педалями.",
    toastSaved: (name) => `Сохранено: «${name}»`,
    toastEmptySave: "Нельзя сохранить пустой сценарий.",
    toastDeleted: (name) => `Удалено: «${name}»`,
    toastRestored: (name) => `Восстановлено: «${name}»`,
    toastCleared: "Сценарий очищен",
    toastUndo: "Отменить",
    toastImported: (filename) => `Загружен файл ${filename}`,
    toastImportError: "Не удалось прочитать файл.",
    toastExported: (filename) => `Экспортирован ${filename}`,
    toastEmptyExport: "Нечего экспортировать.",
    toastEndOfScript: "Конец сценария",
    toastManualPause: "Пауза при ручной прокрутке",
    toastStorageFallback: "IndexedDB недоступна; сценарии сохраняются до закрытия вкладки.",
    toastInvalidPin: "Неверный или пустой PIN. Проверьте PIN-код доступа.",
    voiceInvalidPinInline: "Неверный или пустой PIN",
    toastAudioTooLarge: "Аудиофайл превышает лимит 4.2 МБ.",
    toastAudioUnsupported:
      "Неподдерживаемый формат аудио. Используйте .m4a, .mp3, .wav, .webm, .ogg, .oga, .mp4 или .flac.",
    toastRateLimited: "Превышен лимит запросов. Подождите немного и попробуйте снова.",
    toastTimeoutError: "Истекло время ожидания. Попробуйте более короткую запись.",
    toastServiceUnconfigured: "На сервере не настроен PIN или API-ключ.",
    toastMicUnsupported: "Запись с микрофона не поддерживается в этом браузере.",
    toastMicDenied: "Доступ к микрофону запрещён.",
    toastMicFailed: "Не удалось записать аудио. Попробуйте снова.",
    toastTranscribed: "Аудио расшифровано",
    toastEmptyTranscript: "Речь не распознана.",
    toastTranscribeError: "Ошибка расшифровки. Попробуйте снова.",
    toastCleanError: "Не удалось очистить текст. Попробуйте снова.",
    toastCleanAccepted: "Очищенный текст принят",
    toastKeptOriginal: "Оставлен оригинальный текст",
    toastSentToStage: "Отправлено в телесуфлёр",
    toastReplacedScript: "Сценарий заменён",
    toastAppendedScript: "Добавлено в конец сценария",
    toastInsertedAfterLine: (lineNumber) => `Вставлено после стр. ${lineNumber}`,
    toastScriptUndone: "Предыдущий сценарий восстановлен",
    toastCopiedTranscript: "Текст скопирован",
    toastCopyFailed: "Не удалось скопировать в буфер обмена.",
    defaultScriptName: (dateStr) => `Сценарий ${dateStr}`,
    sampleTitle: "Пример сценария для YouTube",
    sampleScript: RU_SAMPLE,
  },
};

export function getDictionary(lang: Lang): Dictionary {
  return DICTIONARIES[lang] ?? DICTIONARIES.en;
}
