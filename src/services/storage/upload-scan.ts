import { createConnection } from "node:net";
import { MAX_UPLOAD_BYTES } from "./file-limits";

export type UploadScanPolicy = "require" | "allow-unscanned";

/** A non-empty host counts as an enrolled scanner even when it is malformed:
 * a broken scanner configuration must fail closed, never silently downgrade
 * uploads to unscanned. */
export function hasConfiguredScanner(env: Record<string, string | undefined> = process.env): boolean {
  return Boolean((env.KARIXO_CLAMD_HOST ?? "").trim());
}

/** Scanning stays required unless the operator explicitly opts out *and* no
 * scanner is enrolled. A configured scanner that is down always remains
 * fail-closed, so "allow-unscanned" cannot turn an outage into a bypass. */
export function uploadScanPolicy(env: Record<string, string | undefined> = process.env): UploadScanPolicy {
  if (hasConfiguredScanner(env)) return "require";
  return (env.KARIXO_UPLOAD_SCAN_POLICY ?? "").trim().toLowerCase() === "allow-unscanned"
    ? "allow-unscanned"
    : "require";
}

/** ClamAV INSTREAM on an operator-enrolled PRIVATE service only. No filename,
 * request metadata, or scanner response is logged. A failure never releases bytes. */
export async function scanUpload(data: Uint8Array, env: Record<string, string | undefined> = process.env): Promise<"clean" | "infected" | "unavailable"> {
  const host = env.KARIXO_CLAMD_HOST;
  const port = Number(env.KARIXO_CLAMD_PORT || 3310);
  if (!host || !/^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(host) ||
      !Number.isInteger(port) || port < 1 || port > 65535 || data.byteLength > MAX_UPLOAD_BYTES) return "unavailable";
  return new Promise((resolve) => {
    const socket = createConnection({ host, port });
    const done = (result: "clean" | "infected" | "unavailable") => { clearTimeout(timer); socket.destroy(); resolve(result); };
    const timer = setTimeout(() => done("unavailable"), 5000);
    let reply = "";
    let frameWritten = false;
    socket.on("error", () => done("unavailable"));
    socket.on("close", () => done("unavailable"));
    socket.on("connect", () => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.byteLength);
      socket.write("zINSTREAM\0");
      socket.write(len);
      socket.write(data);
      socket.write(Buffer.alloc(4), (error) => { if (error) done("unavailable"); else frameWritten = true; });
    });
    socket.on("data", (chunk: Buffer) => {
      if (!frameWritten || reply.length + chunk.length > 1024) return done("unavailable");
      reply += chunk.toString("latin1");
      if (!reply.endsWith("\0")) return;
      done(reply === "stream: OK\0" ? "clean" : /^stream: [^\0\r\n]+ FOUND\0$/.test(reply) ? "infected" : "unavailable");
    });
  });
}
