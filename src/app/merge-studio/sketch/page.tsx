"use client";

import JSZip from "jszip";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useMergeStudio } from "../context";
import {
  STORAGE_KEYS,
  buildPaletteAnalysisPrompt,
  getChainKindLabel,
  makeId,
} from "../helpers";
import { splitSheetToIcons } from "../split-sheet";
import {
  buildThemeIconPrompt,
  FIXED_NANO_REFERENCE_PATH,
  getSheetAspectRatio,
  NANO_PRO_MODEL_LABEL,
  THEME_ICON_RESOLUTION_LABEL,
} from "../theme-icon-prompts";
import { ChainVariant, GeneratedIcon, MergeChain, StyleVariant } from "../types";

const globalStyleExpandAbortMap = new Map<string, AbortController>();
let globalStyleExpandQueue: Promise<void> = Promise.resolve();

type IconContextMenu = {
  kind: "icon";
  x: number;
  y: number;
  chainId: string;
  variantId: string;
  iconIndex: number;
  icon: GeneratedIcon;
  chainName: string;
};

type ExportContextMenu = {
  kind: "export";
  x: number;
  y: number;
  chainId: string;
  variantId: string;
  chainName: string;
  chainKind: string;
  theme: string;
};

type ContextMenuState = IconContextMenu | ExportContextMenu;

type StudioState = {
  loading: boolean;
  progress: number;
  progressLabel: string;
  error: string;
  chainId?: string;
};

type RouteResult = {
  theme: string;
  elements: string[];
  imageUrls: string[];
  cutoutUrls?: string[];
  warning?: string;
};

