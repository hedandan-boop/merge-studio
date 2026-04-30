import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

type ChainClassification = {
  categories: string[];
  theme: string;
};

type ClassificationData = Record<string, ChainClassification>;

const REF_CHAINS_DIR = path.join(process.cwd(), "ref-chains");

let classificationCache: ClassificationData | null = null;

const THEME_TO_CATEGORIES: Record<string, string[]> = {
  "面包": ["食物_烘焙甜品", "食物_料理烹饪"],
  "烤箱": ["食物_烘焙甜品", "食物_料理烹饪", "家电_厨房电器"],
  "蛋糕": ["食物_烘焙甜品"],
  "甜品": ["食物_烘焙甜品"],
  "咖啡": ["食物_饮品茶酒"],
  "饮料": ["食物_饮品茶酒"],
  "花": ["自然_花卉植物"],
  "植物": ["自然_花卉植物"],
  "宠物": ["自然_动物宠物"],
  "动物": ["自然_动物宠物"],
  "猫": ["自然_动物宠物"],
  "狗": ["自然_动物宠物"],
  "鱼": ["自然_动物宠物", "食物_食材原料"],
  "宝石": ["自然_矿石宝石"],
  "矿石": ["自然_矿石宝石"],
  "家具": ["家具_桌椅柜架"],
  "桌": ["家具_桌椅柜架"],
  "椅": ["家具_桌椅柜架"],
  "灯": ["家具_灯具装饰"],
  "衣": ["服饰_衣帽鞋包"],
  "帽": ["服饰_衣帽鞋包"],
  "鞋": ["服饰_衣帽鞋包"],
  "车": ["交通_车辆"],
  "船": ["交通_船舶飞行"],
  "飞": ["交通_船舶飞行"],
  "乐器": ["娱乐_乐器音乐"],
  "音乐": ["娱乐_乐器音乐"],
  "运动": ["娱乐_运动健身"],
  "玩具": ["娱乐_玩具游戏"],
  "游戏": ["娱乐_玩具游戏"],
  "书": ["生活_书籍文具"],
  "文具": ["生活_书籍文具", "工具_绘画文具"],
  "画": ["工具_绘画文具", "娱乐_摄影艺术"],
  "工具": ["工具_五金维修"],
  "圣诞": ["节日_圣诞万圣"],
  "万圣": ["节日_圣诞万圣"],
  "派对": ["节日_派对庆典"],
  "情人": ["节日_派对庆典"],
  "露营": ["生活_旅行露营"],
  "旅行": ["生活_旅行露营"],
  "建筑": ["建筑_房屋建筑"],
  "花园": ["建筑_花园景观"],
  "商铺": ["建筑_商铺设施"],
  "烹饪": ["食物_料理烹饪"],
  "厨": ["食物_料理烹饪"],
  "料理": ["食物_料理烹饪"],
  "水果": ["食物_食材原料"],
  "食材": ["食物_食材原料"],
};

function inferCategories(theme: string): string[] {
  const cats: string[] = [];
  for (const [keyword, catList] of Object.entries(THEME_TO_CATEGORIES)) {
    if (theme.includes(keyword)) {
      for (const c of catList) { if (!cats.includes(c)) cats.push(c); }
    }
  }
  return cats;
}

async function loadClassification(): Promise<ClassificationData> {
  if (classificationCache) return classificationCache;
  const raw = await readFile(path.join(REF_CHAINS_DIR, "classification.json"), "utf-8");
  classificationCache = JSON.parse(raw) as ClassificationData;
  return classificationCache;
}

function scoreMatch(
  queryCategories: string[],
  queryTheme: string,
  chain: ChainClassification,
): number {
  let score = 0;
  const qCatsArr = queryCategories.map((c) => c.toLowerCase());
  const qCats = { has: (v: string) => qCatsArr.includes(v), arr: qCatsArr };
  const cCats = chain.categories.map((c) => c.toLowerCase());

  for (const cc of cCats) {
    if (qCats.has(cc)) score += 10;
    for (const qc of qCats.arr) {
      const ccGroup = cc.split("_")[0];
      const qcGroup = qc.split("_")[0];
      if (ccGroup && qcGroup && ccGroup === qcGroup && cc !== qc) score += 3;
    }
  }

  const qt = queryTheme.toLowerCase();
  const ct = chain.theme.toLowerCase();
  if (qt.length >= 2 && ct.length >= 2) {
    if (ct === qt) {
      score += 20;
    } else if (ct.includes(qt) || qt.includes(ct)) {
      score += 12;
    }
  }

  return score;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { theme, categories, count = 3 } = body as {
      theme?: string;
      categories?: string[];
      count?: number;
    };

    if (!theme) {
      return NextResponse.json({ error: "缺少主题名" }, { status: 400 });
    }

    const data = await loadClassification();
    const queryTheme = theme.trim();
    const explicitCats = Array.isArray(categories) ? categories : [];
    const inferredCats = inferCategories(queryTheme);
    const combined = [...explicitCats, ...inferredCats];
    const queryCats = combined.filter((v, i) => combined.indexOf(v) === i);

    const scored = Object.entries(data).map(([filename, info]) => ({
      filename,
      ...info,
      score: scoreMatch(queryCats, queryTheme, info),
    }));

    scored.sort((a, b) => b.score - a.score);

    const topN = Math.min(count, 3);
    const results = scored.slice(0, topN);

    const matches = [];
    for (const r of results) {
      if (r.score <= 0) continue;
      const imgPath = path.join(REF_CHAINS_DIR, r.filename);
      try {
        const buf = await readFile(imgPath);
        const b64 = buf.toString("base64");
        const dataUrl = `data:image/png;base64,${b64}`;
        matches.push({
          filename: r.filename,
          theme: r.theme,
          categories: r.categories,
          score: r.score,
          dataUrl,
        });
      } catch {
        // skip missing files
      }
    }

    return NextResponse.json({ matches });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "匹配失败" },
      { status: 500 },
    );
  }
}
