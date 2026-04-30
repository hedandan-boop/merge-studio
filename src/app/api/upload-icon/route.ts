import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

type TaskResponse = {
  task_id?: string;
  task_ids?: string[];
};
type PollImage = { image_url: string };
type PollResult = { status?: string; images?: PollImage[] };

const IMAGE_SERVICE = process.env.LOCAL_IMAGE_BASE_URL || "http://davinci.lexinshengwen.com";
const GENERATED_DIR = path.join(process.cwd(), "generated");

function getDavinciApiKey(apiKey?: string) {
  const envKey = process.env.DAVINCI_API_KEY?.trim();
  if (envKey && !envKey.includes("...")) return envKey;
  const clientKey = apiKey?.trim();
  if (clientKey && !clientKey.includes("...")) return clientKey;
  return null;
}

function getDavinciHeaders(apiKey?: string) {
  const headers: Record<string, string> = {};
  const key = getDavinciApiKey(apiKey);
  if (key) {
    headers.Authorization = `Bearer ${key}`;
    return headers;
  }
  const cookie = process.env.DAVINCI_COOKIE?.trim() || "";
  if (cookie) headers.Cookie = cookie;
  return headers;
}

async function pollTask(taskId: string, apiKey?: string, timeoutMs = 120000): Promise<string[]> {
  const headers = getDavinciHeaders(apiKey);
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 3000));
    const res = await fetch(`${IMAGE_SERVICE}/api/get-task?task_id=${taskId}`, { headers, cache: "no-store" });
    if (!res.ok) continue;
    const d = (await res.json()) as PollResult;
    if (d.status === "completed" && d.images?.length) {
      return d.images.map((img) => img.image_url);
    }
    if (d.status === "failed") throw new Error("抠图任务失败");
  }
  throw new Error("抠图超时");
}

async function downloadAndSave(url: string, prefix: string, apiKey?: string) {
  const headers: Record<string, string> = {};
  if (url.includes(new URL(IMAGE_SERVICE).hostname)) {
    Object.assign(headers, getDavinciHeaders(apiKey));
  }
  const res = await fetch(url, { headers, cache: "no-store" });
  if (!res.ok) throw new Error(`下载失败: ${res.status}`);
  const buf = Buffer.from(await res.arrayBuffer());
  await mkdir(GENERATED_DIR, { recursive: true });
  const filename = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`;
  await writeFile(path.join(GENERATED_DIR, filename), buf);
  return `/api/generated/${filename}`;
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

    const headers = getDavinciHeaders(apiKey);
    const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, { method: "POST", body: fd, headers, cache: "no-store" });
    if (!res.ok) throw new Error(`抠图任务提交失败: ${res.status}`);
    const d = (await res.json()) as TaskResponse;
    const taskId = d.task_id || d.task_ids?.[0];
    if (!taskId) throw new Error("未获取到抠图任务 ID");

    const urls = await pollTask(taskId, apiKey);
    if (!urls.length) throw new Error("抠图未返回图片");

    return await downloadAndSave(urls[0], `cutout-upload-${taskId}`, apiKey);
  } catch (err) {
    console.warn(`[upload-icon] 抠图失败: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

function hasTransparentBackground(buf: Buffer): boolean {
  if (buf[0] !== 0x89 || buf[1] !== 0x50) return false;
  let offset = 8;
  while (offset < buf.length - 8) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString("ascii", offset + 4, offset + 8);
    if (type === "IHDR") {
      const colorType = buf[offset + 8 + 9];
      return colorType === 4 || colorType === 6;
    }
    offset += 12 + len;
  }
  return false;
}

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("image") as File | null;
    const apiKey = formData.get("davinciApiKey") as string | null;
    if (!file) return NextResponse.json({ error: "未上传图片" }, { status: 400 });

    await mkdir(GENERATED_DIR, { recursive: true });

    const arrayBuf = await file.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    const filename = `upload-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.png`;
    const filePath = path.join(GENERATED_DIR, filename);
    await writeFile(filePath, buf);
    const originalUrl = `/api/generated/${filename}`;

    const isTransparent = hasTransparentBackground(buf);
    let finalUrl = originalUrl;

    if (!isTransparent) {
      const cutoutUrl = await removeBackground(originalUrl, apiKey ?? undefined);
      if (cutoutUrl) finalUrl = cutoutUrl;
    }

    return NextResponse.json({ url: finalUrl, original: originalUrl, cutout: !isTransparent });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "上传失败" },
      { status: 500 },
    );
  }
}
