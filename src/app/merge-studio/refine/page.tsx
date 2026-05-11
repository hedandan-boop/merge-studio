"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useMergeStudio } from "../context";
import { getChainKindLabel, makeId, STORAGE_KEYS } from "../helpers";
import { ChainKind, RefineIcon, RefineSlot, RefineStyleRef, RefineVariant, RefineVariantRow } from "../types";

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
type GalleryState = {
  images: { url: string; label: string; id: string }[];
  currentIndex: number;
  chainId: string;
  variantRowId: string;
  iconId: string;
} | null;

function getKindOrder(kind: ChainKind): number {
  return kind === "generator" ? 0 : kind === "main" ? 1 : 2;
}

export default function MergeStudioRefinePage() {
  const { project, setProject, updateRefineSlot, pushActivityLog } = useMergeStudio();
  const [ctxMenu, setCtxMenu] = useState<RefineCtxMenu>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [dragState, setDragState] = useState<DragState>(null);
  const [dragOverTarget, setDragOverTarget] = useState<{ variantRowId: string; index: number } | null>(null);
  const [fullscreenUrl, setFullscreenUrl] = useState<string | null>(null);
  const [refineProgress, setRefineProgress] = useState<Map<string, RefineProgress>>(new Map());
  const [variantPanel, setVariantPanel] = useState<{ iconId: string; chainId: string; variantRowId: string } | null>(null);
  const [expandedHistory, setExpandedHistory] = useState<Set<string>>(new Set());
  const [gallery, setGallery] = useState<GalleryState>(null);
  const [galleryZoom, setGalleryZoom] = useState(1);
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
  const [uploadingRow, setUploadingRow] = useState<Set<string>>(new Set());

  const handleUploadToRow = useCallback(async (chainId: string, variantRowId: string, files: FileList) => {
    const davinciApiKey = getDavinciKey();
    setUploadingRow((prev) => new Set(prev).add(variantRowId));
    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        if (!file.type.startsWith("image/")) continue;
        const fd = new FormData();
        fd.set("image", file);
        if (davinciApiKey) fd.set("davinciApiKey", davinciApiKey);
        const res = await fetch("/api/upload-icon", { method: "POST", body: fd });
        if (!res.ok) continue;
        const data = (await res.json()) as { url: string };
        updateRefineSlot(chainId, (slot) => ({
          ...slot,
          variants: slot.variants.map((vr) => {
            if (vr.id !== variantRowId) return vr;
            const newIcon: RefineIcon = {
              id: makeId("refine_upload"),
              sourceIconId: "",
              chainId,
              level: vr.icons.length + 1,
              prompt: "手动上传",
              imageUrl: data.url,
              originalUrl: data.url,
              note: "",
              importedAt: Date.now(),
            };
            return { ...vr, icons: [...vr.icons, newIcon] };
          }),
        }));
      }
    } finally {
      setUploadingRow((prev) => { const s = new Set(prev); s.delete(variantRowId); return s; });
    }
  }, [updateRefineSlot]);

  const handleUploadStyleRef = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      setProject((prev) => ({
        ...prev,
        refineStyleRef: { imageUrl: dataUrl, name: file.name, addedAt: Date.now() },
      }));
    };
    reader.readAsDataURL(file);
    e.target.value = "";
  }, [setProject]);

  const handleClearStyleRef = useCallback(() => {
    setProject((prev) => ({ ...prev, refineStyleRef: undefined }));
  }, [setProject]);

  const handleRefineIcons = useCallback(async (chainId: string, variantRowId: string, icons: RefineIcon[]) => {
    console.log(`[refine-ui] handleRefineIcons called: chainId=${chainId}, rowId=${variantRowId}, icons=${icons.length}`);
    if (icons.length === 0) { console.warn("[refine-ui] No icons to refine!"); return; }
    const chain = project.chains.find((c) => c.id === chainId);
    const theme = chain?.name || project.settings.overallTheme;
    const styleRefUrl = project.refineStyleRef?.imageUrl;
    console.log(`[refine-ui] theme=${theme}, styleRef=${styleRefUrl ? "yes" : "no"}, icon0.url=${icons[0]?.imageUrl?.slice(0,50)}`);
    for (const icon of icons) setRefineProgress((p) => new Map(p).set(icon.id, { status: "queued", message: "排队中..." }));

    for (const icon of icons) {
      setRefineProgress((p) => new Map(p).set(icon.id, { status: "running", message: "GPT细化中（约3-5分钟）..." }));
      try {
        let allVariants: string[] = [];
        let data: Record<string, unknown> | null = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await fetch("/api/refine-icon", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ sourceImageUrl: icon.imageUrl, prompt: icon.prompt, level: icon.level, theme, davinciApiKey: getDavinciKey(), variantCount: 3, styleRefImageUrl: styleRefUrl }),
            });
            if (!res.ok) throw new Error(`API error: ${res.status}`);
            data = await res.json();
            break;
          } catch (retryErr) {
            if (attempt === 0) {
              setRefineProgress((p) => new Map(p).set(icon.id, { status: "running", message: "网络异常，重试..." }));
              await new Promise((r) => setTimeout(r, 10000));
            } else throw retryErr;
          }
        }
        if (data) {
          console.log(`[refine-ui] API response for ${icon.id}:`, JSON.stringify(data).slice(0, 300));
          if ((data as { error?: string }).error) {
            throw new Error((data as { error: string }).error);
          }
          const variants = data.variants as string[] | undefined;
          if (variants?.length) allVariants.push(...variants);
        }
        if (allVariants.length) {
          const newVars: RefineVariant[] = allVariants.map((url: string) => ({ id: makeId("rv"), imageUrl: url, createdAt: Date.now() }));
          console.log(`[refine-ui] Writing ${newVars.length} variants to chainId=${chainId}, rowId=${variantRowId}, iconId=${icon.id}`);
          updateRefineSlot(chainId, (slot) => {
            const row = slot.variants.find((vr) => vr.id === variantRowId);
            const ic = row?.icons.find((i) => i.id === icon.id);
            console.log(`[refine-ui] updateRefineSlot: rowFound=${!!row}, iconFound=${!!ic}, rowIds=[${slot.variants.map(v=>v.id).join(",")}]`);
            return {
              ...slot,
              variants: slot.variants.map((vr) => vr.id === variantRowId ? {
                ...vr,
                icons: vr.icons.map((ic) => ic.id === icon.id ? { ...ic, refineVariants: [...(ic.refineVariants ?? []), ...newVars] } : ic),
              } : vr),
            };
          });
          setRefineProgress((p) => new Map(p).set(icon.id, { status: "done", message: "完成" }));
        } else {
          console.warn(`[refine-ui] Empty variants for icon ${icon.id}`);
          setRefineProgress((p) => new Map(p).set(icon.id, { status: "error", message: "GPT超时，请稍后重试" }));
        }
      } catch (e) {
        setRefineProgress((p) => new Map(p).set(icon.id, { status: "error", message: (e instanceof Error ? e.message : String(e)).slice(0, 60) }));
      }
    }
    pushActivityLog({ stage: "system", title: "细化完成", status: "success", summary: `已为 ${icons.length} 个图标生成细化方案` });
  }, [project.chains, project.settings.overallTheme, project.refineStyleRef?.imageUrl, updateRefineSlot, pushActivityLog]);

  const handleDrop = useCallback((chainId: string, toVariantRowId: string, toIndex: number) => {
    if (!dragState || dragState.chainId !== chainId) return;
    updateRefineSlot(chainId, (slot) => {
      const srcRow = slot.variants.find((v) => v.id === dragState.variantRowId);
      const dstRow = slot.variants.find((v) => v.id === toVariantRowId);
      if (!srcRow || !dstRow) return slot;
      const sameRow = srcRow.id === dstRow.id;
      if (dragState.fromIndex >= srcRow.icons.length) return slot;
      const [moved] = srcRow.icons.splice(dragState.fromIndex, 1);
      if (!moved) return slot;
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

  const openGallery = useCallback((chainId: string, variantRowId: string, icon: RefineIcon, startId?: string) => {
    const images: { url: string; label: string; id: string }[] = [];
    images.push({ url: icon.imageUrl, label: "当前图", id: "current" });
    if (icon.originalUrl && icon.originalUrl !== icon.imageUrl) {
      images.push({ url: icon.originalUrl, label: "原图", id: "original" });
    }
    for (const v of icon.refineVariants ?? []) {
      images.push({ url: v.imageUrl, label: `细化方案`, id: v.id });
    }
    const startIndex = startId ? Math.max(0, images.findIndex((img) => img.id === startId)) : 0;
    setGallery({ images, currentIndex: startIndex, chainId, variantRowId, iconId: icon.id });
    setGalleryZoom(1);
  }, []);

  const galleryNav = useCallback((dir: 1 | -1) => {
    setGallery((prev) => {
      if (!prev) return null;
      const next = prev.currentIndex + dir;
      if (next < 0 || next >= prev.images.length) return prev;
      return { ...prev, currentIndex: next };
    });
    setGalleryZoom(1);
  }, []);

  const loadImg = (src: string) =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image(); el.crossOrigin = "anonymous"; el.onload = () => resolve(el); el.onerror = reject; el.src = src;
    });

  const getFlippedBlob = async (url: string, flipH?: boolean): Promise<Blob> => {
    if (!flipH) { const res = await fetch(url); return res.blob(); }
    const img = await loadImg(url);
    const c = document.createElement("canvas"); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!; ctx.translate(c.width, 0); ctx.scale(-1, 1); ctx.drawImage(img, 0, 0);
    return new Promise((resolve) => c.toBlob((b) => resolve(b!), "image/png"));
  };

  const CELL = 640; const LABEL_H = 48; const FONT_S = 24;
  const getLevelScale = (i: number, total: number) => total <= 1 ? 1 : 0.67 + (i / (total - 1)) * 0.33;

  const handleExportRowPngs = useCallback(async (row: RefineVariantRow, chainName: string) => {
    const icons = row.icons.filter((ic) => ic.imageUrl);
    if (icons.length <= 5) {
      for (const ic of icons) {
        try { const b = await getFlippedBlob(ic.imageUrl, ic.flipH); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_v${row.variantIndex}_Lv${ic.level}.png`; a.click(); URL.revokeObjectURL(a.href); } catch {}
      }
    } else {
      const JSZip = (await import("jszip")).default;
      const zip = new JSZip();
      for (const ic of icons) { try { zip.file(`Lv${ic.level}.png`, await getFlippedBlob(ic.imageUrl, ic.flipH)); } catch {} }
      const b = await zip.generateAsync({ type: "blob" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_v${row.variantIndex}.zip`; a.click(); URL.revokeObjectURL(a.href);
    }
  }, []);

  const handleExportRowJpg = useCallback(async (row: RefineVariantRow, chainName: string) => {
    const icons = row.icons.filter((ic) => ic.imageUrl);
    const imgs: (HTMLImageElement | null)[] = [];
    for (const ic of icons) { try { imgs.push(await loadImg(ic.imageUrl)); } catch { imgs.push(null); } }
    const total = icons.length;
    const canvas = document.createElement("canvas"); canvas.width = total * CELL; canvas.height = CELL + LABEL_H;
    const ctx = canvas.getContext("2d")!;
    for (let i = 0; i < total; i++) {
      const x = i * CELL; ctx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3"; ctx.fillRect(x, 0, CELL, CELL + LABEL_H);
      const img = imgs[i];
      if (img) {
        const maxD = CELL * getLevelScale(i, total); const sc = Math.min(maxD / img.naturalWidth, maxD / img.naturalHeight);
        const w = img.naturalWidth * sc, h = img.naturalHeight * sc;
        if (icons[i].flipH) { ctx.save(); ctx.translate(x + CELL, 0); ctx.scale(-1, 1); ctx.drawImage(img, (CELL - w) / 2, (CELL - h) / 2, w, h); ctx.restore(); }
        else ctx.drawImage(img, x + (CELL - w) / 2, (CELL - h) / 2, w, h);
      }
      ctx.fillStyle = "#64748b"; ctx.font = `${FONT_S}px sans-serif`; ctx.textAlign = "center";
      ctx.fillText(`${icons[i].level}级`, x + CELL / 2, CELL + LABEL_H / 2 + FONT_S / 3);
    }
    canvas.toBlob((b) => { if (!b) return; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_v${row.variantIndex}.jpg`; a.click(); URL.revokeObjectURL(a.href); }, "image/jpeg", 0.95);
  }, []);

  const handleExportRowPsd = useCallback(async (row: RefineVariantRow, chainName: string) => {
    const { writePsd } = await import("ag-psd");
    const icons = row.icons.filter((ic) => ic.imageUrl);
    const imgs: (HTMLImageElement | null)[] = [];
    for (const ic of icons) { try { imgs.push(await loadImg(ic.imageUrl)); } catch { imgs.push(null); } }
    const total = icons.length; const fullH = CELL + 100;
    const bgCanvas = document.createElement("canvas"); bgCanvas.width = total * CELL; bgCanvas.height = CELL;
    const bgCtx = bgCanvas.getContext("2d")!;
    for (let i = 0; i < total; i++) { bgCtx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3"; bgCtx.fillRect(i * CELL, 0, CELL, CELL); }
    const children: Array<Record<string, unknown>> = [{ name: "背景", canvas: bgCanvas, left: 0, top: 0, opacity: 1, blendMode: "normal" }];
    for (let i = 0; i < total; i++) {
      const img = imgs[i]; if (!img) continue;
      const maxD = CELL * getLevelScale(i, total); const sc = Math.min(maxD / img.naturalWidth, maxD / img.naturalHeight);
      const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
      const ic = document.createElement("canvas"); ic.width = w; ic.height = h; const ictx = ic.getContext("2d")!;
      if (icons[i].flipH) { ictx.translate(w, 0); ictx.scale(-1, 1); } ictx.drawImage(img, 0, 0, w, h);
      children.push({ name: `Lv${icons[i].level}`, canvas: ic, left: Math.round(i * CELL + (CELL - w) / 2), top: Math.round((CELL - h) / 2), opacity: 1, blendMode: "normal" });
    }
    const compCanvas = document.createElement("canvas"); compCanvas.width = total * CELL; compCanvas.height = fullH;
    const cctx = compCanvas.getContext("2d")!; cctx.drawImage(bgCanvas, 0, 0);
    const psd = { width: total * CELL, height: fullH, children, canvas: compCanvas };
    const buf = writePsd(psd as never);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf])); a.download = `${chainName}_v${row.variantIndex}.psd`; a.click();
  }, []);

  const handleExportIconPng = useCallback(async (icon: RefineIcon, chainName: string) => {
    try {
      const b = await getFlippedBlob(icon.imageUrl, icon.flipH);
      const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_Lv${icon.level}.png`; a.click(); URL.revokeObjectURL(a.href);
    } catch {}
  }, []);

  const getSelectedIcons = useCallback((ctxIcon: RefineIcon, ctxChainId: string, ctxRowId: string): RefineIcon[] => {
    if (selectedIds.size > 1) {
      const row = slots.flatMap((s) => s.variants).find((v) => v.id === ctxRowId);
      return row?.icons.filter((ic) => selectedIds.has(ic.id) && ic.imageUrl) ?? [ctxIcon];
    }
    return ctxIcon.imageUrl ? [ctxIcon] : [];
  }, [selectedIds, slots]);

  const handleExportSelectedPngs = useCallback(async (icons: RefineIcon[], chainName: string) => {
    if (icons.length <= 5) {
      for (const ic of icons) { try { const b = await getFlippedBlob(ic.imageUrl, ic.flipH); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_Lv${ic.level}.png`; a.click(); URL.revokeObjectURL(a.href); } catch {} }
    } else {
      const JSZip = (await import("jszip")).default; const zip = new JSZip();
      for (const ic of icons) { try { zip.file(`Lv${ic.level}.png`, await getFlippedBlob(ic.imageUrl, ic.flipH)); } catch {} }
      const b = await zip.generateAsync({ type: "blob" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_选中${icons.length}个.zip`; a.click(); URL.revokeObjectURL(a.href);
    }
  }, []);

  const handleExportSelectedJpg = useCallback(async (icons: RefineIcon[], chainName: string) => {
    const srcs = icons.map((ic) => ({ url: ic.imageUrl, label: `${ic.level}级`, flipH: ic.flipH }));
    const imgs: (HTMLImageElement | null)[] = [];
    for (const s of srcs) { try { imgs.push(await loadImg(s.url)); } catch { imgs.push(null); } }
    const total = srcs.length;
    const canvas = document.createElement("canvas"); canvas.width = total * CELL; canvas.height = CELL + LABEL_H;
    const ctx = canvas.getContext("2d")!;
    for (let i = 0; i < total; i++) {
      const x = i * CELL; ctx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3"; ctx.fillRect(x, 0, CELL, CELL + LABEL_H);
      const img = imgs[i];
      if (img) {
        const maxD = CELL * getLevelScale(i, total); const sc = Math.min(maxD / img.naturalWidth, maxD / img.naturalHeight);
        const w = img.naturalWidth * sc, h = img.naturalHeight * sc;
        if (srcs[i].flipH) { ctx.save(); ctx.translate(x + CELL, 0); ctx.scale(-1, 1); ctx.drawImage(img, (CELL - w) / 2, (CELL - h) / 2, w, h); ctx.restore(); }
        else ctx.drawImage(img, x + (CELL - w) / 2, (CELL - h) / 2, w, h);
      }
      ctx.fillStyle = "#64748b"; ctx.font = `${FONT_S}px sans-serif`; ctx.textAlign = "center";
      ctx.fillText(srcs[i].label, x + CELL / 2, CELL + LABEL_H / 2 + FONT_S / 3);
    }
    canvas.toBlob((b) => { if (!b) return; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${chainName}_选中${total}个.jpg`; a.click(); URL.revokeObjectURL(a.href); }, "image/jpeg", 0.95);
  }, []);

  const handleExportSelectedPsd = useCallback(async (icons: RefineIcon[], chainName: string) => {
    const { writePsd } = await import("ag-psd");
    const imgs: (HTMLImageElement | null)[] = [];
    for (const ic of icons) { try { imgs.push(await loadImg(ic.imageUrl)); } catch { imgs.push(null); } }
    const total = icons.length; const fullH = CELL + 100;
    const bgCanvas = document.createElement("canvas"); bgCanvas.width = total * CELL; bgCanvas.height = CELL;
    const bgCtx = bgCanvas.getContext("2d")!;
    for (let i = 0; i < total; i++) { bgCtx.fillStyle = i % 2 === 0 ? "#f5e6d5" : "#ecd9c3"; bgCtx.fillRect(i * CELL, 0, CELL, CELL); }
    const children: Array<Record<string, unknown>> = [{ name: "背景", canvas: bgCanvas, left: 0, top: 0, opacity: 1, blendMode: "normal" }];
    for (let i = 0; i < total; i++) {
      const img = imgs[i]; if (!img) continue;
      const maxD = CELL * getLevelScale(i, total); const sc = Math.min(maxD / img.naturalWidth, maxD / img.naturalHeight);
      const w = Math.round(img.naturalWidth * sc), h = Math.round(img.naturalHeight * sc);
      const ic = document.createElement("canvas"); ic.width = w; ic.height = h; const ictx = ic.getContext("2d")!;
      if (icons[i].flipH) { ictx.translate(w, 0); ictx.scale(-1, 1); } ictx.drawImage(img, 0, 0, w, h);
      children.push({ name: `Lv${icons[i].level}`, canvas: ic, left: Math.round(i * CELL + (CELL - w) / 2), top: Math.round((CELL - h) / 2), opacity: 1, blendMode: "normal" });
    }
    const compCanvas = document.createElement("canvas"); compCanvas.width = total * CELL; compCanvas.height = fullH;
    const cctx = compCanvas.getContext("2d")!; cctx.drawImage(bgCanvas, 0, 0);
    const psd = { width: total * CELL, height: fullH, children, canvas: compCanvas };
    const buf = writePsd(psd as never);
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([buf])); a.download = `${chainName}_选中${total}个.psd`; a.click();
  }, []);

  const panelIcon = variantPanel
    ? slots.flatMap((s) => s.variants.flatMap((v) => v.icons)).find((ic) => ic.id === variantPanel.iconId)
    : null;

  return (
    <section className="space-y-6" onClick={() => { setSelectedIds(new Set()); setVariantPanel(null); }}>
      <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
        <div className="flex items-start justify-between gap-6">
          <div className="flex-1">
            <h2 className="text-xl font-semibold text-slate-900">细化模块</h2>
            <p className="mt-1 text-sm text-slate-500">按版数×级数展示，支持跨版拖动、翻转、细化。右键图标操作，空白处右键整行操作。</p>
          </div>
          <div className="flex flex-col items-center gap-2">
            <p className="text-xs font-medium text-slate-500">风格参考图</p>
            {project.refineStyleRef ? (
              <div className="group relative">
                <img src={project.refineStyleRef.imageUrl} alt="style ref" className="h-[80px] w-[80px] rounded-xl border-2 border-violet-300 object-cover shadow-sm" />
                <button type="button" onClick={handleClearStyleRef}
                  className="absolute -right-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-500 text-[10px] text-white opacity-0 shadow-sm transition group-hover:opacity-100">×</button>
                <span className="mt-0.5 block max-w-[80px] truncate text-center text-[10px] text-slate-400">{project.refineStyleRef.name}</span>
              </div>
            ) : (
              <label className="flex h-[80px] w-[80px] cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 transition hover:border-violet-400 hover:bg-violet-50">
                <span className="text-2xl leading-none text-slate-400">+</span>
                <span className="mt-0.5 text-[10px] text-slate-400">上传</span>
                <input type="file" accept="image/*" className="hidden" onChange={handleUploadStyleRef} />
              </label>
            )}
            <p className="max-w-[120px] text-center text-[10px] text-slate-400">上传图2-8中一张作为风格锚定，提升细化一致性</p>
          </div>
        </div>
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
                  const totalIcons = row.icons.filter((ic) => ic.imageUrl).length;
                  const levelScale = totalIcons <= 1 ? 1.0 : 0.67 + (idx / (totalIcons - 1)) * 0.33;
                  const imgSize = Math.round(100 * levelScale);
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
                      onDoubleClick={() => icon.imageUrl && openGallery(slot.chainId, row.id, icon, "current")}
                      className={`group relative flex h-[120px] w-[120px] cursor-grab items-center justify-center rounded-2xl border transition active:cursor-grabbing ${
                        selectedIds.has(icon.id) ? "border-blue-400 ring-2 ring-blue-400" : "border-slate-200"
                      } ${dragOverTarget?.variantRowId === row.id && dragOverTarget?.index === idx ? "ring-2 ring-green-400" : ""}`}
                      style={{ backgroundColor: idx % 2 === 0 ? "#f5f0e6" : "#ecd9c3" }}
                    >
                      {icon.imageUrl ? (
                        <img src={icon.imageUrl} alt={`Lv.${icon.level}`} className="select-none object-contain" draggable={false}
                          style={{ maxHeight: imgSize, maxWidth: imgSize, ...(icon.flipH ? { transform: "scaleX(-1)" } : {}) }} />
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
                <label
                  className="flex h-[120px] w-[60px] shrink-0 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border-2 border-dashed border-slate-200 bg-white/60 transition-colors hover:border-blue-300 hover:bg-blue-50/30"
                  title="上传图标（拖拽/点击/粘贴，未抠图会自动抠图）"
                  onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
                  onDrop={async (e) => { e.preventDefault(); e.stopPropagation(); const f = e.dataTransfer?.files; if (f?.length) await handleUploadToRow(slot.chainId, row.id, f); }}
                  tabIndex={0}
                  onPaste={async (e) => {
                    const items = e.clipboardData?.items;
                    if (!items) return;
                    const imgs: File[] = [];
                    for (let j = 0; j < items.length; j++) { if (items[j].type.startsWith("image/")) { const f = items[j].getAsFile(); if (f) imgs.push(f); } }
                    if (!imgs.length) return;
                    e.preventDefault();
                    const dt = new DataTransfer();
                    imgs.forEach((f) => dt.items.add(f));
                    await handleUploadToRow(slot.chainId, row.id, dt.files);
                  }}
                >
                  {uploadingRow.has(row.id) ? (
                    <span className="text-[10px] text-blue-500 animate-pulse">上传中</span>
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
                  <input type="file" accept="image/*" multiple className="hidden" onChange={async (e) => { if (e.target.files?.length) await handleUploadToRow(slot.chainId, row.id, e.target.files); e.target.value = ""; }} />
                </label>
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
              const filtered = targets.filter((ic) => ic.imageUrl);
              console.log(`[refine-ui] 细化按钮点击: chainId=${ctxMenu.chainId}, rowId=${ctxMenu.variantRowId}, targets=${filtered.length}, urls=${filtered.map(i=>i.imageUrl?.slice(0,30)).join(",")}`);
              handleRefineIcons(ctxMenu.chainId, ctxMenu.variantRowId, filtered);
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
            {(() => { const s = slots.find((sl) => sl.chainId === ctxMenu.chainId); const cn = s?.chainName || "refine"; const icons = getSelectedIcons(ctxMenu.icon, ctxMenu.chainId, ctxMenu.variantRowId); const cnt = icons.length; return (<>
              <button type="button" onClick={() => { handleExportSelectedPngs(icons, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出 PNG{cnt > 1 ? `（${cnt}个）` : ""}</button>
              <button type="button" onClick={() => { handleExportSelectedJpg(icons, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出 JPG{cnt > 1 ? `（${cnt}个）` : ""}</button>
              <button type="button" onClick={() => { handleExportSelectedPsd(icons, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出 PSD{cnt > 1 ? `（${cnt}个）` : ""}</button>
            </>); })()}
            <div className="mx-2 my-1 border-t border-slate-100" />
            <button type="button" onClick={() => handleDeleteIcon(ctxMenu.chainId, ctxMenu.variantRowId, ctxMenu.icon.id)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-red-500 hover:bg-red-50">删除此图标</button>
          </>)}
          {ctxMenu.kind === "row" && (<>
            <button type="button" onClick={() => handleRefineAll(ctxMenu.chainId, ctxMenu.variantRowId)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-violet-600 hover:bg-violet-50">全部细化</button>
            <div className="mx-2 my-1 border-t border-slate-100" />
            {(() => { const s = slots.find((sl) => sl.chainId === ctxMenu.chainId); const r = s?.variants.find((v) => v.id === ctxMenu.variantRowId); const cn = s?.chainName || "refine"; return r ? (<>
              <button type="button" onClick={() => { handleExportRowPngs(r, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出整行 PNG</button>
              <button type="button" onClick={() => { handleExportRowJpg(r, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出整行 JPG</button>
              <button type="button" onClick={() => { handleExportRowPsd(r, cn); setCtxMenu(null); }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-blue-50">导出整行 PSD</button>
            </>) : null; })()}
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
          style={{ width: Math.min((panelIcon.refineVariants?.length ?? 0) + 1, 6) * 125 + 32, maxWidth: "90vw" }} onClick={(e) => e.stopPropagation()}>
          <p className="mb-3 text-xs font-medium text-slate-500">细化方案 · 点击预览 · 双击替换</p>
          <div className="flex flex-wrap gap-2">
            <div className="relative">
              <button type="button" onClick={() => openGallery(variantPanel.chainId, variantPanel.variantRowId, panelIcon, "current")}
                className="overflow-hidden rounded-xl border-2 border-blue-400 transition">
                <img src={panelIcon.imageUrl} alt="current" className="h-[110px] w-[110px] bg-slate-50 object-contain" />
              </button>
              <span className="absolute bottom-1 left-1/2 -translate-x-1/2 rounded-full bg-blue-500 px-2 py-0.5 text-[9px] font-medium text-white">当前</span>
            </div>
            {panelIcon.refineVariants!.map((v) => (
              <div key={v.id} className="group relative">
                <button type="button"
                  onClick={() => openGallery(variantPanel.chainId, variantPanel.variantRowId, panelIcon, v.id)}
                  onDoubleClick={() => handleApplyVariant(variantPanel.chainId, variantPanel.variantRowId, variantPanel.iconId, v.id, v.imageUrl)}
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

      {fullscreenUrl && !gallery && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70" onClick={() => setFullscreenUrl(null)}>
          <img src={fullscreenUrl} alt="preview" className="max-h-[90vh] max-w-[90vw] rounded-xl object-contain shadow-2xl" />
        </div>
      )}

      {gallery && (
        <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center bg-black/80"
          onClick={() => { setGallery(null); setGalleryZoom(1); }}
          onWheel={(e) => { e.stopPropagation(); setGalleryZoom((z) => Math.max(0.5, Math.min(5, z + (e.deltaY < 0 ? 0.2 : -0.2)))); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") galleryNav(-1);
            else if (e.key === "ArrowRight") galleryNav(1);
            else if (e.key === "Escape") { setGallery(null); setGalleryZoom(1); }
          }}
          tabIndex={0}
          ref={(el) => el?.focus()}
        >
          <div className="relative flex items-center justify-center" onClick={(e) => e.stopPropagation()} style={{ width: "90vw", height: "75vh" }}>
            {gallery.currentIndex > 0 && (
              <button type="button" onClick={() => galleryNav(-1)}
                className="absolute left-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-2xl text-white backdrop-blur-sm transition hover:bg-white/40">
                ‹
              </button>
            )}

            <img
              src={gallery.images[gallery.currentIndex].url}
              alt="preview"
              className="max-h-full max-w-full rounded-xl object-contain shadow-2xl transition-transform duration-150"
              style={{ transform: `scale(${galleryZoom})` }}
              draggable={false}
            />

            {gallery.currentIndex < gallery.images.length - 1 && (
              <button type="button" onClick={() => galleryNav(1)}
                className="absolute right-2 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-white/20 text-2xl text-white backdrop-blur-sm transition hover:bg-white/40">
                ›
              </button>
            )}
          </div>

          <div className="mt-4 flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
            <span className="rounded-full bg-white/20 px-3 py-1 text-sm font-medium text-white backdrop-blur-sm">
              {gallery.images[gallery.currentIndex].label} ({gallery.currentIndex + 1}/{gallery.images.length})
            </span>
            <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/60">
              {Math.round(galleryZoom * 100)}% · 滚轮缩放 · ←→切换
            </span>
            {gallery.images[gallery.currentIndex].id !== "current" && gallery.images[gallery.currentIndex].id !== "original" && (
              <button type="button" onClick={() => {
                const img = gallery.images[gallery.currentIndex];
                handleApplyVariant(gallery.chainId, gallery.variantRowId, gallery.iconId, img.id, img.url);
                setGallery(null); setGalleryZoom(1);
              }} className="rounded-full bg-violet-500 px-4 py-1 text-sm font-medium text-white transition hover:bg-violet-600">
                使用此方案
              </button>
            )}
          </div>

          <div className="mt-3 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            {gallery.images.map((img, i) => (
              <button key={img.id} type="button" onClick={() => { setGallery((p) => p ? { ...p, currentIndex: i } : null); setGalleryZoom(1); }}
                className={`h-14 w-14 overflow-hidden rounded-lg border-2 transition ${i === gallery.currentIndex ? "border-white shadow-lg" : "border-transparent opacity-60 hover:opacity-100"}`}>
                <img src={img.url} alt={img.label} className="h-full w-full object-contain bg-slate-800" />
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
