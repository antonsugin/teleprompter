const STORAGE_KEY = "studio-teleprompter-scripts";
const WHISPER_MODEL = "Xenova/whisper-small";
const AVERAGE_READING_SPEED = 130;

const sampleScript = `Привет! Сегодня мы спокойно и понятно запишем ролик для YouTube.

Главная цель телесуфлера — держать текст крупным, чистым и удобным для чтения, чтобы взгляд оставался рядом с камерой.

Раздел: Вступление
Коротко обозначьте тему и обещание ролика. Скажите зрителю, почему следующие несколько минут будут полезны.

Раздел: Основная мысль
Говорите небольшими фразами. Делайте паузы. Если нужно, замедлите прокрутку.

Раздел: Финал
Подведите итог, добавьте призыв к действию и завершите запись уверенно.`;

const state = {
  text: sampleScript,
  fontSize: 54,
  readingWidth: 62,
  speed: 48,
  playing: false,
  mirror: false,
  focusMode: false,
  voiceTracking: false,
  theme: localStorage.getItem("teleprompter-theme") || "dark",
  activeLine: 0,
  lineElements: [],
  lineCenters: [],
  readerCenterOffset: 0,
  maxScrollTop: 0,
  scrollRaf: null,
  scrollUpdateRaf: null,
  metricsRaf: null,
  lastFrame: 0,
  recognition: null,
  voiceRecognition: null,
  micTranscript: "",
  micTranscribing: false,
  fileTranscribing: false,
  audioFile: null,
  whisper: null,
};

const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

document.documentElement.dataset.theme = state.theme;

document.getElementById("app").innerHTML = `
  <main class="app" id="shell">
    <aside class="sidebar" aria-label="Панель управления телесуфлером">
      <div class="brand">
        <div>
          <h1>Русский телесуфлер</h1>
          <span>YouTube запись</span>
        </div>
        <div class="pill">Локально</div>
      </div>

      <section class="panel">
        <h2>Сценарий</h2>
        <div class="stack">
          <label class="dropzone">
            <strong>Загрузить текст</strong>
            .txt, .md, .vtt, .srt
            <input id="textFile" type="file" accept=".txt,.md,.vtt,.srt,text/*" />
          </label>
          <textarea id="scriptInput" spellcheck="true" aria-label="Текст сценария"></textarea>
          <div class="row">
            <button class="primary grow" id="applyText">Обновить</button>
            <button class="tool-button" id="clearText" title="Очистить" aria-label="Очистить">×</button>
          </div>
        </div>
      </section>

      <section class="panel">
        <h2>Русская речь</h2>
        <div class="stack">
          <label class="dropzone">
            <strong>Аудио или видео</strong>
            Распознавание файла через Whisper
            <input id="audioFile" type="file" accept="audio/*,video/*" />
          </label>
          <audio id="audioPlayer" controls></audio>
          <div class="row">
            <button class="primary grow" id="micBtn">Микрофон</button>
            <button class="grow" id="fileTranscribeBtn">Файл</button>
            <button class="tool-button" id="appendTranscript" title="Добавить в сценарий" aria-label="Добавить в сценарий">＋</button>
          </div>
          <textarea id="transcriptInput" aria-label="Распознанный текст" placeholder="Распознанный русский текст появится здесь..."></textarea>
          <label class="toggle">
            <span>Voice Track <small>Эксперимент</small></span>
            <input id="voiceTrack" type="checkbox" role="switch" aria-label="Голосовое ведение прокрутки" />
          </label>
        </div>
      </section>

      <section class="panel">
        <h2>Вид</h2>
        <div class="stack">
          <label class="range">
            <span class="range-head"><span>Размер текста</span><strong id="fontValue"></strong></span>
            <input id="fontSize" type="range" min="30" max="96" value="${state.fontSize}" />
          </label>
          <label class="range">
            <span class="range-head"><span>Ширина чтения</span><strong id="readingWidthValue"></strong></span>
            <input id="readingWidth" type="range" min="30" max="100" value="${state.readingWidth}" />
          </label>
          <label class="range">
            <span class="range-head"><span>Скорость</span><strong id="speedValue"></strong></span>
            <input id="speed" type="range" min="4" max="150" value="${state.speed}" />
          </label>
          <div class="segmented" aria-label="Тема">
            <button id="darkTheme" type="button">Темная</button>
            <button id="lightTheme" type="button">Светлая</button>
          </div>
          <div class="row">
            <button class="grow" id="mirrorBtn">Зеркало</button>
            <button class="grow" id="fullscreenBtn">На весь экран</button>
          </div>
          <label class="toggle">
            <span>Режим фокуса</span>
            <input id="focusMode" type="checkbox" role="switch" aria-label="Режим фокуса" />
          </label>
        </div>
      </section>

      <section class="panel">
        <h2>Разделы</h2>
        <select id="sectionSelect" aria-label="Перейти к разделу"></select>
      </section>

      <section class="panel">
        <h2>Сохраненные сценарии</h2>
        <div class="stack">
          <input id="scriptName" type="text" placeholder="Название сценария" aria-label="Название сценария" />
          <div class="row">
            <button class="primary grow" id="saveScript">Сохранить сценарий</button>
            <button class="grow" id="exportScriptBtn">Экспорт в .md</button>
          </div>
          <div class="scripts" id="savedScripts"></div>
        </div>
      </section>

    </aside>

    <section class="stage">
      <header class="topbar">
        <div class="row">
          <button class="primary" id="playBtn">Старт</button>
          <button class="tool-button" id="rewindBtn" title="В начало" aria-label="В начало">↺</button>
          <button class="tool-button" id="backBtn" title="Предыдущий раздел" aria-label="Предыдущий раздел">←</button>
          <button class="tool-button" id="nextBtn" title="Следующий раздел" aria-label="Следующий раздел">→</button>
        </div>
        <div class="progress" aria-hidden="true"><span id="progressBar"></span></div>
        <div class="status" id="status">Готово</div>
      </header>

      <div class="reader-wrap">
        <div class="guide"></div>
        <div class="reader" id="reader" tabindex="0" aria-label="Поле чтения телесуфлера">
          <div class="content" id="content"></div>
        </div>
      </div>

      <footer class="bottombar">
        <div class="status" id="lineStatus">Строка 1 из 1</div>
        <div class="footer-metrics">
          <div class="status" id="wordCount">0 слов</div>
          <div class="status" id="readingTime">ETA 00m 00s</div>
        </div>
      </footer>
    </section>
  </main>
`;

