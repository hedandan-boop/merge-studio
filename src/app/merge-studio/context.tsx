"use client";

import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_PROJECT } from "./defaults";
import { createDefaultProject, makeId, normalizePalette, syncChainItems, syncChainsFromSettings, touchProject } from "./helpers";
import { loadDraftProject, loadDraftProjectAsync, loadDraftFromServer, loadSavedProjects, loadSavedProjectsAsync, saveDraftProject, saveSavedProjects } from "./storage";
import { ChainVariant, GeneratedIcon, MergeChain, MergePlannerResponse, MergeProjectData, RefineIcon, RefineSlot, RefineVariant, RefineVariantRow, SavedProject } from "./types";

type RuntimeActivityStatus = "info" | "running" | "success" | "error";

type RuntimeActivityLog = {
  id: string;
  createdAt: number;
  updatedAt: number;
  stage: "upload" | "planning" | "sketch" | "system";
  title: string;
  chainName?: string;
  model?: string;
  endpoint?: string;
  status: RuntimeActivityStatus;
  summary?: string;
  prompt?: string;
  lines?: string[];
};

export type GenProgressState = {
  loading: boolean;
  progress: number;
  label: string;
  error: string;
};

type MergeStudioContextValue = {
  project: MergeProjectData;
  ready: boolean;
  setProject: (updater: (prev: MergeProjectData) => MergeProjectData) => void;
  resetProject: () => void;
  syncProjectChains: () => void;
  updateChain: (chainId: string, updater: (chain: MergeChain) => MergeChain) => void;
  applyPlannerResult: (chainId: string, payload: MergePlannerResponse) => void;
  applyChainVariant: (chainId: string, variant: ChainVariant) => void;
  saveNamedProject: (name: string) => void;
  savedProjects: SavedProject[];
  loadNamedProject: (id: string) => void;
  deleteNamedProject: (id: string) => void;
  activityLogs: RuntimeActivityLog[];
  pushActivityLog: (entry: Omit<RuntimeActivityLog, "id" | "createdAt" | "updatedAt">) => string;
  updateActivityLog: (
    id: string,
    updater: (prev: RuntimeActivityLog) => RuntimeActivityLog,
  ) => void;
  clearActivityLogs: () => void;
  genStates: Record<string, GenProgressState>;
  setGenProgress: (chainId: string, updater: GenProgressState | ((prev: GenProgressState) => GenProgressState)) => void;
  globalUndo: () => void;
  undoCount: number;
  selectedIcons: Set<string>;
  setSelectedIcons: React.Dispatch<React.SetStateAction<Set<string>>>;
  styleExpandProgress: Map<string, number>;
  setStyleExpandProgress: React.Dispatch<React.SetStateAction<Map<string, number>>>;
  importToRefine: (chainId: string, variantId: string, variantIndex: number, icons: GeneratedIcon[]) => void;
  updateRefineSlot: (chainId: string, updater: (slot: RefineSlot) => RefineSlot) => void;
};

const MergeStudioContext = createContext<MergeStudioContextValue | null>(null);

const MAIN_DISPLAY_LIMIT = 3;

function autoPoolOverflow(variants: ChainVariant[]): ChainVariant[] {
  const nonPool = variants.filter((v) => !v.inPool);
  if (nonPool.length <= MAIN_DISPLAY_LIMIT) return variants;
  const toPool = new Set(
    nonPool
      .sort((a, b) => a.variantIndex - b.variantIndex)
      .slice(0, nonPool.length - MAIN_DISPLAY_LIMIT)
      .map((v) => v.id),
  );
  return variants.map((v) => (toPool.has(v.id) ? { ...v, inPool: true } : v));
}

function migrateRefineSlots(slots: unknown): RefineSlot[] {
  if (!Array.isArray(slots)) return [];
  return slots.map((s: Record<string, unknown>) => {
    if (Array.isArray(s.variants)) return s as unknown as RefineSlot;
    if (Array.isArray(s.icons) && (s.icons as unknown[]).length > 0) {
      const icons = s.icons as RefineIcon[];
      const row: RefineVariantRow = {
        id: makeId("migrated_row"),
        sourceVariantId: undefined,
        variantIndex: 1,
        createdAt: Date.now(),
        icons: icons.map((ic) => ({ ...ic, originalUrl: (ic as Record<string, unknown>).originalUrl as string || ic.imageUrl })),
      };
      return { chainId: s.chainId, chainKind: s.chainKind, chainName: s.chainName, variants: [row] } as RefineSlot;
    }
    return { ...s, variants: [] } as unknown as RefineSlot;
  });
}

