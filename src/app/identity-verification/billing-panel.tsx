"use client";
import { useCallback,useEffect,useState } from "react";
import type { FormEvent } from "react";
import { billingTerms } from "@/core/identity/billing";

const endpoint="/api/identity/billing";
const money=new Intl.NumberFormat("fa-IR");
const date=new Intl.DateTimeFormat("fa-IR",{dateStyle:"medium",timeStyle:"short"});
const status:Record<string,string>={QUOTED:"آماده پرداخت",EXPIRED:"منقضی",CREATING:"در حال ایجاد پرداخت",AWAITING_PAYMENT:"در انتظار تأیید زیبال",VERIFYING:"در حال بررسی پرداخت",PAYMENT_REVIEW:"نیازمند تطبیق پرداخت؛ دوباره پرداخت نکنید",QUEUED:"در صف",PROCESSING:"در حال اجرا",FINISHED:"پردازش پایان یافت",NOT_STARTED:"آغاز نشده",SUCCEEDED:"انجام شد",FAILED:"تطبیق ناموفق",CANCELLED:"اجرا نشد",PROVIDER_UNAVAILABLE:"نتیجهٔ سرویس در دسترس نیست",PROVIDER_REJECTED:"سرویس درخواست را نپذیرفت",MANUAL_REVIEW:"نیازمند بررسی",NONE:"—",ELIGIBLE:"قابل بررسی برای استرداد",REFUND_PENDING:"پیگیری استرداد (هنوز واریز نشده)",REFUNDED:"مستردشده"};
const errors:Record<string,string>={CREDIT_LOW:"فروش به‌دلیل محدودیت عملیاتی موقتاً متوقف است.",SALES_PAUSED:"فروش فعلاً در دسترس نیست.",TARIFF_UNCONFIRMED:"تعرفه معتبر نیست؛ پرداختی درخواست نشد.",FRESH_OTP_REQUIRED:"با کد پیامکی دوباره وارد شوید.",CHECKOUT_WINDOW_SHORT:"برای پرداخت زمان کافی باقی نمانده است. صورتحساب را به‌روز کنید و در صورت نیاز دوباره محاسبه کنید.",CASE_IN_PROGRESS:"بررسی قبلی هنوز در جریان است. وضعیت پرونده را به‌روز کنید.",QUOTE_EXPIRED:"اعتبار صورتحساب تمام شده یا اطلاعات آن تغییر کرده است.",PREVIOUS_COST_UNRESOLVED:"ابتدا باید هزینهٔ تلاش قبلی تعیین تکلیف شود.",EXISTING_INVOICE:"یک صورتحساب باز دارید؛ وضعیت آن را بررسی کنید.",CAPABILITY_NOT_READY:"استعلام این پرونده مجاز یا آماده نیست؛ پرداختی درخواست نشد.",PAYMENT_RECOVERY_UNAVAILABLE:"مسیر پیگیری رسمی پرداخت آماده نیست؛ پرداختی درخواست نشد.",PAYMENT_UNAVAILABLE:"درگاه برای این محیط فعال نشده است.",INVALID_INPUT:"اطلاعات هویتی را بررسی کنید."};
const fields=[["nationalCode","کد ملی",20],["birthDate","تاریخ تولد شمسی",20],["firstName","نام",100],["lastName","نام خانوادگی",100],["fatherName","نام پدر",100]] as const;
const button="rounded-lg border border-current px-3 py-2 font-medium disabled:opacity-50";
type Invoice={id:string;status:string;total:number;currency:"TOMAN";expires_at:string;paid_amount:number|null;can_reconcile:boolean;execution_paused:boolean;paymentUrl:string|null;
  items:{id:string;label:string;tariff_version:number;unit_amount:number;status:string;refund_status:string;actual_cost:number|null;refunded_amount:number;tariff_valid_until:string}[]};
