# BUG TRACKER — Master Email Marketing & Automation Platform

**Last Updated:** 2026-12-14  
**Scope:** Phase 1 Autonomous Audit, Repair & Verification  
**Status Legend:** `OPEN` | `IN_PROGRESS` | `FIXED_PENDING_TEST` | `VERIFIED_FIXED` | `PARTIALLY_FIXED`

---

## Phase 1 Tracked Bugs & Resolutions

| ID | Severity | Location | Summary & Root Cause | Fix Applied | Verification Status |
|---|---|---|---|---|---|
| **BUG-001** | **CRITICAL** | `server/store.ts`<br>`server/dataVault.ts` | **Non-atomic `state.json` write & silent data wipe on corruption.** Direct `writeFileSync` risked file truncation; primary JSON parse failure wiped all stored accounts, sheets, and sales instead of restoring from backup. | Implemented unique `.tmp` + `fsyncSync` + `.bak` snapshot + `renameSync` writes, plus automatic `.bak` recovery in `loadState()` and `loadVault()`. | `VERIFIED_FIXED` (`tests/reliability_and_recovery.test.ts`) |
| **BUG-002** | **HIGH** | `server/mhItSuite.ts:267-393, 797-830` | **Missing SSRF validation on Bulk SMTP Checker & IMAP Extractor.** `trySmtpPort()` and `MinimalImapClient.connect()` dialed user hosts without checking loopback, link-local, or private RFC1918 targets. | Enforced `assertPublicSmtpHost()` prior to `nodemailer` dial in `trySmtpPort()` and `tls.connect()` in `MinimalImapClient.connect()`. | `VERIFIED_FIXED` (`tests/security_and_auth.test.ts`) |
| **BUG-003** | **HIGH** | `server/sheets.ts:1124-1134`<br>`server/accountSecurity.ts:1239-1246` | **CSV Formula Injection vulnerability in exports.** Leading `=`, `+`, `-`, `@`, `\t`, `\r` values were not neutralized before CSV export. | Updated `csvEscape()` and `esc()` to prefix leading formula triggers with `'`. | `VERIFIED_FIXED` (`tests/csv_and_parsing.test.ts`) |
| **BUG-004** | **HIGH** | `server/smtp.ts:181-182` | **SMTP wire transcript & credential debug leakage.** `testSmtpAuthentication()` set `debug: true, logger: true`, leaking verbose session transcripts to stdout. | Disabled `debug: false, logger: false` in `testSmtpAuthentication()`. | `VERIFIED_FIXED` (`server/smtp.ts` audit & `npm test`) |
| **BUG-005** | **HIGH** | `server/sender.ts:112-127` | **Stateful `/g` regex `.test()` bug in `resolveSpintax()`.** Calling `.test()` on `/\{([^{}]+)\}/g` across passes mutated `lastIndex`, risking skipped spintax blocks. | Replaced with fresh non-global `/\{[^{}]+\}/.test(out)` guard and convergence check (`if (next === out) break`). | `VERIFIED_FIXED` (`tests/security_and_auth.test.ts`) |
| **BUG-006** | **MEDIUM** | `server/sender.ts:47-115, 486-495` | **Incomplete SSRF IPv6/DNS resolution checks & unescaped HTML body risks.** Single-record DNS check & missing `::`/`0.0.0.0` blocks; campaign HTML lacked script/handler stripping. | Added `::`, `::0`, `0.0.0.0`, `localhost.localdomain` blocks, `dns.lookup(..., { all: true })`, and `sanitizeEmailHtml()` (`<script>`, `<iframe>`, `on*=`, `javascript:`). | `VERIFIED_FIXED` (`tests/security_and_auth.test.ts`) |
| **BUG-007** | **MEDIUM** | `elis_windows_bridge.py:2`<br>`server/system.ts:198` | **Python `SyntaxWarning: invalid escape sequence '\w'`.** Unescaped Windows path in triple-quoted docstring triggered warnings on strict compilation. | Converted docstring delimiters to raw docstrings (`r"""..."""`). | `VERIFIED_FIXED` (`tests/test_python_scripts.py` with `-W error::SyntaxWarning`) |
| **BUG-008** | **MEDIUM** | `server/system.ts:415-493` | **Duplicate dead code in generated Windows Bridge script.** `save_report_files`, `list_desktop_reports`, and `open_desktop_reports_folder` handlers were repeated twice verbatim. | Removed the duplicate block; verified single occurrence via automated test. | `VERIFIED_FIXED` (`tests/test_python_scripts.py`) |
| **BUG-009** | **MEDIUM** | `server/workspace.ts:327-340` | **Silent CSV parse catch fallback corrupted quoted commas.** `analyzeWorkspaceFile()` silently caught `parseCsvSync()` failures and fell back to `.split(',')`. | Replaced silent fallback with explicit descriptive error message. | `VERIFIED_FIXED` (`tests/csv_and_parsing.test.ts` & `tsc --noEmit`) |
| **BUG-010** | **MEDIUM** | `server/mhItSuite.ts:795-835, 1104-1116` | **IMAP socket timeout listener leak & positional UID mapping.** `MinimalImapClient.connect()` left `'timeout'` listener active after `secureConnect`; FETCH UID used positional array assumption only. | Added `settled` guard, removed `'error'`/`'timeout'` listeners on handshake completion, and extracted `UID <num>` from `* N FETCH (...)` lines first. | `VERIFIED_FIXED` (static audit + TypeScript check; live TLS IMAP handshake `NEEDS_MANUAL_VERIFICATION`) |
| **BUG-011** | **LOW** | `server.ts:201`<br>`server/auth.ts:42` | **Proxy IP fidelity & RAM-only session store.** Rate-limit IP detection lacked `trust proxy` setting; active login sessions reset on process restart. | Enabled `app.set('trust proxy', 1)` in `server.ts`. Persistent session store remains architectural backlog item (`state.json` or DB). | `PARTIALLY_FIXED` (`trust proxy` applied; session persistence `OPEN`) |

---

## Pre-Audit Verified Fixes (Baseline)

- `server/smtp.ts` (`probeSmtpPort` single timer cleanup & port `465`-only `tlsVerified`, `auditSmtpCsv` domain guard & Markdown table escaping, `generateFullSmtpHealthReport` dynamic host & zero-division guard).
- `server/mhJobRunner.ts` unexpected `export` Cloud Run build failure resolved cleanly.
