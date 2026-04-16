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

export async function loadDraftFromServer(): Promise<MergeProjectData | null> {
  try {
    const res = await fetch("/api/project-store");
    if (!res.ok) return null;
    const { draft } = (await res.json()) as { draft: MergeProjectData | null };
    if (!draft?.projectId) return null;
    return parseProject(draft);
  } catch {
    return null;
  }
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;

export function saveDraftProject(data: MergeProjectData) {
  if (!isBrowser()) return;
  try {
    localStorage.setItem(STORAGE_KEYS.draft, JSON.stringify(data));
  } catch {}
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fetch("/api/project-store", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save-draft", data }),
    }).catch(() => {});
  }, 2000);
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
}
