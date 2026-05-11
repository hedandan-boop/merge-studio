import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import { readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { getOpenAICompatibleClient, getGeminiModel } from "@/lib/openai-client";

const IMAGE_SERVICE = process.env.LOCAL_IMAGE_BASE_URL || "http://davinci.lexinshengwen.com";
const GENERATED_DIR = path.join(process.cwd(), "generated");
const REF_CHAINS_DIR = path.join(process.cwd(), "ref-chains");

type TaskResponse = { task_id?: string; task_ids?: string[] };
type PollImage = { image_url: string; image_role: string };
type PollResult = { status?: string; is_final?: boolean; error_message?: string; images?: PollImage[] };

function getDavinciApiKey(clientKey?: string) {
  if (clientKey && clientKey.length > 10 && !clientKey.includes("...")) return clientKey;
  const envKey = process.env.DAVINCI_API_KEY?.trim();
  if (envKey && !envKey.includes("...")) return envKey;
  return "";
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

const MATERIAL_RENDER_GUIDE: Record<string, string> = {
  metal: "Painted metal: broad color block + wide central highlight band + dark panel seam lines. Gold: warm amber→bright yellow gradient, dark gold edges. Steel/silver: cool gray-blue + central white highlight stripe.",
  cast_iron: "Dark gray-blue matte surface, NO shiny highlight, slight textured feel, heavier/darker than stainless steel. Used for pans, grills, irons.",
  chrome: "Bright white highlight stripe down center, cool gray-blue base, very reflective. Used for faucets, trim, handles.",
  food_bread: "Warm amber crust with smooth gradient, soft beige interior, puffy rounded forms.",
  food_dairy: "Cheese: yellow with round holes, clean flat cut faces. Cream: soft white peaks with warm shadow.",
  food_sweet: "Ice cream: glossy silky swirls. Candy/jelly: VERY glossy, translucent, strong white specular highlights.",
  food_fruit_veg: "Matte organic surface, subtle vein lines, natural color gradients. Leafy greens: 2-3 tones. Fruits: smooth + single highlight spot.",
  food_jar: "Glass jar: semi-transparent, contents visible. Lid: fabric folds OR metal cap with highlight.",
  plant: "Thick fleshy leaves: edge-highlight → center-deep. Petals: layered gradient. Pot: clay/ceramic solid + rim highlight.",
  tree: "Trunk: warm brown + 2-3 horizontal bands. Cross-section: concentric rings. Bark: darker brown. Leaves: 2-3 green tones, no vein detail.",
  stone: "Angular FACETED flat planes, each face a distinct tonal value. Dark outline between faces. Gray warm/cool variation.",
  water: "Light cyan semi-transparent, white foam/splash, visible bottom.",
  animal: "Extremely smooth rounded, NO fur/feather texture - smooth color blocks only. Large cute eyes + big white highlight. Warm amber/beige tones.",
  glass: "Semi-transparent, contents visible inside, bright rim highlight, internal color through wall.",
  crystal: "Geometric facets, each face distinct tone. WHITE highlight on facet edges. Internal color gradation. Deep saturated base.",
  fabric: "Smooth soft gradient, subtle fold lines (1-2 curves), matte, visible edge thickness. Felt/cloth: distinct flat color area.",
  wood: "Warm honey-amber surface + 2-3 horizontal tonal bands (light top → darker bottom). CLEAR visible thickness on panels (side face darker). Legs/supports: deeper wood tone. Rounded chunky construction.",
  wood_log: "Cross-section: visible concentric rings. Bark: dark brown rough edge. Interior: warm light amber.",
  plastic: "Smooth saturated color, one highlight dot or stripe, rounded edges, slight sheen. Buttons/knobs: small bright colored circles + one dot highlight.",
  appliance: "Multiple material zones in one object: painted body panels (saturated + rounded corners + subtle highlight) + chrome/metal trim (white highlight stripe) + plastic buttons (small colored dots) + glass door (semi-transparent + bright edge). Dark panel seam lines between zones.",
  ceramic: "Smooth white or colored surface, concave bowls/basins, clean rim edges, subtle inner shadow gradient. Matte to slight gloss.",
  rubber: "High-saturation solid color + single small bright specular dot. Soft-looking rounded forms. Used for handles, grips, gloves.",
};

const MATERIAL_REF_DIR = path.join(
  process.cwd(), "..", "Desktop", "cursor_workspace", "merge",
  "merge合成物风格", "merge合成物风格（细化版）", "材质类高清参考",
);

const MATERIAL_TO_REF_FILE: Record<string, string> = {
  metal: "材质-金属.jpg",
  cast_iron: "材质-金属.jpg",
  chrome: "材质-金属.jpg",
  plastic: "材质-塑料.jpg",
  appliance: "材质-塑料.jpg",
  rubber: "材质-塑料.jpg",
  wood: "材质-木制.jpg",
  wood_log: "材质-木制.jpg",
  tree: "材质-木制.jpg",
  crystal: "材质-水晶.jpg",
  glass: "材质-水晶.jpg",
  stone: "材质-宝石.jpg",
  ceramic: "材质-个护.jpg",
  animal: "材质-个护.jpg",
  fabric: "材质-纸质.jpg",
  food_bread: "材质-个护.jpg",
  food_dairy: "材质-个护.jpg",
  food_sweet: "材质-个护.jpg",
  food_fruit_veg: "材质-个护.jpg",
  food_jar: "材质-个护.jpg",
  plant: "材质-个护.jpg",
  water: "材质-水晶.jpg",
};

async function loadMaterialRefImages(materials: string[]): Promise<string[]> {
  const seen = new Set<string>();
  const results: string[] = [];
  for (const mat of materials) {
    const filename = MATERIAL_TO_REF_FILE[mat];
    if (!filename || seen.has(filename)) continue;
    seen.add(filename);
    try {
      const filePath = path.join(MATERIAL_REF_DIR, filename);
      const buf = await readFile(filePath);
      results.push(`data:image/jpeg;base64,${buf.toString("base64")}`);
      console.log(`[refine] Loaded material ref: ${filename} (${Math.round(buf.length / 1024)}KB)`);
      if (results.length >= 2) break;
    } catch (e) {
      console.warn(`[refine] Failed to load material ref ${filename}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return results;
}

async function analyzeSourceIcon(imageDataUrl: string): Promise<{ description: string; materials: string[] }> {
  try {
    const client = getOpenAICompatibleClient();
    if (!client) return { description: "", materials: [] };
    const model = getGeminiModel();
    const materialList = Object.keys(MATERIAL_RENDER_GUIDE).join(", ");
    const res = await client.chat.completions.create({
      model,
      max_tokens: 600,
      temperature: 0.2,
      messages: [{
        role: "user",
        content: [
          {
            type: "image_url",
            image_url: { url: imageDataUrl },
          },
          {
            type: "text",
            text: `Analyze this game icon. Return in this EXACT format:

Object: [what this is, be specific, e.g. "a diamond-shaped kite with a fish face design"]
Parts: [list EVERY visible component, e.g. "diamond fabric body, crossed bamboo frame sticks visible through fabric, white twisted string/cord hanging from bottom, two small green ribbon tails"]
Materials: [for EACH part, assign material type from this list: ${materialList}. Format: "part=material_type". e.g. "body=fabric, frame=wood, string=fabric, ribbons=fabric"]
Colors: [main colors, e.g. "orange body, green accents, yellow string"]
Structure: [describe how parts connect and overlap, e.g. "frame sticks cross behind the fabric body, string attaches at the bottom center cross point"]

Be very specific about small details like strings, attachments, frame structure. Under 250 words.`,
          },
        ],
      }],
    });
    const text = res.choices?.[0]?.message?.content?.trim() || "";
    console.log(`[refine] Vision analysis: ${text.slice(0, 300)}...`);

    const matLine = text.match(/Materials?:\s*(.+)/i)?.[1] || "";
    const detected = Object.keys(MATERIAL_RENDER_GUIDE).filter((k) => matLine.toLowerCase().includes(k));
    if (!detected.length) {
      const fullText = text.toLowerCase();
      for (const k of Object.keys(MATERIAL_RENDER_GUIDE)) {
        if (fullText.includes(k)) detected.push(k);
      }
    }
    console.log(`[refine] Detected materials: ${detected.join(", ") || "none"}`);
    return { description: text, materials: detected };
  } catch (e) {
    console.warn(`[refine] Vision analysis failed: ${e instanceof Error ? e.message : e}`);
    return { description: "", materials: [] };
  }
}

async function upscaleImage(imageDataUrl: string, apiKey?: string): Promise<string> {
  try {
    const decoded = decodeDataUrl(imageDataUrl);
    if (!decoded) return imageDataUrl;
    const sizeEstimate = Math.sqrt(decoded.buffer.length / 4);
    if (sizeEstimate > 400) return imageDataUrl;

    const fd = new FormData();
    const ab = decoded.buffer.buffer.slice(decoded.buffer.byteOffset, decoded.buffer.byteOffset + decoded.buffer.byteLength) as ArrayBuffer;
    fd.set("images", new Blob([ab], { type: decoded.mime }), "input.png");
    fd.set("metadata", JSON.stringify({ asset_id: "upscale-image", parameters: { scale: 2 } }));
    fd.set("is_batch", "false");
    const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, {
      method: "POST", body: fd, headers: getDavinciHeaders(apiKey), cache: "no-store",
    });
    if (!res.ok) { console.warn(`[refine] Upscale failed: ${res.status}`); return imageDataUrl; }
    const d = (await res.json()) as TaskResponse;
    const taskId = d.task_id || d.task_ids?.[0];
    if (!taskId) return imageDataUrl;
    const urls = await pollTask(taskId, apiKey, 120000);
    if (!urls.length) return imageDataUrl;
    const headers: Record<string, string> = {};
    if (urls[0].includes(new URL(IMAGE_SERVICE).hostname)) Object.assign(headers, getDavinciHeaders(apiKey));
    const imgRes = await fetch(urls[0], { headers });
    if (!imgRes.ok) return imageDataUrl;
    const buf = Buffer.from(await imgRes.arrayBuffer());
    const mime = imgRes.headers.get("content-type") || "image/png";
    console.log(`[refine] Upscaled: ${Math.round(sizeEstimate)}px → ${Math.round(Math.sqrt(buf.length / 4))}px`);
    return `data:${mime};base64,${buf.toString("base64")}`;
  } catch (e) {
    console.warn(`[refine] Upscale error: ${e instanceof Error ? e.message : e}`);
    return imageDataUrl;
  }
}

function buildRefinePrompt(analysis: { description: string; materials: string[] }, hasStyleRef: boolean, materialRefCount: number): string {
  let imgRef: string;
  let nextImgIdx = 2;
  if (hasStyleRef) {
    imgRef = `Refine image 1 to match the art quality of image ${nextImgIdx}.`;
    nextImgIdx++;
  } else {
    imgRef = `Refine image 1 in casual merge-game icon style.`;
  }
  if (materialRefCount === 1) {
    imgRef += ` Use image ${nextImgIdx} as material/texture style reference.`;
  } else if (materialRefCount >= 2) {
    imgRef += ` Use image ${nextImgIdx} and image ${nextImgIdx + 1} as material/texture style references.`;
  }

  const analysisBlock = analysis.description
    ? `\nSource analysis:\n${analysis.description}\nPreserve every part listed above.\n`
    : "";

  const materialGuides = analysis.materials.length > 0
    ? analysis.materials.map((m) => `- ${m}: ${MATERIAL_RENDER_GUIDE[m]}`).join("\n")
    : Object.entries(MATERIAL_RENDER_GUIDE)
        .filter(([k]) => ["fabric", "metal", "plastic", "wood", "animal"].includes(k))
        .map(([k, v]) => `- ${k}: ${v}`)
        .join("\n");

  return [
    `${imgRef}`,
    `CRITICAL: Keep EXACT same object, proportions, pose, colors. Do NOT resize or recompose.`,
    `Do NOT add any outlines or strokes. No outer edge outline, no internal outlines.`,
    analysisBlock,
    `Refinement rules:`,
    ``,
    `STYLE: 2D cartoon illustration with SUBTLE depth. Like a casual mobile merge-game icon.`,
    `- NOT a 3D render. NOT realistic. Keep it flat and illustrative.`,
    `- Clean simple color blocks, minimal gradients, no heavy shading.`,
    `- Surfaces use 2 tones at most (base color + one soft shadow), NOT 3-tone realistic shading.`,
    `- NO strong specular highlights, NO dramatic lighting, NO realistic textures.`,
    `- Wood = simple warm color bands, NOT photorealistic wood grain.`,
    `- Soft, friendly, cartoon feel. Think hand-painted sticker, not 3D model.`,
    ``,
    `EDGES: Smooth all jagged/pixelated edges into clean anti-aliased boundaries. No added outlines.`,
    ``,
    `Output 1 object only. No grid, no text, no outlines.`,
  ].join("\n");
}

async function createRefineTask(
  prompt: string,
  sourceImageDataUrl: string,
  styleRefDataUrl: string | null,
  materialRefDataUrls: string[],
  count: number,
  apiKey?: string,
): Promise<string> {
  const fd = new FormData();

  const src = decodeDataUrl(sourceImageDataUrl);
  if (!src) throw new Error("Invalid source image");
  fd.append("images", new Blob([src.buffer], { type: src.mime }), `source.${src.mime.includes("jpeg") ? "jpg" : "png"}`);

  if (styleRefDataUrl) {
    const ref = decodeDataUrl(styleRefDataUrl);
    if (ref) {
      fd.append("images", new Blob([ref.buffer], { type: ref.mime }), `style_ref.${ref.mime.includes("jpeg") ? "jpg" : "png"}`);
    }
  }

  for (let mi = 0; mi < materialRefDataUrls.length; mi++) {
    const ref = decodeDataUrl(materialRefDataUrls[mi]);
    if (ref) {
      fd.append("images", new Blob([ref.buffer], { type: ref.mime }), `material_ref_${mi + 1}.${ref.mime.includes("jpeg") ? "jpg" : "png"}`);
    }
  }

  fd.set("metadata", JSON.stringify({
    asset_id: "gpt-image-edit-dev1",
    deployment_name: "gpt-image-2",
    prompt,
    size: "1024x1024",
    background_mode: "opaque",
    n: count,
  }));
  fd.set("is_batch", "false");

  const headers = getDavinciHeaders(apiKey);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const res = await fetch(`${IMAGE_SERVICE}/api/create-task`, {
        method: "POST",
        body: fd,
        headers,
        cache: "no-store",
      });
      if (res.status === 429) {
        const txt = await res.text().catch(() => "");
        console.warn(`[refine] Rate limited (attempt ${attempt + 1}/5): ${txt.slice(0, 100)}`);
        const waitMatch = txt.match(/(\d+)\s*秒/);
        const waitSec = waitMatch ? Math.min(parseInt(waitMatch[1], 10) + 3, 45) : 15 + attempt * 10;
        await new Promise((r) => setTimeout(r, waitSec * 1000));
        continue;
      }
      if (!res.ok) {
        const errText = (await res.text().catch(() => "")).slice(0, 300);
        console.error(`[refine] Task create HTTP ${res.status}: ${errText}`);
        throw new Error(`Refine task failed (${res.status}): ${errText}`);
      }
      const d = (await res.json()) as TaskResponse;
      const tid = d.task_id || d.task_ids?.[0] || "";
      if (!tid) throw new Error("No task_id in response");
      return tid;
    } catch (e) {
      if (attempt < 4 && (e instanceof TypeError || (e instanceof Error && e.message.includes("fetch")))) {
        console.warn(`[refine] Network error (attempt ${attempt + 1}/5): ${e instanceof Error ? e.message : e}`);
        await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
        continue;
      }
      throw e;
    }
  }
  throw new Error("Refine 提交失败：连续被限流，请稍后再试");
}

async function pollTask(taskId: string, apiKey?: string, timeoutMs = 600000): Promise<string[]> {
  const headers = getDavinciHeaders(apiKey);
  const start = Date.now();
  let pollCount = 0;
  while (Date.now() - start < timeoutMs) {
    pollCount++;
    try {
      const res = await fetch(`${IMAGE_SERVICE}/api/tasks/${taskId}/status`, { headers, cache: "no-store" });
      if (!res.ok) {
        console.warn(`[refine] Poll ${taskId} HTTP ${res.status} (attempt ${pollCount})`);
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      const d = (await res.json()) as PollResult;
      if (pollCount <= 3 || pollCount % 5 === 0) {
        console.log(`[refine] Poll ${taskId} #${pollCount}: status=${d.status}, is_final=${d.is_final}`);
      }
      if (d.is_final || d.status === "completed" || d.status === "succeeded") {
        const detail = await fetch(`${IMAGE_SERVICE}/api/tasks/${taskId}`, { headers, cache: "no-store" });
        if (!detail.ok) throw new Error("Failed to get result");
        const body = (await detail.json()) as PollResult;
        const outputs = (body.images || []).filter((i) => i.image_role === "OUTPUT").map((i) => i.image_url);
        console.log(`[refine] Task ${taskId} completed: ${outputs.length} output(s) in ${Math.round((Date.now() - start) / 1000)}s`);
        return outputs;
      }
      if (d.status === "failed") {
        console.error(`[refine] Task ${taskId} FAILED: ${d.error_message || "unknown"}`);
        throw new Error(`Refine failed: ${d.error_message || "unknown"}`);
      }
    } catch (e) {
      if (e instanceof Error && (e.message.includes("Refine failed") || e.message.includes("Failed to get"))) throw e;
      console.warn(`[refine] Poll ${taskId} error: ${e instanceof Error ? e.message : e}`);
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  console.error(`[refine] Task ${taskId} TIMEOUT after ${Math.round(timeoutMs / 1000)}s`);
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
    const { sourceImageUrl, prompt, level, theme, davinciApiKey, variantCount = 3, styleRefImageUrl } = body as {
      sourceImageUrl: string;
      prompt: string;
      level: number;
      theme: string;
      davinciApiKey?: string;
      variantCount?: number;
      styleRefImageUrl?: string;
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

    let styleRefDataUrl: string | null = null;
    if (styleRefImageUrl) {
      if (styleRefImageUrl.startsWith("data:")) {
        styleRefDataUrl = styleRefImageUrl;
      } else {
        try {
          const fetchUrl = styleRefImageUrl.startsWith("http") ? styleRefImageUrl : `http://localhost:${process.env.PORT || 3002}${styleRefImageUrl}`;
          const res = await fetch(fetchUrl);
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            const mime = res.headers.get("content-type") || "image/png";
            styleRefDataUrl = `data:${mime};base64,${buf.toString("base64")}`;
          }
        } catch {}
      }
    }

    console.log(`[refine] Step 1: Analyzing source icon with vision AI...`);
    const analysis = await analyzeSourceIcon(sourceDataUrl);

    console.log(`[refine] Step 2: Loading material reference images...`);
    const materialRefDataUrls = await loadMaterialRefImages(analysis.materials);

    console.log(`[refine] Step 3: Upscaling source if needed...`);
    const upscaledSource = await upscaleImage(sourceDataUrl, davinciApiKey);

    const hasStyleRef = !!styleRefDataUrl;
    console.log(`[refine] Pipeline: analysis=${analysis.description ? "✓" : "✗"} materials=[${analysis.materials.join(",")}] materialRefs=${materialRefDataUrls.length} upscaled=${upscaledSource !== sourceDataUrl ? "✓" : "skip"} styleRef=${hasStyleRef ? "✓" : "✗"}`);

    const count = Math.min(variantCount, 6);
    const results: string[] = [];

    const basePrompt = buildRefinePrompt(analysis, hasStyleRef, materialRefDataUrls.length);
    const variedPrompt = basePrompt.length > 3900 ? basePrompt.slice(0, 3900) : basePrompt;

    console.log(`[refine] Creating 1 task with n=${count}, prompt=${variedPrompt.length}chars`);
    try {
      const tid = await createRefineTask(variedPrompt, upscaledSource, styleRefDataUrl, materialRefDataUrls, count, davinciApiKey);
      console.log(`[refine] Task created: ${tid}, polling...`);
      const urls = await pollTask(tid, davinciApiKey);
      console.log(`[refine] Poll done: ${urls.length} output(s)`);

      const settled = await Promise.allSettled(
        urls.map(async (url, i) => {
          const originalUrl = await downloadAndSave(url, "refine", davinciApiKey);
          console.log(`[refine] Saved ${i + 1}/${urls.length}: ${originalUrl}`);
          const cutoutUrl = await removeBackground(originalUrl, davinciApiKey);
          console.log(`[refine] Cutout ${i + 1}: ${cutoutUrl || "FAILED → using original"}`);
          return cutoutUrl || originalUrl;
        }),
      );
      for (const r of settled) {
        if (r.status === "fulfilled" && r.value) results.push(r.value);
      }
    } catch (e) {
      console.error(`[refine] Task FAILED:`, e instanceof Error ? e.message : e);
    }
    console.log(`[refine] Final results: ${results.length}/${count} variants`);

    return NextResponse.json({ variants: results });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[refine-icon] Error:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
