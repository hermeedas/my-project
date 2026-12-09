import { booleanDecision, personDecision, result, record, videoDecision, videoThresholds, canonicalIban, canonicalMobile, canonicalBirthDate, canonicalNationalCode, type Evidence, type IdentitySubject, type IdentityClaim, type Outcome, licenseDecision, medicalDecision, companyDecision, authorityDecision, companyMembersDecision, companyNewspapersDecision, ibanInfoDecision, videoScores } from "@/core/identity/domain";

import { identityFingerprint } from "./otp-proof";
import { identityTargetAttested,pilotEnvironment,pilotFingerprintKey } from "./pilot-config";

export type PilotOperation = "Shahkar" | "PersonInfo" | "IbanMatch" | "IbanMatchPro" | "IbanInfo" | "License" | "MedicalLicense" | "CompanyInfo" | "CompanySignatories" | "CompanyMembers" | "CompanyNewspapers" | "VideoVerify" | "VideoVerifySpeechText";
const contractOnly = ["ShahkarLite", "ShahkarPro", "PersonData", "CardMatch", "CardMobileMatch", "SmsOTP"] as const;
export type ContractOnlyOperation = typeof contractOnly[number];
type Operation = PilotOperation | ContractOnlyOperation;
export type ContractFixtureRequest =
  | { kind: "ShahkarLite" | "ShahkarPro"; nationalCode: string; mobile: string; isCompany?: boolean }
  | { kind: "PersonData"; claim: IdentityClaim }
  | { kind: "CardMatch"; nationalCode: string; birthDate: string; cardNumber: string }
  | { kind: "CardMobileMatch"; mobile: string; cardNumber: string }
  | { kind: "SmsOTP"; mobile: string; code: string; template?: number };
export type Thresholds = Readonly<{ matchingThreshold: number; livenessThreshold: number; speechThreshold: number }>;
export type VideoInput = { nationalCode: string; birthDate: string; serialNumber: string; speechText: string; videoBase64: string };
// Paid Basic opens transport only at a DB-serialized authorization point.
export type IdentityDispatchBoundary = (send: () => Promise<Response>) => Promise<Response | null>;
export interface IdentityProvider {
  verifyMobileOwnership(subject: IdentitySubject, boundary?: IdentityDispatchBoundary): Promise<Evidence>;
  fetchIdentityInformation(subject: IdentitySubject, boundary?: IdentityDispatchBoundary): Promise<Evidence>;
  issueVideoPhrase(): Promise<Evidence>;
  verifyVideoIdentity(input?: VideoInput, thresholds?: Thresholds): Promise<Evidence>;
  verifyProfessionalLicense(claim: IdentityClaim, trackingCode: string): Promise<Evidence>;
  verifyMedicalLicense(claim: IdentityClaim, medicalCode: string): Promise<Evidence>;
  verifyBusinessIdentity(nationalID: string): Promise<Evidence>;
  verifyCompanyAuthority(nationalID: string, nationalCode: string): Promise<Evidence>;
  getCompanyMembers(nationalID: string): Promise<Evidence>;
  getCompanyNotices(nationalID: string): Promise<Evidence>;
  verifySettlementAccount(subject: IdentitySubject, iban: string, usePro?: boolean): Promise<Evidence>;
  getSettlementAccountInfo(iban: string): Promise<Evidence>;
}
const root = "https://s.api.ir/api/sw1/";
const maxResponseBytes = 64 * 1024;
const unavailable = () => Promise.resolve(result("PROVIDER_UNAVAILABLE", "CAPABILITY_NOT_ENABLED"));
export const apiIrVideoContract = Object.freeze({ ...videoThresholds, timeoutMs: 120_000, maxEncodedBytes: 5_000_000 });
export function videoRequest(input: VideoInput, thresholds: Thresholds = videoThresholds) {
  const { videoBase64, speechText, serialNumber } = input;
  const nationalCode = canonicalNationalCode(input.nationalCode), birthDate = canonicalBirthDate(input.birthDate);
  if (!nationalCode || !birthDate || !/^[A-Za-z0-9]{5,64}$/.test(serialNumber) || speechText.length < 10 || speechText.length > 500 ||
      !videoBase64 || videoBase64.length > apiIrVideoContract.maxEncodedBytes || videoBase64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(videoBase64)) return null;
  return { nationalCode, birthDate, serialNumber, speechText, videoBase64,
    ...thresholds };
}
export { videoDecision };

