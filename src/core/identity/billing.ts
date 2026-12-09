import { toMinor } from "@/core/finance/money";

export const billingTerms = "identity-checkout-v2";
export const zibalTrackPattern = /^[1-9]\d{0,15}$/;
export const isZibalTrack = (value:string) => zibalTrackPattern.test(value) && Number.isSafeInteger(Number(value));
export const pricedOperations = ["Shahkar","PersonInfo","IbanMatch","IbanMatchPro","IbanInfo","License","MedicalLicense","CompanyInfo","CompanySignatories","CompanyMembers","CompanyNewspapers","VideoVerify","VideoVerifySpeechText"] as const;
export const basicOperations = ["Shahkar","PersonInfo"] as const;
export type BasicOperation = typeof basicOperations[number];
export function basicBillPlan(validSameClaim:boolean): readonly BasicOperation[] {
  // The Basic policy accepts a current complete proof, not cross-case partial
  // evidence. OTP itself is never sold. PersonInfo is conditional on Shahkar.
  return validSameClaim ? [] : basicOperations;
}
export function invoiceTotal(items: readonly {unit_amount:number}[]) {
  let total=0n;
  for(const item of items){if(item.unit_amount!==0) total+=toMinor(item.unit_amount);}
  return total===0n ? 0 : Number(toMinor(total.toString()));
}
