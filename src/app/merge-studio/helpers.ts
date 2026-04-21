import {
  ChainItem,
  ChainKind,
  MergeChain,
  MergeProjectData,
  PaletteBand,
  PaletteStop,
  ProjectSettings,
} from "./types";

export const STORAGE_KEYS = {
  draft: "merge-studio-current-project-v2",
  saved: "merge-studio-saved-projects-v2",
  davinciApiKey: "design-ref-studio-davinci-apikey",
  generationRequest: "merge-studio-generation-request-v1",
} as const;

export function makeId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getChainKindLabel(kind: ChainKind) {
  if (kind === "generator") return "生成器链";
  if (kind === "main") return "主产物链";
  return "副产物链";
}

export function getDefaultChainTheme(kind: ChainKind, order: number) {
  if (kind === "generator") return "生成器";
  if (kind === "main") return "主产物";
  return `副产物链 ${order}`;
}

export function createPaletteStop(color: string, ratio: number): PaletteStop {
  return { id: makeId("stop"), color, ratio };
}

export function createPaletteBand(
  tier: PaletteBand["tier"],
  label: string,
  stops: Array<{ color: string; ratio: number }>,
): PaletteBand {
  return {
    id: makeId(`palette_${tier}`),
    tier,
    label,
    stops: stops.map((stop) => createPaletteStop(stop.color, stop.ratio)),
  };
}

export function createDefaultPalette(): PaletteBand[] {
  return [
    createPaletteBand("low", "初级", [
      { color: "#98C04A", ratio: 80 },
      { color: "#FCE354", ratio: 20 },
    ]),
    createPaletteBand("mid", "中级", [
      { color: "#60A5FA", ratio: 50 },
      { color: "#C4B5FD", ratio: 30 },
      { color: "#F8FAFC", ratio: 20 },
    ]),
    createPaletteBand("high", "高级", [
      { color: "#F59E0B", ratio: 40 },
      { color: "#EF4444", ratio: 25 },
      { color: "#22C55E", ratio: 20 },
      { color: "#F8FAFC", ratio: 15 },
    ]),
  ];
}

const EXPECTED_PALETTE_STOP_COUNTS: Record<PaletteBand["tier"], number> = {
  low: 2,
  mid: 3,
  high: 4,
};

export function normalizePalette(palette: PaletteBand[]) {
  const defaults = createDefaultPalette();

  return defaults.map((fallbackBand, index) => {
    const currentBand = palette[index];
    const targetCount = EXPECTED_PALETTE_STOP_COUNTS[fallbackBand.tier];

    if (!currentBand) return fallbackBand;

    const nextStops = [...currentBand.stops];
    while (nextStops.length < targetCount) {
      const fallbackStop = fallbackBand.stops[nextStops.length] || fallbackBand.stops[fallbackBand.stops.length - 1];
      nextStops.push(createPaletteStop(fallbackStop.color, fallbackStop.ratio));
    }

    const trimmedStops = nextStops.slice(0, targetCount);
    const total = trimmedStops.reduce((sum, stop) => sum + stop.ratio, 0) || 100;
    const normalizedStops = trimmedStops.map((stop, stopIndex) => {
      if (stopIndex === trimmedStops.length - 1) {
        const used = trimmedStops
          .slice(0, stopIndex)
          .reduce((sum, item) => sum + Math.round((item.ratio / total) * 100), 0);
        return {
          ...stop,
          ratio: Math.max(1, 100 - used),
        };
      }
      return {
        ...stop,
        ratio: Math.max(1, Math.round((stop.ratio / total) * 100)),
      };
    });

    return {
      ...currentBand,
      tier: fallbackBand.tier,
      label: fallbackBand.label,
      stops: normalizedStops,
    };
  });
}

const COLOR_NAMES: Array<{ name: string; hex: string }> = [
  { name: "草绿色", hex: "#98C04A" },
  { name: "明黄色", hex: "#FCE354" },
  { name: "天空蓝", hex: "#60A5FA" },
  { name: "淡紫色", hex: "#C4B5FD" },
  { name: "金橙色", hex: "#F59E0B" },
  { name: "亮红色", hex: "#EF4444" },
  { name: "深蓝灰", hex: "#94A3B8" },
  { name: "翡翠绿", hex: "#22C55E" },
  { name: "粉紫色", hex: "#EC4899" },
  { name: "橙黄色", hex: "#FB923C" },
  { name: "米白色", hex: "#F8FAFC" },
  { name: "深棕色", hex: "#7C2D12" },
];

