-- Candidate only. Assign a number only after the Production ledger read-only gate.
BEGIN;
ALTER TABLE marketing_initiative DROP CONSTRAINT marketing_initiative_service_key_check;
ALTER TABLE marketing_initiative ADD CONSTRAINT marketing_initiative_service_key_check
  CHECK (service_key IN ('IT_KAIZEN','BUSINESS_WEB','SECUMIE_WEB','SECUMIE_INSIGHT'));
COMMIT;
