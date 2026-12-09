-- Booking transitions are applied by a compare-and-swap UPDATE. Since 0093 the
-- runtime role may no longer read the booking's payment columns, so that
-- statement cannot compare them. A payment write that commits while the
-- transition statement waits for the row lock would then slip through: the
-- booking could be cancelled after it was paid.
--
-- The route therefore re-reads the money state from the row it just locked,
-- before its transaction commits, and rolls the whole unit back when anything
-- payment-bearing appeared. SECURITY DEFINER is required because the caller has
-- no column privilege on those fields; only a boolean leaves the function.
CREATE OR REPLACE FUNCTION public.karixo_rls_booking_payment_dirty(p_booking_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $function$
  SELECT coalesce((
    SELECT b.is_paid OR b.deposit_paid
      OR b.payment_id IS NOT NULL OR b.transaction_id IS NOT NULL OR b.escrow_id IS NOT NULL
      OR b.request_id IS NOT NULL OR b.offer_id IS NOT NULL
    FROM public.bookings b WHERE b.id = p_booking_id
  ), true)
$function$;--> statement-breakpoint
REVOKE ALL ON FUNCTION public.karixo_rls_booking_payment_dirty(text) FROM PUBLIC,authenticated;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_dirty(text) TO karixo_runtime;--> statement-breakpoint
DO $booking_payment_dirty_backend$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname='karixo_backend_api') THEN
    GRANT EXECUTE ON FUNCTION public.karixo_rls_booking_payment_dirty(text) TO karixo_backend_api;
  END IF;
END
$booking_payment_dirty_backend$;
