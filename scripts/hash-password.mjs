#!/usr/bin/env node
// ─── KARIXO PASSWORD HASH GENERATOR ───────────────────────────────────────
// Produces a scrypt verifier for `SUPER_ADMIN_PASSWORD_HASH` (or for an
// operational rotation) WITHOUT ever writing the plaintext anywhere.
//
//   node scripts/hash-password.mjs                 # prompt (hidden input)
//   node scripts/hash-password.mjs 'my secret'     # from argv (visible in shell history!)
//   printf '%s' 'my secret' | node scripts/hash-password.mjs
//
// Output format (identical to src/core/security/password.ts):
//
//   scrypt$1$32768$8$1$<base64 salt>$<base64 derived key>
//
// ⚠️  The server peppers every password with AUTH_PASSWORD_PEPPER before
//     hashing. Generate the hash with the SAME pepper value the deployment
//     uses, otherwise the verifier will never match:
//
//   AUTH_PASSWORD_PEPPER='…' node scripts/hash-password.mjs
//
// The script refuses to run without a pepper when NODE_ENV=production, exactly
// like the server does.

import { createHmac, randomBytes, scryptSync } from "node:crypto";
import { stdin, stdout } from "node:process";
import { createInterface } from "node:readline";

const N = 32768;
const r = 8;
const p = 1;
const SALT_BYTES = 16;
const KEY_BYTES = 64;
const MAX_MEM = 128 * 1024 * 1024;
const DEV_PEPPER = "karixo-development-pepper-do-not-use-in-production";

function resolvePepper() {
  const configured = (process.env.AUTH_PASSWORD_PEPPER || "").trim();
  if (configured.length >= 16) return { pepper: configured, source: "AUTH_PASSWORD_PEPPER" };
  if (process.env.NODE_ENV === "production") {
    console.error(
      "❌ AUTH_PASSWORD_PEPPER is missing or shorter than 16 characters.\n" +
        "   The deployment hashes with that pepper; a hash generated without it can never verify."
    );
    process.exit(1);
  }
  console.warn(
    "⚠️  AUTH_PASSWORD_PEPPER is not set — using the development pepper.\n" +
      "   The resulting hash only works on a server that hashes WITHOUT a pepper too\n" +
      "   (i.e. a development instance). Set the same pepper before using this in production."
  );
  return { pepper: DEV_PEPPER, source: "development fallback" };
}

function hashPassword(password, pepper) {
  const salt = randomBytes(SALT_BYTES);
  const key = scryptSync(createHmac("sha256", pepper).update(password, "utf8").digest(), salt, KEY_BYTES, {
    N,
    r,
    p,
    maxmem: MAX_MEM,
  });
  return [
    "scrypt",
    "1",
    String(N),
    String(r),
    String(p),
    salt.toString("base64"),
    key.toString("base64"),
  ].join("$");
}

function readHidden(question) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: stdout, terminal: true });
    const onData = (char) => {
      // Mute the echo of typed characters.
      if (["\n", "\r", "\u0004"].includes(char.toString())) return;
      stdout.write("\r\x1b[K" + question + "*".repeat(rl.line.length + 1));
    };
    stdin.on("data", onData);
    rl.question(question, (answer) => {
      stdin.off("data", onData);
      rl.close();
      stdout.write("\n");
      resolve(answer);
    });
  });
}

function readStdin() {
  return new Promise((resolve) => {
    if (stdin.isTTY) return resolve("");
    let data = "";
    stdin.setEncoding("utf8");
    stdin.on("data", (chunk) => {
      data += chunk;
    });
    stdin.on("end", () => resolve(data.replace(/\r?\n$/, "")));
  });
}

async function main() {
  const { pepper, source } = resolvePepper();

  let password = process.argv[2] ?? "";
  let from = "argv";

  if (!password) {
    password = await readStdin();
    from = "stdin";
  }

  if (!password && stdin.isTTY) {
    password = await readHidden("Password: ");
    const confirm = await readHidden("Repeat:   ");
    if (password !== confirm) {
      console.error("❌ The two entries do not match.");
      process.exit(1);
    }
    from = "prompt";
  }

  if (!password) {
    console.error("❌ No password supplied.");
    process.exit(1);
  }
  if (password.length < 12) {
    console.error("❌ Karixo requires at least 12 characters.");
    process.exit(1);
  }

  const hash = hashPassword(password, pepper);

  console.error(`# source: ${from} | pepper: ${source} | length: ${password.length}`);
  // The verifier goes to stdout so it can be piped; the plaintext never does.
  stdout.write(hash + "\n");
}

main().catch((err) => {
  console.error("❌", err instanceof Error ? err.message : err);
  process.exit(1);
});