function approvedApiIrConfig(env: Readonly<Record<string, string | undefined>>, op: PilotOperation): boolean {
  if (contractOnly.some((excluded)=>excluded===op as Operation)) return false;
  if (env.NODE_ENV !== "production" || !pilotEnvironment(env) || env.APIIR_LIVE_CONFIRMATION !== "owner-approved-staging-only" ||
      env.NODE_TLS_REJECT_UNAUTHORIZED === "0" || env.OTP_PROVIDER !== "melipayamak") return false;
  if (op !== "Shahkar" && op !== "PersonInfo" && env.IDENTITY_EXTENDED_PROVIDER_CONFIRMATION !== "owner-approved-fixtures-only") return false;
  if ((op === "VideoVerify" || op === "VideoVerifySpeechText") && (!configuredVideoThresholds(env) || !["video/webm", "video/mp4"].includes(env.IDENTITY_VIDEO_MIME ?? ""))) return false;
  if (op === "PersonInfo" && parseGenderCodes(env.APIIR_PERSONINFO_GENDER_CODES).length === 0) return false;
  if (!env.APIIR_STAGING_SERVICES?.split(",").map((value) => value.trim()).includes(op)) return false;
  return true;
}

export function apiIrGrant(env: Readonly<Record<string, string | undefined>>, op: PilotOperation): string | null {
  const token=env.APIIR_TOKEN;
  return approvedApiIrConfig(env,op) && token && /^[A-Za-z0-9._~+/=-]{16,4096}$/.test(token) ? token : null;
}

async function boundedJson(response: Response): Promise<unknown> {
  if (!/^(application\/(?:json|[\w.+-]+\+json)|text\/(?:json|plain))(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return null;
  const reader = response.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maxResponseBytes) return null;
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } finally { void reader.cancel().catch(() => undefined); }
}

async function request(token: string, op: Operation, body: object, decode: (v: unknown) => Outcome,
  transport: (url: string, init: RequestInit) => Promise<Response | null>, source: "apiir-live" | "synthetic", timeoutMs: number): Promise<Evidence> {
  const start = Date.now();
  const meta = (outcome: Outcome, response?: Response): Evidence => ({ ...outcome, source,
    latencyMs: Math.max(0, Date.now() - start), httpStatus: response?.status });
  try {
    const response = await transport(`${root}${op}`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body), cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    if (!response) return unavailable();
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined);
      const unavailable = response.status === 401 || response.status === 403 || response.status === 429 || response.status >= 500;
      return meta({ status: unavailable ? "PROVIDER_UNAVAILABLE" : "PROVIDER_REJECTED", reason: "HTTP_FAILURE" }, response);
    }
    let raw: unknown;
    try { raw = await boundedJson(response); } catch (error) {
      if (error instanceof SyntaxError || error instanceof TypeError && (error as TypeError & { code?: string }).code === "ERR_ENCODING_INVALID_ENCODED_DATA") raw = null;
      else throw error;
    }
    if (!record(raw) || typeof raw.success !== "boolean") return meta({ status: "INCOMPLETE", reason: "INVALID_ENVELOPE" }, response);
    // Account-specific numeric codes are unverified. Do not retain the raw
    // message or unknown codes (an upstream response may echo input).
    if (!raw.success) return meta({ status: "PROVIDER_REJECTED", reason: "UPSTREAM_NOT_SUCCESSFUL" }, response);
    return meta(decode(raw.data), response);
  } catch (error) {
    return meta({ status: "PROVIDER_UNAVAILABLE", reason: error instanceof Error && ["TimeoutError", "AbortError"].includes(error.name) ? "TIMEOUT" : "CONNECTION_FAILED" });
  }
}

