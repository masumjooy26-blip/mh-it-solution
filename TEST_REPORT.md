# TEST REPORT — Master Email Marketing & Automation Platform

**Execution Date:** 2026-12-14  
**Runtime Environment:** Linux container · Node.js v22.23.5 · Python 3.11.2  
**Strict Honesty Policy:** Only commands directly executed in this environment with observed outputs are reported as passing. Missing tools and unrun external/OS suites are explicitly reported as `BLOCKED` or `NEEDS_MANUAL_VERIFICATION`.

---

## 1. Automated Test Execution Summary

| Suite / Check | Command Executed | Result | Details |
|---|---|---|---|
| **Node / Backend & Security Test Suite** | `NODE_ENV=test npm test` (`tsx --test tests/*.test.ts`) | **PASSED (`30 / 30`)** | 7 suites, 30 tests passed, 0 failed, 0 skipped, ~10.0s runtime. |
| **Python Compile & Pinning Suite** | `python3 -m unittest discover -s tests -v` | **PASSED (`3 / 3`)** | Verified exact `==` pinning in all 3 requirements files, zero `SyntaxWarning` across all 4 `.py` scripts (`-W error::SyntaxWarning`), and zero duplicate handlers in `generateWindowsBridgeScript()`. |
| **TypeScript Type Check** | `npm run lint` (`tsc --noEmit`) | **PASSED (exit `0`)** | Zero TypeScript errors across client, server, and `tests/*.test.ts`. |
| **Frontend Production Build** | `npm run build` (`vite build`) | **PASSED** | Clean Vite production client bundle (`dist/`). |
| **Backend ESM Bundle Check** | `npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=/tmp/server-check.mjs` | **PASSED** | `556.0kb` bundled in `68ms` cleanly with zero syntax/export issues. |
| **Live Express + Vite HTTP Health Check** | `curl -fsS http://127.0.0.1:3000/api/reliability/health`, `/api/auth/status`, `/` | **PASSED** | HTTP `200`, `{"status":"ok"}`, branding & auth status JSON valid, SPA `HTML_STATUS=200`. |

---

## 2. Detailed Node Test Breakdown (`30 / 30` Passing)

1. **`tests/backend.boot.test.ts` (9 / 9 passed)**
   - Config validation (`loadAppConfig` valid defaults + invalid port rejection).
   - Structured logger secret/key redaction (`apiKey`, `password`, `Bearer`, `mh_2fa_*`) & JSON log file write.
   - Live Ephemeral HTTP boot (`/api/reliability/health`, `/api/branding`, `/api/auth/status`, `/api/totp/auto/:projectId` 401 check).
   - RFC 6238 TOTP SHA1/SHA256/SHA512 generation + `otpauth://` URI parsing.
2. **`tests/csv_and_parsing.test.ts` (7 / 7 passed)**
   - `auditSmtpCsv`: rejects empty/whitespace input, enforces 5,000-row OOM limit, detects invalid syntax/duplicates/missing passwords, escapes `|` in Markdown tables.
   - `parseRecipientsBulk`: quoted commas, UTF-8/Bengali (`বাংলা`), BOM stripping, case-insensitive deduplication, and **5,500-row stress test**.
   - CSV formula injection neutralization across `csvSafeCell`, `buildSheetCsvExport`, `buildBusinessCsvExport`, and `buildBulkExportPayload`.
   - `analyzeWorkspaceFile`: parses valid CSV without mutating original file on disk (`fs.readFileSync` equality check).
3. **`tests/mock_smtp_protocol.test.ts` (4 / 4 passed)**
   - `probeSmtpPort`: captures `220` ESMTP banner on local `net.createServer` mock socket and confirms `tlsVerified === false` on non-465 port.
   - `nodemailer` against local mock SMTP: succeeds on `235` AUTH + `DATA` + `250 2.0.0 Ok`, rejects cleanly on `535` auth error, and surfaces `421` transient failure cleanly.
4. **`tests/reliability_and_recovery.test.ts` (4 / 4 passed)**
   - **BUG-001 Regression:** `loadState()` recovers intact snapshot from `state.json.bak` after primary JSON corruption; `dataVault` recovers accounts from `mh_data_vault.json.bak` after primary corruption.
   - `reliabilityEngine`: classifies permanent (`535`, SSRF blocked) vs transient (`ETIMEDOUT`, `ECONNRESET`) errors with backoff retry decision.
   - `reliabilityEngine`: atomic SHA-256 checkpoint write, backup creation, tamper detection, and automatic self-healing restore from valid backup.
5. **`tests/security_and_auth.test.ts` (6 / 6 passed)**
   - `scrypt` password hashing & timing-safe verification.
   - Brute-force 5-attempt lockout check for Master and Worker login.
   - Live HTTP RBAC checks (`401` unauthenticated, `403` Worker blocked from Master-only `/api/workers` and unauthorized tabs).
   - SSRF blocks for `127.0.0.1`, `0.0.0.0`, `localhost`, `localhost.localdomain`, `169.254.169.254`, `10.0.0.5`, `172.16.0.10`, `192.168.1.50`, `::1`, `::`, `fe80::1`, `metadata.google.internal` in both `sender.ts` and `mhItSuite.ts`.
   - HTML XSS sanitization (`<script>`, `<iframe>`, `on*=`, `javascript:`), merge-tag HTML escaping, and multi-token spintax convergence.
   - Live TOTP Auto API `/api/totp/auto/:projectId` (`401` on invalid key, `200` valid live 6-digit code with matching `X-API-Key`).

---

## 3. Blocked / Unexecuted Checks (Explicitly Marked)

| Requested Check | Status | Honest Reason / Blocker |
|---|---|---|
| **Python Lint (`ruff`) & Type Check (`mypy`)** | `BLOCKED` | `ruff`, `mypy`, and `pytest` binaries are not installed in this Linux container (`NO_PY_QA`). Compensated partially with `python3 -W error::SyntaxWarning -m py_compile` via `unittest`. |
| **Frontend ESLint (`eslint`)** | `BLOCKED` | `eslint` is not declared or installed in `package.json`; `"lint"` executes `tsc --noEmit` only. |
| **Database Model / SQLite / PostgreSQL Migrations** | `BLOCKED` (N/A) | Codebase uses JSON/CSV atomic file storage (`elis_data/*.json`, `elis_workspace/`), not a relational SQL DB or migration tool. |
| **Live External Gmail Login & Live SMTP Delivery** | `NEEDS_MANUAL_VERIFICATION` | Live `accounts.google.com` Playwright sign-in, external IMAP extraction, and real `smtp.gmail.com` delivery require operator credentials, 2FA/App Passwords, and outbound SMTP network reachability. |
| **7–8 Hour Long-Running Stability / Network Disconnect Soak Test** | `NEEDS_MANUAL_VERIFICATION` | Container test turns cannot execute multi-hour soak runs or unplug physical LAN interfaces; backoff/recovery logic was unit-tested locally instead. |
| **Windows 11 Desktop Bridge & EXE / Batch Watchdog** | `NEEDS_MANUAL_VERIFICATION` | Linux container cannot execute Windows `.bat`, `.cs`, `taskkill`, `START_WITH_WATCHDOG.bat`, or `watchdog_supervisor.py` OS process supervision against native Windows Explorer/Desktop. |