const els = {
  shell: document.getElementById("shell"),
  scriptInput: document.getElementById("scriptInput"),
  textFile: document.getElementById("textFile"),
  audioFile: document.getElementById("audioFile"),
  audioPlayer: document.getElementById("audioPlayer"),
  transcriptInput: document.getElementById("transcriptInput"),
  micBtn: document.getElementById("micBtn"),
  fileTranscribeBtn: document.getElementById("fileTranscribeBtn"),
  appendTranscript: document.getElementById("appendTranscript"),
  voiceTrack: document.getElementById("voiceTrack"),
  applyText: document.getElementById("applyText"),
  clearText: document.getElementById("clearText"),
  fontSize: document.getElementById("fontSize"),
  readingWidth: document.getElementById("readingWidth"),
  speed: document.getElementById("speed"),
  fontValue: document.getElementById("fontValue"),
  readingWidthValue: document.getElementById("readingWidthValue"),
  speedValue: document.getElementById("speedValue"),
  darkTheme: document.getElementById("darkTheme"),
  lightTheme: document.getElementById("lightTheme"),
  mirrorBtn: document.getElementById("mirrorBtn"),
  focusMode: document.getElementById("focusMode"),
  fullscreenBtn: document.getElementById("fullscreenBtn"),
  sectionSelect: document.getElementById("sectionSelect"),
  scriptName: document.getElementById("scriptName"),
  saveScript: document.getElementById("saveScript"),
  exportScriptBtn: document.getElementById("exportScriptBtn"),
  savedScripts: document.getElementById("savedScripts"),
  playBtn: document.getElementById("playBtn"),
  rewindBtn: document.getElementById("rewindBtn"),
  backBtn: document.getElementById("backBtn"),
  nextBtn: document.getElementById("nextBtn"),
  reader: document.getElementById("reader"),
  content: document.getElementById("content"),
  progressBar: document.getElementById("progressBar"),
  status: document.getElementById("status"),
  lineStatus: document.getElementById("lineStatus"),
  wordCount: document.getElementById("wordCount"),
  readingTime: document.getElementById("readingTime"),
};

