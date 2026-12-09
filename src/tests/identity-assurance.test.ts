import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalIban, medicalDecision, licenseDecision, companyNewspapersDecision, videoDecision, ibanInfoDecision } from "@/core/identity/domain";
import { apiIrFixtureFingerprint, apiIrGrant, configuredVideoThresholds, syntheticApiIr, type PilotOperation } from "@/services/identity/apiir";
import { parseVideoClip } from "@/services/identity/assurance";
import { openProposal, sealProposal, changeKey } from "@/services/identity/changes";
import { shouldDropKivEvent } from "@/core/observability/scrub";
if (!process.env.NODE_ENV) Object.assign(process.env,{NODE_ENV:"test"});
const person={mobile:"09000000101",nationalCode:"0012345679",birthDate:"1370/1/1",firstName:"علی",lastName:"نوری",fatherName:"حسن"};
const id="14000567670";
const env={NODE_ENV:"production",CONTEXT:"deploy-preview",KARIXO_IDENTITY_PILOT:"isolated-staging",APIIR_LIVE_CONFIRMATION:"owner-approved-staging-only",APIIR_TOKEN:"synthetic-test-not-a-token",OTP_PROVIDER:"melipayamak",APIIR_STAGING_SERVICES:"License,VideoVerify,VideoVerifySpeechText,IbanMatchPro",IDENTITY_EXTENDED_PROVIDER_CONFIRMATION:"owner-approved-fixtures-only",IDENTITY_VIDEO_MIME:"video/webm",IDENTITY_VIDEO_THRESHOLDS:"80,80,50"};
const iban=Array.from({length:98},(_,i)=>`IR${String(i).padStart(2,"0")}${"0".repeat(19)}001`).find(canonicalIban)!;

