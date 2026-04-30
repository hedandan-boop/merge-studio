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

function buildRefinePrompt(prompt: string, level: number): string {
  return [
    `You are refining a merge-game icon to higher visual quality.`,
    `The first input image is the icon to refine. The second input image (if present) is a style/material reference.`,
    ``,
    `Task: Redraw the icon from image 1 with significantly enhanced detail, texture, and material quality while preserving the exact same object, pose, proportions, and composition.`,
    ``,
    `Requirements:`,
    `- Keep the same object identity and silhouette from image 1`,
    `- Enhance surface materials: add realistic material texture (wood grain, metal sheen, fabric weave, glass transparency, etc.)`,
    `- Add subtle lighting: soft ambient occlusion, rim light, gentle specular highlights`,
    `- Improve color richness: deeper shadows, warmer highlights, more color variation within surfaces`,
    `- Maintain the cute, chunky, warm illustrated style (NOT photorealistic)`,
    `- Single centered object on transparent/clean background`,
    `- Square composition, object fills ~80% of frame`,
    `- No text, no numbers, no labels`,
    ``,
    `Original description: ${prompt}`,
    `Level: ${level}`,
    ``,
    `If a style reference (image 2) is provided, match its material rendering quality, texture detail level, and lighting style while keeping the object from image 1.`,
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
    background_mode: "transparent",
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

async function downloadAndSave(url: string, apiKey?: string): Promise<string> {
  const headers: Record<string, string> = {};
  if (url.includes(new URL(IMAGE_SERVICE).hostname)) Object.assign(headers, getDavinciHeaders(apiKey));
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Download failed: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(GENERATED_DIR, { recursive: true });
  const name = `refine_${Date.now()}_${randomUUID().slice(0, 8)}.png`;
  await writeFile(path.join(GENERATED_DIR, name), buf);
  return `/api/generated/${name}`;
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
    if (sourceImageUrl.startsWith("/api/generated/") || sourceImageUrl.startsWith("http")) {
      const fetchUrl = sourceImageUrl.startsWith("http") ? sourceImageUrl : `http://localhost:${process.env.PORT || 3002}${sourceImageUrl}`;
      const res = await fetch(fetchUrl);
      if (!res.ok) return NextResponse.json({ error: "Failed to fetch source image" }, { status: 400 });
      const buf = Buffer.from(await res.arrayBuffer());
      const mime = res.headers.get("content-type") || "image/png";
      sourceDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
    }

    const refDataUrl = await findBestRefImage(theme, prompt);
    const refinePrompt = buildRefinePrompt(prompt, level);

    const count = Math.min(variantCount, 6);
    const results: string[] = [];

    const styleVariations = [
      "Focus on warm, soft material textures with hand-painted feel. Emphasize cozy wood grain and matte surfaces.",
      "Focus on vibrant candy-like glossy materials. Add subtle specular highlights and saturated colors.",
      "Focus on elegant premium materials. Add gold/metal accents, embossed details, and rich depth.",
      "Focus on playful cartoon exaggeration. Rounder shapes, bouncier proportions, bolder outlines.",
      "Focus on natural organic textures. Visible brush strokes, watercolor-like color blending, soft edges.",
      "Focus on clean modern design. Smooth gradients, minimal shadows, crisp geometric shapes.",
    ];

    const tasks = await Promise.all(
      Array.from({ length: count }, (_, i) => {
        const variation = styleVariations[i % styleVariations.length];
        const variedPrompt = refinePrompt + `\n\nStyle direction for this variant: ${variation}\nIMPORTANT: produce a DISTINCT visual interpretation, not a duplicate.`;
        return createRefineTask(variedPrompt, sourceDataUrl, refDataUrl, davinciApiKey);
      }),
    );

    for (const taskId of tasks) {
      try {
        const urls = await pollTask(taskId, davinciApiKey);
        if (urls.length > 0) {
          const localUrl = await downloadAndSave(urls[0], davinciApiKey);
          results.push(localUrl);
        }
      } catch (e) {
        console.error("Refine variant error:", e);
      }
    }

    return NextResponse.json({ variants: results });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