function stripCaptions(text) {
  return text
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => !/^\d+$/.test(line.trim()))
    .filter((line) => !/^\d{2}:\d{2}:\d{2}[,.]\d{3}\s+-->/i.test(line.trim()))
    .join("\n")
    .trim();
}

function getLines() {
  return state.text
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function countWords(text) {
  const trimmed = text.trim();
  return trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
}

function wordLabel(count) {
  const lastTwo = count % 100;
  const last = count % 10;
  if (lastTwo > 10 && lastTwo < 20) return "слов";
  if (last === 1) return "слово";
  if (last >= 2 && last <= 4) return "слова";
  return "слов";
}

function updateWordCount(text = els.scriptInput.value) {
  const count = countWords(text);
  els.wordCount.textContent = `${count} ${wordLabel(count)}`;
  els.readingTime.textContent = formatReadingTime(count);
}

function formatReadingTime(wordCount) {
  const totalSeconds = Math.ceil((wordCount / AVERAGE_READING_SPEED) * 60);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `ETA ${String(minutes).padStart(2, "0")}m ${String(seconds).padStart(2, "0")}s`;
}

function getSections(lines = getLines()) {
  const sections = [{ title: "Начало", line: 0 }];
  lines.forEach((line, index) => {
    const isHeading = /^(section|chapter|part|раздел|глава|часть|блок)\s*[:.-]/i.test(line) || /^#{1,3}\s+/.test(line);
    if (isHeading) {
      sections.push({ title: line.replace(/^#{1,3}\s+/, ""), line: index });
    }
  });

  if (sections.length === 1) {
    lines.forEach((line, index) => {
      if (index > 0 && line.length < 48 && /[:?]$/.test(line)) {
        sections.push({ title: line, line: index });
      }
    });
  }

  return sections;
}

function renderScript() {
  const lines = getLines();
  els.content.innerHTML = "";

  if (!lines.length) {
    els.content.innerHTML = `<div class="empty">Сценарий не загружен</div>`;
  } else {
    const fragment = document.createDocumentFragment();
    lines.forEach((line, index) => {
      const span = document.createElement("span");
      span.className = "line";
      span.dataset.index = String(index);
      appendLineContent(span, line);
      fragment.append(span);
    });
    els.content.append(fragment);
  }

  renderSections(lines);
  cacheLineMetrics();
  updateActiveLine();
  updateProgress();
  updateWordCount(state.text);
}

function appendLineContent(container, line) {
  const tokenPattern = /(\*\*[^*]+\*\*|\[[^\]\n]+\])/g;
  let cursor = 0;

  for (const match of line.matchAll(tokenPattern)) {
    if (match.index > cursor) container.append(document.createTextNode(line.slice(cursor, match.index)));
    const token = match[0];
    if (token.startsWith("**")) {
      const emphasis = document.createElement("strong");
      emphasis.textContent = token.slice(2, -2);
      container.append(emphasis);
    } else {
      const direction = document.createElement("span");
      direction.className = "stage-direction";
      direction.textContent = token;
      container.append(direction);
    }
    cursor = match.index + token.length;
  }

  if (cursor < line.length) container.append(document.createTextNode(line.slice(cursor)));
}

function cacheLineMetrics() {
  state.lineElements = [...els.content.querySelectorAll(".line")];
  state.lineCenters = state.lineElements.map((line) => line.offsetTop + line.offsetHeight / 2);
  state.readerCenterOffset = els.reader.clientHeight * 0.5;
  state.maxScrollTop = Math.max(0, els.reader.scrollHeight - els.reader.clientHeight);
  state.lineElements.forEach((line) => line.classList.remove("active", "past"));
  state.activeLine = -1;
}

function scheduleMetricsRefresh() {
  if (state.metricsRaf) return;
  state.metricsRaf = requestAnimationFrame(() => {
    state.metricsRaf = null;
    cacheLineMetrics();
    updateActiveLine();
    updateProgress();
  });
}

function renderSections(lines) {
  const sections = getSections(lines);
  els.sectionSelect.innerHTML = "";
  sections.forEach((section) => {
    const option = document.createElement("option");
    option.value = String(section.line);
    option.textContent = section.title;
    els.sectionSelect.append(option);
  });
}

function updateControls() {
  document.documentElement.style.setProperty("--reader-size", `${state.fontSize}px`);
  document.documentElement.style.setProperty("--reader-width", `${state.readingWidth}%`);
  els.fontValue.textContent = `${state.fontSize}px`;
  els.readingWidthValue.textContent = `${state.readingWidth}%`;
  els.speedValue.textContent = `${state.speed}px/s`;
  els.playBtn.textContent = state.playing ? "Пауза" : "Старт";
  els.playBtn.disabled = state.voiceTracking;
  els.mirrorBtn.classList.toggle("active", state.mirror);
  els.mirrorBtn.textContent = state.mirror ? "Зеркало вкл." : "Зеркало";
  els.reader.classList.toggle("mirror", state.mirror);
  els.focusMode.checked = state.focusMode;
  els.reader.classList.toggle("focus-mode", state.focusMode);
  els.darkTheme.classList.toggle("active", state.theme === "dark");
  els.lightTheme.classList.toggle("active", state.theme === "light");
  els.micBtn.textContent = state.micTranscribing ? "Стоп микрофон" : "Микрофон";
  els.fileTranscribeBtn.textContent = state.fileTranscribing ? "Распознается..." : "Файл";
  els.voiceTrack.checked = state.voiceTracking;
  els.voiceTrack.disabled = !SpeechRecognition || state.micTranscribing;
  els.micBtn.disabled = !SpeechRecognition || state.fileTranscribing || state.voiceTracking;
  els.fileTranscribeBtn.disabled = !state.audioFile || state.fileTranscribing;
  if (!SpeechRecognition) {
    els.status.textContent = "Микрофонное распознавание недоступно в этом браузере";
  }
}

function setTheme(theme) {
  state.theme = theme;
  document.documentElement.dataset.theme = theme;
  localStorage.setItem("teleprompter-theme", theme);
  updateControls();
}

function play() {
  if (state.voiceTracking) return;
  if (state.playing) return;
  state.playing = true;
  state.lastFrame = performance.now();
  state.scrollRaf = requestAnimationFrame(tick);
  updateControls();
}

function pause() {
  state.playing = false;
  if (state.scrollRaf) cancelAnimationFrame(state.scrollRaf);
  state.scrollRaf = null;
  updateControls();
}

function togglePlay() {
  state.playing ? pause() : play();
}

function tick(now) {
  if (!state.playing) return;
  const delta = Math.min(80, now - state.lastFrame) / 1000;
  state.lastFrame = now;
  els.reader.scrollTop = Math.min(state.maxScrollTop, els.reader.scrollTop + state.speed * delta);

  const atEnd = els.reader.scrollTop >= state.maxScrollTop - 2;
  if (atEnd) {
    pause();
    els.status.textContent = "Конец сценария";
    return;
  }
  state.scrollRaf = requestAnimationFrame(tick);
}

function rewind() {
  pause();
  els.reader.scrollTo({ top: 0, behavior: "smooth" });
  setTimeout(() => {
    updateActiveLine();
    updateProgress();
  }, 220);
}

function jumpToLine(index) {
  const line = state.lineElements[index];
  if (!line) return;
  const target = line.offsetTop - els.reader.clientHeight * 0.48;
  els.reader.scrollTo({ top: Math.max(0, target), behavior: "smooth" });
  setTimeout(() => {
    updateActiveLine();
    updateProgress();
  }, 260);
}

function jumpSection(direction) {
  const sections = getSections();
  const current = state.activeLine;
  let target = sections[0];
  if (direction > 0) {
    target = sections.find((section) => section.line > current + 1) || sections[sections.length - 1];
  } else {
    target = [...sections].reverse().find((section) => section.line < current - 1) || sections[0];
  }
  jumpToLine(target.line);
}

function updateActiveLine() {
  const { lineCenters, lineElements } = state;
  if (!lineElements.length) {
    state.activeLine = -1;
    els.lineStatus.textContent = "Сценарий не загружен";
    return;
  }

  const target = els.reader.scrollTop + state.readerCenterOffset;
  let low = 0;
  let high = lineCenters.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (lineCenters[middle] < target) low = middle + 1;
    else high = middle;
  }

  const best = low > 0 && target - lineCenters[low - 1] < lineCenters[low] - target ? low - 1 : low;
  const previous = state.activeLine;
  if (best !== previous) {
    if (previous >= 0) {
      lineElements[previous].classList.remove("active");
      if (best > previous) {
        for (let index = previous; index < best; index += 1) lineElements[index].classList.add("past");
      } else {
        for (let index = best; index < previous; index += 1) lineElements[index].classList.remove("past");
      }
    } else {
      for (let index = 0; index < best; index += 1) lineElements[index].classList.add("past");
    }
    lineElements[best].classList.add("active");
    state.activeLine = best;
  }

  els.lineStatus.textContent = `Строка ${best + 1} из ${lineElements.length}`;
  const matchingSection = [...els.sectionSelect.options].reverse().find((option) => Number(option.value) <= best);
  if (matchingSection) els.sectionSelect.value = matchingSection.value;
}

function updateProgress() {
  const max = Math.max(1, state.maxScrollTop);
  const progress = Math.min(100, Math.max(0, (els.reader.scrollTop / max) * 100));
  els.progressBar.style.width = `${progress}%`;
  els.status.textContent = `${Math.round(progress)}%`;
}

function getSavedScripts() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function setSavedScripts(scripts) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(scripts));
  renderSavedScripts();
}

