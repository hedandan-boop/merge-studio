"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMergeStudio } from "../context";
import { getChainKindLabel, makeId, STORAGE_KEYS } from "../helpers";
import { ChainKind, RefineIcon, RefineSlot, RefineVariant, RefineVariantRow } from "../types";

type RefineCtxMenu = {
  kind: "icon";
  x: number;
  y: number;
  chainId: string;
  variantRowId: string;
  iconIndex: number;
  icon: RefineIcon;
} | {
  kind: "row";
  x: number;
  y: number;
  chainId: string;
  variantRowId: string;
} | null;

type DragState = { chainId: string; variantRowId: string; fromIndex: number } | null;
type RefineProgress = { status: "queued" | "running" | "done" | "error"; message: string };

function getKindOrder(kind: ChainKind): number {
  return kind === "generator" ? 0 : kind === "main" ? 1 : 2;
}

export default function MergeStudioRefinePage() {
  const { project, updateRefineSlot, pushActivityLog } = useMergeStudio();
  const [ctxMenu, setCtxMenu] = useState<RefineCtxMenu>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragState, setDragState] = useState<DragState>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{ variantRowId: string; index: number } | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [refineProgress, setRefineProgress] = useState<Map<string, RefineProgress>>(new Map());
  const [variantPanel, setVariantPanel] = useState<{ iconId: string; chainId: string; variantRowId: string } | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set());
  const variantBubbleRef = useRef<HTMLDivElement>(null);
  const variantAnchorRect = useRef<DOMRect | null>(null);

  const slots: RefineSlot[] = (project.refineSlots ?? [])
    .filter((s) => s.variants && s.variants.length > 0)
    .slice()
    .sort((a, b) => getKindOrder(a.chainKind) - getKindOrder(b.chainKind));

  const hasAny = slots.length > 0;

  useEffect(() => {
    if (!ctxMenu) return;
    const dismiss = () => setCtxMenu(null);
    const raf = requestAnimationFrame(() => {
      window.addEventListener("click", dismiss);
      window.addEventListener("contextmenu", dismiss);
    });
    return () => { cancelAnimationFrame(raf); window.removeEventListener("click", dismiss); window.removeEventListener("contextmenu", dismiss); };
  }, [ctxMenu]);

  useEffect(() => {
    if (!variantPanel || !variantBubbleRef.current || !variantAnchorRect.current) return;
    const bubble = variantBubbleRef.current;
    const a = variantAnchorRect.current;
    const bw = bubble.offsetWidth;
    let left = a.left + a.width / 2 - bw / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - bw - 8));
    bubble.style.transform = `translate(${left}px, ${a.bottom + 8}px)`;
  }, [variantPanel]);

  const getDavinciKey = () => typeof window !== "undefined" ? window.localStorage.getItem(STORAGE_KEYS.davinciApiKey) || "" : "";

  const handleRefineIcons = useCallback(async (chainId: string, variantRowId: string, icons: RefineIcon[]) => {
    const chain = project.chains.find((c) => c.id === chainId);
    const theme = chain?.name || project.settings.overallTheme;
    for (const icon of icons) setRefineProgress((p) => new Map(p).set(icon.id, { status: "queued", message: "排队中..." }));

    for (const icon of icons) {
      setRefineProgress((p) => new Map(p).set(icon.id, { status: "running", message: "GPT Image 2.0 细化中..." }));
      try {
        const res = await fetch("/api/refine-icon", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sourceImageUrl: icon.imageUrl, prompt: icon.prompt, level: icon.level, theme, davinciApiKey: getDavinciKey(), variantCount: 6 }),
        });
        if (!res.ok) throw new Error(`API error: ${res.status}`);
        const data = await res.json();
        if (data.variants?.length) {
          const newVars: RefineVariant[] = data.variants.map((url: string) => ({ id: makeId("rv"), imageUrl: url, createdAt: Date.now() }));
          updateRefineSlot(chainId, (slot) => ({
            ...slot,
            variants: slot.variants.map((vr) => vr.id === variantRowId ? {
              ...vr,
              icons: vr.icons.map((ic) => ic.id === icon.id ? { ...ic, refineVariants: [...(ic.refineVariants ?? []), ...newVars] } : ic),
            } : vr),
          }));
          setRefineProgress((p) => new Map(p).set(icon.id, { status: "done", message: "完成" }));
        } else {
          setRefineProgress((p) => new Map(p).set(icon.id, { status: "error", message: "无结果" }));
        }
      } catch (e) {
        setRefineProgress((p) => new Map(p).set(icon.id, { status: "error", message: (e instanceof Error ? e.message : String(e)).slice(0, 60) }));
      }
    }
    pushActivityLog({ stage: "system", title: "细化完成", status: "success", summary: `已为 ${icons.length} 个图标生成细化方案` });
  }, [project.chains, project.settings.overallTheme, updateRefineSlot, pushActivityLog]);

  const handleDrop = useCallback((chainId: string, toVariantRowId: string, toIndex: number) => {
    if (!dragState || dragState.chainId !== chainId) return;
    updateRefineSlot(chainId, (slot) => {
      const srcRow = slot.variants.find((v) => v.id === dragState.variantRowId);
      const dstRow = slot.variants.find((v) => v.id === toVariantRowId);
      if (!srcRow || !dstRow) return slot;
      const sameRow = srcRow.id === dstRow.id;
      const [moved] = srcRow.icons.splice(dragState.fromIndex, 1);
      moved.level = toIndex + 1;
      if (sameRow) {
        const insertAt = toIndex > dragState.fromIndex ? toIndex - 1 : toIndex;
        dstRow.icons.splice(insertAt, 0, moved);
      } else {
        dstRow.icons.splice(toIndex, 0, moved);
      }
      srcRow.icons.forEach((ic, i) => { ic.level = i + 1; });
      dstRow.icons.forEach((ic, i) => { ic.level = i + 1; });
      return { ...slot, variants: slot.variants.filter((v) => v.icons.length > 0) };
    });
    setDragState(null);
    setDragOverTarget(null);
  }, [dragState, updateRefineSlot]);

  const handleFlip = (chainId: string, variantRowId: string, iconId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? {
        ...vr,
        icons: vr.icons.map((ic) => ic.id === iconId ? { ...ic, flipH: !ic.flipH } : ic),
      } : vr),
    }));
    setCtxMenu(null);
  };

  const handleApplyVariant = (chainId: string, variantRowId: string, iconId: string, variantId: string, variantUrl: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? {
        ...vr,
        icons: vr.icons.map((ic) => {
          if (ic.id !== iconId) return ic;
          const currentUrl = ic.imageUrl;
          const swappedBack: RefineVariant = { id: makeId("rv_swap"), imageUrl: currentUrl, createdAt: Date.now() };
          const updatedVariants = [swappedBack, ...(ic.refineVariants ?? []).filter((v) => v.id !== variantId)];
          return { ...ic, imageUrl: variantUrl, refinedUrl: variantUrl, refineVariants: updatedVariants };
        }),
      } : vr),
    }));
    setVariantPanel(null);
  };

  const handleRevert = (chainId: string, variantRowId: string, iconId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? {
        ...vr,
        icons: vr.icons.map((ic) => ic.id === iconId ? { ...ic, imageUrl: ic.originalUrl, refinedUrl: undefined } : ic),
      } : vr),
    }));
    setCtxMenu(null);
  };

  const handleDeleteIcon = (chainId: string, variantRowId: string, iconId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? {
        ...vr,
        icons: vr.icons.filter((ic) => ic.id !== iconId).map((ic, i) => ({ ...ic, level: i + 1 })),
      } : vr).filter((vr) => vr.icons.length > 0),
    }));
    setCtxMenu(null);
  };

  const handleDeleteRow = (chainId: string, variantRowId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.filter((vr) => vr.id !== variantRowId),
    }));
    setCtxMenu(null);
  };

  const handleArchiveRow = (chainId: string, variantRowId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? { ...vr, inPool: true } : vr),
    }));
  };

  const handleUnarchiveRow = (chainId: string, variantRowId: string) => {
    updateRefineSlot(chainId, (slot) => ({
      ...slot,
      variants: slot.variants.map((vr) => vr.id === variantRowId ? { ...vr, inPool: false } : vr),
    }));
  };

  const toggleHistory = (chainId: string) => {
    setExpandedHistory((prev) => {
      const next = new Set(prev);
      if (next.has(chainId)) next.delete(chainId);
      else next.add(chainId);
      return next;
    });
  };

  const handleRefineAll = (chainId: string, variantRowId: string) => {
    const slot = slots.find((s) => s.chainId === chainId);
    const row = slot?.variants.find((v) => v.id === variantRowId);
    if (row) handleRefineIcons(chainId, variantRowId, row.icons.filter((ic) => ic.imageUrl));
    setCtxMenu(null);
  };

  const toggleSelect = (iconId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds((prev) => { const n = new Set(prev); if (n.has(iconId)) n.delete(iconId); else n.add(iconId); return n; });
  };

  const downloadBlob = (blob: Blob, name: string) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const fetchAsBlob = async (url: string) => {
    if (url.startsWith("data:")) {
      const res = await fetch(url);
      return res.blob();
    }
    const res = await fetch(url);
    return res.blob();
  };

  const handleExportRow = async (row: RefineVariantRow) => {
    const zip = new JSZip();
    for (const icon of row.icons) {
      if (!icon.imageUrl) continue;
      try {
        const blob = await fetchAsBlob(icon.imageUrl);
        zip.file(`Lv${icon.level}.png`, blob);
      } catch {}
    }
    const blob = await zip.generateAsync({ type: "blob" });
    downloadBlob(blob, `refine_v${row.variantIndex}_${row.icons.length}icons.zip`);
  };

  const handleExportAll = async () => {
    const zip = new JSZip();
    for (const slot of slots) {
      const folder = zip.folder(slot.chainName) ?? zip;
      for (const row of slot.variants) {
        const sub = folder.folder(`v${row.variantIndex}`) ?? folder;
        for (const icon of row.icons) {
          if (!icon.imageUrl) continue;
          try {
            const blob = await fetchAsBlob(icon.imageUrl);
            sub.file(`Lv${icon.level}.png`, blob);
          } catch {}
        }
      }
    }
    const blob = await zip.generateAsync({ type: "blob" });
    downloadBlob(blob, `refine_all_${Date.now()}.zip`);
  };

  const panelIcon = variantPanel
    ? slots.flatMap((s) => s.variants.flatMap((v) => v.icons)).find((ic) => ic.id === variantPanel.iconId)
    : null;

  return (
    <section className="space-y-6" onClick={() => { setSelectedIds(new Set()); setVariantPanel(null); }}>
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-xl font-semibold text-slate-900">细化模块</h2>
        <p className="mt-1 text-sm text-slate-500">按版数×级数展示，支持跨版拖动、翻转、细化。右键图标操作，空白处右键整行操作。</p>
      </section>

      {!hasAny && (
        <section className="rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-10 text-center">
          <p className="text-sm text-slate-500">暂无导入。前往<a href="/merge-studio/sketch" className="mx-1 font-medium text-blue-600 hover:underline">草图调整</a>右键「导入细化」或「全选导入细化」。</p>
        </section>
      )}

      {slots.map((slot) => {
        const mainVariants = slot.variants.filter((v) => !v.inPool).sort((a, b) => b.variantIndex - a.variantIndex);
        const poolVariants = slot.variants.filter((v) => v.inPool).sort((a, b) => b.variantIndex - a.variantIndex);
        const showHistory = expandedHistory.has(slot.chainId);
        return (
        <section key={slot.chainId} className="space-y-3">
          <div className="flex items-center justify-between px-2">
            <div className="flex items-center gap-3">
              <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">{getChainKindLabel(slot.chainKind)}</span>
              <h3 className="text-base font-semibold text-slate-900">{slot.chainName}</h3>
              <span className="text-xs text-slate-400">{mainVariants.length} 版</span>
            </div>
            {poolVariants.length > 0 && (
              <button
                type="button"
                onClick={() => toggleHistory(slot.chainId)}
                className="rounded-full border border-slate-200 bg-white px-3 py-1 text-xs text-slate-500 hover:text-slate-700"
              >
                {showHistory ? "收起历史" : `历史 (${poolVariants.length})`}
              </button>
            )}
          </div>

          {mainVariants.map((row) => (
            <div
              key={row.id}
              className="rounded-3xl border border-slate-200 bg-white shadow-sm"
              onContextMenu={(e) => {
                if ((e.target as HTMLElement).closest("[data-refine-cell]")) return;
                e.preventDefault();
                setCtxMenu({ kind: "row", x: e.clientX, y: e.clientY, chainId: slot.chainId, variantRowId: row.id });
              }}
            >
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-2.5">
                <div className="flex items-center gap-3">
                  <span className="rounded-md bg-violet-50 px-2 py-0.5 text-xs font-semibold text-violet-600">第 {row.variantIndex} 版</span>
                  <span className="text-[11px] text-slate-400">{new Date(row.createdAt).toLocaleString()}</span>
                  <span className="text-[11px] text-slate-400">{row.icons.length} 个图标</span>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => handleArchiveRow(slot.chainId, row.id)}
                    className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] text-slate-500 hover:text-slate-700" title="归档">
                    ↓ 归档
                  </button>
                  <button type="button" onClick={() => handleDeleteRow(slot.chainId, row.id)}
                    className="text-slate-400 hover:text-red-500 transition" title="删除整行">
                    ×
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-2 px-5 py-4">
                {row.icons.map((icon, idx) => {
                  const prog = refineProgress.get(icon.id);
                  const varCount = icon.refineVariants?.length ?? 0;
                  return (
                    <div
                      key={icon.id}
                      data-refine-cell
                      draggable
                      onDragStart={(e) => { setDragState({ chainId: slot.chainId, variantRowId: row.id, fromIndex: idx }); e.dataTransfer.effectAllowed = "move"; }}
                      onDragOver={(e) => { e.preventDefault(); setDragOverTarget({ variantRowId: row.id, index: idx }); }}
                      onDragEnd={() => { setDragState(null); setDragOverTarget(null); }}
                      onDrop={(e) => { e.preventDefault(); handleDrop(slot.chainId, row.id, idx); }}
                      onClick={(e) => toggleSelect(icon.id, e)}
                      onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCtxMenu({ kind: "icon", x: e.clientX, y: e.clientY, chainId: slot.chainId, variantRowId: row.id, iconIndex: idx, icon }); }}
                      onDoubleClick={() => icon.imageUrl && setFullscreenUrl(icon.imageUrl)}
                      className={`group relative flex h-[120px] w-[120px] cursor-grab items-center justify-center rounded-2xl border transition active:cursor-grabbing ${
                        selectedIds.has(icon.id) ? "border-blue-400 ring-2 ring-blue-400" : "border-slate-200"
                      } ${dragOverTarget?.variantRowId === row.id && dragOverTarget?.index === idx ? "ring-2 ring-green-400" : ""}`}
                      style={{ backgroundColor: idx % 2 === 0 ? "#f5f0e6" : "#ecd9c3" }}
                    >
                      {icon.imageUrl ? (
                        <img src={icon.imageUrl} alt={`Lv.${icon.level}`} className="max-h-[100px] max-w-[100px] select-none object-contain" draggable={false}
                          style={icon.flipH ? { transform: "scaleX(-1)" } : undefined} />
                      ) : <span className="text-xs text-slate-400">空</span>}

                      <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-white/80 px-2 py-0.5 text-[10px] font-medium text-slate-600 shadow-sm">{icon.level}级</span>

                      {icon.refinedUrl && <span className="absolute left-1 top-1 h-2.5 w-2.5 rounded-full bg-green-500 shadow-sm" title="已细化" />}

                      {varCount > 0 && (
                        <button type="button" onClick={(e) => {
                          e.stopPropagation();
                          variantAnchorRect.current = (e.currentTarget.closest("[data-refine-cell]") as HTMLElement).getBoundingClientRect();
                          setVariantPanel({ iconId: icon.id, chainId: slot.chainId, variantRowId: row.id });
                        }} className="absolute -right-1.5 -top-1.5 z-10 flex h-5 w-5 items-center justify-center rounded-full bg-violet-500 text-[10px] font-bold text-white shadow-sm transition hover:scale-110">
                          {varCount}
                        </button>
                      )}

                      {prog && prog.status !== "done" && (
                        <div className="absolute inset-0 flex items-center justify-center rounded-2xl bg-black/40">
                          {prog.status === "running" && <div className="h-5 w-5 animate-spin rounded-full border-2 border-white border-t-transparent" />}
                          {prog.status === "queued" && <span className="text-[10px] font-medium text-white">排队</span>}
                          {prog.status === "error" && <span className="px-1 text-[10px] font-medium text-red-300">失败</span>}
                        </div>
                      )}
                    </div>
                  );
                })}
                {dragState?.chainId === slot.chainId && (
                  <div
                    onDragOver={(e) => { e.preventDefault(); setDragOverTarget({ variantRowId: row.id, index: row.icons.length }); }}
                    onDrop={(e) => { e.preventDefault(); handleDrop(slot.chainId, row.id, row.icons.length); }}
                    className={`flex h-[120px] w-[60px] items-center justify-center rounded-2xl border-2 border-dashed transition ${
                      dragOverTarget?.variantRowId === row.id && dragOverTarget?.index === row.icons.length ? "border-green-400 bg-green-50" : "border-slate-300"
                    }`}
                  >
                    <span className="text-xs text-slate-400">放这</span>
                  </div>
                )}
              </div>
            </div>
          ))}

          {/* History / pool section */}
          {showHistory && poolVariants.length > 0 && (
            <div className="rounded-3xl border border-dashed border-slate-300 bg-slate-50 p-4">
              <p className="mb-3 text-xs font-medium text-slate-500">历史归档 · {poolVariants.length} 版</p>
              <div className="space-y-3">
                {poolVariants.map((row) => (
                  <div key={row.id} className="rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">第 {row.variantIndex} 版</span>
                        <span className="text-[10px] text-slate-400">{new Date(row.createdAt).toLocaleString()}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button type="button" onClick={() => handleUnarchiveRow(slot.chainId, row.id)}
                          className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] text-slate-500 hover:text-blue-600">
                          取出
                        </button>
                        <button type="button" onClick={() => handleDeleteRow(slot.chainId, row.id)}
                          className="text-slate-400 hover:text-red-500 transition text-sm" title="删除">×</button>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 p-3">
                      {row.icons.map((icon) => (
                        <div key={icon.id} className="h-16 w-16 overflow-hidden rounded-xl bg-slate-100">
                          {icon.imageUrl && (
                            <img src={icon.imageUrl} alt={`Lv.${icon.level}`} className="h-full w-full object-contain"
                              style={icon.flipH ? { transform: "scaleX(-1)" } : undefined}
                              onDoubleClick={() => setFullscreenUrl(icon.imageUrl)} />
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
        );
      })}

      {/* Context menu */}
      {ctxMenu && (
        <div className="fixed z-50 min-w-[160px] animate-scale-in rounded-xl border border-slate-200 bg-white py-1.5 shadow-lg" style={{ left: ctxMenu.x, top: ctxMenu.y }} onClick={(e) => e.stopPropagation()}>
          {ctxMenu.kind === "icon" && (<>
            <button type="button" onClick={(e) => {
              e.stopPropagation();
              const row = slots.flatMap((s) => s.variants).find((v) => v.id === ctxMenu.variantRowId);
              const targets = selectedIds.size > 1
                ? (row?.icons.filter((ic) => selectedIds.has(ic.id)) ?? [ctxMenu.icon])
                : [ctxMenu.icon];
              handleRefineIcons(ctxMenu.chainId, ctxMenu.variantRowId, targets.filter((ic) => ic.imageUrl));
              setCtxMenu(null);
            }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-violet-600 hover:bg-violet-50">
              细化{selectedIds.size > 1 ? `（${selectedIds.size}个）` : ""}
            </button>
            <button type="button" onClick={() => handleFlip(ctxMenu.chainId, ctxMenu.variantRowId, ctxMenu.icon.id)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">
              水平翻转
            </button>
            {ctxMenu.icon.refinedUrl && (
              <button type="button" onClick={() => handleRevert(ctxMenu.chainId, ctxMenu.variantRowId, ctxMenu.icon.id)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-amber-600 hover:bg-amber-50">
                还原原图
              </button>
            )}
            <div className="mx-2 my-1 border-t border-slate-100" />
            <button type="button" onClick={() => { setFullscreenUrl(ctxMenu.icon.imageUrl); setCtxMenu(null); }}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">查看大图</button>
            {ctxMenu.icon.originalUrl !== ctxMenu.icon.imageUrl && (
              <button type="button" onClick={() => { setFullscreenUrl(ctxMenu.icon.originalUrl); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">查看原图</button>
            )}
            <div className="mx-2 my-1 border-t border-slate-100" />
            <button type="button" onClick={() => handleDeleteIcon(ctxMenu.chainId, ctxMenu.variantRowId, ctxMenu.icon.id)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-500 hover:bg-red-50">删除此图标</button>
          </>)}
          {ctxMenu.kind === "row" && (<>
            <button type="button" onClick={() => handleRefineAll(ctxMenu.chainId, ctxMenu.variantRowId)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-violet-600 hover:bg-violet-50">全部细化</button>
            <div className="mx-2 my-1 border-t border-slate-100" />
            <button type="button" onClick={() => handleDeleteRow(ctxMenu.chainId, ctxMenu.variantRowId)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-500 hover:bg-red-50">删除整行</button>
          </>)}
        </div>
      )}

      {/* Variant panel */}
      {variantPanel && panelIcon && (panelIcon.refineVariants?.length ?? 0) > 0 && (<>
        <div className="fixed inset-0 z-40" onClick={() => setVariantPanel(null)} />
        <div ref={variantBubbleRef} className="fixed left-0 top-0 z-50 rounded-2xl border border-slate-200 bg-white/95 p-4 shadow-2xl backdrop-blur-sm"
          style={{ width: Math.min((panelIcon.refineVariants?.length ?? 0), 6) * 125 + 32, maxWidth: "90vw" }} onClick={(e) => e.stopPropagation()}>
          <p className="mb-3 text-xs font-medium text-slate-500">细化方案 · 点击替换</p>
          <div className="flex flex-wrap gap-2">
            {panelIcon.refineVariants!.map((v) => (
              <div key={v.id} className="group relative">
                <button type="button" onClick={() => handleApplyVariant(variantPanel.chainId, variantPanel.variantRowId, variantPanel.iconId, v.id, v.imageUrl)}
                  className="overflow-hidden rounded-xl border-2 border-transparent transition hover:border-violet-400">
                  <img src={v.imageUrl} alt="variant" className="h-[110px] w-[110px] bg-slate-50 object-contain" />
                </button>
                <button type="button" onClick={(e) => {
                  e.stopPropagation();
                  updateRefineSlot(variantPanel.chainId, (slot) => ({
                    ...slot,
                    variants: slot.variants.map((vr) => vr.id === variantPanel.variantRowId ? {
                      ...vr,
                      icons: vr.icons.map((ic) => ic.id === variantPanel.iconId ? { ...ic, refineVariants: (ic.refineVariants ?? []).filter((rv) => rv.id !== v.id) } : ic),
                    } : vr),
                  }));
                }} className="absolute -right-1 -top-1 z-10 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] text-white opacity-0 shadow-sm transition group-hover:opacity-100">×</button>
              </div>
            ))}
          </div>
        </div>
      </>)}

      {fullscreenUrl && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70" onClick={() => setFullscreenUrl(null)}>
          <img src={fullscreenUrl} alt="preview" className="max-h-[90vh] max-w-[90vw] rounded-xl object-contain shadow-2xl" />
        </div>
      )}
    </section>
  );
}
