import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, writeFile, readdir } from "node:fs/promises";
import path from "node:path";

const PROJECTS_DIR = path.join(process.cwd(), "projects");

async function ensureDir() {
  await mkdir(PROJECTS_DIR, { recursive: true });
}

export async function GET(req: NextRequest) {
  try {
    await ensureDir();
    const pid = req.nextUrl.searchParams.get("pid");
    const draftPath = path.join(PROJECTS_DIR, pid ? `_draft_${pid}.json` : "_draft.json");
    const data = await readFile(draftPath, "utf-8").catch(() => "null");
    return NextResponse.json({ draft: JSON.parse(data) });
  } catch {
    return NextResponse.json({ draft: null });
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureDir();
    const body = await req.json();
    const { action, data, name } = body as { action: string; data?: unknown; name?: string };

    if (action === "save-draft" && data) {
      const pid = (data as { projectId?: string }).projectId;
      const filename = pid ? `_draft_${pid}.json` : "_draft.json";
      await writeFile(path.join(PROJECTS_DIR, filename), JSON.stringify(data, null, 2), "utf-8");
      return NextResponse.json({ ok: true });
    }

    if (action === "save-named" && data && name) {
      const safeName = name.replace(/[<>:"/\\|?*]/g, "_").slice(0, 100);
      await writeFile(path.join(PROJECTS_DIR, `${safeName}.json`), JSON.stringify(data, null, 2), "utf-8");
      return NextResponse.json({ ok: true, filename: `${safeName}.json` });
    }

    if (action === "list") {
      const files = await readdir(PROJECTS_DIR);
      const projects = files.filter((f) => f.endsWith(".json") && f !== "_draft.json");
      return NextResponse.json({ projects });
    }

    return NextResponse.json({ error: "unknown action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "保存失败" }, { status: 500 });
  }
}
