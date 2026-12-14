-- RESTRICT prevents removal of any dependent objects outside these two tables.
DROP TABLE IF EXISTS public.admin_audit_logs, public.admin_devices RESTRICT;
