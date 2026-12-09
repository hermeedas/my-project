import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { NextRequest } from "next/server";
import { handleBillingCallback } from "@/app/api/identity/billing/callback/_handler";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { billingTerms } from "@/core/identity/billing";
import { result,type IdentityClaim } from "@/core/identity/domain";
import { IdentityBilling,type InvoiceGateway } from "@/services/identity/billing";
import { approveRefundReview,billingReport,pauseBilling,publishTariff,recordInvoiceCost,recordRefundFollowup,setBillingControl } from "@/services/identity/billing-admin";
import { apiIrFixtureFingerprint, apiIrForStaging, syntheticApiIr,type IdentityProvider } from "@/services/identity/apiir";
import { identityFingerprint } from "@/services/identity/otp-proof";
import { ZibalProvider } from "@/services/payment/zibal-provider";

export async function runBillingFixtures(t:TestContext,pool:Pool,key:Buffer,claim:IdentityClaim) {
  const encryption=Buffer.alloc(32,2),billing=new IdentityBilling(pool,key,encryption);
  // Fixture-only privilege test. The migration creates the protected managed
  // target schema/table; real target enrollment remains a separate owner action.
  await pool.query("CREATE ROLE karixo_identity_job NOLOGIN");
  await pool.query(readFileSync("deploy/runflare/identity-billing-grants.sql","utf8"));
  const restricted=new Pool({host:pool.options.host,user:pool.options.user,database:pool.options.database,options:"-c role=karixo_identity_job",max:2});
  const privateJob=new IdentityBilling(restricted,key,encryption);
  try {
  await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES ('fixture-owner','09000002808','super_admin',true),('fixture-finance','09000002809','financial_manager',true)");
  async function makeActor(suffix:string,i:number){
    const id=`bill-${suffix}`,tokenHash=`billing-test-session-${suffix}`,phone=`090000028${String(i).padStart(2,"0")}`;
    await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES($1,$2,'specialist',true)",[id,phone]);
    await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 day')",[id,tokenHash]);
    await pool.query("INSERT INTO identity_otp_session_proofs(session_id,phone_fingerprint,issued_at,live_delivery) VALUES($1,$2,now(),true)",[id,identityFingerprint(key,"phone",phone)]);
    return {id,tokenHash};
  }
  const [success,partial,expired,wrong,revoked,ambiguous]=await Promise.all(["success","partial","expired","wrong","revoked","ambiguous"].map(makeActor));
  const expiry=new Date(Date.now()+3_600_000).toISOString();
  const tariff=(operation:string,amount:number)=>publishTariff(pool,"fixture-owner",{operation,amount,label:operation,enabled:true,source:"CONTRACT",reference:"fixture-contract",failedCharge:"UNKNOWN",validUntil:expiry});
  const controls=(reported:number,execution=true)=>setBillingControl(pool,"fixture-owner",{sales:true,execution,reported,minimum:20,reference:"fixture-report",topup:reported||null,topupAt:reported?new Date().toISOString():null});
  let calls=0,created=0,verified=0,track=400,ref=800;
  const gateway:InvoiceGateway={async createIdentityCheckout(){created++;return String(++track);},async verifyIdentityCheckout(){verified++;return {kind:"confirmed",reference:String(++ref)};}};
  // Explicit trust-bound test double. Nothing contacts API.ir and this is not
  // evidence about the provider. The synthetic adapter remains non-promoting.
  const inert=syntheticApiIr(async()=>{throw Error("UNEXPECTED_TRANSPORT");});
  const good:IdentityProvider={...inert,async verifyMobileOwnership(){calls++;return result("VERIFIED","FIXTURE_ONLY","apiir-live");},
    async fetchIdentityInformation(){calls++;return result("VERIFIED","FIXTURE_ONLY","apiir-live");}};
  const quote=async(actor:typeof success)=>{const id=await billing.quote(actor,claim,()=>true);assert.ok(id);return id;};
  const checkout=(actor:typeof success,id:string,g:InvoiceGateway=gateway)=>billing.checkout(actor,id,billingTerms,g,"https://staging.invalid/callback",()=>true);
  const read=async(actor:typeof success,id:string)=>{const row=await billing.view(actor.id,id);assert.ok(row);return row;};
  let first:string;
  await t.test("Missing grants or tariffs and low credit block sales; no prepayment dispatch",async()=>{
    await controls(1000);assert.equal(await billing.workOne(good),null);
    await assert.rejects(()=>billing.quote(success,claim,()=>false),{code:"CAPABILITY_NOT_READY"});
    await assert.rejects(()=>quote(success),{code:"TARIFF_UNCONFIRMED"});
    await tariff("Shahkar",100);await tariff("PersonInfo",50);
    await controls(50);await assert.rejects(()=>quote(success),{code:"CREDIT_LOW"});await controls(1000);
    const both=await Promise.all([quote(success),quote(success)]);assert.equal(both[0],both[1]);first=both[0];
    assert.equal((await read(success,first)).total,150);
    assert.equal(await billing.workOne(good),null);assert.equal(calls,0);
  });
  await t.test("One immutable checkout; later tariffs and duplicate callbacks cannot change amount or dispatch twice; IDOR",async()=>{
    await tariff("Shahkar",120);
    assert.equal(await billing.view(partial.id,first),null);
    await assert.rejects(()=>checkout(partial,first),{code:"NOT_FOUND"});
    await assert.rejects(()=>billing.reconcileOwned(partial.id,first,gateway),{code:"NOT_FOUND"});
    const g:InvoiceGateway={...gateway,createIdentityCheckout(id,amount,url){assert.equal(amount,150);return gateway.createIdentityCheckout(id,amount,url);}};
    await Promise.all([checkout(success,first,g),checkout(success,first,g)]);assert.equal(created,1);
    await Promise.all([billing.confirm("401",gateway),billing.confirm("401",gateway)]);assert.equal(verified,1);
    assert.equal((await read(success,first)).status,"QUEUED");
    await controls(1000,false);assert.equal(await billing.workOne(good),null);assert.equal(calls,0);await controls(1000);
    await Promise.all([privateJob.workOne(good),privateJob.workOne(good)]);assert.equal(calls,2);
    const row=await read(success,first);assert.equal(row.status,"FINISHED");assert.ok(row.case_id);assert.equal(row.paid_amount,150);
    assert.deepEqual(row.items.map(i=>[i.unit_amount,i.status,i.actual_cost]),[[100,"SUCCEEDED",null],[50,"SUCCEEDED",null]]);
    assert.equal(await billing.quote(success,claim,()=>false),null);
  });
  await t.test("Provider outage leaves unknown cost and skips the dependent item; reconciliation and refund review are deduplicated",async()=>{
    const id=await quote(partial);assert.equal((await read(partial,id)).total,170);await checkout(partial,id);await billing.confirm(String(track),gateway);
    const outage={...good,async verifyMobileOwnership(){calls++;throw Error("FIXTURE_TIMEOUT");}};
    await billing.workOne(outage);await billing.workOne(outage);assert.equal(calls,3);
    const row=await read(partial,id);
    assert.deepEqual(row.items.map(i=>[i.status,i.actual_cost,i.refund_status]),[["PROVIDER_UNAVAILABLE",null,"NONE"],["CANCELLED",0,"ELIGIBLE"]]);
    await assert.rejects(()=>quote(partial),{code:"PREVIOUS_COST_UNRESOLVED"});
    await recordInvoiceCost(pool,"fixture-finance",row.items[0].id,120,"fixture-cost");
    await assert.rejects(()=>recordInvoiceCost(pool,"fixture-finance",row.items[0].id,0,"fixture-cost"),{code:"COST_ALREADY_RECORDED_OR_INELIGIBLE"});
    await approveRefundReview(pool,"fixture-owner",row.items[1].id,"fixture-refund");
    await assert.rejects(()=>approveRefundReview(pool,"fixture-owner",row.items[1].id,"fixture-refund"),{code:"REFUND_ALREADY_REVIEWED_OR_INELIGIBLE"});
    const updated=await read(partial,id);assert.equal(updated.items[1].refund_status,"REFUND_PENDING");
    assert.equal(updated.items[1].refunded_amount,0);
    await Promise.all([recordRefundFollowup(pool,"fixture-owner",row.items[1].id,"fixture-ticket"),recordRefundFollowup(pool,"fixture-owner",row.items[1].id,"fixture-ticket")]);
    assert.equal((await pool.query("SELECT count(*)::int n FROM financial_audit_logs WHERE entity_id=$1 AND action='IDENTITY_REFUND_FOLLOWUP'",[id])).rows[0].n,1);
    assert.equal((await read(partial,id)).items[1].refund_status,"REFUND_PENDING");
    assert.equal(updated.items.reduce((n,i)=>n+(i.actual_cost??0),0)+updated.items[1].unit_amount,updated.paid_amount);
    const report=await billingReport(pool,{user:partial.id,operation:"PersonInfo",status:"FINISHED",from:null,before:null});
    assert.equal(report.orders.length,1);assert.equal(report.orders[0].totals.unallocated,50);assert.equal(report.control.provenance,"UNVERIFIED_MANUAL");
  });
  await t.test("Expired and revoked checkout never dispatch; late verified money is recorded, not silently dropped",async()=>{
    const id=await quote(expired);await checkout(expired,id);
    await pool.query("UPDATE identity_invoices SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);
    await billing.confirm(String(track),gateway);const late=await read(expired,id);assert.equal(late.status,"FINISHED");assert.equal(late.paid_amount,170);
    assert.ok(late.items.every(i=>i.status==="CANCELLED"&&i.refund_status==="ELIGIBLE"));
    const rid=await quote(revoked);await checkout(revoked,rid);await billing.confirm(String(track),gateway);
    await pool.query("UPDATE sessions SET revoked_at=now() WHERE id=$1",[revoked.id]);
    await billing.workOne(good);assert.equal(calls,3);assert.ok((await read(revoked,rid)).items.every(i=>i.actual_cost===0));
  });
  await t.test("Legacy customer invoices retain confirmed funds without provider execution, even while execution is paused",async()=>{
    await controls(10000);
    const late=await makeActor("role-change-before-verify",51), queued=await makeActor("role-change-after-verify",52);
    const lateId=await quote(late);await checkout(late,lateId);const lateTrack=String(track);
    const queuedId=await quote(queued);await checkout(queued,queuedId);await billing.confirm(String(track),gateway);
    await pool.query("UPDATE users SET role='client' WHERE id=ANY($1)",[[late.id,queued.id]]);
    await assert.rejects(()=>quote(late),{code:"ACCOUNT_REQUIRED"});
    await assert.rejects(()=>checkout(late,lateId),{code:"ACCOUNT_REQUIRED"});
    const before=calls;
    await billing.confirm(lateTrack,gateway);
    await controls(1000,false);
    await privateJob.workOne(good,false);
    await privateJob.workOne(good); // restore readiness; execution is still paused
    await controls(10000);
    assert.equal(calls,before);
    for (const [actor,id] of [[late,lateId],[queued,queuedId]] as const) {
      const row=await read(actor,id);
      assert.equal(row.status,"FINISHED");assert.equal(row.paid_amount,170);
      assert.ok(row.items.every(i=>i.status==="CANCELLED"&&i.actual_cost===0&&i.refund_status==="ELIGIBLE"&&i.refunded_amount===0));
      assert.equal((await pool.query("SELECT payload IS NULL AS purged FROM identity_invoices WHERE id=$1",[id])).rows[0].purged,true);
    }
  });
  await t.test("Zibal Verify uses exact Rial amount, order, paid status and reference (mock transport only)",async()=>{
    const id=await quote(wrong);await checkout(wrong,id);
    const original=globalThis.fetch;
    let amount=170, status=1, returned=id, reference:unknown="9987";
    globalThis.fetch=async(url,init)=>{
      assert.equal(url,"https://gateway.zibal.ir/v1/verify");assert.deepEqual(JSON.parse(String(init?.body)),{trackId:track,merchant:"fixture-merchant"});
      return Response.json({result:100,status,orderId:returned,amount,refNumber:reference});
    };
    try{
      const zibal=new ZibalProvider({merchantKey:"fixture-merchant"});
      await billing.confirm(String(track),zibal);assert.equal((await read(wrong,id)).status,"PAYMENT_REVIEW");
      assert.equal((await read(wrong,id)).paid_amount,null);
      amount=1700;status=2;assert.deepEqual(await zibal.verifyIdentityCheckout(String(track),id,170),{kind:"review"});
      status=1;returned="wrong-id";assert.deepEqual(await zibal.verifyIdentityCheckout(String(track),id,170),{kind:"review"});
      returned=id;reference=null;assert.deepEqual(await zibal.verifyIdentityCheckout(String(track),id,170),{kind:"review"});
      reference="9987";await billing.reconcileStaff("fixture-owner",id,zibal);assert.equal((await read(wrong,id)).status,"QUEUED");
      await pool.query("UPDATE identity_invoices SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);await billing.workOne(good);
    }finally{globalThis.fetch=original;}
  });
  await t.test("Abandoned dispatch is frozen for review, and audit preserves consent and money evidence",async()=>{
    await controls(1000);
    const id=await quote(ambiguous);await checkout(ambiguous,id);await billing.confirm(String(track),gateway);
    await pool.query("UPDATE identity_invoices SET status='PROCESSING',payload=NULL,changed_at=now()-interval '11 minutes' WHERE id=$1",[id]);
    await pool.query("UPDATE identity_invoice_items SET status='PROCESSING',dispatched_at=now() WHERE invoice_id=$1 AND operation='Shahkar'",[id]);
    await billing.workOne(good);await billing.workOne(good);assert.equal(calls,3);
    assert.deepEqual((await read(ambiguous,id)).items.map(i=>[i.status,i.actual_cost]),[["MANUAL_REVIEW",null],["CANCELLED",0]]);
    const events=(await pool.query("SELECT action FROM financial_audit_logs WHERE entity_id=$1 ORDER BY created_at",[id])).rows.map(i=>i.action);
    assert.deepEqual(events,["IDENTITY_QUOTE","IDENTITY_CHECKOUT_RESERVED","IDENTITY_GATEWAY_CREATED","IDENTITY_PAID_AND_QUEUED","IDENTITY_DISPATCH_UNKNOWN"]);
    assert.equal((await pool.query("SELECT consented_at IS NOT NULL consent, payload IS NULL purged FROM identity_invoices WHERE id=$1",[id])).rows[0].consent,true);
  });
  await t.test("Partial Zibal callback: missing track returns to owner dashboard; stored track can be reconciled, no browser fields prove payment",async()=>{
    await controls(10_000);
    const a=await makeActor("incomplete-callback",10), id=await quote(a);await checkout(a,id);
    const origin="https://staging.invalid";
    const browserReturn=(query:string)=>handleBillingCallback(new NextRequest(`${origin}/api/identity/billing/callback?${query}`),origin,t=>billing.confirm(t,gateway),async()=>null);
    const callsBefore=verified;
    const response=await browserReturn(`orderId=${id}&success=1&amount=1`);
    assert.equal(response.status,303);assert.equal(response.headers.get("location"),`${origin}/identity-verification`);
    assert.equal(verified,callsBefore);assert.equal((await read(a,id)).paid_amount,null);
    await browserReturn(`trackId=${track}&trackId=${track}`);assert.equal(verified,callsBefore);
    await browserReturn(`trackId=${track}`);assert.equal(verified,callsBefore+1);
    await browserReturn(`trackId=${track}&success=1`);assert.equal(verified,callsBefore+1);
    assert.equal((await read(a,id)).status,"QUEUED");
    await pool.query("UPDATE identity_invoices SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);await billing.workOne(good);
  });
  await t.test("Unpaid Verify never queues; transport failure hides the link and explicit same-invoice Verify can reconcile",async()=>{
    const a=await makeActor("unpaid",11),id=await quote(a), before=calls;await checkout(a,id);
    const original=globalThis.fetch, zibal=new ZibalProvider({merchantKey:"fixture-merchant"});
    try{
      globalThis.fetch=async()=>Response.json({result:202,status:3});
      await billing.confirm(String(track),zibal);assert.equal((await read(a,id)).status,"AWAITING_PAYMENT");
      assert.equal(await billing.workOne(good),null);assert.equal(calls,before);
      globalThis.fetch=async()=>{throw Error("MOCK_CONNECTION_RESET");};
      await billing.confirm(String(track),zibal);const unknown=await read(a,id);
      assert.equal(unknown.status,"PAYMENT_REVIEW");assert.equal(unknown.paymentUrl,null);assert.equal(unknown.paid_amount,null);
      const creates=created;await checkout(a,id);assert.equal(created,creates);
      globalThis.fetch=async()=>Response.json({result:201,status:1,orderId:id,amount:1700,refNumber:"67119"});
      await billing.reconcileOwned(a.id,id,zibal);assert.equal((await read(a,id)).paid_amount,170);
      await pool.query("UPDATE identity_invoices SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);await billing.workOne(good);
    } finally { globalThis.fetch=original; }
  });
  await t.test("Missing track stays unknown; owner recovery requires the official scoped report before Verify (both mocked)",async()=>{
    const a=await makeActor("missing-track",12),id=await quote(a);let attempts=0;
    const broken:InvoiceGateway={...gateway,async createIdentityCheckout(){attempts++;throw Error("MOCK_TIMEOUT");}};
    await checkout(a,id,broken);await checkout(a,id,broken);
    assert.equal(attempts,1);assert.equal(await quote(a),id);
    assert.equal((await read(a,id)).status,"PAYMENT_REVIEW");
    await billing.reconcileOwned(a.id,id,gateway);assert.equal((await read(a,id)).paid_amount,null);
    assert.equal(await billing.workOne(good),null);
    const candidate="98999",original=globalThis.fetch, zibal=new ZibalProvider({merchantKey:"fixture-merchant",identityReportToken:"fixture-read-only-token"});
    let reportMatch=false, completeVerify=false, sentVerify=0;
    globalThis.fetch=async (url,init)=>{
      const body=JSON.parse(String(init?.body));
      if(url==="https://api.zibal.ir/v1/gateway/report/transaction"){
        assert.equal(new Headers(init?.headers).get("authorization"),"Bearer fixture-read-only-token");
        assert.deepEqual(body,{merchantId:"fixture-merchant",orderId:id,trackId:Number(candidate),amount:1700,page:1,size:2,verbose:false});
        return Response.json({result:1,total:1,data:[{orderId:reportMatch?id:partial.id,trackId:Number(candidate),status:2,amount:1700}]});
      }
      assert.equal(url,"https://gateway.zibal.ir/v1/verify");sentVerify++;
      return Response.json(completeVerify?{result:201,status:1,orderId:id,amount:1700,refNumber:"987678"}:{result:201});
    };
    const recovery=()=>billing.recoverStaff("fixture-owner",id,candidate,"fixture-report-ref",zibal);
    try {
      await assert.rejects(recovery,{code:"PAYMENT_STILL_UNKNOWN"});assert.equal(sentVerify,0);
      reportMatch=true;
      await assert.rejects(recovery,{code:"PAYMENT_STILL_UNKNOWN"});assert.equal(sentVerify,1);
      assert.deepEqual((await pool.query("SELECT track_id,paid_amount FROM identity_invoices WHERE id=$1",[id])).rows[0],{track_id:null,paid_amount:null});
      completeVerify=true;await recovery();await assert.rejects(recovery,{code:"TRACK_NOT_RECONCILABLE"});
      assert.equal(sentVerify,2);assert.equal((await read(a,id)).paid_amount,170);
      await pool.query("UPDATE identity_invoices SET expires_at=now()-interval '1 second' WHERE id=$1",[id]);await billing.workOne(good);
    } finally { globalThis.fetch=original; }
  });
  await t.test("Only new sales stop when sales is paused; unavailable worker drops readiness; synthetic success never grants assurance",async()=>{
    const a=await makeActor("synthetic",13),b=await makeActor("readiness",14),id=await quote(a);
    await checkout(a,id);await billing.confirm(String(track),gateway);
    await pauseBilling(pool,"fixture-owner",{sales:false,execution:true,reference:"fixture-pause"});
    await assert.rejects(()=>quote(b),{code:"SALES_PAUSED"});
    await billing.workOne(good,false);assert.equal((await read(a,id)).execution_paused,true);
    await pauseBilling(pool,"fixture-owner",{sales:true,execution:true,reference:"fixture-unpause"});
    await assert.rejects(()=>quote(b),{code:"SALES_PAUSED"});
    let mockCalls=0;
    const synthetic=syntheticApiIr(async()=>{mockCalls++;return Response.json({success:true,data:true});});
    await privateJob.workOne(synthetic);
    const done=await read(a,id);assert.equal(done.status,"FINISHED");assert.ok(done.case_id);
    assert.equal(mockCalls,1);assert.equal(done.items[0].status,"MANUAL_REVIEW");
    assert.equal((await pool.query("SELECT state FROM identity_profiles WHERE user_id=$1",[a.id])).rows[0].state,"UNVERIFIED");
    const stamp=(await pool.query("SELECT metadata FROM financial_audit_logs WHERE entity_id=$1 AND action='IDENTITY_LINE_DISPATCH_RESERVED'",[id])).rows[0].metadata;
    assert.equal(stamp.caseId,done.case_id);assert.equal(stamp.line,done.items[0].id);
  });
  await t.test("Snapshot immutability and tariff expiry; valid reuse ends on expiry and changed claim must go through review",async()=>{
    const row=await read(success,first);
    assert.equal(row.items[0].tariff_valid_until.toISOString(),expiry);
    await assert.rejects(()=>pool.query("UPDATE identity_tariffs SET valid_until=valid_until+interval '1 day' WHERE operation='Shahkar'"),{code:"23514"});
    await assert.rejects(()=>pool.query("UPDATE identity_invoice_items SET unit_amount=1 WHERE id=$1",[row.items[0].id]),{code:"23514"});
    await assert.rejects(()=>pool.query("UPDATE identity_invoices SET terms_version='forged' WHERE id=$1",[first]),{code:"23514"});
    await assert.rejects(()=>billing.quote(success,{...claim,fatherName:"تغییر"},()=>true),{code:"CHANGE_REVIEW"});
    for(const item of row.items)await recordInvoiceCost(pool,"fixture-finance",item.id,item.unit_amount,"fixture-settled");
    await pool.query("UPDATE identity_profiles SET verified_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE user_id=$1",[success.id]);
    await publishTariff(pool,"fixture-owner",{operation:"Shahkar",amount:200,label:"آزمایش",enabled:false,source:"CONTRACT",reference:"fixture-disabled",failedCharge:"UNKNOWN",validUntil:expiry});
    await assert.rejects(()=>quote(success),{code:"TARIFF_UNCONFIRMED"});
    await tariff("Shahkar",120);
    const id=await quote(success);assert.notEqual(id,first);
    await pool.query("UPDATE identity_invoices SET expires_at=now()+interval '10 seconds' WHERE id=$1",[id]);
    await assert.rejects(()=>checkout(success,id),{code:"CHECKOUT_WINDOW_SHORT"});
    assert.notEqual(await quote(success),id);
  });
  function gate(){let open!:()=>void;const wait=new Promise<void>(resolve=>{open=resolve;});return {wait,open};}
  async function roleRoundTrip(id:string){
    await pool.query("UPDATE users SET role='client' WHERE id=$1",[id]);
    await pool.query("UPDATE users SET role='specialist' WHERE id=$1",[id]);
  }
  async function checkNoDispatch(actor:typeof success,id:string) {
    const row=await read(actor,id);
    assert.equal(row.status,"FINISHED");assert.equal(row.paid_amount,row.total);
    assert.ok(row.items.every(i=>i.status==="CANCELLED" && i.actual_cost===0 && i.refund_status==="ELIGIBLE" && i.refunded_amount===0));
    for(const item of row.items){
      await assert.rejects(()=>recordInvoiceCost(pool,"fixture-finance",item.id,1,"fixture-no-call"),{code:"COST_ALREADY_RECORDED_OR_INELIGIBLE"});
      const winners=await Promise.allSettled([approveRefundReview(pool,"fixture-owner",item.id,"fixture-review"),approveRefundReview(pool,"fixture-owner",item.id,"fixture-review")]);
      assert.equal(winners.filter(r=>r.status==="fulfilled").length,1);
    }
    const report=await billingReport(pool,{user:actor.id,operation:null,status:"FINISHED",from:null,before:null});
    const totals=report.orders.find(o=>o.id===id).totals;
    assert.deepEqual(totals,{quoted:row.total,provedSpend:0,unknownSpendLines:0,unrunAmount:row.total,refundEligible:0,refundPending:row.total,refunded:0,unallocated:row.total,afterRefundReservations:0});
    const {rows:[audit]}=await pool.query(`SELECT count(*)::int n,min(amount_minor)::int amount FROM financial_audit_logs
      WHERE entity_type='identity_billing' AND entity_id=$1 AND action IN ('IDENTITY_PAID_HELD','IDENTITY_PAID_AND_QUEUED')`,[id]);
    assert.deepEqual(audit,{n:1,amount:row.total});
  }
  await t.test("Verify lease replacement ignores stale results; role round trip during Verify cannot queue the charge",async()=>{
    await controls(10000);await privateJob.workOne(good);
    const a=await makeActor("verify-fence",53), id=await quote(a);await checkout(a,id);const ztrack=String(track);
    const entered=gate(), release=gate();
    let requests=0;
    const mock:InvoiceGateway={...gateway,async verifyIdentityCheckout(){
      if(++requests===1){entered.open();await release.wait;return {kind:"confirmed",reference:"99880001"};}
      return {kind:"confirmed",reference:"99880002"};
    }};
    const stale=billing.confirm(ztrack,mock);
    try {
      await Promise.race([entered.wait,stale.then(()=>{throw Error("VERIFY_NOT_CLAIMED");})]);
      await billing.confirm(ztrack,mock);assert.equal(requests,1);
      await pool.query("UPDATE identity_invoices SET changed_at=now()-interval '31 seconds' WHERE id=$1",[id]);
      await roleRoundTrip(a.id);
      await billing.confirm(ztrack,mock);
    } finally { release.open(); await stale; }
    await billing.confirm(ztrack,mock);assert.equal(requests,2);
    assert.equal((await pool.query("SELECT bank_reference FROM identity_invoices WHERE id=$1",[id])).rows[0].bank_reference,"99880002");
    await checkNoDispatch(a,id);
  });
  await t.test("Queued role round trip and pre-0060 invoices close without recreating authority",async()=>{
    await controls(10000);
    const a=await makeActor("queue-fence",54),id=await quote(a);await checkout(a,id);await billing.confirm(String(track),gateway);
    await roleRoundTrip(a.id);
    const legacyActor=await makeActor("legacy-fence",57);
    const legacy=(await pool.query(`INSERT INTO identity_invoices(user_id,profile_version,claim_fingerprint,policy_version,terms_version,total,status,expires_at,
      track_id,bank_reference,paid_amount,paid_at,consented_at) SELECT $2,profile_version,claim_fingerprint,policy_version,terms_version,total,'QUEUED',expires_at,
      '99880005','99880006',total,now(),now() FROM identity_invoices WHERE id=$1 RETURNING id`,[id,legacyActor.id])).rows[0].id;
    await pool.query(`INSERT INTO identity_invoice_items(invoice_id,operation,tariff_id,tariff_version,label,unit_amount,failed_charge,tariff_valid_until,status)
      SELECT $2,operation,tariff_id,tariff_version,label,unit_amount,failed_charge,tariff_valid_until,'QUEUED' FROM identity_invoice_items WHERE invoice_id=$1`,[id,legacy]);
    await pool.query(`INSERT INTO financial_audit_logs(action,entity_type,entity_id,currency,amount_minor)
      SELECT 'IDENTITY_PAID_AND_QUEUED','identity_billing',id,'TOMAN',total FROM identity_invoices WHERE id=$1`,[legacy]);
    const before=calls;
    await Promise.all([privateJob.workOne(good,false),privateJob.workOne(good,false)]);assert.equal(calls,before);
    await checkNoDispatch(a,id);await checkNoDispatch(legacyActor,legacy);
    await privateJob.workOne(good);
  });
  await t.test("Role changes after dispatch reservation/attestation and during an in-flight response are fenced",async()=>{
    await controls(10000);
    const a=await makeActor("before-egress",55), id=await quote(a);await checkout(a,id);await billing.confirm(String(track),gateway);
    const phone=(await pool.query("SELECT phone FROM users WHERE id=$1",[a.id])).rows[0].phone;
    const env={NODE_ENV:"production",IDENTITY_BILLING_MODE:"approved-staging",OTP_PROVIDER:"melipayamak",APIIR_TOKEN:"not-an-apiir-token",APIIR_LIVE_CONFIRMATION:"owner-approved-staging-only",
      APIIR_PERSONINFO_GENDER_CODES:"1,2",APIIR_STAGING_SERVICES:"Shahkar,PersonInfo",APIIR_STAGING_FIXTURE_HMACS:apiIrFixtureFingerprint(key,"Shahkar",{...claim,mobile:phone})};
    const saved=new Map(Object.keys(env).map(k=>[k,process.env[k]]));
    const fetchBefore=globalThis.fetch;
    let transport=0,attested=0;
    try {
      Object.assign(process.env,env);
      globalThis.fetch=async()=>{transport++;throw Error("NO_OUTBOUND_TRANSPORT");};
      await privateJob.workOne(apiIrForStaging(async()=>{attested++;await roleRoundTrip(a.id);return true;},true));
      assert.equal(attested,1);assert.equal(transport,0);
    } finally { globalThis.fetch=fetchBefore;for(const [k,v] of saved)if(v===undefined)delete process.env[k];else process.env[k]=v; }
    await checkNoDispatch(a,id);
    assert.equal((await pool.query("SELECT status FROM identity_verification_cases WHERE idempotency_key=$1",[id])).rows[0].status,"CANCELLED");

    const b=await makeActor("after-egress",56), bid=await quote(b);await checkout(b,bid);await billing.confirm(String(track),gateway);
    const sent=gate(), response=gate();let sends=0,person=0;
    const provider:IdentityProvider={...inert,async verifyMobileOwnership(_subject,boundary){
      assert.ok(boundary);
      const r=await boundary(async()=>{sends++;sent.open();await response.wait;return new Response("fixture-only");});
      assert.ok(r);
      return result("VERIFIED","MOCK_TRANSPORT","apiir-live");
    },async fetchIdentityInformation(){person++;return result("VERIFIED","MOCK_TRANSPORT","apiir-live");}};
    const work=privateJob.workOne(provider);
    try {
      await Promise.race([sent.wait,work.then(()=>{throw Error("NO_TRANSPORT_START");})]);
      // Must complete while the response is blocked: user lock is not held over I/O.
      await roleRoundTrip(b.id);
    } finally { response.open();await work; }
    assert.equal(sends,1);assert.equal(person,0);
    assert.deepEqual((await read(b,bid)).items.map(l=>[l.status,l.actual_cost,l.refund_status]),[["SUCCEEDED",null,"NONE"],["CANCELLED",0,"ELIGIBLE"]]);
    const {rows:[profile]}=await pool.query("SELECT state FROM identity_profiles WHERE user_id=$1",[b.id]);assert.equal(profile.state,"UNVERIFIED");
    const report=await billingReport(pool,{user:b.id,operation:null,status:"FINISHED",from:null,before:null});
    assert.equal(report.orders[0].totals.unknownSpendLines,1);assert.equal(report.orders[0].totals.afterRefundReservations,null);
  });
  await t.test("Role round trip after PersonInfo is sent cannot create a verified profile",async()=>{
    await controls(10000);
    const a=await makeActor("before-profile-write",58),id=await quote(a);await checkout(a,id);await billing.confirm(String(track),gateway);
    const sent=gate(), response=gate();let sends=0;
    const provider:IdentityProvider={...inert,async verifyMobileOwnership(_subject,boundary){
      assert.ok(await boundary?.(async()=>{sends++;return new Response("fixture-only");}));
      return result("VERIFIED","MOCK_TRANSPORT","apiir-live");
    },async fetchIdentityInformation(_subject,boundary){
      assert.ok(await boundary?.(async()=>{sends++;sent.open();await response.wait;return new Response("fixture-only");}));
      return result("VERIFIED","MOCK_TRANSPORT","apiir-live");
    }};
    const worker=privateJob.workOne(provider);
    try {
      await Promise.race([sent.wait,worker.then(()=>{throw Error("SECOND_TRANSPORT_NOT_STARTED");})]);
      await roleRoundTrip(a.id);
    } finally {response.open();await worker;}
    assert.equal(sends,2);
    assert.equal((await pool.query("SELECT status FROM identity_verification_cases WHERE idempotency_key=$1",[id])).rows[0].status,"CANCELLED");
    assert.equal((await pool.query("SELECT state FROM identity_profiles WHERE user_id=$1",[a.id])).rows[0].state,"UNVERIFIED");
    assert.ok((await read(a,id)).items.every(line=>line.actual_cost===null && line.refund_status==="NONE"));
  });
  await t.test("0058 → 0060 upgrade preserves amounts without inventing payment, consent or a role snapshot",async()=>{
    const c=await pool.connect();
    try{
      await c.query("BEGIN; CREATE SCHEMA billing_upgrade_fixture; SET LOCAL search_path=billing_upgrade_fixture, public; CREATE TABLE users(id text PRIMARY KEY,role text DEFAULT 'specialist'); CREATE TABLE sessions(id text PRIMARY KEY)");
      await c.query(readFileSync("drizzle/0058_identity_billing.sql","utf8"));
      await c.query(`WITH t AS (INSERT INTO identity_tariffs(operation,label,unit_amount,version,enabled,source,source_ref,failed_charge,valid_until)
        VALUES ('Shahkar','fixture',100,1,true,'CONTRACT','fixture','UNKNOWN',now()+interval '1 day') RETURNING id),
        i AS (INSERT INTO identity_invoices(profile_version,claim_fingerprint,policy_version,terms_version,total,status,expires_at)
          VALUES(1,repeat('a',64),'v1','identity-checkout-v1',100,'QUOTED',now()+interval '1 minute') RETURNING id)
        INSERT INTO identity_invoice_items(invoice_id,operation,tariff_id,tariff_version,label,unit_amount,failed_charge)
        SELECT i.id,'Shahkar',t.id,1,'fixture',100,'UNKNOWN' FROM t,i`);
      await c.query(readFileSync("drizzle/0059_identity_billing_audit.sql","utf8"));
      await c.query(readFileSync("drizzle/0060_identity_dispatch_fence.sql","utf8"));
      assert.deepEqual((await c.query(`SELECT i.status,i.total,i.paid_amount,i.consented_at,i.subject_role_epoch,l.tariff_valid_until=t.valid_until valid
        FROM identity_invoice_items l JOIN identity_invoices i ON i.id=l.invoice_id JOIN identity_tariffs t ON t.id=l.tariff_id`)).rows,
        [{status:"QUOTED",total:100,paid_amount:null,consented_at:null,subject_role_epoch:null,valid:true}]);
    }finally{await c.query("ROLLBACK");c.release();}
  });
  await t.test("Private identity worker has no tariff write, payment evidence write or general queue permissions",async()=>{
    await assert.rejects(()=>restricted.query("UPDATE identity_tariffs SET unit_amount=1"),{code:"42501"});
    await assert.rejects(()=>restricted.query("UPDATE identity_invoices SET paid_amount=total"),{code:"42501"});
    await assert.rejects(()=>restricted.query("SELECT * FROM release_jobs"),{code:"42501"});
    await assert.rejects(()=>restricted.query("DELETE FROM financial_audit_logs"),{code:"42501"});
  });
  } finally { await restricted.end(); }
}
