import { NextRequest, NextResponse } from "next/server";
import { getGeminiModel, getOpenAICompatibleClient } from "@/lib/openai-client";
import {
  buildDetailedPrompt,
  buildEnrichPrompt,
  buildPaletteOnlyPrompt,
  buildReferenceReversePrompt,
  buildThemeSplitPrompt,
  getEffectiveBriefElements,
} from "@/app/merge-studio/planner-prompts";

type RequestBody = {
  mode?: "reference" | "theme" | "palette" | "enrich" | "single-level-regen";
  overallTheme?: string;
  chainKind?: string;
  chainName?: string;
  itemCount?: number;
  images?: string[];
  styleReferenceImages?: string[];
  briefElements?: string[];
  palettePrompt?: string;
  previousPalettePrompt?: string;
  apiKey?: string;
  rawPromptOverride?: string;
};

function extractJson(raw: string) {
  const text = raw.replace(/^```json\s*|\s*```$/g, "").trim();
  if (text.startsWith("{") && text.endsWith("}")) return text;
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

function fallbackPalette(seed: string) {
  const themes = [
    ["#7dd3fc", "#38bdf8", "#0f172a"],
    ["#86efac", "#22c55e", "#14532d"],
    ["#f9a8d4", "#ec4899", "#831843"],
    ["#fdba74", "#f97316", "#7c2d12"],
    ["#c4b5fd", "#8b5cf6", "#4c1d95"],
  ];
  const idx = seed.length % themes.length;
  const [low, mid, high] = themes[idx];
  return [
    {
      id: `palette_low_${idx}`,
      tier: "low",
      label: "初级",
      stops: [
        { color: low, ratio: 80 },
        { color: "#F8FAFC", ratio: 20 },
      ],
    },
    {
      id: `palette_mid_${idx}`,
      tier: "mid",
      label: "中级",
      stops: [
        { color: mid, ratio: 75 },
        { color: low, ratio: 25 },
      ],
    },
    {
      id: `palette_high_${idx}`,
      tier: "high",
      label: "高级",
      stops: [
        { color: high, ratio: 70 },
        { color: mid, ratio: 30 },
      ],
    },
  ];
}

function fallbackPrompts(chainName: string, itemCount: number) {
  return Array.from({ length: itemCount }, (_, index) => `${chainName}，层级 ${index + 1}，造型比前一级更完整、更高级`);
}

function fallbackDetailedElements(prompts: string[]) {
  return prompts.map(
    (prompt, index) =>
      `${index + 1}. ${prompt}，与上一级保持继承关系，整体造型更完整，朝向与前一级有区别，颜色占比按所在等级色卡控制。`,
  );
}

function fallbackReferenceElements(theme: string, itemCount: number) {
  return Array.from({ length: itemCount }, (_, index) => `${theme}相关图标 ${index + 1}`);
}

function buildElementText(details: string[]) {
  return ["元素", ...details].join("\n");
}

function buildColorText(text?: string) {
  return text?.trim() ? `色彩\n${text.trim()}` : "色彩";
}

function containsCjk(text: string) {
  return /[\u3400-\u9FFF]/.test(text);
}

function shouldFallbackToLocalPlan(
  overallTheme: string,
  chainName: string,
  briefElements: string[],
  prompts: string[],
  detailedElements: string[],
) {
  const expectedChinese = containsCjk([overallTheme, chainName, ...briefElements].join(" "));
  if (!expectedChinese) return false;
  const merged = [...prompts, ...detailedElements].join(" ").trim();
  if (!merged) return true;
  return !containsCjk(merged);
}

function fallbackDetectedTheme(overallTheme: string, chainName: string) {
  return chainName === "未命名链条" ? overallTheme : chainName;
}

function randomInt(min: number, max: number) {
  const lower = Math.ceil(min);
  const upper = Math.floor(max);
  return Math.floor(Math.random() * (upper - lower + 1)) + lower;
}

function withRatioVariance(count: number) {
  if (count <= 1) return [100];
  if (count === 2) {
    const main = randomInt(62, 70);
    return [main, 100 - main];
  }
  if (count === 3) {
    const accent = randomInt(8, 14);
    const support = randomInt(26, 32);
    return [100 - support - accent, support, accent];
  }
  const accent = randomInt(4, 7);
  const sibling = randomInt(12, 18);
  const support = randomInt(18, 24);
  return [100 - support - sibling - accent, support, sibling, accent];
}

function applyPaletteRatioVariance(
  palette: Array<{
    id: string;
    tier: "low" | "mid" | "high";
    label: string;
    stops: Array<{ id: string; color: string; ratio: number }>;
  }>,
) {
  return palette.map((band) => {
    const nextRatios = withRatioVariance(band.stops.length);
    return {
      ...band,
      stops: band.stops.map((stop, index) => ({
        ...stop,
        ratio: nextRatios[index] ?? stop.ratio,
      })),
    };
  });
}

function getPlannerPromptText(args: {
  mode: "reference" | "theme" | "palette" | "enrich";
  overallTheme: string;
  chainName: string;
  chainKind: string;
  itemCount: number;
  imagesCount: number;
  briefElements: string[];
  palettePrompt: string;
  previousPalettePrompt?: string;
  styleRefCount?: number;
}) {
  if (args.imagesCount > 0) {
    return buildReferenceReversePrompt(args.itemCount);
  }
  if (args.mode === "palette") {
    return buildPaletteOnlyPrompt(
      args.overallTheme,
      args.chainName,
      args.chainKind,
      args.previousPalettePrompt,
    );
  }
  if (args.mode === "enrich") {
    return buildEnrichPrompt({
      chainName: args.chainName,
      itemCount: args.itemCount,
      briefElements: args.briefElements,
      palettePrompt: args.palettePrompt,
      hasStyleReference: (args.styleRefCount ?? 0) > 0,
    });
  }
  return [
    buildThemeSplitPrompt(args.overallTheme, args.chainName, args.chainKind, args.itemCount),
    "",
    buildDetailedPrompt(
      args.overallTheme,
      args.chainName,
      args.chainKind,
      args.itemCount,
      args.briefElements,
      args.palettePrompt,
    ),
  ].join("\n\n");
}

export async function POST(req: NextRequest) {
  let overallTheme = "Merge 主题";
  let chainName = "未命名链条";
  let chainKind = "byproduct";
  let mode: "reference" | "theme" | "palette" | "enrich" = "theme";
  let itemCount = 5;
  let images: string[] = [];
  let briefElements: string[] = [];
  let palettePrompt = "";
  let previousPalettePrompt = "";
  let debugPromptUsed = "";

  try {
    const body = (await req.json()) as RequestBody;

    if (body.mode === "single-level-regen" && body.rawPromptOverride) {
      const client = getOpenAICompatibleClient(body.apiKey);
      if (!client) {
        return NextResponse.json({ rawText: "", source: "single-level-regen", error: "无可用的 AI 客户端" });
      }
      const completion = await client.chat.completions.create({
        model: getGeminiModel(),
        temperature: 1.2,
        messages: [{ role: "user", content: body.rawPromptOverride }],
      });
      const rawText = completion.choices[0]?.message?.content?.trim() || "";
      return NextResponse.json({ rawText, source: "single-level-regen" });
    }

    mode = body.mode === "reference" || body.mode === "palette" || body.mode === "enrich" ? body.mode : "theme";
    overallTheme = body.overallTheme?.trim() || "Merge 主题";
    chainName = body.chainName?.trim() || "未命名链条";
    chainKind = body.chainKind?.trim() || "byproduct";
    itemCount = Math.max(1, Math.min(14, Math.round(body.itemCount || 5)));
    images = Array.isArray(body.images) ? body.images.filter(Boolean).slice(0, 3) : [];
    briefElements = Array.isArray(body.briefElements)
      ? getEffectiveBriefElements(
          chainName,
          body.briefElements.filter((item): item is string => typeof item === "string" && item.trim().length > 0),
        ).slice(0, itemCount)
      : [];
    palettePrompt = body.palettePrompt?.trim() || "";
    previousPalettePrompt = body.previousPalettePrompt?.trim() || "";
    const fallbackPromptList =
      images.length === 0 && briefElements.length > 0
        ? briefElements.slice(0, itemCount)
        : fallbackPrompts(chainName, itemCount);
    const fallbackDetailedList = fallbackDetailedElements(fallbackPromptList);
    const styleRefImages = Array.isArray(body.styleReferenceImages)
      ? body.styleReferenceImages.filter(Boolean).slice(0, 3)
      : [];
    debugPromptUsed = getPlannerPromptText({
      mode,
      overallTheme,
      chainName,
      chainKind,
      itemCount,
      imagesCount: images.length,
      briefElements,
      palettePrompt,
      previousPalettePrompt,
      styleRefCount: styleRefImages.length,
    });

    const client = getOpenAICompatibleClient(body.apiKey);
    if (!client) {
      return NextResponse.json({
        detectedTheme: images.length > 0 ? fallbackDetectedTheme(overallTheme, chainName) : undefined,
        debugPromptUsed,
        palette: fallbackPalette(`${overallTheme}-${chainName}`),
        prompts: fallbackPromptList,
        detailedElements: fallbackDetailedList,
        colorText: buildColorText(palettePrompt),
        elementText: buildElementText(fallbackDetailedList),
        source: "fallback",
      });
    }

    const userParts: Array<{ type: string; text?: string; image_url?: { url: string } }> = [];
    for (const image of images) {
      userParts.push({ type: "image_url", image_url: { url: image } });
    }
    if (mode === "enrich" && styleRefImages.length > 0) {
      for (const img of styleRefImages) {
        userParts.push({ type: "image_url", image_url: { url: img } });
      }
    }
    userParts.push({
      type: "text",
      text: debugPromptUsed,
    });

    const completion = await client.chat.completions.create({
      model: getGeminiModel(),
      temperature: mode === "palette" ? 0.85 : mode === "enrich" ? 0.85 : 0.5,
      messages: [{ role: "user", content: userParts as never }],
    });

    const raw = completion.choices[0]?.message?.content?.trim() || "";
    if (!raw) {
      return NextResponse.json({
        debugPromptUsed,
        palette: fallbackPalette(`${overallTheme}-${chainName}`),
        prompts: fallbackPromptList,
        detailedElements: fallbackDetailedList,
        colorText: buildColorText(palettePrompt),
        elementText: buildElementText(fallbackDetailedList),
        source: images.length > 0 ? "reference" : "theme",
      });
    }

    if (images.length > 0) {
      const parsed = JSON.parse(extractJson(raw)) as {
        detectedTheme?: string;
        elements?: string[];
      };
      const detectedTheme = parsed.detectedTheme?.trim() || fallbackDetectedTheme(overallTheme, chainName);
      const elements = (parsed.elements ?? [])
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, itemCount);
      const safeElements =
        elements.length === itemCount ? elements : fallbackReferenceElements(detectedTheme || chainName, itemCount);

      if (shouldFallbackToLocalPlan(overallTheme, detectedTheme, briefElements, safeElements, safeElements)) {
        const fallbackElements = fallbackReferenceElements(detectedTheme || chainName, itemCount);
        return NextResponse.json({
          detectedTheme,
          debugPromptUsed,
          palette: [],
          prompts: fallbackElements,
          detailedElements: fallbackElements,
          colorText: "",
          elementText: buildElementText(fallbackElements),
          source: "fallback",
        });
      }

      return NextResponse.json({
        detectedTheme,
        debugPromptUsed,
        palette: [],
        prompts: safeElements,
        detailedElements: safeElements,
        colorText: "",
        elementText: buildElementText(safeElements),
        source: "reference",
      });
    }

    if (mode === "enrich") {
      const parsed = JSON.parse(extractJson(raw)) as {
        detailedElements?: string[];
      };
      const detailedElements = (parsed.detailedElements ?? [])
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, itemCount);
      const expectedChinese = containsCjk([chainName, ...briefElements].join(" "));
      const hasChineseOutput = containsCjk(detailedElements.join(" "));
      const safeDetailedElements =
        detailedElements.length === itemCount && (!expectedChinese || hasChineseOutput)
          ? detailedElements
          : fallbackDetailedElements(fallbackPromptList);

      return NextResponse.json({
        detectedTheme: undefined,
        debugPromptUsed,
        palette: [],
        prompts: fallbackPromptList,
        detailedElements: safeDetailedElements,
        colorText: buildColorText(palettePrompt),
        elementText: buildElementText(safeDetailedElements),
        source: "theme",
      });
    }

    const parsed = JSON.parse(extractJson(raw)) as {
      palette?: Array<{
        tier?: "low" | "mid" | "high";
        label?: string;
        color?: string;
        ratio?: number;
        stops?: Array<{ color?: string; ratio?: number }>;
      }>;
      prompts?: string[];
      detailedElements?: string[];
      colorText?: string;
      elementText?: string;
    };

    const palette = (parsed.palette ?? [])
      .slice(0, 3)
      .map((item, index) => ({
        id: `palette_${item.tier ?? index}_${index}`,
        tier: item.tier ?? (index === 0 ? "low" : index === 1 ? "mid" : "high"),
        label: item.label ?? (index === 0 ? "初级" : index === 1 ? "中级" : "高级"),
        stops: (
          Array.isArray(item.stops) && item.stops.length > 0
            ? item.stops
            : item.color
              ? [{ color: item.color, ratio: item.ratio ?? 100 }]
              : fallbackPalette(chainName)[index].stops
        )
          .slice(0, index === 0 ? 2 : index === 1 ? 3 : 4)
          .map((stop, stopIndex) => ({
            id: `palette_stop_${index}_${stopIndex}`,
            color:
              stop.color && /^#[0-9a-fA-F]{6}$/.test(stop.color)
                ? stop.color
                : fallbackPalette(chainName)[index].stops[Math.min(stopIndex, fallbackPalette(chainName)[index].stops.length - 1)].color,
            ratio: Math.max(1, Math.min(100, Number(stop.ratio ?? 100))),
          })),
      }));
    const paletteWithVariance = mode === "palette" ? applyPaletteRatioVariance(palette) : palette;

    const prompts = (parsed.prompts ?? [])
      .filter((item): item is string => typeof item === "string")
      .slice(0, itemCount);
    const detailedElements = (parsed.detailedElements ?? [])
      .filter((item): item is string => typeof item === "string")
      .slice(0, itemCount);
    const safePrompts = prompts.length === itemCount ? prompts : fallbackPromptList;
    const safeDetailedElements =
      detailedElements.length === itemCount ? detailedElements : fallbackDetailedElements(safePrompts);
    const colorText = typeof parsed.colorText === "string" && parsed.colorText.trim()
      ? buildColorText(parsed.colorText)
      : buildColorText(palettePrompt);
    const elementText = typeof parsed.elementText === "string" && parsed.elementText.trim()
      ? (parsed.elementText.trim().startsWith("元素") ? parsed.elementText.trim() : `元素\n${parsed.elementText.trim()}`)
      : buildElementText(safeDetailedElements);

    if (shouldFallbackToLocalPlan(overallTheme, chainName, briefElements, safePrompts, safeDetailedElements)) {
      return NextResponse.json({
        detectedTheme: undefined,
        debugPromptUsed,
        palette: fallbackPalette(`${overallTheme}-${chainName}`),
        prompts: fallbackPromptList,
        detailedElements: fallbackDetailedList,
        colorText: buildColorText(palettePrompt),
        elementText: buildElementText(fallbackDetailedList),
        source: "fallback",
      });
    }

    return NextResponse.json({
      detectedTheme: undefined,
      debugPromptUsed,
      palette: paletteWithVariance.length === 3 ? paletteWithVariance : fallbackPalette(`${overallTheme}-${chainName}`),
      prompts: safePrompts,
      detailedElements: safeDetailedElements,
      colorText,
      elementText,
      source: images.length > 0 ? "reference" : "theme",
    });
  } catch (error) {
    const fallbackPromptList =
      images.length === 0 && briefElements.length > 0
        ? briefElements.slice(0, itemCount)
        : fallbackPrompts(chainName, itemCount);
    const fallbackDetailedList = fallbackDetailedElements(fallbackPromptList);
    return NextResponse.json(
      {
        detectedTheme: images.length > 0 ? fallbackDetectedTheme(overallTheme, chainName) : undefined,
        debugPromptUsed,
        palette: fallbackPalette(`${overallTheme}-${chainName}`),
        prompts: fallbackPromptList,
        detailedElements: fallbackDetailedList,
        colorText: buildColorText(palettePrompt),
        elementText: buildElementText(fallbackDetailedList),
        source: "fallback",
        error: error instanceof Error ? error.message : "merge planner failed",
      },
      { status: 200 },
    );
  }
}
