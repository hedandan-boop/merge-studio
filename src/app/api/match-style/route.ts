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
  const qCats = new Set(queryCategories.map((c) => c.toLowerCase()));
  const cCats = chain.categories.map((c) => c.toLowerCase());

  for (const cc of cCats) {
    if (qCats.has(cc)) score += 10;
    const qArr = [...qCats];
    for (const qc of qArr) {
      if (cc.split("_")[0] === qc.split("_")[0]) score += 3;
    }
  }

  const qt = queryTheme.toLowerCase();
  const ct = chain.theme.toLowerCase();
  if (ct.includes(qt) || qt.includes(ct)) score += 15;
  const qtChars = new Set(qt.split(""));
  const ctChars = new Set(ct.split(""));
  let overlap = 0;
  for (const c of qtChars) {
    if (ctChars.has(c)) overlap++;
  }
  if (overlap > 1) score += overlap;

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
    const queryCats = Array.isArray(categories) ? categories : [];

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
