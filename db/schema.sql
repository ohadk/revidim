-- Revidim migration schema. Every table keeps `raw jsonb` = the original DBF row, so nothing is lost.
-- The importer truncates and reloads everything (Revidim is still live; re-run to re-sync).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------- lookups ----------
CREATE TABLE IF NOT EXISTS companies (
  code          int PRIMARY KEY,
  name          text NOT NULL,
  is_elementary boolean,
  is_life       boolean,
  is_quote      boolean NOT NULL DEFAULT false,   -- code 99 = "הצעת מחיר"
  raw           jsonb
);

CREATE TABLE IF NOT EXISTS products (            -- fpolname: product name per (company, branch)
  company_code int NOT NULL,
  branch_code  int NOT NULL,
  name         text NOT NULL,
  raw          jsonb,
  PRIMARY KEY (company_code, branch_code)
);

CREATE TABLE IF NOT EXISTS life_products (       -- RTWLFANF
  company_code int NOT NULL,
  branch_code  int NOT NULL,
  name         text NOT NULL,
  raw          jsonb,
  PRIMARY KEY (company_code, branch_code)
);

CREATE TABLE IF NOT EXISTS agents (              -- FSOHNIM (סוכנים / מפיקים)
  code       int PRIMARY KEY,
  name       text,
  phone      text,
  email      text,
  is_deleted boolean NOT NULL DEFAULT false,
  raw        jsonb
);

CREATE TABLE IF NOT EXISTS employers (           -- lfmifal (מפעלים, for life/pension)
  code    bigint PRIMARY KEY,
  name    text,
  address text,
  phone   text
);

-- ---------- customers ----------
CREATE TABLE IF NOT EXISTS customers (
  lak_num          int PRIMARY KEY,               -- Revidim customer number
  id_number        text,                          -- ת.ז / ח.פ
  first_name       text,
  last_name        text,
  full_name        text,
  customer_type    int,                           -- SUG_LAK
  is_vip           boolean,
  birth_date       date,
  created_date     date,                          -- DATECREATE in Revidim
  profession       text,
  address          text,
  city             text,
  zip              text,
  mail_name        text,
  mail_address     text,
  mail_city        text,
  mail_zip         text,
  phone_home       text,
  phone_home2      text,
  phone_work       text,
  phone_work2      text,
  phone_mobile     text,
  phone_mobile2    text,
  phone_mobile3    text,
  fax              text,
  email            text,
  website          text,
  workplace        text,
  work_address     text,
  agent_code       int,
  remarks          text,                          -- HEAROT1..4
  spouse           jsonb,                         -- name, birth, profession, license...
  children         jsonb,                         -- [{name, id, birth}]
  bank_accounts    jsonb,                         -- [{bank, branch, account, company}]
  driving_license  jsonb,
  is_deleted       boolean NOT NULL DEFAULT false, -- deleted flag in Revidim (kept anyway)
  source           text NOT NULL DEFAULT 'netulak', -- 'policy_only' = rebuilt from a policy row (customer missing in NETULAK)
  -- computed after import
  status               text,                      -- active | needs_check | inactive
  status_reason        text,                      -- in_force | life_verified | life_unverified | expired | cancelled | quote | life_ended | no_policies
  product_types        text[] NOT NULL DEFAULT '{}',  -- types the customer ever had
  active_types         text[] NOT NULL DEFAULT '{}',  -- types in force / confirmed active
  subtypes             text[] NOT NULL DEFAULT '{}',
  needs_check_count    int  NOT NULL DEFAULT 0,
  active_policy_count  int  NOT NULL DEFAULT 0,
  policy_count         int  NOT NULL DEFAULT 0,
  life_policy_count    int  NOT NULL DEFAULT 0,
  document_count       int  NOT NULL DEFAULT 0,
  claim_count          int  NOT NULL DEFAULT 0,
  first_policy_date    date,
  last_policy_end_date date,
  last_activity_date   date,                      -- max of every dated record we have for this customer
  raw              jsonb
);
CREATE INDEX IF NOT EXISTS customers_status_idx   ON customers(status);
CREATE INDEX IF NOT EXISTS customers_types_idx    ON customers USING gin (product_types);
CREATE INDEX IF NOT EXISTS customers_lastact_idx  ON customers(last_activity_date);
CREATE INDEX IF NOT EXISTS customers_idnum_idx    ON customers(id_number);
CREATE INDEX IF NOT EXISTS customers_name_trgm    ON customers USING gin (full_name gin_trgm_ops);

