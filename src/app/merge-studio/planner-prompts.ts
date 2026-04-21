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

export function buildReferenceReversePrompt(
  itemCount: number,
) {
  return [
    `这是一组Merge玩法的休闲游戏图标的需求截图。`,
    ``,
    `重要：请完全忽略截图中的画面风格、渲染方式和美术表现（截图往往是写实风格，但最终产出会是Q版卡通风格）。你只需要从截图中提取以下信息：`,
    ``,
    `1. 识别总主题名（简短，如"裁纸艺术"、"烘焙"、"木工"等）。`,
    `2. 分析升级叙事逻辑类型，是以下哪种或哪种组合：`,
    `   a) 物品进化：从简单小物件到复杂大物件（如：原木→小凳子→衣柜）`,
    `   b) 制作过程：从原料到成品（如：面粉→面团→面包→面包片）`,
    `   c) 叙事发展：前几级是物品升级，后几级是场景规模递进`,
    `3. 按从低级到高级的顺序，为每个图标写出简短的物品/元素描述。`,
    `   - 只提取"是什么物品"和"相比上一级的核心变化"（新增了什么/变大了/结构变复杂了）`,
    `   - 不要写颜色、光效、材质、渲染风格等视觉表现词汇`,
    `   - 不要受截图的画面复杂度影响，提取的应该是简化概括后的物品核心特征`,
    `   - 保持简洁，每条不超过25个字`,
    `4. 如果截图中有文字性的描述要求，也请提取出来放在 notes 字段中。`,
    ``,
    `请严格根据图片内容回答，不要照搬占位词、层级名或默认示例文本。`,
    `如果图片中的元素数量明显不足 ${itemCount} 个，请根据画面里的升级逻辑补齐到 ${itemCount} 个。`,
    ``,
    `只输出 JSON，不要解释，不要代码块。`,
    `JSON 格式：{"detectedTheme":"...","narrativeType":"物品进化|制作过程|叙事发展","elements":["..."],"notes":""}`,
    `elements 必须正好 ${itemCount} 个。`,
  ].join("\n");
}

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
    "主辅点缀色对比要大，整体饱和度要高，色相要明确，避免大面积使用荧光色。",
    "主色需要大面积使用，且应选择明度低、饱和度高的颜色。",
    "辅色可选主色在色环上相邻 60 度内的颜色。",
    "点缀色为主色的对比色（90 度到 180 度），面积小，可使用高明度、高饱和度的颜色。",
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

export function buildEnrichPrompt(args: {
  chainName: string;
  itemCount: number;
  briefElements: string[];
  palettePrompt: string;
}) {
  return [
    `你是一位顶级Merge休闲游戏图标策划师。你需要为Q版卡通3D图标编写逐级生图描述。`,
    ``,
    `## 任务`,
    `主题："${args.chainName}"，共 ${args.itemCount} 级。`,
    `已有的元素简述：${args.briefElements.join("、") || "（未提供，请自行发挥）"}`,
    ``,
    `## 你必须牢记的目标风格`,
    `所有描述都是为了生成【极度卡通化的3D积木玩具】图标：`,
    `- 像棉花糖/气球一样膨胀圆鼓鼓、软润饱满`,
    `- 表面完全光滑零纹理，像塑料玩具`,
    `- 颜色是100%纯度的糖果色纯色块，没有渐变没有灰调`,
    `- 200x200尺寸，结构越简单越好`,
    ``,
    `## 升级叙事设计（核心！这决定了图标是否有趣）`,
    ``,
    `你需要根据"${args.chainName}"这个主题，设计出最适合它的升级叙事路径。不同主题应该有不同的升级方式：`,
    ``,
    `常见升级模式（选一种或组合，根据主题灵活运用）：`,
    `a) 物品进化：基础形态逐级跳跃（小道具→中型工具→大型设备→完整工坊）`,
    `b) 制作过程：原料→加工中→半成品→成品→精品→展示品`,
    `c) 规模升级：单个小物件→组合→成套→整个场景/房间`,
    `d) 品类跳跃：同一主题下，每1-2级切换到不同品类的物品，保持新鲜感`,
    ``,
    `关键要求：`,
    `1. 每一级都要有【令人惊喜的形态跳跃】，不能只是加一个小配件`,
    `2. 基础形态本身要变化：1级是扁平小物→3级变成立体中型→5级变成复合大型→最高级可以是完整场景`,
    `3. 体积感必须逐级明显递增：低级小巧轻盈，高级厚重庞大`,
    `4. 相邻级别朝向必须不同`,
    `5. 主体永远占画面70%以上，辅助元素最多1-2个小点缀`,
    ``,
    `## 每级描述必须包含：`,
    `a) 主体物品名称（简洁，如"矮胖的木质小方桌"）`,
    `b) 形态跳跃描述（如"造型从工具架跳跃为带A字桌腿的组合工作台"）`,
    `c) 关键颜色和占比（使用色卡颜色名，注明主色80%+点缀色20%等）`,
    `d) 朝向（向左/向右/正面偏左等）`,
    ``,
    `## 颜色信息`,
    args.palettePrompt?.trim()
      ? [
          "严格根据以下色卡写颜色。所有颜色必须是最纯净、最鲜艳的状态，像乐高积木一样。",
          "当前色卡：",
          args.palettePrompt.trim(),
        ].join("\n")
      : "请根据主题自行补全高饱和度糖果色配色。",
    ``,
    `## 描述中绝对禁止出现的词`,
    `- 禁止写实材质词：木纹、金属光泽、布料质感、皮革、磨砂、大理石等`,
    `- 禁止渲染技法词：光泽、反射、透明、半透明、磨砂、镜面等`,
    `- 禁止复杂细节词：精细雕花、复杂图案、密集装饰、逼真细节等`,
    `- 禁止英文`,
    ``,
    `只输出 JSON，不要解释，不要代码块。`,
    `JSON 格式：{"detailedElements":["..."]}`,
    `detailedElements 必须正好 ${args.itemCount} 个。`,
  ].join("\n");
}

