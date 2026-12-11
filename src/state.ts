import { get, set } from "idb-keyval";
import { getDictionary, type Lang } from "./i18n";

export type Theme = "dark" | "light";

export interface AppSettings {
  lang: Lang;
  theme: Theme;
  fontSize: number;
  readingWidth: number;
  wpm: number;
  guideOffset: number;
  countdownEnabled: boolean;
  focusMode: boolean;
}

export interface DraftState {
  title: string;
  text: string;
  updatedAt: number;
  isSample: boolean;
}

export interface SavedScript {
  id: string;
  name: string;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export interface ScriptSnapshot {
  title: string;
  text: string;
  isSample: boolean;
}

const MAX_UNDO_SNAPSHOTS = 20;

export class ScriptUndoStack {
  private readonly stack: ScriptSnapshot[] = [];

  public push(snapshot: ScriptSnapshot): void {
    const top = this.stack[this.stack.length - 1];
    if (top && top.text === snapshot.text && top.title === snapshot.title) {
      return;
    }
    this.stack.push({
      title: snapshot.title,
      text: snapshot.text,
      isSample: snapshot.isSample,
    });
    if (this.stack.length > MAX_UNDO_SNAPSHOTS) {
      this.stack.shift();
    }
  }

  public pop(): ScriptSnapshot | null {
    return this.stack.pop() ?? null;
  }

  public canUndo(): boolean {
    return this.stack.length > 0;
  }

  public clear(): void {
    this.stack.length = 0;
  }
}

const SETTINGS_KEY = "teleprompter:settings:v1";
const DRAFT_KEY = "teleprompter:draft:v1";
const SCRIPTS_IDB_KEY = "teleprompter:scripts:v1";

export const DEFAULT_SETTINGS: AppSettings = {
  lang: "en",
  theme: "dark",
  fontSize: 54,
  readingWidth: 62,
  wpm: 140,
  guideOffset: 22,
  countdownEnabled: true,
  focusMode: false,
};

export const SETTING_LIMITS = {
  fontSize: { min: 28, max: 96 },
  readingWidth: { min: 30, max: 100 },
  wpm: { min: 80, max: 220 },
  guideOffset: { min: 15, max: 50 },
} as const;

function clamp(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      lang: parsed.lang === "ru" ? "ru" : "en",
      theme: parsed.theme === "light" ? "light" : "dark",
      fontSize: clamp(
        Number(parsed.fontSize),
        SETTING_LIMITS.fontSize.min,
        SETTING_LIMITS.fontSize.max,
        DEFAULT_SETTINGS.fontSize
      ),
      readingWidth: clamp(
        Number(parsed.readingWidth),
        SETTING_LIMITS.readingWidth.min,
        SETTING_LIMITS.readingWidth.max,
        DEFAULT_SETTINGS.readingWidth
      ),
      wpm: clamp(
        Number(parsed.wpm),
        SETTING_LIMITS.wpm.min,
        SETTING_LIMITS.wpm.max,
        DEFAULT_SETTINGS.wpm
      ),
      guideOffset: clamp(
        Number(parsed.guideOffset),
        SETTING_LIMITS.guideOffset.min,
        SETTING_LIMITS.guideOffset.max,
        DEFAULT_SETTINGS.guideOffset
      ),
      countdownEnabled:
        typeof parsed.countdownEnabled === "boolean"
          ? parsed.countdownEnabled
          : DEFAULT_SETTINGS.countdownEnabled,
      focusMode:
        typeof parsed.focusMode === "boolean"
          ? parsed.focusMode
          : DEFAULT_SETTINGS.focusMode,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function loadDraft(lang: Lang): DraftState {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DraftState>;
      if (typeof parsed.text === "string") {
        return {
          title: typeof parsed.title === "string" ? parsed.title : "",
          text: parsed.text,
          updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
          isSample: Boolean(parsed.isSample),
        };
      }
    }
  } catch {
    // Fall through to default sample script
  }

  const dict = getDictionary(lang);
  return {
    title: dict.sampleTitle,
    text: dict.sampleScript,
    updatedAt: Date.now(),
    isSample: true,
  };
}

export function saveDraft(draft: DraftState): void {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function createId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `script-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

// In-memory fallback if IndexedDB is blocked (e.g. restricted private window)
let memoryFallbackScripts: SavedScript[] | null = null;
let idbUnavailable = false;

export function isIndexedDbUnavailable(): boolean {
  return idbUnavailable;
}

async function readScriptsStore(): Promise<SavedScript[]> {
  if (memoryFallbackScripts !== null) {
    return [...memoryFallbackScripts];
  }
  try {
    const stored = await get<SavedScript[]>(SCRIPTS_IDB_KEY);
    if (Array.isArray(stored)) {
      return stored.filter(
        (item): item is SavedScript =>
          Boolean(item) &&
          typeof item.id === "string" &&
          typeof item.name === "string" &&
          typeof item.text === "string"
      );
    }
    return [];
  } catch {
    idbUnavailable = true;
    memoryFallbackScripts = [];
    return [];
  }
}

async function writeScriptsStore(scripts: SavedScript[]): Promise<void> {
  if (memoryFallbackScripts !== null) {
    memoryFallbackScripts = [...scripts];
    return;
  }
  try {
    await set(SCRIPTS_IDB_KEY, scripts);
  } catch {
    idbUnavailable = true;
    memoryFallbackScripts = [...scripts];
  }
}

export async function listScripts(): Promise<SavedScript[]> {
  const scripts = await readScriptsStore();
  return scripts.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function upsertScript(name: string, text: string): Promise<{
  script: SavedScript;
  scripts: SavedScript[];
}> {
  if (!text.trim()) {
    throw new Error("EMPTY_SCRIPT");
  }

  const scripts = await readScriptsStore();
  const normalizedName = name.trim();
  const existingIndex = scripts.findIndex(
    (item) => item.name.toLocaleLowerCase() === normalizedName.toLocaleLowerCase()
  );
  const now = Date.now();

  let saved: SavedScript;
  if (existingIndex >= 0) {
    saved = {
      ...scripts[existingIndex],
      name: normalizedName,
      text,
      updatedAt: now,
    };
    scripts.splice(existingIndex, 1);
    scripts.unshift(saved);
  } else {
    saved = {
      id: createId(),
      name: normalizedName,
      text,
      createdAt: now,
      updatedAt: now,
    };
    scripts.unshift(saved);
  }

  await writeScriptsStore(scripts);
  return { script: saved, scripts };
}

export async function deleteScript(id: string): Promise<{
  deleted: SavedScript;
  index: number;
  scripts: SavedScript[];
} | null> {
  const scripts = await readScriptsStore();
  const index = scripts.findIndex((item) => item.id === id);
  if (index < 0) return null;

  const [deleted] = scripts.splice(index, 1);
  await writeScriptsStore(scripts);
  return { deleted, index, scripts };
}

export async function restoreScript(
  script: SavedScript,
  index = 0
): Promise<SavedScript[]> {
  const scripts = await readScriptsStore();
  const existing = scripts.findIndex((item) => item.id === script.id);
  if (existing >= 0) {
    scripts[existing] = script;
  } else {
    const targetIndex = Math.max(0, Math.min(index, scripts.length));
    scripts.splice(targetIndex, 0, script);
  }
  await writeScriptsStore(scripts);
  return scripts;
}
