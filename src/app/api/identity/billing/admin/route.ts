import { type NextRequest } from "next/server";
import { z } from "zod";
import { pool } from "@/db";
import { isZibalTrack, pricedOperations } from "@/core/identity/billing";
import { requireStaffAccess } from "@/app/api/_lib/authorization";
import { requireRecentStepUp } from "@/app/api/_lib/step-up";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { BillingError } from "@/services/identity/billing";
import { approveRefundReview,billingReport,publishTariff,pauseBilling,recordInvoiceCost,recordRefundFollowup,setBillingControl } from "@/services/identity/billing-admin";
import { boundedIdentityBody,reject,reply } from "../../_shared";
import { billingRuntime } from "../_configuration";

export const dynamic="force-dynamic";
const amount=z.number().int().min(0).max(1_000_000_000);
const ref=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/);
const utc=z.iso.datetime();
const owner=(actor:{role:string;id:string})=>actor.role==="super_admin" && (process.env.IDENTITY_BILLING_OWNER_IDS??"").split(",").some(id=>id.trim()===actor.id);
const form=z.discriminatedUnion("action",[
  z.strictObject({action:z.literal("tariff"),operation:z.enum(pricedOperations),label:z.string().trim().min(1).max(100),amount,enabled:z.boolean(),source:z.enum(["CONTRACT","OWNER_CONFIRMED"]),reference:ref,failedCharge:z.enum(["UNKNOWN","MAY_CHARGE","NO_CHARGE"]),validUntil:utc}),
  z.strictObject({action:z.literal("control"),sales:z.boolean(),execution:z.boolean(),reported:amount.nullable(),observedAt:utc.nullable(),minimum:amount,reference:ref,topup:amount.min(1).nullable(),topupAt:utc.nullable()}),
  z.strictObject({action:z.literal("switches"),sales:z.boolean(),execution:z.boolean(),reference:ref}),
  z.strictObject({action:z.literal("cost"),id:z.uuid(),cost:amount,reference:ref}),
  z.strictObject({action:z.literal("verify_payment"),id:z.uuid()}),
  z.strictObject({action:z.literal("recover_payment"),id:z.uuid(),track:z.string().refine(isZibalTrack),reference:ref}),
  z.strictObject({action:z.literal("refund_followup"),id:z.uuid(),reference:ref}),
  z.strictObject({action:z.literal("refund_review"),id:z.uuid(),reference:ref}),
]);
async function staff(req:NextRequest,permission:string){
  const auth=await requireStaffAccess(req,permission);
  if(!auth.ok)return {response:auth.res};
  if(!["admin","super_admin","financial_manager"].includes(auth.ctx.user.role))return {response:reject("FORBIDDEN",403)};
  if(!await billingRuntime())return {response:reject("NOT_FOUND",404)};
  const step=await requireRecentStepUp(req,auth.ctx.user.id);
  if(!step.ok)return {response:step.res??reject("STEP_UP_REQUIRED",403)};
  return {actor:auth.ctx.user};
}
export async function GET(req:NextRequest){
  try{
    const auth=await staff(req,"finance.transactions.view");if(auth.response)return auth.response;
    const limited=await enforceRateLimit(req,"identity-billing-report",{max:30,windowMs:60000},auth.actor.id);if(limited)return limited;
    const q=req.nextUrl.searchParams;
    const params=z.object({user:z.string().max(100).nullable(),operation:z.enum(pricedOperations).nullable(),status:z.enum(["QUOTED","EXPIRED","CREATING","AWAITING_PAYMENT","VERIFYING","PAYMENT_REVIEW","QUEUED","PROCESSING","FINISHED"]).nullable(),from:utc.nullable(),before:utc.nullable()}).safeParse({user:q.get("user"),operation:q.get("operation"),status:q.get("status"),from:q.get("from"),before:q.get("before")});
    if(!params.success)return reject("INVALID_FILTER",400);
    return reply({...await billingReport(pool,params.data),canConfigure:owner(auth.actor)});
  }catch{return reject("BILLING_UNAVAILABLE",503);}
}
export async function POST(req:NextRequest){
  try{
    if(!isSameOriginKivMutation(req))return reject("ORIGIN_REQUIRED",403);
    const parsed=form.safeParse(await boundedIdentityBody(req,4096));
    if(!parsed.success)return reject("INVALID_INPUT",400);
    const d=parsed.data;
    const auth=await staff(req,d.action.startsWith("refund_")?"finance.refund.manage":"finance.settlement.manage");if(auth.response)return auth.response;
    const limited=await enforceRateLimit(req,"identity-billing-admin-write",{max:12,windowMs:60000},auth.actor.id);if(limited)return limited;
    if(d.action!=="cost" && !owner(auth.actor))return reject("FORBIDDEN",403);
    if(d.action==="verify_payment"||d.action==="recover_payment"){
      const config=await billingRuntime();
      if(!config?.gateway)return reject("PAYMENT_UNAVAILABLE",503);
      if(d.action==="recover_payment"){
        if(!config.gateway.identityRecoveryEnabled)return reject("PAYMENT_RECOVERY_UNAVAILABLE",503);
        await config.service.recoverStaff(auth.actor.id,d.id,d.track,d.reference,config.gateway);
      }else await config.service.reconcileStaff(auth.actor.id,d.id,config.gateway);
    }else if(d.action==="switches")await pauseBilling(pool,auth.actor.id,d);
    else if(d.action==="tariff"||d.action==="control"){
      if(d.action==="tariff"){
        if(new Date(d.validUntil).getTime()<=Date.now()+30_000)return reject("INVALID_EXPIRY",400);
        return reply(await publishTariff(pool,auth.actor.id,d),201);
      }
      if((d.topup===null)!==(d.topupAt===null) || (d.topupAt && new Date(d.topupAt).getTime()>Date.now()))return reject("INVALID_TOPUP",400);
      if((d.reported===null)!==(d.observedAt===null)||(d.observedAt&&new Date(d.observedAt).getTime()>Date.now()))return reject("INVALID_OBSERVATION",400);
      await setBillingControl(pool,auth.actor.id,d);
    }else if(d.action==="cost")await recordInvoiceCost(pool,auth.actor.id,d.id,d.cost,d.reference);
    else if(d.action==="refund_followup")await recordRefundFollowup(pool,auth.actor.id,d.id,d.reference);
    else await approveRefundReview(pool,auth.actor.id,d.id,d.reference);
    return reply({ok:true});
  }catch(e){return e instanceof BillingError?reject(e.code,e.status):reject("BILLING_UNAVAILABLE",503);}
}
