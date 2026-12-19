# CODE AUDIT REPORT — Master Email Marketing & Automation Platform

**Application Identity:** `MHITSOLUTION · abdulla al noman` / `mIT Control Center` / `ELIS`  
**Audit Date:** 2026-12-14  
**Auditor Role:** Principal Software Engineer, Full-Stack Architect, Security & QA Specialist  
**Audit Scope:** Full inspection of backend (`server.ts`, `server/*.ts`, `server/core/*.ts`), frontend (`src/`), Python automation/bridge scripts (`elis_windows_bridge.py`, `scripts/mh_it_suite.py`, `windows_desktop_app/`), configuration/dependencies, persistence layer, security controls, and test harness.

---

## 1. Architecture & Runtime Inventory

| Layer | Technology / Entry Point | Persistence / Storage | Status |
|---|---|---|---|
| **HTTP + SPA Server** | Node.js + Express (`server.ts`, 3,343 lines) + Vite middleware (dev) / `dist/` (prod) | `PORT=3000`, WebSocket LAN Mesh | Active |
| **Core Boot & Logging** | `server/core/config.ts`, `server/core/logger.ts` | File logs (`elis_workspace/MH_it_Reports/logs/`) with key/secret redaction | Active |
| **Auth & RBAC** | `server/auth.ts` (`scrypt` password hashing, Master Admin + Worker roles, tab & export permissions, daily quota, 5-attempt lockout) | `elis_data/state.json` (credentials) + RAM `Map` (sessions) | Active |
| **Reliability & Crash Recovery Engine** | `server/reliabilityEngine.ts`, `server/mhJobRunner.ts` | Atomic `.tmp` + `fsync` + `.sha256` checkpoints & backups in `elis_workspace/MH_it_Reports/reliability/` | Active |
| **SMTP Bulk Checker & IMAP Contact Extractor** | `server/mhItSuite.ts`, `server/dataVault.ts` | `elis_data/mh_data_vault.json` + desktop/workspace reports | Active |
| **Bulk Email Campaign Sender** | `server/sender.ts` (NDJSON streaming, spintax, merge tags, attachments, sender pool rotation) | Summary history in `elis_data/state.json` | Active |
| **SMTP Manager & CSV Audit** | `server/smtp.ts` (TCP/TLS port probe, `nodemailer` verify, CSV MX audit) | Reports in `elis_data/state.json` | Active |
| **2FA TOTP Live Authenticator & Auto API** | `server/totpProjects.ts`, `server/accountSecurity.ts` (`RFC 6238` SHA1/SHA256/SHA512, `otpauth://` parser, `/api/totp/auto/:projectId`) | `elis_data/totp_projects.json` | Active |
| **Shared Worker Excel Sheets & Live Google Login Checker** | `server/sheets.ts`, `server/gmailBrowser.ts` (Playwright `chrome-headless-shell` / Edge / Chrome) | `elis_data/state.json` | Active |
| **Business Ledger & File Optimizer** | `server/business.ts`, `server/workspace.ts`, `server/system.ts` | `elis_data/state.json`, `elis_workspace/`, `elis_backups/` | Active |
| **AI Assistant & Media Tools** | `server/ai.ts` (`@google/genai` tool calling, voice transcription, TTS) | `elis_data/state.json` | Active |
| **Python Bridge & Watchdog** | `elis_windows_bridge.py`, `scripts/mh_it_suite.py`, `windows_desktop_app/mh_it_desktop.py`, `windows_desktop_app/watchdog_supervisor.py` | Local desktop files / JSON checkpoints | Active |
| **Frontend UI** | React 19 + TypeScript + Tailwind v4 (`src/App.tsx` + 21 components in `src/components/`) | Browser `localStorage` + RAM session token | Active |

---

## 2. Database & Persistence Audit (Actual vs Relational Assumptions)

- **Important Finding:** This codebase does **not** use PostgreSQL, SQLite, Prisma, Drizzle, SQLAlchemy, or Alembic migrations.
- **Actual Persistence Mechanism:** JSON and CSV file stores under `elis_data/` and `elis_workspace/MH_it_Reports/`:
  - `elis_data/state.json` — auth config, workers, custom sheets, business ledger, branding, reports, campaign summaries.
  - `elis_data/mh_data_vault.json` — persistent IMAP accounts, extracted contact records, audit logs, checkpoints.
  - `elis_data/totp_projects.json` — encrypted/stored TOTP project secrets & Auto API keys.
  - `elis_workspace/MH_it_Reports/reliability/` — SHA-256 checksummed runtime state, config, backups, checkpoints, and dead-letter queue.
- **Persistence Gaps Identified:**
  - `server/store.ts` (`saveState()` / `loadState()`) performs non-atomic `fs.writeFileSync` and falls back to empty `DEFAULT_STATE` on JSON parse failure without `.bak` recovery (logged as **BUG-001**).
  - `server/dataVault.ts` writes atomically via `.tmp` + `fsync` + rename, but lacks `.bak` fallback recovery on primary JSON corruption (logged as **BUG-001**).
  - Active login sessions (`server/auth.ts` `activeSessions`) and `SESSION_SECRET` (when `ELIS_SESSION_SECRET` env var is unset) are RAM-only, so server restarts require re-authentication.

---

## 3. Security Audit Summary

