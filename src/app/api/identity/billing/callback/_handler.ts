import { NextResponse, type NextRequest } from "next/server";
import { enforceRateLimit } from "@/app/api/_lib/rate-limit";
import { isZibalTrack } from "@/core/identity/billing";
import { reject } from "../../_shared";

export async function handleBillingCallback(req:NextRequest,origin:string,confirm:(track:string)=>Promise<void>,limit=enforceRateLimit) {
  const track=req.nextUrl.searchParams.getAll("trackId");
  const back=()=>NextResponse.redirect(`${origin}/identity-verification`,{status:303,headers:{"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
  // Missing/duplicated track is not proof of failure. Resume the owned
  // invoice dashboard; never take a browser orderId as a recovery hint.
  if(track.length!==1||!isZibalTrack(track[0]))return back();
  try {
    const ipLimit=await limit(req,"identity-zibal-ingress",{max:60,windowMs:60000});
    if(ipLimit)return ipLimit;
    const trackLimit=await limit(req,"identity-zibal-callback",{max:12,windowMs:60000},track[0]);
    if(trackLimit)return trackLimit;
    // Browser success/order/amount flags are not settlement evidence.
    await confirm(track[0]);
  } catch {return reject("BILLING_UNAVAILABLE",503);}
  return back();
}
