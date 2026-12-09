import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function sealIdentityData(key: Buffer, context: string, value: object): Buffer {
  const iv = randomBytes(12), cipher = createCipheriv("aes-256-gcm",key,iv);
  cipher.setAAD(Buffer.from(`karixo.identity.sealed.v1:${context}`));
  const protectedData = Buffer.concat([cipher.update(JSON.stringify(value),"utf8"),cipher.final()]);
  return Buffer.concat([iv,cipher.getAuthTag(),protectedData]);
}
export function openIdentityData<T>(key: Buffer, context: string, value: Buffer): T {
  const decipher = createDecipheriv("aes-256-gcm",key,value.subarray(0,12));
  decipher.setAAD(Buffer.from(`karixo.identity.sealed.v1:${context}`));
  decipher.setAuthTag(value.subarray(12,28));
  const plain=Buffer.concat([decipher.update(value.subarray(28)),decipher.final()]);
  try { return JSON.parse(plain.toString("utf8")) as T; } finally { plain.fill(0); }
}
export function changeKey(env: Readonly<Record<string,string|undefined>>, hmac: Buffer): Buffer|null {
  const raw=env.IDENTITY_CHANGE_ENCRYPTION_KEY;
  if(!raw||!/^([a-f0-9]{64})$/i.test(raw)) return null;
  const key=Buffer.from(raw,"hex");
  return key.equals(hmac)?null:key;
}
