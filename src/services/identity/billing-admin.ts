import type { Pool } from "pg";
import { billingAudit, BillingError } from "./billing";
import { identityTransaction } from "./transactions";

export async function billingReport(pool:Pool, filter:{user:string|null;operation:string|null;status:string|null;from:string|null;before:string|null}) {
  const {rows:tariffs}=await pool.query("SELECT * FROM identity_tariffs ORDER BY effective_at DESC,id DESC LIMIT 100");
  const {rows:[control]}=await pool.query(`SELECT sales_enabled,execution_enabled,reported_credit,minimum_credit,checked_at,report_ref,last_topup_amount,last_topup_at,
    worker_seen_at,coalesce(reported_credit-coalesce((SELECT sum(total) FROM identity_invoices WHERE
      status IN ('CREATING','AWAITING_PAYMENT','VERIFYING','PAYMENT_REVIEW','QUEUED','PROCESSING') OR (status='FINISHED' AND finished_at>=checked_at)),0)<minimum_credit,true) reported_low,
    coalesce(checked_at>clock_timestamp()-interval '24 hours',false) report_fresh,
    coalesce(worker_seen_at>clock_timestamp()-interval '2 minutes',false) worker_ready FROM identity_billing_control WHERE singleton`);
  const {rows:orders}=await pool.query(`SELECT i.id,i.user_id,i.case_id,i.status,i.currency,i.total,i.paid_amount,i.track_id,i.bank_reference,i.calculated_at,
    (SELECT jsonb_build_object('quoted',sum(l.unit_amount),'provedSpend',coalesce(sum(l.actual_cost),0),
      'unknownSpendLines',count(*) FILTER (WHERE l.dispatched_at IS NOT NULL AND l.actual_cost IS NULL),
      'unrunAmount',coalesce(sum(l.unit_amount) FILTER (WHERE l.status='CANCELLED' AND l.actual_cost=0),0),
      'refundEligible',coalesce(sum(l.unit_amount) FILTER (WHERE l.refund_status='ELIGIBLE'),0),
      'refundPending',coalesce(sum(l.unit_amount) FILTER (WHERE l.refund_status='REFUND_PENDING'),0),
      'refunded',sum(l.refunded_amount),'afterRefundReservations',CASE
        WHEN i.paid_amount IS NOT NULL AND i.status='FINISHED' AND count(*) FILTER (WHERE l.actual_cost IS NULL)=0 THEN
          i.paid_amount-sum(l.actual_cost::bigint)-sum(l.refunded_amount)-coalesce(sum(l.unit_amount) FILTER (WHERE l.refund_status IN ('ELIGIBLE','REFUND_PENDING')),0) END,
      'unallocated',CASE WHEN i.paid_amount IS NOT NULL AND i.status='FINISHED' AND count(*) FILTER (WHERE l.actual_cost IS NULL)=0 THEN
        i.paid_amount-sum(l.actual_cost::bigint)-sum(l.refunded_amount) END) FROM identity_invoice_items l WHERE l.invoice_id=i.id) totals,
    (SELECT jsonb_agg(jsonb_build_object('id',l.id,'operation',l.operation,'status',l.status,'tariff_version',l.tariff_version,'actual_cost',l.actual_cost,
      'amount',l.unit_amount,'tariff_valid_until',l.tariff_valid_until,'cost_evidence',l.cost_evidence,'refund_status',l.refund_status,'refunded_amount',l.refunded_amount,'dispatched_at',l.dispatched_at)) FROM identity_invoice_items l WHERE l.invoice_id=i.id) items
    FROM identity_invoices i WHERE ($1::text IS NULL OR i.user_id=$1) AND ($2::text IS NULL OR EXISTS
      (SELECT 1 FROM identity_invoice_items l WHERE l.invoice_id=i.id AND l.operation=$2)) AND ($3::text IS NULL OR i.status=$3)
      AND ($4::timestamptz IS NULL OR i.calculated_at >= $4) AND ($5::timestamptz IS NULL OR i.calculated_at < $5)
    ORDER BY i.calculated_at DESC,i.id DESC LIMIT 50`,[filter.user,filter.operation,filter.status,filter.from,filter.before]);
  return {tariffs,control:{...control,provenance:"UNVERIFIED_MANUAL"},orders,provider:"API.ir",currency:"TOMAN",limitedTo:50};
}
export async function publishTariff(pool:Pool,actor:string,d:{operation:string;label:string;amount:number;enabled:boolean;source:string;reference:string;failedCharge:string;validUntil:string}) {
  return identityTransaction(pool,async c=>{
    await c.query("SELECT pg_advisory_xact_lock(hashtext('identity_tariffs'),hashtext($1))",[d.operation]);
    const {rows:[row]}=await c.query(`INSERT INTO identity_tariffs(operation,label,unit_amount,enabled,source,source_ref,failed_charge,valid_until,version)
      SELECT $1,$2,$3,$4,$5,$6,$7,$8,coalesce(max(version),0)+1 FROM identity_tariffs WHERE operation=$1 RETURNING id,version`,
    [d.operation,d.label,d.amount,d.enabled,d.source,d.reference,d.failedCharge,d.validUntil]);
    await billingAudit(c,actor,"IDENTITY_TARIFF_VERSION_ADDED",row.id,{operation:d.operation,version:row.version,enabled:d.enabled,source:d.source},d.amount);
    return row;
  });
}
export async function setBillingControl(pool:Pool,actor:string,d:{sales:boolean;execution:boolean;reported:number|null;observedAt?:string|null;minimum:number;reference:string;topup:number|null;topupAt:string|null}) {
  await identityTransaction(pool,async c=>{
    await c.query(`UPDATE identity_billing_control SET sales_enabled=$1,execution_enabled=$2,reported_credit=$3,minimum_credit=$4,
      checked_at=CASE WHEN $3::integer IS NOT NULL THEN coalesce($8::timestamptz,clock_timestamp()) END,report_ref=$5,last_topup_amount=coalesce($6,last_topup_amount),
      last_topup_at=coalesce($7,last_topup_at),updated_at=clock_timestamp() WHERE singleton`,[d.sales,d.execution,d.reported,d.minimum,d.reference,d.topup,d.topupAt,d.observedAt??null]);
    await billingAudit(c,actor,"IDENTITY_MANUAL_CREDIT_REPORT",null,{sales:d.sales,execution:d.execution,minimum:d.minimum,observedAt:d.observedAt,reference:d.reference,topup:d.topup,topupAt:d.topupAt},d.reported);
  });
}
export async function pauseBilling(pool:Pool,actor:string,d:{sales:boolean;execution:boolean;reference:string}) {
  await identityTransaction(pool,async c=>{
    await c.query("UPDATE identity_billing_control SET sales_enabled=$1,execution_enabled=$2,updated_at=clock_timestamp() WHERE singleton",[d.sales,d.execution]);
    await billingAudit(c,actor,"IDENTITY_BILLING_SWITCHES_CHANGED",null,d);
  });
}
export async function recordInvoiceCost(pool:Pool,actor:string,id:string,cost:number,reference:string) {
  await identityTransaction(pool,async c=>{
    const {rows:[line]}=await c.query(`UPDATE identity_invoice_items l SET actual_cost=$2,cost_evidence=$3,
      refund_status=CASE WHEN $2=0 AND l.unit_amount>0 THEN 'ELIGIBLE' ELSE 'NONE' END
      FROM identity_invoices i WHERE l.invoice_id=i.id AND l.id=$1 AND i.status='FINISHED' AND l.dispatched_at IS NOT NULL AND l.actual_cost IS NULL
      RETURNING l.invoice_id,l.operation`,[id,cost,reference]);
    if(!line)throw new BillingError("COST_ALREADY_RECORDED_OR_INELIGIBLE");
    await billingAudit(c,actor,"IDENTITY_PROVIDER_COST_RECONCILED",line.invoice_id,{line:id,operation:line.operation,reference,provenance:"MANUAL_REPORT"},cost);
  });
}
export async function approveRefundReview(pool:Pool,actor:string,id:string,reference:string) {
  await identityTransaction(pool,async c=>{
    const {rows:[line]}=await c.query(`UPDATE identity_invoice_items l SET refund_status='REFUND_PENDING' FROM identity_invoices i
      WHERE l.invoice_id=i.id AND l.id=$1 AND i.status='FINISHED' AND i.paid_amount=i.total AND l.refund_status='ELIGIBLE' AND l.actual_cost=0
      RETURNING l.invoice_id,l.unit_amount`,[id]);
    if(!line)throw new BillingError("REFUND_ALREADY_REVIEWED_OR_INELIGIBLE");
    // A review is neither a transfer nor provider confirmation. Do not advance
    // to REFUNDED without a verified merchant evidence contract.
    await billingAudit(c,actor,"IDENTITY_REFUND_APPROVED_FOR_MANUAL_HANDLING",line.invoice_id,{line:id,reference},line.unit_amount);
  });
}

export async function recordRefundFollowup(pool:Pool,actor:string,id:string,reference:string) {
  await identityTransaction(pool,async c=>{
    const {rows:[line]}=await c.query(`SELECT l.invoice_id FROM identity_invoice_items l JOIN identity_invoices i ON i.id=l.invoice_id
      WHERE l.id=$1 AND l.refund_status='REFUND_PENDING' AND i.status='FINISHED' AND i.paid_amount=i.total FOR UPDATE OF l`,[id]);
    if(!line)throw new BillingError("REFUND_NOT_PENDING");
    if((await c.query(`SELECT 1 FROM financial_audit_logs WHERE entity_type='identity_billing' AND entity_id=$1
      AND action='IDENTITY_REFUND_FOLLOWUP' AND metadata->>'line'=$2 AND metadata->>'reference'=$3`,[line.invoice_id,id,reference])).rowCount)return;
    await billingAudit(c,actor,"IDENTITY_REFUND_FOLLOWUP",line.invoice_id,{line:id,reference});
  });
}
