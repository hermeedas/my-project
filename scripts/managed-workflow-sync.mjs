// This module never opens a DB connection. In managed mode all queries run on
// the migration's own advisory-lock session, so no orphan writer can outlive it.
const profilesCte = `WITH profile AS (
  SELECT * FROM jsonb_to_recordset($1::jsonb) AS profile(
    slug text, "serviceCategory" public.booking_service_category, "bookingMode" public.booking_mode,
    "bookingType" public.booking_type, "allowedBookingModes" public.booking_mode[], "supportsDeposit" boolean
  )
)`;
const finalMode = `CASE WHEN c.booking_mode = ANY(p."allowedBookingModes") THEN c.booking_mode ELSE p."bookingMode" END`;
const finalType = `CASE (${finalMode}) WHEN 'direct_booking' THEN 'direct'::public.booking_type
  WHEN 'disabled' THEN 'no_booking'::public.booking_type ELSE 'approval_required'::public.booking_type END`;
const needsUpdate = `(c.service_category, c.booking_mode, c.booking_type)
  IS DISTINCT FROM (p."serviceCategory", (${finalMode}), (${finalType}))`;
const missing = `ss.is_active AND NOT EXISTS (
  SELECT 1 FROM public.service_booking_configs c WHERE c.specialist_id = ss.specialist_id AND c.service_id = ss.service_id
)`;

export async function inspectManagedWorkflow(client, profiles) {
  const { rows: [result] } = await client.query(`${profilesCte}
    SELECT
      (SELECT count(*)::int FROM public.service_booking_configs c JOIN public.services s ON s.id=c.service_id
        JOIN profile p USING (slug) WHERE ${needsUpdate}) AS "needsUpdate",
      (SELECT count(*)::int FROM public.specialist_services ss JOIN public.services s ON s.id=ss.service_id
        JOIN profile p USING (slug) WHERE ${missing}) AS "needsInsert",
      (SELECT count(*)::int FROM public.specialist_services ss JOIN public.services s ON s.id=ss.service_id
        WHERE ss.is_active AND NOT EXISTS (SELECT 1 FROM profile p WHERE p.slug=s.slug)) AS "unclassifiedClaims"
  `, [JSON.stringify(profiles)]);
  return result;
}

export async function reconcileManagedWorkflow(client, profiles) {
  const input = [JSON.stringify(profiles)];
  await client.query("BEGIN");
  try {
    await client.query("SET LOCAL lock_timeout = '5s'");
    await client.query("SET LOCAL statement_timeout = '45s'");
    // SQL derives from the current row, not an earlier JS snapshot. Do not
    // change existing deposit choices (including intentional false/zero).
    const updated = await client.query(`${profilesCte}
      UPDATE public.service_booking_configs c
      SET service_category = p."serviceCategory", booking_mode = (${finalMode}), booking_type = (${finalType}), updated_at = now()
      FROM public.services s JOIN profile p USING (slug)
      WHERE c.service_id = s.id AND ${needsUpdate}
    `, input);
    const inserted = await client.query(`${profilesCte}
      INSERT INTO public.service_booking_configs
        (specialist_id, service_id, service_category, booking_mode, booking_type, is_deposit_required, deposit_percentage)
      SELECT ss.specialist_id, ss.service_id, p."serviceCategory", p."bookingMode", p."bookingType",
             p."supportsDeposit", CASE WHEN p."supportsDeposit" THEN 30 ELSE 0 END
      FROM public.specialist_services ss JOIN public.services s ON s.id=ss.service_id JOIN profile p USING (slug)
      WHERE ${missing} FOR SHARE OF ss
      ON CONFLICT (specialist_id, service_id) DO NOTHING
    `, input);
    const remaining = await inspectManagedWorkflow(client, profiles);
    if (remaining.needsUpdate || remaining.needsInsert) throw new Error("Workflow still needs reconciliation; freeze writers and review");
    await client.query("COMMIT");
    return { updated: updated.rowCount, inserted: inserted.rowCount, unclassifiedClaims: remaining.unclassifiedClaims };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}
