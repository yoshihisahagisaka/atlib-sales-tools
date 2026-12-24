\set ON_ERROR_STOP on
-- Exact owner-approved P2b role only. No credential, secret or other DDL.
-- Run only after the operator checks all preconditions in the approval record.
-- A fresh role remains NOLOGIN until separate credential and isolation checks
-- in the SAME approved execution sequence are successful.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '15s';
DO $guard$
BEGIN
 IF current_database() <> 'sales_tools' OR current_user <> 'postgres'
    OR session_user <> 'postgres' OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
    OR current_setting('transaction_read_only') <> 'off'
    OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolcanlogin AND rolcreaterole)
 THEN RAISE EXCEPTION 'P2B_ADMIN_IDENTITY'; END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sales_tools_assessment_runtime')
 THEN RAISE EXCEPTION 'P2B_ROLE_EXISTS'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sales_tools_migration')
 THEN RAISE EXCEPTION 'P2B_MIGRATION_ROLE_MISSING'; END IF;
 -- Exact P2a Ledger 40 is verified immediately before this transaction by
 -- sales_tools_migration. The postgres Cloud SQL administrator intentionally
 -- has no SELECT grant on the application-owned ledger.
END
$guard$;
CREATE ROLE sales_tools_assessment_runtime
 WITH NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE
 NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 1 PASSWORD NULL;
DO $guard$
DECLARE
 target_oid oid;
 approved_pgcrypto_signatures constant text[] := ARRAY[
  'public.armor(bytea)','public.armor(bytea,text[],text[])','public.crypt(text,text)','public.dearmor(text)',
  'public.decrypt(bytea,bytea,text)','public.decrypt_iv(bytea,bytea,bytea,text)','public.digest(bytea,text)','public.digest(text,text)',
  'public.encrypt(bytea,bytea,text)','public.encrypt_iv(bytea,bytea,bytea,text)','public.gen_random_bytes(integer)','public.gen_random_uuid()',
  'public.gen_salt(text)','public.gen_salt(text,integer)','public.hmac(bytea,bytea,text)','public.hmac(text,text,text)',
  'public.pgp_armor_headers(text)','public.pgp_key_id(bytea)',
  'public.pgp_pub_decrypt(bytea,bytea)','public.pgp_pub_decrypt(bytea,bytea,text)','public.pgp_pub_decrypt(bytea,bytea,text,text)',
  'public.pgp_pub_decrypt_bytea(bytea,bytea)','public.pgp_pub_decrypt_bytea(bytea,bytea,text)','public.pgp_pub_decrypt_bytea(bytea,bytea,text,text)',
  'public.pgp_pub_encrypt(text,bytea)','public.pgp_pub_encrypt(text,bytea,text)',
  'public.pgp_pub_encrypt_bytea(bytea,bytea)','public.pgp_pub_encrypt_bytea(bytea,bytea,text)',
  'public.pgp_sym_decrypt(bytea,text)','public.pgp_sym_decrypt(bytea,text,text)',
  'public.pgp_sym_decrypt_bytea(bytea,text)','public.pgp_sym_decrypt_bytea(bytea,text,text)',
  'public.pgp_sym_encrypt(text,text)','public.pgp_sym_encrypt(text,text,text)',
  'public.pgp_sym_encrypt_bytea(bytea,text)','public.pgp_sym_encrypt_bytea(bytea,text,text)'
 ];