-- ---------- general (elementary) policies ----------
CREATE TABLE IF NOT EXISTS policies (
  id                 serial PRIMARY KEY,
  policy_key         text NOT NULL UNIQUE,         -- stable across re-imports: E:<company>:<policy#>:<customer>
  product_type       text NOT NULL,                -- elementary | life | pension
  subtype            text NOT NULL,
  renewed_by         int,                          -- id of a later policy of the same customer & sub-type (renewal)
  lak_num            int NOT NULL,
  company_code       int NOT NULL,
  policy_number      text NOT NULL,
  branch_code        int,
  product_name       text,
  start_date         date,                        -- earliest DSTART
  end_date           date,                        -- latest DATEND
  status             text NOT NULL,               -- active | expired | cancelled | deleted | quote
  endorsement_count  int NOT NULL,
  premium_total      numeric(14,2),               -- sum of ALL_DAMIM over endorsements
  sum_insured        numeric(14,2),
  car_number         text,
  agent_code         int,
  insured_name       text,
  insured_id_number  text,
  insured_address    text,
  insured_city       text,
  UNIQUE (company_code, policy_number, lak_num)
);
CREATE INDEX IF NOT EXISTS policies_lak_idx    ON policies(lak_num);
CREATE INDEX IF NOT EXISTS policies_status_idx ON policies(status);
CREATE INDEX IF NOT EXISTS policies_num_idx    ON policies(policy_number);
CREATE INDEX IF NOT EXISTS policies_end_idx    ON policies(end_date);

CREATE TABLE IF NOT EXISTS policy_endorsements (  -- one row per fpolisot record (תוספת)
  id               serial PRIMARY KEY,
  policy_id        int NOT NULL REFERENCES policies(id) ON DELETE CASCADE,
  endorsement_no   int,
  start_date       date,
  end_date         date,
  is_cancellation  boolean,                       -- TOS_BITUL
  is_renewal       boolean,                       -- HIDUSH
  is_deleted       boolean,                       -- DELETED flag
  premium          numeric(14,2),                 -- ALL_DAMIM
  net_premium      numeric(14,2),                 -- ALL_NETO
  rt_num           int,
  raw              jsonb
);
CREATE INDEX IF NOT EXISTS endorsements_policy_idx ON policy_endorsements(policy_id);

-- ---------- life / pension / health policies (rtwlfpol; one Revidim row = one coverage line) ----------
-- Revidim's life module was last updated in 2010 and has no reliable status, so status comes from policy_checks.
CREATE TABLE IF NOT EXISTS life_policies (
  id                 serial PRIMARY KEY,
  policy_key         text NOT NULL UNIQUE,         -- L:<company>:<policy#>:<customer>
  lak_num            int NOT NULL,
  company_code       int,
  policy_number      text,
  product_type       text NOT NULL,                -- life | pension
  subtype            text NOT NULL,
  title              text,                         -- main plan name
  employer_paid      boolean,                      -- POL_KIND=1 → ביטוח מנהלים
  employer_code      bigint,
  start_date         date,
  expected_end_date  date,                         -- start + FLONG years, or birth + FUPTO
  premium_total      numeric(14,2),                -- sum of coverage premiums (as recorded in 2010)
  sum_insured_total  numeric(16,2),
  coverage_count     int NOT NULL,
  revidim_status     int,                          -- STATUS1 of the main line (meaning unknown)
  status             text NOT NULL DEFAULT 'unknown' -- unknown | active | inactive (from policy_checks)
);
CREATE INDEX IF NOT EXISTS life_lak_idx ON life_policies(lak_num);

