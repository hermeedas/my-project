-- KARIXO Migration 0061: index coverage declared in src/db/schema.ts but
-- missing from the migrated schema (fresh deploys).
--
-- A plain CREATE INDEX can block writes to each table during its build. For a
-- populated target, an operator must assess table size/locks and, where needed,
-- build these exact indexes CONCURRENTLY outside a transaction before applying
-- this migration. Check both definition and valid/ready/live state; IF NOT
-- EXISTS alone only checks the name. The regular form below remains compatible
-- with migration tools that wrap files in transactions. scripts/migrate.mjs
-- itself executes the statements separately. No index is dropped or replaced.

-- Reject pre-existing name collisions before starting any index build.
DO $$
DECLARE
  item record;
  actual_definition text;
  usable boolean;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('idx_settlements_approved_by', 'CREATE INDEX idx_settlements_approved_by ON public.settlements USING btree (approved_by)'),
    ('idx_slot_reservations_specialist_id', 'CREATE INDEX idx_slot_reservations_specialist_id ON public.slot_reservations USING btree (specialist_id)'),
    ('idx_bookings_user_id', 'CREATE INDEX idx_bookings_user_id ON public.bookings USING btree (user_id)')
  ) AS expected(name, definition)
  LOOP
    SELECT pg_get_indexdef(i.indexrelid), i.indisvalid AND i.indisready AND i.indislive
      INTO actual_definition, usable
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
      WHERE n.nspname = 'public' AND c.relname = item.name;
    IF FOUND AND (usable IS DISTINCT FROM true OR actual_definition IS DISTINCT FROM item.definition) THEN
      RAISE EXCEPTION '0061 index name has an invalid or conflicting definition: %', item.name;
    END IF;
  END LOOP;
END;
$$;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_settlements_approved_by" ON public."settlements" USING btree ("approved_by");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_slot_reservations_specialist_id" ON public."slot_reservations" USING btree ("specialist_id");
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "idx_bookings_user_id" ON public."bookings" USING btree ("user_id");
--> statement-breakpoint

-- Verify the resulting catalog rather than treating a same-named object as proof.
DO $$
DECLARE
  item record;
  actual_definition text;
  usable boolean;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('idx_settlements_approved_by', 'CREATE INDEX idx_settlements_approved_by ON public.settlements USING btree (approved_by)'),
    ('idx_slot_reservations_specialist_id', 'CREATE INDEX idx_slot_reservations_specialist_id ON public.slot_reservations USING btree (specialist_id)'),
    ('idx_bookings_user_id', 'CREATE INDEX idx_bookings_user_id ON public.bookings USING btree (user_id)')
  ) AS expected(name, definition)
  LOOP
    SELECT pg_get_indexdef(i.indexrelid), i.indisvalid AND i.indisready AND i.indislive
      INTO actual_definition, usable
      FROM pg_catalog.pg_class c
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      LEFT JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
      WHERE n.nspname = 'public' AND c.relname = item.name;
    IF NOT FOUND OR usable IS DISTINCT FROM true OR actual_definition IS DISTINCT FROM item.definition THEN
      RAISE EXCEPTION '0061 index missing, invalid or conflicting: %', item.name;
    END IF;
  END LOOP;
END;
$$;
