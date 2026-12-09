import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { basicBillPlan, billingTerms, invoiceTotal, isZibalTrack, type BasicOperation } from "@/core/identity/billing";
import { IDENTITY_POLICY, canonicalMobile, result, type Evidence, type IdentityClaim, type IdentitySubject } from "@/core/identity/domain";
import { identityClaimFingerprint, identityFingerprint } from "./otp-proof";
import { freshOtp, IdentityPilot, type PilotActor } from "./pilot";
import { identityTransaction } from "./transactions";
import { openIdentityData, sealIdentityData } from "./sealed";
import type { IdentityDispatchBoundary, IdentityProvider } from "./apiir";

export class BillingError extends Error {
  constructor(readonly code:string,readonly status=409){super(code);}
}
export interface InvoiceGateway {
  createIdentityCheckout(id:string, amount:number, callback:string):Promise<string|null>;
  matchIdentityReport?(track:string,id:string,amount:number):Promise<boolean>;
  verifyIdentityCheckout(track:string,id:string,amount:number):Promise<{kind:"confirmed";reference:string}|{kind:"retry"|"review"|"unpaid"}>;
}
type Order={id:string; user_id:string|null; session_id:string|null; profile_version:number; claim_fingerprint:string; policy_version:string; status:string;
  total:number; subject_role_epoch:number|null; verify_claim:string|null; terms_version:string; track_id:string|null; bank_reference:string|null; expires_at:Date; changed_at:Date; paid_at:Date|null; payload:Buffer|null};
type Tariff={id:string;operation:string;version:number;label:string;unit_amount:number;enabled:boolean;valid_until:Date;failed_charge:string};
type InvoiceView=Pick<Order,"id"|"status"|"total"|"track_id"|"expires_at"|"paid_at"> & {currency:"TOMAN";calculated_at:Date;terms_version:string;case_id:string|null;paid_amount:number|null;execution_paused:boolean;can_reconcile:boolean};
type LineView={id:string;operation:string;label:string;tariff_version:number;unit_amount:number;quantity:number;status:string;actual_cost:number|null;refund_status:string;refunded_amount:number;tariff_valid_until:Date};
type Account={id:string; identity_role_epoch:number; phone:string; session_id:string; phone_fingerprint:string|null; issued_at:Date|null; version:number; state:string;
  saved_claim:string|null; saved_phone:string|null; saved_national:string|null; saved_policy:string|null; expires_at:Date|null};

export async function billingAudit(c:PoolClient,actor:string|null,action:string,id:string|null,metadata:object={},amount:number|null=null) {
  await c.query(`INSERT INTO financial_audit_logs(actor_id,action,entity_type,entity_id,currency,amount_minor,metadata)
    VALUES($1,$2,'identity_billing',$3,'TOMAN',$4,$5)`,[actor,action,id,amount,JSON.stringify(metadata)]);
}

async function account(c:PoolClient,actor:PilotActor):Promise<Account> {
  // Lock user before profile/order, as in the legacy pilot. Do not require an
  // identity profile to exist yet; the pilot owns that model and its creation.
  const {rows:[user]}=await c.query(`SELECT u.id,u.identity_role_epoch,u.phone,s.id session_id,p.phone_fingerprint,CASE WHEN p.live_delivery THEN p.issued_at END issued_at
    FROM users u JOIN sessions s ON s.user_id=u.id LEFT JOIN identity_otp_session_proofs p ON p.session_id=s.id
    WHERE u.id=$1 AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
      AND u.role='specialist' AND u.is_active AND u.is_verified AND u.deleted_at IS NULL AND u.suspended_at IS NULL FOR UPDATE OF u`,[actor.id,actor.tokenHash]);
  if(!user) throw new BillingError("ACCOUNT_REQUIRED",403);
  const {rows:[profile]}=await c.query(`SELECT version,state,claim_fingerprint saved_claim,phone_fingerprint saved_phone,national_fingerprint saved_national,
    policy_version saved_policy,expires_at FROM identity_profiles WHERE user_id=$1 FOR UPDATE`,[actor.id]);
  return {...user,version:1,state:"UNVERIFIED",...profile} as Account;
}

