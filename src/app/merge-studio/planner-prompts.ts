export const PLANNER_MODEL_LABEL = "Gemini 2.5 Pro";

function normalizeText(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

export function isPlaceholderBriefElement(chainName: string, value: string) {
  const normalized = normalizeText(value);
  const escapedChainName = chainName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`^${escapedChainName}\\s*Lv\\.?\\s*\\d+$`, "i"),
    new RegExp(`^${escapedChainName}[，,]?\\s*层级\\s*\\d+[，,]?\\s*造型比前一级更完整、更高级$`),
  ];
  return patterns.some((pattern) => pattern.test(normalized));
}

export function getEffectiveBriefElements(chainName: string, values: string[]) {
  return values
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
    .filter((item) => !isPlaceholderBriefElement(chainName, item));
}

// ─── 反推元素：从需求截图提取简短物品名和升级逻辑 ───

export function buildReferenceReversePrompt(
  itemCount: number,
) {
  return [
    `这是一组Merge游戏图标的需求截图。`,
    ``,
    `重要：完全忽略截图的画面风格。需求截图往往内容复杂、元素繁多，你需要主观提炼核心信息，删减不必要的细节。`,
    ``,
    `请完成：`,
    `1. 识别总主题名（2-4字，如"裁纸艺术"、"木工"等）`,
    `2. 判断升级叙事类型（物品进化/制作过程/规模升级）`,
    `3. 为每级写出一个简短的主体物品名称（5-15字）`,
    ``,
    `每级描述规则：`,
    `- 只写核心主体物品是什么（如"裁切垫"、"桌面工具架"、"带抽屉的工作台"）`,
    `- 不写细节、不写颜色、不写风格、不写朝向`,
    `- 不要照搬截图中的所有元素，只提炼主要的升级路线上的关键物品`,
    `- 截图中如果一级有很多物品，只保留最核心的1个主体名称`,
    ``,
    `如果截图中有文字性的要求，提取放在 notes 中。`,
    `如果元素不足 ${itemCount} 个，根据升级逻辑补齐。`,
    ``,
    `只输出 JSON，不要解释，不要代码块。`,
    `{"detectedTheme":"...","narrativeType":"...","elements":["..."],"notes":""}`,
    `elements 正好 ${itemCount} 个，每个是简短的物品名称。`,
  ].join("\n");
}

// ─── 丰富提示词：基于风格参考图分析升级思路并融入当前主题 ───

export function buildEnrichPrompt(args: {
  chainName: string;
  itemCount: number;
  briefElements: string[];
  palettePrompt: string;
  hasStyleReference: boolean;
}) {
  const basePrompt = [
    `你是一位顶级Merge休闲游戏图标策划师。`,
    ``,
    `## 任务`,
    `为"${args.chainName}"主题的合并链编写 ${args.itemCount} 级逐级生图描述。`,
    `已有元素简述：${args.briefElements.join("、") || "（未提供，请自行发挥）"}`,
    ``,
  ];

  const styleRefSection = args.hasStyleReference ? [
    `## 风格参考图分析（关键！）`,
    `我同时提供了风格参考图（已有标准合成物），请你仔细分析这些参考图中：`,
    `1. 升级思路：物品是如何从低级演变到高级的？每级之间的变化逻辑是什么？`,
    `2. 造型变化：基础形态如何演化？体积、结构、复杂度如何递进？`,
    `3. 元素摆放：物品上的装饰元素是如何添加和组合的？构图方法是什么？`,
    `4. 创意融入：将这些设计规律创造性地融入到"${args.chainName}"主题中`,
    ``,
  ] : [];

  const designRules = [
    `## 升级设计原则`,
    `1. 每级只有一个紧凑主体占据画面中心（80%面积），附属元素必须嵌入主体结构中，绝不散落摆放`,
    `2. 体积逐级递增：1级小巧扁平 → 中级立体饱满 → 高级厚重庞大`,
    `3. 结构演化：简单零件 → 独立物品（带支架/桌腿）→ 复合结构（加抽屉/背板/功能区）`,
    `4. 高级别通过主体本身的结构升级：加抽屉、加背板、加A字腿、桌面变大、整体变高——不是旁边摆更多东西`,
    `5. 相邻级别朝向不同（左/右/正面交替）`,
    `6. 每级物品必须一眼能认出是什么，识别度第一，不能出现抽象/奇怪/不可名状的形态`,
    `7. 所有级别必须始终围绕"${args.chainName}"主题，高级别不能偏题变成其他东西`,
    `8. 参考木工桌的升级规律：简单平面→带支撑腿→桌面变大→增加抽屉→增加背板/工具架`,
    ``,
  ];

  const formatRules = [
    `## 每级描述格式`,
    `每级必须且只能描述一个主体物品，格式如下：`,
    `a) 主体物品名称（必须是一个具体可识别的物品，如"矮胖的A字腿小木桌"，不能是抽象概念）`,
    `b) 相比上一级的一个核心结构变化（如"桌面下方新增一个抽屉"）`,
    `c) 朝向（向左/向右/正面偏左等）`,
    `d) 主色和点缀色（使用色卡色号和占比）`,
    ``,
    `绝对禁止在一级中描述两个或以上独立物品（如"一把剪刀和一卷纸"是错误的，应只写"桌上嵌着剪刀的裁切台"）`,
    ``,
    `## 色卡信息`,
    args.palettePrompt?.trim()
      ? [
          "严格使用以下色卡颜色，将色号和占比融入每级描述中：",
          args.palettePrompt.trim(),
        ].join("\n")
      : "当前没有色卡，请根据主题补充高饱和度配色并标注色号。",
    ``,
    `## 禁止事项`,
    `- 不写风格/渲染/光影/材质词（由固定模板控制）`,
    `- 不写"写实"类描述词`,
    `- 禁止使用模糊量词：禁止"一排"、"全套"、"很多"、"一堆"、"一组"、"若干"、"几个"等`,
    `- 如需表达数量，用具体数字："一把剪刀"、"两个抽屉"、"三根柱子"`,
    `- 每级辅助元素最多1个，必须固定在主体上，不能散落`,
    `- 全部中文`,
    ``,
    `只输出 JSON，不要解释，不要代码块。`,
    `JSON 格式：{"detailedElements":["..."]}`,
    `detailedElements 必须正好 ${args.itemCount} 个。`,
  ];

  return [...basePrompt, ...styleRefSection, ...designRules, ...formatRules].join("\n");
}

