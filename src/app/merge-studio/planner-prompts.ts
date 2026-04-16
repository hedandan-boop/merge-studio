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
    `这是一组Merge玩法的休闲游戏的图标需求，帮我识别总的主题是什么。并识别他们每一个图标是什么，不需要包含颜色信息。`,
    `请严格根据图片内容回答，不要照搬占位词、层级名或默认示例文本。`,
    `请先识别总主题，再按从低级到高级的顺序识别每一个图标。`,
    `如果图片中的元素数量明显不足 ${itemCount} 个，请根据画面里的升级逻辑补齐到 ${itemCount} 个。`,
    `每个元素只写物体本身或简短元素描述，不要写颜色，不要写光效，不要写材质渲染词。`,
    `只输出 JSON，不要解释，不要代码块。`,
    `JSON 格式：{"detectedTheme":"...","elements":["..."]}`,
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
    `1. 主题及数量：我需要用做一套（${args.chainName}）主题的卡通图标，数量总共有（${args.itemCount}）个。`,
    `2. 提示词描述：如果我提供了各个图标具体的物品描述，我会把它写在当前行的括号里，你需要帮我写出详细的提示词。如果没有，括号中是空的，你就自己发挥，帮我写。（${args.briefElements.join(" ") || ""}）。`,
    "3. 提示词复杂度：初级的用简单的语言描述，随着等级的提升，描述越详细。但是需要注意，图标非常小只有200x200，是Q版风格，因此不能有太多细节。",
    "4. 连续与升级：各个图标之间需要有互相继承的逻辑连续性，等级感逐渐提升。逻辑常有以下几种",
    "  1. （物品进化）物品由简单初级到高级，体积由小变大，材质由简单到复杂。例如：家具制造主题，从1块原木，到小木凳子，木质床头柜，到精致的大衣柜。",
    "  2. （制作过程）物品由原料到成品，从初加工到深加工。例如：面包主题，从开始的一勺面粉，到一个面团，到一块面包，到面包切片，到面包放在面包机里，最后是加热完成，整体有符合从原料到完成的生产逻辑。",
    "  3. （叙事发展）当图标数超过5个时，可以通过叙事的方式增加升级感。例如：披萨配送，前5级是从披萨，到装盒，到披萨配上可乐。后面的6级开始叙事，逐渐由披萨外卖箱，到送披萨的小三轮车，送披萨的摩托，汽车。表现送外披萨的设备越来越高级，规模越来越大。",
    "5. 差异性：",
    "  1. a.造型-每个图标的造型和物品的品类需要有变化，不能过于相似，不能简单的在上一个图标上增加物品。",
    "  2. b.朝向-每个级别的图标的朝向一般都不同。",
    "6. 趣味性：设计的图标需要可爱，有趣，不能有太土太恐怖，引人不适的内容。",
    "7. 颜色：以下是当前选中的色卡信息。",
    args.palettePrompt?.trim()
      ? [
          "你必须严格根据这组当前色卡来写每个等级提示词中的颜色信息，不要忽略，不要替换成别的颜色。",
          "当前色卡如下：",
          args.palettePrompt.trim(),
        ].join("\n")
      : "当前没有提供色卡信息，你需要根据主题自行补全合理的颜色信息。",
    "8. 回答规则：只描述元素，朝向及颜色占比，不用写风格。不要有其他的信息。",
    "9. 如果输入内容是中文，则 detailedElements 必须全部使用中文，不允许输出英文。",
    "只输出 JSON，不要解释，不要代码块。",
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