export function buildDetailedPrompt(
  overallTheme: string,
  chainName: string,
  chainKind: string,
  itemCount: number,
  briefElements: string[],
  palettePrompt: string,
) {
  return [
    "你是一位擅长 Merge 游戏图标设计的图标策划师。现在请你为一套 Merge 游戏图标做进一步拆解，用于后续 AI 生图提示词生成。",
    "",
    "## 任务背景",
    `1. 主题及数量`,
    `我需要做一套（${overallTheme}）主题的卡通图标，数量总共有（${itemCount}）个。`,
    `当前链条主题名是（${chainName}），链条类型是（${chainKind}）。`,
    "",
    "2. 当前已有的简略元素描述",
    "如果我提供了各个图标具体的物品描述，你需要基于这些内容，补全为更详细、但仍适合小图标使用的元素描述。",
    "如果没有提供，你需要根据主题自行发挥补全。",
    `（${briefElements.join(" ") || ""}）`,
    "",
    "3. 当前已有的颜色信息",
    "如果我提供了颜色描述，你需要基于这些颜色信息进行梳理和总结。",
    "如果没有提供，你需要根据主题自动推导最有代表性的配色方案。",
    `（${palettePrompt || ""}）`,
    "",
    "## 拆解要求",
    "1. 初级图标使用简单语言描述；随着等级提升，描述逐渐更详细；但图标实际尺寸只有 200x200，且是 Q 版风格，所以不要加入过多细节。",
    "2. 各个图标之间需要有明确的继承关系和升级逻辑，等级感逐渐提升。",
    "3. 每个图标的造型和物品品类必须有明显变化，不能只是简单在上一级上叠加物件。",
    "4. 每个级别的朝向一般需要不同，避免整套图标方向一致而显得单调。",
    "5. 整体需要可爱、有趣、轻松，不能土气、恐怖、诡异或引起不适。",
    "6. 元素部分只描述元素、升级变化、朝向及颜色占比，不写风格、不写渲染技法。",
    `7. 严禁把主题替换成其他题材，必须始终围绕“${overallTheme} / ${chainName}”展开。`,
    "8. 如果输入是中文，则 prompts、detailedElements、colorText、elementText 也必须全部使用中文。",
    "",
    "## 输出规则",
    "1. 只允许输出 JSON，不要输出任何解释。",
    '2. JSON 格式：{"prompts":["..."],"detailedElements":["..."],"colorText":"...","elementText":"..."}',
    `3. prompts 必须正好 ${itemCount} 个，是较简洁的合成物名称或短描述。`,
    `4. detailedElements 必须正好 ${itemCount} 个，是更详细的元素描述。`,
    '5. colorText 字段内容只写“色彩”部分正文，不要重复“色彩”标题。',
    '6. elementText 字段内容只写“元素”部分正文，每行一个编号元素。',
  ].join("\n");
}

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
