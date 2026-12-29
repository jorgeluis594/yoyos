\ir create-role.sql
BEGIN;
DO $$
BEGIN
  IF pg_has_role('core_app', current_user, 'member') THEN
    RAISE EXCEPTION 'core_app must not belong to the migration role';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relnamespace IN ('public'::regnamespace, 'pgboss'::regnamespace) AND relowner = 'core_app'::regrole) THEN
    RAISE EXCEPTION 'core_app must not own application tables';
  END IF;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM core_app;
REVOKE ALL ON SCHEMA public FROM core_app;
REVOKE ALL ON DATABASE :"dbname" FROM core_app;
GRANT CONNECT ON DATABASE :"dbname" TO core_app;
GRANT USAGE ON SCHEMA public TO core_app;
-- Application tables share DML permissions; Prisma's migration history stays private.
-- System catalogs (Courier, DeliveryAgency) are maintained outside the app: read-only. So is BusinessFeature, switched by an operator command.
-- Stock movements and adjustments are immutable: insert-only, never UPDATE or DELETE (a deleted variant removes its movements by cascade).
SELECT format('GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE %I.%I TO core_app', schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('_prisma_migrations', 'Courier', 'DeliveryAgency', 'BusinessFeature', 'StockMovement', 'StockAdjustment') \gexec
SELECT format('GRANT SELECT, INSERT ON TABLE %I.%I TO core_app', schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('StockMovement', 'StockAdjustment') \gexec
SELECT format('GRANT SELECT ON TABLE %I.%I TO core_app', schemaname, tablename)
FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('Courier', 'DeliveryAgency', 'BusinessFeature') \gexec
-- Views are not in pg_tables. This one reads as its caller (security_invoker), so the tenant policies still apply.
SELECT 'GRANT SELECT ON TABLE public."BranchStockWarehouse" TO core_app' WHERE to_regclass('public."BranchStockWarehouse"') IS NOT NULL \gexec
-- The purge of a deleted business: the list of the marked companies and the only deletion of the three tables above.
SELECT format('GRANT EXECUTE ON FUNCTION %s TO core_app', f) FROM unnest(ARRAY['public.list_companies_marked_for_deletion()', 'public.delete_marked_company_records(uuid, integer)']) AS f
WHERE to_regprocedure(f) IS NOT NULL \gexec
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO core_app;
-- Functions require explicit grants, especially those using SECURITY DEFINER.
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
-- pgcrypto seals the sender names of read payments (the wallet payment migrations grant it too); the database may not have it yet.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') THEN
    GRANT EXECUTE ON FUNCTION pgp_sym_encrypt(text, text), pgp_sym_encrypt(text, text, text), pgp_sym_decrypt(bytea, text), pgp_sym_decrypt(bytea, text, text) TO core_app;
  END IF;
END $$;
GRANT USAGE ON SCHEMA pgboss TO core_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA pgboss TO core_app;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA pgboss TO core_app;
COMMIT;
