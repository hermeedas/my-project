import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { basicBillPlan,billingTerms,invoiceTotal } from "@/core/identity/billing";
// Set a deliberately unusable local socket; these paths must never connect.
process.env.DATABASE_URL="postgresql://billing_contract@localhost/fixture?host=/nonexistent-karixo-billing-socket";
delete process.env.IDENTITY_BILLING_MODE;
delete process.env.WEB_AUTHN_ORIGIN;

test("Invoice boundary accepts consent and claims, and refuses all client pricing or operation overrides",async()=>{
  const {billingInput}=await import("@/app/api/identity/billing/_input");
  const id=randomUUID();
  const claim={nationalCode:"fixture",birthDate:"fixture",firstName:"الف",lastName:"ب",fatherName:"پ"};
  assert.equal(billingInput.safeParse({action:"quote",claim}).success,true);
  for(const extra of [{total:1},{unit_amount:1},{tariffVersion:99},{currency:"IRR"},{operations:["CompanyInfo"]},{level:3},{provider:"anything"}]) {
    assert.equal(billingInput.safeParse({action:"quote",claim,...extra}).success,false);
    assert.equal(billingInput.safeParse({action:"checkout",id,terms:billingTerms,...extra}).success,false);
  }
  assert.equal(billingInput.safeParse({action:"quote",claim:{...claim,mobile:"injected"}}).success,false);
  assert.equal(billingInput.safeParse({action:"checkout",id,terms:billingTerms}).success,true);
  assert.equal(billingInput.safeParse({action:"checkout",id,terms:"stale-consent"}).success,false);
  assert.equal(billingInput.safeParse({action:"checkout",id}).success,false);
});

test("Basic policy charges two prerequisite lines or reuses complete evidence; integer arithmetic is bounded",()=>{
  assert.deepEqual(basicBillPlan(false),["Shahkar","PersonInfo"]);
  assert.deepEqual(basicBillPlan(true),[]);
  assert.equal(invoiceTotal([{unit_amount:0},{unit_amount:145},{unit_amount:11}]),156);
  assert.throws(()=>invoiceTotal([{unit_amount:10.01}]));
  assert.throws(()=>invoiceTotal([{unit_amount:1_000_000_000},{unit_amount:1}]));
});

test("Billing refuses cross-origin writes and is unavailable outside the attested, opted-in runtime",async()=>{
  const {GET,POST}=await import("@/app/api/identity/billing/route");
  const {GET:callback}=await import("@/app/api/identity/billing/callback/route");
  const base="https://fixture.invalid/api/identity/billing";
  assert.equal((await POST(new NextRequest(base,{method:"POST",headers:{origin:"https://untrusted.invalid"}}))).status,403);
  assert.equal((await GET(new NextRequest(base))).status,404);
  const forged=await callback(new NextRequest(`${base}/callback?trackId=123&success=1&amount=1000`));
  assert.equal(forged.status,404);
});


test("Identity Zibal Request sends exact integer Rial amount, merchant and order to a mocked transport",async()=>{
  const { ZibalProvider } = await import("@/services/payment/zibal-provider");
  const gateway=new ZibalProvider({merchantKey:"fixture-only-merchant"});
  const callback="https://fixture.invalid/api/identity/billing/callback",id=randomUUID();
  const original=globalThis.fetch;
  try {
    globalThis.fetch=async (url,init)=>{
      assert.equal(url,"https://gateway.zibal.ir/v1/request");
      const body=JSON.parse(String(init?.body));
      assert.deepEqual({merchant:body.merchant,orderId:body.orderId,amount:body.amount,callbackUrl:body.callbackUrl},
        {merchant:"fixture-only-merchant",orderId:id,amount:1700,callbackUrl:callback});
      return Response.json({result:100,trackId:123456});
    };
    assert.equal(await gateway.createIdentityCheckout(id,170,callback),"123456");
    globalThis.fetch=async()=>Response.json({result:100,trackId:9_007_199_254_740_992});
    assert.equal(await gateway.createIdentityCheckout(id,170,callback),null);
  } finally { globalThis.fetch=original; }
});