export function IdentityBillingPanel({canQuote,onUpdate}:{canQuote:boolean;onUpdate:()=>void}){
  const [invoice,setInvoice]=useState<Invoice|null>(null),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[now,setNow]=useState(0);
  useEffect(()=>{const tick=()=>setNow(Date.now());const start=setTimeout(tick,0);const timer=setInterval(tick,10_000);return()=>{clearTimeout(start);clearInterval(timer);};},[]);
  const read=useCallback(async(signal?:AbortSignal)=>{
    try{const r=await fetch(endpoint,{cache:"no-store",signal});if(!r.ok)throw Error();setInvoice((await r.json()).invoice);setLoaded(true);}
    catch{if(!signal?.aborted)setMessage("صورتحساب در دسترس نیست. دوباره تلاش کنید.");}
  },[]);
  useEffect(()=>{const controller=new AbortController();const timer=setTimeout(()=>void read(controller.signal),0);return()=>{clearTimeout(timer);controller.abort();};},[read]);
  async function send(body:object,go=false){
    setBusy(true);setMessage("");
    try{
      const r=await fetch(endpoint,{method:"POST",cache:"no-store",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
      const data=await r.json();
      if(!r.ok){setMessage(errors[data.error]??"عملیات تکمیل نشد؛ پیش از تلاش دوباره وضعیت صورتحساب را بررسی کنید.");return false;}
      setInvoice(data.invoice);onUpdate();
      if(data.noCharge)setMessage("شاهد معتبر این پرونده موجود است؛ هزینه‌ای لازم نیست.");
      if(go&&data.invoice?.paymentUrl)window.location.assign(data.invoice.paymentUrl);
      return true;
    }catch{setMessage("پاسخ دریافت نشد؛ پیش از تلاش دوباره وضعیت صورتحساب را بررسی کنید.");return false;}finally{setBusy(false);}
  }
  async function quote(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const form=e.currentTarget;const values=new FormData(form);
    if(await send({action:"quote",claim:Object.fromEntries(fields.map(([key])=>[key,values.get(key)]))}))form.reset();
  }
  const active=invoice&&!['EXPIRED','FINISHED'].includes(invoice.status);
  const expired=!!invoice&&Date.parse(invoice.expires_at)<=now;
  const reQuote=!!invoice&&invoice.status==="QUOTED"&&Date.parse(invoice.expires_at)<=now+90_000;
  return <section aria-labelledby="identity-bill-heading" className="space-y-4 rounded-2xl border border-teal-500/40 p-5">
    <h2 id="identity-bill-heading" className="text-xl font-bold">هزینه انجام احراز هویت و استعلام‌ها</h2>
    <p className="text-sm leading-7">هزینه پرداختی مربوط به انجام فرایند احراز هویت و استعلام‌های موردنیاز پرونده شماست. Karixo بابت اجرای این فرایند و استعلام‌ها هیچ هزینه مستقل یا کارمزد جداگانه‌ای دریافت نمی‌کند. مبلغ پرداختی بر اساس تعرفه استعلام‌های موردنیاز محاسبه شده است.</p>
    <p className="text-sm leading-7">پس از تأیید پرداخت، استعلام‌ها به‌ترتیب اجرا و نتیجه ثبت می‌شود. پرداخت، تضمین تأیید هویت نیست. شاهکار با شماره موبایل حساب کاربری و کد ملی انجام می‌شود. فقط پس از تأیید مالکیت شماره، کد ملی و تاریخ تولد برای استعلام مشخصات به API.ir ارسال می‌شوند؛ نام‌ها برای تطبیق در کاریکسو استفاده می‌شوند. هزینهٔ استعلام اجرا‌نشده یا بدون کسر اعتبار، پس از بررسی برای استرداد تعیین تکلیف می‌شود؛ نتیجهٔ نامشخص نیازمند تطبیق است؛ تا روشن شدن وضعیت، دوباره پرداخت نکنید. اگر پرداخت پس از پایان اعتبار تأیید شود و استعلام شروع نشده باشد، هزینه برای پیگیری استرداد ثبت می‌شود.</p>
    {!loaded&&!message&&<p role="status">در حال دریافت صورتحساب…</p>}
    {loaded&&canQuote&&(!active||reQuote)&&<form onSubmit={quote} autoComplete="off" className="grid gap-3 sm:grid-cols-2">
      {fields.map(([key,label,max])=><label key={key} className="grid gap-1 text-sm">{label}<input aria-label={label} name={key} required maxLength={max} className="min-w-0 rounded-lg border p-2"/></label>)}
      <button className={button} disabled={busy}>محاسبه و مشاهدهٔ صورتحساب</button>
    </form>}
    {invoice&&<div className="space-y-3" aria-label="ریز صورتحساب">
      <p>وضعیت: {expired&&invoice.status==="QUOTED"?"منقضی":status[invoice.status]??invoice.status}</p>
      {invoice.execution_paused&&<p>اجرای استعلام موقتاً متوقف است. پرداخت شما ثبت شده؛ دوباره پرداخت نکنید.</p>}
      <p className="break-all text-sm">شناسهٔ صورتحساب: <bdi>{invoice.id}</bdi></p>
      <ul className="divide-y rounded-lg border">{invoice.items.map(item=><li key={item.id} className="px-3 py-2">
        <div className="flex flex-wrap justify-between gap-1"><span>{item.label}</span><strong>{money.format(item.unit_amount)} تومان</strong></div>
        <p className="text-sm">نسخه {money.format(item.tariff_version)} · اعتبار تعرفه تا <time dateTime={item.tariff_valid_until}>{date.format(new Date(item.tariff_valid_until))}</time> · {status[item.status]}{item.refund_status!=="NONE"&&` · ${status[item.refund_status]}`}</p>
      </li>)}</ul>
      <p className="text-lg font-bold">جمع قابل پرداخت: {money.format(invoice.total)} تومان</p>
      <p className="text-sm">پایان اعتبار: <time dateTime={invoice.expires_at}>{date.format(new Date(invoice.expires_at))}</time></p>
      {invoice.paid_amount!==null&&<p>پرداخت تأییدشده: {money.format(invoice.paid_amount)} تومان</p>}
      {invoice.status==="QUOTED"&&!reQuote&&<form className="space-y-3" onSubmit={e=>{e.preventDefault();void send({action:"checkout",id:invoice.id,terms:billingTerms},true);}}>
        <label className="flex items-start gap-2"><input aria-label="پذیرش شرایط پرداخت و استرداد" required type="checkbox"/> مبلغ، زمان اعتبار و شرایط استرداد را خوانده‌ام و با اجرای استعلام‌های همین پرونده پس از پرداخت موافقم.</label>
        <button className={button} disabled={busy}>پرداخت یکجای صورتحساب با زیبال</button>
      </form>}
      {invoice.paymentUrl&&!expired&&<a href={invoice.paymentUrl} className="inline-block underline" rel="noreferrer">ادامهٔ همان پرداخت زیبال</a>}
      {invoice.can_reconcile&&<button className={button} type="button" disabled={busy} onClick={()=>void send({action:"reconcile",id:invoice.id})}>بررسی پرداخت نزد زیبال</button>}
    </div>}
    <button type="button" className={button} onClick={()=>{setMessage("");void read();onUpdate();}} disabled={busy}>به‌روزرسانی صورتحساب</button>
    {message&&<p role="status">{message}</p>}
  </section>;
}
