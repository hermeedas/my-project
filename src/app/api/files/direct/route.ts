import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { NextResponse, type NextRequest } from 'next/server';
import { db } from '@/db';
import { isUuid } from '@/core/validation/identifiers';
import { RATE_LIMITS } from '@/core/security/rateLimiter';
import { configuredS3Provider, isS3WriteProvider } from '@/services/storage/arvan-s3';
import { scanUpload, uploadScanPolicy } from '@/services/storage/upload-scan';
import { MAX_UPLOAD_BYTES } from '@/services/storage/file-limits';
import { extFromMime, validateFileFormat } from '@/services/storage/file-signature';
import { storedFiles } from '@/db/schema';
import { chatError, readChatJson, requireChatCaller, CHAT_PRIVATE } from '../../_lib/chat-access';
import { enforceRateLimit } from '../../_lib/rate-limit';
import { accessUrlForFile, bucketForFolder, randomObjectKey } from '../../_lib/files';
import { safeServiceErrorCode } from '@/core/observability/error-code';

const imageTypes = new Set(['image/jpeg','image/png','image/webp','image/gif']);
let finalizations = 0;
type Intent = { object_key: string; folder: string; content_type: string; byte_size: number; sha256: string; status: string; stored_file_id: string | null };
const ok = (data: object) => NextResponse.json({ success: true, data }, { headers: CHAT_PRIVATE });

export async function POST(req: NextRequest) {
  if ((process.env.KARIXO_S3_DIRECT_UPLOAD_ENABLED ?? process.env.ARVAN_DIRECT_UPLOAD_ENABLED) !== 'true' || !isS3WriteProvider(process.env.STORAGE_PROVIDER)) return chatError(404, 'NOT_FOUND');
  const auth = await requireChatCaller(req);
  if (!auth.ok) return auth.res;
  const user = auth.callerUser.user;
  const body = await readChatJson(req);
  if (!body) return chatError(400, 'INVALID_INPUT');
  const adapter = configuredS3Provider();
  try {
    if (body.action === 'prepare') {
      const { folder, mime, bytes, sha256 } = body;
      if (typeof folder !== 'string' || !['avatars','portfolios','requests'].includes(folder) ||
          (folder === 'portfolios' && user.role !== 'specialist') || (folder === 'requests' && user.role !== 'client') ||
          typeof mime !== 'string' || !(imageTypes.has(mime) || (folder === 'requests' && mime === 'application/pdf')) ||
          !Number.isSafeInteger(bytes) || Number(bytes) < 12 || Number(bytes) > MAX_UPLOAD_BYTES ||
          typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) return chatError(400, 'INVALID_FILE');
      const limit = await enforceRateLimit(req, 'file:upload', RATE_LIMITS.fileUpload, user.id);
      if (limit) return limit;
      const key = randomObjectKey(`${folder}/${adapter.name}/v1`, extFromMime(mime));
      const upload = await adapter.signStagedUpload(key, bucketForFolder(folder), mime, Number(bytes), sha256);
      if (!upload) return chatError(503, 'UPLOAD_UNAVAILABLE');
      const { rows: [intent] } = await db.execute<{ id: string }>(sql`INSERT INTO public.direct_upload_intents
        (owner_user_id, folder, object_key, content_type, byte_size, sha256, expires_at)
        VALUES (${user.id}, ${folder}, ${key}, ${mime}, ${bytes}, ${sha256}, clock_timestamp() + interval '3 minutes') RETURNING id`);
      return ok({ id: intent.id, ...upload });
    }
    if (body.action !== 'complete' || !isUuid(body.id)) return chatError(400, 'INVALID_INPUT');
    const limit = await enforceRateLimit(req, 'file:direct-complete', RATE_LIMITS.fileUpload, user.id);
    if (limit) return limit;
    const id = body.id;
    if (finalizations >= 4) return chatError(503, 'UPLOAD_BUSY');
    finalizations++;
    try {
      const { rows: [intent] } = await db.execute<Intent>(sql`UPDATE public.direct_upload_intents
        SET status='processing' WHERE id=${id} AND owner_user_id=${user.id} AND status='pending' AND expires_at>clock_timestamp()
        RETURNING *`);
      if (!intent) {
        const { rows: [current] } = await db.execute<Intent>(sql`SELECT stored_file_id,status FROM public.direct_upload_intents WHERE id=${id} AND owner_user_id=${user.id}`);
        return current?.status === 'published' && current.stored_file_id
          ? ok({ id: current.stored_file_id, url: accessUrlForFile(current.stored_file_id) }) : chatError(409, 'UPLOAD_NOT_AVAILABLE');
      }
      const mark = (status: 'rejected' | 'pending' | 'unconfirmed') => db.execute(sql`UPDATE public.direct_upload_intents
        SET status=${status} WHERE id=${id} AND owner_user_id=${user.id} AND status='processing'`);
      try {
        const bucket = bucketForFolder(intent.folder);
        const bytes = await adapter.readStagedUpload(intent.object_key, bucket, intent.byte_size);
        if (!bytes) { await mark('pending'); return chatError(409, 'UPLOAD_BYTES_UNAVAILABLE'); }
        if (createHash('sha256').update(bytes).digest('hex') !== intent.sha256 || !await validateFileFormat(bytes, intent.content_type)) {
          await mark('rejected'); return chatError(400, 'INVALID_FILE');
        }
        const scan = await scanUpload(bytes);
        if (scan !== 'clean' && !(scan === 'unavailable' && uploadScanPolicy() === 'allow-unscanned')) {
          await mark(scan === 'infected' ? 'rejected' : 'pending');
          return chatError(scan === 'infected' ? 400 : 503, scan === 'infected' ? 'INVALID_FILE' : 'UPLOAD_SCAN_UNAVAILABLE');
        }
        if (scan !== 'clean') {
          console.warn('[direct-upload] malware scan skipped — KARIXO_UPLOAD_SCAN_POLICY=allow-unscanned');
        }
        const visibility = bucket === 'attachments' ? 'private' : 'public';
        const result = await adapter.upload({ key: intent.object_key, bucket, data: bytes, contentType: intent.content_type, public: visibility === 'public' });
        if (!result.success) { await mark('unconfirmed'); return chatError(503, 'UPLOAD_OUTCOME_UNCONFIRMED'); }
        const file = await db.transaction(async (tx) => {
          const [file] = await tx.insert(storedFiles).values({ ownerUserId: user.id, bucket, objectKey: intent.object_key,
            folder: intent.folder, byteSize: intent.byte_size, contentType: intent.content_type, visibility }).returning({ id: storedFiles.id });
          await tx.execute(sql`UPDATE public.direct_upload_intents SET status='published', stored_file_id=${file.id}
            WHERE id=${id} AND owner_user_id=${user.id} AND status='processing'`);
          return file;
        });
        return ok({ id: file.id, url: accessUrlForFile(file.id) });
      } catch (error) {
        console.warn('[direct-upload] finalization failed', { code: safeServiceErrorCode(error) });
        await mark('unconfirmed').catch(() => {});
        return chatError(503, 'UPLOAD_OUTCOME_UNCONFIRMED');
      }
    } finally { finalizations--; }
  } catch (error) {
    console.warn('[direct-upload] request failed', { code: safeServiceErrorCode(error) });
    return chatError(503, 'UPLOAD_UNAVAILABLE');
  }
}
