import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import path from "node:path";

// ─── KARIXO SNAPSHOT DOWNLOAD ──────────────────────────────────────────────
// Serves the full project ZIP with a proper attachment header so the
// browser always downloads it (never tries to open it inline).
// GET /download/karixo-full-project.zip

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const name = url.searchParams.get("file") || "karixo-full-project.zip";

  if (!["karixo-full-project.zip", "karixo-source-only.zip"].includes(name)) {
    return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
  }

  const filePath = path.join(process.cwd(), "public", name);
  try {
    const data = await readFile(filePath);
    return new NextResponse(data, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${name}"`,
        "Content-Length": String(data.byteLength),
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return NextResponse.json({ error: "FILE_MISSING" }, { status: 404 });
  }
}