| Area | Control Present | Vulnerabilities / Gaps Found |
|---|---|---|
| **Authentication & Brute-Force** | `scrypt` per-user salted hashes (`crypto.timingSafeEqual`), 5-attempt lockout (10 min cooldown), Master vs Worker RBAC | RAM-only sessions; `express-rate-limit` uses `req.ip` without explicit `trust proxy` setting for reverse-proxy deployments |
| **SSRF Protection** | `server/sender.ts` and `server/smtp.ts` include private IP & localhost guards | **`server/mhItSuite.ts` (`trySmtpPort`, `MinimalImapClient.connect`) has NO SSRF check**, allowing internal IP/localhost probing (**BUG-002**); `sender.ts` DNS check resolves single A record (`dns.lookup(host)`) instead of `{ all: true }` and allows `0.0.0.0` / `::` (**BUG-006**) |
| **CSV Formula Injection** | `mhItSuite.ts` (`csvSafeCell`) and `business.ts` prefix `=+-@\t\r` with `'` | **`server/sheets.ts` (`csvEscape`) and `server/accountSecurity.ts` (`esc`) do NOT neutralize leading `=`, `+`, `-`, `@`, `\t`, `\r`** (**BUG-003**) |
| **Credential / Log Hygiene** | `server/core/logger.ts` redacts keys/passwords/tokens; `mhJobRunner.ts` redacts passwords in logs | **`server/smtp.ts:181-182` enables `debug: true, logger: true` on `nodemailer.createTransport()`**, leaking full SMTP protocol transcripts to stdout (**BUG-004**) |
| **XSS / Content Safety** | `sender.ts` escapes merge-tag values in HTML mode (`escapeHtml`); `branding.ts` validates image URLs (`isSafeDisplayImageSrc`) | Raw HTML campaign template body relies on operator input (should strip unsafe `<script>` / `on*=` attributes as defense-in-depth) |
| **Local Workspace / Bridge** | `workspace.ts` validates paths inside `WORKSPACE_ROOT`; Windows bridge checks `approved` flag + `ALLOWLIST_APPS` + `ALLOWLIST_URL_HOSTS` | Windows bridge requires explicit local approval; `account_id` / filenames sanitized |

---

## 4. Code Quality & Tooling Audit

| Check Category | Installed / Available | Audited Findings |
|---|---|---|
| **TypeScript (`tsc --noEmit`)** | Installed (`npm run lint`) | Compiles project cleanly after prior fixes |
| **Production Bundle (`vite build`)** | Installed (`npm run build`) | Builds client bundle cleanly |
| **Backend Server Bundle (`esbuild`)** | Installed (via Vite dependency) | Bundles `server.ts` cleanly (catches duplicate exports/syntax issues) |
| **ESLint** | **Not Installed** in `package.json` | Static ESLint rules cannot execute in this environment (`BLOCKED`) |
| **Node Test Runner (`tsx --test`)** | Installed (`npm test`) | Currently only 9 boot/config/logger/TOTP tests; missing CSV, SMTP mock, security, & crash recovery suites |
| **Python Compiler (`python3 -m py_compile`)** | Installed (`Python 3.11.2`) | **`elis_windows_bridge.py:2` and generated bridge docstring trigger `SyntaxWarning: invalid escape sequence '\w'`** (**BUG-007**) |
| **Python QA (`ruff`, `mypy`, `pytest`)** | **Not Installed** in container | Static `ruff`/`mypy`/`pytest` checks cannot run (`BLOCKED`; `unittest` + `py_compile` used instead) |
| **Duplicate / Dead Code** | Manual Audit | **`server/system.ts:415-493` duplicates `save_report_files`, `list_desktop_reports`, and `open_desktop_reports_folder` twice verbatim** (**BUG-008**); `server/workspace.ts:336-347` silently falls back to naive `.split(',')` on CSV parse error (**BUG-009**) |
| **Logic & Regex Bugs** | Manual Audit | **`server/sender.ts:110-112` uses stateful `/g` regex `.test()` inside `resolveSpintax` loop** (**BUG-005**); **`server/mhItSuite.ts:810-816, 1108-1110` leaves `timeout` listener attached after `secureConnect` and relies on positional UID indexing in IMAP FETCH** (**BUG-010**) |

---

## 5. Integrations & Feature Completeness Audit

- **2FA TOTP & Auto API (`server/totpProjects.ts`, `LiveTotpAuthenticatorCard.tsx`):** Complete RFC 6238 generator (`SHA1`/`SHA256`/`SHA512`), `otpauth://` import, JSON project export/import, and authenticated `/api/totp/auto/:projectId` endpoint (`X-API-Key` / `?apiKey=` / `Bearer`).
- **Google Gmail Integration:** Implemented via **real SMTP/IMAP + Playwright browser automation (`server/gmailBrowser.ts`)**, **NOT** Google Gmail REST OAuth2 API (`gmail.send`). Headless Chromium binary exists in `/ms-playwright`, while live external Gmail tests require real Google account credentials & network access.
- **Bulk SMTP Campaign Sender (`server/sender.ts`, `SmtpSenderPanel.tsx`):** Streams via NDJSON over POST with spintax, merge tags, attachments, sender rotation, and daily worker limit checks. Note: campaigns execute inline per HTTP request and record summary history rather than persistent background queue checkpoints (unlike `mhJobRunner.ts`, which maintains full background pause/resume checkpoints for Bulk SMTP Check & IMAP Extraction).
- **Autonomous Crash Recovery & Watchdog (`server/reliabilityEngine.ts`, `watchdog_supervisor.py`):** Implemented with SHA-256 atomic state checkpoints, offline pause/retry, dead-letter queue, memory/CPU throttling, and watchdog auto-restart scripts.

---

## 6. Risk Assessment & Pre-Change Safety

- **Snapshot Created:** Pre-audit snapshot copied to `elis_backups/pre_audit_snapshot/` prior to any Phase 1 code repairs.
- **Priority Remediation Plan:** Fix all confirmed Critical/High/Medium code bugs (`BUG-001` through `BUG-010`) surgically, add comprehensive automated tests covering security, CSV edge cases, mock SMTP protocol, Python compile hygiene, and crash recovery, then re-verify full build, type-check, and live HTTP boot.
