import { type NextRequest } from "next/server";
import { z } from "zod";
import { canonicalClaim } from "@/core/identity/domain";
import { canDispatchBasicInvoice } from "@/services/identity/apiir";
import { BillingError } from "@/services/identity/billing";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { isSameOriginKivMutation } from "@/core/kiv/request-security";
import { boundedIdentityBody, identityCaller, reject, reply } from "../_shared";
import { billingRuntime } from "./_configuration";
import { billingInput } from "./_input";

export const dynamic="force-dynamic";
export async function GET(req:NextRequest){
  try{
    const actor=await identityCaller(req), config=actor&&await billingRuntime();
    if(!actor||!config)return reject("NOT_FOUND",404);
    const id=req.nextUrl.searchParams.get("id");
    if(id&&!z.uuid().safeParse(id).success)return reject("NOT_FOUND",404);
    const invoice=await config.service.view(actor.id,id??undefined);
    return id&&!invoice?reject("NOT_FOUND",404):reply({invoice});
  }catch{return reject("BILLING_UNAVAILABLE",503);}
}
export async function POST(req:NextRequest){
  try{
    if(!isSameOriginKivMutation(req))return reject("ORIGIN_REQUIRED",403);
    const actor=await identityCaller(req), config=actor&&await billingRuntime();
    if(!actor||!config)return reject("NOT_FOUND",404);
    const limited=await enforceRateLimit(req,"identity-billing",{max:12,windowMs:60000},actor.id);
    if(limited)return limited;
    const parsed=billingInput.safeParse(await boundedIdentityBody(req,4096));
    if(!parsed.success)return reject("INVALID_INPUT",400);
    if(!config.gateway)return reject("PAYMENT_UNAVAILABLE",503);
    const data=parsed.data;
    if(data.action!=="reconcile" && !config.gateway.identityRecoveryEnabled)return reject("PAYMENT_RECOVERY_UNAVAILABLE",503);
    if(data.action==="quote"){
      const claim=canonicalClaim(data.claim);
      if(!claim)return reject("INVALID_INPUT",400);
      const id=await config.service.quote(actor,claim,canDispatchBasicInvoice);
      return reply({invoice:id?await config.service.view(actor.id,id):null,noCharge:id===null});
    }
    if(data.action==="checkout")await config.service.checkout(actor,data.id,data.terms,config.gateway,`${config.origin}/api/identity/billing/callback`,canDispatchBasicInvoice);
    else await config.service.reconcileOwned(actor.id,data.id,config.gateway);
    return reply({invoice:await config.service.view(actor.id,data.id)});
  }catch(e){return e instanceof BillingError?reject(e.code,e.status):reject("BILLING_UNAVAILABLE",503);}
}
