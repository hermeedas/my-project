// ─── KARIXO STORAGE PROVIDER INTERFACE ─────────────────────────────────────
// Integration seam for object storage. Upload endpoints go through the
// storage service, which selects a provider from the environment
// (STORAGE_PROVIDER). Providers:
//   - mock     (development/test double — files are not persisted)
//   - supabase (production — Supabase Storage, four buckets)
//
// Contract supports everything a real object store needs:
//   - upload (with optional content type / visibility)
//   - delete
//   - signed URL generation (private objects)
//   - public URL resolution

export type StorageErrorCode =
  | "none"
  | "provider_unavailable"
  | "provider_timeout"
  | "invalid_file"
  | "not_found"
  | "permission_denied"
  | "unknown";

// ─── BUCKET MODEL ──────────────────────────────────────────────────────────
// Karixo stores files in exactly FOUR Supabase buckets. The upload route only
// ever sends a logical "folder" (a key prefix); that prefix is mapped here to
// the canonical bucket so a crafted folder can never escape its bucket.
export const STORAGE_BUCKETS = {
  avatars: "avatars",
  portfolios: "portfolios",
  attachments: "attachments",
  documents: "documents",
} as const;

export type StorageBucket = (typeof STORAGE_BUCKETS)[keyof typeof STORAGE_BUCKETS];

/** Bucket used when a folder/key prefix does not map to a known bucket. */
export const DEFAULT_BUCKET: StorageBucket = "attachments";

const FOLDER_TO_BUCKET: Record<string, StorageBucket> = {
  avatar: "avatars",
  avatars: "avatars",
  profile: "avatars",
  portfolio: "portfolios",
  portfolios: "portfolios",
  chat: "documents",
  requests: "attachments",
  request: "attachments",
  attachments: "attachments",
  attachment: "attachments",
  general: "attachments",
  verification: "documents",
  documents: "documents",
  document: "documents",
  files: "documents",
};

/** Maps a logical folder (key prefix) to its canonical storage bucket. */
export function bucketForFolder(folder: string): StorageBucket {
  const normalized = (folder || "").trim().toLowerCase();
  return Object.hasOwn(FOLDER_TO_BUCKET, normalized) ? FOLDER_TO_BUCKET[normalized] : DEFAULT_BUCKET;
}

/** Derives a bucket from the first path segment of a storage key. */
export function bucketForKey(key: string): StorageBucket {
  const firstSegment = (key || "").split("/")[0] || "";
  return bucketForFolder(firstSegment);
}

export interface UploadInput {
  /** Logical key/path (e.g. "requests/req_001/attachment.pdf"). */
  key: string;
  data: Buffer | Uint8Array;
  contentType?: string;
  /** Whether the object is publicly readable. */
  public?: boolean;
  /**
   * Optional explicit bucket (or folder alias). When omitted, the bucket is
   * derived from the first path segment of `key`.
   */
  bucket?: string;
}

export interface UploadResult {
  success: boolean;
  /** The object key. */
  key: string;
  /** The bucket the object was written to (when the provider is bucket-aware). */
  bucket?: StorageBucket;
  /** Public URL when the object is public. */
  publicUrl?: string;
  errorCode?: StorageErrorCode;
}

export interface StorageProvider {
  readonly name: string;
  upload(input: UploadInput): Promise<UploadResult>;
  delete(key: string, bucket?: string): Promise<{ success: boolean; errorCode?: StorageErrorCode }>;
  /** Generates a time-limited signed URL for private objects. */
  getSignedUrl?(key: string, expiresInSeconds?: number, bucket?: string): Promise<string | null>;
  /** Resolves the public URL for a key. */
  getPublicUrl?(key: string, bucket?: string): string | null;
}

/**
 * Mock provider — no-op success for development. Files are not actually
 * persisted; the interface is the integration contract.
 */
export class MockStorageProvider implements StorageProvider {
  readonly name = "mock";

  async upload(input: UploadInput): Promise<UploadResult> {
    return {
      success: true,
      key: input.key,
      bucket: bucketForKey(input.key),
      publicUrl: input.public ? `/mock-storage/${input.key}` : undefined,
      errorCode: "none",
    };
  }

  async delete(key: string): Promise<{ success: boolean; errorCode?: StorageErrorCode }> {
    return { success: true, errorCode: "none" };
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600): Promise<string | null> {
    return `/mock-storage/${key}?signed=1&expires=${expiresInSeconds}`;
  }

  getPublicUrl(key: string): string | null {
    return `/mock-storage/${key}`;
  }
}

/** Production fallback when durable storage is not explicitly configured. */
export class FailClosedStorageProvider implements StorageProvider {
  readonly name = "fail_closed";

