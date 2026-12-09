-- Managed target identity is database-owned metadata, not a service-side guess.
-- The runtime, worker and maintenance processes can verify this marker, but only
-- the migration owner may enroll or change it. Enrollment itself is a separate,
-- explicitly confirmed operator action after this schema has been migrated.
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS karixo_ops AUTHORIZATION CURRENT_USER;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_namespace n
    JOIN pg_roles r ON r.oid = n.nspowner
    WHERE n.nspname = 'karixo_ops' AND r.rolname = current_user
  ) THEN
    RAISE EXCEPTION 'MANAGED_TARGET_SCHEMA_OWNER_MISMATCH';
  END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON SCHEMA karixo_ops FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA karixo_ops TO karixo_runtime;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS karixo_ops.managed_target (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  target_id uuid NOT NULL,
  database_oid oid NOT NULL
);--> statement-breakpoint
-- An earlier operator may have provisioned this relation outside the journal.
-- Accept only the exact least-privilege contract; never bless a look-alike table
-- with a weaker owner, shape, uniqueness rule or singleton constraint.
DO $$
DECLARE
  marker_oid oid;
  singleton_att smallint;
  owner_oid oid;
BEGIN
  SELECT c.oid, c.relowner INTO marker_oid, owner_oid
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'karixo_ops' AND c.relname = 'managed_target' AND c.relkind = 'r';
  IF marker_oid IS NULL OR owner_oid <> (SELECT oid FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'MANAGED_TARGET_TABLE_OWNER_OR_KIND_MISMATCH';
  END IF;

  SELECT attnum INTO singleton_att FROM pg_attribute
  WHERE attrelid = marker_oid AND attname = 'singleton' AND NOT attisdropped;
  IF singleton_att IS NULL
     OR (SELECT count(*) FROM pg_attribute WHERE attrelid = marker_oid AND attnum > 0 AND NOT attisdropped) <> 3
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = marker_oid AND attname = 'singleton' AND atttypid = 'boolean'::regtype AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = marker_oid AND attname = 'target_id' AND atttypid = 'uuid'::regtype AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = marker_oid AND attname = 'database_oid' AND atttypid = 'oid'::regtype AND attnotnull AND NOT attisdropped)
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = marker_oid AND contype = 'p' AND conkey = ARRAY[singleton_att]::smallint[])
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = marker_oid AND contype = 'c' AND pg_get_constraintdef(oid, true) = 'CHECK (singleton)')
     OR NOT EXISTS (SELECT 1 FROM pg_attrdef d WHERE d.adrelid = marker_oid AND d.adnum = singleton_att AND pg_get_expr(d.adbin, d.adrelid) = 'true') THEN
    RAISE EXCEPTION 'MANAGED_TARGET_TABLE_CONTRACT_MISMATCH';
  END IF;
END $$;--> statement-breakpoint
REVOKE ALL ON TABLE karixo_ops.managed_target FROM PUBLIC;--> statement-breakpoint
GRANT SELECT (singleton, target_id, database_oid) ON TABLE karixo_ops.managed_target TO karixo_runtime;
