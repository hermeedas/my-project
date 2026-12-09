import { identityTransaction } from "@/services/identity/transactions";
import { lockReviewer } from "@/services/identity/review";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { type NextRequest } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { PRIVATE_FOLDERS } from "@/app/api/_lib/files";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { storageService } from "@/services/storage/storage-service";
import { identityStaff, identityError, reject, reply } from "../../../_shared";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest, { params }: { params: Promise<{ caseId:string }> }) {
  try {
    if (!isSameOriginKivMutation(req)) return reject("ORIGIN_REQUIRED",403);
    const actor=await identityStaff(req,"scoped-read");
    if(actor.response) return actor.response;
    if(await enforceRateLimit(req,"identity-review-document",{max:20,windowMs:60_000},actor.id)) return reject("RATE_LIMITED",429);
    const p=z.uuid().safeParse((await params).caseId);
    if(!p.success) return reject("NOT_FOUND",404);
    return await identityTransaction(pool, async(c) => {
      await lockReviewer(c,actor,{type:"document",id:p.data});
      const {rows:[doc]}=await c.query(`SELECT f.object_key,f.folder FROM professional_credentials pc JOIN identity_verification_cases v ON v.id=pc.case_id
        JOIN users u ON u.id=v.user_id AND u.role='specialist' AND u.is_active AND u.deleted_at IS NULL AND u.suspended_at IS NULL
        JOIN verification_documents d ON d.id=pc.document_id JOIN specialist_profiles sp ON sp.id=d.specialist_id AND sp.user_id=v.user_id
        JOIN stored_files f ON d.file_url='/api/files/'||f.id::text AND f.owner_user_id=v.user_id AND f.visibility='private' AND f.bucket='documents'
        WHERE pc.case_id=$1 AND v.user_id<>$2 FOR SHARE OF pc,v,d,sp,f,u`,[p.data,actor.id]);
      if(!doc || !PRIVATE_FOLDERS.has(doc.folder.toLowerCase())) return reject("NOT_FOUND",404);
      const signed=await storageService.getSignedUrl(doc.object_key,60,"documents");
      if(!signed || !signed.startsWith("https://")) return reject("FILE_UNAVAILABLE",503);
      await c.query("INSERT INTO identity_staff_access_logs(actor_id,action,case_id) VALUES($1,'DOCUMENT_READ',$2)",[actor.id,p.data]);
      return reply({url:signed});
    });
  } catch(e) { return identityError(e); }
}
