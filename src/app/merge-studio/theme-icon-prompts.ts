export const NANO_PRO_MODEL_LABEL = "DaVinci Nano Pro";
export const FIXED_NANO_REFERENCE_PATH = "ref-images/nanopro-reference.png";
export const THEME_ICON_RESOLUTION_LABEL = "2K";

export function getSheetAspectRatio(iconCount: number) {
  return iconCount > 9 ? "3:2" : "1:1";
}

function buildStyleSourceLine(styleRefCount: number) {
  if (styleRefCount <= 0) return "严格参考图1的造型风格和渲染质感";
  const refs = Array.from({ length: styleRefCount }, (_, i) => {
    const n = i + 2;
    return `参考图${n}`;
  });
  return `严格参考图1的造型风格和渲染质感，并严格遵循${refs.join("和")}的升级思路、造型变化和元素摆放构图`;
}

function buildElementLines(elements: string[]) {
  return elements.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

const FIXED_POSITIVE_STYLE = [
  "casual mobile game asset, merge game icon, warm cartoon style like high-quality mobile game icons",
  "造型：solid chunky compact form, simple bold silhouette, 造型敦实饱满，轮廓简洁有力，一眼能看清是什么物品",
  "结构：主体是一个完整的实心块状物体，没有镂空没有穿透，所有部件紧密连接成一个整体",
  "表面：warm smooth finish, clean color areas with soft warm shading at edges",
  "光影：warm golden lighting, warm highlights, warm brown shadows, cozy cheerful mood",
  "色彩：vibrant warm saturated colors, clean distinct color blocks, warm harmonious palette",
  "构图：每级只有一个紧凑主体占据画面中心80%以上，视觉重心稳定居中，主次分明",
  "视角：isometric view, 2.5D等轴测斜45度俯视",
  "背景：isolated on clean warm white background",
].join("\n");

const FIXED_NEGATIVE_PROMPT = [
  "=== Negative Prompt ===",
  "low quality, low resolution, blurry, pixelated, noisy, grainy, artifact, bad rendering, jagged edges,",
  "realistic, photorealistic, hyperrealistic, gritty, dark style, gloomy, vintage, sepia, grayscale, monochromatic,",
  "3D render, CG render, CAD model, Blender, Maya, Unreal Engine, Unity,",
  "plastic shiny, metallic sheen, chrome, mirror reflection, sharp specular highlights, glossy,",
  "rubber, silicone, latex, inflatable, balloon-like, clay, claymation, plasticine, play-doh, polymer clay,",
  "cool lighting, cold colors, gray shadows, blue shadows, neutral lighting,",
  "visible brushstrokes, painterly, watercolor, oil painting,",
  "openwork, filigree, lattice, cutout, hollow, perforated, lace, intricate patterns, delicate details,",
  "sketch, drawing, flat illustration, anime, manga, comic book,",
  "worn, aged, dirty, dusty, rusty, damaged, broken, cracked, scratches, rough texture,",
  "realistic wood grain, realistic fabric wrinkles, realistic metal, leather grain,",
  "scattered objects, loose items, multiple separate items in one cell, cluttered composition,",
  "harsh shadows, deep shadows, overexposed, underexposed, flat lighting,",
  "busy background, cluttered background, complex background, dark background,",
  "text, watermark, signature, logo, frame, border,",
  "illogical progression, random parts, disjointed elements, incoherent assembly,",
  "unrelated additions, abrupt change, nonsensical combination, fragmented item,",
  "loose arrangement, overlapping without purpose, clunky design, awkward shape,",
  "excessive details, shapeless, generic design, repetitive elements, unidentifiable object,",
  "thin legs, thin supports, spindly, elongated proportions, realistic proportions",
].join("\n");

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
    `主题：一套（${iconCount}）级的"${theme}"主题 merge game 合并链图标。`,
    ``,
    `核心艺术风格：`,
    `· 灵感来源：${styleSource}`,
    `· ${FIXED_POSITIVE_STYLE}`,
    extraPrompt?.trim() ? `· 色彩方案（必须严格遵循，色号和饱和度不可偏离）：\n${extraPrompt.trim()}` : "",
    ``,
    `· 升级设计原则（参考标准合成物的设计规律）：`,
    `  - 每级只有一个紧凑主体，附属元素必须嵌入/融合在主体结构上，绝不能散落摆放`,
    `  - 体积逐级递增：1级小巧扁平 → 中级立体饱满 → 高级厚重庞大`,
    `  - 结构演化路径：简单零件 → 带支架/桌腿的独立物品 → 带抽屉/功能区的复合结构`,
    `  - 高级别通过主体本身变大变复杂来升级（加抽屉、加背板、加功能区），不是旁边摆更多东西`,
    `  - 相邻级别朝向不同`,
    `  - 每级造型必须高度概括简化，像积木一样利落规整`,
    `  - 每级颜色必须严格使用色卡中指定的色号和饱和度，不可自行降低饱和度或偏灰偏暗`,
    ``,
    FIXED_NEGATIVE_PROMPT,
    ``,
    `（第二部分：逐级生成内容）`,
    ``,
    `请严格按照以下${iconCount}个等级的描述和顺序生成。每个格子里只能有一个主体物品，绝对不能出现两个独立物品并排：`,
    buildElementLines(elements),
    ``,
    `输出要求：`,
    iconCount > 9
      ? `生成 1 张 3:2 横图，容纳全部图标，整体排版清晰。`
      : `生成 1 张 1:1 正方形 2K 图，采用${iconCount <= 6 ? " 2行3列" : " 9宫格"}版式。`,
    `背景纯白色 #FFFFFF。`,
  ].filter(Boolean).join("\n");
}
