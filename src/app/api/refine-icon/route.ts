import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const IMAGE_SERVICE = process.env.LOCAL_IMAGE_BASE_URL || "http://davinci.lexinshengwen.com";
const GENERATED_DIR = path.join(process.cwd(), "generated");
const REF_CHAINS_DIR = path.join(process.cwd(), "ref-chains");

type TaskResponse = { task_id?: string; task_ids?: string[] };
type PollImage = { image_url: string; image_role: string };
type PollResult = { status?: string; is_final?: boolean; error_message?: string; images?: PollImage[] };

function getDavinciApiKey(clientKey?: string) {
  const envKey = process.env.DAVINCI_API_KEY?.trim();
  if (envKey && !envKey.includes("...")) return envKey;
  if (clientKey && clientKey.length > 10 && !clientKey.includes("...")) return clientKey;
  return envKey || "";
}

function getDavinciHeaders(apiKey?: string) {
  const headers: Record<string, string> = {};
  const key = getDavinciApiKey(apiKey);
  if (key) headers.Authorization = `Bearer ${key}`;
  return headers;
}

function decodeDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  return { mime: match[1], buffer: Buffer.from(match[2], "base64") };
}

async function findBestRefImage(theme: string, prompt: string): Promise<string | null> {
  try {
    const classFile = path.join(REF_CHAINS_DIR, "classifications.json");
    const raw = await readFile(classFile, "utf-8");
    const classifications = JSON.parse(raw) as Record<string, { categories: string[]; theme: string }>;

    const keywords = [theme, ...prompt.split(/[\s,，。、]+/).filter((w) => w.length >= 2)].map((w) => w.toLowerCase());

    let bestFile = "";
    let bestScore = 0;
    for (const [file, info] of Object.entries(classifications)) {
      let score = 0;
      const fileTheme = (info.theme || "").toLowerCase();
      const cats = info.categories.map((c) => c.toLowerCase()).join(" ");
      for (const kw of keywords) {
        if (fileTheme.includes(kw)) score += 3;
        if (cats.includes(kw)) score += 2;
        if (file.toLowerCase().includes(kw)) score += 1;
      }
      if (score > bestScore) { bestScore = score; bestFile = file; }
    }

    if (bestFile) {
      const imgPath = path.join(REF_CHAINS_DIR, bestFile);
      const buf = await readFile(imgPath);
      const ext = path.extname(bestFile).toLowerCase();
      const mime = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : "image/png";
      return `data:${mime};base64,${buf.toString("base64")}`;
    }
  } catch {}
  return null;
}

const MATERIAL_KEYWORDS: Record<string, string> = {
  "塑料": "亮面塑料质感，塑料与金属部件带有细腻高光，表面光滑圆润",
  "食物": "食物表面柔和过渡，奶油质感细腻，烘焙色泽温暖，糖霜光泽",
  "木制": "木纹简化为色块渐变，木质温润哑光，边缘圆润",
  "金属": "金属部件带有简洁高光，不要过度反射，保持卡通感",
  "纸张": "纸张与书籍部件带有柔和过渡，纸面干净平整",
  "布料": "布料褶皱简化为大色块，柔软蓬松感",
  "绿植": "叶片简化为大色块渐变，茎干圆润，不要过度细节纹理",
  "宝石": "宝石面简洁几何切面，内部带柔和渐变光泽",
  "砖石": "石面简化为大色块，接缝干净利落",
  "半透明": "滚轮纹理细节丰富，半透明集尘盒",
  "生物": "毛发简化为大色块，眼睛圆润有神",
};

function inferMaterial(prompt: string): string {
  const text = prompt.toLowerCase();
  if (/烤箱|冰箱|电器|洗衣|吸尘|风扇|空调|微波|电视|手机|相机|游戏机|玩具|球|运动/.test(text)) return "塑料";
  if (/面包|蛋糕|甜品|饼干|食物|水果|糖|巧克力|奶油|烘焙|料理|饮/.test(text)) return "食物";
  if (/书|本|纸|信|邮|报|杂志|卡片|证|档案/.test(text)) return "纸张";
  if (/花|草|树|叶|植物|盆栽|种子/.test(text)) return "绿植";
  if (/木|柜|桌|椅|架|桶|箱(?!子)/.test(text)) return "木制";
  if (/剑|盾|铁|铜|金|钢|锁|钥匙|工具/.test(text)) return "金属";
  if (/宝石|钻石|水晶|琥珀|翡翠/.test(text)) return "宝石";
  if (/衣|帽|鞋|包|袋|毛|围巾|手套/.test(text)) return "布料";
  if (/砖|石|墙|城堡|塔/.test(text)) return "砖石";
  if (/猫|狗|鱼|鸟|兔|动物|宠物/.test(text)) return "生物";
  return "塑料";
}