export default function MergeStudioSketchPage() {
  const { project, ready, setProject, updateChain, applyChainVariant, pushActivityLog, updateActivityLog, globalUndo, undoCount, importToRefine } = useMergeStudio();
  const searchParams = useSearchParams();
  const [state, setState] = useState<StudioState>({
    loading: false,
    progress: 0,
    progressLabel: "",
    error: "",
  });
  const [exporting, setExporting] = useState(false);
  const autoStartedRef = useRef(false);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [dragState, setDragState] = useState<{ chainId: string; variantId: string; fromIndex: number } | null>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{ variantId: string; index: number } | null>(null);
  const { selectedIcons, setSelectedIcons } = useMergeStudio();
  const [ctxMenu, setCtxMenu] = useState<ContextMenuState | null>(null);
  const [regenLoading, setRegenLoading] = useState<Set<string>>(new Set());
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set());
  const { styleExpandProgress, setStyleExpandProgress } = useMergeStudio();
  const [expandedVariantPanel, setExpandedVariantPanel] = useState<{
    iconId: string;
    chainId: string;
    variantId: string;
    iconIndex: number;
    anchorEl: HTMLElement;
    variants: StyleVariant[];
  } | null>(null);

  const parseEventStream = async (response: Response, logId?: string) => {
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      throw new Error(text || "生成接口调用失败");
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finalResult: RouteResult | null = null;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";

      for (const chunk of chunks) {
        const lines = chunk.split("\n");
        const eventLine = lines.find((l) => l.startsWith("event: "));
        const dataLine = lines.find((l) => l.startsWith("data: "));
        if (!eventLine || !dataLine) continue;

        const event = eventLine.slice(7).trim();
        const payloadText = dataLine.slice(6).trim();
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(payloadText) as Record<string, unknown>;
        } catch {
          continue;
        }

        if (event === "progress") {
          const nextProgress = Number(payload.percent ?? 0);
          const nextLabel = String(payload.label ?? "处理中");
          setState((prev) => ({
            ...prev,
            progress: nextProgress,
            progressLabel: nextLabel,
          }));
          if (logId) {
            updateActivityLog(logId, (prev) => ({
              ...prev,
              summary: `${nextLabel}（${nextProgress}%）`,
            }));
          }
        } else if (event === "result") {
          const nextResult = {
            theme: String(payload.theme ?? ""),
            elements: Array.isArray(payload.elements) ? payload.elements.map((v) => String(v)) : [],
            imageUrls: Array.isArray(payload.imageUrls) ? payload.imageUrls.map((v) => String(v)) : [],
            cutoutUrls: Array.isArray(payload.cutoutUrls) ? payload.cutoutUrls.map((v) => String(v)) : [],
            warning: payload.warning ? String(payload.warning) : undefined,
          };
          finalResult = nextResult;
          if (logId) {
            updateActivityLog(logId, (prev) => ({
              ...prev,
              lines: [
                ...(prev.lines ?? []),
                `原图数量：${nextResult.imageUrls.length}`,
                `抠图数量：${nextResult.cutoutUrls?.length ?? 0}`,
              ],
            }));
          }
        } else if (event === "error") {
          throw new Error(String(payload.message ?? "生成失败"));
        }
      }
    }

    if (!finalResult || finalResult.imageUrls.length === 0) {
      throw new Error("未拿到可用草图");
    }
    return finalResult;
  };

  const generateOneChain = async (chain: MergeChain, variantTotal = 2) => {
    const davinciApiKey =
      typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) : null;
    setState({
      loading: true,
      progress: 0,
      progressLabel: `开始为 ${chain.name} 生成 ${variantTotal} 版草图…`,
      error: "",
      chainId: chain.id,
    });

    const existingMaxIndex = Math.max(0, ...chain.variants.map((v) => v.variantIndex));
    for (let variantIndex = existingMaxIndex + 1; variantIndex <= existingMaxIndex + variantTotal; variantIndex += 1) {
      const promptText = buildThemeIconPrompt(
        `${project.settings.overallTheme} · ${chain.name}`,
        chain.items.map((item) => item.detailedPrompt || item.prompt),
        chain.colorPromptText || buildPaletteAnalysisPrompt(chain.palette),
      );
      const logId = pushActivityLog({
        stage: "sketch",
        title: `${chain.name} · 第 ${variantIndex} 版生图`,
        chainName: chain.name,
        model: NANO_PRO_MODEL_LABEL,
        endpoint: "/api/theme-icons",
        status: "running",
        summary: "准备提交 DaVinci Nano Pro 生图任务。",
        lines: [
          `垫图：${FIXED_NANO_REFERENCE_PATH}`,
          `输出规格：${THEME_ICON_RESOLUTION_LABEL} / ${getSheetAspectRatio(chain.itemCount)}`,
          `图标数量：${chain.itemCount}`,
          `色卡模式：${chain.colorPromptText ? "链路规划结果" : "当前色卡配置"}`,
        ],
        prompt: promptText,
      });

      try {
        setState({
          loading: true,
          progress: 2,
          progressLabel: `${chain.name} · 第 ${variantIndex} 版准备中…`,
          error: "",
          chainId: chain.id,
        });

        const response = await fetch("/api/theme-icons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            theme: `${project.settings.overallTheme} · ${chain.name}`,
            count: 1,
            styles: [2],
            elementsOverride: chain.items.map((item) => item.detailedPrompt || item.prompt),
            extraPrompt: chain.colorPromptText || buildPaletteAnalysisPrompt(chain.palette),
            referenceImages: chain.referenceImages.map((item) => item.dataUrl).slice(0, 1),
            styleReferenceImages: (chain.styleReferenceImages ?? []).map((item) => item.dataUrl).slice(0, 3),
            ...(davinciApiKey ? { davinciApiKey } : {}),
          }),
        });

        const finalResult = await parseEventStream(response, logId);
        const iconData: string[] = [];
        const cutoutUrls = finalResult.cutoutUrls ?? [];

        updateActivityLog(logId, (prev) => ({
          ...prev,
          summary: "生图完成，正在按实边自动切图并回填链条。",
        }));

        try {
          for (let index = 0; index < finalResult.imageUrls.length; index += 1) {
            const sourceUrl = cutoutUrls[index] || finalResult.imageUrls[index];
            const icons = await splitSheetToIcons(sourceUrl, chain.itemCount);
            iconData.push(...icons);
          }
        } catch {
          const fallbackSrc = cutoutUrls[0] || finalResult.imageUrls[0] || "";
          iconData.push(...Array.from({ length: chain.itemCount }, () => fallbackSrc));
        }

        const variant: ChainVariant = {
          id: makeId(`variant_${chain.id}`),
          variantIndex,
          createdAt: Date.now(),
          promptSummary: chain.items.map((item) => item.detailedPrompt || item.prompt).join(" | "),
          sheetUrls: finalResult.imageUrls,
          cutoutUrls,
          warning: finalResult.warning,
          icons: chain.items.slice(0, chain.itemCount).map((item, index) => ({
            id: makeId(`icon_${item.id}`),
            itemId: item.id,
            level: item.level,
            prompt: item.detailedPrompt || item.prompt,
            imageUrl: iconData[index] || "",
            sourceSheetUrl:
              finalResult.imageUrls[Math.min(finalResult.imageUrls.length - 1, Math.floor(index / 9))] || "",
            sourceCutoutUrl: cutoutUrls[Math.floor(index / 9)],
            sourceSheetIndex: Math.floor(index / 9),
            sourceCellIndex: index % 9,
          })),
        };

        applyChainVariant(chain.id, variant);
        updateActivityLog(logId, (prev) => ({
          ...prev,
          status: "success",
          summary: `第 ${variantIndex} 版已完成，已切出 ${iconData.filter(Boolean).length} 个图标。`,
        }));
      } catch (error) {
        updateActivityLog(logId, (prev) => ({
          ...prev,
          status: "error",
          summary: error instanceof Error ? error.message : "草图生成失败",
        }));
        throw error;
      }
    }

    setState({
      loading: false,
      progress: 100,
      progressLabel: `${chain.name} 已完成 ${variantTotal} 版草图`,
      error: "",
      chainId: chain.id,
    });
  };

  const generateAllChains = async (targetChainId?: string | null, variantTotal = 2) => {
    const chainsToGenerate = targetChainId
      ? project.chains.filter((chain) => chain.id === targetChainId)
      : project.chains;
    if (chainsToGenerate.length === 0) {
      setState((prev) => ({ ...prev, error: "当前没有可生成的链条" }));
      return;
    }
    pushActivityLog({
      stage: "system",
      title: "开始批量生成草图",
      status: "info",
      summary: `将为 ${chainsToGenerate.length} 条链依次生成 ${variantTotal} 版草图，并自动抠图、切图后回填。`,
      lines: chainsToGenerate.map((chain) => `${chain.name} · ${chain.itemCount} 个合成物`),
    });
    try {
      for (const chain of chainsToGenerate) {
        await generateOneChain(chain, variantTotal);
      }
      setState({
        loading: false,
        progress: 100,
        progressLabel: chainsToGenerate.length === 1 ? `${chainsToGenerate[0]?.name || "链条"} 已完成` : "所有链条均已完成",
        error: "",
      });
    } catch (error) {
      setState({
        loading: false,
        progress: 0,
        progressLabel: "",
        error: error instanceof Error ? error.message : "草图生成失败",
      });
    }
  };

  const exportZip = async () => {
    setExporting(true);
    const zip = new JSZip();
    const folder = zip.folder("merge-icons");
    if (!folder) {
      setExporting(false);
      return;
    }

    for (const chain of project.chains) {
      const active = chain.variants.find((v) => v.id === chain.activeVariantId);
      if (!active) continue;
      const chainFolder = folder.folder(chain.name);
      if (!chainFolder) continue;
      for (let index = 0; index < active.icons.length; index += 1) {
        const icon = active.icons[index];
        if (!icon.imageUrl) continue;
        const res = await fetch(icon.imageUrl);
        if (!res.ok) continue;
        chainFolder.file(`${String(index + 1).padStart(2, "0")}.png`, await res.blob());
      }
    }

    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `merge-project-${Date.now()}.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
    setExporting(false);
  };

  const selectedIconCount = useMemo(
    () =>
      project.chains.reduce((sum, chain) => {
        const active = chain.variants.find((v) => v.id === chain.activeVariantId);
        return sum + (active?.icons.filter((i) => i.imageUrl).length ?? 0);
      }, 0),
    [project.chains],
  );

  const handleDeleteVariant = useCallback(
    (chainId: string, variantId: string) => {
      updateChain(chainId, (c) => {
        const nextVariants = c.variants.filter((v) => v.id !== variantId);
        const needNewActive = c.activeVariantId === variantId;
        return {
          ...c,
          variants: nextVariants,
          activeVariantId: needNewActive
            ? (nextVariants[0]?.id ?? null)
            : c.activeVariantId,
        };
      });
    },
    [updateChain],
  );

  const handleDeleteIcon = useCallback(
    (chainId: string, variantId: string, iconIndex: number) => {
      updateChain(chainId, (chain) => ({
        ...chain,
        variants: chain.variants.map((v) => {
          if (v.id !== variantId) return v;
          const next = v.icons.filter((_, idx) => idx !== iconIndex)
            .map((icon, idx) => ({ ...icon, level: idx + 1 }));
          return { ...v, icons: next };
        }),
      }));
    },
    [updateChain],
  );

  const handleFlipIcon = useCallback(
    (chainId: string, variantId: string, iconIndex: number) => {
      updateChain(chainId, (c) => ({
        ...c,
        variants: c.variants.map((v) => {
          if (v.id !== variantId) return v;
          return {
            ...v,
            icons: v.icons.map((ic, idx) =>
              idx === iconIndex ? { ...ic, flipH: !ic.flipH } : ic,
            ),
          };
        }),
      }));
    },
    [updateChain],
  );

  const handleFlipSelected = useCallback(() => {
    if (selectedIcons.size === 0) return;
    setProject((prev) => ({
      ...prev,
      chains: prev.chains.map((chain) => ({
        ...chain,
        variants: chain.variants.map((v) => ({
          ...v,
          icons: v.icons.map((ic) =>
            selectedIcons.has(ic.id) ? { ...ic, flipH: !ic.flipH } : ic,
          ),
        })),
      })),
    }));
  }, [selectedIcons, setProject]);

  const handleMoveToPool = useCallback(
    (chainId: string, variantId: string) => {
      updateChain(chainId, (c) => ({
        ...c,
        variants: c.variants.map((v) =>
          v.id === variantId ? { ...v, inPool: true } : v,
        ),
      }));
    },
    [updateChain],
  );

  const handleMoveFromPool = useCallback(
    (chainId: string, variantId: string) => {
      updateChain(chainId, (c) => ({
        ...c,
        variants: c.variants.map((v) =>
          v.id === variantId ? { ...v, inPool: false } : v,
        ),
      }));
    },
    [updateChain],
  );

  const handleExportToPS = useCallback(
    async (targets: { chainId: string; variantId: string; iconIndex: number; icon: GeneratedIcon; chainName: string; variantIndex: number }[]) => {
      let sent = 0;
      let skipped = 0;
      for (const t of targets) {
        try {
          let imageBase64 = t.icon.imageUrl;
          if (!imageBase64 || imageBase64.length < 100) {
            skipped++;
            continue;
          }
          if (!imageBase64.startsWith("data:")) {
            const res = await fetch(imageBase64);
            const blob = await res.blob();
            imageBase64 = await new Promise<string>((resolve) => {
              const fr = new FileReader();
              fr.onloadend = () => resolve(fr.result as string);
              fr.readAsDataURL(blob);
            });
          }

          const fd = new FormData();
          fd.set("image_base64", imageBase64);
          fd.set("chain_id", t.chainId);
          fd.set("variant_id", t.variantId);
          fd.set("icon_index", String(t.iconIndex));
          fd.set("icon_level", String(t.iconIndex + 1));
          fd.set("chain_name", `第${t.variantIndex}版`);

          const psRes = await fetch("http://localhost:8000/api/receive-from-studio", {
            method: "POST",
            body: fd,
          });
          if (!psRes.ok) {
            const errText = await psRes.text().catch(() => "");
            console.warn(`导入PS失败(${psRes.status}): ${t.chainName} 第${t.variantIndex}版 第${t.iconIndex + 1}级 - ${errText.slice(0, 200)}`);
          } else {
            sent++;
          }
        } catch (e) {
          console.warn(`导入PS异常: ${t.chainName} 第${t.variantIndex}版 第${t.iconIndex + 1}级`, e);
        }
      }

      if (sent > 0) {
        pushActivityLog({
          stage: "system",
          title: `导入PS编辑`,
          status: "success",
          summary: `已将 ${sent} 个图标发送到 Photoshop${skipped > 0 ? `（${skipped}个图片无效已跳过）` : ""}`,
        });
      } else if (skipped > 0) {
        pushActivityLog({
          stage: "system",
          title: `导入PS失败`,
          status: "error",
          summary: `${skipped} 个图标图片无效无法导入，请重新延展风格后再试`,
        });
      }
    },
    [pushActivityLog],
  );

  // Poll PS backend for returned images
  useEffect(() => {
    const poll = setInterval(async () => {
      try {
        const res = await fetch("http://localhost:8000/api/returned-images");
        if (!res.ok) return;
        const data = await res.json();
        if (!data.items?.length) return;

        for (const item of data.items) {
          const detailRes = await fetch(`http://localhost:8000/api/returned-images/${item.key}`);
          if (!detailRes.ok) continue;
          const detail = await detailRes.json();

          const returnIdx = Number(detail.icon_index);
          updateChain(detail.chain_id, (c) => ({
            ...c,
            variants: c.variants.map((v) => {
              if (v.id !== detail.variant_id) return v;
              return {
                ...v,
                icons: v.icons.map((ic, idx) => {
                  if (idx !== returnIdx) return ic;
                  return { ...ic, imageUrl: detail.image_base64 };
                }),
              };
            }),
          }));

          pushActivityLog({
            stage: "system",
            title: "PS回传更新",
            status: "success",
            summary: `第${detail.icon_index + 1}级图标已从PS更新`,
          });
        }
      } catch {
        // PS backend not running, ignore
      }
    }, 3000);

    return () => clearInterval(poll);
  }, [updateChain, pushActivityLog]);

  const handleSelectAllInVariant = useCallback(
    (variant: ChainVariant) => {
      const ids = variant.icons.filter((ic) => ic.imageUrl).map((ic) => ic.id);
      setSelectedIcons((prev) => {
        const allSelected = ids.every((id) => prev.has(id));
        const next = new Set(prev);
        if (allSelected) {
          ids.forEach((id) => next.delete(id));
        } else {
          ids.forEach((id) => next.add(id));
        }
        return next;
      });
    },
    [],
  );


  const runStyleExpandOne = async (
    chainId: string, variantId: string, iconIndex: number, icon: GeneratedIcon,
    davinciApiKey: string | null,
  ) => {
    const expandId = `${variantId}_${iconIndex}`;
    const ac = globalStyleExpandAbortMap.get(expandId);
    if (!ac || ac.signal.aborted) {
      setStyleExpandProgress((prev) => { const m = new Map(prev); m.delete(expandId); return m; });
      return;
    }
    const signal = ac.signal;
    setStyleExpandProgress((prev) => new Map(prev).set(expandId, 1));

    try {
      let imageDataUrl = icon.imageUrl;
      if (!imageDataUrl.startsWith("data:")) {
        setStyleExpandProgress((prev) => new Map(prev).set(expandId, 2));
        const res = await fetch(imageDataUrl, { signal });
        if (!res.ok) throw new Error(`图片加载失败: ${res.status}`);
        const blob = await res.blob();
        imageDataUrl = await new Promise<string>((resolve) => {
          const fr = new FileReader();
          fr.onloadend = () => resolve(fr.result as string);
          fr.readAsDataURL(blob);
        });
      }

      if (signal.aborted) throw new DOMException("Aborted", "AbortError");
      setStyleExpandProgress((prev) => new Map(prev).set(expandId, 5));

      const count = 6;
      const response = await fetch("/api/style-expand", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ imageDataUrl, count, ...(davinciApiKey ? { davinciApiKey } : {}) }),
        signal,
      });

      if (!response.ok || !response.body) throw new Error("延展风格接口调用失败");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let resultPayload: { imageUrls?: string[]; cutoutUrls?: string[]; count?: number } | null = null;

      while (true) {
        if (signal.aborted) { reader.cancel(); throw new DOMException("Aborted", "AbortError"); }
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const chunks = buffer.split("\n\n");
        buffer = chunks.pop() ?? "";
        for (const chunk of chunks) {
          const lines = chunk.split("\n");
          const eventLine = lines.find((l) => l.startsWith("event: "));
          const dataLine = lines.find((l) => l.startsWith("data: "));
          if (!eventLine || !dataLine) continue;
          const event = eventLine.slice(7).trim();
          const payloadText = dataLine.slice(6).trim();
          try {
            const payload = JSON.parse(payloadText);
            if (event === "progress" && typeof payload.percent === "number") {
              setStyleExpandProgress((prev) => new Map(prev).set(expandId, payload.percent));
            }
            if (event === "result") resultPayload = payload;
            if (event === "error") throw new Error(payload.message || "延展失败");
          } catch (e) {
            if (e instanceof Error && e.message !== "延展失败") continue;
            throw e;
          }
        }
      }

      if (!resultPayload?.imageUrls?.length) throw new Error("未返回图片");

      const cutoutUrls = resultPayload.cutoutUrls ?? [];
      const src = cutoutUrls[0] || resultPayload.imageUrls[0];
      const iconData = await splitSheetToIcons(src, 9);

      const now = Date.now();
      const variants: StyleVariant[] = iconData.filter(Boolean).map((url, i) => ({
        id: makeId(`sv_${icon.id}_${i}`),
        imageUrl: url,
        createdAt: now,
      }));

      updateChain(chainId, (c) => ({
        ...c,
        variants: c.variants.map((v) => {
          if (v.id !== variantId) return v;
          return {
            ...v,
            icons: v.icons.map((ic, idx) => {
              if (idx !== iconIndex) return ic;
              return { ...ic, styleVariants: [...(ic.styleVariants ?? []), ...variants] };
            }),
          };
        }),
      }));

      setStyleExpandProgress((prev) => { const m = new Map(prev); m.delete(expandId); return m; });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setStyleExpandProgress((prev) => { const m = new Map(prev); m.delete(expandId); return m; });
        return;
      }
      console.error(`延展风格失败 [${expandId}]:`, err);
      setStyleExpandProgress((prev) => new Map(prev).set(expandId, -1));
      await new Promise((r) => setTimeout(r, 3000));
      setStyleExpandProgress((prev) => { const m = new Map(prev); m.delete(expandId); return m; });
    } finally {
      globalStyleExpandAbortMap.delete(expandId);
    }
  };

  const handleStyleExpand = useCallback(
    (targets: { chainId: string; variantId: string; iconIndex: number; icon: GeneratedIcon }[]) => {
      const davinciApiKey =
        typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) : null;

      for (const t of targets) {
        const expandId = `${t.variantId}_${t.iconIndex}`;
        const ac = new AbortController();
        globalStyleExpandAbortMap.set(expandId, ac);
      }

      setStyleExpandProgress((prev) => {
        const next = new Map(prev);
        for (const t of targets) next.set(`${t.variantId}_${t.iconIndex}`, 0);
        return next;
      });

      for (const t of targets) {
        globalStyleExpandQueue = globalStyleExpandQueue.then(() =>
          runStyleExpandOne(t.chainId, t.variantId, t.iconIndex, t.icon, davinciApiKey),
        );
      }
    },
    [updateChain],
  );

  const handleCancelStyleExpand = useCallback(() => {
    const idsToCancel = new Set<string>();
    if (selectedIcons.size > 0) {
      for (const chain of project.chains) {
        for (const v of chain.variants) {
          v.icons.forEach((ic, idx) => {
            if (selectedIcons.has(ic.id)) {
              idsToCancel.add(`${v.id}_${idx}`);
            }
          });
        }
      }
    } else {
      for (const key of globalStyleExpandAbortMap.keys()) {
        idsToCancel.add(key);
      }
    }

    for (const expandId of idsToCancel) {
      globalStyleExpandAbortMap.get(expandId)?.abort();
      globalStyleExpandAbortMap.delete(expandId);
    }

    setStyleExpandProgress((prev) => {
      const next = new Map(prev);
      for (const expandId of idsToCancel) next.delete(expandId);
      return next;
    });
  }, [selectedIcons, project.chains]);

  const handleStyleReplace = useCallback(
    (chainId: string, variantId: string, iconIndex: number, variantItemId: string) => {
      updateChain(chainId, (c) => ({
        ...c,
        variants: c.variants.map((v) => {
          if (v.id !== variantId) return v;
          return {
            ...v,
            icons: v.icons.map((ic, idx) => {
              if (idx !== iconIndex || !ic.styleVariants) return ic;
              const svIdx = ic.styleVariants.findIndex((sv) => sv.id === variantItemId);
              if (svIdx < 0) return ic;
              const picked = ic.styleVariants[svIdx];
              if (!picked.imageUrl || picked.imageUrl.length < 200) return ic;
              const oldImageUrl = ic.imageUrl;
              const nextVariants = [...ic.styleVariants];
              nextVariants[svIdx] = { ...nextVariants[svIdx], imageUrl: oldImageUrl };
              return {
                ...ic,
                imageUrl: picked.imageUrl,
                flipH: false,
                styleVariants: nextVariants,
              };
            }),
          };
        }),
      }));
    },
    [updateChain],
  );

  const handleDragStart = (chainId: string, variantId: string, fromIndex: number) => {
    setDragState({ chainId, variantId, fromIndex });
  };

  const handleDragOver = (e: React.DragEvent, variantId: string, index: number) => {
    e.preventDefault();
    setDragOverTarget({ variantId, index });
  };

  const handleDrop = useCallback(
    (chainId: string, toVariantId: string, toIndex: number) => {
      if (!dragState || dragState.chainId !== chainId) {
        setDragState(null);
        setDragOverTarget(null);
        return;
      }
      const { variantId: fromVariantId, fromIndex } = dragState;
      if (fromVariantId === toVariantId && fromIndex === toIndex) {
        setDragState(null);
        setDragOverTarget(null);
        return;
      }

      updateChain(chainId, (chain) => {
        const reLevel = (icons: typeof chain.variants[0]["icons"]) =>
          icons.map((ic, i) => ({ ...ic, level: i + 1 }));

        if (fromVariantId === toVariantId) {
          return {
            ...chain,
            variants: chain.variants.map((v) => {
              if (v.id !== fromVariantId) return v;
              const next = [...v.icons];
              const [moved] = next.splice(fromIndex, 1);
              const insertAt = toIndex > fromIndex ? toIndex - 1 : toIndex;
              next.splice(insertAt, 0, moved);
              return { ...v, icons: reLevel(next) };
            }),
          };
        }

        const srcVariant = chain.variants.find((v) => v.id === fromVariantId);
        if (!srcVariant) return chain;
        const movedIcon = srcVariant.icons[fromIndex];
        if (!movedIcon) return chain;

        return {
          ...chain,
          variants: chain.variants.map((v) => {
            if (v.id === fromVariantId) {
              const next = v.icons.filter((_, i) => i !== fromIndex);
              return { ...v, icons: reLevel(next) };
            }
            if (v.id === toVariantId) {
              const next = [...v.icons];
              next.splice(toIndex, 0, { ...movedIcon, id: makeId(`icon_move`) });
              return { ...v, icons: reLevel(next) };
            }
            return v;
          }),
        };
      });
      setDragState(null);
      setDragOverTarget(null);
    },
    [dragState, updateChain],
  );

  useEffect(() => {
    if (!ctxMenu) return;
    const dismiss = () => setCtxMenu(null);
    const timer = requestAnimationFrame(() => {
      window.addEventListener("click", dismiss);
      window.addEventListener("contextmenu", dismiss);
    });
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener("click", dismiss);
      window.removeEventListener("contextmenu", dismiss);
    };
  }, [ctxMenu]);

  const variantBubbleRef = useRef<HTMLDivElement>(null);
  const variantArrowRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!expandedVariantPanel) return;
    const anchor = expandedVariantPanel.anchorEl;
    const bubble = variantBubbleRef.current;
    if (!anchor || !bubble) return;

    const cols = Math.min(expandedVariantPanel.variants.length, 3);
    const rows = Math.ceil(expandedVariantPanel.variants.length / 3);
    const panelW = cols * 110 + 24;
    const panelH = rows * 110 + 36;

    const reposition = () => {
      const r = anchor.getBoundingClientRect();
      const bLeft = Math.max(8, Math.min(
        r.left + r.width / 2 - panelW / 2,
        window.innerWidth - panelW - 8,
      ));

      const bTop = r.top - panelH - 12;

      bubble.style.transform = `translate(${bLeft}px, ${bTop}px)`;

      const arrow = variantArrowRef.current;
      if (arrow) {
        arrow.style.left = `${Math.max(16, Math.min(r.left + r.width / 2 - bLeft, panelW - 16))}px`;
      }
    };

    reposition();

    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [expandedVariantPanel]);

  const handleRegenIcon = useCallback(
    async (count: number) => {
      if (!ctxMenu || ctxMenu.kind !== "icon") return;
      const { chainId, variantId, iconIndex, icon, chainName } = ctxMenu;
      setCtxMenu(null);
      const regenId = `${variantId}_${iconIndex}`;
      setRegenLoading((prev) => new Set(prev).add(regenId));

      const davinciApiKey =
        typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) : null;
      const chain = project.chains.find((c) => c.id === chainId);
      if (!chain) { setRegenLoading((prev) => { const s = new Set(prev); s.delete(regenId); return s; }); return; }

      const prompt = icon.prompt || `${chainName} 图标`;

      const singleItemPrompt = [
        `创建（${count}）个同一物品的不同造型变体。`,
        `物品描述：${prompt}`,
        `参考图1的风格，2.5D Q版卡通渲染，物体胖乎乎的，造型非常简洁、圆润、非常可爱，像幼儿玩具的造型。物体敦实厚度明显。省略复杂结构，内部无结构线。`,
        `采用斜45度等距视角，画面有明确立体感。`,
        `统一左上角柔和光源，带有明显高光和柔和阴影。`,
        `这${count}个图标必须是同一个物品，但造型、朝向、细节可以有差异。不要做成不同等级的进化。`,
        `无黑色描边，通过色彩和光影界定轮廓。`,
        `图标内不能出现任何中文、英文或数字。`,
        count > 9
          ? `生成 1 张 3:2 横图，容纳全部图标。`
          : `生成 1 张 1:1 正方形 2K 图，${count === 3 ? "3个图标排成1行" : count <= 9 ? `采用9宫格版式` : ""}。`,
        `背景保持干净，便于后续抠图。`,
      ].join("\n");

        const logId = pushActivityLog({
          stage: "sketch",
          title: `再生成 ${count} 版: ${prompt.slice(0, 30)}`,
          chainName,
          model: NANO_PRO_MODEL_LABEL,
          endpoint: "/api/theme-icons",
          status: "running",
          summary: `正在为该图标生成 ${count} 个新版本…`,
          lines: [
            `垫图：${FIXED_NANO_REFERENCE_PATH}`,
            `输出规格：${THEME_ICON_RESOLUTION_LABEL} / ${getSheetAspectRatio(count)}`,
            `生成数量：${count} 个同物品变体`,
            `原始元素描述：${prompt}`,
            `色卡模式：${chain.colorPromptText ? "链路规划结果" : "当前色卡配置"}`,
          ],
          prompt: singleItemPrompt,
        });

      try {
        const elements = Array.from({ length: count }, () => prompt);

        const response = await fetch("/api/theme-icons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            theme: `${project.settings.overallTheme} · ${chainName}`,
            count: 1,
            styles: [2],
            elementsOverride: elements,
            rawPrompt: singleItemPrompt,
            referenceImages: chain.referenceImages.map((it) => it.dataUrl).slice(0, 1),
            styleReferenceImages: (chain.styleReferenceImages ?? []).map((it) => it.dataUrl).slice(0, 3),
            ...(davinciApiKey ? { davinciApiKey } : {}),
          }),
        });

        const finalResult = await parseEventStream(response, logId);
        const cutoutUrls = finalResult.cutoutUrls ?? [];
        const iconData: string[] = [];
        for (let i = 0; i < finalResult.imageUrls.length; i += 1) {
          const src = cutoutUrls[i] || finalResult.imageUrls[i];
          iconData.push(...(await splitSheetToIcons(src, count)));
        }

        const newIcons: GeneratedIcon[] = iconData.slice(0, count).map((url, i) => ({
          id: makeId(`regen_${icon.id}`),
          itemId: icon.itemId,
          level: 0,
          prompt: icon.prompt,
          imageUrl: url,
          sourceSheetUrl: finalResult.imageUrls[0] || "",
          sourceCutoutUrl: cutoutUrls[0],
          sourceSheetIndex: 0,
          sourceCellIndex: i,
        }));

        updateChain(chainId, (c) => ({
          ...c,
          variants: c.variants.map((v) => {
            if (v.id !== variantId) return v;
            const next = [...v.icons];
            next.splice(iconIndex + 1, 0, ...newIcons);
            return { ...v, icons: next.map((ic, idx) => ({ ...ic, level: idx + 1 })) };
          }),
        }));

        updateActivityLog(logId, (prev) => ({
          ...prev,
          status: "success",
          summary: `已生成 ${newIcons.filter((n) => n.imageUrl).length} 个新版本并插入。`,
        }));
      } catch (err) {
        updateActivityLog(logId, (prev) => ({
          ...prev,
          status: "error",
          summary: err instanceof Error ? err.message : "再生成失败",
        }));
      } finally {
        setRegenLoading((prev) => { const s = new Set(prev); s.delete(regenId); return s; });
      }
    },
    [ctxMenu, project, updateChain, pushActivityLog, updateActivityLog, parseEventStream],
  );

  const variantRowRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [uploadingVariant, setUploadingVariant] = useState<Set<string>>(new Set());

  const handleUploadIcon = useCallback(
    async (chainId: string, variantId: string, files: FileList, insertAt?: number) => {
      const davinciApiKey =
        typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) : null;

      setUploadingVariant((prev) => new Set(prev).add(variantId));
      let offset = 0;

      try {
        for (let i = 0; i < files.length; i += 1) {
          const file = files[i];
          if (!file.type.startsWith("image/")) continue;

          const fd = new FormData();
          fd.set("image", file);
          if (davinciApiKey) fd.set("davinciApiKey", davinciApiKey);

          const res = await fetch("/api/upload-icon", { method: "POST", body: fd });
          if (!res.ok) {
            const txt = await res.text().catch(() => "");
            console.warn("上传失败:", txt);
            continue;
          }
          const data = (await res.json()) as { url: string };

          const pos = insertAt != null ? insertAt + offset : undefined;
          offset += 1;
          updateChain(chainId, (c) => ({
            ...c,
            variants: c.variants.map((v) => {
              if (v.id !== variantId) return v;
              const newIcon = {
                id: makeId("icon_upload"),
                itemId: "",
                level: 0,
                prompt: "手动上传",
                imageUrl: data.url,
                sourceSheetUrl: "",
                sourceSheetIndex: 0,
                sourceCellIndex: 0,
              };
              const next = [...v.icons];
              if (pos != null) {
                next.splice(pos, 0, newIcon);
              } else {
                next.push(newIcon);
              }
              return { ...v, icons: next.map((ic, idx) => ({ ...ic, level: idx + 1 })) };
            }),
          }));
        }
      } finally {
        setUploadingVariant((prev) => { const s = new Set(prev); s.delete(variantId); return s; });
      }
    },
    [updateChain],
  );

  const handleExportPngs = useCallback(async () => {
    if (!ctxMenu || ctxMenu.kind !== "export") return;
    const { chainId, variantId, chainKind, theme } = ctxMenu;
    setCtxMenu(null);
    const chain = project.chains.find((c) => c.id === chainId);
    const variant = chain?.variants.find((v) => v.id === variantId);
    if (!chain || !variant) return;

    const kindShort = chainKind.replace("链", "");
    const icons = variant.icons.filter((ic) => ic.imageUrl);

    if (icons.length <= 5) {
      for (let i = 0; i < icons.length; i += 1) {
        try {
          const blob = await getFlippedBlob(icons[i].imageUrl, icons[i].flipH);
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `${kindShort}${i + 1}级.png`;
          a.click();
          URL.revokeObjectURL(a.href);
        } catch { /* skip */ }
      }
      return;
    }

    const zip = new JSZip();
    for (let i = 0; i < icons.length; i += 1) {
      try {
        const blob = await getFlippedBlob(icons[i].imageUrl, icons[i].flipH);
        zip.file(`${kindShort}${i + 1}级.png`, blob);
      } catch { /* skip */ }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${theme}${kindShort}.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [ctxMenu, project.chains]);

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = "anonymous";
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = src;
    });

  const getFlippedBlob = async (url: string, flipH?: boolean): Promise<Blob> => {
    if (!flipH) {
      const res = await fetch(url);
      if (!res.ok) throw new Error("fetch failed");
      return res.blob();
    }
    const img = await loadImg(url);
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(img, 0, 0);
    return new Promise((resolve) => c.toBlob((b) => resolve(b!), "image/png"));
  };

  const getLevelScale = (index: number, total: number) => {
    if (total <= 1) return 1.0;
    const t = index / (total - 1);
    return 0.67 + t * 0.33;
  };

  const CELL_SIZE = 640;
  const LABEL_H_JPG = 48;
  const LABEL_H_PSD = 100;
  const FONT_SIZE_JPG = 24;
  const FONT_SIZE_PSD = 72;

  const renderJpgStrip = useCallback(async (srcs: { url: string; label: string; flipH?: boolean }[], filename: string) => {
    const images: (HTMLImageElement | null)[] = [];
    for (const s of srcs) {
      try { images.push(await loadImg(s.url)); } catch { images.push(null); }
    }

    const total = srcs.length;
    const cellH = CELL_SIZE + LABEL_H_JPG;
    const totalW = total * CELL_SIZE;

    const canvas = document.createElement("canvas");
    canvas.width = totalW;
    canvas.height = cellH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    for (let i = 0; i < total; i += 1) {
      const x = i * CELL_SIZE;
      ctx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3";
      ctx.fillRect(x, 0, CELL_SIZE, cellH);

      const img = images[i];
      if (img) {
        const scaleFactor = getLevelScale(i, total);
        const maxDim = CELL_SIZE * scaleFactor;
        const scale = Math.min(maxDim / img.naturalWidth, maxDim / img.naturalHeight, 1);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        if (srcs[i].flipH) {
          ctx.save();
          ctx.translate(x + CELL_SIZE, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(img, (CELL_SIZE - w) / 2, (CELL_SIZE - h) / 2, w, h);
          ctx.restore();
        } else {
          ctx.drawImage(img, x + (CELL_SIZE - w) / 2, (CELL_SIZE - h) / 2, w, h);
        }
      }

      ctx.fillStyle = "#64748b";
      ctx.font = `${FONT_SIZE_JPG}px sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText(srcs[i].label, x + CELL_SIZE / 2, CELL_SIZE + LABEL_H_JPG / 2 + FONT_SIZE_JPG / 3);
    }

    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    }, "image/jpeg", 0.95);
  }, []);

  const renderPsdStrip = useCallback(async (srcs: { url: string; label: string; flipH?: boolean }[], filename: string) => {
    const { writePsd } = await import("ag-psd");

    const images: (HTMLImageElement | null)[] = [];
    for (const s of srcs) {
      try { images.push(await loadImg(s.url)); } catch { images.push(null); }
    }

    const total = srcs.length;
    const fullH = CELL_SIZE + LABEL_H_PSD;
    const totalW = total * CELL_SIZE;

    const bgCanvas = document.createElement("canvas");
    bgCanvas.width = totalW;
    bgCanvas.height = CELL_SIZE;
    const bgCtx = bgCanvas.getContext("2d")!;
    for (let i = 0; i < total; i += 1) {
      bgCtx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3";
      bgCtx.fillRect(i * CELL_SIZE, 0, CELL_SIZE, CELL_SIZE);
    }

    const children: Array<Record<string, unknown>> = [];
    children.push({ name: "背景", canvas: bgCanvas, left: 0, top: 0, opacity: 1, blendMode: "normal" });

    for (let i = 0; i < total; i += 1) {
      const img = images[i];
      if (!img) continue;
      const scaleFactor = getLevelScale(i, total);
      const maxDim = CELL_SIZE * scaleFactor;
      const scale = Math.min(maxDim / img.naturalWidth, maxDim / img.naturalHeight, 1);
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const iconCanvas = document.createElement("canvas");
      iconCanvas.width = w;
      iconCanvas.height = h;
      const iconCtx = iconCanvas.getContext("2d")!;
      if (srcs[i].flipH) {
        iconCtx.translate(w, 0);
        iconCtx.scale(-1, 1);
      }
      iconCtx.drawImage(img, 0, 0, w, h);
      const left = Math.round(i * CELL_SIZE + (CELL_SIZE - w) / 2);
      const top = Math.round((CELL_SIZE - h) / 2);
      children.push({ name: srcs[i].label, canvas: iconCanvas, left, top, opacity: 1, blendMode: "normal" });
    }

    const textCanvas = document.createElement("canvas");
    textCanvas.width = totalW;
    textCanvas.height = fullH;
    const textCtx = textCanvas.getContext("2d")!;
    for (let i = 0; i < total; i += 1) {
      textCtx.fillStyle = "#64748b";
      textCtx.font = `${FONT_SIZE_PSD}px sans-serif`;
      textCtx.textAlign = "center";
      textCtx.fillText(srcs[i].label, i * CELL_SIZE + CELL_SIZE / 2, CELL_SIZE + LABEL_H_PSD / 2 + FONT_SIZE_PSD / 3);
    }
    children.push({ name: "等级标签", canvas: textCanvas, left: 0, top: 0, opacity: 1, blendMode: "normal" });

    const compositeCanvas = document.createElement("canvas");
    compositeCanvas.width = totalW;
    compositeCanvas.height = fullH;
    const compCtx = compositeCanvas.getContext("2d")!;
    compCtx.drawImage(bgCanvas, 0, 0);
    for (let i = 0; i < total; i += 1) {
      const img = images[i];
      if (!img) continue;
      const scaleFactor = getLevelScale(i, total);
      const maxDim = CELL_SIZE * scaleFactor;
      const scale = Math.min(maxDim / img.naturalWidth, maxDim / img.naturalHeight, 1);
      const w = img.naturalWidth * scale;
      const h = img.naturalHeight * scale;
      if (srcs[i].flipH) {
        compCtx.save();
        compCtx.translate(i * CELL_SIZE + CELL_SIZE, 0);
        compCtx.scale(-1, 1);
        compCtx.drawImage(img, (CELL_SIZE - w) / 2, (CELL_SIZE - h) / 2, w, h);
        compCtx.restore();
      } else {
        compCtx.drawImage(img, i * CELL_SIZE + (CELL_SIZE - w) / 2, (CELL_SIZE - h) / 2, w, h);
      }
    }
    compCtx.drawImage(textCanvas, 0, 0);

    const psd = {
      width: totalW,
      height: fullH,
      canvas: compositeCanvas,
      children,
    };

    const buffer = writePsd(psd, { generateThumbnail: true, trimImageData: true });
    const blob = new Blob([buffer], { type: "application/octet-stream" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }, []);

  const handleExportFullImage = useCallback(async () => {
    if (!ctxMenu || ctxMenu.kind !== "export") return;
    const { chainId, variantId, chainKind, theme } = ctxMenu;
    setCtxMenu(null);
    const chain = project.chains.find((c) => c.id === chainId);
    const variant = chain?.variants.find((v) => v.id === variantId);
    if (!variant) return;

    const srcs = variant.icons
      .filter((ic) => ic.imageUrl)
      .map((ic, i) => ({ url: ic.imageUrl, label: `${i + 1}级`, flipH: ic.flipH }));
    if (srcs.length === 0) return;

    const kindShort = chainKind.replace("链", "");
    await renderJpgStrip(srcs, `${theme}${kindShort}_整图.jpg`);
  }, [ctxMenu, project.chains, renderJpgStrip]);

  const handleExportFullPsd = useCallback(async () => {
    if (!ctxMenu || ctxMenu.kind !== "export") return;
    const { chainId, variantId, chainKind, theme } = ctxMenu;
    setCtxMenu(null);
    const chain = project.chains.find((c) => c.id === chainId);
    const variant = chain?.variants.find((v) => v.id === variantId);
    if (!variant) return;

    const srcs = variant.icons
      .filter((ic) => ic.imageUrl)
      .map((ic, i) => ({ url: ic.imageUrl, label: `${i + 1}级`, flipH: ic.flipH }));
    if (srcs.length === 0) return;

    const kindShort = chainKind.replace("链", "");
    await renderPsdStrip(srcs, `${theme}${kindShort}.psd`);
  }, [ctxMenu, project.chains, renderPsdStrip]);

  const getSelectedIconUrls = useCallback(() => {
    const urls: { id: string; url: string; level: number; flipH?: boolean }[] = [];
    for (const chain of project.chains) {
      for (const v of chain.variants) {
        v.icons.forEach((ic, idx) => {
          if (selectedIcons.has(ic.id) && ic.imageUrl) {
            urls.push({ id: ic.id, url: ic.imageUrl, level: idx + 1, flipH: ic.flipH });
          }
        });
      }
    }
    return urls;
  }, [project.chains, selectedIcons]);

  const handleExportSelectedPng = useCallback(async () => {
    setCtxMenu(null);
    const icons = getSelectedIconUrls();
    if (icons.length === 0) return;

    if (icons.length <= 5) {
      for (const ic of icons) {
        try {
          const blob = await getFlippedBlob(ic.url, ic.flipH);
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `${ic.level}级.png`;
          a.click();
          URL.revokeObjectURL(a.href);
        } catch { /* skip */ }
      }
      return;
    }

    const zip = new JSZip();
    for (const ic of icons) {
      try {
        const blob = await getFlippedBlob(ic.url, ic.flipH);
        zip.file(`${ic.level}级.png`, blob);
      } catch { /* skip */ }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `选中图标_${icons.length}个.zip`;
    a.click();
    URL.revokeObjectURL(a.href);
  }, [getSelectedIconUrls]);

  const handleExportSelectedJpg = useCallback(async () => {
    setCtxMenu(null);
    const icons = getSelectedIconUrls();
    if (icons.length === 0) return;
    const srcs = icons.map((ic) => ({ url: ic.url, label: `${ic.level}级`, flipH: ic.flipH }));
    await renderJpgStrip(srcs, `选中图标_${icons.length}个.jpg`);
  }, [getSelectedIconUrls, renderJpgStrip]);

  const handleExportSelectedPsd = useCallback(async () => {
    setCtxMenu(null);
    const icons = getSelectedIconUrls();
    if (icons.length === 0) return;
    const srcs = icons.map((ic) => ({ url: ic.url, label: `${ic.level}级`, flipH: ic.flipH }));
    await renderPsdStrip(srcs, `选中图标_${icons.length}个.psd`);
  }, [getSelectedIconUrls, renderPsdStrip]);

  useEffect(() => {
    if (searchParams.get("autostart") !== "1") return;
    if (!ready) return;
    if (autoStartedRef.current || state.loading) return;
    type GenRequest = { chainId?: string | null; variants?: number; createdAt?: number };
    let storedRequest: GenRequest | null = null;
    if (typeof window !== "undefined") {
      const raw = window.localStorage.getItem(STORAGE_KEYS.generationRequest);
      if (raw) {
        try {
          storedRequest = JSON.parse(raw) as GenRequest;
        } catch {
          window.localStorage.removeItem(STORAGE_KEYS.generationRequest);
        }
      }
    }
    const isFreshRequest =
      storedRequest?.createdAt && Date.now() - storedRequest.createdAt < 10 * 60 * 1000;
    const targetChainId =
      searchParams.get("chainId") || (isFreshRequest ? storedRequest?.chainId || null : null);
    if (targetChainId && !project.chains.some((chain) => chain.id === targetChainId)) return;
    autoStartedRef.current = true;
    if (typeof window !== "undefined") {
      window.localStorage.removeItem(STORAGE_KEYS.generationRequest);
    }
    const variantTotal = Math.max(
      1,
      Math.min(6, Number(searchParams.get("variants") || (isFreshRequest ? storedRequest?.variants : 2)) || 2),
    );
    void generateAllChains(targetChainId, variantTotal);
  }, [searchParams, state.loading, project.chains, ready]);

  const handleBackgroundClick = useCallback((e: React.MouseEvent) => {
    if (selectedIcons.size === 0) return;
    const target = e.target as HTMLElement;
    if (
      target.closest("[data-icon-cell]") ||
      target.closest("button") ||
      target.closest("a") ||
      target.closest("label") ||
      target.closest("input") ||
      target.closest("[data-no-deselect]")
    ) return;
    setSelectedIcons(new Set());
  }, [selectedIcons.size]);

  return (
    <section className="space-y-6" onClick={handleBackgroundClick}>
      {/* Header */}
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">草图调整</h2>
            <details className="mt-2">
              <summary className="cursor-pointer text-xs font-medium text-slate-400 hover:text-slate-600">操作指引</summary>
              <ol className="mt-2 list-inside list-decimal space-y-1 text-sm leading-6 text-slate-500">
                <li>拖动合成物可排序</li>
                <li>双击查看大图</li>
                <li>选中后右键可延展更多方案</li>
                <li>空白处右键可导出</li>
              </ol>
            </details>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={exportZip}
              disabled={selectedIconCount === 0 || exporting}
              className="press-scale rounded-2xl bg-slate-900 px-4 py-3 text-sm font-medium text-white disabled:opacity-50"
            >
              {exporting ? "导出中…" : "全选导出所有图标"}
            </button>
          </div>
        </div>

        {(state.loading || state.progress > 0 || state.error) && (
          <div className="mt-4 rounded-xl p-3" style={{ background: "var(--surface)" }}>
            <div className="flex items-center justify-between gap-3 text-xs font-medium" style={{ color: "var(--mute)" }}>
              <span>{state.progressLabel || "处理中"}</span>
              <span>{state.progress}%</span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--border)" }}>
              <div
                className="progress-shimmer progress-glow h-2 rounded-full transition-all"
                style={{ width: `${Math.max(0, Math.min(state.progress, 100))}%` }}
              />
            </div>
            {state.error && <p className="mt-2 text-xs font-medium" style={{ color: "var(--danger)" }}>{state.error}</p>}
          </div>
        )}
      </section>

      {/* Per-chain variant display */}
      {project.chains.map((chain) => {
        const hasVariants = chain.variants.length > 0;
        if (!hasVariants) return null;

        return (
          <section key={chain.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-display text-lg font-bold" style={{ color: "var(--ink)" }}>{getChainKindLabel(chain.kind)}-{chain.name}</h3>
                <p className="mt-1 text-xs font-medium" style={{ color: "var(--mute)" }}>
                  {chain.variants.length} 个版本 · {chain.itemCount} 个合成物
                </p>
              </div>
              {chain.variants.filter((v) => v.inPool).length > 0 && (
                <button
                  type="button"
                  onClick={() => setExpandedHistory((prev) => {
                    const next = new Set(prev);
                    if (next.has(chain.id)) next.delete(chain.id); else next.add(chain.id);
                    return next;
                  })}
                  className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors hover:bg-slate-100"
                  style={{
                    color: expandedHistory.has(chain.id) ? "var(--accent)" : "var(--mute)",
                    background: expandedHistory.has(chain.id) ? "var(--accent-subtle)" : "var(--surface)",
                  }}
                >
                  历史 ({chain.variants.filter((v) => v.inPool).length})
                </button>
              )}
            </div>

            <div className="mt-5 space-y-3">
              {(() => {
                const mainVariants = chain.variants
                  .filter((v) => !v.inPool)
                  .sort((a, b) => b.variantIndex - a.variantIndex);
                const poolVariants = chain.variants
                  .filter((v) => v.inPool)
                  .sort((a, b) => b.variantIndex - a.variantIndex);
                return (<>
                  {mainVariants.map((variant) => {
                  return (
                    <div
                      key={variant.id}
                      className="rounded-xl p-4 transition-colors"
                      style={{ background: "var(--surface)", borderRadius: "var(--radius-lg)" }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        setCtxMenu({
                          kind: "export",
                          x: e.clientX,
                          y: e.clientY,
                          chainId: chain.id,
                          variantId: variant.id,
                          chainName: chain.name,
                          chainKind: getChainKindLabel(chain.kind),
                          theme: project.settings.overallTheme,
                        });
                      }}
                      onDragOver={(e) => {
                        if (!e.dataTransfer?.types?.includes("Files")) return;
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onDrop={async (e) => {
                        const files = e.dataTransfer?.files;
                        if (!files?.length || !e.dataTransfer?.types?.includes("Files")) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const rowEl = variantRowRefs.current[variant.id];
                        const cellW = 130;
                        let insertAt = variant.icons.filter((ic) => ic.imageUrl).length;
                        if (rowEl) {
                          const rect = rowEl.getBoundingClientRect();
                          const relX = e.clientX - rect.left + rowEl.scrollLeft;
                          insertAt = Math.min(Math.round(relX / cellW), insertAt);
                        }
                        await handleUploadIcon(chain.id, variant.id, files, insertAt);
                      }}
                    >
                      <div className="mb-2 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="text-xs font-bold"
                            style={{
                              color: "var(--accent)",
                              background: "var(--accent-subtle)",
                              padding: "2px 10px",
                              borderRadius: "var(--radius-full)",
                            }}
                          >
                            第 {variant.variantIndex} 版
                          </span>
                          <span className="text-[11px]" style={{ color: "var(--mute)" }}>
                            {new Date(variant.createdAt).toLocaleString("zh-CN")}
                          </span>
                        </div>
                        <div className="flex items-center gap-6">
                          <button
                            type="button"
                            onClick={() => handleMoveToPool(chain.id, variant.id)}
                            className="flex items-center gap-1 text-[11px] font-medium text-blue-500 transition-colors hover:text-blue-700"
                          >
                            <svg viewBox="0 0 16 16" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                              <path d="M8 1v8M4.5 5.5 8 9l3.5-3.5" strokeLinecap="round" strokeLinejoin="round" />
                              <path d="M2 11v2.5h12V11" strokeLinecap="round" strokeLinejoin="round" />
                            </svg>
                            归档
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteVariant(chain.id, variant.id)}
                            className="flex h-6 w-6 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500"
                            title="删除这版（Ctrl+Z 撤回）"
                          >
                            <svg viewBox="0 0 12 12" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                              <path d="M3 3l6 6M9 3l-6 6" strokeLinecap="round" />
                            </svg>
                          </button>
                        </div>
                      </div>

                      <div className="overflow-x-auto pb-2">
                        <div className="stagger-children flex min-w-max" ref={(el) => { variantRowRefs.current[variant.id] = el; }}>
                          {variant.icons.map((icon, iconIndex) => icon.imageUrl ? (
                            <div
                              key={icon.id}
                              data-icon-cell
                              draggable
                              onDragStart={() => handleDragStart(chain.id, variant.id, iconIndex)}
                              onDragOver={(e) => handleDragOver(e, variant.id, iconIndex)}
                              onDragEnd={() => { setDragState(null); setDragOverTarget(null); }}
                              onDrop={() => handleDrop(chain.id, variant.id, iconIndex)}
                              onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setCtxMenu({ kind: "icon", x: e.clientX, y: e.clientY, chainId: chain.id, variantId: variant.id, iconIndex, icon, chainName: chain.name });
                              }}
                              onClick={() => {
                                setSelectedIcons((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(icon.id)) next.delete(icon.id); else next.add(icon.id);
                                  return next;
                                });
                              }}
                              className={`group relative w-[120px] shrink-0 cursor-grab active:cursor-grabbing ${
                                iconIndex === 0 ? "rounded-tl-xl" : ""
                              }`}
                            >
                              <div
                                style={{ backgroundColor: iconIndex % 2 === 0 ? "#f5e6d5" : "#ecd9c3" }}
                                className={`relative flex h-[120px] w-[120px] items-center justify-center transition-all ${
                                  iconIndex === 0 ? "rounded-tl-xl" : ""
                                } ${
                                  selectedIcons.has(icon.id)
                                    ? "ring-2 ring-inset ring-blue-500"
                                    : dragOverTarget?.variantId === variant.id && dragOverTarget?.index === iconIndex
                                      ? "drop-target-glow"
                                      : ""
                                }`}
                              >
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteIcon(chain.id, variant.id, iconIndex);
                                  }}
                                  className="absolute -right-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white opacity-0 shadow-sm transition-opacity group-hover:opacity-100"
                                  title="删除此图标"
                                >
                                  <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M3 6h6" strokeLinecap="round" />
                                  </svg>
                                </button>
                                <div style={icon.flipH ? { transform: "scaleX(-1)" } : undefined}>
                                  <img
                                    src={icon.imageUrl}
                                    alt={icon.prompt}
                                    style={{
                                      maxHeight: `${Math.round(getLevelScale(iconIndex, variant.icons.filter((ic) => ic.imageUrl).length) * 118)}px`,
                                      maxWidth: `${Math.round(getLevelScale(iconIndex, variant.icons.filter((ic) => ic.imageUrl).length) * 118)}px`,
                                    }}
                                    className="animate-icon-reveal cursor-pointer object-contain drop-shadow-sm transition-all duration-200 hover:scale-110 hover:drop-shadow-md"
                                    onDoubleClick={(e) => { e.stopPropagation(); setFullscreenUrl(icon.imageUrl); }}
                                    draggable={false}
                                  />
                                </div>
                                {regenLoading.has(`${variant.id}_${iconIndex}`) && (
                                  <div className="animate-fade-in absolute inset-0 flex items-center justify-center rounded-lg" style={{ background: "var(--surface-raised)", opacity: 0.85 }}>
                                    <span className="animate-pulse-subtle text-xs font-bold" style={{ color: "var(--accent)" }}>生成中…</span>
                                  </div>
                                )}
                                {styleExpandProgress.has(`${variant.id}_${iconIndex}`) && (() => {
                                  const p = styleExpandProgress.get(`${variant.id}_${iconIndex}`) ?? 0;
                                  const isError = p === -1;
                                  const isWaiting = p === 0;
                                  return (
                                    <div className="animate-fade-in absolute inset-0 flex flex-col items-center justify-center gap-1.5 rounded-lg bg-white/70 backdrop-blur-sm">
                                      {isError ? (
                                        <span className="text-[10px] font-bold text-red-500">失败</span>
                                      ) : (
                                        <>
                                          <span className="text-[10px] font-bold text-blue-600">{isWaiting ? "排队中" : "延展中"}</span>
                                          <div className="h-1 w-3/4 overflow-hidden rounded-full bg-blue-100">
                                            <div
                                              className={`h-full rounded-full transition-all duration-300 ${isWaiting ? "animate-pulse bg-blue-300" : "bg-blue-500"}`}
                                              style={{ width: isWaiting ? "100%" : `${p}%` }}
                                            />
                                          </div>
                                          {!isWaiting && <span className="text-[9px] text-blue-400">{p}%</span>}
                                        </>
                                      )}
                                    </div>
                                  );
                                })()}
                                {icon.styleVariants && icon.styleVariants.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (expandedVariantPanel?.iconId === icon.id) {
                                        setExpandedVariantPanel(null);
                                      } else {
                                        const el = (e.currentTarget as HTMLElement).closest("[data-icon-cell]") as HTMLElement | null;
                                        if (!el) return;
                                        setExpandedVariantPanel({
                                          iconId: icon.id,
                                          chainId: chain.id,
                                          variantId: variant.id,
                                          iconIndex,
                                          anchorEl: el,
                                          variants: icon.styleVariants!,
                                        });
                                      }
                                    }}
                                    className="absolute -bottom-1 -left-1 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-500 px-1 text-[10px] font-bold text-white shadow-sm transition-transform hover:scale-110"
                                  >
                                    {icon.styleVariants.length}
                                  </button>
                                )}
                              </div>
                              <p className="py-1 text-center text-sm text-slate-500">
                                {iconIndex + 1}级
                              </p>
                            </div>
                          ) : null)}
                          {dragState && dragState.chainId === chain.id && (
                            <div
                              onDragOver={(e) => handleDragOver(e, variant.id, variant.icons.filter((ic) => ic.imageUrl).length)}
                              onDrop={() => handleDrop(chain.id, variant.id, variant.icons.filter((ic) => ic.imageUrl).length)}
                              className={`flex w-[80px] shrink-0 items-center justify-center rounded-r-xl border-2 border-dashed transition-colors ${
                                dragOverTarget?.variantId === variant.id && dragOverTarget?.index === variant.icons.filter((ic) => ic.imageUrl).length
                                  ? "border-blue-400 bg-blue-50"
                                  : "border-slate-300/50 bg-[#f5ede4]/50"
                              }`}
                            >
                              <svg viewBox="0 0 16 16" className="h-4 w-4 text-slate-400" fill="none" stroke="currentColor" strokeWidth="1.5">
                                <path d="M8 3v10M3 8h10" strokeLinecap="round" />
                              </svg>
                            </div>
                          )}
                          <label
                            className="flex w-[80px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-r-xl border-2 border-dashed border-slate-200 bg-white/60 transition-colors hover:border-blue-300 hover:bg-blue-50/30"
                            title="上传图标（拖拽/点击/粘贴，未抠图会自动抠图）"
                            onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                            onDrop={async (e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const files = e.dataTransfer?.files;
                              if (files?.length) await handleUploadIcon(chain.id, variant.id, files);
                            }}
                            onPaste={async (e) => {
                              const items = e.clipboardData?.items;
                              if (!items) return;
                              const imageFiles: File[] = [];
                              for (let j = 0; j < items.length; j++) {
                                if (items[j].type.startsWith("image/")) {
                                  const f = items[j].getAsFile();
                                  if (f) imageFiles.push(f);
                                }
                              }
                              if (imageFiles.length === 0) return;
                              e.preventDefault();
                              const dt = new DataTransfer();
                              imageFiles.forEach((f) => dt.items.add(f));
                              await handleUploadIcon(chain.id, variant.id, dt.files);
                            }}
                            tabIndex={0}
                          >
                            {uploadingVariant.has(variant.id) ? (
                              <span className="text-xs text-blue-500 animate-pulse">上传中</span>
                            ) : (
                              <>
                                <svg viewBox="0 0 16 16" className="h-4 w-4 text-slate-400" fill="none" stroke="currentColor" strokeWidth="1.5">
                                  <path d="M8 11V3" strokeLinecap="round" />
                                  <path d="M5.5 5.5L8 3l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
                                  <path d="M3 11.5V13h10v-1.5" strokeLinecap="round" strokeLinejoin="round" />
                                </svg>
                                <span className="text-[10px] text-slate-400">上传</span>
                              </>
                            )}
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              className="hidden"
                              onChange={async (e) => {
                                if (!e.target.files?.length) return;
                                await handleUploadIcon(chain.id, variant.id, e.target.files);
                                e.target.value = "";
                              }}
                            />
                          </label>
                        </div>
                      </div>

                      {variant.warning && (
                        <p className="mt-2 text-xs text-amber-600">⚠ {variant.warning}</p>
                      )}
                    </div>
                  );
                })}
                  {poolVariants.length > 0 && expandedHistory.has(chain.id) && (
                    <div className="rounded-xl" style={{ background: "var(--surface)", borderRadius: "var(--radius-lg)" }}>
                      <div className={`p-3 ${chain.itemCount <= 8 ? "grid grid-cols-2 gap-2" : "space-y-2"}`}>
                        {poolVariants.map((variant) => (
                          <div
                            key={variant.id}
                            className="rounded-lg p-2 transition-colors"
                            style={{ background: "var(--paper)" }}
                            onContextMenu={(e) => {
                              e.preventDefault();
                              setCtxMenu({
                                kind: "export",
                                x: e.clientX, y: e.clientY,
                                chainId: chain.id, variantId: variant.id,
                                chainName: chain.name,
                                chainKind: getChainKindLabel(chain.kind),
                                theme: project.settings.overallTheme,
                              });
                            }}
                          >
                            <div className="mb-1 flex items-center gap-2">
                              <span
                                className="text-[10px] font-bold"
                                style={{ color: "var(--accent)", background: "var(--accent-subtle)", padding: "1px 7px", borderRadius: "var(--radius-full)" }}
                              >
                                第 {variant.variantIndex} 版
                              </span>
                              <span className="text-[10px]" style={{ color: "var(--mute)" }}>
                                {new Date(variant.createdAt).toLocaleString("zh-CN")}
                              </span>
                              <div className="ml-auto flex items-center gap-6">
                                <button
                                  type="button"
                                  onClick={() => handleMoveFromPool(chain.id, variant.id)}
                                  className="flex h-5 items-center gap-1 rounded-full px-2 text-[10px] font-medium text-blue-600 transition-colors hover:bg-blue-50"
                                  title="移出历史"
                                >
                                  <svg viewBox="0 0 16 16" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <path d="M8 9V1M4.5 4.5 8 1l3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
                                    <path d="M2 11v2.5h12V11" strokeLinecap="round" strokeLinejoin="round" />
                                  </svg>
                                  取出
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteVariant(chain.id, variant.id)}
                                  className="flex h-5 w-5 items-center justify-center rounded-full text-slate-400 transition-colors hover:bg-red-50 hover:text-red-500"
                                  title="删除这版（Ctrl+Z 撤回）"
                                >
                                  <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="1.5">
                                    <path d="M3 3l6 6M9 3l-6 6" strokeLinecap="round" />
                                  </svg>
                                </button>
                              </div>
                            </div>
                            <div className="flex overflow-x-auto pb-1">
                              {variant.icons.map((icon, iconIndex) => icon.imageUrl ? (
                                <div
                                  key={icon.id}
                                  data-icon-cell
                                  className="group relative w-[64px] shrink-0"
                                  onClick={() => {
                                    setSelectedIcons((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(icon.id)) next.delete(icon.id); else next.add(icon.id);
                                      return next;
                                    });
                                  }}
                                  onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setCtxMenu({ kind: "icon", x: e.clientX, y: e.clientY, chainId: chain.id, variantId: variant.id, iconIndex, icon, chainName: chain.name });
                                  }}
                                >
                                  <div
                                    style={{ backgroundColor: iconIndex % 2 === 0 ? "#f5e6d5" : "#ecd9c3" }}
                                    className={`flex h-[64px] w-[64px] items-center justify-center ${
                                      selectedIcons.has(icon.id) ? "ring-2 ring-inset ring-blue-500" : ""
                                    }`}
                                  >
                                    <div style={icon.flipH ? { transform: "scaleX(-1)" } : undefined}>
                                      <img
                                        src={icon.imageUrl}
                                        alt={icon.prompt}
                                        style={{ maxHeight: 60, maxWidth: 60 }}
                                        className="object-contain drop-shadow-sm"
                                        onDoubleClick={(e) => { e.stopPropagation(); setFullscreenUrl(icon.imageUrl); }}
                                        draggable={false}
                                      />
                                    </div>
                                  </div>
                                </div>
                              ) : null)}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>);
              })()}
            </div>
          </section>
        );
      })}

      {/* Empty state when no variants */}
      {project.chains.every((c) => c.variants.length === 0) && (
        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-center text-sm text-slate-500">
            暂未生成草图。请在链路规划页面点击"开始生图"。
          </p>
        </section>
      )}


      {/* Context menu */}
      {ctxMenu && (
        <div
          ref={(el) => {
            if (!el) return;
            const rect = el.getBoundingClientRect();
            const overflowY = rect.bottom - window.innerHeight;
            const overflowX = rect.right - window.innerWidth;
            if (overflowY > 0) el.style.top = `${ctxMenu.y - overflowY - 8}px`;
            if (overflowX > 0) el.style.left = `${ctxMenu.x - overflowX - 8}px`;
          }}
          className="fixed z-50 min-w-[180px] animate-scale-in rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg"
          style={{ left: ctxMenu.x, top: ctxMenu.y }}
        >
          {ctxMenu.kind === "icon" && (
            <>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (ctxMenu.kind === "icon") {
                    if (selectedIcons.size > 0) {
                      handleFlipSelected();
                    } else {
                      handleFlipIcon(ctxMenu.chainId, ctxMenu.variantId, ctxMenu.iconIndex);
                    }
                  }
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M3 8h10M3 8l2.5-3M3 8l2.5 3M13 8l-2.5-3M13 8l-2.5 3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                水平翻转{selectedIcons.size > 0 ? `（${selectedIcons.size}个）` : ""}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (ctxMenu.kind === "icon") {
                    const targets: { chainId: string; variantId: string; iconIndex: number; icon: GeneratedIcon }[] = [];
                    if (selectedIcons.size > 0) {
                      for (const chain of project.chains) {
                        for (const v of chain.variants) {
                          v.icons.forEach((ic, idx) => {
                            if (selectedIcons.has(ic.id) && ic.imageUrl) {
                              targets.push({ chainId: chain.id, variantId: v.id, iconIndex: idx, icon: ic });
                            }
                          });
                        }
                      }
                    } else {
                      targets.push({ chainId: ctxMenu.chainId, variantId: ctxMenu.variantId, iconIndex: ctxMenu.iconIndex, icon: ctxMenu.icon });
                    }
                    setCtxMenu(null);
                    handleStyleExpand(targets);
                  } else {
                    setCtxMenu(null);
                  }
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M2 8h12M8 2v12" strokeLinecap="round" />
                  <circle cx="4" cy="4" r="1.5" />
                  <circle cx="12" cy="4" r="1.5" />
                  <circle cx="4" cy="12" r="1.5" />
                  <circle cx="12" cy="12" r="1.5" />
                </svg>
                延展风格{selectedIcons.size > 0 ? `（${selectedIcons.size}个）` : ""}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (ctxMenu?.kind !== "icon") { setCtxMenu(null); return; }
                  const targets: { chainId: string; variantId: string; iconIndex: number; icon: GeneratedIcon; chainName: string; variantIndex: number }[] = [];
                  if (selectedIcons.size > 0) {
                    for (const chain of project.chains) {
                      for (const v of chain.variants) {
                        v.icons.forEach((ic, idx) => {
                          if (selectedIcons.has(ic.id) && ic.imageUrl) {
                            targets.push({ chainId: chain.id, variantId: v.id, iconIndex: idx, icon: ic, chainName: chain.name, variantIndex: v.variantIndex });
                          }
                        });
                      }
                    }
                  } else {
                    targets.push({ chainId: ctxMenu.chainId, variantId: ctxMenu.variantId, iconIndex: ctxMenu.iconIndex, icon: ctxMenu.icon, chainName: ctxMenu.chainName, variantIndex: project.chains.find((c) => c.id === ctxMenu.chainId)?.variants.find((v) => v.id === ctxMenu.variantId)?.variantIndex ?? 0 });
                  }
                  setCtxMenu(null);
                  handleExportToPS(targets);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-emerald-600 hover:bg-emerald-50 hover:text-emerald-700"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="2" width="12" height="12" rx="2" />
                  <path d="M5.5 6h2v4h-2zM8.5 5h2v5h-2z" fill="currentColor" stroke="none" />
                </svg>
                导入PS编辑{selectedIcons.size > 0 ? `（${selectedIcons.size}个）` : ""}
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (ctxMenu.kind === "icon") {
                    const targets: { chainId: string; icon: GeneratedIcon }[] = [];
                    if (selectedIcons.size > 0) {
                      for (const c of project.chains) {
                        for (const v of c.variants) {
                          for (const ic of v.icons) {
                            if (selectedIcons.has(ic.id)) targets.push({ chainId: c.id, icon: ic });
                          }
                        }
                      }
                    } else {
                      targets.push({ chainId: ctxMenu.chainId, icon: ctxMenu.icon });
                    }
                    const chain = project.chains.find((c) => c.id === ctxMenu.chainId);
                    const variant = chain?.variants.find((v) => v.id === ctxMenu.variantId);
                    if (chain && variant) {
                      const allIcons = selectedIcons.size > 0
                        ? variant.icons.filter((ic) => selectedIcons.has(ic.id) || targets.some((t) => t.icon.id === ic.id))
                        : variant.icons.filter((ic) => ic.id === ctxMenu.icon.id);
                      importToRefine(chain.id, variant.id, variant.variantIndex, allIcons.filter((ic) => ic.imageUrl));
                    }
                    pushActivityLog({ stage: "system", title: "导入细化", status: "success", summary: `已导入 ${targets.length} 个图标到细化模块` });
                  }
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-violet-600 hover:bg-violet-50 hover:text-violet-700"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M8 2v8M5 7l3 3 3-3" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 12h10" strokeLinecap="round" />
                </svg>
                导入细化{selectedIcons.size > 0 ? `（${selectedIcons.size}个）` : ""}
              </button>
              {styleExpandProgress.size > 0 && (() => {
                const count = selectedIcons.size > 0 ? selectedIcons.size : 1;
                return (
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleCancelStyleExpand();
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-500 hover:bg-red-50 hover:text-red-600"
                  >
                    <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                      <circle cx="8" cy="8" r="6" />
                      <path d="M6 6l4 4M10 6l-4 4" strokeLinecap="round" />
                    </svg>
                    取消延展（{count}个）
                  </button>
                );
              })()}
              {selectedIcons.size > 0 && (
                <>
                  <div className="mx-2 my-1 border-t border-slate-100" />
                  <button
                    type="button"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleFlipSelected();
                      setCtxMenu(null);
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    批量翻转选中（{selectedIcons.size}个）
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelectedPng}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 PNG（{selectedIcons.size}个）
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelectedJpg}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 JPG（{selectedIcons.size}个）
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelectedPsd}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 PSD（{selectedIcons.size}个）
                  </button>
                </>
              )}
            </>
          )}
          {ctxMenu.kind === "export" && (
            <>
              <button
                type="button"
                onClick={() => {
                  if (ctxMenu.kind !== "export") return;
                  const chain = project.chains.find((c) => c.id === ctxMenu.chainId);
                  const variant = chain?.variants.find((v) => v.id === ctxMenu.variantId);
                  if (variant) handleSelectAllInVariant(variant);
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                全选/取消本行
              </button>
              <div className="mx-2 my-1 border-t border-slate-100" />
              {selectedIcons.size > 0 && (
                <>
                  <button
                    type="button"
                    onClick={handleExportSelectedPng}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 PNG（{selectedIcons.size}个）
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelectedJpg}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 JPG（{selectedIcons.size}个）
                  </button>
                  <button
                    type="button"
                    onClick={handleExportSelectedPsd}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                  >
                    导出选中 PSD（{selectedIcons.size}个）
                  </button>
                  <div className="mx-2 my-1 border-t border-slate-100" />
                </>
              )}
              <button
                type="button"
                onClick={handleExportPngs}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                导出全部图标 PNG
              </button>
              <button
                type="button"
                onClick={handleExportFullImage}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                导出整行大图 JPG
              </button>
              <button
                type="button"
                onClick={handleExportFullPsd}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
              >
                导出整行 PSD
              </button>
              <div className="mx-2 my-1 border-t border-slate-100" />
              <button
                type="button"
                onClick={() => {
                  if (ctxMenu.kind !== "export") return;
                  const chain = project.chains.find((c) => c.id === ctxMenu.chainId);
                  const variant = chain?.variants.find((v) => v.id === ctxMenu.variantId);
                  if (chain && variant) {
                    const icons = variant.icons.filter((ic) => ic.imageUrl);
                    importToRefine(chain.id, variant.id, variant.variantIndex, icons);
                    pushActivityLog({ stage: "system", title: "全选导入细化", status: "success", summary: `已将「${chain.name}」第${variant.variantIndex}版 ${icons.length} 个图标导入细化模块` });
                  }
                  setCtxMenu(null);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-violet-600 hover:bg-violet-50 hover:text-violet-700"
              >
                <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M8 2v8M5 7l3 3 3-3" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 12h10" strokeLinecap="round" />
                </svg>
                全选导入细化
              </button>
            </>
          )}
        </div>
      )}

      {/* Style variant bubble popup */}
      {expandedVariantPanel && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setExpandedVariantPanel(null)} />
          <div
            ref={variantBubbleRef}
            className="fixed left-0 top-0 z-50 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-2xl backdrop-blur-sm"
            style={{
              width: Math.min(expandedVariantPanel.variants.length, 3) * 110 + 24,
              willChange: "transform",
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              ref={variantArrowRef}
              className="absolute -bottom-2 h-0 w-0"
              style={{
                borderLeft: "8px solid transparent",
                borderRight: "8px solid transparent",
                borderTop: "8px solid white",
                filter: "drop-shadow(0 2px 1px rgba(0,0,0,0.06))",
              }}
            />
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(expandedVariantPanel.variants.length, 3)}, 1fr)` }}>
              {expandedVariantPanel.variants.map((sv) => (
                <div key={sv.id} className="group/sv relative">
                  <div className="flex h-[100px] w-[100px] items-center justify-center rounded-lg" style={{ backgroundColor: "#f5e6d5" }}>
                    <img
                      src={sv.imageUrl}
                      alt="变体"
                      className="max-h-[96px] max-w-[96px] object-contain drop-shadow-sm"
                      onDoubleClick={(e) => { e.stopPropagation(); setFullscreenUrl(sv.imageUrl); }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateChain(expandedVariantPanel.chainId, (c) => ({
                        ...c,
                        variants: c.variants.map((v) => {
                          if (v.id !== expandedVariantPanel.variantId) return v;
                          return {
                            ...v,
                            icons: v.icons.map((ic, idx) => {
                              if (idx !== expandedVariantPanel.iconIndex || !ic.styleVariants) return ic;
                              return { ...ic, styleVariants: ic.styleVariants.filter((s) => s.id !== sv.id) };
                            }),
                          };
                        }),
                      }));
                      setExpandedVariantPanel((prev) => prev ? { ...prev, variants: prev.variants.filter((s) => s.id !== sv.id) } : null);
                    }}
                    className="absolute -right-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-white opacity-0 shadow-sm transition-opacity group-hover/sv:opacity-100"
                  >
                    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 6h6" strokeLinecap="round" />
                    </svg>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleStyleReplace(expandedVariantPanel.chainId, expandedVariantPanel.variantId, expandedVariantPanel.iconIndex, sv.id);
                      const chain = project.chains.find((c) => c.id === expandedVariantPanel.chainId);
                      const v = chain?.variants.find((vv) => vv.id === expandedVariantPanel.variantId);
                      const ic = v?.icons[expandedVariantPanel.iconIndex];
                      if (ic?.styleVariants) {
                        setExpandedVariantPanel((prev) => prev ? { ...prev, variants: ic.styleVariants!.map((s) => s.id === sv.id ? { ...s, imageUrl: ic.imageUrl } : s) } : null);
                      }
                    }}
                    className="absolute -bottom-0.5 -left-0.5 z-10 rounded px-1 text-[9px] font-bold text-blue-500 opacity-0 transition-opacity hover:text-blue-700 group-hover/sv:opacity-100"
                  >
                    替换
                  </button>
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Fullscreen overlay */}
      {fullscreenUrl && (
        <div
          className="fixed inset-0 z-50 flex animate-fade-in items-center justify-center bg-black/70 backdrop-blur-sm"
          onClick={() => setFullscreenUrl(null)}
        >
          <img
            src={fullscreenUrl}
            alt="全屏预览"
            className="animate-scale-in max-h-[90vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl"
            onClick={(e) => {
              e.stopPropagation();
              setFullscreenUrl(null);
            }}
          />
        </div>
      )}
    </section>
  );
}
