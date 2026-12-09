import type { ReviewAction } from "@/core/identity/review-intent";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import type { TestContext } from "node:test";
import type { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { SQL } from "drizzle-orm";
import { IDENTITY_POLICY, canonicalIban, type IdentityClaim, videoThresholds } from "@/core/identity/domain";
import { SESSION_COOKIE, hashToken } from "@/app/api/_lib/session-manager";
import { recordBoundStepUp, reviewIntentHash } from "@/services/auth/step-up-service";
import { createOtpChallenge, verifyOtpChallenge } from "@/services/otp/otp-challenge-service";
import { IdentityAssurance, VIDEO_CONSENT } from "@/services/identity/assurance";
import { IdentityChanges } from "@/services/identity/changes";
import { decideAssurance, setStricterPolicy } from "@/services/identity/review";
import { syntheticApiIr } from "@/services/identity/apiir";
import { consumeAcceptedChangeSms, identityClaimFingerprint, identityFingerprint, recordAcceptedIdentitySms, recordPilotOtpProof } from "@/services/identity/otp-proof";
import { withdrawalIdentityGate } from "@/services/identity/payout-gate";
import { SERVICE_RISK_PROFILES } from "@/db/service-risk";
import { NextRequest } from "next/server";

export async function runAssuranceFixtures(t:TestContext, pool:Pool, db:{execute(q:SQL):Promise<{rows:Record<string,unknown>[]}>}, key:Buffer, claim:IdentityClaim, staff:{id:string;token:string;tokenHash:string}) {
  const stageKey=Buffer.alloc(32,18);
  const people=await Promise.all(["video","settlement","corporate","change-nid-v2","change-phone-v2","second-reviewer","profession","out-of-scope"].map(async(id,i)=>{
    const phone=`0900000080${i}`,token=`synthetic-session-value-${randomUUID()}`, tokenHash=hashToken(token);
    const role=id==="second-reviewer"?"super_admin":"specialist";
    await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES($1,$2,$3,true)",[id,phone,role]);
    await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 hour')",[id,tokenHash]);
    return {id,phone,role,token,tokenHash};
  }));
  const [video,settler,business,national,phone,reviewer,pro,other]=people;
  const first={...staff,role:"admin"};
  Object.assign(process.env,{IDENTITY_STAGING_USER_IDS:people.map((p)=>p.id).join(","),IDENTITY_STAGING_REVIEWER_IDS:[staff.id,reviewer.id].join(","),IDENTITY_STAGING_DECISION_IDS:[staff.id,reviewer.id].join(","),IDENTITY_CHANGE_ENCRYPTION_KEY:stageKey.toString("hex"),OTP_HMAC_SECRET:"fixture-hmac-otp-never-used-live"});
  const grant=async (actor: typeof first, intent: ReviewAction)=>assert.equal(await recordBoundStepUp(actor,"totp",reviewIntentHash(intent)),true);
  const decide=async (actor:typeof first, id:string, action:Extract<ReviewAction,{type:"case"}>["action"], reason:Parameters<typeof decideAssurance>[4])=>{
    await grant(actor,{type:"case",id,action,reason});
    return decideAssurance(pool,actor,id,action,reason);
  };
  const change=async (p:IdentityChanges,actor:typeof first,id:string,action:Extract<ReviewAction,{type:"change"}>["action"],reason:Parameters<IdentityChanges["review"]>[3])=>{
    await grant(actor,{type:"change",id,action,reason});
    return p.review(actor,id,action,reason);
  };
  for (const p of people.filter((x)=>x!==reviewer)) {
    await recordPilotOtpProof({userId:p.id,role:p.role,phone:p.phone,token:p.token});
    await pool.query(`INSERT INTO identity_profiles(user_id,state,national_fingerprint,phone_fingerprint,claim_fingerprint,policy_version,verified_at,expires_at)
      VALUES($1,'VERIFIED',$2,$3,$4,$5,now(),now()+interval '1 day')`,[p.id,identityFingerprint(key,"national",`test-unique-${p.id}`),identityFingerprint(key,"phone",p.phone),identityClaimFingerprint(key,{...claim,mobile:p.phone}),IDENTITY_POLICY]);
  }
  await pool.query("INSERT INTO specialist_profiles(id,user_id) VALUES('identity-settler',$1),('identity-professional',$2)",[settler.id,pro.id]);
  // Catalog fixture: the runtime scope check is DB-authoritative (an ACTIVE
  // service row whose risk is classified by the seeded rule or an override).
  // Seed one LOW-risk category tree so PROFESSIONAL scope checks exercise the
  // real DB path instead of failing on an empty services table.
  await pool.query("INSERT INTO categories(id,name,slug,is_active,sort_order) VALUES('fixture-catalog-top','فیکسچر','fixture-catalog-top',true,900) ON CONFLICT(id) DO NOTHING");
  await pool.query("INSERT INTO categories(id,name,slug,is_active,sort_order,parent_id) VALUES('fixture-catalog-sub','فیکسچر زیردسته','fixture-catalog-sub',true,900,'fixture-catalog-top') ON CONFLICT(id) DO NOTHING");
  await pool.query("INSERT INTO services(id,category_id,name,slug,is_active,sort_order) VALUES('svc_home_cleaning','fixture-catalog-sub','نظافت منزل','home-cleaning',true,900) ON CONFLICT(id) DO NOTHING");
  const card=randomUUID(), card2=randomUUID();
  const makeIban=(tail:string)=>Array.from({length:98},(_,i)=>`IR${String(i).padStart(2,"0")}${"0".repeat(19)}${tail}`).find(canonicalIban)!;
  const iban=makeIban("009"), otherIban=makeIban("021");
  for (const [id,bank] of [[card,iban],[card2,otherIban]]) await pool.query(`INSERT INTO specialist_bank_cards(id,specialist_id,bank_name,card_holder_name,masked_pan,pan_hash,iban,verification_status)
    VALUES($1,'identity-settler','FIXTURE','FIXTURE','0000',$2,$3,'approved')`,[id,id,bank]);
  const identityPayoutAllowed=async (...args:Parameters<typeof withdrawalIdentityGate>)=>(await withdrawalIdentityGate(...args)).allowed;
  const fixture=(data:unknown)=>syntheticApiIr(async()=>Response.json({success:true,data}));
  await t.test("Scoped settlement: no mock grant, illegal owner/manual, wrong holder and card IDOR",async()=>{
    const p=new IdentityAssurance(pool,key,fixture(true));
    const request={kind:"SETTLEMENT",cardId:card,owner:"PERSON"} as const;
    await assert.rejects(()=>p.run(other,claim,randomUUID(),request,false),{code:"NOT_FOUND"});
    const result=await p.run(settler,claim,randomUUID(),request,false);
    assert.equal(result.status,"INCOMPLETE");
    const mismatch=await new IdentityAssurance(pool,key,fixture(false)).run(settler,claim,randomUUID(),{...request,cardId:card2},true);
    assert.equal(mismatch.status,"MISMATCH");
    assert.equal((await p.run(settler,claim,randomUUID(),{...request,owner:"BUSINESS"},false)).status,"MANUAL_REVIEW");
    Object.assign(process.env,{IDENTITY_ENFORCE_STAGING_SETTLEMENT:"true"});
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban),false);
    // Direct SQL marks a pre-existing trusted-evidence fixture to exercise the
    // predicate, not the provider or a grant through the app.
    await pool.query("UPDATE identity_verification_cases SET status='VERIFIED',valid_until=now()+interval '1 hour' WHERE id=$1",[result.caseId]);
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban),false,"case status alone cannot authorize");
    await pool.query("UPDATE identity_verification_steps SET status='VERIFIED',source='apiir-live' WHERE case_id=$1 AND step='iban'",[result.caseId]);
    await pool.query("INSERT INTO identity_verification_steps(case_id,step,source,status,reason) VALUES($1,'iban_info','apiir-live','VERIFIED','SQL_TEST_FIXTURE')",[result.caseId]);
    await pool.query("INSERT INTO identity_provider_requests(case_id,step) VALUES($1,'iban_info')",[result.caseId]);
    await pool.query("INSERT INTO identity_provider_results(case_id,step,http_status) VALUES($1,'iban_info',200)",[result.caseId]);
    const requestGate=await withdrawalIdentityGate(db,settler.id,card,iban);
    assert.equal(requestGate.allowed,true);
    assert.ok(requestGate.allowed && requestGate.snapshot);
    const snapshot=requestGate.snapshot;
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban,snapshot),true);
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban,null),false,"old withdrawal cannot borrow new evidence");
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban,{...snapshot,profileVersion:snapshot.profileVersion-1}),false);
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban,{...snapshot,accountCaseId:randomUUID()}),false);
    const revised=await pool.connect();
    try {
      await revised.query("BEGIN");
      await revised.query("UPDATE specialist_bank_cards SET verification_status='rejected' WHERE id=$1",[card]);
      await revised.query("UPDATE specialist_bank_cards SET verification_status='approved' WHERE id=$1",[card]);
      assert.equal(await identityPayoutAllowed(drizzle(revised),settler.id,card,iban,snapshot),false,"a reverted account change does not restore an old withdrawal");
      assert.equal(await identityPayoutAllowed(drizzle(revised),settler.id,card,iban),false,"a new request needs newly proven ownership, not just approved card status");
    } finally {await revised.query("ROLLBACK");revised.release();}
    delete process.env.IDENTITY_ENFORCE_STAGING_SETTLEMENT;
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban,snapshot),false,"disabling pilot cannot bypass a captured proof");
    process.env.KARIXO_MANAGED_RUNTIME="true";
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban),false,"managed staging target does not downgrade to legacy proof");
    delete process.env.KARIXO_MANAGED_RUNTIME;
    process.env.IDENTITY_ENFORCE_STAGING_SETTLEMENT="true";
    const connection=await pool.connect();
    try {
      await connection.query("BEGIN");
      await connection.query("UPDATE users SET phone='09000000915' WHERE id=$1",[settler.id]);
      assert.equal(await identityPayoutAllowed(drizzle(connection),settler.id,card,iban),false,"legacy phone mutation invalidates ownership proof");
    } finally { await connection.query("ROLLBACK");connection.release(); }
    assert.equal(await identityPayoutAllowed(db,settler.id,card2,otherIban),false,"new card needs its own proof");
    assert.equal(await identityPayoutAllowed(db,settler.id,card,otherIban),false,"routing snapshot changes do not inherit");
    await decide(first,result.caseId,"SUSPEND","SECURITY");
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban),false);
    await pool.query("UPDATE identity_profiles SET version=version+1 WHERE user_id=$1",[settler.id]);
    assert.equal(await identityPayoutAllowed(db,settler.id,card,iban),false);
    delete process.env.IDENTITY_ENFORCE_STAGING_SETTLEMENT;
  });
  await t.test("Business queue claims once, clears ciphertext, and cannot infer authority from membership", async()=>{
    const calls:string[]=[];
    const company="14000567670";
    const adapter=syntheticApiIr(async(url)=>{
      const op=String(url).split("/").at(-1)!;
      calls.push(op);
      const data=op==="CompanyInfo"?{nationalID:company,active:true}:op==="CompanySignatories"?{signholders:{obligatorySignature:[{personID:claim.nationalCode}],normalSignature:[],obligatoryAndNormalSignature:[]}}:op==="CompanyNewspapers"?[{nationalID:company,publicationDate:"1400/1/1",newsID:1,description:"fixture only"}]:{boardMembers:[],shareHolders:[]};
      return Response.json({success:true,data});
    });
    const p=new IdentityAssurance(pool,key,adapter,stageKey);
    const params={kind:"BUSINESS",company,purpose:"JOINT_SIGNATURE"} as const;
    const idem=randomUUID();
    const [a,b]=await Promise.all([p.run(business,claim,idem,params,false),p.run(business,claim,idem,params,false)]);
    assert.equal(a.caseId,b.caseId); assert.equal(a.status,"PENDING");assert.deepEqual(calls,[]);
    const queued=(await pool.query("SELECT job_ciphertext FROM identity_verification_cases WHERE id=$1",[a.caseId])).rows[0];
    assert.equal(queued.job_ciphertext.includes(Buffer.from(company)),false);
    await pool.query("UPDATE users SET role='client' WHERE id=$1",[business.id]);
    try { assert.equal(await p.workOneBusiness(),null); assert.deepEqual(calls,[]); }
    finally { await pool.query("UPDATE users SET role='specialist' WHERE id=$1",[business.id]); }
    const finished=(await Promise.all([p.workOneBusiness(),p.workOneBusiness()])).filter(Boolean);
    assert.equal(finished.length,1); assert.equal(finished[0]?.status,"MANUAL_REVIEW");
    assert.deepEqual(calls,["CompanyInfo","CompanySignatories","CompanyNewspapers","CompanyMembers"]);
    assert.equal((await pool.query("SELECT job_ciphertext FROM identity_verification_cases WHERE id=$1",[a.caseId])).rows[0].job_ciphertext,null);
    const stale=await p.run(business,claim,randomUUID(),{...params,purpose:"CONTRACT"},false);
    await pool.query("UPDATE identity_verification_cases SET created_at=now()-interval '3 minutes' WHERE id=$1",[stale.caseId]);
    assert.equal((await p.cleanupAbandoned()).jobs,1);
    assert.equal(await p.workOneBusiness(),null);
  });
  await t.test("Video phrase/session binding, IDOR, expiry and clip replay on PostgreSQL",async()=>{
    const provider=fixture({isPassed:true,isMatch:true,isLiveness:true,isSpeechMatched:true,matchingScore:91,livenessScore:91,speechScore:70});
    const p=new IdentityAssurance(pool,key,provider), phrase="جملهٔ امن آزمایشی برای ضبط";
    const media=Buffer.concat([Buffer.from([0x1a,0x45,0xdf,0xa3]),Buffer.from("webm"),Buffer.alloc(28)]).toString("base64");
    const prepare=async(expired:boolean)=>{
      const id=randomUUID();
      await pool.query(`INSERT INTO identity_verification_cases(id,user_id,profile_version,idempotency_key,claim_fingerprint,policy_version,consent_version,status,kind,scope,session_id)
        SELECT $1,user_id,version,$2,claim_fingerprint,policy_version,$3,'PENDING','VIDEO','fixture',$4 FROM identity_profiles WHERE user_id=$4`,[id,randomUUID(),VIDEO_CONSENT,video.id]);
      await pool.query(`INSERT INTO biometric_verification_sessions(case_id,phrase_fingerprint,expires_at,thresholds) VALUES($1,$2,now()+make_interval(secs=>$3),$4)`,[id,identityFingerprint(key,"phrase",`${id}:${phrase}`),expired?-2:120,videoThresholds]);
      return id;
    };
    const expired=await prepare(true);
    assert.equal((await p.submitVideo(video,claim,expired,phrase,"Test99",media,"video/webm")).status,"EXPIRED");
    const current=await prepare(false);
    await assert.rejects(()=>p.submitVideo(other,claim,current,phrase,"Test99",media,"video/webm"),{code:"NOT_FOUND"});
    await assert.rejects(()=>p.submitVideo(video,claim,current,"wrong phrase","Test99",media,"video/webm"),{code:"SCOPE_INVALID"});
    assert.equal((await p.submitVideo(video,claim,current,phrase,"Test99",media,"video/webm")).status,"INCOMPLETE");
    assert.equal((await p.submitVideo(video,claim,current,phrase,"Test99",media,"video/webm")).status,"INCOMPLETE");
    assert.equal((await pool.query("SELECT matching FROM identity_provider_results WHERE case_id=$1",[current])).rows[0].matching,"91");
    const again=await prepare(false);
    await assert.rejects(()=>p.submitVideo(video,claim,again,phrase,"Test99",media,"video/webm"),{code:"CLIP_REPLAYED"});
    assert.equal((await p.cancelVideo(video,again)).status,"CANCELLED");
  });
  await t.test("Managed document upload admits only specialists and publishes only scanned bytes to the verification bucket",async()=>{
    const upload=(await import("@/app/api/files/upload/route")).POST;
    const data=Buffer.from("%PDF-1.7\n% fixture-only\n%%EOF\n");
    let scannerReply="stream: TestSig FOUND\0", scanned=0,puts=0;
    const clamd=createServer(socket=>{
      let bytes=Buffer.alloc(0);
      socket.on("data",chunk=>{
        bytes=Buffer.concat([bytes,chunk]);
        if(bytes.length<10+8+data.length)return;
        assert.deepEqual(bytes.subarray(14,-4),data);
        scanned++;
        socket.end(scannerReply);
      });
    });
    await new Promise<void>(resolve=>clamd.listen(0,"127.0.0.1",resolve));
    const address=clamd.address();assert.ok(address && typeof address!=="string");
    const env={STORAGE_PROVIDER:"s3",KARIXO_S3_ENDPOINT:"https://storage.fixture.invalid",KARIXO_S3_REGION:"us-east-1",KARIXO_S3_VERIFICATION_BUCKET:"verification-fixture",KARIXO_S3_VERIFICATION_ACCESS_KEY:"fixture-access",KARIXO_S3_VERIFICATION_SECRET_KEY:"fixture-secret",KARIXO_CLAMD_HOST:"127.0.0.1",KARIXO_CLAMD_PORT:String(address.port)};
    const saved=new Map(Object.keys(env).map(k=>[k,process.env[k]])), fetchBefore=globalThis.fetch;
    const send=(token:string)=>{
      const form=new FormData();form.set("folder","verification");form.set("file",new Blob([data],{type:"application/pdf"}),"fixture.pdf");
      return upload(new NextRequest("https://example.invalid/api/files/upload",{method:"POST",headers:{origin:"https://example.invalid",cookie:`${SESSION_COOKIE}=${token}`},body:form}));
    };
    try {
      Object.assign(process.env,env);
      globalThis.fetch=async (input,init)=>{
        const request=input instanceof Request?input:new Request(input,init);
        const url=new URL(request.url);assert.equal(url.origin,env.KARIXO_S3_ENDPOINT);
        assert.match(url.pathname,/^\/verification-fixture\/verification\/s3\/v1\/[a-f0-9]{32}\.pdf$/);
        assert.equal(request.method,"PUT");assert.equal(request.headers.get("x-amz-acl"),null);
        assert.match(request.headers.get("content-disposition")??"",/^attachment/);
        assert.deepEqual(Buffer.from(await request.arrayBuffer()),data);
        puts++;return new Response(null,{status:200});
      };
      await pool.query("UPDATE users SET role='client' WHERE id=$1",[other.id]);
      try { assert.equal((await send(other.token)).status,403); }
      finally { await pool.query("UPDATE users SET role='specialist' WHERE id=$1",[other.id]); }
      assert.equal(scanned,0);assert.equal(puts,0);
      assert.equal((await send(pro.token)).status,400);
      scannerReply="stream: scan ERROR\0";
      assert.equal((await send(pro.token)).status,503);
      assert.equal(puts,0);
      assert.equal((await pool.query("SELECT count(*)::int n FROM stored_files WHERE owner_user_id=$1",[pro.id])).rows[0].n,0);
      scannerReply="stream: OK\0";
      const response=await send(pro.token);assert.equal(response.status,200);
      const file=(await response.json()).data;
      assert.equal(file.private,true);assert.equal(file.key,undefined);assert.equal(puts,1);assert.equal(scanned,3);
      const route=(await import("@/app/api/files/[id]/route")).GET;
      for(const [token,status] of [[pro.token,302],[other.token,403],[first.token,403]] as const){
        const r=await route(new NextRequest(`https://example.invalid${file.url}`,{headers:{cookie:`${SESSION_COOKIE}=${token}`}}),{params:Promise.resolve({id:file.id})});
        assert.equal(r.status,status);
        assert.match(r.headers.get("cache-control")??"",/no-store/);
        if(status!==302)assert.equal(r.headers.get("location"),null);
      }
    } finally {
      globalThis.fetch=fetchBefore;for(const [k,v] of saved)if(v===undefined)delete process.env[k];else process.env[k]=v;
      await new Promise<void>(resolve=>clamd.close(()=>resolve()));
    }
  });
  await t.test("Private professional document reuse retains existing security and never overrides provider outcomes",async()=>{
    const file=randomUUID(),doc=randomUUID();
    const slug=SERVICE_RISK_PROFILES.find((r)=>r.risk==="LOW"&&r.allowExperiential&&!r.requiresLicense)!.slug;
    await pool.query(`INSERT INTO stored_files(id,owner_user_id,bucket,object_key,folder,content_type,byte_size,visibility) VALUES($1,$2,'documents',$3,'documents','application/pdf',20,'private')`,[file,pro.id,`documents/s3/v1/${file.replaceAll("-","")}.pdf`]);
    await pool.query(`INSERT INTO verification_documents(id,specialist_id,document_type,file_url,status) VALUES($1,'identity-professional','certificate',$2,'approved')`,[doc,`/api/files/${file}`]);
    const p=new IdentityAssurance(pool,key,fixture(true));
    const form={kind:"PROFESSIONAL",service:slug,credential:"DOCUMENT",documentId:doc} as const;
    await assert.rejects(()=>p.run(settler,claim,randomUUID(),form,false),{code:"NOT_FOUND"});
    const r=await p.run(pro,claim,randomUUID(),form,false);
    assert.equal(r.status,"MANUAL_REVIEW");
    const fileHandler=await import("@/app/api/identity/admin/document/[caseId]/route");
    const request=new NextRequest(`https://example.invalid/api/identity/admin/document/${r.caseId}`,{method:"POST",headers:{origin:"https://example.invalid",cookie:`${SESSION_COOKIE}=${settler.token}`}});
    assert.equal((await fileHandler.POST(request,{params:Promise.resolve({caseId:r.caseId})})).status,403);
    const decision={type:"case",id:r.caseId,action:"ACCEPT_DOCUMENT",reason:"EVIDENCE"} as const;
    const docIntent={type:"document",id:r.caseId} as const;
    const asReviewer=(path:string,body:object,origin="https://example.invalid",token=first.token)=>new NextRequest(`https://example.invalid${path}`,{method:"POST",headers:{origin,cookie:`${SESSION_COOKIE}=${token}`,"Content-Type":"application/json"},body:JSON.stringify(body)});
    const callDoc=(origin?:string)=>fileHandler.POST(asReviewer(`/api/identity/admin/document/${r.caseId}`,{},origin),{params:Promise.resolve({caseId:r.caseId})});
    const admin=await import("@/app/api/identity/admin/route");
    const callDecision=(body:object,token=first.token)=>admin.POST(asReviewer("/api/identity/admin",body,undefined,token));
    const siblingToken=randomUUID();
    await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('review-sibling',$1,$2,now()+interval '1 hour')",[first.id,hashToken(siblingToken)]);
    const fileRoute=await import("@/app/api/files/[id]/route");
    const originalDownload=await fileRoute.GET(new NextRequest(`https://example.invalid/api/files/${file}`,{headers:{cookie:`${SESSION_COOKIE}=${first.token}`}}),{params:Promise.resolve({id:file})});
    assert.equal(originalDownload.status,403);
    try{
      const { enrollTotp, verifyTotpCode }=await import("@/services/otp/totp");
      const { generate }=await import("otplib");
      const totp=await import("@/app/api/auth/stepup/totp/verify/route");
      const {secret}=await enrollTotp(first.id,"identity fixture");
      const token=await generate({secret});
      assert.equal(await verifyTotpCode(first.id,token),true);
      // The activation/login check consumed this time step; step-up needs the next.
      const stepUpToken=await generate({secret,epoch:Math.floor(Date.now()/30_000)*30+30});
      assert.equal((await totp.POST(asReviewer("/api/auth/stepup/totp/verify",{token:stepUpToken,intent:decision}))).status,200);
      assert.equal((await callDecision(decision,siblingToken)).status,403);
      assert.equal((await callDecision({...decision,id:randomUUID()})).status,403);
      assert.equal((await callDecision({...decision,action:"REJECT"})).status,403);
      assert.equal((await callDecision({...decision,reason:"OTHER"})).status,403);
      assert.equal((await callDecision({type:"case-read",id:r.caseId})).status,403);
      assert.equal((await callDoc()).status,403);
      const decisions=await Promise.all([callDecision(decision),callDecision(decision)]);
      assert.deepEqual(decisions.map(x=>x.status).sort(),[200,403]);
      assert.equal((await decisions.find(x=>x.ok)!.json()).status,"MANUAL_REVIEW");
      assert.equal((await callDecision(decision)).status,403);
    } finally {
      await pool.query("DELETE FROM totp_secrets WHERE user_id=$1",[first.id]);
      await pool.query("DELETE FROM sessions WHERE id='review-sibling'");
    }
    await grant(first,docIntent);
    assert.equal((await callDoc("https://another.invalid")).status,403);
    // Only a URL is generated using fixture configuration; no request is sent to S3.
    const config={KARIXO_S3_ENDPOINT:"https://storage.example.invalid",KARIXO_S3_REGION:"us-east-1",KARIXO_S3_VERIFICATION_BUCKET:"verification-fixture",KARIXO_S3_VERIFICATION_ACCESS_KEY:"fixture-only",KARIXO_S3_VERIFICATION_SECRET_KEY:"fixture-only"};
    Object.assign(process.env,config);
    try {
      await pool.query("UPDATE users SET role='client' WHERE id=$1",[pro.id]);
      try { const denied=await callDoc();assert.equal(denied.status,404);assert.equal((await denied.json()).url,undefined); }
      finally { await pool.query("UPDATE users SET role='specialist' WHERE id=$1",[pro.id]); }
      await grant(first,docIntent);
      const result=await callDoc();
      assert.equal(result.status,200);
      assert.equal(result.headers.get("cache-control"),"private, no-store");
      const url=new URL((await result.json()).url);
      assert.equal(url.origin,"https://storage.example.invalid");
      assert.equal(url.searchParams.get("X-Amz-Expires"),"60");
      assert.equal((await callDoc()).status,403);
      assert.equal((await pool.query("SELECT count(*) n FROM identity_staff_access_logs WHERE action='DOCUMENT_READ' AND case_id=$1",[r.caseId])).rows[0].n,"1");
    } finally {for(const slot of Object.keys(config)) delete process.env[slot];}
    await assert.rejects(()=>decide(first,r.caseId,"ACCEPT_DOCUMENT","EVIDENCE"),{code:"STATE_CONFLICT"});
    await assert.rejects(()=>setStricterPolicy(pool,first,slug,"SAFETY"),{code:"SCOPE_INVALID"});
    await grant(reviewer,{type:"policy",slug,reason:"SAFETY"});
    await setStricterPolicy(pool,reviewer,slug,"SAFETY");
    const stricter=await p.run(pro,claim,randomUUID(),form,false);
    await assert.rejects(()=>decide(first,stricter.caseId,"ACCEPT_DOCUMENT","EVIDENCE"),{code:"STATE_CONFLICT"});
  });
  await t.test("Formal change needs separate reviewers and new proof; wrong/synthetic OTP or provider cannot apply",async()=>{
    // National change compares the old verified fingerprint; proposed code is
    // independent from the owner's old fixture proof.
    const p=new IdentityChanges(pool,key,stageKey,fixture(true));
    const opened=await p.request(national,"NATIONAL_CODE","LEGAL_UPDATE",claim);
    assert.equal((await pool.query("SELECT state FROM identity_profiles WHERE user_id=$1",[national.id])).rows[0].state,"CHANGE_REVIEW");
    await assert.rejects(()=>p.reverify(national,opened.id,randomUUID()),{code:"STATE_CONFLICT"});
    await change(p,first,opened.id,"RECOMMEND_CHANGE","IDENTITY");
    await assert.rejects(()=>change(p,first,opened.id,"CONFIRM_CHANGE","IDENTITY"),{code:"STATE_CONFLICT"});
    await change(p,reviewer,opened.id,"CONFIRM_CHANGE","IDENTITY");
    await assert.rejects(()=>p.reverify(other,opened.id,randomUUID()),{code:"NOT_FOUND"});
    const idem=randomUUID();
    assert.equal((await p.reverify(national,opened.id,idem)).status,"INCOMPLETE");
    assert.equal((await p.reverify(national,opened.id,idem)).status,"INCOMPLETE");
    assert.equal((await p.list(national))[0].state,"REVERIFY_REQUIRED");
    await change(p,first,opened.id,"REJECT","EVIDENCE");
    assert.equal((await pool.query("SELECT state FROM identity_profiles WHERE user_id=$1",[national.id])).rows[0].state,"UNVERIFIED");
    const next=await p.request(phone,"PHONE","CORRECTION",claim,"09000000899");
    await change(p,first,next.id,"RECOMMEND_CHANGE","IDENTITY"); await change(p,reviewer,next.id,"CONFIRM_CHANGE","IDENTITY");
    await assert.rejects(()=>p.sendPhoneOtp(phone,next.id),{code:"SCOPE_INVALID"});
    assert.equal((await p.reverify(phone,next.id,randomUUID(),"654321")).status,"INCOMPLETE");
    assert.equal((await pool.query("SELECT phone FROM users WHERE id=$1",[phone.id])).rows[0].phone,phone.phone);
  });
  await t.test("Existing OTP engine rejects wrong, expired and replay; valid challenge is one-use",async()=>{
    const dummy="09000000990", purpose="identity-fixture-only";
    const first=await createOtpChallenge({phone:dummy,purpose,code:"123456"});
    assert.equal((await verifyOtpChallenge({phone:dummy,purpose,code:"654321"})).valid,false);
    await pool.query("UPDATE otp_challenges SET expires_at=now()-interval '1 minute' WHERE id=$1",[first.id]);
    assert.equal((await verifyOtpChallenge({phone:dummy,purpose,code:"123456"})).valid,false);
    await createOtpChallenge({phone:dummy,purpose,code:"123456"});
    assert.equal((await verifyOtpChallenge({phone:dummy,purpose,code:"123456"})).valid,true);
    assert.equal((await verifyOtpChallenge({phone:dummy,purpose,code:"123456"})).valid,false);
  });
  await t.test("Production-style OTP provenance requires one-use upstream acceptance, not a successful mock challenge",async()=>{
    const uid=other.id, candidate=other.phone, challenged=await createOtpChallenge({phone:candidate,purpose:"login",code:"123456"});
    await pool.query("DELETE FROM identity_otp_session_proofs WHERE session_id=$1",[uid]);
    const verify=await verifyOtpChallenge({phone:candidate,purpose:"login",code:"123456"});
    assert.equal(verify.challengeId,challenged.id);
    await recordPilotOtpProof({userId:uid,role:other.role,phone:candidate,token:other.token,challengeId:verify.challengeId});
    assert.equal((await pool.query("SELECT 1 FROM identity_otp_session_proofs WHERE session_id=$1",[uid])).rowCount,0);
    const accepted=await createOtpChallenge({phone:candidate,purpose:"login",code:"123456"});
    await pool.query("INSERT INTO identity_otp_deliveries(challenge_id) VALUES($1)",[accepted.id]);
    const second=await verifyOtpChallenge({phone:candidate,purpose:"login",code:"123456"});
    await recordPilotOtpProof({userId:uid,role:other.role,phone:candidate,token:other.token,challengeId:second.challengeId});
    assert.equal((await pool.query("SELECT live_delivery FROM identity_otp_session_proofs WHERE session_id=$1",[uid])).rows[0].live_delivery,true);
    assert.equal((await pool.query("SELECT 1 FROM identity_otp_deliveries WHERE challenge_id=$1",[accepted.id])).rowCount,0);
    const purpose="ic-fixture-only";
    const change=await createOtpChallenge({phone:candidate,purpose,code:"123456"});
    assert.equal(await consumeAcceptedChangeSms(pool,change.id,candidate,purpose),false);
    assert.equal(await recordAcceptedIdentitySms(pool,change.id),true);
    assert.equal((await verifyOtpChallenge({phone:candidate,purpose,code:"123456"})).valid,true);
    assert.equal(await consumeAcceptedChangeSms(pool,change.id,candidate,"ic-foreign-fixture"),false);
    assert.equal(await consumeAcceptedChangeSms(pool,change.id,candidate,purpose),true);
    assert.equal(await consumeAcceptedChangeSms(pool,change.id,candidate,purpose),false);
  });
  await t.test("Performance sample for Basic vs scoped status and paged auditor handler",async()=>{
    assert.equal(await recordBoundStepUp(reviewer,"totp"),true);
    const admin=await import("@/app/api/identity/admin/route");
    const basic=await import("@/app/api/identity/me/route");
    const assurance=await import("@/app/api/identity/assurance/route");
    for (const [name,fn,path,cookie] of [["basic",basic.GET,"/api/identity/me",video.token],["assurance",assurance.GET,"/api/identity/assurance",video.token],["staff",admin.GET,"/api/identity/admin?kind=VIDEO",reviewer.token]] as const) {
      const samples:number[]=[];
      for(let i=0;i<20;i++) { const time=performance.now();const result=await fn(new NextRequest(`https://example.invalid${path}`,{headers:{cookie:`${SESSION_COOKIE}=${cookie}`}}));assert.equal(result.status,200);samples.push(performance.now()-time); }
      samples.sort((a,b)=>a-b);console.log(`identity fixture benchmark ${name}: n=${samples.length} p50=${samples[9].toFixed(2)}ms p95=${samples[18].toFixed(2)}ms`);
    }
  });
}
