"use client";

import { useEffect, useState } from "react";
import { PaletteEditor } from "../PaletteEditor";
import { useMergeStudio } from "../context";
import { STORAGE_KEYS, buildCurrentPalettePrompt, buildPaletteAnalysisPrompt, getChainKindLabel, getDefaultChainTheme, makeId, syncChainItems } from "../helpers";
import { buildPlannerDebugPrompt, getEffectiveBriefElements, PLANNER_MODEL_LABEL } from "../planner-prompts";
import { splitSheetToIcons } from "../split-sheet";
import {
  buildThemeIconPrompt,
  FIXED_NANO_REFERENCE_PATH,
  getSheetAspectRatio,
  NANO_PRO_MODEL_LABEL,
  THEME_ICON_RESOLUTION_LABEL,
} from "../theme-icon-prompts";
import { ChainVariant, MergeChain, PaletteBand, ReferenceImage } from "../types";

type PlannerMode = "reference" | "theme" | "palette" | "enrich";

export default function MergeStudioLinkPage() {
  const { project, updateChain, applyChainVariant, applyPlannerResult, pushActivityLog, updateActivityLog, genStates, setGenProgress } = useMergeStudio();
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [itemCountDrafts, setItemCountDrafts] = useState<Record<string, string>>({});
  const [expandedReferenceIds, setExpandedReferenceIds] = useState<Record<string, string | null>>({});
  const [expandedPaletteHistoryIds, setExpandedPaletteHistoryIds] = useState<Record<string, boolean>>({});
  const [expandedPaletteIds, setExpandedPaletteIds] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem("merge-palette-expanded") || "{}"); } catch { return {}; }
  });
  const [expandedPromptIds, setExpandedPromptIds] = useState<Record<string, boolean>>(() => {
    if (typeof window === "undefined") return {};
    try { return JSON.parse(localStorage.getItem("merge-prompt-expanded") || "{}"); } catch { return {}; }
  });
  const [variantCountDrafts, setVariantCountDrafts] = useState<Record<string, string>>({});
  const [copiedBand, setCopiedBand] = useState<PaletteBand | null>(null);
  const [paletteCtxMenu, setPaletteCtxMenu] = useState<{ x: number; y: number; chainId: string; bandIndex: number; source: "editor" | "history"; historyEntryId?: string } | null>(null);

  useEffect(() => {
    try { localStorage.setItem("merge-palette-expanded", JSON.stringify(expandedPaletteIds)); } catch {}
  }, [expandedPaletteIds]);
  useEffect(() => {
    try { localStorage.setItem("merge-prompt-expanded", JSON.stringify(expandedPromptIds)); } catch {}
  }, [expandedPromptIds]);

  const readFilesAsDataUrls = async (files: FileList) => {
    const tasks = Array.from(files).slice(0, 6).map(
      (file) =>
        new Promise<ReferenceImage>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () =>
            resolve({
              id: `${file.name}_${Date.now()}`,
              name: file.name,
              dataUrl: String(reader.result ?? ""),
            });
          reader.onerror = reject;
          reader.readAsDataURL(file);
        }),
    );
    return Promise.all(tasks);
  };

  const hasCustomThemeName = (chain: MergeChain) => {
    const value = chain.name.trim();
    if (!value) return false;
    return value !== getDefaultChainTheme(chain.kind, chain.order);
  };

  const formatPaletteLines = (palette: unknown) => {
    if (!Array.isArray(palette)) return [];
    return palette.flatMap((band) => {
      if (!band || typeof band !== "object") return [];
      const label = "label" in band && typeof band.label === "string" ? band.label : "色卡";
      const stops =
        "stops" in band && Array.isArray(band.stops)
          ? band.stops
              .map((stop: unknown) =>
                stop && typeof stop === "object" && "color" in stop && "ratio" in stop
                  ? `${String(stop.color)} ${String(stop.ratio)}%`
                  : null,
              )
              .filter(Boolean)
          : [];
      return stops.length > 0 ? [`${label}：${stops.join(" / ")}`] : [];
    });
  };

  const formatPreviousPaletteLines = (palette: unknown) =>
    formatPaletteLines(palette).map((line, index) => `${index === 0 ? "之前的色卡：" : "  "}${line}`);

  useEffect(() => {
    if (!paletteCtxMenu) return;
    const dismiss = () => setPaletteCtxMenu(null);
    const timer = requestAnimationFrame(() => {
      window.addEventListener("click", dismiss);
      window.addEventListener("contextmenu", dismiss);
    });
    return () => {
      cancelAnimationFrame(timer);
      window.removeEventListener("click", dismiss);
      window.removeEventListener("contextmenu", dismiss);
    };
  }, [paletteCtxMenu]);

  const renderPalettePreview = (chain: MergeChain, suffix: string, compact = false, ctxChainId?: string, ctxHistoryEntryId?: string) => (
    <div className={`grid grid-cols-1 ${compact ? "gap-2" : "gap-3 xl:grid-cols-3"}`}>
      {chain.palette.map((band, bandIdx) => (
        <div
          key={`${suffix}_${band.id}`}
          className={`rounded-2xl border border-slate-200 bg-white ${compact ? "p-2" : "p-3"}`}
        >
          {!compact && <p className="text-xs font-medium text-slate-700">{band.label}</p>}
          <div
            className={`${compact ? "" : "mt-2"} flex overflow-hidden rounded-full border border-slate-200 bg-slate-100 ${compact ? "h-4" : "h-8"}`}
            onContextMenu={ctxChainId ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              setPaletteCtxMenu({ x: e.clientX, y: e.clientY, chainId: ctxChainId, bandIndex: bandIdx, source: "history", historyEntryId: ctxHistoryEntryId });
            } : undefined}
          >
            {band.stops.map((stop) => (
              <div
                key={`${suffix}_${band.id}_${stop.id}`}
                className="flex items-center justify-center text-[10px] text-slate-700"
                style={{ width: `${stop.ratio}%`, backgroundColor: stop.color }}
                title={`${stop.color} ${stop.ratio}%`}
              >
                {!compact && (
                  <span className="rounded-full bg-white/85 px-1.5 py-0.5">{stop.ratio}%</span>
                )}
              </div>
            ))}
          </div>
          {!compact && (
            <div className="mt-2 flex flex-wrap gap-1">
              {band.stops.map((stop) => (
                <span
                  key={`${suffix}_chip_${stop.id}`}
                  className="rounded-full bg-slate-50 px-2 py-1 text-[10px] text-slate-500"
                >
                  {stop.color} {stop.ratio}%
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );

  const applyPaletteHistoryEntry = (chainId: string, palette: MergeChain["palette"]) => {
    updateChain(chainId, (prev) => {
      const history = [...(prev.paletteHistory ?? [])];
      if (prev.palette.length > 0) {
        history.unshift({
          id: makeId("palette_history"),
          createdAt: Date.now(),
          palette: prev.palette,
        });
      }
      return {
        ...prev,
        paletteMode: "manual",
        palette,
        paletteHistory: history.slice(0, 20),
      };
    });
  };

  const startSketchGeneration = async (chainId: string) => {
    const chain = project.chains.find((c) => c.id === chainId);
    if (!chain) return;
    const variantTotal = Math.max(1, Math.min(10, Number(variantCountDrafts[chainId] ?? "1") || 1));
    const davinciApiKey =
      typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) : null;

    const setGen = (updater: Parameters<typeof setGenProgress>[1]) => setGenProgress(chainId, updater);
    setGen({ loading: true, progress: 0, label: `开始为 ${chain.name} 生成 ${variantTotal} 版草图…`, error: "" });

    try {
      // Auto-match style references if none uploaded
      let autoStyleRefs: string[] = (chain.styleReferenceImages ?? []).map((it) => it.dataUrl).slice(0, 3);
      if (autoStyleRefs.length === 0) {
        setGen((p) => ({ ...p, progress: 1, label: "自动匹配风格参考图…" }));
        try {
          const matchRes = await fetch("/api/match-style", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ theme: chain.name, count: 2 }),
          });
          if (matchRes.ok) {
            const matchData = await matchRes.json();
            autoStyleRefs = (matchData.matches ?? []).map((m: { dataUrl: string }) => m.dataUrl).slice(0, 2);
            if (autoStyleRefs.length > 0) {
              pushActivityLog({
                stage: "system",
                title: "自动匹配风格参考图",
                status: "info",
                summary: `已从标准库中匹配 ${autoStyleRefs.length} 条相似链作为风格参考。`,
                lines: (matchData.matches ?? []).map((m: { theme: string; score: number }) => `${m.theme} (相似度:${m.score})`),
              });
            }
          }
        } catch { /* ignore match errors */ }
      }

      const existingMaxIndex = Math.max(0, ...chain.variants.map((v) => v.variantIndex));
      for (let vi = existingMaxIndex + 1; vi <= existingMaxIndex + variantTotal; vi += 1) {
        const promptText = buildThemeIconPrompt(
          `${project.settings.overallTheme} · ${chain.name}`,
          chain.items.map((it) => it.detailedPrompt || it.prompt),
          chain.colorPromptText || buildPaletteAnalysisPrompt(chain.palette),
          autoStyleRefs.length,
        );
        const logId = pushActivityLog({
          stage: "sketch",
          title: `${chain.name} · 第 ${vi} 版生图`,
          chainName: chain.name,
          model: NANO_PRO_MODEL_LABEL,
          endpoint: "/api/theme-icons",
          status: "running",
          summary: "准备提交 DaVinci Nano Pro 生图任务。",
          lines: [
            `垫图：${FIXED_NANO_REFERENCE_PATH}`,
            `输出规格：${THEME_ICON_RESOLUTION_LABEL} / ${getSheetAspectRatio(chain.itemCount)}`,
            `图标数量：${chain.itemCount}`,
          ],
          prompt: promptText,
        });

        setGen((p) => ({ ...p, progress: 2, label: `${chain.name} · 第 ${vi}/${variantTotal} 版生图中…` }));

        const response = await fetch("/api/theme-icons", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            theme: `${project.settings.overallTheme} · ${chain.name}`,
            count: 1,
            styles: [2],
            elementsOverride: chain.items.map((it) => it.detailedPrompt || it.prompt),
            extraPrompt: chain.colorPromptText || buildPaletteAnalysisPrompt(chain.palette),
            referenceImages: chain.referenceImages.map((it) => it.dataUrl).slice(0, 1),
            styleReferenceImages: autoStyleRefs,
            ...(davinciApiKey ? { davinciApiKey } : {}),
          }),
        });

        if (!response.ok || !response.body) {
          const txt = await response.text().catch(() => "");
          throw new Error(txt || "生成接口调用失败");
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        type RouteResult = { imageUrls: string[]; cutoutUrls?: string[]; warning?: string };
        let finalResult: RouteResult | null = null;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const chunks = buffer.split("\n\n");
          buffer = chunks.pop() ?? "";
          for (const chunk of chunks) {
            const lines = chunk.split("\n");
            const evtLine = lines.find((l) => l.startsWith("event: "));
            const dataLine = lines.find((l) => l.startsWith("data: "));
            if (!evtLine || !dataLine) continue;
            const evt = evtLine.slice(7).trim();
            let payload: Record<string, unknown> = {};
            try { payload = JSON.parse(dataLine.slice(6).trim()) as Record<string, unknown>; } catch { continue; }
            if (evt === "progress") {
              const pct = Number(payload.percent ?? 0);
              const lbl = String(payload.label ?? "处理中");
              setGen((p) => ({ ...p, progress: pct, label: `${chain.name} · 第 ${vi}/${variantTotal} 版: ${lbl}` }));
              updateActivityLog(logId, (prev) => ({ ...prev, summary: `${lbl}（${pct}%）` }));
            } else if (evt === "result") {
              finalResult = {
                imageUrls: Array.isArray(payload.imageUrls) ? payload.imageUrls.map((v) => String(v)) : [],
                cutoutUrls: Array.isArray(payload.cutoutUrls) ? payload.cutoutUrls.map((v) => String(v)) : [],
                warning: payload.warning ? String(payload.warning) : undefined,
              };
            } else if (evt === "error") {
              throw new Error(String(payload.message ?? "生成失败"));
            }
          }
        }

        if (!finalResult || finalResult.imageUrls.length === 0) throw new Error("未拿到可用草图");

        const cutoutUrls = finalResult.cutoutUrls ?? [];
        const iconData: string[] = [];
        for (let i = 0; i < finalResult.imageUrls.length; i += 1) {
          const src = cutoutUrls[i] || finalResult.imageUrls[i];
          iconData.push(...(await splitSheetToIcons(src, chain.itemCount)));
        }

        const variant: ChainVariant = {
          id: makeId(`variant_${chain.id}`),
          variantIndex: vi,
          createdAt: Date.now(),
          promptSummary: chain.items.map((it) => it.detailedPrompt || it.prompt).join(" | "),
          sheetUrls: finalResult.imageUrls,
          cutoutUrls,
          warning: finalResult.warning,
          icons: chain.items.slice(0, chain.itemCount).map((item, idx) => ({
            id: makeId(`icon_${item.id}`),
            itemId: item.id,
            level: item.level,
            prompt: item.detailedPrompt || item.prompt,
            imageUrl: iconData[idx] || "",
            sourceSheetUrl: finalResult!.imageUrls[Math.min(finalResult!.imageUrls.length - 1, Math.floor(idx / 9))] || "",
            sourceCutoutUrl: cutoutUrls[Math.floor(idx / 9)],
            sourceSheetIndex: Math.floor(idx / 9),
            sourceCellIndex: idx % 9,
          })),
        };

        applyChainVariant(chain.id, variant);
        updateActivityLog(logId, (prev) => ({
          ...prev,
          status: "success",
          summary: `第 ${vi} 版已完成，切出 ${iconData.filter(Boolean).length} 个图标。`,
        }));
      }

      setGen((p) => ({ ...p, loading: false, progress: 100, label: `${chain.name} 已完成 ${variantTotal} 版草图` }));
    } catch (err) {
      setGen((p) => ({ ...p, loading: false, progress: 0, label: "", error: err instanceof Error ? err.message : "草图生成失败" }));
    }
  };

  const runPlanner = async (chain: MergeChain, mode: PlannerMode) => {
    if ((mode === "theme" || mode === "palette" || mode === "enrich") && !hasCustomThemeName(chain)) {
      pushActivityLog({
        stage: "planning",
        title:
          mode === "palette"
            ? "根据主题自动配色"
            : mode === "enrich"
              ? "丰富提示词"
              : "根据主题自动规划链条",
        chainName: chain.name,
        model: PLANNER_MODEL_LABEL,
        endpoint: "/api/merge-plan",
        status: "error",
        summary: "请先设置链条主题名。",
      });
      window.alert("请先设置链条主题名。");
      return;
    }

    setLoadingId(chain.id);
    const effectiveBriefElements = getEffectiveBriefElements(
      chain.name,
      chain.items.map((item) => item.prompt),
    );
    const previousPalettePrompt = mode === "palette" ? buildPaletteAnalysisPrompt(chain.palette) : "";
    const palettePrompt =
      mode === "palette"
        ? ""
        : mode === "enrich"
          ? buildCurrentPalettePrompt(chain.palette)
          : buildPaletteAnalysisPrompt(chain.palette);
    const plannerPrompt = buildPlannerDebugPrompt({
      mode,
      overallTheme: project.settings.overallTheme,
      chainName: chain.name,
      chainKind: chain.kind,
      itemCount: chain.itemCount,
      imagesCount: mode === "reference" ? chain.referenceImages.length : 0,
      briefElements: effectiveBriefElements,
      palettePrompt,
      previousPalettePrompt,
    });
    const logId = pushActivityLog({
      stage: "planning",
      title:
        mode === "reference"
          ? "根据截图反推链条元素"
          : mode === "palette"
            ? "根据主题自动配色"
            : mode === "enrich"
              ? "丰富提示词"
            : "根据主题自动规划链条",
      chainName: chain.name,
      model: PLANNER_MODEL_LABEL,
      endpoint: "/api/merge-plan",
      status: "running",
      summary:
        mode === "reference"
          ? "正在调用 Gemini 分析策划截图并识别总主题、元素描述。"
          : mode === "palette"
            ? "正在调用 Gemini 根据链条主题名生成配色建议。"
            : mode === "enrich"
              ? "正在调用 Gemini 结合元素和色卡生成详细提示词。"
            : "正在调用 Gemini 根据链条主题名规划元素与配色。",
      lines: [
        `链条类型：${getChainKindLabel(chain.kind)}`,
        `参考图数量：${mode === "reference" ? chain.referenceImages.length : 0}`,
        `目标合成物数量：${chain.itemCount}`,
        ...(mode === "palette" && previousPalettePrompt ? ["本次要求明显避开当前色卡"] : []),
        ...(mode === "palette" ? formatPreviousPaletteLines(chain.palette) : []),
      ],
      prompt: plannerPrompt,
    });
    try {
      const res = await fetch("/api/merge-plan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode,
          overallTheme: project.settings.overallTheme,
          chainKind: chain.kind,
          chainName: chain.name,
          itemCount: chain.itemCount,
          images: mode === "reference" ? chain.referenceImages.map((item) => item.dataUrl) : [],
          styleReferenceImages: mode === "enrich" ? (chain.styleReferenceImages ?? []).map((item) => item.dataUrl).slice(0, 3) : [],
          briefElements: effectiveBriefElements,
          palettePrompt,
          previousPalettePrompt,
        }),
      });
      if (!res.ok) {
        throw new Error((await res.text().catch(() => "")) || "Gemini 规划失败");
      }
      const data = await res.json();
      if (mode === "palette") {
        updateChain(chain.id, (prev) => {
          const history = [...(prev.paletteHistory ?? [])];
          if (prev.palette.length > 0) {
            history.unshift({
              id: makeId("palette_history"),
              createdAt: Date.now() - 1,
              palette: prev.palette,
            });
          }
          if (Array.isArray(data.palette) && data.palette.length > 0) {
            history.unshift({
              id: makeId("palette_history"),
              createdAt: Date.now(),
              palette: data.palette,
            });
          }
          return {
            ...prev,
            paletteMode: data.source === "fallback" ? prev.paletteMode : "auto",
            palette: Array.isArray(data.palette) && data.palette.length > 0 ? data.palette : prev.palette,
            paletteHistory: history.slice(0, 20),
            colorPromptText: typeof data.colorText === "string" ? data.colorText : prev.colorPromptText,
          };
        });
      } else if (mode === "enrich") {
        updateChain(chain.id, (prev) => ({
          ...prev,
          colorPromptText: typeof data.colorText === "string" ? data.colorText : prev.colorPromptText,
          elementPromptText: typeof data.elementText === "string" ? data.elementText : prev.elementPromptText,
          items: prev.items.map((prevItem, index) => ({
            ...prevItem,
            detailedPrompt: data.detailedElements?.[index] || prevItem.detailedPrompt,
          })),
        }));
      } else {
        applyPlannerResult(chain.id, data);
      }
      updateActivityLog(logId, (prev) => ({
        ...prev,
        status: "success",
        prompt: typeof data.debugPromptUsed === "string" && data.debugPromptUsed.trim() ? data.debugPromptUsed : prev.prompt,
        summary:
          data.source === "reference"
            ? `Gemini 已识别总主题「${data.detectedTheme || chain.name}」，并返回 ${Array.isArray(data.detailedElements) ? data.detailedElements.length : 0} 条元素信息。`
            : mode === "palette"
              ? "Gemini 已根据链条主题名更新配色建议。"
              : mode === "enrich"
                ? `Gemini 已生成 ${Array.isArray(data.detailedElements) ? data.detailedElements.length : 0} 条详细提示词。`
              : `Gemini 已返回 ${Array.isArray(data.prompts) ? data.prompts.length : 0} 个提示词和 3 段色卡建议。`,
        lines: [
          `来源模式：${data.source === "reference" ? "参考图反推" : data.source === "theme" ? "主题规划" : "本地兜底"}`,
          ...(data.detectedTheme ? [`识别总主题：${data.detectedTheme}`] : []),
          `返回 prompts：${Array.isArray(data.prompts) ? data.prompts.length : 0} 个`,
          `返回 detailedElements：${Array.isArray(data.detailedElements) ? data.detailedElements.length : 0} 个`,
          ...formatPaletteLines(data.palette),
        ],
      }));
    } catch (error) {
      updateActivityLog(logId, (prev) => ({
        ...prev,
        status: "error",
        summary: error instanceof Error ? error.message : "Gemini 规划失败",
      }));
    } finally {
      setLoadingId(null);
    }
  };

  const commitItemCount = (chain: MergeChain, rawValue: string) => {
    const normalized = Math.max(5, Math.min(14, Number(rawValue) || chain.itemCount || 5));
    updateChain(chain.id, (prev) => ({
      ...prev,
      itemCount: normalized,
      items: syncChainItems(prev.items, normalized, prev.name),
    }));
    setItemCountDrafts((prev) => {
      const next = { ...prev };
      delete next[chain.id];
      return next;
    });
  };

  const handleReferenceUpload = async (chain: MergeChain, files: FileList) => {
    if (!files.length) return;
    pushActivityLog({
      stage: "upload",
      title: "上传需求截图",
      chainName: chain.name,
      status: "info",
      summary: "已读取本地截图，当前步骤还没有调用模型；点击“反推元素”后才会触发 Gemini。",
      lines: Array.from(files)
        .slice(0, 6)
        .map((file) => `文件：${file.name}`),
    });
    const nextFiles = await readFilesAsDataUrls(files);
    updateChain(chain.id, (prev) => ({
      ...prev,
      referenceImages: [...prev.referenceImages, ...nextFiles].slice(0, 6),
    }));
  };

  const handleStyleReferenceUpload = async (chain: MergeChain, files: FileList) => {
    if (!files.length) return;
    pushActivityLog({
      stage: "upload",
      title: "上传风格参考图",
      chainName: chain.name,
      status: "info",
      summary: `已上传风格参考图，生图时将作为参考图2/3/4传给 DaVinci 强化风格控制。`,
    });
    const nextFiles = await readFilesAsDataUrls(files);
    updateChain(chain.id, (prev) => ({
      ...prev,
      styleReferenceImages: [...(prev.styleReferenceImages ?? []), ...nextFiles].slice(0, 3),
    }));
  };

  return (
    <section className="space-y-6">
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">链路规划</h2>
          <details className="mt-2">
            <summary className="cursor-pointer text-xs font-medium text-slate-400 hover:text-slate-600">操作指引</summary>
            <ol className="mt-2 list-inside list-decimal space-y-1 text-sm leading-6 text-slate-500">
              <li>先上传需求截图，点击反推元素</li>
              <li>点击自动配色，并调整色卡</li>
              <li>点击丰富提示词</li>
              <li>点击开始生图</li>
            </ol>
          </details>
        </div>
      </section>

      {project.chains.map((chain) => (
        <section key={chain.id} className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="font-display text-lg font-bold text-slate-900">
                {getDefaultChainTheme(chain.kind, chain.order)}
              </h3>
            </div>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-4 xl:grid-cols-[320px_120px_minmax(0,1fr)]">
            <label className="space-y-2">
              <span className="text-sm font-medium text-slate-700">链条主题名</span>
              <input
                value={chain.name}
                onChange={(e) =>
                  updateChain(chain.id, (prev) => ({
                    ...prev,
                    name: e.target.value,
                    items: syncChainItems(prev.items, prev.itemCount, e.target.value),
                  }))
                }
                className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"
              />
            </label>
            <label className="space-y-2">
              <span className="text-sm font-medium text-slate-700">合成物数量</span>
              <input
                type="number"
                min={5}
                max={14}
                value={itemCountDrafts[chain.id] ?? String(chain.itemCount)}
                onChange={(e) => {
                  const nextValue = e.target.value;
                  setItemCountDrafts((prev) => ({ ...prev, [chain.id]: nextValue }));
                  const parsed = Number(nextValue);
                  if (!nextValue || !Number.isInteger(parsed) || parsed < 5 || parsed > 14) return;
                  updateChain(chain.id, (prev) => ({
                    ...prev,
                    itemCount: parsed,
                    items: syncChainItems(prev.items, parsed, prev.name),
                  }));
                }}
                onBlur={(e) => commitItemCount(chain, e.target.value)}
                className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3"
              />
            </label>
            <div className="space-y-2">
              <span className="text-sm font-medium text-slate-700">需求截图</span>
              <div
                tabIndex={0}
                className="rounded-2xl border border-slate-200 bg-slate-50 p-4 focus-within:ring-2 focus-within:ring-blue-300"
                onMouseEnter={(e) => (e.currentTarget as HTMLDivElement).focus()}
                onMouseLeave={(e) => (e.currentTarget as HTMLDivElement).blur()}
                onPaste={async (e) => {
                  const items = e.clipboardData?.items;
                  if (!items) return;
                  const imageFiles: File[] = [];
                  for (let i = 0; i < items.length; i++) {
                    if (items[i].type.startsWith("image/")) {
                      const file = items[i].getAsFile();
                      if (file) imageFiles.push(file);
                    }
                  }
                  if (imageFiles.length === 0) return;
                  e.preventDefault();
                  const dt = new DataTransfer();
                  imageFiles.forEach((f) => dt.items.add(f));
                  await handleReferenceUpload(chain, dt.files);
                }}
              >
                <div className="flex items-start justify-between gap-3">
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-400">
                      <svg viewBox="0 0 16 16" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M8 11V3" strokeLinecap="round" />
                        <path d="M5.5 5.5L8 3l2.5 2.5" strokeLinecap="round" strokeLinejoin="round" />
                        <path d="M3 11.5V13h10v-1.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </span>
                    <span className="min-w-0 text-sm text-slate-500">
                      {chain.referenceImages.length > 0
                        ? `已上传 ${chain.referenceImages.length} 张策划需求截图`
                        : "上传策划需求截图，系统会自动拆解提示词（支持 Ctrl+V 粘贴）"}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="hidden"
                      onChange={async (e) => {
                        if (!e.target.files?.length) return;
                        await handleReferenceUpload(chain, e.target.files);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  {chain.referenceImages.length > 0 && (
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      {chain.referenceImages.map((image) => {
                        const expanded = expandedReferenceIds[chain.id] === image.id;
                        return (
                          <div
                            key={image.id}
                            className={`group relative overflow-hidden rounded-xl border bg-white ${
                              expanded ? "border-blue-500" : "border-slate-200"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedReferenceIds((prev) => ({
                                  ...prev,
                                  [chain.id]: prev[chain.id] === image.id ? null : image.id,
                                }))
                              }
                              className="block"
                            >
                              <img src={image.dataUrl} alt={image.name} className="h-14 w-14 object-cover" />
                            </button>
                            <button
                              type="button"
                              aria-label="删除参考图"
                              onClick={() => {
                                updateChain(chain.id, (prev) => ({
                                  ...prev,
                                  referenceImages: prev.referenceImages.filter((item) => item.id !== image.id),
                                }));
                                setExpandedReferenceIds((prev) => ({
                                  ...prev,
                                  [chain.id]: prev[chain.id] === image.id ? null : prev[chain.id],
                                }));
                              }}
                              className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] text-white opacity-0 shadow transition group-hover:opacity-100"
                            >
                              -
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => runPlanner(chain, "reference")}
                    disabled={loadingId === chain.id}
                    className="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 disabled:opacity-50"
                  >
                    {loadingId === chain.id ? "反推中…" : "反推元素"}
                  </button>
                </div>

                {chain.referenceImages.length > 0 && (
                  <div className="mt-4 space-y-3">
                    {expandedReferenceIds[chain.id] &&
                      chain.referenceImages
                        .filter((image) => image.id === expandedReferenceIds[chain.id])
                        .map((image) => (
                          <div key={image.id} className="overflow-hidden rounded-2xl border border-white bg-white">
                            <img src={image.dataUrl} alt={image.name} className="max-h-64 w-full object-contain bg-slate-50" />
                            <div className="p-3">
                              <p className="truncate text-xs text-slate-500">{image.name}</p>
                            </div>
                          </div>
                        ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 风格参考图 */}
          <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <span className="text-sm font-medium text-slate-700">风格参考图</span>
                <span className="text-xs text-slate-400">（最多3张，生图时作为参考图2/3/4传给 DaVinci）</span>
              </div>
              <label className="shrink-0 cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:border-blue-300 hover:text-blue-700">
                上传
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={async (e) => {
                    if (!e.target.files?.length) return;
                    await handleStyleReferenceUpload(chain, e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            </div>
            {(chain.styleReferenceImages ?? []).length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {(chain.styleReferenceImages ?? []).map((image) => (
                  <div key={image.id} className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white">
                    <img src={image.dataUrl} alt={image.name} className="h-20 w-20 object-cover" />
                    <button
                      type="button"
                      aria-label="删除风格参考图"
                      onClick={() => {
                        updateChain(chain.id, (prev) => ({
                          ...prev,
                          styleReferenceImages: (prev.styleReferenceImages ?? []).filter((item) => item.id !== image.id),
                        }));
                      }}
                      className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] text-white opacity-0 shadow transition group-hover:opacity-100"
                    >
                      -
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 space-y-5">
            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div
                className="flex cursor-pointer items-center justify-between"
                onClick={() => setExpandedPaletteIds((prev) => ({ ...prev, [chain.id]: !prev[chain.id] }))}
              >
                <p className="font-display text-sm font-bold text-slate-900">
                  <span className="mr-1.5 inline-block text-xs text-slate-400" style={{ transform: expandedPaletteIds[chain.id] ? "rotate(90deg)" : "none", transition: "transform 0.15s", display: "inline-block" }}>▶</span>
                  色卡配置
                </p>
                <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPaletteHistoryIds((prev) => ({
                        ...prev,
                        [chain.id]: !prev[chain.id],
                      }))
                    }
                    className="press-scale rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-500 hover:text-slate-700"
                  >
                    {expandedPaletteHistoryIds[chain.id] ? "收起历史" : `历史 (${chain.paletteHistory?.length ?? 0})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => runPlanner(chain, "palette")}
                    disabled={loadingId === chain.id}
                    className="press-scale rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                  >
                    自动配色
                  </button>
                </div>
              </div>
              {expandedPaletteIds[chain.id] && (<><div className="mt-4">
                <PaletteEditor
                  bands={chain.palette}
                  onChange={(bands) =>
                    updateChain(chain.id, (prev) => ({
                      ...prev,
                      paletteMode: "manual",
                      palette: bands,
                    }))
                  }
                  onBandContextMenu={(e, bandIndex) => {
                    e.preventDefault();
                    setPaletteCtxMenu({ x: e.clientX, y: e.clientY, chainId: chain.id, bandIndex, source: "editor" });
                  }}
                />
              </div>
              {expandedPaletteHistoryIds[chain.id] && (
                <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-slate-900">历史色卡</p>
                    <span className="text-xs text-slate-500">{chain.paletteHistory?.length ?? 0} 条</span>
                  </div>
                  {chain.paletteHistory && chain.paletteHistory.length > 0 ? (
                    <div className="mt-4 overflow-x-auto pb-2">
                      <div className="grid min-w-[1100px] grid-cols-5 gap-3">
                        {chain.paletteHistory.slice(0, 10).map((entry) => (
                        <div key={entry.id} className="group/hist relative rounded-2xl border border-slate-200 bg-slate-50 p-2">
                          <button
                            type="button"
                            onClick={() => {
                              updateChain(chain.id, (prev) => ({
                                ...prev,
                                paletteHistory: (prev.paletteHistory ?? []).filter((h) => h.id !== entry.id),
                              }));
                            }}
                            className="absolute -right-1.5 -top-1.5 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-white opacity-0 shadow-sm transition-opacity group-hover/hist:opacity-100"
                            title="删除此色卡"
                          >
                            <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M3 6h6" strokeLinecap="round" />
                            </svg>
                          </button>
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[10px] text-slate-500">
                              {new Date(entry.createdAt).toLocaleString("zh-CN")}
                            </p>
                            <button
                              type="button"
                              onClick={() => applyPaletteHistoryEntry(chain.id, entry.palette)}
                              className="rounded-lg border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-700"
                            >
                              应用这版
                            </button>
                          </div>
                          <div className="mt-2">
                            {renderPalettePreview({ ...chain, palette: entry.palette }, entry.id, true, chain.id, entry.id)}
                          </div>
                        </div>
                      ))}
                      </div>
                    </div>
                  ) : (
                    <p className="mt-4 text-sm text-slate-500">暂无历史色卡。</p>
                  )}
                </div>
              )}
              </>)}
            </div>

            <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
              <div
                className="flex cursor-pointer items-center justify-between"
                onClick={() => setExpandedPromptIds((prev) => ({ ...prev, [chain.id]: !prev[chain.id] }))}
              >
                <p className="font-display text-sm font-bold text-slate-900">
                  <span className="mr-1.5 inline-block text-xs text-slate-400" style={{ transform: expandedPromptIds[chain.id] ? "rotate(90deg)" : "none", transition: "transform 0.15s", display: "inline-block" }}>▶</span>
                  合成物提示词
                </p>
                <div onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => runPlanner(chain, "enrich")}
                    disabled={loadingId === chain.id}
                    className="press-scale rounded-full bg-blue-600 px-3 py-1 text-xs font-medium text-white disabled:opacity-50"
                  >
                    {loadingId === chain.id ? "丰富中…" : "丰富提示词"}
                  </button>
                </div>
              </div>
              {expandedPromptIds[chain.id] && (
                <div className="mt-4 overflow-x-auto pb-2">
                  <div className="flex w-full gap-2">
                    {chain.items.map((item, index) => (
                      <div
                        key={item.id}
                        className="w-[calc((100%-40px)/6.4)] min-w-[160px] shrink-0 rounded-2xl border border-slate-200 bg-white p-3"
                      >
                        <p className="text-sm font-medium text-slate-700">{index + 1}级</p>
                        <textarea
                          value={item.detailedPrompt}
                          onChange={(e) =>
                            updateChain(chain.id, (prev) => ({
                              ...prev,
                              items: prev.items.map((prevItem) =>
                                prevItem.id === item.id ? { ...prevItem, detailedPrompt: e.target.value } : prevItem,
                              ),
                            }))
                          }
                          rows={8}
                          placeholder="Gemini 生成的详细元素描述会出现在这里，可继续人工修改"
                          className="mt-2 h-48 w-full rounded-2xl border border-slate-200 bg-white px-3 py-3 text-sm leading-6 text-slate-600"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-3">
              {genStates[chain.id] && (genStates[chain.id].loading || genStates[chain.id].progress > 0 || genStates[chain.id].error) && (
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
                    <span>{genStates[chain.id].label || "处理中"}</span>
                    <span>{genStates[chain.id].progress}%</span>
                  </div>
                  <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200">
                    <div
                      className="progress-shimmer progress-glow h-2 rounded-full transition-all"
                      style={{ width: `${Math.max(0, Math.min(genStates[chain.id].progress, 100))}%` }}
                    />
                  </div>
                  {genStates[chain.id].error && <p className="mt-2 text-xs text-red-600">{genStates[chain.id].error}</p>}
                </div>
              )}
              <div className="flex items-center justify-end gap-3">
                <label className="flex items-center gap-2 text-sm text-slate-600">
                  <span>生成几版</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={variantCountDrafts[chain.id] ?? "1"}
                    onChange={(e) =>
                      setVariantCountDrafts((prev) => ({
                        ...prev,
                        [chain.id]: e.target.value,
                      }))
                    }
                    className="w-20 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => startSketchGeneration(chain.id)}
                  disabled={genStates[chain.id]?.loading === true}
                  className="rounded-2xl bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                  {genStates[chain.id]?.loading ? "生图中…" : "开始生图"}
                </button>
              </div>
            </div>
          </div>
        </section>
      ))}

      {paletteCtxMenu && (
        <div
          className="fixed z-50 min-w-[140px] animate-scale-in rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg"
          style={{ left: paletteCtxMenu.x, top: paletteCtxMenu.y }}
        >
          <button
            type="button"
            onClick={() => {
              const chain = project.chains.find((c) => c.id === paletteCtxMenu.chainId);
              if (!chain) { setPaletteCtxMenu(null); return; }
              let band: PaletteBand | undefined;
              if (paletteCtxMenu.source === "history" && paletteCtxMenu.historyEntryId) {
                const entry = chain.paletteHistory?.find((h) => h.id === paletteCtxMenu.historyEntryId);
                band = entry?.palette[paletteCtxMenu.bandIndex];
              } else {
                band = chain.palette[paletteCtxMenu.bandIndex];
              }
              if (band) setCopiedBand(JSON.parse(JSON.stringify(band)));
              setPaletteCtxMenu(null);
            }}
            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
          >
            复制色卡
          </button>
          {copiedBand && (
            <button
              type="button"
              onClick={() => {
                const { chainId, bandIndex, source, historyEntryId } = paletteCtxMenu;
                if (source === "history" && historyEntryId) {
                  updateChain(chainId, (prev) => ({
                    ...prev,
                    paletteHistory: (prev.paletteHistory ?? []).map((h) => {
                      if (h.id !== historyEntryId) return h;
                      const next = [...h.palette];
                      next[bandIndex] = { ...copiedBand, id: next[bandIndex]?.id ?? copiedBand.id };
                      return { ...h, palette: next };
                    }),
                  }));
                } else {
                  updateChain(chainId, (prev) => ({
                    ...prev,
                    paletteMode: "manual",
                    palette: prev.palette.map((b, i) =>
                      i === bandIndex ? { ...copiedBand, id: b.id, tier: b.tier, label: b.label } : b,
                    ),
                  }));
                }
                setPaletteCtxMenu(null);
              }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50 hover:text-blue-700"
            >
              粘贴色卡
            </button>
          )}
        </div>
      )}
    </section>
  );
}