CREATE TABLE IF NOT EXISTS life_coverages (
  id             serial PRIMARY KEY,
  life_policy_id int NOT NULL REFERENCES life_policies(id) ON DELETE CASCADE,
  line_no        int,
  branch_code    int,
  product_name   text,
  plan_name      text,
  product_type   text,
  subtype        text,
  start_date     date,
  premium        numeric(14,2),
  sum_insured    numeric(16,2),
  duration_years int,                              -- FLONG
  until_age      int,                              -- FUPTO
  status_code    int,
  raw            jsonb
);
CREATE INDEX IF NOT EXISTS life_cov_policy_idx ON life_coverages(life_policy_id);

-- Manual verification by the agency — NEVER truncated by the importer.
CREATE TABLE IF NOT EXISTS policy_checks (
  policy_key  text PRIMARY KEY,
  verdict     text NOT NULL CHECK (verdict IN ('active', 'inactive')),
  note        text,
  checked_by  text,
  checked_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------- documents (rtwpic → rtpic/tif4/**/<F_INDEX>.tif) ----------
CREATE TABLE IF NOT EXISTS documents (
  id            serial PRIMARY KEY,
  rt_num        int,
  file_key      text,                             -- F_INDEX
  lak_num       int,
  policy_number text,
  claim_number  int,
  description   text,
  doc_date      date,
  doc_type      int,                              -- SUG
  source        int,
  file_path     text,                             -- relative to REVIDIM_ROOT, null if missing
  file_size     bigint,
  is_deleted    boolean NOT NULL DEFAULT false,
  raw           jsonb
,
  policy_key    text,                             -- linked policy (policies / life_policies .policy_key)
  link_source   text,                             -- revidim | description | ocr
  in_storage    boolean NOT NULL DEFAULT false,   -- an encrypted copy is in file storage (see document_uploads)
  cloud_status  text NOT NULL DEFAULT 'upload',    -- upload | kept_at_agency (older than the retention rule; file stays on the agency PC)
  doc_ref       text,                             -- stable id across syncs (keyed hash of the Revidim record), set by the sync
  origin        text NOT NULL DEFAULT 'revidim'   -- revidim | cloud (added in the web app; never removed by the sync)
);
CREATE INDEX IF NOT EXISTS documents_lak_idx ON documents(lak_num);
CREATE INDEX IF NOT EXISTS documents_policy_idx ON documents(policy_key);

-- ---------- claims (tviot) ----------
CREATE TABLE IF NOT EXISTS claims (
  id             serial PRIMARY KEY,
  lak_num        int,
  claim_number   int,                             -- TVIA_NUM (Revidim)
  company_claim  text,                            -- HEVNUM (company's claim #)
  company_code   int,
  branch_code    int,
  policy_number  text,
  car_number     text,
  event_date     date,                            -- REAL_DATE
  open_date      date,
  send_date      date,
  amount         numeric(14,2),
  claim_type     text,
  status_code    int,
  close_mode     int,
  garage         text,                            -- MOSAC
  appraiser      text,                            -- SHMAY
  place          text,
  name           text,
  description    text,
  is_deleted     boolean NOT NULL DEFAULT false,
  raw            jsonb
);
CREATE INDEX IF NOT EXISTS claims_lak_idx ON claims(lak_num);

-- ---------- notes / tasks (rtwmsg) ----------
CREATE TABLE IF NOT EXISTS notes (
  id            serial PRIMARY KEY,
  lak_num       int,
  policy_number text,
  claim_number  int,
  note_date     date,
  written_date  date,
  text          text,
  user_code     int,
  kind_code     int,
  status_code   int,
  is_done       boolean,
  is_deleted    boolean NOT NULL DEFAULT false,
  raw           jsonb
,
  origin      text NOT NULL DEFAULT 'revidim',  -- revidim | cloud (added in the web app; never removed by the sync)
  created_by  text
);
CREATE INDEX IF NOT EXISTS notes_lak_idx ON notes(lak_num);

-- ---------- communications (BoxMailF emails, OutFax faxes); bodies from the .SMT memo files ----------
CREATE TABLE IF NOT EXISTS communications (
  id            serial PRIMARY KEY,
  channel       text NOT NULL,                    -- email | fax
  lak_num       int,
  sent_date     date,
  subject       text,
  sender        text,
  recipient     text,
  policy_number text,
  claim_number  int,
  attachment    text,
  body          text,                             -- message text (TEXT memo)
  remarks       text,                             -- REMARKS memo (emails)
  is_deleted    boolean NOT NULL DEFAULT false,
  raw           jsonb
);
CREATE INDEX IF NOT EXISTS comms_lak_idx ON communications(lak_num);

-- ---------- extra contacts (rtwphone) ----------
CREATE TABLE IF NOT EXISTS contacts (
  id        serial PRIMARY KEY,
  lak_num   int,
  name      text,
  phone_home text, phone_work text, phone_mobile text, phone_mobile2 text, fax text,
  email     text,
  address   text,
  city      text,
  remarks   text,
  is_deleted boolean NOT NULL DEFAULT false,
  raw       jsonb
);
CREATE INDEX IF NOT EXISTS contacts_lak_idx ON contacts(lak_num);

-- ---------- activity log (activity.dbf) — used for last_activity_date ----------
CREATE TABLE IF NOT EXISTS activity_log (
  id        bigserial PRIMARY KEY,
  lak_num   int,
  op        text,
  at_date   date,
  at_time   text,
  user_id   int,
  machine   text,
  params    text
);
CREATE INDEX IF NOT EXISTS activity_lak_idx ON activity_log(lak_num);

CREATE TABLE IF NOT EXISTS import_runs (
  id          serial PRIMARY KEY,
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  stats       jsonb
);

-- a date if it is not in the future, else null (used for last_activity_date)
CREATE OR REPLACE FUNCTION past(d date) RETURNS date LANGUAGE sql IMMUTABLE AS
  $$ SELECT CASE WHEN d <= current_date THEN d END $$;

-- Recompute customer status / type fields. Call with NULL for everyone, or a customer number after a policy check.
CREATE OR REPLACE FUNCTION refresh_customer_status(p_lak int) RETURNS void LANGUAGE sql AS $$
  UPDATE life_policies l SET status = coalesce(pc.verdict, 'unknown')
    FROM life_policies l2 LEFT JOIN policy_checks pc ON pc.policy_key = l2.policy_key
   WHERE l.id = l2.id AND (p_lak IS NULL OR l.lak_num = p_lak);

  WITH prods AS (
    SELECT lak_num, product_type, subtype,
           (status = 'active') AS is_active, false AS is_unknown, status, 'E' AS src
      FROM policies WHERE status <> 'deleted' AND (p_lak IS NULL OR lak_num = p_lak)
    UNION ALL
    SELECT lak_num, product_type, subtype,
           (status = 'active'),
           (status = 'unknown' AND (expected_end_date IS NULL OR expected_end_date >= current_date)),
           CASE WHEN status = 'unknown' THEN 'unknown' ELSE status END, 'L'
      FROM life_policies WHERE (p_lak IS NULL OR lak_num = p_lak)),
  agg AS (
    SELECT lak_num,
      array_agg(DISTINCT product_type) AS types,
      coalesce(array_agg(DISTINCT product_type) FILTER (WHERE is_active), '{}') AS active_types,
      array_agg(DISTINCT subtype) AS subtypes,
      count(*) FILTER (WHERE is_unknown) AS unknown_n,
      bool_or(is_active AND src = 'E') AS elem_active,
      bool_or(is_active AND src = 'L') AS life_active,
      bool_or(status = 'expired') AS any_expired,
      bool_or(status = 'cancelled') AS any_cancelled,
      bool_or(status = 'quote') AS any_quote,
      bool_or(src = 'L') AS any_life
    FROM prods GROUP BY lak_num)
  UPDATE customers c SET
    product_types = coalesce(a.types, '{}'),
    active_types  = coalesce(a.active_types, '{}'),
    subtypes      = coalesce(a.subtypes, '{}'),
    needs_check_count = coalesce(a.unknown_n, 0),
    status = CASE WHEN a.elem_active OR a.life_active THEN 'active'
                  WHEN a.unknown_n > 0 THEN 'needs_check' ELSE 'inactive' END,
    status_reason = CASE
      WHEN a.elem_active THEN 'in_force'
      WHEN a.life_active THEN 'life_verified'
      WHEN a.unknown_n > 0 THEN 'life_unverified'
      WHEN a.any_expired THEN 'expired'
      WHEN a.any_cancelled THEN 'cancelled'
      WHEN a.any_life THEN 'life_ended'
      WHEN a.any_quote THEN 'quote'
      ELSE 'no_policies' END
  FROM customers c2 LEFT JOIN agg a ON a.lak_num = c2.lak_num
  WHERE c.lak_num = c2.lak_num AND (p_lak IS NULL OR c.lak_num = p_lak);
$$;

-- ftexts.DBF: KIND 28 = users, 83 = claim status, 30 = note/task topics, 29 = task status, 51 = document types
CREATE TABLE IF NOT EXISTS code_labels (
  kind  int NOT NULL,
  code  int NOT NULL,
  label text NOT NULL,
  PRIMARY KEY (kind, code)
);


-- ---------- OCR results (kept across re-imports, keyed by the scan's path) ----------
CREATE TABLE IF NOT EXISTS document_ocr (
  file_path  text PRIMARY KEY,
  file_size  bigint,
  pages      int,
  compact    text,          -- OCR text with whitespace and - / removed
  numbers    text[],        -- whole numbers found in the text (digit groups joined, leading zeros removed)
  text       text,          -- OCR text (local only; never pushed to the cloud)
  ran_at     timestamptz NOT NULL DEFAULT now()
);

-- ---------- link documents to policies ----------
-- 1. the policy number Revidim stored on the document (format-normalized, same customer)
-- 2. a policy number written in the description
-- 3. a policy number found in the scan text (OCR), only when exactly one of the customer's policies matches
CREATE OR REPLACE FUNCTION link_documents() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  DROP TABLE IF EXISTS _pol;
  CREATE TEMP TABLE _pol AS
    SELECT lak_num, policy_key, policy_number, ltrim(regexp_replace(policy_number, '\D', '', 'g'), '0') AS n, coalesce(end_date, start_date) AS d,
           start_date AS s, end_date AS e
      FROM policies WHERE status <> 'deleted' AND policy_number IS NOT NULL
    UNION ALL
    SELECT lak_num, policy_key, policy_number, ltrim(regexp_replace(policy_number, '\D', '', 'g'), '0'), start_date, start_date,
           coalesce(expected_end_date, CASE WHEN status = 'inactive' THEN start_date END)
      FROM life_policies WHERE policy_number IS NOT NULL;
  DELETE FROM _pol WHERE length(n) < 3;
  CREATE INDEX ON _pol(lak_num);

  UPDATE documents SET policy_key = NULL, link_source = NULL;

  UPDATE documents d SET policy_key = m.policy_key, link_source = 'revidim' FROM (
    SELECT DISTINCT ON (d.id) d.id, p.policy_key FROM documents d
      JOIN _pol p ON p.lak_num = d.lak_num
     WHERE d.policy_number ~ '\d'
       AND (p.n = ltrim(regexp_replace(d.policy_number, '\D', '', 'g'), '0')
            OR (length(p.n) >= 6 AND length(ltrim(regexp_replace(d.policy_number, '\D', '', 'g'), '0')) >= 6
                AND (p.n LIKE ltrim(regexp_replace(d.policy_number, '\D', '', 'g'), '0') || '%'
                     OR ltrim(regexp_replace(d.policy_number, '\D', '', 'g'), '0') LIKE p.n || '%')))
     ORDER BY d.id, (p.n = ltrim(regexp_replace(d.policy_number, '\D', '', 'g'), '0')) DESC, abs(coalesce(p.d - d.doc_date, 99999)), p.policy_key COLLATE "C") m
  WHERE d.id = m.id;

  UPDATE documents d SET policy_key = m.policy_key, link_source = 'description' FROM (
    SELECT d.id, min(p.policy_key) policy_key FROM documents d JOIN _pol p ON p.lak_num = d.lak_num
     WHERE d.policy_key IS NULL AND length(p.n) >= 6 AND strpos(regexp_replace(coalesce(d.description, ''), '[\s/-]', '', 'g'), p.n) > 0
     GROUP BY d.id HAVING count(DISTINCT p.policy_key) = 1) m
  WHERE d.id = m.id;

  -- OCR: exact whole-number match; if several of the customer's policies appear, take the one in force on the doc date
  UPDATE documents d SET policy_key = m.policy_key, link_source = 'ocr' FROM (
    SELECT id, policy_key FROM (
      SELECT d.id, p.policy_key, count(*) OVER (PARTITION BY d.id) cands,
             count(*) FILTER (WHERE d.doc_date BETWEEN p.s - 30 AND coalesce(p.e, p.s + 36500)) OVER (PARTITION BY d.id) covering,
             (d.doc_date BETWEEN p.s - 30 AND coalesce(p.e, p.s + 36500)) covers
        FROM documents d
        JOIN document_ocr o ON o.file_path = d.file_path
        JOIN (SELECT DISTINCT ON (lak_num, n) lak_num, n, policy_key, s, e FROM _pol ORDER BY lak_num, n, d DESC NULLS LAST, policy_key COLLATE "C") p
          ON p.lak_num = d.lak_num AND length(p.n) >= 6 AND p.n = ANY(o.numbers)
       WHERE d.policy_key IS NULL) z
     WHERE cands = 1 OR (covering = 1 AND covers)) m
  WHERE d.id = m.id;
END $$;

-- ---------- encrypted uploads to file storage (kept across re-imports, keyed by the scan's path) ----------
CREATE TABLE IF NOT EXISTS document_uploads (
  file_path   text PRIMARY KEY,
  file_size   bigint,
  object_key  text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

-- ---------- retention: which files go to the cloud ----------
-- A file is uploaded if any document using it is recent (or undated) or belongs to a current policy:
--   elementary policy active or ended within N years; life/pension policy active, or unchecked and not yet ended.
-- Everything else is 'kept_at_agency': the record stays in the app, the file stays on the agency PC.
CREATE OR REPLACE FUNCTION apply_retention(years int DEFAULT 2) RETURNS void LANGUAGE sql AS $$
  WITH keep AS (
    SELECT d.file_path, bool_or(
         d.doc_date IS NULL OR d.doc_date >= current_date - make_interval(years => years)
      OR p.status = 'active' OR p.end_date >= current_date - make_interval(years => years)
      OR l.status = 'active'
      OR (l.status = 'unknown' AND (l.expected_end_date IS NULL OR l.expected_end_date >= current_date - make_interval(years => years)))
    ) AS keep
      FROM documents d
      LEFT JOIN policies p ON p.policy_key = d.policy_key
      LEFT JOIN life_policies l ON l.policy_key = d.policy_key
     WHERE d.file_path IS NOT NULL
     GROUP BY d.file_path)
  UPDATE documents d SET cloud_status = CASE WHEN k.keep THEN 'upload' ELSE 'kept_at_agency' END
    FROM keep k WHERE k.file_path = d.file_path;
$$;

-- ---------- sync agent (hosted DB): fingerprint of each customer's data as last received from the agency PC ----------
CREATE TABLE IF NOT EXISTS agent_sync_state (
  lak_num     int PRIMARY KEY,
  hash        text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_lookup_state (
  name        text PRIMARY KEY,
  hash        text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS agent_heartbeat (
  agent       text PRIMARY KEY,
  version     text,
  last_seen   timestamptz NOT NULL DEFAULT now(),
  last_push   timestamptz,
  info        jsonb
);

-- ---------- changes made in the web app that the agency should enter into Revidim by hand ----------
CREATE TABLE IF NOT EXISTS agency_tasks (
  id           serial PRIMARY KEY,
  lak_num      int NOT NULL,
  kind         text NOT NULL,          -- policy_status | note | document | contact_update
  policy_key   text,
  document_id  int,                    -- documents.id of a file added in the web app
  payload      text,                   -- JSON with the details (encrypted on the hosted DB)
  status       text NOT NULL DEFAULT 'open',   -- open | done | skipped
  created_by   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_by  text,
  resolved_at  timestamptz,
  resolution_note text
);
CREATE INDEX IF NOT EXISTS agency_tasks_open_idx ON agency_tasks(status, created_at);
CREATE INDEX IF NOT EXISTS agency_tasks_lak_idx ON agency_tasks(lak_num);

-- ---------- hosted DB: facts about Revidim documents that the agency PC doesn't own (survive a customer's re-sync) ----------
-- OCR links made on the Mac, by the document's stable doc_ref
CREATE TABLE IF NOT EXISTS doc_links (
  doc_ref     text PRIMARY KEY,
  policy_key  text NOT NULL,
  link_source text NOT NULL DEFAULT 'ocr'
);
-- encrypted copies in file storage, by doc_ref (the object name itself is derived from the file path)
CREATE TABLE IF NOT EXISTS doc_storage (
  doc_ref     text PRIMARY KEY,
  file_size   bigint,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS documents_docref_idx ON documents(doc_ref);
-- large agent payloads (e.g. the unassigned rows) arrive in parts and are applied once all parts are in
CREATE TABLE IF NOT EXISTS agent_staging (
  id          text NOT NULL,
  idx         int NOT NULL,
  total       int NOT NULL,
  data        text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (id, idx)
);

-- ---------- scans in the Revidim folder that no Revidim document record points to (agency assigns or deletes them) ----------
CREATE TABLE IF NOT EXISTS unassigned_scans (
  id            serial PRIMARY KEY,
  scan_ref      text NOT NULL UNIQUE,            -- keyed hash of the file path (stable)
  file_path     text NOT NULL,                   -- relative to REVIDIM_ROOT (encrypted on the hosted DB)
  file_size     bigint,
  file_date     date,                            -- file time / fax folder date
  pages         int,
  in_storage    boolean NOT NULL DEFAULT false,
  suggestions   text,                            -- JSON [{lak_num, score, reasons:[{kind, value, policy_key?}]}] (encrypted on the hosted DB)
  status        text NOT NULL DEFAULT 'open',    -- open | assigned | deleted | filed_in_revidim
  note          text,
  assigned_lak  int,
  document_id   int,                             -- documents.id created when assigned
  resolved_by   text,
  resolved_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS unassigned_scans_status_idx ON unassigned_scans(status);

-- ---------- comments on documents, made in the web app (by doc_ref, so they survive syncs) ----------
CREATE TABLE IF NOT EXISTS document_comments (
  id          serial PRIMARY KEY,
  doc_ref     text NOT NULL,
  lak_num     int,
  text        text NOT NULL,                     -- encrypted on the hosted DB
  created_by  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_comments_ref_idx ON document_comments(doc_ref);

-- ---------- renewals: "won't renew" marks made in the web app (by policy_key, survive syncs) ----------
CREATE TABLE IF NOT EXISTS renewal_marks (
  policy_key  text PRIMARY KEY,
  decision    text NOT NULL DEFAULT 'not_renewing',   -- not_renewing
  reason      text,                                   -- price | other_agent | sold | cancelled | other
  note        text,                                   -- encrypted on the hosted DB
  marked_by   text,
  marked_at   timestamptz NOT NULL DEFAULT now()
);
