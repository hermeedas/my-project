"use client";
import { useState } from "react";
import type { FormEvent } from "react";
import Link from "next/link";
import { pricedOperations } from "@/core/identity/billing";
import { StaffPage } from "@/components/layout/StaffPage";

const endpoint="/api/identity/billing/admin";
const number=new Intl.NumberFormat("fa-IR");
const toman=(x:number|null)=>x===null?"نامشخص":`${number.format(x)} تومان`;
const input="rounded-lg border border-slate-500/60 bg-transparent p-2";
const button=`${input} font-bold disabled:opacity-60`;
const states=["QUOTED","EXPIRED","CREATING","AWAITING_PAYMENT","VERIFYING","PAYMENT_REVIEW","QUEUED","PROCESSING","FINISHED"];
type Data={canConfigure:boolean;control:{sales_enabled:boolean;execution_enabled:boolean;reported_credit:number|null;minimum_credit:number;checked_at:string|null;report_ref:string|null;last_topup_amount:number|null;last_topup_at:string|null;reported_low:boolean;report_fresh:boolean;worker_ready:boolean};
  orders:{id:string;user_id:string|null;status:string;total:number;paid_amount:number|null;track_id:string|null;bank_reference:string|null;calculated_at:string;
    items:{id:string;operation:string;status:string;tariff_version:number;amount:number;actual_cost:number|null;refund_status:string}[];
    totals:{provedSpend:number;unknownSpendLines:number;unrunAmount:number;refundEligible:number;refundPending:number;refunded:number;unallocated:number|null;afterRefundReservations:number|null}}[];
  tariffs:{id:string;operation:string;label:string;version:number;unit_amount:number;source:string;source_ref:string;failed_charge:string;enabled:boolean;valid_until:string}[]};