export function hexToRgb(hex: string) {
  const normalized = hex.replace("#", "");
  const full = normalized.length === 3
    ? normalized.split("").map((char) => char + char).join("")
    : normalized;
  const int = Number.parseInt(full, 16);
  return {
    r: (int >> 16) & 255,
    g: (int >> 8) & 255,
    b: int & 255,
  };
}

export function rgbToHsl(r: number, g: number, b: number) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: Math.round(l * 100) };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
  else if (max === gn) h = ((bn - rn) / d + 2) / 6;
  else h = ((rn - gn) / d + 4) / 6;
  return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number) {
  const sn = s / 100, ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

const MERGE_COLOR_PROFILES = {
  primary:   { s: 75, l: 52 },
  secondary: { s: 70, l: 58 },
  accent:    { s: 80, l: 55 },
} as const;

type ColorRole = keyof typeof MERGE_COLOR_PROFILES;

export function optimizeColorForMerge(hex: string, role: ColorRole = "primary") {
  const rgb = hexToRgb(hex);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);
  if (hsl.s < 10 && hsl.l > 90) return hex;
  const profile = MERGE_COLOR_PROFILES[role];
  return hslToHex(hsl.h, profile.s, profile.l);
}

export function hexToHue(hex: string) {
  const rgb = hexToRgb(hex);
  return rgbToHsl(rgb.r, rgb.g, rgb.b).h;
}

function colorDistance(a: string, b: string) {
  const rgbA = hexToRgb(a);
  const rgbB = hexToRgb(b);
  return Math.sqrt(
    (rgbA.r - rgbB.r) ** 2 +
      (rgbA.g - rgbB.g) ** 2 +
      (rgbA.b - rgbB.b) ** 2,
  );
}

export function getApproxColorName(hex: string) {
  const normalized = hex.toUpperCase();
  let best = COLOR_NAMES[0];
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const candidate of COLOR_NAMES) {
    const distance = colorDistance(normalized, candidate.hex);
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }

  return best.name;
}

export function getDominantPaletteColor(band?: PaletteBand) {
  if (!band || band.stops.length === 0) return "#CBD5E1";
  return [...band.stops].sort((a, b) => b.ratio - a.ratio)[0]?.color || "#CBD5E1";
}

export function buildPaletteAnalysisPrompt(palette: PaletteBand[]) {
  if (palette.length === 0) return "";

  const roleForIndex = (idx: number): ColorRole =>
    idx === 0 ? "primary" : idx === 1 ? "secondary" : "accent";

  return palette
    .map((band) => {
      const sortedStops = [...band.stops].sort((a, b) => b.ratio - a.ratio);
      const names = sortedStops.map((stop, index) => {
        const optimized = optimizeColorForMerge(stop.color, roleForIndex(index));
        return `${index === 0 ? "主体为" : "其次为"}${getApproxColorName(optimized)}`;
      });

      const detail = sortedStops
        .map((stop, index) => {
          const optimized = optimizeColorForMerge(stop.color, roleForIndex(index));
          const rgb = hexToRgb(optimized);
          return [
            `${getApproxColorName(optimized)}: 约占 ${stop.ratio}%`,
            `Hex (十六进制): ${optimized.toUpperCase()}`,
            `RGB: (${rgb.r}, ${rgb.g}, ${rgb.b})`,
          ].join("\n");
        })
        .join("\n");

      return [
        `${band.label}图标颜色`,
        `颜色构成: 由${sortedStops.length}种颜色组成，${names.join("，")}。`,
        "颜色占比与信息:",
        detail,
      ].join("\n");
    })
    .join("\n\n");
}

export function buildCurrentPalettePrompt(palette: PaletteBand[]) {
  if (palette.length === 0) return "";

  return palette
    .map((band) => {
      const sortedStops = [...band.stops].sort((a, b) => b.ratio - a.ratio);
      return [
        `${band.label}色卡`,
        ...sortedStops.map((stop) => `${stop.color.toUpperCase()} ${stop.ratio}%`),
      ].join("\n");
    })
    .join("\n\n");
}