function buildRefinePrompt(prompt: string, level: number): string {
  const material = inferMaterial(prompt);
  const materialKw = MATERIAL_KEYWORDS[material] || MATERIAL_KEYWORDS["塑料"];

  return [
    `使用图1主体，参考图2风格，细化图1。`,
    `保证图一造型轮廓配色不变。`,
    ``,
    `等距视角: 1.2，2.5D 游戏 UI 图标，极简矢量插画，`,
    `干净赛璐璐平涂，柔和渐变，${materialKw}，`,
    `圆润顺滑边缘，柔和影棚打光，淡雅阴影，`,
    `色块分界干净，高对比度，焦点清晰，`,
    `最佳画质，极致精细，超高细节，8K画质，线条利落锐利，`,
    `浅色系纯净背景，画面干净无多余元素。`,
    ``,
    `物品描述：${prompt}`,
    `级别：${level}`,
    `材质类型：${material}`,
    ``,
    `重要：不要写实！保持merge游戏卡通风格，表面是大色块平涂+柔和渐变，不要真实纹理。`,
  ].join("\n");
}

async function createRefineTask(
  prompt: string,
  sourceImageDataUrl: string,
  refImageDataUrl: string | null,
  apiKey?: string,
): Promise<string> {
  const fd = new FormData();

  const src = decodeDataUrl(sourceImageDataUrl);
  if (!src) throw new Error("Invalid source image");
  fd.append("images", new Blob([src.buffer], { type: src.mime }), `source.${src.mime.includes("jpeg") ? "jpg" : "png"}`);

  if (refImageDataUrl) {
    const ref = decodeDataUrl(refImageDataUrl);
    if (ref) {
      fd.append("images", new Blob([ref.buffer], { type: ref.mime }), `ref.${ref.mime.includes("jpeg") ? "jpg" : "png"}`);
    }
  }

  fd.set("metadata", JSON.stringify({
    asset_id: "gpt-image-edit-dev1",
    deployment_name: "gpt-image-2",
    prompt,
    size: "1024x1024",
    background_mode: "opaque",
    n: 1,
  }));
  fd.set("is_batch", "false");

  const headers = getDavinciHeaders(apiKey);
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, {
      method: "POST",
      body: fd,
      headers,
      cache: "no-store",
    });
    if (res.status === 429) {
      const txt = await res.text().catch(() => "");
      const waitMatch = txt.match(/(\d+)\s*秒/);
      const waitSec = waitMatch ? Math.min(parseInt(waitMatch[1], 10) + 2, 30) : 12;
      await new Promise((r) => setTimeout(r, waitSec * 1000));
      continue;
    }
    if (!res.ok) throw new Error(`Refine task failed (${res.status}): ${(await res.text().catch(() => "")).slice(0, 200)}`);
    const d = (await res.json()) as TaskResponse;
    return d.task_id || d.task_ids?.[0] || "";
  }
  throw new Error("Refine 提交失败：连续被限流，请稍后再试");
}

async function pollTask(taskId: string, apiKey?: string, timeoutMs = 300000): Promise<string[]> {
  const headers = getDavinciHeaders(apiKey);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await fetch(`${IMAGE_SERVICE}/api/tasks/${taskId}/status`, { headers, cache: "no-store" });
    if (!res.ok) { await new Promise((r) => setTimeout(r, 5000)); continue; }
    const d = (await res.json()) as PollResult;
    if (d.is_final || d.status === "completed" || d.status === "succeeded") {
      const detail = await fetch(`${IMAGE_SERVICE}/api/tasks/${taskId}`, { headers, cache: "no-store" });
      if (!detail.ok) throw new Error("Failed to get result");
      const body = (await detail.json()) as PollResult;
      return (body.images || []).filter((i) => i.image_role === "OUTPUT").map((i) => i.image_url);
    }
    if (d.status === "failed") throw new Error(`Refine failed: ${d.error_message || "unknown"}`);
    await new Promise((r) => setTimeout(r, 5000));
  }
  throw new Error("Refine timeout");
}

