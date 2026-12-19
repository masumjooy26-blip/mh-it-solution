import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { pathToFileURL } from 'url';

if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('/ms-playwright')) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright';
  try {
    const homeCache = path.join(process.env.HOME || '/root', '.cache', 'ms-playwright');
    fs.mkdirSync(path.dirname(homeCache), { recursive: true });
    if (!fs.existsSync(homeCache)) {
      fs.symlinkSync('/ms-playwright', homeCache, 'junction');
    }
    const wwwCache = '/www-data-home/.cache/ms-playwright';
    fs.mkdirSync(path.dirname(wwwCache), { recursive: true });
    if (!fs.existsSync(wwwCache)) {
      fs.symlinkSync('/ms-playwright', wwwCache, 'junction');
    }
  } catch {
    // ignore read-only home/cache directories in non-root Cloud Run
  }
}
import { appConfig } from './server/core/config.ts';
import { logger, redactSensitiveMeta, requestLoggerMiddleware } from './server/core/logger.ts';
import { ensurePlaywrightChromiumInstalled, isPlaywrightBrowserReady } from './server/gmailBrowser.ts';
import {
  buildBulkExportPayload,
  buildGoogleSecurityLinks,
  buildPythonSmtpBotZipBuffer,
  generateStrongPassword,
  generateTotpFromBase32,
  importEmailsFromWorkspaceCsv,
  isAllowlistedGoogleUrl,
  parseAndImportBulkAccountsText,
  runAccountVerificationPipeline,
  type TotpHashAlgorithm,
} from './server/accountSecurity.ts';
import {
  computeLiveCodesForProject,
  createTotpProject,
  deleteTotpProject,
  exportTotpProjectJsonPayload,
  getTotpProjectById,
  importTotpProjectFromJson,
  listTotpProjects,
  updateTotpProject,
  verifyAndRunAutoTotpApi,
} from './server/totpProjects.ts';
import {
  analyzeContentWithGemini,
  runAgenticCommand,
  synthesizeSpeech,
  transcribeAudioCommand,
} from './server/ai.ts';
import {
  changeStoredPassword,
  extractBearerToken,
  getAuthConfigurationState,
  issueSessionToken,
  recordWorkerAuditAction,
  requireAuthMiddleware,
  requireMaster,
  requireTabAccess,
  resolveSessionContext,
  revokeSessionToken,
  setupInitialPassword,
  verifyMasterLoginPassword,
  verifyWorkerLogin,
} from './server/auth.ts';
import {
  addBusinessSale,
  buildBusinessCsvExport,
  deleteBusinessSale,
  getBusinessSnapshot,
  recordBusinessPayment,
  updateBusinessSettings,
} from './server/business.ts';
import {
  parseRecipientsBulk,
  runSmtpCampaignStream,
  verifySenderAccount,
} from './server/sender.ts';
import {
  createWorkerAccount,
  deleteWorkerAccount,
  getWorkersSnapshot,
  kickWorkerActiveSessions,
  updateWorkerAccount,
} from './server/workers.ts';
import {
  autoResumeInterruptedSheetJobs,
  buildSheetCsvExport,
  createCustomSheet,
  createSheetFolder,
  deleteCustomSheet,
  deleteSheetFolder,
  getCustomSheetForAdmin,
  getPublicSheetInfo,
  getPublicSheetUnlocked,
  getShareTrackerSnapshot,
  getSheetCheckJobStatus,
  issueAdminSheetSession,
  listCustomSheetsSummary,
  listSheetFolders,
  resolveSheetToken,
  resolveSheetTokenMeta,
  runSheetGmailCheck,
  shutdownSheetBackgroundJobs,
  startSheetCheckBackgroundJob,
  stopSheetCheckBackgroundJob,
  submitSheetJobCaptcha,
  unlockPublicSheet,
  updateCustomSheetAdmin,
  updatePublicSheetRows,
  updateSheetFolder,
} from './server/sheets.ts';
import { resolveApprovalDecision } from './server/executor.ts';
import {
  attachLanMeshWebSocket,
  getLanMeshStats,
  getLanNetworkInfo,
} from './server/lanMesh.ts';
import {
  auditSmtpCsv,
  generateFullSmtpHealthReport,
  probeSmtpPort,
  testSmtpAuthentication,
} from './server/smtp.ts';
import {
  type AccountSecurityProfile,
  addChatMessage,
  addHistoryLog,
  addPendingApproval,
  addReport,
  clearChatMessages,
  DEFAULT_BRANDING,
  getPublicBranding,
  loadState,
  sanitizeBrandingImage,
  sanitizeThemeId,
  saveState,
} from './server/store.ts';
import {
  buildFullProjectZipBuffer,
  buildSheetWorkspaceCodeZipBuffer,
  buildWindowsDesktopAppZipBuffer,
  checkWindowsBridgeHealth,
  dispatchToWindowsBridge,
  generateWindowsBridgeScript,
  getSheetWorkspaceSourceFiles,
  getSystemSnapshot,
} from './server/system.ts';
import {
  csvSafeCell,
  deleteWorkspaceReportFile,
  extractContactsFromRawText,
  listWorkspaceReportFiles,
  readWorkspaceReportFile,
  REPORTS_SUBDIR,
  runBulkSmtpCheckStream,
  runImapContactExtractStream,
  saveReportFilesToWorkspaceAndDesktop,
} from './server/mhItSuite.ts';
import {
  autoResumeInterruptedJobsIfNeeded,
  getPersistentJobsStatus,
  scanWorkspaceInputFolder,
  shutdownMhJobsGracefully,
  startImapBackgroundJob,
  startSmtpBackgroundJob,
  stopImapBackgroundJob,
  stopSmtpBackgroundJob,
} from './server/mhJobRunner.ts';
import { reliabilityEngine } from './server/reliabilityEngine.ts';
import {
  bulkImportContactsList,
  checkActiveStatusAcrossRecords,
  claimNextAccount,
  completeAccountExtraction,
  deleteAccountById,
  deleteRecordById,
  executeRealStepExtraction,
  getDataVaultAccounts,
  getDataVaultAuditLogs,
  getDataVaultRecords,
  getDataVaultStats,
  getVaultCheckpoints,
  registerAccountsFromRawText,
  requeueAccountForResume,
  saveImapStreamCheckpoint,
  saveSmtpJobCheckpoint,
  testAccountLiveCredentials,
  updateAccountCheckpoint,
} from './server/dataVault.ts';
import {
  analyzeWorkspaceFile,
  convertWorkspaceFile,
  copyOrMoveFile,
  createBackupSnapshot,
  createFolder,
  createZipArchive,
  ensureWorkspaceSeeded,
  extractZipArchive,
  type FileConvertTarget,
  findWorkspaceFiles,
  listWorkspaceEntries,
  renameWorkspaceFile,
  resolveSafePath,
  restoreBackupSnapshot,
  runWorkspacePythonBot,
  scanWorkspaceOptimization,
} from './server/workspace.ts';

export interface BackendBootOptions {
  skipVite?: boolean;
  skipWs?: boolean;
}

