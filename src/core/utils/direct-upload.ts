import { validateUploadFile } from "@/services/storage/file-limits";

/** Browser-only, optional staging path. No authentication headers cross to S3. */
export function canUploadDirect(blob: Blob, folder: string) {
  return !validateUploadFile(blob) && !!(process.env.NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN ?? process.env.NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN) && !!globalThis.crypto?.subtle && blob.size >= 256 * 1024 &&
    ['avatars','portfolio','portfolios','requests'].includes(folder);
}

export async function uploadDirect(blob: Blob, folder: string, authHeaders: () => Record<string,string>): Promise<string | null> {
  if (validateUploadFile(blob) || !['avatars','portfolio','portfolios','requests'].includes(folder)) return null;
  try {
    const origin = new URL((process.env.NEXT_PUBLIC_KARIXO_S3_DIRECT_ORIGIN ?? process.env.NEXT_PUBLIC_ARVAN_DIRECT_ORIGIN) ?? '');
    if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`) return null;
    const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), b => b.toString(16).padStart(2,'0')).join('');
    const api = (body: object) => fetch('/api/files/direct', { method: 'POST', headers: { ...authHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify(body), cache: 'no-store', signal: AbortSignal.timeout(25_000) });
    const intent = await api({ action: 'prepare', folder: folder === 'portfolio' ? 'portfolios' : folder, mime: blob.type, bytes: blob.size, sha256 });
    if (!intent.ok) return null;
    const { data } = await intent.json();
    if (typeof data?.id !== 'string' || typeof data.url !== 'string' || new URL(data.url).origin !== origin.origin) return null;
    const put = await fetch(data.url, { method: 'PUT', body: blob, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': blob.type, 'If-None-Match': '*', 'x-amz-content-sha256': sha256 }, signal: AbortSignal.timeout(45_000) });
    if (!put.ok) return null;
    const complete = await api({ action: 'complete', id: data.id });
    if (!complete.ok) return null;
    const { data: result } = await complete.json();
    return typeof result?.url === 'string' && /^\/api\/files\/[a-f0-9-]{36}$/.test(result.url) ? result.url : null;
  } catch { return null; }
}
