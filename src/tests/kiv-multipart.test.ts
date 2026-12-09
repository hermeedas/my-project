import { NextRequest } from "next/server";
import {
  KivMultipartError,
  MAX_KIV_FILE_BYTES,
  MAX_KIV_MULTIPART_BYTES,
  parseKivMultipart,
} from "@/core/kiv/multipart";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, details?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.error(`❌ ${name}`, details ?? "");
  }
}

function makeRequest(form: FormData): NextRequest {
  return new NextRequest("https://karixo.test/api/kiv-upload", { method: "POST", body: form });
}

async function run() {
  const valid = new FormData();
  valid.set("artifactKind", "selfie");
  valid.append("file", new Blob([Buffer.from([0xff, 0xd8, 0xff, 0x00])]), "image.jpg");
  const parsed = await parseKivMultipart(makeRequest(valid));
  check("bounded streaming parser extracts the file and allowlisted fields", parsed.file.length === 4 && parsed.artifactKind === "selfie");
  check("multipart file MIME is not used as a trusted field", !("mimeType" in parsed));
  parsed.file.fill(0);

  const unknownField = new FormData();
  unknownField.set("artifactKind", "selfie");
  unknownField.set("fileUrl", "https://example.test/photo");
  unknownField.append("file", new Blob(["image"]), "photo.png");
  let unknownRejected = false;
  try { await parseKivMultipart(makeRequest(unknownField)); } catch (error) { unknownRejected = error instanceof KivMultipartError && error.code === "invalid_multipart"; }
  check("unknown client metadata fields are rejected", unknownRejected);

  const duplicateField = new FormData();
  duplicateField.append("artifactKind", "selfie");
  duplicateField.append("artifactKind", "national_card_front");
  duplicateField.append("file", new Blob(["image"]), "photo.png");
  let duplicateRejected = false;
  try { await parseKivMultipart(makeRequest(duplicateField)); } catch (error) { duplicateRejected = error instanceof KivMultipartError && error.code === "invalid_multipart"; }
  check("duplicate multipart fields are rejected", duplicateRejected);

  const oversizedFile = new FormData();
  oversizedFile.set("artifactKind", "liveness_video");
  oversizedFile.append("file", new Blob([Buffer.alloc(MAX_KIV_FILE_BYTES + 1)]), "video.mp4");
  let fileLimitApplied = false;
  try { await parseKivMultipart(makeRequest(oversizedFile)); } catch (error) { fileLimitApplied = error instanceof KivMultipartError && error.code === "file_too_large"; }
  check("file bytes are capped while the multipart stream is being parsed", fileLimitApplied);

  const oversizedRequest = new FormData();
  oversizedRequest.set("artifactKind", "selfie");
  oversizedRequest.set("extra", "x".repeat(MAX_KIV_MULTIPART_BYTES));
  oversizedRequest.append("file", new Blob(["image"]), "photo.png");
  let requestLimitApplied = false;
  try { await parseKivMultipart(makeRequest(oversizedRequest)); } catch (error) { requestLimitApplied = error instanceof KivMultipartError && error.code === "request_too_large"; }
  check("aggregate body limit also applies to oversized fields and multipart overhead", requestLimitApplied);

  console.log(`\nKIV bounded multipart checks: ${passed} passed, ${failed} failed.`);
  process.exit(failed === 0 ? 0 : 1);
}

void run().catch((error) => {
  console.error("KIV multipart suite crashed:", error);
  process.exit(1);
});
