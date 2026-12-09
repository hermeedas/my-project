import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import test from "node:test";
import { NextRequest } from "next/server";

const socket = process.env.KARIXO_DISPOSABLE_TEST_SOCKET;
const database = "karixo_report_access_suite";

test("report APIs enforce cross-role access and disclose PII only on authorized detail", { skip: !socket, timeout: 20_000 }, async () => {
  assert.ok(socket && /^\/tmp\/karixo-pg\.[A-Za-z0-9]+\/sock$/.test(socket));
  assert.equal(realpathSync(socket), socket);
  assert.equal(statSync(socket).uid, process.getuid?.());
  assert.equal(statSync(socket).mode & 0o077, 0);
  assert.ok(statSync(`${socket}/.s.PGSQL.5432`).isSocket());
  assert.equal(process.env.DATABASE_URL, undefined);
  process.env.DATABASE_URL = `postgresql://karixo_test@localhost/${database}?host=${encodeURIComponent(socket)}`;
  process.env.DATABASE_SSL = "false";

  const [{ db, pool }, schema, sessions, reportList, reportDetail] = await Promise.all([
    import("../../src/db"),
    import("../../src/db/schema"),
    import("../../src/app/api/_lib/session-manager"),
    import("../../src/app/api/admin/reports/route"),
    import("../../src/app/api/admin/reports/[id]/route"),
  ]);
  const ids = {
    client: `report_client_${randomUUID()}`,
    target: `report_target_${randomUUID()}`,
    moderator: `report_moderator_${randomUUID()}`,
    support: `report_support_${randomUUID()}`,
    finance: `report_finance_${randomUUID()}`,
    admin: `report_admin_${randomUUID()}`,
  };
  const reportId = randomUUID();
  const userIds = Object.values(ids);
  const phones = new Map(userIds.map((id, i) => [id, `+3706${String(Date.now()).slice(-7)}${i}`]));
  const tokens = new Map<string, string>();

  try {
    const { rows: [identity] } = await pool.query(`SELECT current_database() AS db, current_user AS role,
      inet_server_addr() IS NULL AS unix, (SELECT count(*)::int FROM users) AS users`);
    assert.deepEqual(identity, { db: database, role: "karixo_test", unix: true, users: 0 });

    await db.insert(schema.users).values([
      { id: ids.client, phone: phones.get(ids.client)!, role: "client", firstName: "Reporter", lastName: "Fixture" },
      { id: ids.target, phone: phones.get(ids.target)!, role: "client", firstName: "Reported", lastName: "Fixture" },
      { id: ids.moderator, phone: phones.get(ids.moderator)!, role: "moderator", firstName: "Moderation", lastName: "Fixture" },
      { id: ids.support, phone: phones.get(ids.support)!, role: "support_agent", firstName: "Support", lastName: "Fixture" },
      { id: ids.finance, phone: phones.get(ids.finance)!, role: "financial_manager", firstName: "Finance", lastName: "Fixture" },
      { id: ids.admin, phone: phones.get(ids.admin)!, role: "admin", firstName: "Admin", lastName: "Fixture" },
    ]);
    await db.insert(schema.reports).values({
      id: reportId,
      reporterId: ids.client,
      entityType: "user",
      entityId: ids.target,
      reportedUserId: ids.target,
      category: "other",
      description: "cross-user report fixture",
      evidence: ["private-evidence-fixture"],
    });
    for (const userId of [ids.moderator, ids.support, ids.finance, ids.admin, ids.client]) {
      tokens.set(userId, (await sessions.createSession({ userId })).token);
    }

    const request = (token?: string, method = "GET", body?: unknown) => new NextRequest("https://fixture.invalid/api/admin/reports", {
      method,
      headers: {
        ...(token ? { cookie: `karixo_session=${token}` } : {}),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const listAs = (userId: string) => reportList.GET(request(tokens.get(userId)));
    const detailAs = (userId: string) => reportDetail.GET(request(tokens.get(userId)), { params: Promise.resolve({ id: reportId }) });
    const actionAs = (userId: string) => reportDetail.POST(request(tokens.get(userId), "POST", { action: "resolve" }), { params: Promise.resolve({ id: reportId }) });

    assert.equal((await reportList.GET(request())).status, 401, "anonymous callers cannot read the report queue");
    for (const userId of [ids.client, ids.support, ids.finance]) {
      assert.equal((await listAs(userId)).status, 403, `${userId.split("_")[1]} cannot read cross-user reports`);
      assert.equal((await detailAs(userId)).status, 403, "ineligible roles cannot use a known report IDOR target");
      assert.equal((await actionAs(userId)).status, 403, "ineligible roles cannot mutate report state");
    }

    const moderatorList = await listAs(ids.moderator);
    assert.equal(moderatorList.status, 200);
    const listBody = await moderatorList.json();
    assert.equal(listBody.data.length, 1);
    assert.equal(listBody.data[0].id, reportId);
    assert.equal(listBody.data[0].reporterPhone, undefined);
    assert.equal(listBody.data[0].evidence, undefined);
    assert.equal(listBody.data[0].reviewNote, undefined);

    const moderatorDetail = await detailAs(ids.moderator);
    assert.equal(moderatorDetail.status, 200);
    const detailBody = await moderatorDetail.json();
    assert.equal(detailBody.data.reporterPhone, phones.get(ids.client));
    assert.equal(detailBody.data.reportedUserPhone, phones.get(ids.target));
    assert.deepEqual(detailBody.data.evidence, ["private-evidence-fixture"]);

    const adminList = await listAs(ids.admin);
    assert.equal(adminList.status, 200, "platform administrators retain the wildcard-backed route access");
    assert.equal((await detailAs(ids.admin)).status, 200);
    const unknown = await reportDetail.GET(request(tokens.get(ids.moderator)), { params: Promise.resolve({ id: randomUUID() }) });
    assert.equal(unknown.status, 404, "a valid but unrelated ID does not disclose a different row");
  } finally {
    await db.delete(schema.reports).where((await import("drizzle-orm")).eq(schema.reports.id, reportId)).catch(() => {});
    await db.delete(schema.sessions).where((await import("drizzle-orm")).inArray(schema.sessions.userId, userIds)).catch(() => {});
    await db.delete(schema.users).where((await import("drizzle-orm")).inArray(schema.users.id, userIds)).catch(() => {});
    await pool.end().catch(() => {});
  }
});
