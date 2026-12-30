# Revidim → Postgres customer app

Reads the Revidim insurance CRM (read-only) at `REVIDIM_ROOT`, loads it into PostgreSQL, and serves a customer browser with a REST API and exports.

## Run

```bash
npm run db:up        # Postgres 16 in Docker on 127.0.0.1:5544
npm run db:schema    # create tables (idempotent)
npm run import       # load Revidim → Postgres (~15s, re-run any time to re-sync; Revidim is still live)
npm run build && npm run start   # http://localhost:3100  (login: APP_USER / APP_PASSWORD from .env.local)
npm run export       # offline export → exports/<date>/ (customers.json, customers.ndjson, csv/*.csv, revidim.xlsx)
npx tsx scripts/selftest.ts      # smoke test: queries + TIFF→PDF
```

**Change `APP_PASSWORD` and `API_TOKEN` in `.env.local`.** The data includes ID numbers, bank accounts and health/life policies.

## Where the data comes from

The live database is `rtwinba/db1/`: dBase III tables with Hebrew in Windows-1255. `db1.1`, `Copy of db1`, `DB0` and `1.1` are old backups and are ignored. Every row keeps its original fields in `raw jsonb`.

| Postgres table | Revidim source | Notes |
|---|---|---|
| customers | `NETULAK.DBF` | key `lak_num` (LAK_NUM). 27 customers with policies but missing from NETULAK are rebuilt from the policy row (`source='policy_only'`) |
| policies / policy_endorsements | `fpolisot.dbf` | one policy = (company, POLCAT, customer); each row is an endorsement (TOSEFET) |
| life_policies / life_coverages | `rtwlfpol.DBF` | rows are coverage lines, grouped into 2,807 policies; status from manual checks |
| policy_checks | (this app) | manual active/inactive marks, never truncated |
| documents | `rtwpic.dbf` → `rtpic/tif4/**/<F_INDEX>.tif`, `rtwinba/word/*` | ~99.7% of files resolved; TIFF → PDF on demand, cached in `cache/pdf/` |
| claims | `tviot.dbf` | |
| notes | `rtwmsg.dbf` | notes / tasks / reminders |
| communications | `BoxMailF.dbf` + `BOXMAILF.SMT`, `OutFax.dbf` + `OUTFAX.SMT` | message bodies read from the SIx memo files (`body`, `remarks`) |
| contacts | `rtwphone.DBF` | |
| activity_log | `activity.dbf` | used for `last_activity_date` |
| companies / products / agents / life_products / employers | `Fhevrot`, `fpolname`, `FSOHNIM`, `RTWLFANF`, `lfmifal` | lookups |

## Product types & status rules

Every product is classified (`scripts/lib/classify.ts`) into a **type** and **sub-type**:

