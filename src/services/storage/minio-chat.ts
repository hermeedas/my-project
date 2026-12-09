import { AwsClient } from "aws4fetch";
import type { StorageProvider, UploadInput, UploadResult } from "./storage-provider";

export const MINIO_CHAT_PREFIX = "chat/minio/v1/";
const keyPattern = /^chat\/minio\/v1\/[a-f0-9]{32}\.(jpg|png|webp|gif|pdf)$/;
const types: Record<string, string> = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", pdf: "application/pdf" };

/** Isolated, private chat bucket; not a replacement for existing objects. */
export class MinioChatProvider implements StorageProvider {
  readonly name = "minio_chat";
  private readonly client: AwsClient | undefined;
  private bucketUrl: string | undefined;

  constructor(env: Record<string, string | undefined> = process.env) {
    try {
      const endpoint = new URL(env.CHAT_MINIO_ENDPOINT ?? "");
      const bucket = env.CHAT_MINIO_BUCKET ?? "";
      if (env.NEXT_PUBLIC_SITE_URL && endpoint.hostname === new URL(env.NEXT_PUBLIC_SITE_URL).hostname) return;
      if (endpoint.protocol !== "https:" || endpoint.pathname !== "/" || endpoint.search || endpoint.hash || endpoint.username || endpoint.password ||
          !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !env.CHAT_MINIO_ACCESS_KEY || !env.CHAT_MINIO_SECRET_KEY) return;
      this.bucketUrl = `${endpoint.origin}/${bucket}`;
      this.client = new AwsClient({ accessKeyId: env.CHAT_MINIO_ACCESS_KEY, secretAccessKey: env.CHAT_MINIO_SECRET_KEY,
        service: "s3", region: env.CHAT_MINIO_REGION || "us-east-1", retries: 0 });
    } catch { /* invalid deployment config fails closed */ }
  }

  private async bucketHasNoPolicy(signal: AbortSignal): Promise<boolean> {
    // Dedicated private bucket: reject *any* resource policy, even one that
    // appears private. Access must be granted through the writer's IAM policy.
    if (!this.client || !this.bucketUrl) return false;
    const response = await this.client.fetch(`${this.bucketUrl}?policy`, { cache: "no-store", redirect: "error", signal });
    if (response.status !== 404) { await response.body?.cancel(); return false; }
    const reader = response.body?.getReader();
    if (!reader) return false;
    let length = 0;
    let xml = "";
    const decode = new TextDecoder();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        length += chunk.value.byteLength;
        if (length > 8192) return false;
        xml += decode.decode(chunk.value, { stream: true });
      }
      return /<Code>NoSuchBucketPolicy<\/Code>/.test(xml + decode.decode());
    } finally { await reader.cancel().catch(() => {}); }
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    const suffix = keyPattern.exec(input.key)?.[1];
    const out = { key: input.key, bucket: "documents" as const };
    if (!suffix || input.bucket !== "documents" || input.public !== false || input.contentType !== types[suffix]) return { ...out, success: false, errorCode: "invalid_file" };
    if (!this.client || !this.bucketUrl) return { ...out, success: false, errorCode: "provider_unavailable" };
    const signal = AbortSignal.timeout(8_000);
    let writeStarted = false;
    try {
      if (!(await this.bucketHasNoPolicy(signal))) return { ...out, success: false, errorCode: "permission_denied" };
      writeStarted = true;
      const res = await this.client.fetch(`${this.bucketUrl}/${input.key}`, {
        method: "PUT", signal, cache: "no-store", redirect: "error", body: input.data as BodyInit,
        headers: { "Content-Type": types[suffix], "Content-Disposition": suffix === "pdf" ? 'attachment; filename="attachment.pdf"' : "inline",
          "Cache-Control": "private, no-store", "If-None-Match": "*" },
      });
      await res.body?.cancel();
      return { ...out, success: res.ok, errorCode: res.ok ? "none" : res.status === 403 ? "permission_denied" : (res.status === 408 || res.status >= 500) ? "provider_timeout" : "provider_unavailable" };
    } catch { return { ...out, success: false, errorCode: writeStarted || signal.aborted ? "provider_timeout" : "provider_unavailable" }; }
  }

  async getSignedUrl(key: string, expiresInSeconds = 60, bucket?: string): Promise<string | null> {
    if (!this.client || !this.bucketUrl || bucket !== "documents" || !keyPattern.test(key) || !Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 60) return null;
    const signal = AbortSignal.timeout(8_000);
    try {
      if (!(await this.bucketHasNoPolicy(signal))) return null;
      const path = `${this.bucketUrl}/${key}`;
      const exists = await this.client.fetch(path, { method: "HEAD", cache: "no-store", redirect: "error", signal });
      if (!exists.ok) return null;
      return (await this.client.sign(`${path}?X-Amz-Expires=${expiresInSeconds}`, { method: "GET", aws: { signQuery: true } })).url;
    } catch { return null; }
  }

  // Never use this adapter for a user-driven delete. Object retention or
  // orphan reclamation needs a separately authorized, reconciliation-aware job.
  async delete() { return { success: false, errorCode: "permission_denied" as const }; }
  getPublicUrl() { return null; }
}
