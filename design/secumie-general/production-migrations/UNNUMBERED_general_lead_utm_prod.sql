-- Candidate only. Preserve the dedicated SECU:MIE database and roles.
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='10s';
ALTER TABLE secumie_general.lead ADD COLUMN utm_source text,ADD COLUMN utm_medium text,ADD COLUMN utm_campaign text,ADD COLUMN utm_content text,ADD COLUMN utm_term text;
ALTER TABLE secumie_general.lead ADD CONSTRAINT lead_utm_values CHECK (
 (utm_source IS NULL OR (length(btrim(utm_source)) BETWEEN 1 AND 200)) AND
 (utm_medium IS NULL OR (length(btrim(utm_medium)) BETWEEN 1 AND 200)) AND
 (utm_campaign IS NULL OR (length(btrim(utm_campaign)) BETWEEN 1 AND 200)) AND
 (utm_content IS NULL OR (length(btrim(utm_content)) BETWEEN 1 AND 200)) AND
 (utm_term IS NULL OR (length(btrim(utm_term)) BETWEEN 1 AND 200)));
GRANT INSERT(utm_source,utm_medium,utm_campaign,utm_content,utm_term) ON secumie_general.lead TO secumie_general_writer_prod;
GRANT SELECT(utm_source,utm_medium,utm_campaign,utm_content,utm_term) ON secumie_general.lead TO secumie_general_staff_prod;
CREATE INDEX lead_kind_utm_idx ON secumie_general.lead(kind,utm_source,utm_medium,utm_campaign,utm_content,utm_term) WHERE NOT is_test;
