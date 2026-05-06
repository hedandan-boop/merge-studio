export const NANO_PRO_MODEL_LABEL = "DaVinci Nano Pro";
export const FIXED_NANO_REFERENCE_PATH = "ref-images/nanopro-reference.png";
export const THEME_ICON_RESOLUTION_LABEL = "2K";

export function getSheetAspectRatio(iconCount: number) {
  if (iconCount <= 9) return "1:1";
  if (iconCount <= 12) return "3:2";
  return "3:2";
}

export function getGridLayout(iconCount: number): { cols: number; rows: number } {
  if (iconCount <= 3) return { cols: iconCount, rows: 1 };
  if (iconCount <= 6) return { cols: 3, rows: 2 };
  if (iconCount <= 9) return { cols: 3, rows: 3 };
  if (iconCount <= 12) return { cols: 4, rows: 3 };
  return { cols: 5, rows: 3 };
}

function buildStyleSourceLine(styleRefCount: number) {
  if (styleRefCount <= 0) return "严格参考图1的造型风格和渲染质感";
  const refNums = Array.from({ length: styleRefCount }, (_, i) => `参考图${i + 2}`);
  return [
    `严格参考图1的造型风格和渲染质感。`,
    `${refNums.join("、")}是从标准合成物库中匹配的优秀范例，请从中提取：`,
    `① 造型风格：物品的简化程度、圆角/方角处理、体积感表现`,
    `② 配色规律：颜色搭配方式、主色辅色点缀色的使用比例`,
    `③ 升级逻辑：如何通过变大/加部件/换色来体现升级感`,
  ].join("\n");
}

function buildElementLines(elements: string[]) {
  return elements.map((item, index) => `${index + 1}. ${item}`).join("\n");
}

const FIXED_POSITIVE_STYLE = [
  "casual mobile game merge icon, warm cartoon illustrated style",
  "造型：圆润饱满膨胀感，所有转角大圆角，整体胖嘟嘟敦实，宽度≥高度",
  "比例：宽高比接近1:1的矮胖正方体感(横向偏扁)，禁止细长/瘦高/竖长方形",
  "表面：光滑干净大色块，功能部件(按钮/旋钮)最多3个且大小有主次，禁止密集重复按钮/格纹/装饰纹路",
  "光影：统一左上方暖金色光源，柔和高光+暖色阴影",
  "色彩：高饱和鲜亮，辅色按区域集中使用（整块门/底座/把手），不零散撒点",
  "视角：全链统一同一个isometric 2.5D等轴测视角，不可在级别间切换视角",
  "背景：isolated on clean warm white background",
  "absolutely no text, no letters, no numbers, no words anywhere in the image",
  "CRITICAL: Each grid cell must contain EXACTLY ONE single cohesive object. Never draw multiple separate small items in one cell. Higher levels should be ONE bigger/fancier item, not many small items scattered around.",
].join("\n");