function renderSavedScripts() {
  const scripts = getSavedScripts();
  els.savedScripts.innerHTML = "";

  if (!scripts.length) {
    els.savedScripts.innerHTML = `<div class="status">Нет сохраненных сценариев.</div>`;
    return;
  }

  scripts.forEach((script) => {
    const item = document.createElement("div");
    item.className = "script-item";
    item.innerHTML = `
      <button class="load-script" data-id="${script.id}">
        <strong>${escapeHtml(script.name)}</strong>
        <small>${new Date(script.updatedAt).toLocaleString()}</small>
      </button>
      <button class="tool-button danger delete-script" data-id="${script.id}" title="Удалить ${escapeHtml(script.name)}" aria-label="Удалить ${escapeHtml(script.name)}">×</button>
    `;
    els.savedScripts.append(item);
  });
}

function saveCurrentScript() {
  const name = els.scriptName.value.trim() || `Сценарий ${new Date().toLocaleDateString("ru-RU")}`;
  const scripts = getSavedScripts();
  const existingIndex = scripts.findIndex((script) => script.name.toLowerCase() === name.toLowerCase());
  const next = {
    id: existingIndex >= 0 ? scripts[existingIndex].id : createId(),
    name,
    text: state.text,
    updatedAt: Date.now(),
  };

  if (existingIndex >= 0) {
    scripts[existingIndex] = next;
  } else {
    scripts.unshift(next);
  }

  setSavedScripts(scripts.slice(0, 30));
  els.status.textContent = "Сценарий сохранен";
}

