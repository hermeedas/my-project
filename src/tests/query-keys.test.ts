import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/core/hooks/queries/keys";
import { apiQueryFn, apiMutate } from "@/core/hooks/queries/apiQuery";
import {
  toggleFavoriteId,
  useFavoritesQuery,
  useFavoriteMutation,
  useAllSpecialistsQuery,
} from "@/core/hooks/queries/favorites";
import {
  appendOptimisticMessage,
  removeOptimisticMessage,
  buildOptimisticMessage,
  useSendMessageMutation,
  useConversationsQuery,
} from "@/core/hooks/queries/chat";
import { useNotificationsQuery, useMarkAllNotificationsReadMutation } from "@/core/hooks/queries/notifications";
import { useRequestsQuery } from "@/core/hooks/queries/requests";
import { useOffersQuery } from "@/core/hooks/queries/offers";
import { usePaymentsQuery, usePaymentQuoteQuery } from "@/core/hooks/queries/payments";
import { useSpecialistSummaryQuery, useTopSpecialistsQuery } from "@/core/hooks/queries/dashboard";

// ─── KARIXO QUERY-KEY CONTRACT + OPTIMISTIC ROLLBACK SUITE (P6) ─────────────
// 1. The query-key factory is the single source of truth: keys must be
//    stable, unique per entity, and role-scoped where the endpoint is
//    role-dependent. Invalidation from one screen must hit the cache used by
//    every other screen (verified by source contract below).
// 2. apiQueryFn/apiMutate normalize the ApiResponse envelope (success → data,
//    failure → throw with message/status/code) — the shared queryFn contract.
// 3. The optimistic helpers (favorites toggle, chat append) — the exact pure
//    functions the mutations use in onMutate/onError — flip/roll back.
// 4. The mutation hooks are wired to the same keys the queries read, and the
//    money domain (payments) exposes NO mutation at all.
//
// React-hook rendering (renderHook) needs a component-testing renderer, which
// the plan defers to P7 (Vitest + testing-library). Until then the hooks are
// covered by: pure helper tests here + typecheck + the P4 E2E specs, which
// drive the real pages end-to-end in CI.

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, extra?: unknown) {
  if (ok) {
    passed++;
    console.log(`✅ ${name}`);
  } else {
    failed++;
    console.log(`❌ ${name}`, extra ?? "");
  }
}

// ── 1. Key contract ────────────────────────────────────────────────────────
check(
  "keys: entity prefixes are unique (no collisions)",
  JSON.stringify(queryKeys.conversations.all) !== JSON.stringify(queryKeys.notifications.all) &&
    JSON.stringify(queryKeys.conversations.all) !== JSON.stringify(queryKeys.offers.all) &&
    JSON.stringify(queryKeys.offers.all) !== JSON.stringify(queryKeys.favorites.all) &&
    JSON.stringify(queryKeys.favorites.all) !== JSON.stringify(queryKeys.payments.all) &&
    JSON.stringify(queryKeys.payments.all) !== JSON.stringify(queryKeys.requests.all("client"))
);

check(
  "keys: requests are role-scoped (client ≠ specialist cache)",
  JSON.stringify(queryKeys.requests.all("client")) !== JSON.stringify(queryKeys.requests.all("specialist"))
);

check(
  "keys: detail/quote keys are stable per id and distinct per entity",
  JSON.stringify(queryKeys.requests.detail("r1")) === JSON.stringify(queryKeys.requests.detail("r1")) &&
    JSON.stringify(queryKeys.conversations.messages("c1")) !== JSON.stringify(queryKeys.conversations.messages("c2")) &&
    JSON.stringify(queryKeys.payments.quote("r1")) !== JSON.stringify(queryKeys.payments.all)
);

check(
  "keys: literal keys never change across builds (string form)",
  JSON.stringify(queryKeys.conversations.all) === '["conversations"]' &&
    JSON.stringify(queryKeys.notifications.all) === '["notifications"]' &&
    JSON.stringify(queryKeys.favorites.all) === '["favorites"]' &&
    JSON.stringify(queryKeys.offers.all) === '["offers"]' &&
    JSON.stringify(queryKeys.payments.all) === '["payments"]'
);