function provider(call: (op: PilotOperation, body: object, decode: (v: unknown) => Outcome, boundary?: IdentityDispatchBoundary) => Promise<Evidence>, genderCodes: readonly number[]): IdentityProvider {
  return {
    verifyMobileOwnership: (s, boundary) => call("Shahkar", { mobile: s.mobile, nationalCode: s.nationalCode, isCompany: false }, booleanDecision, boundary),
    fetchIdentityInformation: (s, boundary) => call("PersonInfo", { birthDate: s.birthDate, nationalCode: s.nationalCode }, (v) => personDecision(s, v, genderCodes), boundary),
    verifySettlementAccount: (s, input, usePro) => {
      const iban = canonicalIban(input);
      return iban ? call(usePro ? "IbanMatchPro" : "IbanMatch", { iban, nationalCode: s.nationalCode, ...(usePro ? {} : { birthDate: s.birthDate }) }, booleanDecision) : Promise.resolve(result("INCOMPLETE", "INVALID_IBAN"));
    },
    getSettlementAccountInfo: (iban) => call("IbanInfo", { iban }, ibanInfoDecision),
    issueVideoPhrase: () => call("VideoVerifySpeechText", {}, (phrase) => typeof phrase === "string" && phrase.length >= 10 && phrase.length <= 500 && /[\p{L}]/u.test(phrase) && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(phrase) ? { status: "VERIFIED", reason: "PHRASE_ISSUED", phrase } : result("INCOMPLETE", "INVALID_PHRASE")),
    verifyVideoIdentity: (v, thresholds = videoThresholds) => {
      if (!v) return unavailable();
      const payload = videoRequest(v, thresholds);
      return payload ? call("VideoVerify", payload, (raw) => ({ ...videoDecision(raw, thresholds), scores: videoScores(raw) })) : Promise.resolve(result("INCOMPLETE", "INVALID_VIDEO"));
    },
    verifyProfessionalLicense: (claim, trackingCode) => call("License", { trackingCode }, (v) => licenseDecision(claim, trackingCode, v)),
    verifyMedicalLicense: (claim, medicalCode) => call("MedicalLicense", { medicalCode }, (v) => medicalDecision(claim, medicalCode, v)),
    verifyBusinessIdentity: (nationalID) => call("CompanyInfo", { nationalID }, (v) => companyDecision(nationalID, v)),
    verifyCompanyAuthority: (nationalID, nationalCode) => call("CompanySignatories", { nationalID }, (v) => authorityDecision(nationalCode, v)),
    getCompanyMembers: (nationalID) => call("CompanyMembers", { nationalID }, companyMembersDecision),
    getCompanyNotices: (nationalID) => call("CompanyNewspapers", { nationalID }, (v) => companyNewspapersDecision(nationalID, v)),
  };
}
/** Only owner-enrolled official fixture tuples may cross the staging egress boundary. */
export function apiIrFixtureFingerprint(key: Buffer, op: PilotOperation, body: Record<string,unknown>): string {
  const fields = ({ Shahkar:["nationalCode","mobile"], PersonInfo:["nationalCode","birthDate"], IbanMatch:["nationalCode","birthDate","iban"], IbanMatchPro:["nationalCode","iban"], IbanInfo:["iban"], License:["trackingCode"], MedicalLicense:["medicalCode"], CompanyInfo:["nationalID"], CompanyMembers:["nationalID"], CompanySignatories:["nationalID"], CompanyNewspapers:["nationalID"], VideoVerifySpeechText:[], VideoVerify:["nationalCode","birthDate","serialNumber"] } as const)[op];
  return identityFingerprint(key,"scope",JSON.stringify(["apiir-fixture-v1",op,...fields.map((field)=>body[field]??null)]));
}
function isApprovedTuple(op: PilotOperation, body: object): boolean {
  const key=pilotFingerprintKey(process.env);
  if(!key) return false;
  const digest=apiIrFixtureFingerprint(key,op,body as Record<string,unknown>);
  return (process.env.APIIR_STAGING_FIXTURE_HMACS??"").split(",").some((entry)=>entry.trim()===digest);
}
export function canDispatchBasicInvoice(subject: IdentitySubject) {
  return !!(approvedApiIrConfig(process.env,"Shahkar") && approvedApiIrConfig(process.env,"PersonInfo") &&
    isApprovedTuple("Shahkar",{mobile:subject.mobile,nationalCode:subject.nationalCode,isCompany:false}) &&
    isApprovedTuple("PersonInfo",{nationalCode:subject.nationalCode,birthDate:subject.birthDate}));
}
export function apiIrForStaging(attest = () => identityTargetAttested(process.env), paidBasicWorker = false): IdentityProvider {
  return provider(async (op, body, decode, boundary) => {
    const basic = op === "Shahkar" || op === "PersonInfo";
    const billed = process.env.IDENTITY_BILLING_MODE === "approved-staging";
    // No legacy pilot or change-request path may execute live Basic outside
    // the paid worker. A billing worker may never execute an advanced query.
    if (basic ? (!billed || !paidBasicWorker || !boundary) : (billed || paidBasicWorker)) return unavailable();
    const transport = boundary ? (url: string, init: RequestInit) => boundary(() => fetch(url, init)) : fetch;
    const token = apiIrGrant(process.env, op);
    return token && isApprovedTuple(op,body) && await attest() ? request(token, op, body, decode, transport, "apiir-live", op === "VideoVerify" ? 120_000 : ["MedicalLicense", "CompanySignatories", "CompanyNewspapers"].includes(op) ? 60_000 : 30_000) : unavailable();
  }, parseGenderCodes(process.env.APIIR_PERSONINFO_GENDER_CODES));
}

