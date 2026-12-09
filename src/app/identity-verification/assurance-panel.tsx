"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import type { AssuranceKind, IdentityClaim, IdentityStatus } from "@/core/identity/domain";
import { formatJalaliDate } from "@/core/utils/jalali";

const endpoint = "/api/identity/assurance", changeEndpoint = "/api/identity/change";
const button = "rounded-lg border border-current px-3 py-2 font-medium disabled:opacity-50";
const input = "min-w-0 rounded-lg border border-slate-500 bg-transparent p-2";
const panel = "space-y-3 rounded-xl border border-slate-400/40 p-4";
const maxMedia = 3_750_000;
export const statusFa: Record<IdentityStatus, string> = {
  NOT_STARTED: "آغاز نشده", IN_PROGRESS: "در حال تکمیل", VERIFIED: "شاهد استعلام تأیید شد", MISMATCH: "عدم تطابق", PENDING: "در انتظار نتیجه",
  PROVIDER_UNAVAILABLE: "سرویس در دسترس نیست یا نتیجه قطعی نیست", PROVIDER_REJECTED: "سرویس درخواست را نپذیرفت؛ به معنی عدم تطابق نیست",
  MANUAL_REVIEW: "نیازمند بررسی انسانی", EXPIRED: "منقضی", CANCELLED: "لغو شده", INCOMPLETE: "اطلاعات یا پاسخ ناقص است",
};
export const kindFa: Record<AssuranceKind,string> = { BASIC:"هویت پایه", VIDEO:"ویدئو", PROFESSIONAL:"صلاحیت حرفه‌ای", BUSINESS:"کسب‌وکار و نمایندگی", SETTLEMENT:"حساب تسویه" };
export const changeFa: Record<string,string> = { REQUESTED:"درخواست ثبت شد", RECOMMENDED:"در انتظار تأیید نفر دوم", REVERIFY_REQUIRED:"در انتظار استعلام دوباره", APPLIED:"اصلاح اعمال شد؛ احراز پایه لازم است", REJECTED:"رد شد", SUSPENDED:"معلق" };
export const reasonFa: Record<string,string> = { SCOPE:"دامنهٔ اختیار", EVIDENCE:"مدارک", OWNERSHIP:"مالکیت", SECURITY:"امنیت", IDENTITY:"هویت", INCOMPLETE:"اطلاعات ناقص", OTHER:"سایر" };
const errors: Record<string,string> = { PROVIDER_UNAVAILABLE:statusFa.PROVIDER_UNAVAILABLE, BASIC_REQUIRED:"احراز پایهٔ معتبر و همان مشخصات لازم است.", FRESH_OTP_REQUIRED:"دوباره با کد پیامکی وارد شوید.", STATE_CONFLICT:"مرحله دیگر قابل اجرا نیست یا وابستگی در انتظار رسیدگی وجود دارد.", NOT_FOUND:"پرونده یا مدرک متعلق به این حساب یافت نشد.", BUDGET_LIMIT:"سقف تلاش آزمایشی پر شده است.", CLIP_REPLAYED:"ویدئو قبلاً استفاده شده؛ از ضبط جدید استفاده کنید.", INVALID_INPUT:"ورودی‌ها یا فرمت ویدئو را بررسی کنید." };
const fields: [keyof IdentityClaim,string,number][] = [["nationalCode","کد ملی",20],["birthDate","تاریخ تولد شمسی (سال/ماه/روز)",20],["firstName","نام",100],["lastName","نام خانوادگی",100],["fatherName","نام پدر",100]];
function ClaimFields() {
  return <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="font-medium">مشخصات هویتی</legend>{fields.map(([name,label,size]) => <label key={name} className="grid gap-1 text-sm">{label}<input aria-label={label} name={name} maxLength={size} autoComplete="off" required className={input} /></label>)}</fieldset>;
}
function claimOf(data: FormData) { return Object.fromEntries(fields.map(([name]) => [name,String(data.get(name) ?? "")])) as IdentityClaim; }
function encodeBlob(blob: Blob) { return new Promise<string>((resolve,reject) => { const reader = new FileReader(); reader.onerror=()=>reject(new Error()); reader.onload=()=>resolve(String(reader.result).split(",")[1] ?? ""); reader.readAsDataURL(blob); }); }
interface Case { id:string; kind: AssuranceKind; status:IdentityStatus; decision?:string; decision_reason?:string; service_slug?:string; valid_until?:string | null }
interface ChoiceDocument { id:string; document_type:string; status:string; expires_at?:string | null }
interface ChoiceService { id:string; slug:string; name:string }
interface Progress { cases:Case[]; choices:{ documents:ChoiceDocument[]; cards:{id:string;bank_name:string;masked_pan:string}[]; services?:ChoiceService[] }; availability: { video:boolean; mime:string; license:boolean; medical:boolean; business:boolean; settlement:boolean } }
const docStatusFa: Record<string,string> = { approved:"تأیید شده", pending:"در انتظار بررسی", rejected:"رد شده", expired:"منقضی شده" };
interface Change { id:string; kind:"PHONE"|"NATIONAL_CODE"; state:string; decision_reason?:string; ready:boolean }
interface ChangeProgress { changes:Change[]; canReverify:boolean; canOpen?:boolean; unavailable?:boolean }
interface Phrase { caseId:string; phrase:string; expiresAt:string }
export function AssurancePanel({ level, freshOtp, canRequestChange, onChange }: { level:number; freshOtp:boolean; canRequestChange:boolean; onChange:()=>void }) {
  const [state,setState] = useState<Progress>();
  const [change,setChange] = useState<ChangeProgress>();
  const [kind,setKind] = useState<Exclude<AssuranceKind,"BASIC">>("PROFESSIONAL");
  const [credential,setCredential] = useState("DOCUMENT");
  const [owner,setOwner] = useState("PERSON");
  const [changeKind,setChangeKind] = useState("PHONE");
  const [phrase,setPhrase] = useState<Phrase>();
  const [recording,setRecording] = useState(false);
  const [clip,setClip] = useState<Blob>();
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  const camera = useRef<HTMLVideoElement>(null), stream = useRef<MediaStream>(null), recorder = useRef<MediaRecorder>(null), timer = useRef<ReturnType<typeof setTimeout>>(null);
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach((track)=>track.stop());
    stream.current=null;
    recorder.current=null;
  },[]);
  const refresh = useCallback(async (signal?:AbortSignal) => {
    try {
      const [a,b]=await Promise.all([fetch(endpoint,{cache:"no-store",signal}),fetch(changeEndpoint,{cache:"no-store",signal})]);
      if(a.ok) setState(await a.json());
      if(b.ok) setChange(await b.json());
    } catch { /* The main status is shown separately. */ }
  },[]);
  useEffect(()=>{ const controller=new AbortController(); const id=setTimeout(()=>void refresh(controller.signal),0); return ()=>{clearTimeout(id);controller.abort();stop();}; },[refresh,stop]);
  useEffect(()=>{ if(!state?.cases.some((item)=>item.status==="PENDING")) return; const id=setTimeout(()=>void refresh(),5000); return ()=>clearTimeout(id); },[refresh,state]);
  const requestKey = useRef<string|null>(null);
  const changeKey = useRef<string|null>(null);
  async function post<T extends { status?: IdentityStatus; state?:string }>(url:string,body:object):Promise<T|null> {
    setBusy(true); setMessage("");
    try {
      const r=await fetch(url,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const data=await r.json();
      if(!r.ok) { setMessage(errors[data.error] ?? "عملیات انجام نشد. وضعیت را بررسی کنید."); return null; }
      setMessage(data.state ? changeFa[data.state] ?? "وضعیت به‌روز شد" : statusFa[data.status as IdentityStatus] ?? "وضعیت به‌روز شد");
      return data;
    } catch {setMessage("پاسخ دریافت نشد. ابتدا وضعیت پرونده را بررسی کنید.");return null;}
    finally { await refresh();setBusy(false); }
  }
  async function startRecording() {
    const mime=state?.availability.mime;
    if(!phrase || !mime || Date.now()>=Date.parse(phrase.expiresAt) || !navigator.mediaDevices || typeof MediaRecorder==="undefined" || !MediaRecorder.isTypeSupported(mime)) {setMessage("نشست یا قالب ضبط پشتیبانی نمی‌شود. ضبط تازه لازم است.");return;}
    try {
      const source=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:640},height:{ideal:480},frameRate:{ideal:20}},audio:true});
      stream.current=source;
      if(camera.current) {camera.current.srcObject=source; void camera.current.play().catch(()=>undefined);}
      const rec = new MediaRecorder(source,{mimeType:mime,videoBitsPerSecond:650_000,audioBitsPerSecond:64_000});
      recorder.current=rec; setClip(undefined); setRecording(true);
      const chunks:Blob[]=[]; let total=0;
      rec.ondataavailable=(e)=>{ total+=e.data.size; if(total<=maxMedia) chunks.push(e.data); else stop(); };
      rec.onstop=()=>{ setRecording(false); source.getTracks().forEach((t)=>t.stop()); if(total>maxMedia || !total) {setClip(undefined);setMessage("ضبط خالی یا بزرگ‌تر از حد مجاز است.");} else setClip(new Blob(chunks,{type:mime})); };
      rec.onerror=()=>{ stop();setRecording(false);setMessage("ضبط انجام نشد."); };
      rec.start(500); timer.current=setTimeout(stop,20000);
    } catch {stop();setRecording(false);setMessage("دسترسی دوربین و میکروفن را بررسی کنید.");}
  }
  async function submit(e:FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f=new FormData(e.currentTarget); if(f.get("consent")!=="yes") return;
    const claim=claimOf(f); requestKey.current ??= crypto.randomUUID();
    const common={claim,idempotencyKey:requestKey.current,consent:"identity-assurance-purpose-v1"};
    if(kind==="VIDEO") {
      if(!phrase) {
        const res=await post<Phrase & {status:IdentityStatus}>(endpoint,{...common,kind:"VIDEO_OPEN",consent:"identity-video-transient-v1"});
        if(res?.phrase) setPhrase(res);
      } else if(clip) {
        const media=await encodeBlob(clip).catch(()=>null);
        if(!media) {setMessage("خواندن ضبط ناموفق بود.");return;}
        const res=await post(endpoint,{kind:"VIDEO_SUBMIT",claim,caseId:phrase.caseId,phrase:phrase.phrase,mime:state?.availability.mime,serialNumber:f.get("serialNumber"),media});
        if(res) {setClip(undefined);setPhrase(undefined);requestKey.current=null;}
      }
      return;
    }
    const body = kind==="PROFESSIONAL" ? {service:f.get("service"),credential,...(f.get("code")?{code:f.get("code")} : {}),...(f.get("documentId")?{documentId:f.get("documentId")} : {})}
      : kind==="BUSINESS" ? {company:f.get("company"),purpose:f.get("purpose")} : {cardId:f.get("cardId"),owner};
    const form=e.currentTarget;
    if(await post(endpoint,{...common,kind,...body})) form.reset();
  }
  const available=state?.availability;
  const enabled=kind==="VIDEO"?available?.video : kind==="BUSINESS"?available?.business : kind==="SETTLEMENT"? owner==="BUSINESS" || available?.settlement : credential==="DOCUMENT" || (credential==="LICENSE"?available?.license:available?.medical);
  return <>
    <section className={panel} aria-labelledby="assurance-title"><h2 id="assurance-title" className="font-bold">پرونده‌های تخصصی، ویدئو و تسویه</h2>
      <p className="text-sm">تأیید هویت، مجوز حرفه‌ای و مالکیت حساب سه نتیجهٔ مستقل‌اند. صرف عضویت در شرکت اختیار امضا ایجاد نمی‌کند.</p>
      {state?.cases.some((c)=>c.kind==="VIDEO"&&c.status==="VERIFIED"&&!["SUSPEND","REJECT"].includes(c.decision??""))&&<p>شاهد ویدئویی جاری ثبت شده؛ صلاحیت حرفه‌ای همچنان مستقل است.</p>}
      {!!state?.cases.length && <ul className="list-inside list-disc">{state.cases.map((c)=><li key={c.id}>{kindFa[c.kind]}{c.service_slug&&<> — <bdi>{c.service_slug}</bdi></>}: {statusFa[c.status]}{c.valid_until && c.status==="VERIFIED" && <> — اعتبار تا {formatJalaliDate(c.valid_until)}</>}{c.decision_reason&&<> — دلیل بررسی: {reasonFa[c.decision_reason]}</>}{c.kind==="VIDEO"&&c.status==="PENDING"&&freshOtp&&<button type="button" className="mx-2 underline" onClick={()=>void post(endpoint,{kind:"VIDEO_CANCEL",caseId:c.id}).then((r)=>{if(r){stop();setClip(undefined);setPhrase(undefined);requestKey.current=null;}})}>لغو نشست ضبط</button>}</li>)}</ul>}
      {level>0 && <>
        <label className="grid gap-1">نوع پرونده<select className={input} value={kind} onChange={(e)=>{stop();setClip(undefined);setPhrase(undefined);requestKey.current=null;setKind(e.target.value as typeof kind);}}>{(["PROFESSIONAL","BUSINESS","SETTLEMENT","VIDEO"] as const).map((k)=><option value={k} key={k}>{kindFa[k]}</option>)}</select></label>
        {kind==="PROFESSIONAL" && <label className="grid gap-1">نوع مدرک<select className={input} value={credential} onChange={(e)=>{requestKey.current=null;setCredential(e.target.value);}}><option value="DOCUMENT">مدرک خصوصی ثبت‌شده</option><option value="LICENSE">پروانهٔ کار</option><option value="MEDICAL">پروانهٔ پزشکی</option></select></label>}
        {kind==="SETTLEMENT" && <label className="grid gap-1">نوع دارنده<select className={input} value={owner} onChange={(e)=>{requestKey.current=null;setOwner(e.target.value);}}><option value="PERSON">حقیقی</option><option value="BUSINESS">حقوقی — فقط بررسی</option></select></label>}
        {!enabled ? <p>{statusFa.PROVIDER_UNAVAILABLE}.</p> : !freshOtp ? <p>{errors.FRESH_OTP_REQUIRED}</p> : <form className="space-y-3" onSubmit={submit} onChange={()=>{if(!phrase)requestKey.current=null;}} autoComplete="off">
          <ClaimFields />
          {kind==="PROFESSIONAL" && <><label className="grid gap-1">خدمت مورد نظر<select aria-label="خدمت مورد نظر" name="service" required className={input} defaultValue=""><option value="" disabled>انتخاب از خدمات اعلام‌شدهٔ شما</option>{(state?.choices.services ?? []).map((sp)=><option key={sp.id} value={sp.slug}>{sp.name}</option>)}{(!state?.choices.services || state.choices.services.length===0) && <option value="" disabled>ابتدا تخصص خود را در پروفایل انتخاب کنید</option>}</select></label>
            {state?.choices.services && state.choices.services.length===0 && <p className="text-[11px] text-amber-600">هیچ خدمت فعالی برای شما ثبت نشده است. ابتدا در صفحهٔ پروفایل تخصص‌های خود را انتخاب کنید. <Link className="underline" href="/specialist/profile">انتخاب تخصص‌ها</Link></p>}
            {credential==="DOCUMENT"?<><Link className="underline" href="/specialist/verification">ثبت یا مشاهدهٔ مدرک در مسیر خصوصی متخصص</Link><label className="grid gap-1">شناسهٔ مدرک ثبت‌شده<select aria-label="مدرک ثبت‌شده" name="documentId" required className={input}><option value="">انتخاب مدرک</option>{state?.choices.documents.map((d)=><option key={d.id} value={d.id} disabled={d.status!=="approved"}>{d.document_type} — {docStatusFa[d.status] ?? d.status}{d.expires_at ? ` — اعتبار تا ${formatJalaliDate(d.expires_at)}` : ""}</option>)}</select></label>
            {credential==="DOCUMENT" && state?.choices.documents.some((d)=>d.status==="expired") && <p className="text-[11px] text-amber-600">برخی مدارک تأییدشده منقضی شده‌اند و به‌عنوان مدرک معتبر بررسی نمی‌شوند.</p>}</>:<label className="grid gap-1">کد پروانه<input aria-label="کد پروانه" name="code" required maxLength={48} className={input}/></label>}</>}
          {kind==="BUSINESS" && <><label className="grid gap-1">شناسهٔ ملی شرکت<input aria-label="شناسه ملی شرکت" name="company" required inputMode="numeric" pattern="[0-9]{11}" className={input}/></label><label className="grid gap-1">موضوع اختیار<select name="purpose" className={input}><option value="ONBOARDING">پذیرش</option><option value="CONTRACT">قرارداد</option><option value="JOINT_SIGNATURE">امضای مشترک</option></select></label></>}
          {kind==="SETTLEMENT" && <label className="grid gap-1">شناسهٔ مقصد ثبت‌شده در حساب متخصص<select aria-label="حساب تسویه ثبت‌شده" name="cardId" required className={input}><option value="">انتخاب حساب</option>{state?.choices.cards.map((d)=><option key={d.id} value={d.id}>{d.bank_name} — {d.masked_pan}</option>)}</select></label>}
          {phrase && kind==="VIDEO" && <section className={panel} aria-label="ضبط زنده"><p>در محیط روشن و بدون سروصدا، مستقیم به دوربین نگاه کنید و این عبارت را بخوانید:</p><p className="font-bold">{phrase.phrase}</p>
            <label className="grid gap-1">سریال کارت یا رهگیری رسید<input aria-label="سریال کارت یا رهگیری رسید" name="serialNumber" required minLength={5} maxLength={64} className={input}/></label>
            {/* A live preview with muted audio: captions do not apply to a local camera feed. */}
            <video ref={camera} aria-label="پیش‌نمایش دوربین" className="max-h-56 w-full" playsInline muted />
            <button type="button" className={button} onClick={recording?stop:()=>void startRecording()}>{recording?"توقف ضبط":"شروع ضبط"}</button>{clip&&<p>ضبط آمادهٔ ارسال است.</p>}
          </section>}
          <label className="flex gap-2"><input aria-label="رضایت استعلام این پرونده" type="checkbox" name="consent" value="yes" required/>{kind==="VIDEO"?"با پردازش موقت تصویر و صدا نزد سرویس استعلام موافقم. کاریکسو فایل خام را ذخیره نمی‌کند.":"با استعلام دادهٔ لازم برای این پروندهٔ آزمایشی موافقم."}</label>
          <button className={button} disabled={busy || recording || (!!phrase&&!clip)}>{kind==="VIDEO"&&!phrase?"دریافت متن ضبط":"ثبت پرونده یا ارسال ضبط"}</button>
        </form>}
      </>}
    </section>
    <section className={panel} aria-labelledby="change-title"><h2 id="change-title" className="font-bold">اصلاح اطلاعات هویتی</h2>
      <p>درخواست، سطح قبلی را متوقف می‌کند؛ حتی پس از اعمال اصلاح، تأیید پایه باید دوباره انجام شود.</p>
      {change?.canOpen===false&&<p>ثبت و استعلام اصلاح اطلاعات در این آزمایش پرداخت فعال نیست. برای پیگیری پروندهٔ قبلی از پشتیبانی کمک بگیرید.</p>}
      {change?.changes.map((r)=><article className="space-y-2 rounded-lg border p-2" key={r.id}><p>{r.kind==="PHONE"?"شماره همراه":"کد ملی"}: {changeFa[r.state]}{r.decision_reason&&` — ${reasonFa[r.decision_reason]}`}</p>
        {r.state==="REVERIFY_REQUIRED" && (change.canReverify && freshOtp ? <form className="space-y-2" onSubmit={(e)=>{e.preventDefault();const f=new FormData(e.currentTarget);changeKey.current??=crypto.randomUUID();void post(changeEndpoint,{action:"reverify",id:r.id,idempotencyKey:changeKey.current,...(f.get("otp")?{otp:f.get("otp")}: {})}).then((x)=>{if(x){changeKey.current=null;onChange();}});}}>
          {r.kind==="PHONE"&&<><button type="button" className={button} disabled={busy} onClick={()=>void post(changeEndpoint,{action:"send",id:r.id})}>ارسال کد به شماره جدید</button><label className="grid gap-1">کد پیامکی شمارهٔ جدید<input aria-label="کد پیامکی شماره جدید" name="otp" inputMode="numeric" pattern="[0-9]{6}" required className={input}/></label></>}
          <button className={button} disabled={busy}>استعلام دوباره و اعمال اصلاح</button></form> : <p>{!freshOtp?errors.FRESH_OTP_REQUIRED:statusFa.PROVIDER_UNAVAILABLE}</p>)}
      </article>)}
      {canRequestChange && change?.canOpen!==false && !change?.unavailable && freshOtp && <form className="space-y-3" autoComplete="off" onSubmit={(e)=>{e.preventDefault(); const f=new FormData(e.currentTarget);void post(changeEndpoint,{action:"open",kind:changeKind,reason:f.get("reason"),proposal:claimOf(f),...(changeKind==="PHONE"?{newPhone:f.get("newPhone")}:{})}).then((x)=>{if(x)onChange();});}}>
        <label className="grid gap-1">نوع تغییر<select className={input} value={changeKind} onChange={(e)=>setChangeKind(e.target.value)}><option value="PHONE">شماره همراه</option><option value="NATIONAL_CODE">کد ملی</option></select></label>
        <label className="grid gap-1">دلیل<select className={input} name="reason"><option value="CORRECTION">اصلاح اشتباه</option><option value="LOST_ACCESS">از دست دادن دسترسی</option><option value="LEGAL_UPDATE">تغییر قانونی</option><option value="OTHER">سایر</option></select></label>
        {changeKind==="PHONE"&&<label className="grid gap-1">شمارهٔ جدید<input aria-label="شمارهٔ جدید" name="newPhone" required maxLength={18} inputMode="tel" className={input}/></label>}
        <ClaimFields /><label className="flex gap-2"><input aria-label="پذیرش توقف تأیید" type="checkbox" required/>توقف تأیید و بررسی دوباره را می‌پذیرم.</label>
        <button className={button} disabled={busy}>ثبت درخواست اصلاح</button>
      </form>}
      {change?.unavailable&&<p>ثبت اصلاح ساختاریافته هنوز در این محیط تنظیم نشده است.</p>}
    </section>
    <p aria-live="polite" role="status">{busy?"در حال انجام…":message}</p>
  </>;
}