function normalizeProjectPalettes(project: MergeProjectData): MergeProjectData {
  return {
    ...project,
    refineSlots: migrateRefineSlots(project.refineSlots),
    chains: project.chains.map((chain) => ({
      ...chain,
      styleReferenceImages: chain.styleReferenceImages ?? [],
      palette: normalizePalette(chain.palette),
      variants: autoPoolOverflow(chain.variants),
      paletteHistory: Array.isArray(chain.paletteHistory)
        ? chain.paletteHistory.map((entry) => ({
            ...entry,
            palette: normalizePalette(entry.palette),
          }))
        : [],
    })),
  };
}

const UNDO_LIMIT = 30;

export function MergeStudioProvider({ children }: { children: ReactNode }) {
  const [project, setProjectRaw] = useState<MergeProjectData>(DEFAULT_PROJECT);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>([]);
  const [activityLogs, setActivityLogs] = useState<RuntimeActivityLog[]>([]);
  const [ready, setReady] = useState(false);
  const [genStates, setGenStates] = useState<Record<string, GenProgressState>>({});
  const [selectedIcons, setSelectedIcons] = useState<Set<string>>(new Set());
  const [styleExpandProgress, setStyleExpandProgress] = useState<Map<string, number>>(new Map());
  const undoStackRef = useRef<MergeProjectData[]>([]);
  const skipUndoRef = useRef(false);
  const lastUndoTime = useRef(0);
  const UNDO_BATCH_MS = 500;

  const setProjectState = useCallback((updater: MergeProjectData | ((prev: MergeProjectData) => MergeProjectData)) => {
    setProjectRaw((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      if (!skipUndoRef.current && prev.projectId) {
        const now = Date.now();
        if (now - lastUndoTime.current > UNDO_BATCH_MS) {
          undoStackRef.current = [prev, ...undoStackRef.current].slice(0, UNDO_LIMIT);
          redoStackRef.current = [];
          lastUndoTime.current = now;
        }
      }
      skipUndoRef.current = false;
      return next;
    });
  }, []);

  const redoStackRef = useRef<MergeProjectData[]>([]);

  const globalUndo = useCallback(() => {
    if (undoStackRef.current.length === 0) return;
    const [prev, ...rest] = undoStackRef.current;
    undoStackRef.current = rest;
    setProjectRaw((current) => {
      redoStackRef.current = [current, ...redoStackRef.current].slice(0, UNDO_LIMIT);
      return prev;
    });
    skipUndoRef.current = true;
  }, []);

  const globalRedo = useCallback(() => {
    if (redoStackRef.current.length === 0) return;
    const [next, ...rest] = redoStackRef.current;
    redoStackRef.current = rest;
    setProjectRaw((current) => {
      undoStackRef.current = [current, ...undoStackRef.current].slice(0, UNDO_LIMIT);
      return next;
    });
    skipUndoRef.current = true;
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "z" && !e.shiftKey) {
        e.preventDefault();
        globalUndo();
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "y") {
        e.preventDefault();
        globalRedo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [globalUndo, globalRedo]);

  const setGenProgress = useCallback((chainId: string, updater: GenProgressState | ((prev: GenProgressState) => GenProgressState)) => {
    setGenStates((prev) => {
      const cur = prev[chainId] ?? { loading: false, progress: 0, label: "", error: "" };
      const next = typeof updater === "function" ? updater(cur) : updater;
      return { ...prev, [chainId]: next };
    });
  }, []);

  useEffect(() => {
    skipUndoRef.current = true;
    const lsData = normalizeProjectPalettes(loadDraftProject());
    setProjectState(lsData);
    setSavedProjects(loadSavedProjects());
    setReady(true);

    loadDraftProjectAsync().then((idbData) => {
      const data = normalizeProjectPalettes(idbData);
      if (data.updatedAt > lsData.updatedAt) {
        skipUndoRef.current = true;
        setProjectState(data);
      }
      return data;
    }).then((localBest) => {
      loadDraftFromServer(localBest.projectId).then((serverData) => {
        if (serverData && serverData.projectId === localBest.projectId) {
          skipUndoRef.current = true;
          setProjectState(normalizeProjectPalettes(serverData));
        }
      });
    }).catch(() => {});

    loadSavedProjectsAsync().then((idbSaved) => {
      if (idbSaved.length > 0) setSavedProjects(idbSaved);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!ready) return;
    saveDraftProject(project);
  }, [project, ready]);

  useEffect(() => {
    if (!ready) return;
    saveSavedProjects(savedProjects);
  }, [savedProjects, ready]);

  const setProject = useCallback((updater: (prev: MergeProjectData) => MergeProjectData) => {
    setProjectState((prev) => touchProject(updater(prev)));
  }, [setProjectState]);

  const resetProject = useCallback(() => {
    setProjectState(createDefaultProject());
  }, [setProjectState]);

  const syncProjectChains = useCallback(() => {
    setProjectState((prev) =>
      touchProject({
        ...prev,
        chains: syncChainsFromSettings(prev.settings, prev.chains),
      }),
    );
  }, [setProjectState]);

  const updateChain = useCallback((chainId: string, updater: (chain: MergeChain) => MergeChain) => {
    setProjectState((prev) =>
      touchProject({
        ...prev,
        chains: prev.chains.map((chain) => (chain.id === chainId ? updater(chain) : chain)),
      }),
    );
  }, [setProjectState]);

  const applyPlannerResult = useCallback((chainId: string, payload: MergePlannerResponse) => {
    setProjectState((prev) =>
      touchProject({
        ...prev,
        chains: prev.chains.map((chain) => {
          if (chain.id !== chainId) return chain;
          const nextChainName = payload.detectedTheme?.trim() || chain.name;
          const nextItems = syncChainItems(chain.items, chain.itemCount, nextChainName).map((item, index) => ({
            ...item,
            prompt: payload.prompts[index] || item.prompt,
            detailedPrompt: payload.detailedElements[index] || item.detailedPrompt,
          }));
          return {
            ...chain,
            name: nextChainName,
            paletteMode: payload.source === "fallback" ? chain.paletteMode : "auto",
            palette: payload.palette.length > 0 ? normalizePalette(payload.palette) : normalizePalette(chain.palette),
            colorPromptText: payload.colorText || chain.colorPromptText,
            elementPromptText: payload.elementText || chain.elementPromptText,
            items: nextItems,
          };
        }),
      }),
    );
  }, [setProjectState]);

  const applyChainVariant = useCallback((chainId: string, variant: ChainVariant) => {
    setProjectState((prev) => {
      const nextChains = prev.chains.map((chain) => {
        if (chain.id !== chainId) return chain;
        const nextVariants = autoPoolOverflow(
          [...chain.variants, variant].sort((a, b) => b.createdAt - a.createdAt),
        );
        return {
          ...chain,
          variants: nextVariants,
          activeVariantId: variant.id,
          lastGeneratedAt: variant.createdAt,
        };
      });

      const targetChain = nextChains.find((item) => item.id === chainId);
      const nextHistory = targetChain
        ? [
            {
              id: makeId("history"),
              createdAt: variant.createdAt,
              chainId,
              chainName: targetChain.name,
              variantId: variant.id,
              iconCount: variant.icons.length,
              sheetCount: variant.sheetUrls.length,
            },
            ...prev.generationHistory,
          ].slice(0, 60)
        : prev.generationHistory;

      return touchProject({
        ...prev,
        chains: nextChains,
        generationHistory: nextHistory,
      });
    });
  }, [setProjectState]);

  const saveNamedProject = (name: string) => {
    const normalized = name.trim();
    if (!normalized) return;
    setSavedProjects((prev) => {
      const existing = prev.find((item) => item.name === normalized);
      if (existing) {
        return prev
          .map((item) =>
            item.id === existing.id ? { ...item, updatedAt: Date.now(), data: project } : item,
          )
          .sort((a, b) => b.updatedAt - a.updatedAt);
      }
      const item: SavedProject = {
        id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: normalized,
        updatedAt: Date.now(),
        data: project,
      };
      return [item, ...prev].sort((a, b) => b.updatedAt - a.updatedAt);
    });
  };

  const loadNamedProject = (id: string) => {
    setSavedProjects((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) {
        setProjectState(normalizeProjectPalettes(target.data));
      }
      return prev;
    });
  };

  const deleteNamedProject = (id: string) => {
    setSavedProjects((prev) => prev.filter((item) => item.id !== id));
  };

  const pushActivityLog = useCallback((entry: Omit<RuntimeActivityLog, "id" | "createdAt" | "updatedAt">) => {
    const now = Date.now();
    const nextEntry: RuntimeActivityLog = {
      id: makeId("runtime_log"),
      createdAt: now,
      updatedAt: now,
      ...entry,
    };
    setActivityLogs((prev) => [nextEntry, ...prev].slice(0, 80));
    return nextEntry.id;
  }, []);

  const updateActivityLog = useCallback((id: string, updater: (prev: RuntimeActivityLog) => RuntimeActivityLog) => {
    setActivityLogs((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        return {
          ...updater(item),
          id: item.id,
          createdAt: item.createdAt,
          updatedAt: Date.now(),
        };
      }),
    );
  }, []);

  const clearActivityLogs = useCallback(() => {
    setActivityLogs([]);
  }, []);

  const importToRefine = useCallback((chainId: string, variantId: string, variantIndex: number, icons: GeneratedIcon[]) => {
    setProjectState((prev) => {
      const chain = prev.chains.find((c) => c.id === chainId);
      if (!chain) return prev;
      const slots = [...(prev.refineSlots ?? [])];
      let slot = slots.find((s) => s.chainId === chainId);
      if (!slot) {
        slot = { chainId, chainKind: chain.kind, chainName: chain.name, variants: [] };
        slots.push(slot);
      }
      const existingRow = slot.variants.find((v) => v.sourceVariantId === variantId);
      const now = Date.now();
      const newIcons = icons.map((ic) => ({
        id: makeId("refine_icon"),
        sourceIconId: ic.id,
        chainId,
        level: ic.level,
        prompt: ic.prompt,
        imageUrl: ic.imageUrl,
        originalUrl: ic.imageUrl,
        flipH: ic.flipH,
        note: "",
        importedAt: now,
      }));
      if (existingRow) {
        existingRow.icons = [...existingRow.icons, ...newIcons].map((ic, idx) => ({ ...ic, level: idx + 1 }));
      } else {
        const row: RefineVariantRow = {
          id: makeId("refine_var_row"),
          sourceVariantId: variantId,
          variantIndex,
          createdAt: now,
          icons: newIcons,
        };
        slot.variants = [...slot.variants, row].sort((a, b) => b.variantIndex - a.variantIndex);
      }
      return touchProject({ ...prev, refineSlots: slots.map((s) => s.chainId === chainId ? slot! : s) });
    });
  }, [setProjectState]);

  const updateRefineSlot = useCallback((chainId: string, updater: (slot: RefineSlot) => RefineSlot) => {
    setProjectState((prev) => {
      const slots = (prev.refineSlots ?? []).map((s) => s.chainId === chainId ? updater(s) : s);
      return touchProject({ ...prev, refineSlots: slots });
    });
  }, [setProjectState]);

  const value = useMemo<MergeStudioContextValue>(
    () => ({
      project,
      ready,
      setProject,
      resetProject,
      syncProjectChains,
      updateChain,
      applyPlannerResult,
      applyChainVariant,
      saveNamedProject,
      savedProjects,
      loadNamedProject,
      deleteNamedProject,
      activityLogs,
      pushActivityLog,
      updateActivityLog,
      clearActivityLogs,
      genStates,
      setGenProgress,
      globalUndo,
      undoCount: undoStackRef.current.length,
      selectedIcons,
      setSelectedIcons,
      styleExpandProgress,
      setStyleExpandProgress,
      importToRefine,
      updateRefineSlot,
    }),
    [project, savedProjects, activityLogs, ready, genStates, globalUndo, selectedIcons, styleExpandProgress],
  );

  return <MergeStudioContext.Provider value={value}>{children}</MergeStudioContext.Provider>;
}

export function useMergeStudio() {
  const ctx = useContext(MergeStudioContext);
  if (!ctx) throw new Error("useMergeStudio must be used inside MergeStudioProvider");
  return ctx;
}
