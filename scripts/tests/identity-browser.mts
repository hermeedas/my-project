import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { request } from "node:http";
import { createServer as httpsServer } from "node:https";
import { dirname, join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { generate } from "otplib";
import { chromium, firefox, webkit } from "@playwright/test";
import { Pool } from "pg";
import { SESSION_COOKIE } from "@/app/api/_lib/session-cookie";

const socket = process.env.IDENTITY_FIXTURE_SOCKET;
const dsn = `postgresql://identity_test@localhost/postgres?host=${socket}`;
if (!socket || !/^\/tmp\/karixo-identity-fixture\.[a-z0-9]+\/sock$/i.test(socket) || process.env.DATABASE_URL !== dsn) throw new Error("ISOLATED_IDENTITY_FIXTURE_REQUIRED");
const pool = new Pool({ host: socket, user: "identity_test", database: "postgres" });
const free = createServer();
await new Promise<void>((resolve, reject) => { free.once("error", reject); free.listen(0, "127.0.0.1", resolve); });
const address = free.address();
assert.ok(address && typeof address !== "string");
await new Promise<void>((resolve) => free.close(() => resolve()));
const backend = `http://127.0.0.1:${address.port}`;
const fixtureDir=dirname(socket);
const edge=httpsServer({ key:readFileSync(join(fixtureDir,"browser-key.pem")), cert:readFileSync(join(fixtureDir,"browser-cert.pem")) },(front,res)=>{
  if(front.headers.host!==host || !front.url?.startsWith("/") || front.url.startsWith("//")) {res.writeHead(400).end();return;}
  const headers={...front.headers,"x-forwarded-host":host,"x-forwarded-port":edgePort,"x-forwarded-proto":"https"};
  const back=request({host:"127.0.0.1",port:address.port,path:front.url,method:front.method,headers},upstream=>{
    res.writeHead(upstream.statusCode??502,upstream.headers);upstream.pipe(res);
  });
  back.on("error",()=>{if(res.headersSent)res.destroy();else res.writeHead(502).end();});
  res.on("close",()=>{if(!res.writableFinished)back.destroy();});
  front.pipe(back);
});
await new Promise<void>((resolve,reject)=>{edge.once("error",reject);edge.listen(0,"127.0.0.1",resolve);});
const edgeAddress=edge.address();assert.ok(edgeAddress && typeof edgeAddress!=="string");
const edgePort=String(edgeAddress.port);
const host=`localhost:${edgePort}`, origin=`https://${host}`;
const user = "identity-browser-fixture";
const customer = "identity-browser-customer", customerToken = `${randomUUID()}-${randomUUID()}`;
const token = `${randomUUID()}-${randomUUID()}`;
const key = "b7".repeat(32);
const staff = "identity-browser-staff-fixture", staffToken = `${randomUUID()}-${randomUUID()}`;
const caseId = randomUUID();
const otpKey = "identity-browser-disposable-hmac-only-not-live";
// Staff enrollment and step-up go through signed auth functions in this build;
// the fixture and the Web process it launches must present the same context key.
const contextSecret = process.env.DATABASE_RLS_CONTEXT_SECRET;
if (!contextSecret || !/^[a-fA-F0-9]{64}$/.test(contextSecret)) throw new Error("ISOLATED_RLS_CONTEXT_SECRET_REQUIRED");
try {
  await pool.query(readFileSync("drizzle/pending/0053_identity_pilot.sql", "utf8"));
  await pool.query(readFileSync("drizzle/pending/0054_identity_assurance.sql", "utf8"));
  await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES($1,'09000000906','specialist',true)", [user]);
  await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 hour')", [user, createHash("sha256").update(token).digest("hex")]);
  await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES($1,'09000000907','admin',true)",[staff]);
  await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 hour')",[staff,createHash("sha256").update(staffToken).digest("hex")]);
  await pool.query("INSERT INTO users(id,phone,role,is_verified) VALUES($1,'09000000908','client',true)",[customer]);
  await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$1,$2,now()+interval '1 hour')",[customer,createHash("sha256").update(customerToken).digest("hex")]);
  await pool.query("INSERT INTO identity_profiles(user_id) VALUES($1)",[user]);
  await pool.query(`INSERT INTO identity_verification_cases(id,user_id,profile_version,idempotency_key,claim_fingerprint,policy_version,consent_version,status,finished_at)
    VALUES($1,$2,1,$1,$3,'fixture','fixture','MISMATCH',now())`,[caseId,user,"a".repeat(64)]);
  await pool.query(`INSERT INTO auth_step_ups(id,user_id,session_id,role_at_verification,method,assurance,expires_at)
    VALUES('browser-queue-fixture',$1,$1,'admin','totp','totp',now()+interval '10 minutes')`,[staff]);
  process.env.OTP_HMAC_SECRET=otpKey;
  const {enrollTotp,verifyTotpCode}=await import("@/services/otp/totp");
  const {secret}=await enrollTotp(staff,"browser fixture");
  assert.equal(await verifyTotpCode(staff,await generate({secret})),true);
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(address.port)], {
    stdio: "inherit", env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", CONTEXT: "deploy-preview", NEXT_TELEMETRY_DISABLED: "1",
      DATABASE_URL: dsn, DATABASE_SSL: "false", WEB_AUTHN_ORIGIN:origin, OTP_HMAC_SECRET:otpKey,
      DATABASE_RLS_CONTEXT_SECRET: contextSecret, IDENTITY_STAGING_REVIEWER_IDS:staff, KARIXO_IDENTITY_PILOT: "isolated-staging", IDENTITY_STAGING_USER_IDS: `${user},${customer}`, IDENTITY_HMAC_KEY: key },
  });
  try {
    let ready = false;
    for (let i = 0; i < 80 && proc.exitCode === null && !ready; i++) {
      try { ready = (await fetch(`${backend}/robots.txt`, { signal: AbortSignal.timeout(500) })).ok; }
      catch { await setTimeout(250); }
    }
    assert.ok(ready, "isolated server did not start");
    const name = process.env.IDENTITY_TEST_BROWSER ?? "chromium";
    assert.ok(name === "chromium" || name === "firefox" || name === "webkit", "unsupported Playwright engine");
    const engine = { chromium, firefox, webkit }[name];
    const browser = await engine.launch({ executablePath: name === "chromium" ? process.env.IDENTITY_TEST_CHROMIUM || undefined : undefined });
    try {
      const context = await browser.newContext({ serviceWorkers: "block", ignoreHTTPSErrors:true });
      await context.route("**/*", (route) => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const withoutSession=await context.request.get(`${origin}/identity-verification`);
      assert.equal(withoutSession.status(),404);
      assert.match(withoutSession.headers()["x-robots-tag"]??"",/noindex/);
      await context.addCookies([{ url: origin, name: SESSION_COOKIE, value: customerToken, httpOnly: true, secure:true, sameSite: "Lax" }]);
      const page = await context.newPage();
      assert.equal((await page.goto(`${origin}/identity-verification`))?.status(),404);
      for (const path of ["/api/identity/me","/api/identity/assurance","/api/identity/billing","/api/identity/change"]) {
        assert.equal((await page.request.get(`${origin}${path}`)).status(),404,path);
      }
      await context.addCookies([{ url: origin, name: SESSION_COOKIE, value: token, httpOnly: true, secure:true, sameSite: "Lax" }]);
      for (const width of [390, 1280]) {
        await page.setViewportSize({ width, height: 850 });
        const result = await page.goto(`${origin}/identity-verification`);
        assert.equal(result?.status(), 200);
        const status = page.getByText("دسترسی آزمایشی به سرویس استعلام هنوز فعال نیست.");
        await status.waitFor();
        assert.equal(await page.getByRole("heading", { name: "احراز هویت کاریکسو", exact: true }).count(), 1);
        assert.equal(await page.locator("main[dir=rtl]").count(), 1);
        assert.equal(await page.locator("input[name=nationalCode]").count(), 0);
        await page.getByRole("heading", {name:"پرونده‌های تخصصی، ویدئو و تسویه"}).waitFor();
        const sub = await page.request.get(`${origin}/api/identity/assurance`);
        assert.equal(sub.status(),200);
        assert.match(sub.headers()["cache-control"], /no-store/);
        const scoped = await sub.json();
        assert.deepEqual(scoped.cases,[]);
        assert.equal(scoped.availability.video,false);
        assert.equal(scoped.availability.business,false);
        const size = await page.evaluate(() => ({ body: document.documentElement.scrollWidth, viewport: innerWidth }));
        assert.ok(size.body <= size.viewport + 1, JSON.stringify(size));
        await page.getByRole("button", { name: "به‌روزرسانی وضعیت" }).click();
        await status.waitFor();
        console.log(`${name}: Identity pilot rendered correctly at ${width}px with live providers disabled`);
      }
      assert.equal((await page.goto(`${origin}/identity-verification/review`))?.status(), 404);
      await context.addCookies([{url:origin,name:SESSION_COOKIE,value:staffToken,httpOnly:true,secure:true,sameSite:"Lax"}]);
      await page.setViewportSize({width:390,height:850});
      assert.equal((await page.goto(`${origin}/identity-verification/review`))?.status(),200);
      await page.getByRole("button",{name:`جزئیات ${caseId.slice(0,8)}`}).click();
      await page.getByText("تأیید مجدد فقط برای این عملیات").waitFor();
      assert.equal(await page.getByRole("heading",{name:"جزئیات پرونده"}).count(),0);
      await page.getByRole("button",{name:"انصراف"}).click();
      assert.equal(await page.getByRole("heading",{name:"جزئیات پرونده"}).count(),0);
      await page.getByRole("button",{name:"احراز مجدد برای مشاهدهٔ جزئیات"}).click();
      // The enrollment check consumed this time step; a single-use code must come
      // from the following step (the same rule the API enforces).
      await page.getByRole("textbox",{name:"کد امنیتی تازه"}).fill(await generate({secret,epoch:Math.floor(Date.now()/30_000)*30+30}));
      const failed: string[]=[];
      page.on("requestfailed",r=>{if(new URL(r.url()).pathname.startsWith("/api/")) failed.push(`${new URL(r.url()).pathname}: ${r.failure()?.errorText??"unknown"}`);});
      const verified=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/auth/stepup/totp/verify",{timeout:10_000});
      const read=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/identity/admin" && r.request().method()==="POST",{timeout:10_000});
      void read.catch(()=>undefined);
      await page.getByRole("button",{name:"تأیید با کد و انجام عملیات"}).click();
      const mfaResponse=await verified.catch(async ()=>{throw new Error(`Browser did not receive MFA response: ${JSON.stringify({failed,alerts:await page.getByRole("alert").allTextContents()})}`);});
      const requestHeaders=await mfaResponse.request().allHeaders();
      assert.equal(mfaResponse.status(),200,`Browser MFA origin=${requestHeaders.origin??"missing"}, site=${requestHeaders["sec-fetch-site"]??"missing"}, expected=${origin}`);
      const readResponse=await read;
      assert.equal(readResponse.status(),200,`Browser detail: ${readResponse.status()}`);
      await page.getByRole("heading",{name:"جزئیات پرونده"}).waitFor();
      assert.equal((await pool.query("SELECT count(*) n FROM identity_staff_access_logs WHERE actor_id=$1 AND case_id=$2 AND action='CASE_READ'",[staff,caseId])).rows[0].n,"1");
      console.log("Staff browser: cancel, fresh TOTP, scoped case detail and audit verified");
    } finally { await browser.close(); }
  } finally {
    proc.kill("SIGTERM");
    await new Promise<void>((resolve) => { if (proc.exitCode !== null || proc.signalCode !== null) resolve(); else proc.once("exit", () => resolve()); });
  }
} catch(error) {
  if (error instanceof Error) {
    const loc=error.stack?.match(/identity-browser\.mts:(\d+:\d+)/)?.[1]??"unknown";
    const statuses=error as Error & {actual?: unknown,expected?: unknown};
    const summary=[error.name,`fixture:${loc}`,typeof statuses.actual==="number" ? `actual:${statuses.actual}` : "",typeof statuses.expected==="number" ? `expected:${statuses.expected}` : ""].filter(Boolean).join(" ");
    console.error(`::error title=Identity browser fixture::${summary}`);
  }
  throw error;
} finally {
  edge.closeAllConnections();
  await new Promise<void>(resolve=>edge.close(()=>resolve()));
  await pool.end();
  const {pool:appPool}=await import("@/db");
  await appPool.end();
}
