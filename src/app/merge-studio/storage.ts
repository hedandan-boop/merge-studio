import { DEFAULT_PROJECT } from "./defaults";
import { STORAGE_KEYS } from "./helpers";
import { MergeProjectData, SavedProject } from "./types";

function isBrowser() {
  return typeof window !== "undefined";
}

function parseProject(parsed: MergeProjectData): MergeProjectData {
  return {
    ...DEFAULT_PROJECT,
    ...parsed,
    settings: { ...DEFAULT_PROJECT.settings, ...parsed.settings },
    chains: Array.isArray(parsed.chains) ? parsed.chains : DEFAULT_PROJECT.chains,
    generationHistory: Array.isArray(parsed.generationHistory) ? parsed.generationHistory : [],
  };
}

const DB_NAME = "merge-studio-db";
const DB_VERSION = 1;
const STORE_NAME = "projects";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

function migrateFromLocalStorage() {
  if (!isBrowser()) return;
  try {
    const migrated = localStorage.getItem("merge-studio-idb-migrated");
    if (migrated) return;

    const draftRaw = localStorage.getItem(STORAGE_KEYS.draft);
    if (draftRaw) {
      const data = JSON.parse(draftRaw) as MergeProjectData;
      idbSet("draft", data).catch(() => {});
    }

    const savedRaw = localStorage.getItem(STORAGE_KEYS.saved);
    if (savedRaw) {
      const data = JSON.parse(savedRaw) as SavedProject[];
      idbSet("savedProjects", data).catch(() => {});
    }

    localStorage.setItem("merge-studio-idb-migrated", "1");
  } catch {}
}

if (isBrowser()) migrateFromLocalStorage();

// ── IndexedDB (primary) ──

export async function loadDraftProjectAsync(): Promise<MergeProjectData> {
  if (!isBrowser()) return DEFAULT_PROJECT;
  try {
    const data = await idbGet<MergeProjectData>("draft");
    if (!data) return DEFAULT_PROJECT;
    return parseProject(data);
  } catch {
    return DEFAULT_PROJECT;
  }
}

export function loadDraftProject(): MergeProjectData {
  if (!isBrowser()) return DEFAULT_PROJECT;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.draft);
    if (!raw) return DEFAULT_PROJECT;
    return parseProject(JSON.parse(raw) as MergeProjectData);
  } catch {
    return DEFAULT_PROJECT;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let lsTimer: ReturnType<typeof setTimeout> | null = null;
let idbTimer: ReturnType<typeof setTimeout> | null = null;

function hasRealContent(data: MergeProjectData): boolean {
  const hasChainContent = data.chains.some((c) =>
    c.variants.length > 0 ||
    c.items.some((it) => it.detailedPrompt.length > 0) ||
    c.referenceImages.length > 0
  );
  const hasRefineContent = (data.refineSlots ?? []).some((s: Record<string, unknown>) =>
    (Array.isArray(s.variants) && s.variants.length > 0) ||
    (Array.isArray(s.icons) && s.icons.length > 0)
  );
  return hasChainContent || hasRefineContent;
}

export function saveDraftProject(data: MergeProjectData) {
  if (!isBrowser()) return;

  const isEmptyProject = !hasRealContent(data);

  if (lsTimer) clearTimeout(lsTimer);
  lsTimer = setTimeout(() => {
    try {
      if (isEmptyProject) {
        const existing = localStorage.getItem(STORAGE_KEYS.draft);
        if (existing && existing.length > 50000) return;
      }
      localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(data));
    } catch {}
  }, 600);

  if (idbTimer) clearTimeout(idbTimer);
  idbTimer = setTimeout(() => {
    idbSet("draft", data).catch(() => {});
  }, 300);

  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (isEmptyProject) return;
    fetch("/api/project-store", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save-draft", data }),
    }).catch(() => {});
  }, 3000);
}

export async function loadDraftFromServer(projectId?: string): Promise<MergeProjectData | null> {
  try {
    const url = projectId ? `/api/project-store?pid=${encodeURIComponent(projectId)}` : "/api/project-store";
    const res = await fetch(url);
    if (!res.ok) return null;
    const { draft } = (await res.json()) as { draft: MergeProjectData | null };
    if (!draft?.projectId) return null;
    return parseProject(draft);
  } catch {
    return null;
  }
}

export async function loadSavedProjectsAsync(): Promise<SavedProject[]> {
  if (!isBrowser()) return [];
  try {
    const data = await idbGet<SavedProject[]>("savedProjects");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function loadSavedProjects(): SavedProject[] {
  if (!isBrowser()) return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.saved);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as SavedProject[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveSavedProjects(items: SavedProject[]) {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(STORAGE_KEYS.saved, JSON.stringify(items));
  } catch {}
  idbSet("savedProjects", items).catch(() => {});
}