export async function createBackendServer(options: BackendBootOptions = {}) {
  try {
    ensureWorkspaceSeeded();
  } catch (err) {
    logger.warn('boot', 'Workspace seeding skipped', {
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  const httpServer = http.createServer(app);
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    next();
  });
  app.use(express.json({ limit: appConfig.maxJsonBodyLimit }));
  app.use(requestLoggerMiddleware());

  // Lightweight Cloud Run / Load Balancer Health Check Endpoints
  app.get(['/healthz', '/api/health'], (_req, res) => {
    res.status(200).json({
      ok: true,
      status: 'healthy',
      env: appConfig.nodeEnv,
      uptimeSec: Math.round(process.uptime()),
    });
  });

  // Allow Capacitor WebView, local origins, configured APP_URL, and *.ai.studio origins to call /api/*
  const configuredAppOrigin = (() => {
    try {
      return appConfig.appUrl ? new URL(appConfig.appUrl).origin : '';
    } catch {
      return '';
    }
  })();

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const isAllowedOrigin = Boolean(
      origin &&
        (origin.startsWith('capacitor://localhost') ||
          origin.startsWith('ionic://localhost') ||
          origin.startsWith('http://localhost') ||
          origin.startsWith('https://localhost') ||
          origin.startsWith('http://127.0.0.1') ||
          origin === 'https://mh-it-solution.ai.studio' ||
          (configuredAppOrigin && origin === configuredAppOrigin) ||
          /^https:\/\/[a-z0-9-]+\.ai\.studio$/i.test(origin))
    );
    if (origin && isAllowedOrigin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-API-Key, X-Requested-With'
      );
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  // Public Read-Only Branding (for Login Screen & Shared Worker Sheets)
  app.get('/api/branding', (_req, res) => {
    try {
      res.json({ branding: getPublicBranding() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load branding' });
    }
  });

  // Authentication Routes (Public)
  app.get('/api/auth/status', (req, res) => {
    try {
      const cfg = getAuthConfigurationState();
      const token = extractBearerToken(req);
      const ctx = resolveSessionContext(token);
      res.json({
        configured: cfg.configured,
        source: cfg.source,
        authenticated: Boolean(ctx),
        role: ctx?.role,
        displayName: ctx?.displayName,
        username: ctx?.username,
        avatarImage: ctx?.avatarImage,
        permissions: ctx?.permissions,
        branding: getPublicBranding(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Auth status check failed' });
    }
  });

  app.post('/api/auth/setup', (req, res) => {
    try {
      const password = String(req.body?.password || '');
      const result = setupInitialPassword(password);
      if (!result.ok) {
        return res.status(409).json({ error: result.error || 'Setup failed' });
      }
      const token = issueSessionToken({
        role: 'master',
        displayName: 'Abdulla Al Noman (Master)',
        username: 'master',
      });
      const ctx = resolveSessionContext(token);
      addHistoryLog({
        category: 'security',
        action: 'Master Software Login Password Configured',
        detail: 'First-run Master login password initialized securely',
        status: 'success',
      });
      res.json({
        token,
        authenticated: true,
        role: 'master',
        displayName: ctx?.displayName,
        username: ctx?.username,
        avatarImage: ctx?.avatarImage,
        permissions: ctx?.permissions,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Auth setup failed' });
    }
  });

  app.post('/api/auth/login', (req, res) => {
    try {
      const mode = req.body?.mode === 'worker' ? 'worker' : 'master';
      const password = String(req.body?.password || '');
      const username = String(req.body?.username || '').trim().toLowerCase();
      const clientIp = req.ip || 'local';

      if (mode === 'worker') {
        const wCheck = verifyWorkerLogin(username, password, clientIp);
        if (!wCheck.ok || !wCheck.worker) {
          return res.status(wCheck.retryAfterSeconds ? 429 : 401).json({
            error: wCheck.error || 'Invalid worker credentials',
            retryAfterSeconds: wCheck.retryAfterSeconds,
          });
        }
        const token = issueSessionToken({
          role: 'worker',
          displayName: wCheck.worker.name,
          username: wCheck.worker.username,
          workerId: wCheck.worker.id,
        });
        const ctx = resolveSessionContext(token);
        recordWorkerAuditAction(ctx || undefined, 'Worker Logged In', `Session started from ${clientIp}`);
        addHistoryLog({
          category: 'security',
          action: `Worker Logged In: ${wCheck.worker.name} (@${wCheck.worker.username})`,
          detail: `Tabs: ${wCheck.worker.permissions.allowedTabs.join(', ')}`,
          status: 'success',
        });
        return res.json({
          token,
          authenticated: true,
          role: 'worker',
          displayName: wCheck.worker.name,
          username: wCheck.worker.username,
          avatarImage: ctx?.avatarImage,
          permissions: wCheck.worker.permissions,
        });
      }

      const check = verifyMasterLoginPassword(password, clientIp);
      if (!check.ok) {
        return res.status(check.retryAfterSeconds ? 429 : 401).json({
          error: check.error || 'Invalid password',
          retryAfterSeconds: check.retryAfterSeconds,
        });
      }
      const token = issueSessionToken({
        role: 'master',
        displayName: 'Abdulla Al Noman (Master)',
        username: 'master',
      });
      const ctx = resolveSessionContext(token);
      addHistoryLog({
        category: 'security',
        action: 'Master Logged Into MHITSOLUTION Dashboard',
        detail: 'Full Master session started',
        status: 'success',
      });
      res.json({
        token,
        authenticated: true,
        role: 'master',
        displayName: ctx?.displayName,
        username: ctx?.username,
        avatarImage: ctx?.avatarImage,
        permissions: ctx?.permissions,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Login failed' });
    }
  });

  app.post('/api/auth/logout', (req, res) => {
    const token = extractBearerToken(req);
    if (token) {
      revokeSessionToken(token);
    }
    res.json({ loggedOut: true });
  });

  // Public Password-Protected Custom Worker Sheet Endpoints (1 Link = 1 Sheet)
  app.get('/api/sheets/public/:id/info', (req, res) => {
    try {
      const info = getPublicSheetInfo(req.params.id, req.ip || 'local');
      if (!info) {
        return res.status(404).json({ error: 'Sheet link not found or expired.' });
      }
      if ('paused' in info && info.paused) {
        return res.status(423).json({
          paused: true,
          error: 'This shared sheet is temporarily paused by Master Admin.',
        });
      }
      res.json(info);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sheet info' });
    }
  });

  app.post('/api/sheets/public/:id/unlock', (req, res) => {
    try {
      const password = String(req.body?.password || '');
      const clientIp = req.ip || 'local';
      const result = unlockPublicSheet(req.params.id, password, clientIp);
      if (!result.ok) {
        return res
          .status(
            result.paused
              ? 423
              : result.retryAfterSeconds
              ? 429
              : result.error?.includes('not found')
              ? 404
              : 401
          )
          .json({
            error: result.error || 'Incorrect password.',
            paused: result.paused,
            retryAfterSeconds: result.retryAfterSeconds,
          });
      }
      res.json({
        sheetToken: result.sheetToken,
        sheet: result.sheet,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Unlock failed' });
    }
  });

  app.get('/api/sheets/public/:id/rows', (req, res) => {
    const token = extractBearerToken(req);
    const meta = resolveSheetTokenMeta(token, req.params.id);
    if (!meta.valid) {
      return res.status(401).json({ error: 'Sheet is locked or paused. Enter password or contact Master Admin.' });
    }
    const sheet = getPublicSheetUnlocked(req.params.id, meta.isAdmin);
    if (!sheet) {
      return res.status(404).json({ error: 'Sheet not found or paused.' });
    }
    res.json({ sheet });
  });

  app.put('/api/sheets/public/:id/rows', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
      }
      const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const updated = updatePublicSheetRows(req.params.id, rows, req.ip || 'local', meta.isAdmin);
      res.json({ sheet: updated });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save sheet rows';
      res.status(msg.includes('paused') ? 423 : msg.includes('read-only') ? 403 : 400).json({ error: msg });
    }
  });

  app.post('/api/sheets/public/:id/check-stream', async (req, res) => {
    const token = extractBearerToken(req);
    const meta = resolveSheetTokenMeta(token, req.params.id);
    if (!meta.valid) {
      return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
    }
    const rowIds = Array.isArray(req.body?.rowIds) ? req.body.rowIds.map(String) : undefined;

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    let clientClosed = false;
    res.on('close', () => {
      clientClosed = true;
    });

    try {
      await runSheetGmailCheck({
        sheetId: req.params.id,
        rowIds,
        clientIp: req.ip || 'local',
        bypassPaused: meta.isAdmin,
        signal: controller.signal,
        onEvent: (event) => {
          if (!clientClosed && !res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(event) + '\n');
          }
        },
      });
    } catch (err) {
      if (!clientClosed && !res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'Sheet auto-check failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  app.post('/api/sheets/public/:id/check-start', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
      }
      const rowIds = Array.isArray(req.body?.rowIds) ? req.body.rowIds.map(String) : undefined;
      const checkMode = req.body?.checkMode === 'check_and_update' ? 'check_and_update' : 'check_only';
      const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : undefined;
      const autoGenerateNewPassword = Boolean(req.body?.autoGenerateNewPassword);
      const autoSetup2fa = Boolean(req.body?.autoSetup2fa);
      const resumeStopped = Boolean(req.body?.resumeStopped);

      const started = startSheetCheckBackgroundJob({
        sheetId: req.params.id,
        rowIds,
        checkMode,
        newPassword,
        autoGenerateNewPassword,
        autoSetup2fa,
        clientIp: req.ip || 'local',
        bypassPaused: meta.isAdmin,
        resumeStopped,
      });
      res.json({ ok: true, job: started.job, sheet: started.sheet });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start sheet background check';
      res.status(msg.includes('paused') ? 423 : msg.includes('disabled') ? 403 : 400).json({ error: msg });
    }
  });

  app.get('/api/sheets/public/:id/check-status', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
      }
      const status = getSheetCheckJobStatus(req.params.id, meta.isAdmin);
      res.json({ ok: true, job: status.job, sheet: status.sheet });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read job status' });
    }
  });

  app.post('/api/sheets/public/:id/check-captcha', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
      }
      const challengeId = typeof req.body?.challengeId === 'string' ? req.body.challengeId : undefined;
      const action = req.body?.action === 'skip' ? 'skip' : 'submit';
      const captchaText = typeof req.body?.captchaText === 'string' ? req.body.captchaText : '';

      const result = submitSheetJobCaptcha(req.params.id, {
        challengeId,
        action,
        captchaText,
      });
      res.json({ ok: true, job: result.job });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CAPTCHA submit failed' });
    }
  });

  app.post('/api/sheets/public/:id/check-stop', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet session expired or paused. Unlock again.' });
      }
      const result = stopSheetCheckBackgroundJob(req.params.id);
      res.json({ ok: true, stopped: result.stopped, job: result.job });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to stop background job' });
    }
  });

  app.get('/api/sheets/public/:id/export', (req, res) => {
    try {
      const token = extractBearerToken(req);
      const meta = resolveSheetTokenMeta(token, req.params.id);
      if (!meta.valid) {
        return res.status(401).json({ error: 'Sheet is locked or paused.' });
      }
      const payload = buildSheetCsvExport(req.params.id, req.ip || 'local', meta.isAdmin);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filename}"`);
      res.send(payload.content);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Export failed';
      res.status(msg.includes('paused') ? 423 : 404).json({ error: msg });
    }
  });

  // Shared Worker Worksheet — MH.it Bulk SMTP Checker, IMAP/Text Extractor & Desktop Reports
  app.post('/api/sheets/public/:id/mh-it/smtp-check-stream', async (req, res) => {
    const token = extractBearerToken(req);
    const meta = resolveSheetTokenMeta(token, req.params.id);
    if (!meta.valid) {
      return res.status(401).json({ error: 'Sheet is locked or paused.' });
    }
    const unlocked = getPublicSheetUnlocked(req.params.id, meta.isAdmin);
    if (!meta.isAdmin && !unlocked?.allowCheck) {
      return res.status(403).json({ error: 'Checking is disabled for this sheet by Master Admin.' });
    }
    const lines = Array.isArray(req.body?.lines) ? req.body.lines.map(String) : [];
    if (lines.length === 0) {
      return res.status(400).json({ error: 'Provide at least one SMTP line.' });
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      await runBulkSmtpCheckStream({
        lines,
        mailTo: String(req.body?.mailTo || 'yourmail@mail.com').trim(),
        workers: Number(req.body?.workers) || 6,
        timeoutSec: Number(req.body?.timeoutSec) || 12,
        ratePerSec: Number(req.body?.ratePerSec) || 0,
        dryRun: Boolean(req.body?.dryRun),
        signal: controller.signal,
        onEvent: (ev) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(ev) + '\n');
          }
        },
      });
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'SMTP check failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  app.post('/api/sheets/public/:id/mh-it/imap-extract-stream', async (req, res) => {
    const token = extractBearerToken(req);
    const meta = resolveSheetTokenMeta(token, req.params.id);
    if (!meta.valid) {
      return res.status(401).json({ error: 'Sheet is locked or paused.' });
    }
    const unlocked = getPublicSheetUnlocked(req.params.id, meta.isAdmin);
    if (!meta.isAdmin && !unlocked?.allowCheck) {
      return res.status(403).json({ error: 'Checking is disabled for this sheet by Master Admin.' });
    }
    const accountLines = Array.isArray(req.body?.accountLines)
      ? req.body.accountLines.map(String)
      : [];
    if (accountLines.length === 0) {
      return res.status(400).json({ error: 'Provide at least one IMAP account line.' });
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const folderMode =
      req.body?.folderMode === 'INBOX' || req.body?.folderMode === 'SENT'
        ? req.body.folderMode
        : 'BOTH';

    try {
      await runImapContactExtractStream({
        accountLines,
        folderMode,
        maxMsgsPerFolder: Number(req.body?.maxMsgsPerFolder ?? 500),
        workers: Number(req.body?.workers) || 4,
        domainFilter: String(req.body?.domainFilter || ''),
        lowercaseEmails: req.body?.lowercaseEmails !== false,
        autosave: req.body?.autosave !== false,
        signal: controller.signal,
        onEvent: (ev) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(ev) + '\n');
          }
        },
      });
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'IMAP extraction failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  app.post('/api/sheets/public/:id/mh-it/text-extract', async (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (!resolveSheetToken(token, req.params.id)) {
        return res.status(401).json({ error: 'Sheet is locked or paused.' });
      }
      const rawText = String(req.body?.rawText || '');
      if (!rawText.trim()) {
        return res.status(400).json({ error: 'Paste text or load file(s) first.' });
      }
      const extracted = extractContactsFromRawText({
        rawText,
        domainFilter: String(req.body?.domainFilter || ''),
        lowercaseEmails: req.body?.lowercaseEmails !== false,
      });

      const autosave = req.body?.autosave !== false;
      const payloads: Array<{ filename: string; content: string }> = [];
      let savedFiles: ReturnType<typeof listWorkspaceReportFiles> = [];
      let desktopMirrored = false;
      let desktopFolder: string | undefined;
      let desktopError: string | undefined;

      if (autosave && (extracted.emails.length > 0 || extracted.phones.length > 0)) {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(
          d.getHours()
        )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        if (extracted.emails.length > 0) {
          payloads.push({
            filename: `extracted_emails_${ts}.txt`,
            content: extracted.emails.join('\n') + '\n',
          });
        }
        if (extracted.phones.length > 0) {
          payloads.push({
            filename: `extracted_phones_${ts}.txt`,
            content: extracted.phones.join('\n') + '\n',
          });
        }
        const maxLen = Math.max(extracted.pairs.length, extracted.phones.length);
        const csvLines = ['email,name,domain,phone'];
        for (let i = 0; i < maxLen; i++) {
          const p = extracted.pairs[i];
          const ph = extracted.phones[i] || '';
          csvLines.push(
            [csvSafeCell(p?.email || ''), csvSafeCell(p?.name || ''), csvSafeCell(p?.domain || ''), csvSafeCell(ph)].join(',')
          );
        }
        payloads.push({
          filename: `extracted_contacts_${ts}.csv`,
          content: csvLines.join('\n') + '\n',
        });

        const saveRes = await saveReportFilesToWorkspaceAndDesktop(payloads, true);
        savedFiles = saveRes.savedFiles;
        desktopMirrored = saveRes.desktopMirrored;
        desktopFolder = saveRes.desktopFolder;
        desktopError = saveRes.desktopError;
      }

      res.json({
        ...extracted,
        reportPayloads: payloads,
        savedFiles,
        desktopMirrored,
        desktopFolder,
        desktopError,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Text extraction failed' });
    }
  });

  app.get('/api/sheets/public/:id/mh-it/reports', async (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (!resolveSheetToken(token, req.params.id)) {
        return res.status(401).json({ error: 'Sheet is locked or paused.' });
      }
      const files = listWorkspaceReportFiles();
      const desktopRes = await dispatchToWindowsBridge({ action: 'list_desktop_reports' }, 2000);
      res.json({
        reportsSubdir: REPORTS_SUBDIR,
        files,
        bridgeConnected: desktopRes.ok,
        desktopFolder: desktopRes.ok ? desktopRes.response?.folder : undefined,
        desktopFiles: desktopRes.ok ? desktopRes.response?.files || [] : [],
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list reports' });
    }
  });

  app.get('/api/sheets/public/:id/mh-it/reports/:filename', (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (!resolveSheetToken(token, req.params.id)) {
        return res.status(401).json({ error: 'Sheet is locked or paused.' });
      }
      const file = readWorkspaceReportFile(req.params.filename);
      if (req.query.download === '1') {
        const mime = file.filename.endsWith('.csv')
          ? 'text/csv; charset=utf-8'
          : 'text/plain; charset=utf-8';
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
        return res.send(file.content);
      }
      res.json(file);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Report not found' });
    }
  });

  app.post('/api/sheets/public/:id/mh-it/open-desktop-folder', async (req, res) => {
    try {
      const token = extractBearerToken(req);
      if (!resolveSheetToken(token, req.params.id)) {
        return res.status(401).json({ error: 'Sheet is locked or paused.' });
      }
      const bridgeRes = await dispatchToWindowsBridge({ action: 'open_desktop_reports_folder' }, 4000);
      if (!bridgeRes.ok) {
        return res.status(400).json({ error: bridgeRes.error || 'Windows Bridge is offline.' });
      }
      res.json(bridgeRes.response);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to open desktop folder' });
    }
  });

  // Public Watchdog Health Probe (unauthenticated local heartbeat only, no sensitive state)
  app.get('/api/reliability/health', (_req, res) => {
    reliabilityEngine.recordWatchdogHeartbeat();
    res.json({
      status: 'ok',
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      antiLagThrottleMs: reliabilityEngine.getAntiLagDelayMs(),
    });
  });

  // Auto 2FA TOTP API (Authenticated via scoped project X-API-Key / Bearer token / ?api_key=)
  const extractTotpApiKey = (req: express.Request): string => {
    const headerKey = req.headers['x-api-key'];
    if (typeof headerKey === 'string' && headerKey.trim()) return headerKey.trim();
    const authHdr = req.headers.authorization;
    if (typeof authHdr === 'string' && authHdr.toLowerCase().startsWith('bearer ')) {
      return authHdr.slice(7).trim();
    }
    const queryKey = req.query.api_key || req.query.key;
    if (typeof queryKey === 'string' && queryKey.trim()) return queryKey.trim();
    const bodyKey = (req.body as { apiKey?: unknown } | undefined)?.apiKey;
    return typeof bodyKey === 'string' ? bodyKey.trim() : '';
  };

  app.get('/api/totp/auto/:projectId', (req, res) => {
    try {
      const result = verifyAndRunAutoTotpApi({
        apiKey: extractTotpApiKey(req),
        projectId: req.params.projectId,
        labelFilter: typeof req.query.label === 'string' ? req.query.label : typeof req.query.email === 'string' ? req.query.email : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto TOTP API failed';
      res.status(msg.includes('Missing API') || msg.includes('Invalid API') ? 401 : msg.includes('paused') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  app.post('/api/totp/auto', (req, res) => {
    try {
      const body = req.body || {};
      const result = verifyAndRunAutoTotpApi({
        apiKey: extractTotpApiKey(req),
        projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
        labelFilter: typeof body.label === 'string' ? body.label : typeof body.email === 'string' ? body.email : undefined,
        directSecret: typeof body.secret === 'string' ? body.secret : typeof body.otpauthUri === 'string' ? body.otpauthUri : undefined,
        algorithm: typeof body.algorithm === 'string' ? body.algorithm : undefined,
        digits: typeof body.digits === 'number' ? body.digits : undefined,
        periodSeconds: typeof body.periodSeconds === 'number' ? body.periodSeconds : typeof body.period === 'number' ? body.period : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Auto TOTP API failed';
      res.status(msg.includes('Missing API') || msg.includes('Invalid API') ? 401 : msg.includes('paused') ? 403 : 400).json({ ok: false, error: msg });
    }
  });

  // Protect every /api/* endpoint (except auth status/setup/login/logout, public sheet token routes, watchdog health, and key-gated Auto TOTP API)
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      requireAuthMiddleware(req, res, next);
      return;
    }
    next();
  });

  app.post('/api/auth/change-password', requireMaster, (req, res) => {
    try {
      const { currentPassword, newPassword } = req.body || {};
      const result = changeStoredPassword(String(currentPassword || ''), String(newPassword || ''));
      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Failed to update password' });
      }
      addHistoryLog({
        category: 'security',
        action: 'Master Login Password Updated',
        detail: 'Master Admin updated dashboard login password',
        status: 'success',
      });
      res.json({ updated: true, source: result.source || 'stored' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Password change failed' });
    }
  });

  // Master-Only Branding, Theme & Custom Image Controls
  app.put('/api/branding', requireMaster, (req, res) => {
    try {
      const state = loadState();
      const current = getPublicBranding();
      const body = req.body || {};

      const nextTheme =
        typeof body.themeId === 'string'
          ? sanitizeThemeId(body.themeId) || current.themeId
          : current.themeId;

      const nextTitle =
        typeof body.brandTitle === 'string'
          ? body.brandTitle.trim().slice(0, 80) || DEFAULT_BRANDING.brandTitle
          : current.brandTitle;

      let nextAvatar = current.avatarImage;
      if (body.avatarImage === null || body.avatarImage === '') {
        nextAvatar = DEFAULT_BRANDING.avatarImage;
      } else if (typeof body.avatarImage === 'string') {
        nextAvatar = sanitizeBrandingImage(body.avatarImage);
      }

      let nextBackground = current.backgroundImage;
      if (body.backgroundImage === null || body.backgroundImage === '') {
        nextBackground = undefined;
      } else if (typeof body.backgroundImage === 'string') {
        nextBackground = sanitizeBrandingImage(body.backgroundImage);
      }

      const rawOpacity = Number(body.bgOpacity);
      const nextOpacity = Number.isFinite(rawOpacity)
        ? Math.min(45, Math.max(5, Math.round(rawOpacity)))
        : current.bgOpacity;

      state.branding = {
        themeId: nextTheme,
        brandTitle: nextTitle,
        avatarImage: nextAvatar,
        backgroundImage: nextBackground,
        bgOpacity: nextOpacity,
        applyToSharedSheets:
          typeof body.applyToSharedSheets === 'boolean'
            ? body.applyToSharedSheets
            : current.applyToSharedSheets,
        defaultDark:
          typeof body.defaultDark === 'boolean' ? body.defaultDark : current.defaultDark,
        updatedAt: new Date().toISOString(),
      };
      saveState(state);

      addHistoryLog({
        category: 'security',
        action: 'Master Admin Updated Dashboard Theme & Branding',
        detail: `Theme: ${state.branding.themeId} · Custom Photo: ${state.branding.backgroundImage ? 'Set' : 'None'} · ApplyToSheets=${state.branding.applyToSharedSheets}`,
        status: 'success',
      });

      res.json({ branding: state.branding });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save branding' });
    }
  });

  // Overview & State
  app.get('/api/overview', (_req, res) => {
    try {
      const state = loadState();
      const {
        authConfig: _redactedAuthConfig,
        workers: _redactedWorkers,
        customSheets: _redactedSheets,
        sheetFolders: _redactedFolders,
        sheetAccessLogs: _redactedSheetLogs,
        ...safeState
      } = state;
      const system = getSystemSnapshot(state.desktopTargetPath);
      const optimization = scanWorkspaceOptimization();
      res.json({
        system,
        optimization,
        state: safeState,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load overview' });
    }
  });

  // System & Desktop Bridge
  app.get('/api/system', (_req, res) => {
    try {
      const state = loadState();
      res.json(getSystemSnapshot(state.desktopTargetPath));
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read system' });
    }
  });

  app.get('/api/system/bridge-status', async (_req, res) => {
    try {
      const health = await checkWindowsBridgeHealth();
      res.json(health);
    } catch (err) {
      res.status(500).json({
        connected: false,
        url: 'http://127.0.0.1:8765',
        detail: err instanceof Error ? err.message : 'Bridge check failed',
      });
    }
  });

  app.get('/api/lan/info', (_req, res) => {
    try {
      res.json({
        network: getLanNetworkInfo(3000),
        stats: getLanMeshStats(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to inspect LAN info' });
    }
  });

  app.post('/api/system/target-path', (req, res) => {
    try {
      const targetPath = String(req.body?.targetPath || '').trim();
      if (!targetPath) return res.status(400).json({ error: 'Target path is required.' });
      const state = loadState();
      state.desktopTargetPath = targetPath;
      saveState(state);
      addHistoryLog({
        category: 'system',
        action: 'Updated Windows Agent Target Path',
        detail: targetPath,
        status: 'success',
      });
      res.json({ desktopTargetPath: targetPath });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update path' });
    }
  });

  app.get('/api/system/windows-bridge', (_req, res) => {
    const state = loadState();
    const script = generateWindowsBridgeScript(state.desktopTargetPath);
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="elis_windows_bridge.py"');
    res.send(script);
  });

  app.get('/api/system/mh-it-suite', (_req, res) => {
    const suitePath = path.join(process.cwd(), 'scripts', 'mh_it_suite.py');
    if (!fs.existsSync(suitePath)) {
      return res.status(404).json({ error: 'mh_it_suite.py script not found.' });
    }
    res.setHeader('Content-Type', 'text/x-python; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mh_it_suite.py"');
    res.sendFile(suitePath);
  });

  app.get('/api/system/export-project-zip', requireMaster, (_req, res) => {
    try {
      const state = loadState();
      const zipBuffer = buildFullProjectZipBuffer(state.desktopTargetPath);
      addHistoryLog({
        category: 'system',
        action: 'Exported Full mIT Project ZIP',
        detail: `Packaged ${zipBuffer.length} bytes for PC & Android deployment`,
        status: 'success',
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="mIT_Assistant_Project.zip"'
      );
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build project ZIP',
      });
    }
  });

  app.post('/api/system/request-action', requireMaster, (req, res) => {
    try {
      const { actionType, title, titleBn, description, descriptionBn, risk, payload } = req.body || {};
      if (!actionType || !title) {
        return res.status(400).json({ error: 'actionType and title are required.' });
      }
      const approval = addPendingApproval({
        actionType,
        title,
        titleBn: titleBn || title,
        description: description || title,
        descriptionBn: descriptionBn || description || title,
        risk: risk || 'medium',
        payload: payload || {},
        backupRequired: false,
      });
      res.json({ approval });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to queue action' });
    }
  });

  // Workspace File Management & Optimization
  app.get('/api/files/list', (_req, res) => {
    try {
      res.json({
        entries: listWorkspaceEntries(),
        scan: scanWorkspaceOptimization(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list files' });
    }
  });

  app.get('/api/files/scan', (_req, res) => {
    try {
      const scan = scanWorkspaceOptimization();
      addHistoryLog({
        category: 'file',
        action: 'Workspace Optimization Scan',
        detail: `${scan.duplicateGroups.length} duplicate group(s), ${scan.unnecessaryFiles.length} temp/log file(s)`,
        status: 'success',
      });
      res.json(scan);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Scan failed' });
    }
  });

  app.post('/api/files/upload', (req, res) => {
    try {
      const { filename, contentBase64, folder } = req.body || {};
      if (!filename || !contentBase64) {
        return res.status(400).json({ error: 'filename and contentBase64 are required.' });
      }
      const cleanName = path.basename(String(filename));
      const rel = folder ? `${String(folder).replace(/\/+$/, '')}/${cleanName}` : cleanName;
      const dst = resolveSafePath(rel);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const buf = Buffer.from(String(contentBase64), 'base64');
      fs.writeFileSync(dst, buf);
      addHistoryLog({
        category: 'file',
        action: `Uploaded File: ${rel}`,
        detail: `${buf.length} bytes added to ELIS Workspace`,
        status: 'success',
      });
      res.json({ relPath: rel, size: buf.length });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Upload failed' });
    }
  });

  app.post('/api/files/folder', (req, res) => {
    try {
      const folderPath = String(req.body?.folderPath || '').trim();
      if (!folderPath) return res.status(400).json({ error: 'folderPath is required.' });
      const created = createFolder(folderPath);
      res.json({ created });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder' });
    }
  });

  app.post('/api/files/rename', (req, res) => {
    try {
      const { relPath, newName } = req.body || {};
      if (!relPath || !newName) return res.status(400).json({ error: 'relPath and newName required.' });
      const result = renameWorkspaceFile(String(relPath), String(newName));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Rename failed' });
    }
  });

  app.post('/api/files/transfer', (req, res) => {
    try {
      const { srcRel, destFolderRel, mode } = req.body || {};
      if (!srcRel || (mode !== 'copy' && mode !== 'move')) {
        return res.status(400).json({ error: 'srcRel and valid mode (copy|move) required.' });
      }
      const result = copyOrMoveFile(String(srcRel), String(destFolderRel || ''), mode);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Transfer failed' });
    }
  });

  app.post('/api/files/zip', (req, res) => {
    try {
      const { paths, zipName } = req.body || {};
      if (!Array.isArray(paths) || paths.length === 0) {
        return res.status(400).json({ error: 'Select at least one file to compress.' });
      }
      const result = createZipArchive(paths.map(String), String(zipName || 'elis_bundle.zip'));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ZIP compression failed' });
    }
  });

  app.post('/api/files/extract', (req, res) => {
    try {
      const { zipPath, targetFolder } = req.body || {};
      if (!zipPath) return res.status(400).json({ error: 'zipPath is required.' });
      const result = extractZipArchive(String(zipPath), targetFolder ? String(targetFolder) : undefined);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'ZIP extraction failed' });
    }
  });

  app.post('/api/files/analyze', async (req, res) => {
    try {
      const { relPath, includeAi, lang } = req.body || {};
      if (!relPath) return res.status(400).json({ error: 'relPath is required.' });
      const parsed = analyzeWorkspaceFile(String(relPath));
      let aiSummary: string | undefined;
      if (includeAi && 'rawPreview' in parsed && parsed.rawPreview) {
        aiSummary = await analyzeContentWithGemini({
          filename: String(relPath),
          contentPreview: String(parsed.rawPreview),
          lang: lang === 'bn' ? 'bn' : 'en',
        });
      }
      addHistoryLog({
        category: 'file',
        action: `Analyzed File: ${relPath}`,
        detail: `${parsed.type.toUpperCase()} (${parsed.size} bytes)`,
        status: 'success',
      });
      res.json({ parsed, aiSummary });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Analysis failed' });
    }
  });

  app.post('/api/files/search', requireTabAccess('files'), async (req, res) => {
    try {
      const query = String(req.body?.query || '').trim();
      const ext = req.body?.ext ? String(req.body.ext).trim() : undefined;
      const includeLaptop = req.body?.includeLaptop !== false && req.auth?.role === 'master';
      const workspaceMatches = findWorkspaceFiles(query, ext);

      let laptopMatches: Array<{ name: string; path: string; size: number }> = [];
      let bridgeConnected = false;
      let bridgeNote = '';
      if (includeLaptop) {
        const bridgeRes = await dispatchToWindowsBridge(
          { action: 'find_files', query, ext: ext || '', folder: req.body?.folder || '' },
          6000
        );
        if (bridgeRes.ok && bridgeRes.response) {
          bridgeConnected = true;
          laptopMatches = Array.isArray(bridgeRes.response.matches)
            ? (bridgeRes.response.matches as Array<{ name: string; path: string; size: number }>)
            : [];
        } else {
          bridgeNote = bridgeRes.error || '';
        }
      }

      res.json({
        workspaceMatches,
        laptopMatches,
        bridgeConnected,
        bridgeNote,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Search failed' });
    }
  });

  app.post('/api/files/convert', requireTabAccess('files'), (req, res) => {
    try {
      const relPath = String(req.body?.relPath || '').trim();
      const targetFormat = String(req.body?.targetFormat || '').trim().toLowerCase();
      const outputRelPath = req.body?.outputRelPath ? String(req.body.outputRelPath) : undefined;
      if (!relPath) return res.status(400).json({ error: 'relPath is required.' });
      if (!['xlsx', 'csv', 'txt', 'json'].includes(targetFormat)) {
        return res.status(400).json({ error: 'targetFormat must be xlsx, csv, txt, or json.' });
      }
      const result = convertWorkspaceFile(relPath, targetFormat as FileConvertTarget, outputRelPath);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Conversion failed' });
    }
  });

  app.get('/api/files/download', requireTabAccess('files'), (req, res) => {
    try {
      const relPath = String(req.query?.relPath || '').trim();
      if (!relPath) return res.status(400).json({ error: 'relPath is required.' });
      const full = resolveSafePath(relPath);
      if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        return res.status(404).json({ error: 'File not found.' });
      }
      res.download(full, path.basename(full));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Download failed' });
    }
  });

  app.post('/api/files/run-python', requireMaster, async (req, res) => {
    try {
      const relPath = String(req.body?.relPath || '').trim();
      const args = Array.isArray(req.body?.args) ? req.body.args.map(String) : [];
      if (!relPath) return res.status(400).json({ error: 'relPath is required.' });
      const result = await runWorkspacePythonBot(relPath, args);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Python bot run failed' });
    }
  });

  app.post('/api/files/request-cleanup', (req, res) => {
    try {
      const { mode, paths } = req.body || {};
      if (mode === 'organize') {
        const approval = addPendingApproval({
          actionType: 'file_organize',
          title: 'Organize Workspace Root Files by Type',
          titleBn: 'ধরন অনুযায়ী ওয়ার্কস্পেস ফাইল সাজানো (Backup সহ)',
          description: 'Creates an automatic snapshot backup, then sorts root files into Data_CSV, Documents, Archives, and Logs_Temp.',
          descriptionBn: 'পরিবর্তনের আগে স্বয়ংক্রিয় ব্যাকআপ নিয়ে রুট ফোল্ডারের ফাইলগুলো আলাদা ফোল্ডারে সাজাবে।',
          risk: 'low',
          payload: { mode: 'organize' },
          backupRequired: true,
        });
        return res.json({ approval });
      }

      if (!Array.isArray(paths) || paths.length === 0) {
        return res.status(400).json({ error: 'No target files provided.' });
      }

      const isDup = mode === 'duplicates';
      const approval = addPendingApproval({
        actionType: isDup ? 'file_deduplicate' : 'file_delete',
        title: isDup
          ? `Remove ${paths.length} Duplicate File(s)`
          : `Delete ${paths.length} Selected/Temp File(s)`,
        titleBn: isDup
          ? `${paths.length}টি ডুপ্লিকেট ফাইল মুছে ফেলা (Backup সহ)`
          : `${paths.length}টি নির্বাচিত/অপ্রয়োজনীয় ফাইল মুছে ফেলা (Backup সহ)`,
        description: `Target files: ${paths.join(', ')}. An automatic backup will be saved before removal.`,
        descriptionBn: `টার্গেট ফাইল: ${paths.join(', ')}। মুছে ফেলার আগে স্বয়ংক্রিয় ব্যাকআপ রাখা হবে।`,
        risk: 'medium',
        payload: { paths },
        backupRequired: true,
      });
      res.json({ approval });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to queue cleanup' });
    }
  });

  // Backups
  app.post('/api/backups/restore', (req, res) => {
    try {
      const backupId = String(req.body?.backupId || '');
      if (!backupId) return res.status(400).json({ error: 'backupId is required.' });
      const result = restoreBackupSnapshot(backupId);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Restore failed' });
    }
  });

  // Gmail SMTP Diagnostics
  app.post('/api/smtp/probe', async (req, res) => {
    try {
      const host = String(req.body?.host || 'smtp.gmail.com').trim();
      const ports: number[] = Array.isArray(req.body?.ports)
        ? req.body.ports.map((p: unknown) => Number(p)).filter((p: number) => p > 0 && p < 65536)
        : [587, 465, 25];

      const results = await Promise.all(ports.map((p) => probeSmtpPort(host, p)));
      addHistoryLog({
        category: 'smtp',
        action: `SMTP Port Probe: ${host}`,
        detail: results.map((r) => `${r.port}:${r.reachable ? 'OPEN' : 'BLOCKED'}(${r.latencyMs}ms)`).join(' · '),
        status: results.some((r) => r.reachable) ? 'success' : 'warning',
      });
      res.json({ host, results });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'SMTP probe failed' });
    }
  });

  app.post('/api/smtp/auth-check', async (req, res) => {
    try {
      const { host, port, email, appPassword } = req.body || {};
      if (!email || !appPassword) {
        return res.status(400).json({ error: 'Email and App Password are required.' });
      }
      const result = await testSmtpAuthentication({
        host: String(host || 'smtp.gmail.com').trim(),
        port: Number(port || 587),
        email: String(email).trim(),
        appPassword: String(appPassword),
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'SMTP auth test failed' });
    }
  });

  app.post('/api/smtp/audit-csv', async (req, res) => {
    try {
      const { csvText, workspaceRelPath } = req.body || {};
      let content = typeof csvText === 'string' ? csvText : '';
      let sourceName = 'pasted_accounts.csv';

      if (!content && workspaceRelPath) {
        const full = resolveSafePath(String(workspaceRelPath));
        if (!fs.existsSync(full)) return res.status(404).json({ error: 'CSV file not found in workspace.' });
        content = fs.readFileSync(full, 'utf-8');
        sourceName = String(workspaceRelPath);
      }

      if (!content.trim()) {
        return res.status(400).json({ error: 'Provide CSV content or select a workspace CSV file.' });
      }

      const audit = await auditSmtpCsv(content, sourceName);
      res.json(audit);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'CSV audit failed' });
    }
  });

  app.post('/api/smtp/health-report', async (req, res) => {
    try {
      const { host, authCheckedEmail, authSuccess, csvSummary } = req.body || {};
      const result = await generateFullSmtpHealthReport({
        host: String(host || 'smtp.gmail.com').trim(),
        authCheckedEmail: authCheckedEmail ? String(authCheckedEmail) : undefined,
        authSuccess: typeof authSuccess === 'boolean' ? authSuccess : undefined,
        csvSummary,
      });
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Health report failed' });
    }
  });

  app.post('/api/smtp/backup-csvs', (_req, res) => {
    try {
      const csvFiles = listWorkspaceEntries()
        .filter((e) => !e.isDir && e.ext === '.csv')
        .map((e) => e.relPath);
      if (csvFiles.length === 0) {
        return res.status(400).json({ error: 'No CSV files found in workspace to backup.' });
      }
      const backup = createBackupSnapshot(csvFiles, 'Manual Gmail SMTP CSV backup');
      res.json({ backup });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'CSV backup failed' });
    }
  });

  app.post('/api/smtp/clean-csv', async (req, res) => {
    try {
      const relPath = String(req.body?.workspaceRelPath || 'gmail_smtp_accounts.csv');
      const full = resolveSafePath(relPath);
      if (!fs.existsSync(full)) {
        return res.status(404).json({ error: 'Target CSV file not found in workspace.' });
      }
      const raw = fs.readFileSync(full, 'utf-8');
      const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length < 2) {
        return res.status(400).json({ error: 'CSV has no data rows to clean.' });
      }

      // Take automatic backup BEFORE modifying CSV
      const backup = createBackupSnapshot([relPath], `Pre-clean automatic backup for ${relPath}`);

      const header = lines[0];
      const seenEmails = new Set<string>();
      const keptLines: string[] = [header];
      let removedCount = 0;

      for (let i = 1; i < lines.length; i++) {
        const firstCol = lines[i].split(',')[0]?.trim().toLowerCase() || '';
        const isEmailValid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(firstCol);
        if (!isEmailValid || seenEmails.has(firstCol)) {
          removedCount++;
          continue;
        }
        seenEmails.add(firstCol);
        keptLines.push(lines[i]);
      }

      fs.writeFileSync(full, keptLines.join('\n') + '\n', 'utf-8');
      addHistoryLog({
        category: 'smtp',
        action: `Cleaned SMTP CSV: ${relPath}`,
        detail: `Removed ${removedCount} duplicate/invalid row(s) · Auto-backup ${backup.id}`,
        status: 'success',
      });

      const refreshedAudit = await auditSmtpCsv(keptLines.join('\n'), relPath);
      res.json({
        relPath,
        removedCount,
        backup,
        audit: refreshedAudit,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'CSV clean failed' });
    }
  });

  app.post('/api/smtp/log-security-confirmation', (req, res) => {
    try {
      const { actionType, title, url } = req.body || {};
      addHistoryLog({
        category: 'security',
        action: `Google Security Confirmation Opened: ${String(title || actionType)}`,
        detail: `User directed to ${String(url || 'https://myaccount.google.com/security')} for manual confirmation`,
        status: 'success',
      });
      res.json({ logged: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to log action' });
    }
  });

  // MH.it Standalone Suite Endpoints (Bulk SMTP Checker, IMAP/Text Extractor, Desktop Reports)
  app.post('/api/mh-it/smtp-check-stream', requireTabAccess('smtp'), async (req, res) => {
    const lines = Array.isArray(req.body?.lines) ? req.body.lines.map(String) : [];
    if (lines.length === 0) {
      return res.status(400).json({ error: 'Provide at least one SMTP line.' });
    }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      await runBulkSmtpCheckStream({
        lines,
        mailTo: String(req.body?.mailTo || 'yourmail@mail.com').trim(),
        workers: Number(req.body?.workers) || 6,
        timeoutSec: Number(req.body?.timeoutSec) || 12,
        ratePerSec: Number(req.body?.ratePerSec) || 0,
        dryRun: Boolean(req.body?.dryRun),
        signal: controller.signal,
        onEvent: (ev) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(ev) + '\n');
          }
        },
      });
      recordWorkerAuditAction(req.auth, 'Ran MH.it Bulk SMTP Check', `${lines.length} entries`);
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'SMTP check failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  app.post('/api/mh-it/imap-extract-stream', requireTabAccess('smtp'), async (req, res) => {
    const accountLines = Array.isArray(req.body?.accountLines)
      ? req.body.accountLines.map(String)
      : [];
    if (accountLines.length === 0) {
      return res.status(400).json({ error: 'Provide at least one IMAP account line.' });
    }
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const folderMode =
      req.body?.folderMode === 'INBOX' || req.body?.folderMode === 'SENT'
        ? req.body.folderMode
        : 'BOTH';

    try {
      await runImapContactExtractStream({
        accountLines,
        folderMode,
        maxMsgsPerFolder: Number(req.body?.maxMsgsPerFolder ?? 500),
        workers: Number(req.body?.workers) || 4,
        domainFilter: String(req.body?.domainFilter || ''),
        lowercaseEmails: req.body?.lowercaseEmails !== false,
        autosave: req.body?.autosave !== false,
        signal: controller.signal,
        onEvent: (ev) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(ev) + '\n');
          }
        },
      });
      recordWorkerAuditAction(req.auth, 'Ran MH.it IMAP Contact Extract', `${accountLines.length} accounts`);
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'IMAP extraction failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });

  app.post('/api/mh-it/text-extract', requireTabAccess('smtp'), async (req, res) => {
    try {
      const rawText = String(req.body?.rawText || '');
      if (!rawText.trim()) {
        return res.status(400).json({ error: 'Paste text or load file(s) first.' });
      }
      const extracted = extractContactsFromRawText({
        rawText,
        domainFilter: String(req.body?.domainFilter || ''),
        lowercaseEmails: req.body?.lowercaseEmails !== false,
      });

      const autosave = req.body?.autosave !== false;
      const payloads: Array<{ filename: string; content: string }> = [];
      let savedFiles: ReturnType<typeof listWorkspaceReportFiles> = [];
      let desktopMirrored = false;
      let desktopFolder: string | undefined;
      let desktopError: string | undefined;

      if (autosave && (extracted.emails.length > 0 || extracted.phones.length > 0)) {
        const d = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const ts = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(
          d.getHours()
        )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
        if (extracted.emails.length > 0) {
          payloads.push({
            filename: `extracted_emails_${ts}.txt`,
            content: extracted.emails.join('\n') + '\n',
          });
        }
        if (extracted.phones.length > 0) {
          payloads.push({
            filename: `extracted_phones_${ts}.txt`,
            content: extracted.phones.join('\n') + '\n',
          });
        }
        const maxLen = Math.max(extracted.pairs.length, extracted.phones.length);
        const csvLines = ['email,name,domain,phone'];
        for (let i = 0; i < maxLen; i++) {
          const p = extracted.pairs[i];
          const ph = extracted.phones[i] || '';
          csvLines.push(
            [csvSafeCell(p?.email || ''), csvSafeCell(p?.name || ''), csvSafeCell(p?.domain || ''), csvSafeCell(ph)].join(',')
          );
        }
        payloads.push({
          filename: `extracted_contacts_${ts}.csv`,
          content: csvLines.join('\n') + '\n',
        });

        const saveRes = await saveReportFilesToWorkspaceAndDesktop(payloads, true);
        savedFiles = saveRes.savedFiles;
        desktopMirrored = saveRes.desktopMirrored;
        desktopFolder = saveRes.desktopFolder;
        desktopError = saveRes.desktopError;
      }

      res.json({
        ...extracted,
        reportPayloads: payloads,
        savedFiles,
        desktopMirrored,
        desktopFolder,
        desktopError,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Text extraction failed' });
    }
  });

  app.get('/api/mh-it/reports', async (_req, res) => {
    try {
      const files = listWorkspaceReportFiles();
      const desktopRes = await dispatchToWindowsBridge({ action: 'list_desktop_reports' }, 2000);
      res.json({
        reportsSubdir: REPORTS_SUBDIR,
        files,
        bridgeConnected: desktopRes.ok,
        desktopFolder: desktopRes.ok ? desktopRes.response?.folder : undefined,
        desktopFiles: desktopRes.ok ? desktopRes.response?.files || [] : [],
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list reports' });
    }
  });

  app.get('/api/mh-it/reports/:filename', (req, res) => {
    try {
      const file = readWorkspaceReportFile(req.params.filename);
      if (req.query.download === '1') {
        const mime = file.filename.endsWith('.csv')
          ? 'text/csv; charset=utf-8'
          : 'text/plain; charset=utf-8';
        res.setHeader('Content-Type', mime);
        res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
        return res.send(file.content);
      }
      res.json(file);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Report not found' });
    }
  });

  app.delete('/api/mh-it/reports/:filename', requireMaster, (req, res) => {
    try {
      deleteWorkspaceReportFile(req.params.filename);
      res.json({ deleted: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  app.post('/api/mh-it/reports/save-to-desktop', async (req, res) => {
    try {
      const rawFiles = Array.isArray(req.body?.files) ? req.body.files : [];
      let filesToSave: Array<{ filename: string; content: string }> = rawFiles
        .filter((f: unknown) => f && typeof f === 'object')
        .map((f: { filename?: unknown; content?: unknown }) => ({
          filename: String(f.filename || ''),
          content: String(f.content || ''),
        }))
        .filter((f: { filename: string }) => Boolean(f.filename));

      if (filesToSave.length === 0 && typeof req.body?.filename === 'string') {
        filesToSave = [readWorkspaceReportFile(req.body.filename)];
      } else if (filesToSave.length === 0) {
        const all = listWorkspaceReportFiles().slice(0, 20);
        filesToSave = all.map((f) => readWorkspaceReportFile(f.filename));
      }

      if (filesToSave.length === 0) {
        return res.status(400).json({ error: 'No report files found to save.' });
      }

      const saveRes = await saveReportFilesToWorkspaceAndDesktop(filesToSave, true);
      res.json(saveRes);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Desktop save failed' });
    }
  });

  app.post('/api/mh-it/reports/open-desktop-folder', async (_req, res) => {
    try {
      const bridgeRes = await dispatchToWindowsBridge({ action: 'open_desktop_reports_folder' }, 4000);
      if (!bridgeRes.ok) {
        return res.status(400).json({ error: bridgeRes.error || 'Windows Bridge is offline.' });
      }
      res.json(bridgeRes.response);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to open desktop folder' });
    }
  });

  // Decoupled Persistent Background Jobs (survive browser tab close / navigation / network drops)
  app.get('/api/mh-it/jobs/status', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getPersistentJobsStatus());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load job status' });
    }
  });

  app.post('/api/mh-it/jobs/smtp/start', requireTabAccess('smtp'), (req, res) => {
    try {
      const lines = Array.isArray(req.body?.lines) ? req.body.lines.map(String) : [];
      if (lines.length === 0) {
        return res.status(400).json({ error: 'Provide at least one SMTP line.' });
      }
      const smtp = startSmtpBackgroundJob({
        lines,
        mailTo: String(req.body?.mailTo || 'yourmail@mail.com').trim(),
        workers: Number(req.body?.workers) || 6,
        timeoutSec: Number(req.body?.timeoutSec) || 12,
        ratePerSec: Number(req.body?.ratePerSec) || 0,
        dryRun: Boolean(req.body?.dryRun),
        resume: Boolean(req.body?.resume),
      });
      recordWorkerAuditAction(
        req.auth,
        req.body?.resume ? 'Resumed Persistent MH.it SMTP Job' : 'Started Persistent MH.it SMTP Job',
        `${smtp.total} entries (${smtp.workers} workers)`
      );
      res.json({ ok: true, smtp });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start SMTP job' });
    }
  });

  app.post('/api/mh-it/jobs/imap/start', requireTabAccess('smtp'), (req, res) => {
    try {
      const accountLines = Array.isArray(req.body?.accountLines)
        ? req.body.accountLines.map(String)
        : [];
      if (accountLines.length === 0) {
        return res.status(400).json({ error: 'Provide at least one IMAP account line.' });
      }
      const folderMode =
        req.body?.folderMode === 'INBOX' || req.body?.folderMode === 'SENT'
          ? req.body.folderMode
          : 'BOTH';
      const imap = startImapBackgroundJob({
        accountLines,
        folderMode,
        maxMsgsPerFolder: Number(req.body?.maxMsgsPerFolder ?? 5000),
        workers: Number(req.body?.workers) || 6,
        domainFilter: String(req.body?.domainFilter || ''),
        lowercaseEmails: req.body?.lowercaseEmails !== false,
        autosave: req.body?.autosave !== false,
        resume: Boolean(req.body?.resume),
      });
      recordWorkerAuditAction(
        req.auth,
        req.body?.resume ? 'Resumed Persistent MH.it IMAP Job' : 'Started Persistent MH.it IMAP Job',
        `${imap.total} accounts (${imap.workers} workers)`
      );
      res.json({ ok: true, imap });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start IMAP job' });
    }
  });

  app.post('/api/mh-it/jobs/:kind/stop', requireTabAccess('smtp'), (req, res) => {
    try {
      const kind = String(req.params.kind || '').toLowerCase();
      if (kind === 'smtp') {
        const smtp = stopSmtpBackgroundJob();
        return res.json({ ok: true, smtp });
      }
      if (kind === 'imap') {
        const imap = stopImapBackgroundJob();
        return res.json({ ok: true, imap });
      }
      return res.status(400).json({ error: 'Unknown job kind (expected smtp or imap).' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to stop job' });
    }
  });

  app.post('/api/mh-it/jobs/scan-folder', requireTabAccess('smtp'), (req, res) => {
    try {
      const subdir = typeof req.body?.subdir === 'string' && req.body.subdir.trim()
        ? req.body.subdir.trim()
        : 'MH_it_Reports/input';
      const result = scanWorkspaceInputFolder(subdir);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Folder scan failed' });
    }
  });

  app.get('/api/mh-it/windows-app-zip', requireTabAccess('smtp'), (_req, res) => {
    try {
      const buf = buildWindowsDesktopAppZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="MH_it_Windows_Desktop_App.zip"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to bundle Windows Desktop App' });
    }
  });

  // Autonomous Processing, Crash Recovery & Reliability Engine Routes (Authenticated)

  app.get('/api/reliability/dashboard', requireTabAccess('smtp'), (_req, res) => {
    try {
      const status = getPersistentJobsStatus();
      res.json(status.reliability);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to get reliability dashboard' });
    }
  });

  app.get('/api/reliability/config', requireTabAccess('smtp'), (_req, res) => {
    res.json(reliabilityEngine.getConfig());
  });

  app.post('/api/reliability/config', requireMaster, (req, res) => {
    try {
      const updated = reliabilityEngine.updateConfig(req.body || {});
      res.json({ ok: true, config: updated });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update config' });
    }
  });

  app.post('/api/reliability/run-diagnostics', requireTabAccess('smtp'), async (_req, res) => {
    try {
      const results = await reliabilityEngine.runResilienceDiagnostics();
      res.json(results);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Diagnostics failed' });
    }
  });

  app.post('/api/reliability/auto-resume', requireTabAccess('smtp'), (_req, res) => {
    try {
      const result = autoResumeInterruptedJobsIfNeeded();
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Auto-resume failed' });
    }
  });

  app.post('/api/reliability/clean-temp', requireTabAccess('smtp'), (_req, res) => {
    try {
      const stats = reliabilityEngine.performSanitationCleanup();
      res.json({ ok: true, ...stats });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Cleanup failed' });
    }
  });

  // MH.it Enterprise Data Vault Routes (/api/vault/* — isolated from /api/accounts)
  app.get('/api/vault/stats', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getDataVaultStats());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Vault stats error' });
    }
  });

  app.get('/api/vault/accounts', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getDataVaultAccounts());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Vault accounts error' });
    }
  });

  app.post('/api/vault/accounts', requireTabAccess('smtp'), (req, res) => {
    try {
      const rawText = String(req.body?.rawText || '');
      if (!rawText.trim()) {
        return res.status(400).json({ error: 'Provide account lines in Format 1 or Format 2.' });
      }
      const result = registerAccountsFromRawText(rawText);
      res.json({ success: true, count: result.count, accounts: result.accounts });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register accounts' });
    }
  });

  app.delete('/api/vault/accounts/:id', requireTabAccess('smtp'), (req, res) => {
    try {
      const deleted = deleteAccountById(req.params.id);
      res.json({ success: deleted, deleted });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  app.post('/api/vault/accounts/:id/requeue', requireTabAccess('smtp'), (req, res) => {
    try {
      const resetUid = Boolean(req.body?.resetUid);
      const account = requeueAccountForResume(req.params.id, resetUid);
      if (!account) {
        return res.status(404).json({ error: 'Account not found in vault.' });
      }
      res.json({ success: true, account });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Requeue failed' });
    }
  });

  app.post('/api/vault/accounts/claim', requireTabAccess('smtp'), (_req, res) => {
    try {
      const account = claimNextAccount();
      res.json({ success: Boolean(account), account });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Claim failed' });
    }
  });

  app.post('/api/vault/accounts/:id/checkpoint', requireTabAccess('smtp'), (req, res) => {
    try {
      const result = updateAccountCheckpoint(
        req.params.id,
        String(req.body?.folderName || 'INBOX'),
        Number(req.body?.lastUid || 0),
        Array.isArray(req.body?.records) ? req.body.records : undefined
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Checkpoint save failed' });
    }
  });

  app.post('/api/vault/accounts/:id/complete', requireTabAccess('smtp'), (req, res) => {
    try {
      const ok = completeAccountExtraction(req.params.id);
      res.json({ success: ok });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Complete update failed' });
    }
  });

  app.post('/api/vault/accounts/step-extract', requireTabAccess('smtp'), async (req, res) => {
    try {
      const scopeRaw = String(req.body?.scope || 'All Mail');
      const scope: 'All Mail' | 'INBOX Only' | 'Sent Mail' =
        scopeRaw === 'INBOX Only'
          ? 'INBOX Only'
          : scopeRaw === 'Sent Mail'
          ? 'Sent Mail'
          : 'All Mail';
      const accountId =
        typeof req.body?.accountId === 'string' && req.body.accountId.trim()
          ? req.body.accountId.trim()
          : undefined;
      const result = await executeRealStepExtraction(accountId, scope);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        extractedCount: 0,
        lastUid: 0,
        error: err instanceof Error ? err.message : 'Step extraction failed',
      });
    }
  });

  app.post('/api/vault/accounts/:id/test-live', requireTabAccess('smtp'), async (req, res) => {
    try {
      const result = await testAccountLiveCredentials(req.params.id);
      res.json(result);
    } catch (err) {
      res.status(500).json({
        success: false,
        smtpOk: false,
        imapOk: false,
        detail: err instanceof Error ? err.message : 'Live credential check failed',
      });
    }
  });

  app.get('/api/vault/records', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getDataVaultRecords());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load vault records' });
    }
  });

  app.delete('/api/vault/records/:id', requireTabAccess('smtp'), (req, res) => {
    try {
      const idNum = Number(req.params.id);
      if (!Number.isFinite(idNum)) {
        return res.status(400).json({ error: 'Invalid record ID.' });
      }
      const deleted = deleteRecordById(idNum);
      res.json({ success: deleted, deleted });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Delete record failed' });
    }
  });

  app.post('/api/vault/records/bulk-import', requireTabAccess('smtp'), (req, res) => {
    try {
      const rawData = String(req.body?.rawData || '');
      if (!rawData.trim()) {
        return res.status(400).json({ error: 'Paste emails or contact rows first.' });
      }
      const sourceLabel = String(req.body?.sourceLabel || 'User Bulk Storage').trim();
      const result = bulkImportContactsList(rawData, sourceLabel);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk import failed' });
    }
  });

  app.post('/api/vault/records/check-active', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(checkActiveStatusAcrossRecords());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Active check failed' });
    }
  });

  app.get('/api/vault/audit', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getDataVaultAuditLogs());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Audit log fetch failed' });
    }
  });

  app.get('/api/vault/reports', requireTabAccess('smtp'), (_req, res) => {
    try {
      const files = listWorkspaceReportFiles().map((f) => ({
        filename: f.filename,
        size: f.size,
        updated_at: f.createdAt,
        download_url: `/api/mh-it/reports/${encodeURIComponent(f.filename)}?download=1`,
      }));
      res.json(files);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list vault reports' });
    }
  });

  app.get('/api/vault/checkpoints', requireTabAccess('smtp'), (_req, res) => {
    try {
      res.json(getVaultCheckpoints());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to read checkpoints' });
    }
  });

  app.post('/api/vault/checkpoints/smtp', requireTabAccess('smtp'), (req, res) => {
    try {
      saveSmtpJobCheckpoint(req.body?.job ?? null);
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save SMTP checkpoint' });
    }
  });

  app.post('/api/vault/checkpoints/imap', requireTabAccess('smtp'), (req, res) => {
    try {
      saveImapStreamCheckpoint(req.body?.job ?? null);
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save IMAP checkpoint' });
    }
  });

  app.post('/api/vault/ai/analyze', requireTabAccess('smtp'), async (req, res) => {
    try {
      const prompt = String(req.body?.prompt || '').trim();
      if (!prompt) {
        return res.status(400).json({ error: 'Prompt is required.' });
      }
      const context = req.body?.context ?? {};
      const aiText = await analyzeContentWithGemini({
        filename: 'mh_it_vault_context.json',
        contentPreview: `User Prompt: ${prompt}\n\nVault Snapshot:\n${JSON.stringify(context, null, 2)}`,
        lang: req.body?.lang === 'bn' ? 'bn' : 'en',
      });
      res.json({ result: aiText });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI analysis failed' });
    }
  });

  // Approval Decision Engine
  app.post('/api/approvals/:id/decision', requireMaster, async (req, res) => {
    try {
      const { id } = req.params;
      const decision = req.body?.decision;
      if (decision !== 'approve' && decision !== 'reject') {
        return res.status(400).json({ error: 'decision must be approve or reject.' });
      }
      const result = await resolveApprovalDecision(id, decision);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval resolution failed';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  // Dedicated Account Login, 2FA & Password Hub
  app.get('/api/accounts', (_req, res) => {
    try {
      const state = loadState();
      const profiles = state.accountProfiles.map((p) => ({
        ...p,
        links: buildGoogleSecurityLinks(p.email),
      }));
      res.json({ profiles });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load accounts' });
    }
  });

  app.post('/api/accounts', (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const label = String(req.body?.label || '').trim();
      const recoveryEmailRaw = String(req.body?.recoveryEmail || '').trim().toLowerCase();
      const recoveryEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recoveryEmailRaw)
        ? recoveryEmailRaw
        : undefined;
      const twoFactorStatus = req.body?.twoFactorStatus;
      const smtpHost = String(req.body?.smtpHost || 'smtp.gmail.com').trim() || 'smtp.gmail.com';
      const smtpPort = Number(req.body?.smtpPort) === 465 ? 465 : 587;
      const challengeFlag = Boolean(req.body?.challengeFlag);
      const notes = req.body?.notes ? String(req.body.notes).trim() : undefined;

      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Valid email address is required.' });
      }

      const state = loadState();
      if (state.accountProfiles.some((p) => p.email.toLowerCase() === email)) {
        return res.status(400).json({ error: 'This email is already in your security roster.' });
      }

      const validStatus: AccountSecurityProfile['twoFactorStatus'] =
        twoFactorStatus === 'enabled' || twoFactorStatus === 'pending_setup'
          ? twoFactorStatus
          : 'unknown';

      const profile: AccountSecurityProfile = {
        id: `acc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        email,
        label: label || email.split('@')[0],
        recoveryEmail,
        twoFactorStatus: validStatus,
        smtpHost,
        smtpPort,
        challengeFlag,
        lastStatus: challengeFlag ? 'challenge_required' : 'untested',
        appPasswordVerified: false,
        notes,
        createdAt: new Date().toISOString(),
      };

      state.accountProfiles = [profile, ...state.accountProfiles];
      saveState(state);

      addHistoryLog({
        category: 'security',
        action: `Added Account to Security Roster: ${email}`,
        detail: `Label: ${profile.label} · 2FA: ${profile.twoFactorStatus}`,
        status: 'success',
      });

      res.json({ profile: { ...profile, links: buildGoogleSecurityLinks(profile.email) } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to add account' });
    }
  });

  app.post('/api/accounts/import-csv', (req, res) => {
    try {
      const relPath = String(req.body?.workspaceRelPath || 'gmail_smtp_accounts.csv').trim();
      const result = importEmailsFromWorkspaceCsv(relPath);
      res.json({
        ...result,
        profiles: result.profiles.map((p) => ({
          ...p,
          links: buildGoogleSecurityLinks(p.email),
        })),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CSV import failed' });
    }
  });

  app.post('/api/accounts/bulk-import', (req, res) => {
    try {
      const rawText = String(req.body?.rawText || '');
      const sourceLabel = String(req.body?.sourceLabel || 'bulk_paste');
      const result = parseAndImportBulkAccountsText(rawText, sourceLabel);
      res.json({
        ...result,
        profiles: result.profiles.map((p) => ({
          ...p,
          links: buildGoogleSecurityLinks(p.email),
        })),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Bulk import failed' });
    }
  });

  app.post('/api/accounts/batch-verify', async (req, res) => {
    try {
      const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
      if (rawItems.length === 0) {
        return res.status(400).json({ error: 'Select or include at least one account to verify.' });
      }
      const allowedModes = new Set(['auto', 'gmail_login', 'smtp_only', 'change_password']);
      const checkMode = allowedModes.has(String(req.body?.checkMode || 'auto'))
        ? (String(req.body?.checkMode) as 'auto' | 'gmail_login' | 'smtp_only' | 'change_password')
        : 'auto';
      const batchNewPassword =
        typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
      const autoGenPw = Boolean(req.body?.autoGenerateNewPassword);
      const items = rawItems.map((item: Record<string, unknown>) => ({
        ...item,
        newPassword:
          typeof item?.newPassword === 'string' && item.newPassword.trim()
            ? item.newPassword.trim()
            : batchNewPassword
            ? batchNewPassword
            : checkMode === 'change_password' && autoGenPw
            ? generateStrongPassword(16, true).password
            : undefined,
      }));
      const result = await runAccountVerificationPipeline({
        items,
        maxRetries: req.body?.maxRetries,
        delaySeconds: req.body?.delaySeconds,
        limit: req.body?.limit,
        checkMode,
      });
      res.json({
        ...result,
        profiles: result.profiles.map((p) => ({
          ...p,
          links: buildGoogleSecurityLinks(p.email),
        })),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Batch verification failed' });
    }
  });

  app.post('/api/accounts/batch-verify-stream', async (req, res) => {
    const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
    if (rawItems.length === 0) {
      return res.status(400).json({ error: 'Select or include at least one account to check.' });
    }

    const allowedModes = new Set(['auto', 'gmail_login', 'smtp_only', 'change_password']);
    const checkMode = allowedModes.has(String(req.body?.checkMode || 'auto'))
      ? (String(req.body?.checkMode) as 'auto' | 'gmail_login' | 'smtp_only' | 'change_password')
      : 'auto';
    const batchNewPassword =
      typeof req.body?.newPassword === 'string' ? req.body.newPassword.trim() : '';
    const autoGenPw = Boolean(req.body?.autoGenerateNewPassword);
    const items = rawItems.map((item: Record<string, unknown>) => ({
      ...item,
      newPassword:
        typeof item?.newPassword === 'string' && item.newPassword.trim()
          ? item.newPassword.trim()
          : batchNewPassword
          ? batchNewPassword
          : checkMode === 'change_password' && autoGenPw
          ? generateStrongPassword(16, true).password
          : undefined,
    }));

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      await runAccountVerificationPipeline({
        items,
        maxRetries: req.body?.maxRetries,
        delaySeconds: req.body?.delaySeconds,
        limit: req.body?.limit,
        checkMode,
        signal: controller.signal,
        onEvent: (event) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(event) + '\n');
          }
        },
      });
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'Streaming check failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  app.post('/api/accounts/bulk-delete', requireTabAccess('accounts'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canDeleteRecords) {
        return res.status(403).json({ error: 'Permission denied: Master Admin disabled record deletion for your account.' });
      }
      const all = Boolean(req.body?.all);
      const ids: string[] = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
      const state = loadState();
      const beforeCount = state.accountProfiles.length;

      if (all) {
        state.accountProfiles = [];
      } else {
        const idSet = new Set(ids);
        state.accountProfiles = state.accountProfiles.filter((p) => !idSet.has(p.id));
      }

      const removedCount = beforeCount - state.accountProfiles.length;
      saveState(state);

      recordWorkerAuditAction(req.auth, 'Bulk Delete Accounts', `Removed ${removedCount} account(s)`);
      addHistoryLog({
        category: 'security',
        action: all ? 'Cleared All Accounts from Security Roster' : `Removed ${removedCount} Account(s)`,
        detail: `${removedCount} profile(s) removed from ELIS roster`,
        status: 'warning',
      });

      res.json({
        removedCount,
        profiles: state.accountProfiles.map((p) => ({
          ...p,
          links: buildGoogleSecurityLinks(p.email),
        })),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bulk delete failed' });
    }
  });

  app.post('/api/accounts/bulk-export', requireTabAccess('accounts'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canExportData) {
        return res.status(403).json({ error: 'Permission denied: Master Admin disabled data export for your account.' });
      }
      const format = req.body?.format === 'json' ? 'json' : 'csv';
      const verifiedOnly = Boolean(req.body?.verifiedOnly);
      const maskTotp = req.body?.maskTotp !== false;
      const sessionTotpSecrets =
        req.body?.sessionTotpSecrets && typeof req.body.sessionTotpSecrets === 'object'
          ? req.body.sessionTotpSecrets
          : {};

      const payload = buildBulkExportPayload({
        format,
        verifiedOnly,
        maskTotp,
        sessionTotpSecrets,
      });

      res.setHeader('Content-Type', payload.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${payload.filename}"`);
      res.send(payload.content);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Bulk export failed' });
    }
  });

  app.get('/api/accounts/export-python-bot', (_req, res) => {
    try {
      const zipBuffer = buildPythonSmtpBotZipBuffer();
      addHistoryLog({
        category: 'smtp',
        action: 'Exported Python SMTP & TOTP Bot Bundle',
        detail: `Packaged high_level_gmail_smtp_bot (${zipBuffer.length} bytes)`,
        status: 'success',
      });
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="high_level_gmail_smtp_bot_secure.zip"');
      res.send(zipBuffer);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Python bot export failed' });
    }
  });

  app.patch('/api/accounts/:id', (req, res) => {
    try {
      const { id } = req.params;
      const state = loadState();
      const idx = state.accountProfiles.findIndex((p) => p.id === id);
      if (idx === -1) {
        return res.status(404).json({ error: 'Account profile not found.' });
      }

      const current = state.accountProfiles[idx];
      const {
        label,
        recoveryEmail,
        twoFactorStatus,
        smtpHost,
        smtpPort,
        challengeFlag,
        markPasswordUpdated,
        appPasswordVerified,
        notes,
      } = req.body || {};

      if (typeof label === 'string' && label.trim()) {
        current.label = label.trim();
      }
      if (typeof recoveryEmail === 'string') {
        const cleanRec = recoveryEmail.trim().toLowerCase();
        current.recoveryEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanRec) ? cleanRec : undefined;
      }
      if (
        twoFactorStatus === 'unknown' ||
        twoFactorStatus === 'enabled' ||
        twoFactorStatus === 'pending_setup'
      ) {
        current.twoFactorStatus = twoFactorStatus;
      }
      if (typeof smtpHost === 'string' && smtpHost.trim()) {
        current.smtpHost = smtpHost.trim();
      }
      if (smtpPort === 465 || smtpPort === 587) {
        current.smtpPort = smtpPort;
      }
      if (typeof challengeFlag === 'boolean') {
        current.challengeFlag = challengeFlag;
        if (challengeFlag) {
          current.lastStatus = 'challenge_required';
          current.lastDetail = 'Isolated due to security/2FA challenge flag';
        } else if (current.lastStatus === 'challenge_required') {
          current.lastStatus = 'untested';
          current.lastDetail = '';
        }
      }
      if (markPasswordUpdated === true) {
        current.passwordUpdatedAt = new Date().toISOString();
      }
      if (typeof appPasswordVerified === 'boolean') {
        current.appPasswordVerified = appPasswordVerified;
        current.lastStatus = appPasswordVerified ? 'smtp_verified' : 'failed';
        if (appPasswordVerified) {
          current.lastVerifiedAt = new Date().toISOString();
        }
      }
      if (typeof notes === 'string') {
        current.notes = notes.trim();
      }

      state.accountProfiles[idx] = current;
      saveState(state);

      addHistoryLog({
        category: 'security',
        action: `Updated Account Security Status: ${current.email}`,
        detail: `2FA: ${current.twoFactorStatus} · App Password Verified: ${Boolean(
          current.appPasswordVerified
        )}`,
        status: 'success',
      });

      res.json({ profile: { ...current, links: buildGoogleSecurityLinks(current.email) } });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update account' });
    }
  });

  app.delete('/api/accounts/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canDeleteRecords) {
        return res.status(403).json({ error: 'Permission denied: Master Admin disabled record deletion for your account.' });
      }
      const { id } = req.params;
      const state = loadState();
      const target = state.accountProfiles.find((p) => p.id === id);
      if (!target) {
        return res.status(404).json({ error: 'Account profile not found.' });
      }
      state.accountProfiles = state.accountProfiles.filter((p) => p.id !== id);
      saveState(state);
      addHistoryLog({
        category: 'security',
        action: `Removed Account from Roster: ${target.email}`,
        detail: 'Metadata removed from ELIS security roster',
        status: 'warning',
      });
      res.json({ deleted: true, id });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete account' });
    }
  });

  app.post('/api/accounts/totp', (req, res) => {
    try {
      const body = req.body || {};
      const secret = String(body.otpauthUri || body.secret || '');
      const period = Number(body.periodSeconds ?? body.period ?? 30);
      const digits = Number(body.digits ?? 6);
      const algorithm = (String(body.algorithm || 'SHA1').toUpperCase() as TotpHashAlgorithm) || 'SHA1';
      const result = generateTotpFromBase32(secret, period, digits, algorithm);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'TOTP generation failed' });
    }
  });

  // 2FA JSON Projects & Auto API Management Routes
  app.get('/api/totp/projects', requireTabAccess('accounts'), (_req, res) => {
    try {
      res.json({ projects: listTotpProjects() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list 2FA JSON projects' });
    }
  });

  app.post('/api/totp/projects', requireTabAccess('accounts'), (req, res) => {
    try {
      const body = req.body || {};
      const result = createTotpProject({
        name: String(body.name || body.projectName || ''),
        description: typeof body.description === 'string' ? body.description : undefined,
        entries: Array.isArray(body.entries) ? body.entries : [],
        apiEnabled: body.apiEnabled !== false,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create 2FA JSON project' });
    }
  });

  app.post('/api/totp/projects/import-json', requireTabAccess('accounts'), (req, res) => {
    try {
      const body = req.body || {};
      const result = importTotpProjectFromJson({
        jsonText: typeof body.jsonText === 'string' ? body.jsonText : undefined,
        jsonData: body.jsonData,
        projectName: typeof body.projectName === 'string' ? body.projectName : undefined,
        targetProjectId: typeof body.targetProjectId === 'string' ? body.targetProjectId : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'JSON project import failed' });
    }
  });

  app.put('/api/totp/projects/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      const project = updateTotpProject(req.params.id, req.body || {});
      res.json({ project });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update 2FA JSON project' });
    }
  });

  app.delete('/api/totp/projects/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      const deleted = deleteTotpProject(req.params.id);
      if (!deleted) return res.status(404).json({ error: '2FA JSON project not found.' });
      res.json({ deleted: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete 2FA JSON project' });
    }
  });

  app.get('/api/totp/projects/:id/codes', requireTabAccess('accounts'), (req, res) => {
    try {
      const project = getTotpProjectById(req.params.id);
      if (!project) return res.status(404).json({ error: '2FA JSON project not found.' });
      res.json({
        projectId: project.id,
        projectName: project.name,
        codes: computeLiveCodesForProject(project),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compute project codes' });
    }
  });

  app.get('/api/totp/projects/:id/export', requireTabAccess('accounts'), (req, res) => {
    try {
      const exported = exportTotpProjectJsonPayload(req.params.id);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${exported.filename}"`);
      res.send(JSON.stringify(exported.payload, null, 2));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.post('/api/accounts/generate-password', (req, res) => {
    try {
      const length = Number(req.body?.length || 20);
      const includeSymbols = req.body?.includeSymbols !== false;
      const result = generateStrongPassword(length, includeSymbols);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Password generation failed' });
    }
  });

  // Custom Password-Protected Worker Excel Sheets (Admin Control)
  app.get('/api/sheets', requireTabAccess('accounts'), (_req, res) => {
    try {
      res.json({ sheets: listCustomSheetsSummary() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list sheets' });
    }
  });

  app.post('/api/sheets', requireTabAccess('accounts'), (req, res) => {
    try {
      const isMasterCaller = req.auth?.role === 'master';
      const sheet = createCustomSheet({
        title: String(req.body?.title || ''),
        password: String(req.body?.password || ''),
        allowEdit: req.body?.allowEdit !== false,
        allowCheck: req.body?.allowCheck !== false,
        folderId:
          isMasterCaller && typeof req.body?.folderId === 'string' && req.body.folderId.trim()
            ? req.body.folderId.trim()
            : undefined,
        assignedWorker:
          isMasterCaller && typeof req.body?.assignedWorker === 'string' && req.body.assignedWorker.trim()
            ? req.body.assignedWorker.trim()
            : undefined,
        enabled: isMasterCaller && typeof req.body?.enabled === 'boolean' ? req.body.enabled : true,
        notes:
          isMasterCaller && typeof req.body?.notes === 'string' && req.body.notes.trim()
            ? req.body.notes.trim()
            : undefined,
        themeId: isMasterCaller && typeof req.body?.themeId === 'string' ? req.body.themeId : undefined,
        bannerImage:
          isMasterCaller && typeof req.body?.bannerImage === 'string'
            ? req.body.bannerImage
            : undefined,
        rows: Array.isArray(req.body?.rows) ? req.body.rows : [],
        createdBy: req.auth?.displayName || 'Master Admin',
      });
      recordWorkerAuditAction(req.auth, 'Created Worker Sheet Link', sheet.title);
      res.json({ sheet });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create sheet' });
    }
  });

  // Master-Only Sheet Workspace Full Code Export & Embedded Admin Session Routes
  // (Static paths placed BEFORE /api/sheets/:id so they never collide with :id)
  app.get('/api/sheets/export-workspace-code', requireMaster, (_req, res) => {
    try {
      const buffer = buildSheetWorkspaceCodeZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="MH_it_Sheet_Workspace_Code.zip"'
      );
      res.send(buffer);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build sheet workspace code zip',
      });
    }
  });

  app.get('/api/sheets/workspace-source', requireMaster, (_req, res) => {
    try {
      const files = getSheetWorkspaceSourceFiles();
      res.json({ files });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load sheet workspace source',
      });
    }
  });

  app.post('/api/sheets/:id/admin-session', requireMaster, (req, res) => {
    try {
      const session = issueAdminSheetSession(req.params.id);
      res.json(session);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to open sheet session';
      res.status(msg.includes('not found') ? 404 : 500).json({ error: msg });
    }
  });

  app.get('/api/sheets/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      const detail = getCustomSheetForAdmin(req.params.id);
      if (!detail) {
        return res.status(404).json({ error: 'Custom sheet not found.' });
      }
      res.json({ sheet: detail });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load sheet' });
    }
  });

  app.put('/api/sheets/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      const isMasterCaller = req.auth?.role === 'master';
      const wantsBrandingEdit =
        req.body && ('themeId' in req.body || 'bannerImage' in req.body);
      const wantsAdminTrackerEdit =
        req.body &&
        ('folderId' in req.body ||
          'assignedWorker' in req.body ||
          'enabled' in req.body ||
          'notes' in req.body);
      if ((wantsBrandingEdit || wantsAdminTrackerEdit) && !isMasterCaller) {
        return res.status(403).json({
          error: 'Only Master Admin can customize shared sheet folders, access state, themes, or photos.',
        });
      }
      const result = updateCustomSheetAdmin(req.params.id, {
        title: typeof req.body?.title === 'string' ? req.body.title : undefined,
        password: typeof req.body?.password === 'string' ? req.body.password : undefined,
        allowEdit: typeof req.body?.allowEdit === 'boolean' ? req.body.allowEdit : undefined,
        allowCheck: typeof req.body?.allowCheck === 'boolean' ? req.body.allowCheck : undefined,
        folderId: isMasterCaller ? req.body?.folderId : undefined,
        assignedWorker: isMasterCaller ? req.body?.assignedWorker : undefined,
        enabled: isMasterCaller && typeof req.body?.enabled === 'boolean' ? req.body.enabled : undefined,
        notes: isMasterCaller ? req.body?.notes : undefined,
        themeId: isMasterCaller ? req.body?.themeId : undefined,
        bannerImage: isMasterCaller ? req.body?.bannerImage : undefined,
        rows: Array.isArray(req.body?.rows) ? req.body.rows : undefined,
      });
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update sheet';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/sheets/:id', requireTabAccess('accounts'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canDeleteRecords) {
        return res.status(403).json({
          error: 'Permission denied: Master Admin disabled record deletion for your account.',
        });
      }
      res.json(deleteCustomSheet(req.params.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete sheet';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  // Master-Only Admin Share Track & Folder Manager Routes
  app.get('/api/share-tracker', requireMaster, (_req, res) => {
    try {
      res.json(getShareTrackerSnapshot());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load share tracker' });
    }
  });

  app.get('/api/sheet-folders', requireMaster, (_req, res) => {
    try {
      res.json({ folders: listSheetFolders() });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list folders' });
    }
  });

  app.post('/api/sheet-folders', requireMaster, (req, res) => {
    try {
      const folder = createSheetFolder({
        name: String(req.body?.name || ''),
        color: typeof req.body?.color === 'string' ? req.body.color : undefined,
        description: typeof req.body?.description === 'string' ? req.body.description : undefined,
      });
      res.json({ folder });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create folder' });
    }
  });

  app.patch('/api/sheet-folders/:id', requireMaster, (req, res) => {
    try {
      const folder = updateSheetFolder(req.params.id, {
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        color: typeof req.body?.color === 'string' ? req.body.color : undefined,
        description:
          req.body && 'description' in req.body ? (req.body.description ?? null) : undefined,
      });
      res.json({ folder });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update folder';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/sheet-folders/:id', requireMaster, (req, res) => {
    try {
      res.json(deleteSheetFolder(req.params.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete folder';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/accounts/open-google', async (req, res) => {
    try {
      const url = String(req.body?.url || '').trim();
      const email = String(req.body?.email || '').trim();
      const actionLabel = String(req.body?.actionLabel || 'Google Security').trim();

      if (!isAllowlistedGoogleUrl(url)) {
        return res.status(400).json({
          error: 'Only official https://accounts.google.com and https://myaccount.google.com URLs are allowlisted.',
        });
      }

      const bridgeRes = await dispatchToWindowsBridge({ action: 'open_url', url });
      addHistoryLog({
        category: 'security',
        action: `Opened Google Security Action: ${actionLabel}`,
        detail: `${email ? email + ' · ' : ''}${
          bridgeRes.ok ? 'Launched via local Windows Bridge' : 'Opened in browser tab (Windows Bridge offline)'
        }`,
        status: 'success',
      });

      res.json({
        url,
        bridgeLaunched: bridgeRes.ok,
        bridgeDetail: bridgeRes.ok ? 'Launched in Windows default browser via Bridge' : bridgeRes.error,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to launch Google link' });
    }
  });

  // Business Hisab (Sales, Client Payments & Receivable Ledger)
  app.get('/api/business', requireTabAccess('business'), (_req, res) => {
    try {
      res.json(getBusinessSnapshot());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load business ledger' });
    }
  });

  app.patch('/api/business/settings', requireMaster, (req, res) => {
    try {
      const result = updateBusinessSettings({
        ledgerName: req.body?.ledgerName,
        defaultCurrency: req.body?.defaultCurrency,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update settings' });
    }
  });

  app.post('/api/business/sales', requireTabAccess('business'), (req, res) => {
    try {
      const result = addBusinessSale(req.body || {});
      recordWorkerAuditAction(
        req.auth,
        'Recorded Business Sale',
        `${result.sale.clientName} (${result.sale.quantity}x ${result.sale.itemName})`
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record sale' });
    }
  });

  app.post('/api/business/sales/:id/payment', requireTabAccess('business'), (req, res) => {
    try {
      const result = recordBusinessPayment(req.params.id, req.body || {});
      recordWorkerAuditAction(
        req.auth,
        'Recorded Client Payment',
        `${result.sale.clientName} · Remaining Due: ${result.sale.dueAmount}`
      );
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to record payment';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/business/sales/:id', requireTabAccess('business'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canDeleteRecords) {
        return res.status(403).json({ error: 'Permission denied: Master Admin disabled record deletion for your account.' });
      }
      const result = deleteBusinessSale(req.params.id);
      recordWorkerAuditAction(req.auth, 'Deleted Business Entry', `Entry ID: ${req.params.id}`);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete entry';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.get('/api/business/export', requireTabAccess('business'), (req, res) => {
    try {
      if (req.auth?.role === 'worker' && !req.auth.permissions.canExportData) {
        return res.status(403).json({ error: 'Permission denied: Master Admin disabled data export for your account.' });
      }
      const csv = buildBusinessCsvExport();
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="MHITSOLUTION_Business_Hisab.csv"');
      res.send(csv);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  // Master Control: Worker Accounts, Permissions & Activity Monitor (Master Admin Only)
  app.get('/api/workers', requireMaster, (_req, res) => {
    try {
      res.json(getWorkersSnapshot());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load workers' });
    }
  });

  app.post('/api/workers', requireMaster, (req, res) => {
    try {
      res.json(createWorkerAccount(req.body || {}));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create worker' });
    }
  });

  app.patch('/api/workers/:id', requireMaster, (req, res) => {
    try {
      res.json(updateWorkerAccount(req.params.id, req.body || {}));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update worker';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.post('/api/workers/:id/kick', requireMaster, (req, res) => {
    try {
      res.json(kickWorkerActiveSessions(req.params.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to terminate worker session';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  app.delete('/api/workers/:id', requireMaster, (req, res) => {
    try {
      res.json(deleteWorkerAccount(req.params.id));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete worker';
      res.status(msg.includes('not found') ? 404 : 400).json({ error: msg });
    }
  });

  // Advance SMTP Data Sender (Marketing & Bulk Mail Campaigns)
  app.get('/api/sender/campaigns', requireTabAccess('sender'), (_req, res) => {
    try {
      const state = loadState();
      res.json({ campaigns: state.senderCampaigns || [] });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load campaigns' });
    }
  });

  app.post('/api/sender/parse-recipients', requireTabAccess('sender'), (req, res) => {
    try {
      const rawText = String(req.body?.rawText || '');
      res.json(parseRecipientsBulk(rawText));
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to parse recipients' });
    }
  });

  app.post('/api/sender/verify-smtp', requireTabAccess('sender'), async (req, res) => {
    try {
      const result = await verifySenderAccount(req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'SMTP verify failed' });
    }
  });

  app.post('/api/sender/send-stream', requireTabAccess('sender'), async (req, res) => {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const controller = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      await runSmtpCampaignStream({
        campaignName: req.body?.campaignName,
        senders: Array.isArray(req.body?.senders) ? req.body.senders : [],
        recipients: Array.isArray(req.body?.recipients) ? req.body.recipients : [],
        subject: String(req.body?.subject || ''),
        htmlBody: String(req.body?.htmlBody || ''),
        textBody: req.body?.textBody ? String(req.body.textBody) : undefined,
        unsubscribeHeader: req.body?.unsubscribeHeader ? String(req.body.unsubscribeHeader) : undefined,
        delayMs: req.body?.delayMs,
        jitterMs: req.body?.jitterMs,
        rotateAfter: req.body?.rotateAfter,
        attachments: Array.isArray(req.body?.attachments) ? req.body.attachments : undefined,
        auth: req.auth,
        signal: controller.signal,
        onEvent: (event) => {
          if (!res.writableEnded && !res.destroyed) {
            res.write(JSON.stringify(event) + '\n');
          }
        },
      });
    } catch (err) {
      if (!res.writableEnded && !res.destroyed) {
        res.write(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'SMTP Data Sender campaign failed',
          }) + '\n'
        );
      }
    } finally {
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  });

  // Reports Generator
  app.post('/api/reports/generate', (req, res) => {
    try {
      const reportType = req.body?.type;
      if (reportType === 'system_health') {
        const sys = getSystemSnapshot();
        const markdown = [
          '# PC System Health Report',
          `Captured: ${sys.capturedAt}`,
          `- Host: ${sys.hostname} (${sys.platform} ${sys.arch})`,
          `- CPU: ${sys.cpuModel} (${sys.cpuCores} cores, ~${sys.cpuUsageEstimatePercent}% load)`,
          `- Memory: ${(sys.memory.usedBytes / 1073741824).toFixed(2)} GB / ${(sys.memory.totalBytes / 1073741824).toFixed(2)} GB (${sys.memory.usedPercent}%)`,
          `- Disk: ${(sys.disk.usedBytes / 1073741824).toFixed(2)} GB / ${(sys.disk.totalBytes / 1073741824).toFixed(2)} GB (${sys.disk.usedPercent}%)`,
          `- Uptime: ${Math.floor(sys.uptimeSeconds / 60)} min`,
        ].join('\n');
        const report = addReport({
          type: 'system_health',
          title: `PC System Health (${sys.hostname})`,
          summary: `CPU ${sys.cpuUsageEstimatePercent}% · RAM ${sys.memory.usedPercent}% · Disk ${sys.disk.usedPercent}%`,
          metrics: [
            { label: 'CPU Load', value: `${sys.cpuUsageEstimatePercent}%` },
            { label: 'RAM Used', value: `${sys.memory.usedPercent}%` },
            { label: 'Disk Used', value: `${sys.disk.usedPercent}%` },
            { label: 'Processes', value: String(sys.processes.length) },
          ],
          markdown,
        });
        return res.json({ report });
      }

      const scan = scanWorkspaceOptimization();
      const markdown = [
        '# File Optimization Report',
        `Generated: ${new Date().toISOString()}`,
        `- Total Files: ${scan.totalFiles}`,
        `- Duplicate Groups: ${scan.duplicateGroups.length}`,
        `- Reclaimable Duplicate Space: ${(scan.potentialDuplicateSavingsBytes / 1024).toFixed(1)} KB`,
        `- Unnecessary/Temp Files: ${scan.unnecessaryFiles.length}`,
        '',
        '## Duplicate Groups',
        ...scan.duplicateGroups.map((g, i) => `${i + 1}. ${g.files.join(' == ')} (${g.size} bytes)`),
      ].join('\n');
      const report = addReport({
        type: 'file_optimization',
        title: 'File Optimization & Duplicate Audit',
        summary: `${scan.totalFiles} files scanned · ${scan.duplicateGroups.length} duplicate group(s) · ${scan.unnecessaryFiles.length} temp/log files`,
        metrics: [
          { label: 'Total Files', value: String(scan.totalFiles) },
          { label: 'Duplicate Groups', value: String(scan.duplicateGroups.length) },
          { label: 'Reclaimable', value: `${(scan.potentialDuplicateSavingsBytes / 1024).toFixed(1)} KB` },
          { label: 'Temp/Logs', value: String(scan.unnecessaryFiles.length) },
        ],
        markdown,
      });
      res.json({ report });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Report generation failed' });
    }
  });

  // Gemini Agentic AI Command Core, Memory, Transcription & TTS
  app.post('/api/ai/command', async (req, res) => {
    try {
      const command = String(req.body?.command || '').trim();
      const lang = req.body?.lang === 'bn' ? 'bn' : 'en';
      const viaVoice = Boolean(req.body?.viaVoice);
      if (!command) return res.status(400).json({ error: 'Command cannot be empty.' });

      const priorHistory = loadState().chatMessages;

      const agenticResult = await runAgenticCommand({
        command,
        preferredLang: lang,
        chatHistory: priorHistory,
        operatorAuth: req.auth,
      });

      const userMessage = addChatMessage({
        role: 'user',
        text: command,
        viaVoice,
      });

      const assistantMessage = addChatMessage({
        role: 'assistant',
        text: agenticResult.reply,
        viaVoice,
        toolTraces: agenticResult.toolTraces,
        approvalQueued: agenticResult.approvalQueued,
      });

      addHistoryLog({
        category: 'ai',
        action: `Agentic Command (${agenticResult.toolTraces.length} tool call${
          agenticResult.toolTraces.length === 1 ? '' : 's'
        })`,
        detail: command.slice(0, 120),
        status: 'success',
      });

      res.json({
        reply: agenticResult.reply,
        toolTraces: agenticResult.toolTraces,
        approvalQueued: agenticResult.approvalQueued,
        navigateToTab: agenticResult.navigateToTab,
        userMessage,
        assistantMessage,
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'AI command failed' });
    }
  });

  app.delete('/api/ai/history', (_req, res) => {
    try {
      clearChatMessages();
      addHistoryLog({
        category: 'ai',
        action: 'Cleared Chat Conversation Memory',
        detail: 'Agentic chat memory reset by operator',
        status: 'success',
      });
      res.json({ cleared: true });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear chat history' });
    }
  });

  app.post('/api/ai/transcribe', async (req, res) => {
    try {
      const { audioBase64, mimeType } = req.body || {};
      if (!audioBase64) return res.status(400).json({ error: 'audioBase64 is required.' });
      const transcript = await transcribeAudioCommand(String(audioBase64), String(mimeType || 'audio/webm'));
      res.json({ transcript });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Audio transcription failed' });
    }
  });

  app.post('/api/ai/speak', async (req, res) => {
    try {
      const text = String(req.body?.text || '').trim();
      if (!text) return res.status(400).json({ error: 'text is required.' });
      const audioBase64 = await synthesizeSpeech(text);
      res.json({ audioBase64, mimeType: 'audio/wav' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Speech synthesis failed' });
    }
  });

  // Ensure Express API errors (like payload too large or invalid JSON) always return JSON
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api/')) {
      const msg = err instanceof Error ? err.message : 'Request processing error';
      const status =
        typeof (err as { status?: number })?.status === 'number'
          ? (err as { status: number }).status
          : 400;
      res.status(status).json({ error: msg });
      return;
    }
    next(err);
  });

  // Vite or Static Dist
  if (!options.skipVite) {
    if (appConfig.nodeEnv !== 'production') {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          allowedHosts: true,
          hmr: process.env.DISABLE_HMR !== 'true',
          ws: { server: httpServer },
          watch: process.env.DISABLE_HMR === 'true' ? null : {},
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distPath = path.resolve(process.cwd(), 'dist');
      const indexHtmlPath = path.join(distPath, 'index.html');
      if (fs.existsSync(distPath)) {
        app.use(express.static(distPath));
      }
      app.get('*', (req, res) => {
        if (fs.existsSync(indexHtmlPath)) {
          res.sendFile(indexHtmlPath);
          return;
        }
        if (req.path === '/' || req.accepts('html')) {
          res
            .status(200)
            .type('html')
            .send(
              '<!doctype html><html><head><title>Server Ready</title></head><body><h1>Backend Ready</h1><p>Static frontend bundle not built yet. Run <code>npm run build</code>.</p></body></html>'
            );
          return;
        }
        res.status(404).json({ error: 'Not found' });
      });
    }
  }

  if (!options.skipWs) {
    attachLanMeshWebSocket(httpServer);
  }

  return { app, httpServer };
}

export function parseCliNetworkFlags(argv: string[]): { port?: number; host?: string } {
  const result: { port?: number; host?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--port' && i + 1 < argv.length) {
      const n = Number(argv[i + 1]);
      if (Number.isInteger(n) && n >= 0 && n <= 65535) result.port = n;
    } else if (arg.startsWith('--port=')) {
      const n = Number(arg.slice('--port='.length));
      if (Number.isInteger(n) && n >= 0 && n <= 65535) result.port = n;
    } else if (arg === '--host' && i + 1 < argv.length) {
      const h = argv[i + 1].trim();
      if (h) result.host = h;
    } else if (arg.startsWith('--host=')) {
      const h = arg.slice('--host='.length).trim();
      if (h) result.host = h;
    }
  }
  return result;
}

export async function startServer() {
  const { app, httpServer } = await createBackendServer();
  const cliFlags = parseCliNetworkFlags(process.argv.slice(2));
  const requestedPort = cliFlags.port ?? appConfig.port;
  const host = cliFlags.host || appConfig.host || '0.0.0.0';
  let secondaryServer: http.Server | null = null;
  let fellBackTo3000 = false;

  const onListening = (boundPort: number) => {
    logger.info('boot', `mIT Control Center server running on http://${host}:${boundPort}`, {
      env: appConfig.nodeEnv,
      logLevel: appConfig.logLevel,
      logFormat: appConfig.logFormat,
    });
    if (appConfig.logFormat === 'json') {
      console.log(`[boot] Listening on http://${host}:${boundPort} (env=${appConfig.nodeEnv})`);
    }

    // If Cloud Run env provided PORT!=3000 (e.g. 8080) and it bound cleanly without nginx,
    // also listen on 3000 if available so proxy/healthchecks targeting either port succeed.
    if (boundPort !== 3000 && !cliFlags.port && !secondaryServer) {
      const extra = http.createServer(app);
      secondaryServer = extra;
      extra.on('error', () => {
        // Port 3000 already bound or unavailable; primary port is healthy
        if (secondaryServer === extra) {
          secondaryServer = null;
        }
      });
      extra.once('listening', () => {
        logger.info('boot', `Secondary listener also bound on http://${host}:3000`);
      });
      extra.listen(3000, host);
    }

    if (appConfig.nodeEnv === 'production' && !isPlaywrightBrowserReady()) {
      setTimeout(() => {
        void ensurePlaywrightChromiumInstalled()
          .then((exe) => {
            if (exe) {
              logger.info('boot', 'Headless Chromium ready for cloud checks');
            }
          })
          .catch((err) => {
            logger.warn('boot', 'Background Chromium warm-up skipped (will retry on first check)', {
              error: err instanceof Error ? err.message : String(err),
            });
          });
      }, 2000).unref();
    }

    if (appConfig.enableAutoResume) {
      setTimeout(() => {
        try {
          const resumeStatus = autoResumeInterruptedJobsIfNeeded();
          const sheetResume = autoResumeInterruptedSheetJobs();
          if (resumeStatus.resumedSmtp || resumeStatus.resumedImap || sheetResume.resumedSheetIds.length > 0) {
            logger.info('reliability', 'Auto-resumed interrupted background processing', {
              ...resumeStatus,
              resumedSheetIds: sheetResume.resumedSheetIds,
            });
          }
        } catch (err) {
          logger.warn('reliability', 'Auto-resume check warning', {
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }, 1200).unref();
    }
  };

  httpServer.once('listening', () => {
    const addr = httpServer.address();
    const actualPort = typeof addr === 'object' && addr ? addr.port : fellBackTo3000 ? 3000 : requestedPort;
    onListening(actualPort);
  });

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE' && requestedPort !== 3000 && !fellBackTo3000) {
      fellBackTo3000 = true;
      logger.warn(
        'boot',
        `Port ${requestedPort} is already in use (e.g. reverse proxy), falling back to port 3000`
      );
      httpServer.listen(3000, host);
      return;
    }
    console.error(`[boot] Fatal HTTP bind error on ${host}:${requestedPort}: ${err.code || ''} ${err.message}`);
    logger.error('boot', `Failed to bind HTTP server on ${host}:${requestedPort}`, {
      code: err.code,
      error: err.message,
    });
    process.exit(1);
  });

  httpServer.listen(requestedPort, host);

  let shutdownStarted = false;
  const handleGracefulShutdown = async (signalName: string) => {
    if (shutdownStarted) return;
    shutdownStarted = true;
    logger.info('shutdown', `Received ${signalName}, flushing persistent jobs cleanly...`);
    try {
      await Promise.allSettled([shutdownMhJobsGracefully(), shutdownSheetBackgroundJobs()]);
    } catch {
      // ignore flush error on forced exit
    }
    try {
      secondaryServer?.close();
    } catch {
      // ignore close error if never bound
    }
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), appConfig.shutdownTimeoutMs).unref();
  };

  process.on('SIGINT', () => void handleGracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => void handleGracefulShutdown('SIGTERM'));
}

const isEntryPoint = (() => {
  if (!process.argv[1]) return false;
  const resolved = path.resolve(process.argv[1]);
  if (import.meta.url === pathToFileURL(resolved).href) return true;
  try {
    return import.meta.url === pathToFileURL(fs.realpathSync(resolved)).href;
  } catch {
    return false;
  }
})();

if (isEntryPoint) {
  startServer().catch((err) => {
    console.error('[boot] Fatal startup failure:', redactSensitiveMeta(err));
    process.exit(1);
  });
}