export function createChainItems(count: number, chainName: string): ChainItem[] {
  return Array.from({ length: count }, (_, index) => ({
    id: makeId(`item_${index + 1}`),
    level: index + 1,
    prompt: `${chainName} Lv.${index + 1}`,
    detailedPrompt: "",
    note: "",
    colorOverride: "",
  }));
}

export function syncChainItems(prevItems: ChainItem[], count: number, chainName: string): ChainItem[] {
  const next = Array.from({ length: count }, (_, index) => {
    const existing = prevItems[index];
    if (existing) {
      return {
        ...existing,
        level: index + 1,
        prompt: existing.prompt || `${chainName} Lv.${index + 1}`,
        detailedPrompt: existing.detailedPrompt || "",
      };
    }
    return {
      id: makeId(`item_${index + 1}`),
      level: index + 1,
      prompt: `${chainName} Lv.${index + 1}`,
      detailedPrompt: "",
      note: "",
      colorOverride: "",
    };
  });
  return next;
}

export function createChain(kind: ChainKind, order: number, itemCount: number): MergeChain {
  const name = getDefaultChainTheme(kind, order);
  return {
    id: makeId(`chain_${kind}`),
    kind,
    order,
    name,
    itemCount,
    paletteMode: "auto",
    palette: createDefaultPalette(),
    paletteHistory: [],
    colorPromptText: "",
    elementPromptText: "",
    referenceImages: [],
    styleReferenceImages: [],
    items: createChainItems(itemCount, name),
    variants: [],
    activeVariantId: null,
    lastGeneratedAt: null,
  };
}

export function defaultSettings(): ProjectSettings {
  return {
    name: "未命名 Merge 项目",
    overallTheme: "花园主题",
    generatorTileCount: 6,
    mainTileCount: 8,
    byproductChainCount: 2,
    notes: "",
  };
}

export function syncChainsFromSettings(settings: ProjectSettings, prevChains: MergeChain[] = []): MergeChain[] {
  const generatorPrev = prevChains.find((item) => item.kind === "generator");
  const mainPrev = prevChains.find((item) => item.kind === "main");
  const byPrev = prevChains.filter((item) => item.kind === "byproduct").sort((a, b) => a.order - b.order);

  const build = (
    previous: MergeChain | undefined,
    kind: ChainKind,
    order: number,
    itemCount: number,
  ): MergeChain => {
    if (!previous) return createChain(kind, order, itemCount);
    const nextName = previous.name || getDefaultChainTheme(kind, order);
    return {
      ...previous,
      kind,
      order,
      name: nextName,
      itemCount,
      items: syncChainItems(previous.items, itemCount, nextName),
      palette: previous.palette.length === 3 ? normalizePalette(previous.palette) : createDefaultPalette(),
      paletteHistory: Array.isArray(previous.paletteHistory) ? previous.paletteHistory : [],
      colorPromptText: previous.colorPromptText ?? "",
      elementPromptText: previous.elementPromptText ?? "",
      referenceImages: previous.referenceImages ?? [],
      styleReferenceImages: previous.styleReferenceImages ?? [],
      variants: previous.variants ?? [],
      activeVariantId: previous.activeVariantId ?? null,
      lastGeneratedAt: previous.lastGeneratedAt ?? null,
    };
  };

  const nextChains: MergeChain[] = [
    build(generatorPrev, "generator", 1, settings.generatorTileCount),
    build(mainPrev, "main", 1, settings.mainTileCount),
  ];

  for (let index = 0; index < settings.byproductChainCount; index += 1) {
    nextChains.push(build(byPrev[index], "byproduct", index + 1, 5));
  }

  return nextChains;
}

export function createDefaultProject(): MergeProjectData {
  const settings = defaultSettings();
  const now = Date.now();
  return {
    projectId: makeId("project"),
    settings,
    chains: syncChainsFromSettings(settings),
    generationHistory: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function touchProject(project: MergeProjectData): MergeProjectData {
  return { ...project, updatedAt: Date.now() };
}

export function projectStats(project: MergeProjectData) {
  const variantCount = project.chains.reduce((sum, chain) => sum + chain.variants.length, 0);
  const iconCount = project.chains.reduce((sum, chain) => {
    const active = chain.variants.find((item) => item.id === chain.activeVariantId);
    return sum + (active?.icons.length ?? 0);
  }, 0);

  return {
    chainCount: project.chains.length,
    variantCount,
    iconCount,
  };
}