// ─── 主题拆解 ───

export function buildThemeSplitPrompt(
  overallTheme: string,
  chainName: string,
  chainKind: string,
  itemCount: number,
) {
  return [
    `你是一位 Merge 游戏图标生产工作流专家。`,
    `当前总主题：${overallTheme}`,
    `当前链条类型：${chainKind}`,
    `当前链条主题：${chainName}`,
    `请输出 ${itemCount} 个从低级到高级的合成物简短提示词，并配置 3 段色卡。`,
    "没有参考图，请仅根据主题拆解出该链条的代表性合成物。",
    "每个提示词都要短、可视觉化、能区分层级递进。",
    "色卡请输出初级/中级/高级三段，每段包含 1 到 3 个颜色块，每个颜色块包含 color 和 ratio。",
  ].join("\n");
}

// ─── 自动配色 ───

export function buildPaletteOnlyPrompt(
  overallTheme: string,
  chainName: string,
  chainKind: string,
  previousPalettePrompt?: string,
) {
  return [
    "你是一位擅长 Merge 游戏图标设计的配色策划师。",
    `当前总主题：${overallTheme}`,
    `当前链条类型：${chainKind}`,
    `当前链条主题：${chainName}`,
    `请根据（${chainName}）主题来配置颜色。`,
    "从初级到高级的色卡需要有明显延续性，总的颜色数一般不超过 5 个。",
    "初级颜色是 2 个，一个主色一个辅色，比例是 7:3，主色和辅色的差异一般比较大，不能是同类色。",
    "中级颜色是 3 个，主色用初级的辅色，辅色用初级的主色，可引入点缀色；点缀色色相与主色差异要大，比例一般是 6:3:1。",
    "高级配色用中级的点缀色作为主色，用初级的辅色作为辅色，并增加一个与主色接近的同类色，用初级的主色作为点缀色。",
    "高级从主色、辅助色、同类色、点缀色的比例基本是 6:2:1.5:0.5。",
    "如果某一级颜色数量不足，可在保证层级延续性的前提下合理简化，但整体规则优先遵循上述关系。",
    "颜色必须是高饱和度、高纯度的鲜艳色，像休闲手游的糖果色调。",
    "主色需要大面积使用，且应选择明度适中、饱和度高的颜色。",
    previousPalettePrompt?.trim()
      ? [
          "当前已有一版色卡如下，本次请明显避开它，不要只做微调：",
          previousPalettePrompt.trim(),
          "要求本次主色相区间与上一版明显不同，主色、辅色、点缀色的组合关系也要明显变化。",
        ].join("\n")
      : "",
    "只输出 JSON，不要解释，不要代码块。",
    'JSON 格式：{"palette":[{"tier":"low","label":"初级","stops":[{"color":"#xxxxxx","ratio":80}]}],"colorText":"..."}',
  ].join("\n");
}

// ─── 详细拆解 ───

export function buildDetailedPrompt(
  overallTheme: string,
  chainName: string,
  chainKind: string,
  itemCount: number,
  briefElements: string[],
  palettePrompt: string,
) {
  return [
    "你是一位擅长 Merge 游戏图标设计的图标策划师。现在请你为一套 Merge 游戏图标做进一步拆解。",
    "",
    "## 任务背景",
    `主题：${overallTheme} / ${chainName}，链条类型：${chainKind}，共 ${itemCount} 级。`,
    `已有元素：（${briefElements.join(" ") || ""}）`,
    `色卡：（${palettePrompt || ""}）`,
    "",
    "## 拆解要求",
    "1. 每级描述要包含物品主体、升级变化、元素摆放、颜色占比（使用色卡色号）。",
    "2. 各级之间有继承关系和升级逻辑。",
    "3. 每级的造型品类有明显变化。",
    "4. 相邻级别朝向不同。",
    "5. 不写风格/渲染/光影词。全部中文。",
    "",
    "只输出 JSON。",
    '格式：{"prompts":["..."],"detailedElements":["..."],"colorText":"...","elementText":"..."}',
    `prompts 和 detailedElements 各 ${itemCount} 个。`,
  ].join("\n");
}

// ─── Debug prompt ───

export function buildPlannerDebugPrompt(args: {
  mode?: "reference" | "theme" | "palette" | "enrich";
  itemCount: number;
  imagesCount: number;
  overallTheme: string;
  chainName: string;
  chainKind: string;
  briefElements: string[];
  palettePrompt: string;
  previousPalettePrompt?: string;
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
      hasStyleReference: false,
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
