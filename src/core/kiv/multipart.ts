import Busboy from "busboy";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { NextRequest } from "next/server";
import { MAX_UPLOAD_BYTES } from "@/services/storage/file-limits";

export const MAX_KIV_FILE_BYTES = MAX_UPLOAD_BYTES;
export const MAX_KIV_MULTIPART_BYTES = MAX_KIV_FILE_BYTES + 512 * 1024;
const MAX_FIELD_BYTES = 256;
const ALLOWED_FIELDS = new Set(["artifactKind", "challengeId", "challengeNonce"]);

export type KivMultipartErrorCode = "invalid_multipart" | "request_too_large" | "file_too_large" | "too_many_concurrent_uploads";
export class KivMultipartError extends Error {
  constructor(readonly code: KivMultipartErrorCode) {
    super(code);
    this.name = "KivMultipartError";
  }
}

export interface ParsedKivMultipart {
  file: Buffer;
  artifactKind: string;
  challengeId: string;
  challengeNonce: string;
  requestBytes: number;
}

/**
 * Bounded streaming multipart parser for KIV. It retains at most one 5 MiB file
 * in memory and rejects the whole request above the aggregate byte budget. No
 * framework formData() buffering occurs before these bounds are enforced.
 */
let activeKivMultipartParsers = 0;
const MAX_CONCURRENT_KIV_MULTIPART_PARSERS = 3;

export function parseKivMultipart(req: NextRequest): Promise<ParsedKivMultipart> {
  if (activeKivMultipartParsers >= MAX_CONCURRENT_KIV_MULTIPART_PARSERS) {
    return Promise.reject(new KivMultipartError("too_many_concurrent_uploads"));
  }
  activeKivMultipartParsers++;
  return parseKivMultipartStream(req).finally(() => { activeKivMultipartParsers--; });
}

async function parseKivMultipartStream(req: NextRequest): Promise<ParsedKivMultipart> {
  if (!req.body) throw new KivMultipartError("invalid_multipart");

  let requestBytes = 0;
  let fileSeen = false;
  let fileTooLarge = false;
  let invalid = false;
  const fileState: { buffer: Buffer | null; bytes: number } = { buffer: null, bytes: 0 };
  const fields = new Map<string, string>();
  let fileEnded: Promise<void> | null = null;

  let parser: ReturnType<typeof Busboy>;
  try {
    parser = Busboy({
      headers: Object.fromEntries(req.headers.entries()),
      limits: {
        fileSize: MAX_KIV_FILE_BYTES,
        files: 1,
        fields: 3,
        parts: 4,
        fieldSize: MAX_FIELD_BYTES,
        headerPairs: 32,
      },
    });
  } catch {
    throw new KivMultipartError("invalid_multipart");
  }

  parser.on("field", (name, value, info) => {
    if (!ALLOWED_FIELDS.has(name) || fields.has(name) || info.valueTruncated || Buffer.byteLength(value, "utf8") > MAX_FIELD_BYTES) {
      invalid = true;
      return;
    }
    fields.set(name, value);
  });

  parser.on("file", (name, stream, info) => {
    if (name !== "file" || fileSeen || !info.filename) {
      invalid = true;
      stream.resume();
      return;
    }
    fileSeen = true;
    fileState.buffer = Buffer.alloc(MAX_KIV_FILE_BYTES);
    fileEnded = new Promise<void>((resolve) => {
      stream.on("limit", () => { fileTooLarge = true; });
      stream.on("data", (chunk: Buffer | Uint8Array) => {
        const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (fileState.bytes + bytes.length > MAX_KIV_FILE_BYTES) {
          fileTooLarge = true;
          return;
        }
        bytes.copy(fileState.buffer!, fileState.bytes);
        fileState.bytes += bytes.length;
      });
      stream.on("error", () => { invalid = true; resolve(); });
      stream.on("end", resolve);
    });
  });

  parser.on("filesLimit", () => { invalid = true; });
  parser.on("fieldsLimit", () => { invalid = true; });
  parser.on("partsLimit", () => { invalid = true; });

  const byteLimiter = new Transform({
    transform(chunk: Buffer | Uint8Array, _encoding, callback) {
      requestBytes += chunk.byteLength;
      if (requestBytes > MAX_KIV_MULTIPART_BYTES) {
        callback(new KivMultipartError("request_too_large"));
        return;
      }
      callback(null, chunk);
    },
  });

  try {
    const source = Readable.fromWeb(req.body as unknown as import("node:stream/web").ReadableStream<Uint8Array>);
    await pipeline(source, byteLimiter, parser);
    await fileEnded;
  } catch (error) {
    fileState.buffer?.fill(0);
    if (error instanceof KivMultipartError) throw error;
    throw new KivMultipartError("invalid_multipart");
  }

  if (fileTooLarge) {
    fileState.buffer?.fill(0);
    throw new KivMultipartError("file_too_large");
  }
  if (invalid || !fileSeen || !fileEnded || !fileState.buffer || !fields.has("artifactKind")) {
    fileState.buffer?.fill(0);
    throw new KivMultipartError("invalid_multipart");
  }

  const file = fileState.buffer.subarray(0, fileState.bytes);
  if (file.length === 0) {
    fileState.buffer.fill(0);
    throw new KivMultipartError("file_too_large");
  }

  return {
    file,
    artifactKind: fields.get("artifactKind")!,
    challengeId: fields.get("challengeId") ?? "",
    challengeNonce: fields.get("challengeNonce") ?? "",
    requestBytes,
  };
}