BEGIN
 SELECT oid INTO STRICT target_oid FROM pg_roles WHERE rolname='sales_tools_assessment_runtime'
 AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole
 AND NOT rolreplication AND NOT rolbypassrls AND rolinherit AND rolconnlimit=1;
 IF EXISTS (SELECT 1 FROM pg_auth_members WHERE member=target_oid)
 THEN RAISE EXCEPTION 'P2B_OUTBOUND_MEMBERSHIP'; END IF;
 IF EXISTS (
   SELECT 1 FROM pg_auth_members m JOIN pg_roles member ON member.oid=m.member
   WHERE m.roleid=target_oid AND NOT (member.rolname='postgres' AND m.admin_option AND NOT m.inherit_option AND NOT m.set_option)
 ) THEN RAISE EXCEPTION 'P2B_UNEXPECTED_INBOUND_MEMBERSHIP'; END IF;
 IF NOT has_database_privilege(target_oid,current_database(),'CONNECT')
    OR has_database_privilege(target_oid,current_database(),'CREATE')
    OR NOT has_schema_privilege(target_oid,'public','USAGE')
    OR has_schema_privilege(target_oid,'public','CREATE')
 THEN RAISE EXCEPTION 'P2B_TARGET_DATABASE_OR_SCHEMA_ACL'; END IF;
 -- No login in another connectable application DB via PUBLIC or another grant.
 -- Google-managed/system-maintenance DBs are assessed independently before enabling LOGIN.
 IF EXISTS (SELECT 1 FROM pg_database d WHERE d.datallowconn
   AND d.datname NOT IN ('sales_tools','cloudsqladmin','postgres','template0','template1')
   AND (has_database_privilege(target_oid,d.oid,'CONNECT') OR has_database_privilege(target_oid,d.oid,'TEMP') OR has_database_privilege(target_oid,d.oid,'CREATE')))
 THEN RAISE EXCEPTION 'P2B_OTHER_DATABASE_EFFECTIVE_ACL'; END IF;
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
   AND n.nspname NOT LIKE 'pg_temp%' AND c.relkind IN ('r','p','v','m','f')
   AND has_table_privilege(target_oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))
 THEN RAISE EXCEPTION 'P2B_PREMIGRATION_TABLE_ACCESS'; END IF;
 IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
   AND n.nspname NOT LIKE 'pg_temp%'
   AND CASE WHEN c.relkind='S' THEN has_sequence_privilege(target_oid,c.oid,'USAGE,SELECT,UPDATE') ELSE false END)
 THEN RAISE EXCEPTION 'P2B_PREMIGRATION_SEQUENCE_ACCESS'; END IF;
 IF (SELECT count(*) FROM pg_proc p
     JOIN pg_namespace n ON n.oid=p.pronamespace
     JOIN pg_depend d ON d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'
     JOIN pg_extension e ON e.oid=d.refobjid AND e.extname='pgcrypto'
     JOIN pg_roles owner_role ON owner_role.oid=p.proowner
     JOIN pg_language l ON l.oid=p.prolang
     WHERE (CASE WHEN strpos(p.oid::regprocedure::text,'.')>0 THEN p.oid::regprocedure::text
                 ELSE n.nspname||'.'||p.oid::regprocedure::text END)=ANY(approved_pgcrypto_signatures)
       AND e.extversion='1.3' AND owner_role.rolname='sales_tools_app' AND p.prokind='f' AND l.lanname='c'
       AND NOT p.prosecdef AND p.proconfig IS NULL AND p.probin='$libdir/pgcrypto' AND p.proacl IS NULL) <> 36
 THEN RAISE EXCEPTION 'P2B_PGCRYPTO_ALLOWLIST_MISMATCH'; END IF;
 IF EXISTS (SELECT 1 FROM pg_proc p
   JOIN pg_namespace n ON n.oid=p.pronamespace
   LEFT JOIN pg_depend d ON d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e'
   LEFT JOIN pg_extension e ON e.oid=d.refobjid
   LEFT JOIN pg_roles owner_role ON owner_role.oid=p.proowner
   LEFT JOIN pg_language l ON l.oid=p.prolang
   WHERE n.nspname NOT IN ('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_toast%'
   AND n.nspname NOT LIKE 'pg_temp%' AND has_function_privilege(target_oid,p.oid,'EXECUTE')
   AND NOT ((CASE WHEN strpos(p.oid::regprocedure::text,'.')>0 THEN p.oid::regprocedure::text
                  ELSE n.nspname||'.'||p.oid::regprocedure::text END)=ANY(approved_pgcrypto_signatures)
     AND e.extname='pgcrypto' AND e.extversion='1.3' AND owner_role.rolname='sales_tools_app' AND p.prokind='f'
     AND l.lanname='c' AND NOT p.prosecdef AND p.proconfig IS NULL AND p.probin='$libdir/pgcrypto' AND p.proacl IS NULL))
 THEN RAISE EXCEPTION 'P2B_PREMIGRATION_FUNCTION_ACCESS'; END IF;
END
$guard$;
SELECT rolname,rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolreplication,
       rolbypassrls,rolinherit,rolconnlimit
FROM pg_roles WHERE rolname='sales_tools_assessment_runtime';
SELECT member.rolname AS member,grantor.rolname AS grantor,m.admin_option,m.inherit_option,m.set_option
FROM pg_auth_members m JOIN pg_roles target ON target.oid=m.roleid
JOIN pg_roles member ON member.oid=m.member JOIN pg_roles grantor ON grantor.oid=m.grantor
WHERE target.rolname='sales_tools_assessment_runtime';
COMMIT;
\echo P2B_ROLE_CREATED_NOLOGIN_ONLY
