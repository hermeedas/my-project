// ─── SESSION COOKIE NAME ───────────────────────────────────────────────────
// Deliberately dependency-free.
//
// `src/proxy.ts` needs the cookie name, but it must NOT reach the database
// layer. Importing this constant from `session-manager` pulled in `@/db` and
// therefore `pg`, which Turbopack treats as an async external. That turned the
// whole proxy module graph into a Turbopack *async module*, whose exports are
// published on a later microtask. Serverless Node-middleware wrappers load the
// entry synchronously (`require(...).default || mod`), so it saw `{}` instead
// of a function and crashed at runtime with "nextHandler is not a function".
//
// Keep this file free of imports so the proxy bundle stays synchronous.
export const SESSION_COOKIE = "karixo_session";