async function sales(c:PoolClient,extra:number) {
  const {rows:[control]}=await c.query(`SELECT *,checked_at>clock_timestamp()-interval '24 hours' fresh,worker_seen_at>clock_timestamp()-interval '2 minutes' worker_ready FROM identity_billing_control WHERE singleton FOR UPDATE`);
  if(!control?.sales_enabled||!control.execution_enabled||!control.worker_ready||!control.fresh||control.reported_credit===null) throw new BillingError("SALES_PAUSED",503);
  // A manual report is not an online balance. Conservatively reserve all
  // nonterminal attempts and all paid invoices since the latest report.
  const {rows:[{reserved}]}=await c.query(`SELECT coalesce(sum(total),0)::text reserved FROM identity_invoices WHERE
    status IN ('CREATING','AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW','QUEUED','PROCESSING') OR
    (status='FINISHED' AND finished_at >= $1)`,[control.checked_at]);
  if(BigInt(control.reported_credit)-BigInt(reserved)-BigInt(extra)<BigInt(control.minimum_credit)) throw new BillingError("CREDIT_LOW",503);
}

async function executionSlot(c:PoolClient,actorId:string) {
  // Same lock as the existing pilot cap. Checkout already holds the control
  // row, so concurrent sales count each other before another gateway request.
  await c.query("SELECT pg_advisory_xact_lock(2356123,1)");
  const {rows:[budget]}=await c.query(`SELECT
    (SELECT count(*) FROM identity_attempt_budget WHERE reserved_at>now()-interval '24 hours')::int used,
    (SELECT count(*) FROM identity_invoices i WHERE i.expires_at>clock_timestamp()
      AND i.status IN ('CREATING','AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW','QUEUED','PROCESSING')
      AND NOT EXISTS (SELECT 1 FROM identity_verification_cases v WHERE v.user_id=i.user_id AND v.idempotency_key=i.id))::int reserved,
    (SELECT count(*) FROM identity_verification_cases WHERE user_id=$1 AND created_at>now()-interval '24 hours')::int per_user,
    EXISTS (SELECT 1 FROM identity_verification_cases WHERE user_id=$1 AND kind='BASIC' AND scope='' AND status='PENDING'
      AND created_at>now()-interval '120 seconds') pending`,[actorId]);
  if(budget.pending)throw new BillingError("CASE_IN_PROGRESS");
  if(budget.used+budget.reserved>=20||budget.per_user>=3)throw new BillingError("BUDGET_LIMIT",429);
}

async function closeLines(c:PoolClient,id:string,includeStarted:boolean) {
  await c.query(`UPDATE identity_invoice_items SET status='CANCELLED',completed_at=clock_timestamp(),actual_cost=0,
    refund_status=CASE WHEN unit_amount>0 THEN 'ELIGIBLE' ELSE 'NONE' END
    WHERE invoice_id=$1 AND status IN ('NOT_STARTED','QUEUED')`,[id]);
  if(includeStarted) await c.query(`UPDATE identity_invoice_items SET status='MANUAL_REVIEW',completed_at=clock_timestamp()
    WHERE invoice_id=$1 AND status='PROCESSING'`,[id]);
}

export class IdentityBilling {
  constructor(private readonly pool:Pool,private readonly key:Buffer,private readonly encryption:Buffer){}
  private tx<T>(run:(c:PoolClient)=>Promise<T>){return identityTransaction(this.pool,run);}

  async view(user:string,id?:string) {
    const {rows:[order]}=await this.pool.query<InvoiceView>(`SELECT id,CASE WHEN status='QUOTED' AND (terms_version<>$3 OR expires_at<=clock_timestamp()+interval '90 seconds'
      OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=user_id AND u.role='specialist' AND u.identity_role_epoch=subject_role_epoch)) THEN 'EXPIRED' ELSE status END status,total,currency,calculated_at,expires_at,terms_version,paid_at,paid_amount,case_id,
      CASE WHEN status='AWAITING_PAYMENT' AND expires_at>clock_timestamp() AND EXISTS(SELECT 1 FROM users u WHERE u.id=user_id AND u.role='specialist' AND u.identity_role_epoch=subject_role_epoch) THEN track_id END track_id,
      status IN ('AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW') AND track_id IS NOT NULL can_reconcile,
      status='QUEUED' AND NOT EXISTS (SELECT 1 FROM identity_billing_control WHERE singleton AND execution_enabled
        AND worker_seen_at>clock_timestamp()-interval '2 minutes') execution_paused FROM identity_invoices WHERE user_id=$1 AND ($2::uuid IS NULL OR id=$2)
      ORDER BY calculated_at DESC,id DESC LIMIT 1`,[user,id??null,billingTerms]);
    if(!order)return null;
    const {rows:items}=await this.pool.query<LineView>(`SELECT id,operation,label,tariff_version,unit_amount,quantity,status,actual_cost,refund_status,refunded_amount,tariff_valid_until
      FROM identity_invoice_items WHERE invoice_id=$1 ORDER BY CASE operation WHEN 'Shahkar' THEN 0 ELSE 1 END,operation`,[order.id]);
    const {track_id,...safe}=order;
    return {...safe,paymentUrl:track_id ? `https://gateway.zibal.ir/start/${track_id}`:null,items};
  }