const when=(date:string|null)=>date?new Date(date).toLocaleString("fa-IR"):"—";
function selectOp(optional=false){return <select aria-label="سرویس استعلام" name="operation" className={input}>{optional&&<option value="">همهٔ سرویس‌ها</option>}{pricedOperations.map(op=><option key={op}>{op}</option>)}</select>;}
function field(name:string,label:string,kind="text",required=true){return <label className="grid gap-1 text-sm">{label}<input name={name} type={kind} required={required} className={input} {...(kind==="number"?{min:0,max:1_000_000_000,step:1}:{maxLength:120})}/></label>;}
export default function BillingFinance(){
  const [data,setData]=useState<Data|null>(null),[message,setMessage]=useState(""),[busy,setBusy]=useState(false),[query,setQuery]=useState("");
  async function request(params:string,body?:object){
    setMessage("");setBusy(true);
    try{
      const r=await fetch(`${endpoint}${body?"":params}`,{cache:"no-store",method:body?"POST":"GET",...(body?{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}:{})});
      const next=await r.json();
      if(!r.ok){setMessage(next.error==="STEP_UP_REQUIRED"?"ابتدا در تنظیمات امنیت حساب، احراز مجدد را انجام دهید.":`دسترسی یا عملیات ممکن نیست (${next.error??r.status}).`);return;}
      if(body){const current=await fetch(`${endpoint}${params}`,{cache:"no-store"});if(current.ok)setData(await current.json());setMessage("عملیات ثبت شد؛ این پیام به معنی واریز استرداد نیست.");}
      else setData(next);
    }catch{setMessage("ارتباط برقرار نشد؛ پیش از تکرار، گزارش را به‌روز کنید.");}finally{setBusy(false);}
  }
  function filter(e:FormEvent<HTMLFormElement>){
    e.preventDefault();const v=new FormData(e.currentTarget),q=new URLSearchParams();
    for(const key of ["user","operation","status","from","before"]){const value=String(v.get(key)??"");if(value)q.set(key,key==="from"||key==="before"?new Date(value).toISOString():value);}
    const params=`?${q}`;setQuery(params);void request(params);
  }
  function mutate(e:FormEvent<HTMLFormElement>,action:string){
    e.preventDefault();const v=new FormData(e.currentTarget),s=(name:string)=>String(v.get(name)??""),n=(name:string)=>s(name)===""?null:Number(s(name));
    const d=action==="tariff"?{operation:s("operation"),amount:n("amount"),label:s("label"),source:s("source"),enabled:v.has("enabled"),failedCharge:s("failedCharge"),reference:s("reference"),validUntil:new Date(s("validUntil")).toISOString()}:
      action==="control"?{sales:v.has("sales"),execution:v.has("execution"),reported:n("reported"),observedAt:s("observedAt")?new Date(s("observedAt")).toISOString():null,minimum:n("minimum"),reference:s("reference"),topup:n("topup"),topupAt:s("topupAt")?new Date(s("topupAt")).toISOString():null}:
      action==="recover_payment"?{id:s("id"),track:s("track"),reference:s("reference")}:
      action==="switches"?{sales:v.has("sales"),execution:v.has("execution"),reference:s("reference")}:action==="cost"?{id:s("id"),cost:n("cost"),reference:s("reference")}:{id:s("id"),reference:s("reference")};
    void request(query,{action,...d});
  }
  return <StaffPage title="صورتحساب استعلام هویت" maxWidth="full">
    <div className="space-y-6" dir="rtl">
      <p>وجود صورتحساب به معنی پرداخت نیست؛ گزارش دستی اعتبار API.ir تأییدشده نیست. استرداد در انتظار، واریز محسوب نمی‌شود. <Link href="/profile/security" className="underline">احراز مجدد در تنظیمات امنیت</Link></p>
      <form onSubmit={filter} className="flex flex-wrap items-end gap-2">
        {field("user","شناسهٔ حساب","text",false)} {selectOp(true)}
        <select name="status" aria-label="وضعیت صورتحساب" className={input}><option value="">همهٔ وضعیت‌ها</option>{states.map(s=><option key={s}>{s}</option>)}</select>
        {field("from","از تاریخ","datetime-local",false)} {field("before","تا پیش از تاریخ","datetime-local",false)}
        <button className={button} disabled={busy}>دریافت / به‌روزرسانی گزارش</button>
      </form>
      {!busy&&message&&<p role="status">{message}</p>}
      {data&&<>
        <section className="space-y-2 rounded-xl border p-4"><h2 className="font-bold">کنترل عملیاتی و آخرین گزارش دستی</h2>
          <p>فروش: {data.control.sales_enabled?"باز":"متوقف"} · اجرا: {data.control.execution_enabled?"باز":"متوقف"}</p>
          <p>اعتبار اعلام‌شده: {toman(data.control.reported_credit)} · آستانه: {toman(data.control.minimum_credit)} · {data.control.reported_low?"کم یا نامشخص":"بالاتر از آستانهٔ گزارش‌شده"}</p>
          <p>گزارش اعتبار: {data.control.report_fresh?"به‌روز (دستی)":"غایب یا قدیمی"} · کارگر: {data.control.worker_ready?"آمادهٔ دریافت":"آماده نیست"}</p>
          <p>منبع: {data.control.report_ref??"—"} · مشاهده: {when(data.control.checked_at)} · آخرین شارژ دستی: {toman(data.control.last_topup_amount)} ({when(data.control.last_topup_at)})</p>
          {data.canConfigure&&<form key={`${data.control.sales_enabled}:${data.control.execution_enabled}`} className="flex flex-wrap items-end gap-2" onSubmit={e=>mutate(e,"switches")}>
            <label><input aria-label="حالت فروش" type="checkbox" name="sales" defaultChecked={data.control.sales_enabled}/> فروش فعال</label>
            <label><input aria-label="حالت اجرا" type="checkbox" name="execution" defaultChecked={data.control.execution_enabled}/> اجرا فعال</label>
            {field("reference","مرجع تصمیم")}
            <button className={button} disabled={busy}>تغییر حالت بدون تغییر گزارش اعتبار</button>
          </form>}
        </section>
        {data.canConfigure&&<section className="grid gap-3 lg:grid-cols-2">
          <form className="grid gap-2 rounded-xl border p-4" onSubmit={e=>mutate(e,"tariff")}>
            <h2 className="font-bold">ثبت نسخهٔ تازهٔ تعرفه</h2>{selectOp()}{field("label","عنوان فارسی")}{field("amount","مبلغ واحد (تومان)","number")}
            <select name="source" aria-label="منبع تعرفه" className={input}><option value="CONTRACT">قرارداد/تعرفه رسمی</option><option value="OWNER_CONFIRMED">مستند مورد تأیید مالک</option></select>
            <select name="failedCharge" aria-label="وضعیت هزینه خطا" className={input}><option value="UNKNOWN">هزینهٔ خطا نامشخص</option><option value="MAY_CHARGE">خطا ممکن است کسر شود</option><option value="NO_CHARGE">خطا طبق قرارداد بدون هزینه</option></select>
            {field("reference","مرجع مستند (بدون دادهٔ شخصی)")}{field("validUntil","پایان اعتبار","datetime-local")}
            <label><input type="checkbox" aria-label="فعال بودن تعرفه" name="enabled"/> فعال</label><button className={button} disabled={busy}>ثبت نسخه</button>
          </form>
          <form className="grid gap-2 rounded-xl border p-4" onSubmit={e=>mutate(e,"control")}>
            <h2 className="font-bold">تعلیق و مشاهدهٔ دستی اعتبار</h2>
            <label><input type="checkbox" aria-label="فروش فعال" name="sales"/> فروش فعال</label><label><input type="checkbox" aria-label="اجرا فعال" name="execution"/> اجرا فعال</label>
            {field("reported","موجودی دیده‌شده در پنل (تومان)","number",false)}{field("observedAt","زمان مشاهدهٔ موجودی","datetime-local",false)}{field("minimum","آستانهٔ اعتبار (تومان)","number")}{field("reference","مرجع مشاهده (بدون اطلاعات شخصی)")}
            {field("topup","مبلغ شارژ دستی (اختیاری)","number",false)}{field("topupAt","زمان شارژ دستی","datetime-local",false)}
            <button className={button} disabled={busy}>ثبت گزارش و وضعیت عملیاتی</button>
          </form>
        </section>}
        <details className="rounded-xl border p-4"><summary>تعرفه‌های ثبت‌شده (حداکثر ۱۰۰ نسخه)</summary>
          <ul>{data.tariffs.map(t=><li key={t.id} className="break-words border-t p-2">{t.label} ({t.operation}) · نسخه {t.version} · {toman(t.unit_amount)} · {t.source}/{t.source_ref} · {t.failed_charge} · {t.enabled?"فعال":"غیرفعال"} · تا {when(t.valid_until)}</li>)}</ul>
        </details>
        <section className="space-y-3"><h2 className="font-bold">صورتحساب‌ها (۵۰ نتیجهٔ اخیر)</h2>
          {!data.orders.length&&<p>صورتحسابی یافت نشد.</p>}
          {data.orders.map(o=><details key={o.id} className="rounded-xl border p-4">
            <summary className="break-words">{when(o.calculated_at)} · <bdi>{o.id}</bdi> · {o.status} · {toman(o.total)}</summary>
            <p className="break-words">حساب: {o.user_id??"—"} · شناسهٔ زیبال: {o.track_id??"—"} · مرجع بانکی: {o.bank_reference??"—"}</p>
            <p>دریافتی تأییدشده: {toman(o.paid_amount)} · مصرف ثبت‌شده: {toman(o.totals.provedSpend)} · هزینهٔ نامشخص: {o.totals.unknownSpendLines} ردیف · اجرا نشده: {toman(o.totals.unrunAmount)}</p>
            <p>قابل بررسی برای استرداد: {toman(o.totals.refundEligible)} · در انتظار استرداد: {toman(o.totals.refundPending)} · مستردشده: {toman(o.totals.refunded)}</p>
            {o.totals.unallocated!==null&&<p>اختلاف دریافتی با هزینهٔ ثبت‌شده و استرداد انجام‌شده: {toman(o.totals.unallocated)}</p>}
            {o.totals.afterRefundReservations!==null&&<p>مانده پس از کسر مبالغ قابل بررسی یا در انتظار استرداد: {toman(o.totals.afterRefundReservations)} (نه سود یا وجه قابل برداشت)</p>}
            {data.canConfigure&&!o.track_id&&["PAYMENT_REVIEW","CREATING","VERIFYING"].includes(o.status)&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>mutate(e,"recover_payment")}>
              <input name="id" type="hidden" value={o.id}/>{field("track","شناسهٔ یافت‌شده در گزارش زیبال")}{field("reference","مرجع پیگیری رسمی (بدون اطلاعات شخصی)")}
              <button className={button} disabled={busy}>تطبیق گزارش رسمی و Verify</button>
            </form>}
            {data.canConfigure&&o.track_id&&["PAYMENT_REVIEW","AWAITING_PAYMENT","VERIFYING"].includes(o.status)&&<button type="button" className={button} disabled={busy} onClick={()=>void request(query,{action:"verify_payment",id:o.id})}>تطبیق دوباره با زیبال</button>}
            <ul className="divide-y">{o.items.map(l=><li key={l.id} className="space-y-2 py-2">
              <p>{l.operation} v{l.tariff_version} · {l.status} · تعرفه {toman(l.amount)} · مصرف {toman(l.actual_cost)} · {l.refund_status}</p>
              {o.status==="FINISHED"&&l.actual_cost===null&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>mutate(e,"cost")}><input name="id" type="hidden" value={l.id}/>{field("cost","هزینه مستند (تومان)","number")}{field("reference","مرجع گزارش مصرف")}<button className={button} disabled={busy}>ثبت تطبیق هزینه</button></form>}
              {data.canConfigure&&l.refund_status==="REFUND_PENDING"&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>mutate(e,"refund_followup")}><input name="id" type="hidden" value={l.id}/>{field("reference","مرجع رسمی پیگیری استرداد")}<button className={button} disabled={busy}>ثبت پیگیری، بدون تغییر مبلغ مستردشده</button></form>}
              {data.canConfigure&&l.refund_status==="ELIGIBLE"&&<form className="flex flex-wrap items-end gap-2" onSubmit={e=>mutate(e,"refund_review")}><input name="id" type="hidden" value={l.id}/>{field("reference","مرجع پیگیری استرداد")}<button className={button} disabled={busy}>تأیید برای پیگیری دستی</button></form>}
            </li>)}</ul>
          </details>)}
        </section>
      </>}
    </div>
  </StaffPage>;
}
