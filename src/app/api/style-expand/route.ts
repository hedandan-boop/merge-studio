import { NextRequest } from "next/server";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type TaskResponse = {
  success?: boolean;
  task_id?: string;
  task_ids?: string[];
};
type PollImage = { image_url: string; image_role?: string };
type PollResult = { status?: string; error_message?: string; images?: PollImage[] };

const IMAGE_SERVICE = process.env.LOCAL_IMAGE_BASE_URL || "http://davinci.lexinshengwen.com";
const GENERATED_DIR = path.join(process.cwd(), "generated");

function getDavinciHeaders(davinciApiKey?: string) {
  const headers: Record<string, string> = {};
  const envKey = process.env.DAVINCI_API_KEY?.trim();
  const clientKey = davinciApiKey?.trim();
  const key = (clientKey && !clientKey.includes("..."))
    ? clientKey
    : (envKey && !envKey.includes("...")) ? envKey : undefined;
  if (key) {
    headers.Authorization = `Bearer ${key}`;
    return headers;
  }
  const cookie = process.env.DAVINCI_COOKIE?.trim() || "";
  if (cookie) headers.Cookie = cookie;
  return headers;
}

function decodeDataUrl(dataUrl: string) {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!match) return null;
  const [, mime, base64] = match;
  const ext = mime.includes("jpeg") ? "jpg" : mime.includes("webp") ? "webp" : "png";
  return { buffer: Buffer.from(base64, "base64"), mime, filename: `ref-icon.${ext}` };
}

function buildStyleExpandPrompt(count: number) {
  const cols = count <= 3 ? count : 3;
  const rows = Math.ceil(count / cols);

  const cellDescriptions: string[] = [];
  for (let i = 1; i <= count; i++) {
    const simplifyLevel = Math.round((i / count) * 100);
    const thickness = i <= 2 ? "略微加厚" : i <= 4 ? "明显加厚" : "极度圆润膨胀";
    const detail = i <= 2 ? "保留大部分细节，小幅简化" : i <= 4 ? "归纳为大色块，细小结构合并" : "极度简化成胖乎乎的团子感";
    cellDescriptions.push(`格子${i}：图1的卡通化版本（简化程度${simplifyLevel}%），${thickness}边缘，${detail}`);
  }

  return [
    `任务：将图1这个物品画成${count}个不同卡通化程度的版本，从略微卡通到极度Q版。`,
    ``,
    `核心规则：`,
    `- 每个格子里画的都是图1这同一个物品，只是卡通化/简化的程度不同`,
    `- 每个格子里严格只有1个物品，绝对不能出现2个或更多物品`,
    `- 所有版本保持图1的核心识别特征（形状/主要颜色/关键部件），不能变成完全不同的东西`,
    ``,
    `风格：2.5D Q版卡通渲染，无边缘线，斜45度等距视角，左上角柔和光源。`,
    ``,
    `${rows}行${cols}列网格，共${count}个格子，从左到右从上到下：`,
    cellDescriptions.join("\n"),
    `${rows * cols > count ? `剩余${rows * cols - count}个格子留白。` : ""}`,
    ``,
    `生成1张1:1正方形2K图，白色背景，格子之间有明显间隔。`,
    `每个格子=1个物品，绝不能在一个格子里画多个物品！`,
    `图中不能出现任何文字、字母或数字。`,
  ].join("\n");
}

async function createTask(
  prompt: string,
  refBuffer: Buffer,
  refMime: string,
  refFilename: string,
  davinciApiKey?: string,
) {
  const ab = refBuffer.buffer.slice(refBuffer.byteOffset, refBuffer.byteOffset + refBuffer.byteLength) as ArrayBuffer;
  const fd = new FormData();
  fd.set("images", new Blob([ab], { type: refMime }), refFilename);
  fd.set("metadata", JSON.stringify({ asset_id: "nano-pro", prompt, aspect_ratio: "1:1", resolution: "2K" }));

  const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, {
    method: "POST",
    body: fd,
    headers: getDavinciHeaders(davinciApiKey),
    cache: "no-store",
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw new Error(`提交 Nano-Pro 任务失败 (${res.status}): ${txt.slice(0, 200)}`);
  }
  const d = (await res.json()) as TaskResponse;
  const taskId = d.task_id || d.task_ids?.[0];
  if (!taskId) throw new Error("未获取到任务 ID");
  return taskId;
}

type ProgressCb = (percent: number, label: string) => void;

