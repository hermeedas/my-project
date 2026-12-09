import { pool } from "@/db";
import { managedIdentityTarget, identityTargetAttested, pilotEnvironment, pilotFingerprintKey } from "@/services/identity/pilot-config";
import { changeKey } from "@/services/identity/sealed";
import { IdentityBilling } from "@/services/identity/billing";
import { ZibalProvider } from "@/services/payment/zibal-provider";

export async function billingRuntime() {
  const env=process.env;
  if(env.IDENTITY_BILLING_MODE!=="approved-staging" || !pilotEnvironment(env) || !managedIdentityTarget(env) || !(await identityTargetAttested(env)))return null;
  const key=pilotFingerprintKey(env), secret=key&&changeKey(env,key);
  if(!key||!secret)return null;
  let origin:URL;
  try{origin=new URL(env.WEB_AUTHN_ORIGIN??"");}catch{return null;}
  if(origin.protocol!=="https:" || origin.origin!==env.WEB_AUTHN_ORIGIN)return null;
  const merchant=env.ZIBAL_MERCHANT_KEY?.trim();
  const reportToken=env.IDENTITY_BILLING_ZIBAL_REPORT_TOKEN?.trim();
  const gateway=env.PAYMENT_GATEWAY==="zibal" && env.IDENTITY_BILLING_ZIBAL_APPROVAL==="owner-verified-staging" && merchant && merchant!=="zibal" && merchant!=="sandbox" ? new ZibalProvider({merchantKey:merchant,identityReportToken:reportToken && /^[A-Za-z0-9._~+/=-]{16,4096}$/.test(reportToken)?reportToken:undefined}) : null;
  return {service:new IdentityBilling(pool,key,secret),origin:origin.origin,gateway};
}