  async quote(actor:PilotActor,claim:IdentityClaim,available:(subject:IdentitySubject)=>boolean) {
    return this.tx(async c=>{
      const a=await account(c,actor), mobile=canonicalMobile(a.phone);
      if(!mobile||!freshOtp(a,Date.now(),this.key))throw new BillingError("FRESH_OTP_REQUIRED",403);
      const subject={...claim,mobile}, fingerprint=identityClaimFingerprint(this.key,subject);
      if(a.state==="CHANGE_REVIEW" || (a.saved_claim && a.saved_claim!==fingerprint) ||
        (a.saved_national && a.saved_national!==identityFingerprint(this.key,"national",claim.nationalCode)) ||
        (a.saved_phone && a.saved_phone!==identityFingerprint(this.key,"phone",mobile))) throw new BillingError("CHANGE_REVIEW");
      const plan=basicBillPlan(a.state==="VERIFIED" && a.saved_claim===fingerprint && a.saved_policy===IDENTITY_POLICY && (a.expires_at?.getTime()??0)>Date.now());
      if(!plan.length)return null;
      await c.query(`UPDATE identity_invoices SET status='EXPIRED',payload=NULL,changed_at=clock_timestamp()
        WHERE user_id=$1 AND status='QUOTED' AND (expires_at<=clock_timestamp()+interval '90 seconds' OR session_id IS DISTINCT FROM $2 OR profile_version<>$3
          OR policy_version<>$4 OR terms_version<>$5 OR claim_fingerprint<>$6 OR subject_role_epoch IS DISTINCT FROM $7)`,[a.id,a.session_id,a.version,IDENTITY_POLICY,billingTerms,fingerprint,a.identity_role_epoch]);
      const prior=(await c.query<Order>(`SELECT * FROM identity_invoices WHERE user_id=$1 AND status NOT IN ('FINISHED','EXPIRED') FOR UPDATE`,[a.id])).rows[0];
      if(prior){
        if(prior.session_id!==a.session_id||prior.claim_fingerprint!==fingerprint||prior.profile_version!==a.version) throw new BillingError("EXISTING_INVOICE");
        return prior.id;
      }
      if((await c.query(`SELECT 1 FROM identity_invoices i JOIN identity_invoice_items l ON i.id=l.invoice_id
        WHERE i.user_id=$1 AND i.status='FINISHED' AND l.dispatched_at IS NOT NULL AND l.actual_cost IS NULL LIMIT 1`,[a.id])).rowCount) throw new BillingError("PREVIOUS_COST_UNRESOLVED");
      if(!available(subject)) throw new BillingError("CAPABILITY_NOT_READY",503);
      const {rows:tariffs}=await c.query<Tariff>(`SELECT DISTINCT ON(operation) * FROM identity_tariffs
        WHERE operation=ANY($1) AND effective_at<=clock_timestamp() ORDER BY operation,(source='CONTRACT') DESC,version DESC`,[plan]);
      if(tariffs.length!==plan.length||tariffs.some(t=>!t.enabled || t.valid_until.getTime()<Date.now()+30_000))throw new BillingError("TARIFF_UNCONFIRMED",503);
      const total=invoiceTotal(tariffs);
      // Zero-total policy has no checkout: never create a fake transaction.
      if(total===0)throw new BillingError("NO_PAID_SERVICE");
      await sales(c,total);
      await executionSlot(c,a.id);
      const id=randomUUID(), until=new Date(Math.min(Date.now()+5*60_000,a.issued_at!.getTime()+10*60_000,...tariffs.map(t=>t.valid_until.getTime())));
      if(until.getTime()-Date.now()<90_000)throw new BillingError("FRESH_OTP_REQUIRED",403);
      await c.query(`INSERT INTO identity_invoices(id,user_id,session_id,profile_version,claim_fingerprint,policy_version,terms_version,payload,total,status,expires_at,subject_role_epoch)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'QUOTED',$10,$11)`,[id,a.id,a.session_id,a.version,fingerprint,IDENTITY_POLICY,billingTerms,sealIdentityData(this.encryption,`invoice:${id}`,claim),total,until,a.identity_role_epoch]);
      for(const t of tariffs)await c.query(`INSERT INTO identity_invoice_items(invoice_id,operation,tariff_id,tariff_version,label,unit_amount,failed_charge,tariff_valid_until)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[id,t.operation,t.id,t.version,t.label,t.unit_amount,t.failed_charge,t.valid_until]);
      await billingAudit(c,a.id,"IDENTITY_QUOTE",id,{operations:plan},total);
      return id;
    });
  }

  async checkout(actor:PilotActor,id:string,terms:string,gateway:InvoiceGateway,callback:string,available:(subject:IdentitySubject)=>boolean) {
    const total=await this.tx(async c=>{
      const a=await account(c,actor);
      const {rows:[row]}=await c.query<Order>(`SELECT * FROM identity_invoices WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,a.id]);
      if(!row||row.session_id!==a.session_id)throw new BillingError("NOT_FOUND",404);
      if(row.status!=="QUOTED")return null;
      if(row.expires_at.getTime()<=Date.now()||terms!==billingTerms||row.terms_version!==terms||row.profile_version!==a.version||row.subject_role_epoch!==a.identity_role_epoch||row.policy_version!==IDENTITY_POLICY||a.state==="CHANGE_REVIEW"||!freshOtp(a,Date.now(),this.key))throw new BillingError("QUOTE_EXPIRED");
      const claim=openIdentityData<IdentityClaim>(this.encryption,`invoice:${id}`,row.payload!);
      const mobile=canonicalMobile(a.phone);
      if(!mobile||identityClaimFingerprint(this.key,{...claim,mobile})!==row.claim_fingerprint||!available({...claim,mobile}))throw new BillingError("CAPABILITY_NOT_READY",503);
      if(a.state==="VERIFIED" && a.saved_claim===row.claim_fingerprint && a.saved_policy===IDENTITY_POLICY && (a.expires_at?.getTime()??0)>Date.now())throw new BillingError("NO_PAID_SERVICE");
      await sales(c,row.total);
      await executionSlot(c,a.id);
      if(row.expires_at.getTime()-Date.now()<90_000)throw new BillingError("CHECKOUT_WINDOW_SHORT");
      await c.query(`UPDATE identity_invoices SET status='CREATING',consented_at=clock_timestamp(),changed_at=clock_timestamp() WHERE id=$1`,[id]);
      await billingAudit(c,a.id,"IDENTITY_CHECKOUT_RESERVED",id,{terms},row.total);
      return row.total;
    });
    if(total===null)return;
    let track:string|null=null;
    try {track=await gateway.createIdentityCheckout(id,total,callback);} catch { /* unknown commit at gateway */ }
    await this.tx(async c=>{
      const user=await c.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[actor.id]);
      const {rows:[row]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[id]);
      if(row.status!=="CREATING")return;
      const valid=track && isZibalTrack(track) && await this.reserveTrack(c,track,id) ? track : null;
      await c.query(`UPDATE identity_invoices SET status=$2,track_id=$3,changed_at=clock_timestamp() WHERE id=$1`,[id,valid?"AWAITING_PAYMENT":"PAYMENT_REVIEW",valid]);
      await billingAudit(c,user.rowCount?actor.id:null,valid?"IDENTITY_GATEWAY_CREATED":"IDENTITY_GATEWAY_CREATE_UNKNOWN",id,{},total);
    });
  }

  private async reserveTrack(c:PoolClient,track:string,id:string) {
    await c.query("SELECT pg_advisory_xact_lock(hashtext('identity_zibal_track'),hashtext($1))",[track]);
    return !(await c.query("SELECT 1 FROM identity_invoices WHERE track_id=$1 AND id<>$2",[track,id])).rowCount;
  }

  async confirm(track:string,gateway:InvoiceGateway,reconcile=false) {
    if(!isZibalTrack(track))return;
    const claimed=await this.tx(async c=>{
      const {rows:[row]}=await c.query<Order>(`UPDATE identity_invoices SET status='VERIFYING',verify_claim=gen_random_uuid(),changed_at=clock_timestamp()
        WHERE track_id=$1 AND (status='AWAITING_PAYMENT' OR ($2 AND status='PAYMENT_REVIEW') OR (status='VERIFYING' AND changed_at<clock_timestamp()-interval '30 seconds')) RETURNING *`,[track,reconcile]);
      return row;
    });
    if(claimed)await this.verifyClaimed(claimed,track,gateway);
  }

  private async verifyClaimed(claimed:Order,track:string,gateway:InvoiceGateway, recovery=false) {
    let proof:Awaited<ReturnType<InvoiceGateway["verifyIdentityCheckout"]>>={kind:"retry"};
    try{
      if(!recovery || (gateway.matchIdentityReport && await gateway.matchIdentityReport(track,claimed.id,claimed.total))) {
        proof=await gateway.verifyIdentityCheckout(track,claimed.id,claimed.total);
      }
    }catch{/* do not act on ambiguity */}
    return this.tx(async c=>{
      // Serialize checkout/role writes/verification in user -> invoice order.
      const {rows:[account]}=await c.query<{identity_role_epoch:number}>(`SELECT identity_role_epoch FROM users
        WHERE id=$1 AND role='specialist' AND is_active AND is_verified AND deleted_at IS NULL AND suspended_at IS NULL FOR UPDATE`,[claimed.user_id]);
      const {rows:[row]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[claimed.id]);
      if(!row || row.status!=="VERIFYING" || !claimed.verify_claim || row.verify_claim!==claimed.verify_claim)return;
      if(proof.kind!=="confirmed"){
        // 202 only says the attempt was unpaid/failed at Verify time. Do
        // not retire the track or create a replacement based on that signal.
        const unpaid=proof.kind==="unpaid" && !recovery && row.expires_at.getTime()>Date.now();
        await c.query("UPDATE identity_invoices SET status=$2,changed_at=clock_timestamp() WHERE id=$1",[row.id,unpaid?"AWAITING_PAYMENT":"PAYMENT_REVIEW"]);
        await billingAudit(c,null,proof.kind==="unpaid"?"IDENTITY_VERIFY_UNPAID":proof.kind==="review"?"IDENTITY_VERIFY_MISMATCH":"IDENTITY_VERIFY_UNCONFIRMED",row.id);
        return false;
      }
      if(recovery && !await this.reserveTrack(c,track,row.id)){
        await c.query("UPDATE identity_invoices SET status='PAYMENT_REVIEW',changed_at=clock_timestamp() WHERE id=$1",[row.id]);
        await billingAudit(c,null,"IDENTITY_VERIFY_TRACK_CONFLICT",row.id);
        return false;
      }
      await c.query("SELECT pg_advisory_xact_lock(hashtext('identity_zibal_ref'),hashtext($1))",[proof.reference]);
      if((await c.query("SELECT 1 FROM identity_invoices WHERE bank_reference=$1 AND id<>$2",[proof.reference,row.id])).rowCount){
        await c.query("UPDATE identity_invoices SET status='PAYMENT_REVIEW',changed_at=clock_timestamp() WHERE id=$1",[row.id]);
        await billingAudit(c,null,"IDENTITY_VERIFY_REFERENCE_CONFLICT",row.id);
        return;
      }
      // A legacy checkout or a role change must not prevent recording money
      // already captured by Zibal. It does prevent authorizing a KYC job.
      const eligible=!!account && row.user_id===claimed.user_id && account.identity_role_epoch===row.subject_role_epoch;
      const late=!eligible||row.expires_at.getTime()<=Date.now()||!row.session_id||!row.payload;
      await c.query(`UPDATE identity_invoices SET status=$2,paid_at=clock_timestamp(),paid_amount=total,bank_reference=$3,changed_at=clock_timestamp(),track_id=$5,
        payload=CASE WHEN $4 THEN NULL ELSE payload END,finished_at=CASE WHEN $4 THEN clock_timestamp() END WHERE id=$1`,[row.id,late?"FINISHED":"QUEUED",proof.reference,late,track]);
      if(late)await closeLines(c,row.id,false);
      else await c.query("UPDATE identity_invoice_items SET status='QUEUED' WHERE invoice_id=$1 AND status='NOT_STARTED'",[row.id]);
      await billingAudit(c,null,late?"IDENTITY_PAID_HELD":"IDENTITY_PAID_AND_QUEUED",row.id,{recovery},row.total);
      return true;
    });
  }

  async reconcileOwned(user:string,id:string,gateway:InvoiceGateway) {
    const row=(await this.pool.query<{track_id:string|null}>("SELECT track_id FROM identity_invoices WHERE id=$1 AND user_id=$2",[id,user])).rows[0];
    if(!row)throw new BillingError("NOT_FOUND",404);
    if(row.track_id)await this.confirm(row.track_id,gateway,true);
  }

  async reconcileStaff(actor:string,id:string,gateway:InvoiceGateway) {
    const track=await this.tx(async c=>{
      const {rows:[row]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[id]);
      if(!row?.track_id||!["PAYMENT_REVIEW","AWAITING_PAYMENT","VERIFYING"].includes(row.status))throw new BillingError("TRACK_NOT_RECONCILABLE");
      await billingAudit(c,actor,"IDENTITY_MANUAL_VERIFY_REQUEST",row.id);
      return row.track_id;
    });
    await this.confirm(track,gateway,true);
  }

  async recoverStaff(actor:string,id:string,candidate:string,reference:string,gateway:InvoiceGateway) {
    if(!gateway.matchIdentityReport)throw new BillingError("REPORT_UNAVAILABLE",503);
    if(!isZibalTrack(candidate))throw new BillingError("TRACK_NOT_RECONCILABLE",400);
    const claimed=await this.tx(async c=>{
      const {rows:[row]}=await c.query<Order>(`UPDATE identity_invoices SET status='VERIFYING',verify_claim=gen_random_uuid(),changed_at=clock_timestamp()
        WHERE id=$1 AND track_id IS NULL AND (status='PAYMENT_REVIEW' OR
          (status IN ('CREATING','VERIFYING') AND changed_at<clock_timestamp()-interval '30 seconds')) RETURNING *`,[id]);
      if(!row)throw new BillingError("TRACK_NOT_RECONCILABLE");
      await billingAudit(c,actor,"IDENTITY_TRACK_RECOVERY_REQUEST",row.id,{reference,candidate});
      return row;
    });
    // The operator's lookup is only a hint; the provider must prove the exact
    // invoice before the candidate becomes its stored payment identifier.
    if(!await this.verifyClaimed(claimed,candidate,gateway,true))throw new BillingError("PAYMENT_STILL_UNKNOWN");
  }

  async workOne(provider:IdentityProvider,ready=true) {
    await this.pool.query("UPDATE identity_billing_control SET worker_seen_at=CASE WHEN $1 THEN clock_timestamp() END WHERE singleton",[ready]);
    const job=await this.tx(async c=>{
      const {rows:[stale]}=await c.query<{id:string}>(`SELECT id FROM identity_invoices WHERE status='PROCESSING' AND changed_at<clock_timestamp()-interval '10 minutes'
        ORDER BY changed_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
      if(stale){await closeLines(c,stale.id,true);await this.finish(c,stale.id,"IDENTITY_DISPATCH_UNKNOWN");return null;}
      // Paid jobs wait when execution is paused. Clear encrypted payloads from
      // abandoned quotes/creation attempts; preserve monetary reconciliation.
      await c.query(`UPDATE identity_invoices SET payload=NULL,status=CASE WHEN status='QUOTED' THEN 'EXPIRED' WHEN status IN ('CREATING','AWAITING_PAYMENT') THEN 'PAYMENT_REVIEW' ELSE status END
        WHERE payload IS NOT NULL AND expires_at<clock_timestamp() AND status IN ('QUOTED','CREATING','AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW')`);
      const {rows:[row]}=await c.query<Order & {specialist_subject:boolean}>(`SELECT i.*,EXISTS(SELECT 1 FROM users u WHERE u.id=i.user_id AND u.role='specialist' AND u.identity_role_epoch=i.subject_role_epoch) specialist_subject
        FROM identity_invoices i WHERE status='QUEUED' AND paid_at IS NOT NULL
        AND (i.expires_at<=clock_timestamp() OR NOT EXISTS(SELECT 1 FROM users u WHERE u.id=i.user_id AND u.role='specialist' AND u.identity_role_epoch=i.subject_role_epoch) OR ($1 AND EXISTS (SELECT 1 FROM identity_billing_control WHERE singleton AND execution_enabled)))
        ORDER BY paid_at,id LIMIT 1 FOR UPDATE OF i SKIP LOCKED`,[ready]);
      if(!row)return null;
      if(!row.specialist_subject||row.expires_at.getTime()<=Date.now()||!row.payload||!row.session_id||!row.user_id){
        await closeLines(c,row.id,false);await this.finish(c,row.id,"IDENTITY_ORDER_NOT_EXECUTED");return null;
      }
      await c.query("UPDATE identity_invoices SET status='PROCESSING',payload=NULL,changed_at=clock_timestamp() WHERE id=$1",[row.id]);
      await billingAudit(c,null,"IDENTITY_JOB_CLAIMED",row.id);
      return row;
    });
    if(!job)return null;
    function startTransport(send:()=>Promise<Response>) {
      // Keep the user/invoice locks only until fetch is invoked, never while
      // waiting for an upstream response. Reservation was already committed.
      const pending=send();
      void pending.catch(()=>{}); // even if COMMIT fails, leave the cost unknown
      return {pending};
    }
    const current=async (c:PoolClient,subject:IdentitySubject)=>{
        // Check the exact subject as assembled by the existing pilot, not a
        // browser-provided list of lookup operations or flags.
        if(identityClaimFingerprint(this.key,subject)!==job.claim_fingerprint)return null;
        // The private job role is SELECT-only on users. This fixed RPC locks
        // only the active subject/session/profile attached to this processing
        // invoice; it avoids granting UPDATE(id) merely to satisfy PostgreSQL's
        // SELECT ... FOR UPDATE privilege check.
        const lock=await c.query(`SELECT public.karixo_identity_job_lock_subject($1::uuid,$2,$3,$4,$5) AS locked`,
          [job.id,job.user_id,job.session_id,job.subject_role_epoch,job.profile_version]);
        if(lock.rows[0]?.locked!==true)return null;
        const {rows:[live]}=await c.query(`SELECT u.phone,p.version,p.state,s.id session_id,o.phone_fingerprint,
          CASE WHEN o.live_delivery THEN o.issued_at END issued_at FROM users u JOIN sessions s ON s.user_id=u.id
          JOIN identity_profiles p ON p.user_id=u.id LEFT JOIN identity_otp_session_proofs o ON o.session_id=s.id
          WHERE u.id=$1 AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp() AND u.is_active AND u.is_verified
          AND u.deleted_at IS NULL AND u.suspended_at IS NULL AND u.role='specialist' AND u.identity_role_epoch=$3`,[job.user_id,job.session_id,job.subject_role_epoch]);
        if(!live||live.version!==job.profile_version||live.state==="CHANGE_REVIEW"||canonicalMobile(live.phone)!==subject.mobile||!freshOtp(live,Date.now(),this.key))return null;
        const {rows:[row]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[job.id]);
        if(!row||row.status!=="PROCESSING"||!row.paid_at||row.expires_at.getTime()<=Date.now())return null;
        const {rows:[{execution_enabled}]}=await c.query("SELECT execution_enabled FROM identity_billing_control WHERE singleton FOR SHARE");
        if(!execution_enabled)return null;
        return row;
    };
    const guarded=async (op:BasicOperation,subject:IdentitySubject,dispatch:(boundary:IdentityDispatchBoundary)=>Promise<Evidence>):Promise<Evidence>=>{
      const stamped=await this.tx(async c=>{
        const row=await current(c,subject);
        if(!row)return false;
        const {rows:[linked]}=await c.query(`UPDATE identity_invoices i SET case_id=v.id FROM identity_verification_cases v
          WHERE i.id=$1 AND v.idempotency_key=i.id AND v.user_id=i.user_id AND v.status='PENDING' RETURNING v.id`,[row.id]);
        if(!linked)return false;
        const {rows:[line]}=await c.query(`UPDATE identity_invoice_items SET status='PROCESSING',dispatched_at=clock_timestamp()
          WHERE invoice_id=$1 AND operation=$2 AND status='QUEUED' RETURNING id`,[row.id,op]);
        if(line)await billingAudit(c,null,"IDENTITY_LINE_DISPATCH_RESERVED",row.id,{operation:op,line:line.id,caseId:linked.id});
        return !!line;
      });
      if(!stamped)return result("CANCELLED","INVOICE_NOT_CURRENT");
      let e:Evidence;
      let opened=false;
      const boundary:IdentityDispatchBoundary=async send=>{
        const started=await this.tx(async c=>{
          const row=await current(c,subject);
          if(opened||!row||!(await c.query("SELECT 1 FROM identity_invoice_items WHERE invoice_id=$1 AND operation=$2 AND status='PROCESSING'",[row.id,op])).rowCount)return null;
          opened=true;
          return startTransport(send);
        });
        return started?.pending ?? null;
      };
      try{e=await dispatch(boundary);}catch{e=result("PROVIDER_UNAVAILABLE","OUTCOME_UNKNOWN");}
      const notSent=!opened && e.reason==="CAPABILITY_NOT_ENABLED" && e.source==="unavailable";
      await this.tx(async c=>{
        const {rows:[row]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[job.id]);
        if(row.status!=="PROCESSING")return;
        const status=notSent?"CANCELLED":e.status==="VERIFIED"&&e.source==="apiir-live"?"SUCCEEDED":e.status==="MISMATCH"&&e.source==="apiir-live"?"FAILED":
          e.status==="PROVIDER_UNAVAILABLE"||e.status==="PROVIDER_REJECTED"?e.status:"MANUAL_REVIEW";
        await c.query(`UPDATE identity_invoice_items SET status=$3,completed_at=clock_timestamp(),actual_cost=CASE WHEN $4 THEN 0 END,
          dispatched_at=CASE WHEN $4 THEN NULL ELSE dispatched_at END,
          refund_status=CASE WHEN $4 AND unit_amount>0 THEN 'ELIGIBLE' ELSE 'NONE' END WHERE invoice_id=$1 AND operation=$2 AND status='PROCESSING'`,[job.id,op,status,notSent]);
        await billingAudit(c,null,"IDENTITY_LINE_OUTCOME",job.id,{operation:op,status,source:e.source,notSent});
      });
      return e;
    };
    try {
      const {rows:[session]}=await this.pool.query(`SELECT s.token_hash,u.phone,coalesce(p.version,1) version FROM sessions s JOIN users u ON u.id=s.user_id
        LEFT JOIN identity_profiles p ON p.user_id=u.id WHERE s.id=$1 AND u.id=$2 AND u.role='specialist' AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()`,[job.session_id,job.user_id]);
      const claim=openIdentityData<IdentityClaim>(this.encryption,`invoice:${job.id}`,job.payload!);
      const mobile=canonicalMobile(session?.phone??"");
      if(session&&mobile&&session.version===job.profile_version&&job.policy_version===IDENTITY_POLICY&&identityClaimFingerprint(this.key,{...claim,mobile})===job.claim_fingerprint){
        await new IdentityPilot(this.pool,this.key,{
          ...provider,verifyMobileOwnership:s=>guarded("Shahkar",s,authorize=>provider.verifyMobileOwnership(s,authorize)),
          fetchIdentityInformation:s=>guarded("PersonInfo",s,authorize=>provider.fetchIdentityInformation(s,authorize)),
        }).verify({id:job.user_id!,tokenHash:session.token_hash},claim,job.id,job.profile_version,job.subject_role_epoch!,
          {invoiceId:job.id,sessionId:job.session_id!,roleEpoch:job.subject_role_epoch!,profileVersion:job.profile_version});
      }
    }catch{/* A timeout/crash never authorizes another potentially billable call. */}
    await this.tx(async c=>{
      const {rows:[current]}=await c.query<Order>("SELECT * FROM identity_invoices WHERE id=$1 FOR UPDATE",[job.id]);
      if(current.status!=="PROCESSING")return;
      await c.query(`UPDATE identity_invoices SET case_id=(SELECT id FROM identity_verification_cases WHERE user_id=$2 AND idempotency_key=$1::uuid)
        WHERE id=$1::uuid`,[job.id,job.user_id]);
      await closeLines(c,job.id,true);
      await this.finish(c,job.id,"IDENTITY_JOB_CLOSED");
    });
    return job.id;
  }

  private async finish(c:PoolClient,id:string,event:string){
    await c.query(`UPDATE identity_invoices SET status='FINISHED',payload=NULL,finished_at=clock_timestamp(),changed_at=clock_timestamp() WHERE id=$1`,[id]);
    await billingAudit(c,null,event,id);
  }
}
