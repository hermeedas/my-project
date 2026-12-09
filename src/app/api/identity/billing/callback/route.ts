import type { NextRequest } from "next/server";
import { reject } from "../../_shared";
import { billingRuntime } from "../_configuration";
import { handleBillingCallback } from "./_handler";

export const dynamic="force-dynamic";
export async function GET(req:NextRequest){
  const config=await billingRuntime();
  const gateway=config?.gateway;
  if(!config||!gateway)return reject("NOT_FOUND",404);
  return handleBillingCallback(req,config.origin,track=>config.service.confirm(track,gateway));
}
