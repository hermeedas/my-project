export const dynamic = "force-dynamic";

/** Process liveness only. Database outages must not trigger restart loops. */
export function GET() {
  return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
}