  async upload(input: UploadInput): Promise<UploadResult> {
    return { success: false, key: input.key, errorCode: "provider_unavailable" };
  }

  async delete(): Promise<{ success: boolean; errorCode?: StorageErrorCode }> {
    return { success: false, errorCode: "provider_unavailable" };
  }

  async getSignedUrl(_key: string, _expiresInSeconds?: number, _bucket?: string): Promise<null> {
    return null;
  }

  getPublicUrl(_key: string, _bucket?: string): null {
    return null;
  }
}

// ─── SUPABASE STORAGE PROVIDER (REAL) ─────────────────────────────────────
// Talks to the Supabase Storage REST API directly (no SDK dependency), the
// same way the Melipayamak/Zarinpal providers use `fetch`.
//
// Endpoints (https://supabase.com/docs/guides/storage):
//   upload   POST   {url}/storage/v1/object/{bucket}/{key}
//   delete   DELETE {url}/storage/v1/object/{bucket}/{key}
//   sign     POST   {url}/storage/v1/object/sign/{bucket}/{key}  { "expiresIn": N }
//   public   GET    {url}/storage/v1/object/public/{bucket}/{key}
//
// Env vars: SUPABASE_URL (project URL), SUPABASE_SERVICE_ROLE_KEY (server-side,
// bypasses RLS) with SUPABASE_ANON_KEY as fallback. Credentials come ONLY from
// the environment — never hardcoded.

const SUPABASE_ERRORS: Record<number, StorageErrorCode> = {
  400: "invalid_file",
  401: "permission_denied",
  403: "permission_denied",
  404: "not_found",
  408: "provider_timeout",
  504: "provider_timeout",
};

const STORAGE_OPERATION_TIMEOUT_MS = 8_000;

function parseStorageOrigin(value: string): string {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash && url.pathname === "/"
      ? url.origin : "";
  } catch {
    return "";
  }
}

/** Encode each segment; never send credentials/bytes on an ambiguous key. */
function encodedStorageKey(key: string): string | null {
  if (!key || key.includes("\\")) return null;
  for (let i = 0; i < key.length; i++) {
    const code = key.charCodeAt(i);
    if (code < 32 || code === 127) return null;
  }
  const segments = key.split("/");
  if (segments.some((segment) => !segment || segment === "." || segment === "..")) return null;
  try { return segments.map(encodeURIComponent).join("/"); } catch { return null; }
}

export class SupabaseStorageProvider implements StorageProvider {
  readonly name = "supabase";

  private url: string;
  private serviceRoleKey: string;
  private anonKey: string;
  private timeoutMs: number;

  constructor(opts?: { url?: string; serviceRoleKey?: string; anonKey?: string; timeoutMs?: number }) {
    this.url = parseStorageOrigin(opts?.url ?? process.env.SUPABASE_URL ?? "");
    const timeoutMs = opts?.timeoutMs ?? STORAGE_OPERATION_TIMEOUT_MS;
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 20_000) throw new Error("INVALID_STORAGE_TIMEOUT");
    this.timeoutMs = timeoutMs;
    this.serviceRoleKey = (opts?.serviceRoleKey || process.env.SUPABASE_SERVICE_ROLE_KEY || "").trim();
    this.anonKey = (opts?.anonKey || process.env.SUPABASE_ANON_KEY || "").trim();