async function downloadAndSave(url: string, prefix: string, apiKey?: string): Promise<string> {
  const headers: Record<string, string> = {};
  if (url.includes(new URL(IMAGE_SERVICE).hostname)) Object.assign(headers, getDavinciHeaders(apiKey));
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(GENERATED_DIR, { recursive: true });
  const name = `${prefix}_${Date.now()}_${randomUUID().slice(0, 8)}.png`;
  await writeFile(path.join(GENERATED_DIR, name), buf);
  return `/api/generated/${name}`;
}

async function removeBackground(localPath: string, apiKey?: string): Promise<string | null> {
  try {
    const absPath = path.join(GENERATED_DIR, path.basename(localPath));
    const imgBuf = await readFile(absPath);
    const fd = new FormData();
    const ab = imgBuf.buffer.slice(imgBuf.byteOffset, imgBuf.byteOffset + imgBuf.byteLength) as ArrayBuffer;
    fd.set("images", new Blob([ab], { type: "image/png" }), "input.png");
    fd.set("metadata", JSON.stringify({ asset_id: "remove-bg", parameters: {} }));
    fd.set("is_batch", "false");
    const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, { method: "POST", body: fd, headers: getDavinciHeaders(apiKey), cache: "no-store" });
    if (!res.ok) throw new Error(`remove-bg failed: ${res.status}`);
    const d = (await res.json()) as TaskResponse;
    const taskId = d.task_id || d.task_ids?.[0];
    if (!taskId) throw new Error("No task ID");
    const urls = await pollTask(taskId, apiKey, 120000);
    if (!urls.length) throw new Error("No result");
    return await downloadAndSave(urls[0], `refine-cutout-${taskId}`, apiKey);
  } catch (e) {
    console.warn(`[refine] removeBackground failed: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { sourceImageUrl, prompt, level, theme, davinciApiKey, variantCount = 3 } = body as {
      sourceImageUrl: string;
      prompt: string;
      level: number;
      theme: string;
      davinciApiKey?: string;
      variantCount?: number;
    };

    if (!sourceImageUrl) return NextResponse.json({ error: "Missing sourceImageUrl" }, { status: 400 });

    let sourceDataUrl = sourceImageUrl;
    if (!sourceImageUrl.startsWith("data:")) {
      const fetchUrl = sourceImageUrl.startsWith("http") ? sourceImageUrl : `http://localhost:${process.env.PORT || 3002}${sourceImageUrl}`;
      const res = await fetch(fetchUrl);
      if (!res.ok) return NextResponse.json({ error: `Failed to fetch source image: ${res.status}` }, { status: 400 });
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = res.headers.get("content-type") || "image/png";
      sourceDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
    }

    const refDataUrl = await findBestRefImage(theme, prompt);
    const refinePrompt = buildRefinePrompt(prompt, level);

    const count = Math.min(variantCount, 6);
    const results: string[] = [];

    const styleVariations = [
      "\n风格侧重：更强调塑料玩具感，表面更光滑更圆润，高光更明亮集中。",
      "\n风格侧重：更强调色彩对比，主色更饱和，阴影更暖，整体更鲜亮活泼。",
      "\n风格侧重：更强调简洁概括，减少细节数量，色块更大更干净，线条更利落。",
      "\n风格侧重：更强调体积膨胀感，物体更胖更圆更饱满，转角更圆滑。",
      "\n风格侧重：更强调光影层次，增加一层柔和环境光，底部阴影更柔更淡。",
      "\n风格侧重：更强调材质区分，不同部件之间色块界限更清晰，功能部件更精致。",
    ];

    const tasks = await Promise.all(
      Array.from({ length: count }, (_, i) => {
        const variation = styleVariations[i % styleVariations.length];
        const fullPrompt = refinePrompt + variation + "\n重要：每个方案要有明显的视觉差异，不要重复。";
        const variedPrompt = fullPrompt.length > 3900 ? fullPrompt.slice(0, 3900) : fullPrompt;
        return createRefineTask(variedPrompt, sourceDataUrl, refDataUrl, davinciApiKey);
      }),
    );

    for (const taskId of tasks) {
      try {
        const urls = await pollTask(taskId, davinciApiKey);
        if (urls.length > 0) {
          const originalUrl = await downloadAndSave(urls[0], "refine", davinciApiKey);
          const cutoutUrl = await removeBackground(originalUrl, davinciApiKey);
          results.push(cutoutUrl || originalUrl);
        }
      } catch (e) {
        console.error("Refine variant error:", e);
      }
    }

    return NextResponse.json({ variants: results });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[refine-icon] Error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