test("Extended provider grants require explicit consent, whitelist, strict TLS and documented threshold floors",()=>{
  assert.equal(apiIrGrant({...env,IDENTITY_EXTENDED_PROVIDER_CONFIRMATION:""},"License"),null);
  assert.equal(apiIrGrant({...env,NODE_TLS_REJECT_UNAUTHORIZED:"0"},"IbanMatchPro"),null);
  assert.equal(apiIrGrant({...env,IDENTITY_VIDEO_THRESHOLDS:"79,80,50"},"VideoVerify"),null);
  assert.equal(apiIrGrant({...env,IDENTITY_VIDEO_MIME:"video/unknown"},"VideoVerifySpeechText"),null);
  assert.equal(apiIrGrant(env,"VideoVerify"),env.APIIR_TOKEN);
  assert.deepEqual(configuredVideoThresholds({...env,IDENTITY_VIDEO_THRESHOLDS:"90,85,55"}),{matchingThreshold:90,livenessThreshold:85,speechThreshold:55});
});
test("All 19 API.ir operations distinguish runtime gates from contract-only fixtures",()=>{
  const connected = ["Shahkar","PersonInfo","VideoVerifySpeechText","VideoVerify","License","MedicalLicense","CompanyInfo","CompanyMembers","CompanyNewspapers","CompanySignatories","IbanMatch","IbanMatchPro","IbanInfo"] as const;
  const contractOnly = ["ShahkarLite","ShahkarPro","PersonData","CardMatch","CardMobileMatch","SmsOTP"] as const;
  const configured={...env,APIIR_PERSONINFO_GENDER_CODES:"1,2",APIIR_STAGING_SERVICES:[...connected,...contractOnly].join(",")};
  for(const op of connected){
    assert.equal(apiIrGrant(configured,op),configured.APIIR_TOKEN,op);
    assert.equal(apiIrGrant({...configured,APIIR_STAGING_SERVICES:""},op),null,op);
    assert.equal(apiIrGrant({...configured,APIIR_TOKEN:undefined},op),null,op);
    assert.equal(apiIrGrant({...configured,CONTEXT:"production"},op),null,op);
    if(op!=="Shahkar" && op!=="PersonInfo") assert.equal(apiIrGrant({...configured,IDENTITY_EXTENDED_PROVIDER_CONFIRMATION:""},op),null,op);
  }
  for(const op of contractOnly) assert.equal(apiIrGrant(configured,op as unknown as PilotOperation),null,op);
});
test("Fixture manifests bind operation and normalized private tuple",()=>{
  const key=Buffer.alloc(32,7);
  const a=apiIrFixtureFingerprint(key,"Shahkar",{nationalCode:person.nationalCode,mobile:person.mobile});
  assert.notEqual(a,apiIrFixtureFingerprint(key,"Shahkar",{nationalCode:person.nationalCode,mobile:"09000000110"}));
  assert.notEqual(apiIrFixtureFingerprint(key,"CompanyInfo",{nationalID:id}),apiIrFixtureFingerprint(key,"CompanySignatories",{nationalID:id}));
});
test("License wrong tracking, inactive, missing issuer/date and expired are distinct",()=>{
  const v={nationalCode:person.nationalCode,fullName:"علی نوری",trackingCode:"T01",isuuer:"Fixture",title:"Fixture",issueDate:"1390/1/1",expireDate:"1490/1/1"};
  assert.equal(licenseDecision(person,"T02",v).reason,"LICENSE_CODE_DIFFERS");
  assert.equal(licenseDecision(person,"T01",{...v,active:false}).reason,"LICENSE_INACTIVE");
  assert.equal(licenseDecision(person,"T01",{...v,isuuer:null}).status,"INCOMPLETE");
  assert.equal(licenseDecision(person,"T01",{...v,expireDate:"1400/1/1"}).status,"EXPIRED");
  assert.equal(licenseDecision(person,"T01",v).status,"MANUAL_REVIEW");
});
test("Medical records with inactive, contradictory or missing scope never grant",()=>{
  const li={expireDate:"1490/1/1",relatedDegree:"مدرک",licenseType:"پروانه",licenseCity:"تهران",isActive:true};
  const v={firstName:person.firstName,lastName:person.lastName,medicalCode:"00121",licenses:[li]};
  assert.equal(medicalDecision(person,"00121",v).status,"MANUAL_REVIEW");
  assert.equal(medicalDecision(person,"00121",{...v,licenses:[{...li,isActive:false}]}).reason,"MEDICAL_INACTIVE");
  assert.equal(medicalDecision(person,"00121",{...v,licenses:[{...li,expireDate:"1390/1/1"}]}).status,"EXPIRED");
  assert.equal(medicalDecision(person,"0121",v).status,"MISMATCH");
  assert.equal(medicalDecision(person,"00121",{...v,licenses:[{...li,licenseCity:null}]}).status,"INCOMPLETE");
});
test("Company notice contradiction is distinct from incomplete representation",()=>{
  const notice={nationalID:id,newsID:1,publicationDate:"1400/1/1",description:"fixture"};
  assert.equal(companyNewspapersDecision(id,[notice]).status,"MANUAL_REVIEW");
  assert.equal(companyNewspapersDecision(id,[notice,{...notice,nationalID:"14000567671"}]).status,"MISMATCH");
  assert.equal(companyNewspapersDecision(id,[{...notice,publicationDate:null}]).status,"INCOMPLETE");
});
test("IbanMatchPro does not send DoB and Info never equates holder names with ownership",async()=>{
  const provider=syntheticApiIr(async(url,req)=>{
    assert.equal(url,"https://s.api.ir/api/sw1/IbanMatchPro");
    assert.deepEqual(JSON.parse(String(req?.body)),{iban,nationalCode:person.nationalCode});
    return Response.json({success:true,data:false});
  });
  assert.equal((await provider.verifySettlementAccount(person,iban,true)).status,"MISMATCH");
  assert.equal(ibanInfoDecision({active:true,name:"",bankName:"Bank fixture"}).status,"INCOMPLETE");
  assert.equal(ibanInfoDecision({active:false,name:"fixture",bankName:"fixture"}).status,"MISMATCH");
});
test("Video rejects data URLs, fake containers, invalid base64 and malformed scores",()=>{
  assert.equal(parseVideoClip(Buffer.alloc(80).toString("base64"),"video/mp4"),null);
  assert.equal(parseVideoClip("data:video/webm;base64,AA==","video/webm"),null);
  assert.equal(parseVideoClip("A".repeat(5_000_004),"video/webm"),null);
  assert.equal(videoDecision({isPassed:true,isLiveness:true,isMatch:true,isSpeechMatched:true,matchingScore:"80%",livenessScore:80,speechScore:80}).status,"INCOMPLETE");
});
test("Video adapter uses documented body, validates verdicts and normalizes numeric scores",async()=>{
  const video={nationalCode:person.nationalCode,birthDate:person.birthDate,serialNumber:"Synthetic5",speechText:"عبارت آزمون مصنوعی",videoBase64:"YWJj"};
  const p=syntheticApiIr(async(url,req)=>{
    assert.ok(String(url).endsWith("/VideoVerify"));
    assert.deepEqual(JSON.parse(String(req?.body)),{...video,matchingThreshold:82,livenessThreshold:85,speechThreshold:51});
    return Response.json({success:true,data:{isPassed:true,isLiveness:true,isMatch:true,isSpeechMatched:true,matchingScore:"82.0",speechScore:51,livenessScore:88}});
  });
  const r=await p.verifyVideoIdentity(video,{matchingThreshold:82,livenessThreshold:85,speechThreshold:51});
  assert.equal(r.source,"synthetic");assert.deepEqual(r.scores,{matching:82,speech:51,liveness:88});
});
test("Video timeout never produces a conclusive verdict",async()=>{
  const provider=syntheticApiIr(async(_url,opts)=>new Promise((_resolve,reject)=>{
    const t=setTimeout(()=>reject(Error("fixture timeout guard")),500);
    opts?.signal?.addEventListener("abort",()=>{clearTimeout(t);reject(opts.signal?.reason);},{once:true});
  }),5);
  const res=await provider.verifyVideoIdentity({nationalCode:person.nationalCode,birthDate:person.birthDate,serialNumber:"Test000",speechText:"عبارت آزمایشی معتبر",videoBase64:"YWJj"});
  assert.equal(res.status,"PROVIDER_UNAVAILABLE");assert.equal(res.reason,"TIMEOUT");
});
test("Sensitive proposal AEAD binds version/case, rejects tampering and key reuse",()=>{
  const key=Buffer.alloc(32,32);
  const encrypted=sealProposal(key,"fixture",4,person);
  assert.equal(encrypted.includes(Buffer.from(person.nationalCode)),false);
  assert.deepEqual(openProposal(key,"fixture",4,encrypted),person);
  assert.throws(()=>openProposal(key,"fixture",5,encrypted));
  encrypted[16]^=1;
  assert.throws(()=>openProposal(key,"fixture",4,encrypted));
  assert.equal(changeKey({IDENTITY_CHANGE_ENCRYPTION_KEY:key.toString("hex")},key),null);
  assert.equal(shouldDropKivEvent({transaction:"POST /api/identity/change"}),true);
});