const FIXED_NEGATIVE_PROMPT = [
  "=== Negative Prompt ===",
  "realistic, photorealistic, 3D render, CG render,",
  "rust, rusty, weathered, worn, aged, patina, scratched surface,",
  "grid pattern, checkered, plaid, stripe pattern, decorative pattern, floral pattern, lace, wire mesh, wire grid, grill grate, metal grid, lattice pattern,",
  "realistic texture, wood grain, metal brushed, fabric weave, brick pattern, ancient kiln, clay oven, stone furnace, rustic stove,",
  "thin, skinny, elongated, tall, realistic proportions, angular, sharp edges, portrait orientation, vertical rectangle,",
  "many buttons, repeated buttons, dense knobs, excessive controls, button array, too many dials,",
  "scattered accent colors, random color spots, confetti-like color distribution,",
  "text, letters, numbers, words, labels, watermark, hex codes, typography, font, caption, title, subtitle, sign, logo text, name tag, price tag, any written characters, English text, Chinese text, Japanese text, any language text,",
  "off-theme elements, magic wand, crystal ball, fantasy elements in non-fantasy themes,",
  "blue food, green food, gray food, unappetizing food colors,",
  "cool lighting, cold colors, gray shadows, desaturated, muddy colors, dark background,",
  "multiple separate objects in one cell, scattered small items, collection of items, group of objects, array of objects, set of objects in one grid space",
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
    `=== 铁律（违反任何一条即为失败，必须最优先遵守）===`,
    `❶ 每个物品宽高比≈1:1矮胖正方体(宽度≥高度的80%)，绝禁细长/瘦高/竖长方形`,
    `❷ 每格只画1个紧凑主体，绝禁一格内多个独立物品`,
    `❸ 高级(7+)最多2个组合元素，极特殊3个，绝禁碎花/零散小物件堆积`,
    `❹ 相邻两级造型必须一眼可区分，绝禁雷同复刻`,
    `❺ 全链统一同一个视角，绝禁级别间视角跳动`,
    `❻ 装饰/功能部件(按钮/旋钮/把手)全物品总共最多3个且大小有主次之分，绝禁密密麻麻的重复按钮`,
    `❼ 高级跳跃要"近跳"：始终是该物品本身或直接接触该物品的东西，绝禁跳到店铺/推车/展架/场景级别`,
    `❽ 画面中绝对不能出现任何文字/字母/数字/符号/标签/名称，纯图形无文字`,
    `❾ 复杂度严格递增：每级必须比上一级更大更复杂，绝禁高级反而比中级简单/降级`,
    `❿ 表面干净概括：物品表面是光滑大色块，绝禁网格/格栅/铁丝网/碎花/密集纹理`,
    `===`,
    ``,
    `主题：一套（${iconCount}）级的"${theme}"主题 merge game 合并链图标。`,
    ``,
    `核心艺术风格：`,
    `· 灵感来源：${styleSource}`,
    `· ${FIXED_POSITIVE_STYLE}`,
    extraPrompt?.trim() ? `· 色彩方案：\n${extraPrompt.trim()}\n  辅色按区域集中使用，不零散撒点。食物冷色只用于容器/包装。` : "",
    ``,
    `升级节奏：低级(1-3)简单单体 → 中级(4-${Math.min(iconCount, 7)})物品变大+承载物(最多2元素) → 高级(${Math.min(iconCount, 7) + 1}+)造型张力(通常2元素)`,
    `所有级别紧扣"${theme}"，禁止偏题/魔法/奇幻`,
    ``,
    FIXED_NEGATIVE_PROMPT,
    ``,
    `（第二部分：逐级生成内容）`,
    ``,
    `请严格按照以下${iconCount}个等级的描述和顺序生成。每个格子里只能有一个主体物品，绝对不能出现两个独立物品并排：`,
    buildElementLines(elements),
    ``,
    `输出要求：`,
    (() => {
      const g = getGridLayout(iconCount);
      const ratio = getSheetAspectRatio(iconCount);
      const shape = ratio === "1:1" ? "正方形" : "3:2横向";
      return `生成 1 张 ${shape} 2K 图，严格采用 ${g.rows}行${g.cols}列 的网格版式，共${g.rows * g.cols}个等大格子，从左到右、从上到下依次填入第1级到第${iconCount}级。${g.rows * g.cols > iconCount ? `最后${g.rows * g.cols - iconCount}个格子留白。` : ""}每个格子大小完全相同，物品居中放置，格子之间留有明显间隔。`;
    })(),
    `背景纯白色。绝对不要在图中出现任何文字、数字、字母或色号。`,
    `极重要：每个格子里只能出现一个完整的物品主体！如果描述里提到"旁边""搭配""配上"等附属物，必须把它融合成主体的一部分（比如"面包旁放草莓"应画成"顶部嵌着草莓的面包"），绝不能画成两个分离的独立物品。`,
  ].filter(Boolean).join("\n");
}