    if (!this.isConfigured) {
      console.warn(
        "[supabase-storage] SUPABASE_URL and a key (SUPABASE_SERVICE_ROLE_KEY or SUPABASE_ANON_KEY) are not configured — uploads will fail until they are set."
      );
    }
  }

  /** Whether the provider has enough configuration to reach Supabase. */
  get isConfigured(): boolean {
    return Boolean(this.url && (this.serviceRoleKey || this.anonKey));
  }

  /** Server-side key takes precedence; anon key is the fallback. */
  private get apiKey(): string {
    return this.serviceRoleKey || this.anonKey;
  }

  private resolveBucket(key: string, bucket?: string): StorageBucket {
    // An explicit bucket is validated/mapped through the same folder table,
    // so a caller can pass either a canonical bucket ("avatars") or a folder
    // alias ("chat") and still land in one of the four known buckets.
    return bucket ? bucketForFolder(bucket) : bucketForKey(key);
  }

  private headers(contentType?: string): Record<string, string> {
    const headers: Record<string, string> = {
      apikey: this.apiKey,
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (contentType) headers["Content-Type"] = contentType;
    return headers;
  }

  private mapError(status: number): StorageErrorCode {
    return SUPABASE_ERRORS[status] ?? "provider_unavailable";
  }

  private async bucketIsPrivate(bucket: StorageBucket, signal: AbortSignal): Promise<boolean> {
    const res = await fetch(`${this.url}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      headers: this.headers(), cache: "no-store", redirect: "error", signal,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return data?.id === bucket && data.public === false;
  }

  async upload(input: UploadInput): Promise<UploadResult> {
    const bucket = this.resolveBucket(input.key, input.bucket);
    const key = encodedStorageKey(input.key);
    if (!key) return { success: false, key: input.key, bucket, errorCode: "invalid_file" };

    if (!this.isConfigured) {
      return { success: false, key: input.key, bucket, errorCode: "provider_unavailable" };
    }

    const signal = AbortSignal.timeout(this.timeoutMs);
    const privateUpload = bucket === "documents" || input.public === false;
    let writeStarted = false;
    try {
      // `public: false` on our input cannot override a public Supabase bucket.
      // Verify the actual bucket before sending a single private byte.
      if (privateUpload && !(await this.bucketIsPrivate(bucket, signal))) {
        return { success: false, key: input.key, bucket, errorCode: "permission_denied" };
      }
      writeStarted = true;
      const res = await fetch(
        `${this.url}/storage/v1/object/${encodeURIComponent(bucket)}/${key}`,
        {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          signal,
          headers: this.headers(input.contentType ?? "application/octet-stream"),
          body: input.data as BodyInit,
        }
      );

      if (!res.ok) {
        console.error(`[supabase-storage] upload failed (${res.status})`);
        return { success: false, key: input.key, bucket, errorCode: res.status >= 500 ? "provider_timeout" : this.mapError(res.status) };
      }

      return {
        success: true,
        key: input.key,
        bucket,
        publicUrl: privateUpload ? undefined : this.getPublicUrl(input.key, bucket) ?? undefined,
        errorCode: "none",
      };
    } catch {
      console.error("[supabase-storage] upload request failed");
      return { success: false, key: input.key, bucket, errorCode: writeStarted || signal.aborted ? "provider_timeout" : "provider_unavailable" };
    }
  }

  async delete(key: string, bucket?: string): Promise<{ success: boolean; errorCode?: StorageErrorCode }> {
    const b = this.resolveBucket(key, bucket);
    const k = encodedStorageKey(key);

    if (!k) return { success: false, errorCode: "invalid_file" };
    if (!this.isConfigured) return { success: false, errorCode: "provider_unavailable" };
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      const res = await fetch(
        `${this.url}/storage/v1/object/${encodeURIComponent(b)}/${k}`,
        { method: "DELETE", headers: this.headers(), cache: "no-store", redirect: "error", signal }
      );
      if (!res.ok) {
        return { success: false, errorCode: this.mapError(res.status) };
      }
      return { success: true, errorCode: "none" };
    } catch {
      return { success: false, errorCode: signal.aborted ? "provider_timeout" : "provider_unavailable" };
    }
  }

  async getSignedUrl(key: string, expiresInSeconds = 3600, bucket?: string): Promise<string | null> {
    const b = this.resolveBucket(key, bucket);
    const k = encodedStorageKey(key);

    if (!this.isConfigured || !k || !Number.isSafeInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 3600) return null;
    const signal = AbortSignal.timeout(this.timeoutMs);
    try {
      if (b === "documents" && !(await this.bucketIsPrivate(b, signal))) return null;
      const res = await fetch(
        `${this.url}/storage/v1/object/sign/${encodeURIComponent(b)}/${k}`,
        {
          method: "POST",
          redirect: "error",
          cache: "no-store",
          signal,
          headers: this.headers("application/json"),
          body: JSON.stringify({ expiresIn: expiresInSeconds }),
        }
      );
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { signedURL?: string; signedUrl?: string } | null;
      const signed = data?.signedURL ?? data?.signedUrl;
      if (typeof signed !== "string" || signed.startsWith("//")) return null;
      const root = new URL(this.url);
      const expected = new URL(`${this.url}/storage/v1/object/sign/${encodeURIComponent(b)}/${k}`);
      const url = new URL(signed.startsWith("/object/sign/") ? `${this.url}/storage/v1${signed}` : signed, this.url);
      if (url.protocol !== "https:" || url.origin !== root.origin || url.username || url.password || url.hash ||
          url.pathname !== expected.pathname || !url.searchParams.get("token")) return null;
      return url.href;
    } catch {
      return null;
    }
  }

  getPublicUrl(key: string, bucket?: string): string | null {
    if (!this.isConfigured) return null;
    const b = this.resolveBucket(key, bucket);
    if (b === "documents") return null;
    const k = encodedStorageKey(key);
    return k ? `${this.url}/storage/v1/object/public/${encodeURIComponent(b)}/${k}` : null;
  }
}