test("Managed staging identity requires an independently pinned staging target, verified TLS and target proof", async()=>{
  const {pilotEnvironment,identityTargetAttested}=await import("@/services/identity/pilot-config");
  const target="10000000-0000-4000-8000-000000000001";
  const candidate={...env,KARIXO_MANAGED_RUNTIME:"true",KARIXO_DEPLOYMENT_ENV:"staging",CONTEXT:"production",DATABASE_SSL:"verify-full",
    DATABASE_URL:"postgresql://fixture@db.fixture.invalid/karixo_staging",KARIXO_MANAGED_TARGET_ENDPOINT:"db.fixture.invalid:5432",KARIXO_MANAGED_TARGET_ID:target,IDENTITY_MANAGED_TARGET_ID:target};
  assert.equal(pilotEnvironment(candidate),true);
  assert.equal(pilotEnvironment({...candidate,KARIXO_DEPLOYMENT_ENV:"production"}),false);
  assert.equal(pilotEnvironment({...candidate,DATABASE_URL:candidate.DATABASE_URL.replace("karixo_staging","karixo_production")}),false);
  assert.equal(pilotEnvironment({...candidate,IDENTITY_MANAGED_TARGET_ID:""}),false);
  assert.equal(pilotEnvironment({...candidate,KARIXO_MANAGED_TARGET_ENDPOINT:"different.invalid:5432"}),false);
  assert.equal(pilotEnvironment({...candidate,DATABASE_SSL:"false"}),false);
  assert.equal(await identityTargetAttested(candidate,async()=>({rows:[{matched:false}]})),false);
  assert.equal(await identityTargetAttested(candidate,async(proof)=>{assert.deepEqual(proof.values,[target,"karixo_staging","fixture"]);return {rows:[{matched:true}]};}),true);
});

test("Unconnected API.ir contracts have exact synthetic bodies and cannot issue an OTP proof",async()=>{
  const { syntheticApiIrUnconnectedContracts }=await import("@/services/identity/apiir");
  const cardNumber="0000000000000001";
  const expected=[
    ["ShahkarLite",{mobile:person.mobile,nationalCode:person.nationalCode}],
    ["ShahkarPro",{mobile:person.mobile,nationalCode:person.nationalCode,isCompany:false}],
    ["PersonData",{nationalCode:person.nationalCode,birthDate:person.birthDate}],
    ["CardMatch",{nationalCode:person.nationalCode,birthDate:person.birthDate,cardNumber}],
    ["CardMobileMatch",{mobile:person.mobile,cardNumber}],
    ["SmsOTP",{mobile:person.mobile,code:"411022",template:1}],
  ];
  let n=0;
  const adapter=syntheticApiIrUnconnectedContracts(async(url,opts)=>{
    const [name,body]=expected[n++];
    assert.equal(url,`https://s.api.ir/api/sw1/${name}`);
    assert.deepEqual(JSON.parse(String(opts?.body)),body);
    return Response.json({success:true,data:name==="PersonData"?{...person,alive:true,gender:1,imageBase64:"synthetic-photo-bytes"}:true});
  });
  const res=await Promise.all([
    adapter({kind:"ShahkarLite",...person}),adapter({kind:"ShahkarPro",...person}),adapter({kind:"PersonData",claim:person}),
    adapter({kind:"CardMatch",...person,cardNumber}),adapter({kind:"CardMobileMatch",...person,cardNumber}),
    adapter({kind:"SmsOTP",mobile:person.mobile,code:"411022"}),
  ]);
  assert.equal(n,6); assert(res.every((r)=>r.source==="synthetic"));
  assert.equal(res[2].status,"VERIFIED"); assert(!JSON.stringify(res[2]).includes("synthetic-photo"));
  assert.equal(res[5].status,"IN_PROGRESS");
  assert.equal((await adapter({kind:"SmsOTP",mobile:person.mobile,code:"411022",template:5})).status,"INCOMPLETE");
  assert.equal(n,6);
});