async function pollTask(taskId: string, davinciApiKey?: string, onProgress?: ProgressCb, pMin = 0, pMax = 100): Promise<string[]> {
  const headers = getDavinciHeaders(davinciApiKey);
  const start = Date.now();
  const interval = 3000;
  const timeout = 300000;
  const maxPolls = Math.floor(timeout / interval);
  let count = 0;

  while (Date.now() - start < timeout) {
    const res = await fetch(`${IMAGE_SERVICE}/api/tasks/${taskId}`, { headers, cache: "no-store" });
    if (!res.ok) throw new Error(`查询任务状态失败: ${res.status}`);
    const d = (await res.json()) as PollResult;
    count++;
    if (onProgress) {
      const ratio = Math.min(count / maxPolls, 0.95);
      onProgress(Math.round(pMin + (pMax - pMin) * ratio), "Nano-Pro 生图中…");
    }
    if (d.status === "completed") {
      return (d.images ?? []).filter((img) => img.image_role === "OUTPUT").map((img) => img.image_url);
    }
    if (d.status === "failed" || d.status === "error") {
      throw new Error(d.error_message || "生图失败");
    }
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error("生图超时");
}

async function downloadAndSave(url: string, prefix: string, davinciApiKey?: string) {
  const headers: Record<string, string> = {};
  if (url.includes(new URL(IMAGE_SERVICE).hostname)) {
    Object.assign(headers, getDavinciHeaders(davinciApiKey));
  }
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) throw new Error(`下载图片失败: ${res.status}`);
  const ct = res.headers.get("content-type") || "image/png";
  const ext = ct.includes("jpeg") || ct.includes("jpg") ? ".jpg" : ct.includes("webp") ? ".webp" : ".png";
  const bytes = Buffer.from(await res.arrayBuffer());
  await mkdir(GENERATED_DIR, { recursive: true });
  const filename = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}${ext}`;
  await writeFile(path.join(GENERATED_DIR, filename), bytes);
  return `/api/generated/${filename}`;
}

async function removeBackground(localPath: string, davinciApiKey?: string): Promise<string | null> {
  try {
    const absPath = path.join(GENERATED_DIR, path.basename(localPath));
    const imgBuf = await readFile(absPath);
    const ab = imgBuf.buffer.slice(imgBuf.byteOffset, imgBuf.byteOffset + imgBuf.byteLength) as ArrayBuffer;
    const fd = new FormData();
    fd.set("images", new Blob([ab], { type: "image/png" }), "input.png");
    fd.set("metadata", JSON.stringify({ asset_id: "remove-bg", parameters: {} }));
    fd.set("is_batch", "false");
    const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, {
      method: "POST", body: fd, headers: getDavinciHeaders(davinciApiKey), cache: "no-store",
    });
    if (!res.ok) throw new Error(`抠图任务提交失败: ${res.status}`);
    const d = (await res.json()) as TaskResponse;
    const taskId = d.task_id || d.task_ids?.[0];
    if (!taskId) throw new Error("未获取到抠图任务 ID");
    const urls = await pollTask(taskId, davinciApiKey, undefined, 0, 100);
    if (!urls.length) throw new Error("抠图未返回图片");
    return await downloadAndSave(urls[0], `cutout-${taskId}`, davinciApiKey);
  } catch (err) {
    console.warn(`[removeBackground] 抠图失败: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

export async function POST(req: NextRequest) {
  const encoder = new TextEncoder();
  const body = await req.json().catch(() => null);
  if (!body) {
    return new Response(JSON.stringify({ error: "无效请求" }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  const { imageDataUrl, count = 6, davinciApiKey } = body as {
    imageDataUrl?: string;
    count?: number;
    davinciApiKey?: string;
  };

  if (!imageDataUrl) {
    return new Response(JSON.stringify({ error: "缺少图标图片" }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  const ref = decodeDataUrl(imageDataUrl);
  if (!ref) {
    return new Response(JSON.stringify({ error: "图片格式无效" }), { status: 400, headers: { "Content-Type": "application/json" } });
  }

  const iconCount = Math.max(1, Math.min(9, Math.round(count)));
  const prompt = buildStyleExpandPrompt(iconCount);

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch { closed = true; }
      };

      try {
        send("progress", { percent: 5, label: "准备延展风格…" });

        const taskId = await createTask(prompt, ref.buffer, ref.mime, ref.filename, davinciApiKey);
        send("progress", { percent: 15, label: "Nano-Pro 生图中…" });

        const urls = await pollTask(taskId, davinciApiKey, (p, label) => {
          send("progress", { percent: Math.round(15 + p * 0.5), label });
        }, 0, 100);
        if (!urls.length) throw new Error("未返回图片");

        send("progress", { percent: 70, label: "下载保存原图…" });
        const original = await downloadAndSave(urls[0], `style-${taskId}`, davinciApiKey);

        send("progress", { percent: 80, label: "智能抠图中…" });
        const cutout = await removeBackground(original, davinciApiKey);

        send("progress", { percent: 95, label: "处理完成" });
        send("result", {
          imageUrls: [original],
          cutoutUrls: cutout ? [cutout] : [],
          count: iconCount,
        });
        send("progress", { percent: 100, label: "完成" });
        send("done", {});
      } catch (error) {
        const message = error instanceof Error ? error.message : "延展风格失败";
        console.error(`[style-expand] 出错: ${message}`);
        send("error", { message });
      } finally {
        if (!closed) { try { controller.close(); } catch { /* */ } }
        closed = true;
      }
    },
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", Connection: "keep-alive" },
  });
}
