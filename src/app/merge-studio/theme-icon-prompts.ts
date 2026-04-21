export const NANO_PRO_MODEL_LABEL = "DaVinci Nano Pro";
export const FIXED_NANO_REFERENCE_PATH = "ref-images/nanopro-reference.png";
export const THEME_ICON_RESOLUTION_LABEL = "2K";

export function getSheetAspectRatio(iconCount: number) {
  return iconCount > 9 ? "3:2" : "1:1";
}

function buildStyleSourceLine(styleRefCount: number) {
  if (styleRefCount <= 0) return "参考图1的风格";
  const refs = Array.from({ length: styleRefCount }, (_, i) => `图${i + 2}`);
  return `严格遵循参考${refs.join("和")}的艺术风格和升级逻辑`;
}

function buildElementLines(elements: string[]) {
  return elements.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

export function buildThemeIconPrompt(
  theme: string,
  elements: string[],
  extraPrompt?: string,
  styleRefCount = 0,
) {
  const iconCount = elements.length;
  const styleSource = buildStyleSourceLine(styleRefCount);

  return [
    `（第一部分：核心风格与全局要求）`,
    ``,
    `主题：一套（${iconCount}）级的"${theme}"主题生成器合并链图标。`,
    ``,
    `核心艺术风格：`,
    `· 灵感来源：${styleSource}。`,
    `· 造型风格（最高优先级）：`,
    `  - 极度卡通化的3D积木玩具风格，像棉花糖/气球一样膨胀、圆鼓鼓、软润饱满`,
    `  - 所有边缘和转角都是极大的圆弧倒角，没有任何锐角`,
    `  - 表面完全光滑，像塑料玩具一样干净，零纹理`,
    `  - 造型极度概括简化，只保留最核心的外轮廓特征，省略一切内部结构和细节`,
    `  - 整体比例矮胖敦实 (Stubby, Chunky)，宽高比接近1:1`,
    `· 色彩风格（最高优先级）：`,
    `  - 必须使用100%纯度的高饱和糖果色填充，像乐高积木一样鲜艳`,
    `  - 每个色块是完全均匀的纯色，不允许渐变过渡`,
    `  - 统一左上角强定向光源，亮面是同色+白色，暗面是同色加深，绝不加灰`,
    extraPrompt?.trim() ? `  - 色彩方案：${extraPrompt.trim()}` : "",
    `· 升级表现（关键）：`,
    `  - 每一级都必须有令人惊喜的形态跳跃，而不是简单加个小配件`,
    `  - 基础形态应该随等级进化：小物件→中型物件→大型物件→复合结构`,
    `  - 高级别可以从单个物品升级到场景/工坊/套组`,
    `  - 每级的体积感要有明显递增，低级小巧，高级厚重`,
    ``,
    `=== 绝对禁止（Negative Prompt，违反任何一条即作废）===`,
    `  - 禁止任何写实材质纹理（木纹、金属反射、布纹、皮革纹等）`,
    `  - 禁止渐变色、色彩过渡、柔和晕染`,
    `  - 禁止灰调、暗调、脏色、低饱和度、发黄发灰的颜色`,
    `  - 禁止任何滤镜效果、暖色调偏移、复古色调`,
    `  - 禁止黑色描边和轮廓线`,
    `  - 禁止复杂的内部结构线、细小零件、密集装饰`,
    `  - 禁止出现任何中文、英文或数字文字`,
    `  - 背景必须是纯白色 #FFFFFF，不允许有任何偏色、阴影、渐变或氛围光`,
    ``,
    `· 视角：2.5D等轴测视角（斜45度俯视）。`,
    ``,
    `（第二部分：逐级生成内容）`,
    ``,
    `请严格按照以下${iconCount}个等级的描述和顺序生成，每一级都要有惊喜感的形态跳跃：`,
    buildElementLines(elements),
    ``,
    `输出要求：`,
    iconCount > 9
      ? `生成 1 张 3:2 横图，容纳全部图标，整体排版清晰。`
      : `生成 1 张 1:1 正方形 2K 图，采用${iconCount <= 6 ? " 2行3列" : " 9宫格"}版式。`,
    `背景必须是纯白色 #FFFFFF，绝对干净无任何偏色。`,
  ].filter(Boolean).join("\n");
}
