import { canUploadDirect, uploadDirect } from "./direct-upload";
import { isAllowedUploadMime, validateUploadFile } from "@/services/storage/file-limits";
// ─── KARIXO IMAGE UTILITIES (client) ───────────────────────────────────────
// Client-side image processing pipeline: original → validate → compress →
// convert WebP → optimize quality. Keeps payloads small before they reach
// the global upload endpoint (which re-validates server-side by magic bytes).

export interface ProcessedImage {
  blob: Blob;
  url: string;
  width: number;
  height: number;
}

/**
 * Loads an image file, validates it, resizes to fit maxDimension and
 * converts to WebP (falls back to the original type when WebP is
 * unsupported). Returns a Blob + object URL for preview.
 */
export function processImage(
  file: File,
  opts: { maxDimension?: number; quality?: number } = {}
): Promise<ProcessedImage> {
  const { maxDimension = 1024, quality = 0.82 } = opts;

  return new Promise((resolve, reject) => {
    const validationError = validateUploadFile(file);
    if (validationError) {
      reject(new Error(validationError));
      return;
    }
    if (!file.type.startsWith("image/") || !isAllowedUploadMime(file.type)) {
      reject(new Error("فایل تصویر معتبر نیست"));
      return;
    }

    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      let { width, height } = img;
      const scale = Math.min(1, maxDimension / Math.max(width, height));
      if (scale < 1) {
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("پردازش تصویر ممکن نیست"));
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);

      const supportsWebP = canvas.toDataURL("image/webp").startsWith("data:image/webp");
      const mime = supportsWebP ? "image/webp" : file.type;
      canvas.toBlob(
        (blob) => {
          URL.revokeObjectURL(url);
          if (!blob) {
            reject(new Error("پردازش تصویر ناموفق بود"));
            return;
          }
          resolve({ blob, url: URL.createObjectURL(blob), width, height });
        },
        mime,
        quality
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("بارگذاری تصویر ناموفق بود"));
    };
    img.src = url;
  });
}

/** Uploads a processed file through the global upload endpoint. */
export async function uploadImage(
  blob: Blob,
  folder: string,
  authHeaders: () => Record<string, string>
): Promise<string | null> {
  const ext = blob.type === "image/webp" ? "webp" : blob.type === "image/png" ? "png" : blob.type === "image/gif" ? "gif" : "jpg";
  const file = new File([blob], `image.${ext}`, { type: blob.type });
  if (validateUploadFile(file)) return null;
  if (canUploadDirect(blob, folder)) return uploadDirect(blob, folder, authHeaders);
  const form = new FormData();
  form.append("file", file);
  form.append("folder", folder);

  try {
    const res = await fetch("/api/files/upload", {
      method: "POST",
      headers: authHeaders(),
      body: form,
    });
    const data = await res.json();
    if (res.ok && data.success) return data.data.url as string;
    return null;
  } catch {
    return null;
  }
}