| type | sub-types |
|---|---|
| `elementary` אלמנטרי | car, home, business, liability, personal_accident, other |
| `life` חיים ובריאות | risk, health, nursing (סיעודי), disability (אכ"ע), accident, other |
| `pension` פנסיוני ופיננסי | managers (ביטוח מנהלים), pension_fund, study_fund (השתלמות), provident (גמל), savings, annuity |

Elementary-module policies are classified by product name and Revidim's product group. Life-module rows (`rtwlfpol`) are **coverage lines**: they are grouped into policies (`life_policies` + `life_coverages`). Employer-paid policies (`POL_KIND=1`) count as managers' insurance.

**Elementary policy status**, from dates:
- `deleted`: every row is flagged deleted in Revidim
- `quote`: company 99, "הצעת מחיר"
- `cancelled`: the last endorsement is a cancellation
- `active`: the latest end date is today or later
- `expired`: anything else

**Life/pension policy status** is `unknown` until someone checks it. These policies don't renew yearly, and Revidim's life module has no usable status and was last updated in 2010.
- **Mark a policy:** on the customer page or in the **לבדיקה** queue. The mark is stored in `policy_checks`, which **is kept across re-imports**.
- **Expected end:** `expected_end_date` = start + duration (FLONG), or birth + cover-until age (FUPTO). It is shown as a hint, and policies past it are listed separately ("כנראה הסתיימה").

**Customer status:**
- `active`: an elementary policy in force, or a life/pension policy confirmed active
- `needs_check`: has unchecked life/pension policies whose expected end hasn't passed
- `inactive`: anything else. `status_reason` gives the why: expired, cancelled, life_ended, quote or no_policies.

All customers are kept. Recompute after manual SQL changes with `SELECT refresh_customer_status(NULL)`.

## Screens

- **לוח בקרה:** KPIs, active vs. needs-checking per type and sub-type, upcoming renewals, check progress
- **לקוחות:** filter by status, type (with "active only"), product, company and last activity, plus instant global search (press `/`)
- **Customer page:** contact actions (call, WhatsApp, email), product cards grouped by type with inline checks, a documents tab with PDF preview, claims, notes, personal details, emails/faxes, activity log
- **חידושים:** elementary policies ending in 30/60/90 days that haven't been renewed, with call/WhatsApp buttons
- **לבדיקה:** the queue for checking life/pension policies

## API

Auth: `Authorization: Bearer $API_TOKEN`, or HTTP Basic with the UI credentials.

**Filters** (accepted by every export and by the customer list):

| Filter | Values |
|---|---|
| `q` | name, ID number, phone, customer #, policy # or car # |
| `status` | `active`, `needs_check`, `inactive` (comma-separated) |
| `type` / `activeType` | `elementary`, `life`, `pension`: has (ever / currently) this type |
| `subtype` | e.g. `nursing`, `managers`, `car` |
| `company` | company code |
| `activeSince` | `YYYY-MM-DD` |
| `includeDeleted` | `1` |

**Endpoints:**

- `GET /api/customers`: paged list
- `GET /api/customers/:lak_num`: full nested customer record
- `GET /api/documents/:id`: the file (PDF; `?raw=1` for the original)
- `GET /api/export/:table?format=csv|json`: `customers`, `policies`, `life_policies`, `claims`, `documents`, `notes` or `communications`
- `GET /api/export/workbook`: Excel workbook
- `GET /api/export/dump`: NDJSON, one full customer per line
- `POST /api/policy-checks` `{policy_key, verdict: active|inactive|null, note}`: mark a life/pension policy
- `GET /api/meta`: lookups and import stats

## Hosted copy (Vercel + Neon) with encryption

- Every personal field in the cloud DB is encrypted (AES-256-GCM, key from `DATA_KEY`; see `src/lib/crypto.ts`).
  Search uses `search_index` (HMAC fingerprints of name words and prefixes, ID, phones, car numbers, email): full ID/phone
  numbers match exactly; partial numbers don't.
- Scans are stored in Backblaze B2 (`S3_*`), each encrypted with its own key (`src/lib/filestore.ts`), under opaque names.
- Vercel env: `DATABASE_URL` (Neon), `DATA_KEY`, `ENCRYPTED_DB=1`, `APP_USER`, `APP_PASSWORD`, `API_TOKEN`, `AGENT_TOKEN`,
  `CACHE_DIR=/tmp/revidim-cache`, `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` (keys: sensitive).
- **Keep `DATA_KEY` safe:** without it the cloud data and files cannot be read.

### Sync: agency PC → cloud (one way)

The agency PC runs **Revidim Sync** (`agent/`), a Windows app that starts with Windows (a scheduled task as SYSTEM) and every 5 minutes:

1. asks the cloud for its fingerprints (`GET /api/agent/state`),
2. re-reads Revidim into a local database (PGlite) only if a file in `rtwinba\db1` changed (name / size / time),
3. builds one *bundle* per customer (customer + policies + documents + notes + … — `scripts/lib/bundles.ts`), fingerprints it
   (HMAC-SHA256 of canonical JSON, keyed with `DATA_KEY`) and sends **only the bundles whose fingerprint differs**, encrypted on the PC
   (`POST /api/agent/push`, ≤3 MB per request; the cloud replaces that customer's Revidim rows — `src/lib/agent-apply.ts`),
4. uploads scans not yet in storage (encrypted on the PC), a few minutes per cycle.

Kept by the cloud across syncs: policy checks, notes / documents added in the web app (`origin = 'cloud'`), OCR links (`doc_links`)
and upload records (`doc_storage`), both by the document's stable `doc_ref`.

**Cloud → Revidim is never automatic.** Changes made on the site (note, document, contact-details change) become cards on
**עדכונים לרבידים** (`/tasks`, `agency_tasks`, payload encrypted); the agency enters them in Revidim and marks *done* or *skip*.

Commands (on the Mac):

| | |
|---|---|
| `npm run push:cloud` | Mac → cloud with the same fingerprints (first load: `-- --rebuild`). Once the agency PC is connected it sends only OCR links, upload records and policy checks (`--force-data` overrides). |
| `npm run agent:code` | asks for a password, writes `agent/out/revidim-sync-connection.revidim` (cloud URL + keys, scrypt + AES-GCM). Send the file and the password separately. |
| `npm run agent:build` | builds `agent/out/RevidimSync-Setup-<version>.exe` (Node runtime + agent + NSIS; version = `VERSION` in `agent/src/sync.ts`). Needs `brew install makensis`. |
| `npm run agent:publish` | uploads the installer + `latest.json` to storage; the site's **סנכרון** page shows a download button (signed-in users, 5-minute signed link). |
| `npm run agent:dev` | runs the agent on the Mac (data in `~/.revidim-sync`, status on http://127.0.0.1:4310). |

On the PC: install, then on http://127.0.0.1:4310 choose the Revidim folder (the one with `rtwinba` and `rtpic`), load the
connection file and type its password. Keys are protected with Windows DPAPI (SYSTEM); the data folder
`%ProgramData%\RevidimSync` is readable by SYSTEM and Administrators only. The installer is not code-signed yet, so Windows
SmartScreen asks once ("More info" → "Run anyway").