check("chat list and thread cache keys differ across accounts",
  JSON.stringify(queryKeys.conversations.forUser("a")) !== JSON.stringify(queryKeys.conversations.forUser("b")) &&
  JSON.stringify(queryKeys.conversations.messages("thread", "a")) !== JSON.stringify(queryKeys.conversations.messages("thread", "b")));

// ── 2. apiQueryFn / apiMutate normalization (real fetch mocked) ────────────
async function withMockFetch(payload: unknown, ok = true) {
  const real = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify(payload), {
      status: ok ? 200 : 500,
      headers: { "Content-Type": "application/json" },
    })) as typeof fetch;
  return () => {
    globalThis.fetch = real;
  };
}

async function main() {
  console.log("\n🔑 Karixo Query-Keys Suite (P6)");
  console.log("==================================================");

  // apiQueryFn: success → data.
  const restore1 = await withMockFetch({ success: true, data: { requests: [{ id: "r1" }] } });
  const data = await apiQueryFn<{ requests: { id: string }[] }>("/api/requests");
  check("apiQueryFn returns data on success", data.requests[0].id === "r1");
  restore1();

  // apiQueryFn: failure → throws with message/status/code.
  const restore2 = await withMockFetch({ success: false, error: "FORBIDDEN", message: "ممنوع" }, false);
  let threw = false;
  try {
    await apiQueryFn("/api/requests");
  } catch (err) {
    threw = true;
    const e = err as Error & { status?: number; code?: string };
    check(
      "apiQueryFn throws with status+code on failure",
      e.status === 500 && e.code === "FORBIDDEN" && e.message.includes("ممنوع")
    );
  }
  check("apiQueryFn throws on !success", threw);
  restore2();

  // apiMutate: failure throws; success returns the envelope.
  const restore3 = await withMockFetch({ success: true, message: "انجام شد" });
  const envelope = await apiMutate("/api/x", { method: "POST", body: {} });
  check("apiMutate returns the envelope on success", envelope.success === true && envelope.message === "انجام شد");
  restore3();

  // Network failure → NETWORK_ERROR message.
  const restore4 = await withMockFetch(null, false);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new TypeError("Failed to fetch");
  }) as typeof fetch;
  let netThrew = false;
  try {
    await apiQueryFn("/api/x");
  } catch (err) {
    netThrew = (err as Error).message.startsWith("NETWORK_ERROR");
  }
  check("apiQueryFn normalizes network failures", netThrew);
  globalThis.fetch = realFetch;
  restore4();

  // ── 3. Optimistic helpers (pure) ─────────────────────────────────────────
  {
    const ids = ["a", "b"];
    const added = toggleFavoriteId(ids, "c", true);
    check("favorites: optimistic add appends the id", added.length === 3 && added.includes("c"));
    const removed = toggleFavoriteId(ids, "a", false);
    check("favorites: optimistic remove deletes the id", removed.length === 1 && !removed.includes("a"));
    const idempotentAdd = toggleFavoriteId(added, "c", true);
    check("favorites: optimistic add is idempotent", idempotentAdd.length === 3);

    const base = [{ id: "m1", senderId: "u1", content: "hi", createdAt: "", isRead: true }];
    const optimistic = buildOptimisticMessage({ conversationId: "c1", content: "سلام" }, "u2");
    const appended = appendOptimisticMessage(base, optimistic);
    check(
      "chat: optimistic message appended with tmp id",
      appended.length === 2 && appended[1].id.startsWith("tmp_") && appended[1].senderId === "u2"
    );
    const rolledBack = removeOptimisticMessage(appended, optimistic.id);
    check("chat: optimistic message removed on rollback", rolledBack.length === 1 && rolledBack[0].id === "m1");
  }

  // ── 4. Invalidation wiring: mutation hooks must target the SAME keys the
  //       queries read (so refetch after mutation refreshes every screen). ──
  const chatSrc = readFileSync(join(process.cwd(), "src/core/hooks/queries/chat.ts"), "utf8");
  check(
    "chat: send mutation invalidates conversations.all + messages key",
    chatSrc.includes("queryKeys.conversations.forUser") && chatSrc.includes("queryKeys.conversations.messages")
  );

  const notificationsSrc = readFileSync(join(process.cwd(), "src/core/hooks/queries/notifications.ts"), "utf8");
  check(
    "notifications: acknowledged reads update and invalidate the per-user cache",
    notificationsSrc.includes("queryKeys.notifications.all") &&
      /onSuccess:[\s\S]*?setQueryData/.test(notificationsSrc) &&
      /onSettled:[\s\S]*?invalidateQueries/.test(notificationsSrc) &&
      notificationsSrc.includes("X-Karixo-Expected-User")
  );

  const offersSrc = readFileSync(join(process.cwd(), "src/core/hooks/queries/offers.ts"), "utf8");
  check(
    "offers: cancel mutation invalidates the offers key",
    offersSrc.includes("queryKeys.offers.all") && offersSrc.includes("invalidateQueries")
  );

  // ── 5. Money safety ──────────────────────────────────────────────────────
  const paymentsHooks = readFileSync(join(process.cwd(), "src/core/hooks/queries/payments.ts"), "utf8");
  check(
    "money safety: payments hooks module has no useMutation (read-only cache)",
    !paymentsHooks.includes("useMutation")
  );

  const providerSrc = readFileSync(join(process.cwd(), "src/app/providers.tsx"), "utf8");
  check(
    "provider: staleTime 30 s / retry 1 / no window-focus refetch (bounded staleness)",
    providerSrc.includes("staleTime: 30_000") &&
      providerSrc.includes("retry: 1") &&
      providerSrc.includes("refetchOnWindowFocus: false")
  );
  const layoutSrc = readFileSync(join(process.cwd(), "src/app/layout.tsx"), "utf8");
  check("root provider wraps the page and the navigation badges", /<Providers>\s*\{children\}\s*<BottomNav\s*\/>\s*<\/Providers>/.test(layoutSrc));

  // ── 6. Every hook maps its endpoint to the shared key factory (source
  //       contract: no page should build ad-hoc keys). ─────────────────────
  const pages = [
    "src/app/notifications/page.tsx",
    "src/app/client/favorites/page.tsx",
    "src/app/specialist/offers/page.tsx",
    "src/app/client/payments/page.tsx",
    "src/app/client/payment/page.tsx",
    "src/app/client/dashboard/page.tsx",
    "src/app/specialist/dashboard/page.tsx",
    "src/app/chat/page.tsx",
  ];
  let allWired = true;
  for (const page of pages) {
    const src = readFileSync(join(process.cwd(), page), "utf8");
    if (!src.includes("use") || !src.includes("@/core/hooks/queries/")) {
      allWired = false;
      console.log(`   missing query hook wiring: ${page}`);
    }
  }
  check("all converted pages import the shared query hooks", allWired);

  // Hooks are exported and typed (import side-effect check).
  check(
    "hooks module exports exist",
    typeof useFavoritesQuery === "function" &&
      typeof useFavoriteMutation === "function" &&
      typeof useAllSpecialistsQuery === "function" &&
      typeof useSendMessageMutation === "function" &&
      typeof useConversationsQuery === "function" &&
      typeof useNotificationsQuery === "function" &&
      typeof useMarkAllNotificationsReadMutation === "function" &&
      typeof useRequestsQuery === "function" &&
      typeof useOffersQuery === "function" &&
      typeof usePaymentsQuery === "function" &&
      typeof usePaymentQuoteQuery === "function" &&
      typeof useSpecialistSummaryQuery === "function" &&
      typeof useTopSpecialistsQuery === "function"
  );

  // QueryClient importable in the test environment (dependency contract).
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.favorites.all, { specialistIds: ["a"] });
  check(
    "QueryClient cache round-trip works in Node",
    JSON.stringify(client.getQueryData(queryKeys.favorites.all)) === '{"specialistIds":["a"]}'
  );
  client.clear();

  console.log("==================================================");
  console.log(`📊 نتایج کوئری‌کی: ${passed} موفق، ${failed} ناموفق از ${passed + failed} تست`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
