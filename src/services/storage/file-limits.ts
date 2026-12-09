/** Shared upload contract. Enforced in browser UX and every server/storage path. */
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const MIN_UPLOAD_BYTES = 12;

export const ALLOWED_UPLOAD_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
] as const;

export function isAllowedUploadMime(type: string): boolean {
  return (ALLOWED_UPLOAD_MIME_TYPES as readonly string[]).includes(type);
}

export function validateUploadFile(file: Pick<File, "size" | "type">): string | null {
  if (!Number.isSafeInteger(file.size) || file.size < MIN_UPLOAD_BYTES) {
    return "فایل خالی یا نامعتبر است";
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return "حجم فایل بیش از حد مجاز است (حداکثر ۵ مگابایت)";
  }
  if (!isAllowedUploadMime(file.type)) {
    return "فقط تصویر JPEG، PNG، WebP، GIF یا فایل PDF مجاز است";
  }
  return null;
}