export function configuredVideoThresholds(env: Readonly<Record<string, string | undefined>>): Thresholds | null {
  const raw = env.IDENTITY_VIDEO_THRESHOLDS;
  if (!raw || !/^\d{1,3},\d{1,3},\d{1,3}$/.test(raw)) return null;
  const [matchingThreshold, livenessThreshold, speechThreshold] = raw.split(",").map(Number);
  return matchingThreshold >= videoThresholds.matchingThreshold && livenessThreshold >= videoThresholds.livenessThreshold && speechThreshold >= videoThresholds.speechThreshold && [matchingThreshold, livenessThreshold, speechThreshold].every((x) => x <= 100) ? { matchingThreshold, livenessThreshold, speechThreshold } : null;
}

export function parseGenderCodes(value: string | undefined): number[] {
  if (!value || !/^-?[0-9]{1,3}(?:,-?[0-9]{1,3})*$/.test(value)) return [];
  return [...new Set(value.split(",").map(Number))];
}
/** Test seam always stamps synthetic provenance; production entrypoints do not import it. */
export function syntheticApiIr(transport: typeof fetch, timeoutMs = 100): IdentityProvider {
  if (process.env.NODE_ENV !== "test") throw new Error("SYNTHETIC_IDENTITY_REFUSED");
  return provider((op, body, decode) => request("synthetic-only-token", op, body, decode, transport, "synthetic", timeoutMs), [1, 2]);
}

/** These six endpoints are deliberately not authorization or fallback paths.
 * Contract fixtures exercise typed wire payloads; no production SMS or photos. */
export function syntheticApiIrUnconnectedContracts(transport: typeof fetch, timeoutMs = 100) {
  if (process.env.NODE_ENV !== "test") throw new Error("SYNTHETIC_IDENTITY_REFUSED");
  return async (input: ContractFixtureRequest): Promise<Evidence> => {
    const invalid = () => result("INCOMPLETE", "INVALID_CONTRACT_INPUT");
    const call = (body: object, decode: (value: unknown) => Outcome = booleanDecision) =>
      request("synthetic-only-token",input.kind,body,decode,transport,"synthetic",timeoutMs);
    const mobile = "mobile" in input && canonicalMobile(input.mobile);
    const nationalCode = "nationalCode" in input && canonicalNationalCode(input.nationalCode);
    const cardNumber = "cardNumber" in input && /^[0-9]{16}$/.test(input.cardNumber) && input.cardNumber;
    switch (input.kind) {
      case "ShahkarLite": return mobile && nationalCode ? call({ mobile,nationalCode }) : invalid();
      case "ShahkarPro": return mobile && nationalCode ? call({ mobile,nationalCode,isCompany: input.isCompany === true }) : invalid();
      case "PersonData": {
        const nationalCode = canonicalNationalCode(input.claim.nationalCode), birthDate = canonicalBirthDate(input.claim.birthDate);
        return nationalCode && birthDate ? call({ nationalCode,birthDate }, (value)=>{
          if (!record(value) || !(value.imageBase64 == null || typeof value.imageBase64 === "string")) return result("INCOMPLETE","INVALID_PERSONDATA_CONTRACT");
          // Emit only safe evidence. Never echo the returned photo.
          return personDecision(input.claim,value,[1,2]);
        }) : invalid();
      }
      case "CardMatch": {
        const birthDate = canonicalBirthDate(input.birthDate);
        return birthDate && cardNumber && nationalCode ? call({nationalCode,birthDate,cardNumber}) : invalid();
      }
      case "CardMobileMatch": return mobile && cardNumber ? call({mobile,cardNumber}) : invalid();
      case "SmsOTP": {
        const template=input.template??1;
        if (!mobile || !/^\d{6}$/.test(input.code) || !Number.isInteger(template) || template<0 || template>4) return invalid();
        return call({mobile,code:input.code,template},(value)=>value===true ? result("IN_PROGRESS","SMS_ACCEPTED_NOT_PROOF") :
          result(value===false?"PROVIDER_REJECTED":"INCOMPLETE","SMS_NOT_ACCEPTED"));
      }
    }
  };
}