function exportCurrentScript() {
  const date = new Date().toISOString().slice(0, 10);
  const blob = new Blob([state.text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `teleprompter-script-${date}.md`;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  els.status.textContent = "Сценарий экспортирован";
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[char]);
}

function createId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `script-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function setText(text) {
  state.text = stripCaptions(text);
  els.scriptInput.value = state.text;
  updateWordCount(state.text);
  renderScript();
}

function setupRecognition() {
  if (!SpeechRecognition) return null;
  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "ru-RU";

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (result.isFinal) {
        state.micTranscript += `${result[0].transcript.trim()} `;
      } else {
        interim += result[0].transcript;
      }
    }
    els.transcriptInput.value = `${state.micTranscript}${interim}`.trim();
  };

  recognition.onend = () => {
    state.micTranscribing = false;
    updateControls();
  };

  recognition.onerror = (event) => {
    els.status.textContent = `Микрофон остановлен: ${event.error}`;
    state.micTranscribing = false;
    updateControls();
  };

  return recognition;
}

function toggleMicTranscription() {
  if (!SpeechRecognition || state.voiceTracking) return;
  if (!state.recognition) state.recognition = setupRecognition();

  if (state.micTranscribing) {
    state.recognition.stop();
    state.micTranscribing = false;
  } else {
    state.micTranscript = "";
    els.transcriptInput.value = "";
    state.recognition.start();
    state.micTranscribing = true;
    els.status.textContent = "Слушаю русскую речь";
  }
  updateControls();
}

function getTrackableWords(line) {
  return line
    .replace(/\*\*/g, "")
    .replace(/\[[^\]\n]+\]/g, "")
    .toLocaleLowerCase("ru-RU")
    .match(/[\p{L}\p{N}]+/gu) || [];
}

function findVoiceTarget(transcript) {
  const spoken = transcript.toLocaleLowerCase("ru-RU").match(/[\p{L}\p{N}]+/gu) || [];
  if (!spoken.length || state.activeLine < 0) return state.activeLine;

  const recentWords = new Set(spoken.slice(-18));
  const lines = getLines();
  const start = state.activeLine;
  const end = Math.min(lines.length - 1, start + 6);

  for (let index = start; index <= end; index += 1) {
    const expected = getTrackableWords(lines[index]);
    if (!expected.length) continue;
    const matches = expected.filter((word) => recentWords.has(word)).length;
    const threshold = Math.min(3, Math.max(1, Math.ceil(expected.length * 0.35)));
    if (matches >= threshold) return Math.min(index + 1, lines.length - 1);
  }

  return start;
}

function setupVoiceRecognition() {
  if (!SpeechRecognition) return null;
  const recognition = new SpeechRecognition();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "ru-RU";

  recognition.onresult = (event) => {
    let transcript = "";
    for (let index = event.resultIndex; index < event.results.length; index += 1) {
      transcript += ` ${event.results[index][0].transcript}`;
    }
    const target = findVoiceTarget(transcript);
    if (target > state.activeLine) jumpToLine(target);
  };

  recognition.onend = () => {
    if (!state.voiceTracking) return;
    try {
      recognition.start();
    } catch {
      state.voiceTracking = false;
      els.status.textContent = "Voice Track остановлен";
      updateControls();
    }
  };

  recognition.onerror = (event) => {
    if (event.error === "aborted" || event.error === "no-speech") return;
    state.voiceTracking = false;
    els.status.textContent = `Voice Track остановлен: ${event.error}`;
    updateControls();
  };

  return recognition;
}

function toggleVoiceTrack() {
  if (!SpeechRecognition) return;
  if (!state.voiceRecognition) state.voiceRecognition = setupVoiceRecognition();

  if (state.voiceTracking) {
    state.voiceTracking = false;
    state.voiceRecognition.stop();
    els.status.textContent = "Voice Track выключен";
  } else {
    pause();
    state.voiceTracking = true;
    try {
      state.voiceRecognition.start();
      els.status.textContent = "Voice Track слушает вашу речь";
    } catch (error) {
      state.voiceTracking = false;
      els.status.textContent = `Voice Track недоступен: ${error.message || error}`;
    }
  }
  updateControls();
}

async function transcribeUploadedFile() {
  if (!state.audioFile || state.fileTranscribing) return;

  try {
    state.fileTranscribing = true;
    updateControls();
    els.status.textContent = "Подготовка аудио";

    const audio = await decodeAudioFile(state.audioFile);
    els.status.textContent = "Загрузка Whisper";
    const transcriber = await getWhisperTranscriber();

    els.status.textContent = "Распознаю русский файл";
    const result = await transcriber(audio, {
      language: "russian",
      task: "transcribe",
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });

    const text = Array.isArray(result) ? result.map((item) => item.text).join(" ") : result.text;
    els.transcriptInput.value = cleanTranscript(text);
    els.status.textContent = "Файл распознан";
  } catch (error) {
    console.error(error);
    els.status.textContent = "Не удалось распознать файл";
    els.transcriptInput.value = `Ошибка распознавания файла: ${error.message || error}`;
  } finally {
    state.fileTranscribing = false;
    updateControls();
  }
}

async function getWhisperTranscriber() {
  if (state.whisper) return state.whisper;
  const { pipeline, env } = await import("https://cdn.jsdelivr.net/npm/@xenova/transformers@2.17.2/dist/transformers.min.js");
  env.allowLocalModels = false;
  env.useBrowserCache = true;
  state.whisper = await pipeline("automatic-speech-recognition", WHISPER_MODEL, {
    quantized: true,
  });
  return state.whisper;
}

async function decodeAudioFile(file) {
  const arrayBuffer = await file.arrayBuffer();
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass) {
    throw new Error("Web Audio API недоступен в этом браузере.");
  }

  const audioContext = new AudioContextClass();
  try {
    const decoded = await audioContext.decodeAudioData(arrayBuffer.slice(0));
    await audioContext.close?.();
    return mixToMono16k(decoded);
  } catch (error) {
    await audioContext.close?.();
    els.status.textContent = "Извлекаю звук из медиа";
    return captureMediaElementAudio(file);
  }
}

async function captureMediaElementAudio(file) {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  const media = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
  const audioContext = new AudioContextClass({ sampleRate: 16000 });
  const chunks = [];

  media.src = URL.createObjectURL(file);
  media.volume = 0;
  media.playsInline = true;
  media.preload = "auto";
  media.style.display = "none";
  document.body.append(media);

  try {
    await waitForMedia(media, "loadedmetadata");
    const stream = media.captureStream?.() || media.mozCaptureStream?.();
    if (!stream) {
      throw new Error("Этот браузер не поддерживает извлечение звука из видео.");
    }

    const source = audioContext.createMediaStreamSource(stream);
    const processor = audioContext.createScriptProcessor(4096, 1, 1);
    source.connect(processor);
    processor.connect(audioContext.destination);
    processor.onaudioprocess = (event) => {
      chunks.push(new Float32Array(event.inputBuffer.getChannelData(0)));
    };

    media.playbackRate = 2;
    await media.play();
    await waitForMedia(media, "ended");

    processor.disconnect();
    source.disconnect();
    return flattenAudioChunks(chunks);
  } finally {
    await audioContext.close?.();
    URL.revokeObjectURL(media.src);
    media.remove();
  }
}

function waitForMedia(media, eventName) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      media.removeEventListener(eventName, onEvent);
      media.removeEventListener("error", onError);
    };
    const onEvent = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error("Не удалось прочитать медиафайл."));
    };
    media.addEventListener(eventName, onEvent, { once: true });
    media.addEventListener("error", onError, { once: true });
  });
}

function flattenAudioChunks(chunks) {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const audio = new Float32Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    audio.set(chunk, offset);
    offset += chunk.length;
  });
  return audio;
}

function mixToMono16k(buffer) {
  const sourceRate = buffer.sampleRate;
  const sourceLength = buffer.length;
  const mono = new Float32Array(sourceLength);

  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < sourceLength; i += 1) {
      mono[i] += data[i] / buffer.numberOfChannels;
    }
  }

  if (sourceRate === 16000) return mono;

  const targetLength = Math.max(1, Math.round((sourceLength * 16000) / sourceRate));
  const resampled = new Float32Array(targetLength);
  const ratio = sourceRate / 16000;

  for (let i = 0; i < targetLength; i += 1) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, sourceLength - 1);
    const weight = position - left;
    resampled[i] = mono[left] * (1 - weight) + mono[right] * weight;
  }

  return resampled;
}

function cleanTranscript(text = "") {
  return text.replace(/\s+/g, " ").trim();
}

function handleFile(file, kind) {
  if (!file) return;
  if (kind === "text") {
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result || ""));
    reader.readAsText(file);
  } else {
    state.audioFile = file;
    els.audioPlayer.src = URL.createObjectURL(file);
    els.audioPlayer.load();
    els.status.textContent = "Файл загружен";
    updateControls();
  }
}

function toggleFullscreen() {
  const target = document.documentElement;
  if (!document.fullscreenElement) {
    target.requestFullscreen?.();
    els.shell.classList.add("fullscreen");
  } else {
    document.exitFullscreen?.();
    els.shell.classList.remove("fullscreen");
  }
}

els.scriptInput.value = state.text;
renderScript();
renderSavedScripts();
updateControls();

const resizeObserver = new ResizeObserver(scheduleMetricsRefresh);
resizeObserver.observe(els.reader);
resizeObserver.observe(els.content);

els.applyText.addEventListener("click", () => setText(els.scriptInput.value));
els.scriptInput.addEventListener("input", () => {
  state.text = els.scriptInput.value;
  updateWordCount(state.text);
});
els.clearText.addEventListener("click", () => setText(""));
els.textFile.addEventListener("change", (event) => handleFile(event.target.files[0], "text"));
els.audioFile.addEventListener("change", (event) => handleFile(event.target.files[0], "audio"));
els.micBtn.addEventListener("click", toggleMicTranscription);
els.voiceTrack.addEventListener("change", toggleVoiceTrack);
els.fileTranscribeBtn.addEventListener("click", transcribeUploadedFile);
els.appendTranscript.addEventListener("click", () => {
  const transcript = els.transcriptInput.value.trim();
  if (!transcript) return;
  setText(`${state.text}\n\n${transcript}`.trim());
  els.transcriptInput.value = "";
  state.micTranscript = "";
});
els.fontSize.addEventListener("input", () => {
  state.fontSize = Number(els.fontSize.value);
  updateControls();
  scheduleMetricsRefresh();
});
els.readingWidth.addEventListener("input", () => {
  state.readingWidth = Number(els.readingWidth.value);
  updateControls();
  scheduleMetricsRefresh();
});
els.speed.addEventListener("input", () => {
  state.speed = Number(els.speed.value);
  updateControls();
});
els.darkTheme.addEventListener("click", () => setTheme("dark"));
els.lightTheme.addEventListener("click", () => setTheme("light"));
els.mirrorBtn.addEventListener("click", () => {
  state.mirror = !state.mirror;
  updateControls();
});
els.focusMode.addEventListener("change", () => {
  state.focusMode = els.focusMode.checked;
  updateControls();
});
els.fullscreenBtn.addEventListener("click", toggleFullscreen);
els.playBtn.addEventListener("click", togglePlay);
els.rewindBtn.addEventListener("click", rewind);
els.backBtn.addEventListener("click", () => jumpSection(-1));
els.nextBtn.addEventListener("click", () => jumpSection(1));
els.sectionSelect.addEventListener("change", () => jumpToLine(Number(els.sectionSelect.value)));
els.saveScript.addEventListener("click", saveCurrentScript);
els.exportScriptBtn.addEventListener("click", exportCurrentScript);
els.reader.addEventListener("scroll", () => {
  if (state.scrollUpdateRaf) return;
  state.scrollUpdateRaf = requestAnimationFrame(() => {
    state.scrollUpdateRaf = null;
    updateActiveLine();
    updateProgress();
  });
});

els.savedScripts.addEventListener("click", (event) => {
  const load = event.target.closest(".load-script");
  const del = event.target.closest(".delete-script");
  const scripts = getSavedScripts();

  if (load) {
    const script = scripts.find((item) => item.id === load.dataset.id);
    if (script) {
      setText(script.text);
      els.scriptName.value = script.name;
      rewind();
    }
  }

  if (del) {
    setSavedScripts(scripts.filter((item) => item.id !== del.dataset.id));
  }
});

document.addEventListener("fullscreenchange", () => {
  els.shell.classList.toggle("fullscreen", Boolean(document.fullscreenElement));
});

document.addEventListener("keydown", (event) => {
  const editing = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
  if (editing) return;

  if (event.code === "Space") {
    event.preventDefault();
    togglePlay();
  } else if (event.key.toLowerCase() === "r") {
    rewind();
  } else if (event.key.toLowerCase() === "f") {
    toggleFullscreen();
  } else if (event.key.toLowerCase() === "m") {
    state.mirror = !state.mirror;
    updateControls();
  } else if (event.key === "ArrowUp") {
    state.speed = Math.min(150, state.speed + 4);
    els.speed.value = state.speed;
    updateControls();
  } else if (event.key === "ArrowDown") {
    state.speed = Math.max(4, state.speed - 4);
    els.speed.value = state.speed;
    updateControls();
  } else if (event.key === "ArrowRight") {
    jumpSection(1);
  } else if (event.key === "ArrowLeft") {
    jumpSection(-1);
  }
});

document.querySelectorAll(".dropzone").forEach((zone) => {
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    zone.style.borderStyle = "solid";
  });
  zone.addEventListener("dragleave", () => {
    zone.style.borderStyle = "dashed";
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.style.borderStyle = "dashed";
    const file = event.dataTransfer.files[0];
    const kind = zone.querySelector("#textFile") ? "text" : "audio";
    handleFile(file, kind);
  });
});
