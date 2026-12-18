// K-STOCK MASTER — Main HTTP Server & Report Scheduler
// Zero external dependencies (Node.js 20+ native http/fs/fetch)

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

import {
  clearCache,
  fetchEtfConstituents,
  fetchEtfRankings,
  fetchKrxMainPortalData,
  fetchStockChartByTimeframe,
  fetchThemeStocks,
  getKstMarketSession,
  loadConfig,
  saveConfig,
  searchStocks,
  sourceHealth
} from './lib/fetchers.js';
import {
  generateDailyReport,
  runDeepStockEngine,
  runGlobalEngine,
  runPreMarketAndThemesEngine,
  runSurge20Engine
} from './lib/analyzer.js';
import {
  runExportGrowthEngine,
  runForeignBuyEngine
} from './lib/macroGrowthAnalyzer.js';
import {
  addPullbackWatchStock,
  getForeignOptionsPosition,
  getMorningWatch,
  getSectorStocks,
  getStockCalendar,
  getUpperLimitPullbackMonitor,
  removePullbackWatchStock
} from './lib/marketTools.js';
import { runSemiLongShortEngine, SEMI_SUPPLY_REFRESH_SLOTS } from './lib/semiFlowAnalyzer.js';
import { runAfterMarketSurgeEngine } from './lib/afterMarketAnalyzer.js';
import {
  clearBuyCandidateCache,
  getBuyCandidateDetail,
  runBuyCandidateEngine
} from './lib/buyCandidateAnalyzer.js';
import {
  clearMacroIssuesCache,
  runMacroIssuesEngine
} from './lib/macroIssuesAnalyzer.js';
import {
  clearDailyObservationCache,
  deleteObservationRecord,
  getDailyObservationDetail,
  getDailyObservationHistory,
  getDailyObservationStockRankHistory,
  getObservationRecordsWithTracking,
  runDailyObservationEngine,
  saveObservationRecord
} from './lib/dailyObservationAnalyzer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');
const REPORTS_DIR = path.join(__dirname, 'data', 'reports');
const PORT = Number(process.env.PORT || 3000);

fs.mkdirSync(REPORTS_DIR, { recursive: true });
loadConfig();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8'
};

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
}

// ---------- Authentication & Session Management ----------
const AUTH_USERNAME = (process.env.AUTH_USERNAME || 'min').trim();
const AUTH_PASSWORD_RAW = (process.env.AUTH_PASSWORD || '#1234').trim();
const AUTH_SALT = crypto.randomBytes(16).toString('hex');
const AUTH_PASSWORD_HASH = crypto.scryptSync(AUTH_PASSWORD_RAW, AUTH_SALT, 64);
const SESSION_COOKIE_NAME = 'kstock_session';
const SESSION_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 365 days (1회 로그인 후 로그아웃 전까지 유지)
const SESSION_SIGNING_KEY = crypto
  .createHash('sha256')
  .update(process.env.SESSION_SECRET || `kstock-master-session-v2:${AUTH_USERNAME}:${AUTH_PASSWORD_RAW}`)
  .digest();
const revokedTokens = new Set();

function verifyCredentials(username, password) {
  if (typeof username !== 'string' || typeof password !== 'string') return false;
  const userNorm = username.trim().toLowerCase();
  const expectedNorm = AUTH_USERNAME.toLowerCase();
  const userHash = crypto.createHash('sha256').update(userNorm, 'utf8').digest();
  const expectedUserHash = crypto.createHash('sha256').update(expectedNorm, 'utf8').digest();
  const userMatch = crypto.timingSafeEqual(userHash, expectedUserHash);

  const passTrimmed = password.trim();
  const passHashExact = crypto.scryptSync(password, AUTH_SALT, 64);
  const passHashTrimmed = crypto.scryptSync(passTrimmed, AUTH_SALT, 64);
  const passMatch =
    crypto.timingSafeEqual(passHashExact, AUTH_PASSWORD_HASH) ||
    crypto.timingSafeEqual(passHashTrimmed, AUTH_PASSWORD_HASH);
  return userMatch && passMatch;
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const cookies = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const rawVal = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(rawVal);
    } catch {
      cookies[key] = rawVal;
    }
  }
  return cookies;
}

function signSessionPayload(payloadB64) {
  return crypto.createHmac('sha256', SESSION_SIGNING_KEY).update(payloadB64).digest('base64url');
}

function createSessionToken(username) {
  const now = Date.now();
  const payload = {
    u: username,
    iat: now,
    exp: now + SESSION_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex')
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signSessionPayload(payloadB64);
  return `${payloadB64}.${sig}`;
}

function verifySessionToken(token) {
  if (typeof token !== 'string' || !token || revokedTokens.has(token)) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sig] = parts;
  if (!payloadB64 || !sig) return null;
  const expectedSig = signSessionPayload(payloadB64);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.u !== 'string' || typeof payload.exp !== 'number') return null;
    if (Date.now() > payload.exp) return null;
    return {
      token,
      username: payload.u,
      createdAt: payload.iat,
      expiresAt: payload.exp
    };
  } catch {
    return null;
  }
}

function extractRequestToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const customHeader = req.headers['x-auth-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }
  const cookies = parseCookies(req);
  return cookies[SESSION_COOKIE_NAME] || null;
}

function getSession(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    const session = verifySessionToken(authHeader.slice(7).trim());
    if (session) return session;
  }
  const customHeader = req.headers['x-auth-token'];
  if (typeof customHeader === 'string' && customHeader.trim()) {
    const session = verifySessionToken(customHeader.trim());
    if (session) return session;
  }
  const cookies = parseCookies(req);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    const session = verifySessionToken(cookieToken);
    if (session) return session;
  }
  return null;
}

function isHttpsRequest(req) {
  const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req?.socket?.encrypted || forwardedProto === 'https');
}

function makeSessionCookie(req, token, maxAgeSec = Math.floor(SESSION_TTL_MS / 1000)) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`
  ];
  if (isHttpsRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 1_000_000) {
        reject(new Error('Body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch (e) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function saveReportArchive(report) {
  try {
    const file = path.join(REPORTS_DIR, `${report.id}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2), 'utf-8');
    // Keep last 30 reports
    const files = fs.readdirSync(REPORTS_DIR).filter((f) => f.endsWith('.json')).sort();
    while (files.length > 30) {
      const old = files.shift();
      fs.unlinkSync(path.join(REPORTS_DIR, old));
    }
  } catch (e) {
    console.error('[Archive Error]', e.message);
  }
}

function listReportArchives() {
  try {
    const files = fs.readdirSync(REPORTS_DIR).filter((f) => f.endsWith('.json')).sort().reverse();
    return files.slice(0, 20).map((f) => {
      const raw = JSON.parse(fs.readFileSync(path.join(REPORTS_DIR, f), 'utf-8'));
      return {
        id: raw.id,
        slotLabel: raw.slotLabel,
        generatedAt: raw.generatedAt,
        generatedAtKst: raw.generatedAtKst,
        surge20Count: raw.section4_surge20?.summary?.totalCount ?? 0,
        watchlistCount: raw.section6_finalWatchlist?.length ?? 0
      };
    });
  } catch {
    return [];
  }
}

// ---------- Scheduled Automatic Report Runner (07:30 / 08:10 / 12:00 / 16:10 / 20:05 KST) ----------
const SCHEDULE_SLOTS = [
  { key: '07:30', label: '07:30 장전 글로벌·급등후보 보고서' },
  { key: '08:10', label: '08:10 NXT 프리마켓 개장 강세주 보고서' },
  { key: '12:00', label: '12:00 장중 주도주·거래대금 보고서' },
  { key: '16:10', label: '16:10 장마감 20% 급등주·익일 후보 보고서' },
  { key: '20:05', label: '20:05 애프터마켓(15:30~20:00) 5%↑ 급등주 마감 분석' }
];
const triggeredToday = new Set();

// Macro·Issues·Themes cache refresh schedule (08:30 / 15:45 / 20:00 KST)
const MACRO_REFRESH_SLOTS = ['08:30', '15:45', '20:00'];
const macroTriggeredToday = new Set();

// Daily Observation A-grade snapshot schedule (08:40 / 15:50 / 20:10 KST)
const OBSERVATION_REFRESH_SLOTS = ['08:40', '15:50', '20:10'];
const observationTriggeredToday = new Set();

// Foreign/Inst intraday provisional (09:30 / 10:00 / 11:20 / 13:20 / 14:30) & market-close confirmed (15:40 / 16:10 / 18:10) refresh schedule
const semiSupplyTriggeredToday = new Set();

function checkSchedule() {
  const cfg = loadConfig();
  const nowKst = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Seoul' }));
  const day = nowKst.getDay(); // 0=Sun, 6=Sat
  if (day === 0 || day === 6) return;
  const dateKey = `${nowKst.getFullYear()}-${nowKst.getMonth() + 1}-${nowKst.getDate()}`;
  const hh = String(nowKst.getHours()).padStart(2, '0');
  const mm = String(nowKst.getMinutes()).padStart(2, '0');
  const hm = `${hh}:${mm}`;

  if (MACRO_REFRESH_SLOTS.includes(hm)) {
    const macroRunKey = `${dateKey}_macro_${hm}`;
    if (!macroTriggeredToday.has(macroRunKey)) {
      macroTriggeredToday.add(macroRunKey);
      clearMacroIssuesCache();
      runMacroIssuesEngine({ date: 'today', forceRefresh: true })
        .then(() => console.log(`[MacroIssues Scheduler] Refreshed cache for ${hm} KST`))
        .catch((err) => console.error('[MacroIssues Scheduler Error]', err.message));
    }
  }

  if (OBSERVATION_REFRESH_SLOTS.includes(hm)) {
    const obsRunKey = `${dateKey}_obs_${hm}`;
    if (!observationTriggeredToday.has(obsRunKey)) {
      observationTriggeredToday.add(obsRunKey);
      clearDailyObservationCache();
      runDailyObservationEngine({ date: 'today', forceRefresh: true })
        .then(() => console.log(`[DailyObservation Scheduler] Saved A-grade snapshot for ${hm} KST`))
        .catch((err) => console.error('[DailyObservation Scheduler Error]', err.message));
    }
  }

  if (SEMI_SUPPLY_REFRESH_SLOTS.includes(hm)) {
    const semiRunKey = `${dateKey}_semi_${hm}`;
    if (!semiSupplyTriggeredToday.has(semiRunKey)) {
      semiSupplyTriggeredToday.add(semiRunKey);
      runSemiLongShortEngine({ days: 65, forceRefresh: true })
        .then(() => console.log(`[SemiFlow Scheduler] Refreshed provisional/confirmed supply for ${hm} KST`))
        .catch((err) => console.error('[SemiFlow Scheduler Error]', err.message));
    }
  }

  if (!cfg.scheduleEnabled) return;

  for (const slot of SCHEDULE_SLOTS) {
    const runKey = `${dateKey}_${slot.key}`;
    if (hm === slot.key && !triggeredToday.has(runKey)) {
      triggeredToday.add(runKey);
      console.log(`[Scheduler] Running ${slot.label}...`);
      generateDailyReport(slot.label)
        .then((rep) => {
          saveReportArchive(rep);
          console.log(`[Scheduler] Saved ${rep.id}`);
        })
        .catch((err) => console.error('[Scheduler Error]', err.message));
    }
  }
}
setInterval(checkSchedule, 30_000);

// ---------- HTTP Router ----------
const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = urlObj.pathname;

  try {
    // API Routes
    if (pathname.startsWith('/api/')) {
      // Auth Endpoints (public)
      if (pathname === '/api/auth/me' && req.method === 'GET') {
        const session = getSession(req);
        return sendJson(res, 200, {
          authenticated: Boolean(session),
          username: session ? session.username : null,
          token: session ? session.token : null
        });
      }

      if (pathname === '/api/auth/login' && req.method === 'POST') {
        const body = await readBody(req);
        const username = typeof body.username === 'string' ? body.username.trim() : '';
        const password = typeof body.password === 'string' ? body.password : '';
        if (!username || !password) {
          return sendJson(res, 400, { error: '아이디와 비밀번호를 모두 입력해주세요.' });
        }
        if (!verifyCredentials(username, password)) {
          return sendJson(res, 401, { error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
        }
        const token = createSessionToken(AUTH_USERNAME);
        return sendJson(
          res,
          200,
          { ok: true, username: AUTH_USERNAME, token },
          { 'Set-Cookie': makeSessionCookie(req, token) }
        );
      }

      if (pathname === '/api/auth/logout' && req.method === 'POST') {
        const session = getSession(req);
        if (session) revokedTokens.add(session.token);
        const rawToken = extractRequestToken(req);
        if (rawToken) revokedTokens.add(rawToken);
        const cookies = parseCookies(req);
        if (cookies[SESSION_COOKIE_NAME]) revokedTokens.add(cookies[SESSION_COOKIE_NAME]);
        return sendJson(
          res,
          200,
          { ok: true },
          { 'Set-Cookie': makeSessionCookie(req, '', 0) }
        );
      }

      // Entry-only auth: once passed the initial login gate, all inner pages & APIs remain completely unlocked
      if (pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          serverTime: new Date().toISOString(),
          kstTime: new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }),
          marketSession: getKstMarketSession(),
          sources: sourceHealth,
          schedules: SCHEDULE_SLOTS
        });
      }

      if (pathname === '/api/global') {
        const data = await runGlobalEngine();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/macro-issues' && req.method === 'GET') {
        const dateParam = urlObj.searchParams.get('date') === 'yesterday' ? 'yesterday' : 'today';
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await runMacroIssuesEngine({ date: dateParam, forceRefresh });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/daily-observation' && req.method === 'GET') {
        const dateParam = urlObj.searchParams.get('date') || 'today';
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await runDailyObservationEngine({ date: dateParam, forceRefresh });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/daily-observation/history' && req.method === 'GET') {
        const days = Number(urlObj.searchParams.get('days')) || 7;
        const upToDate = urlObj.searchParams.get('upToDate') || null;
        const data = getDailyObservationHistory({ days, upToDate });
        return sendJson(res, 200, data);
      }

      if (pathname.startsWith('/api/daily-observation/rank-history/') && req.method === 'GET') {
        const code = pathname.split('/')[4];
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 종목코드(6자리)를 입력해주세요.' });
        }
        const days = Number(urlObj.searchParams.get('days')) || 30;
        const data = getDailyObservationStockRankHistory(code, { days });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/daily-observation/records' && req.method === 'GET') {
        const data = await getObservationRecordsWithTracking();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/daily-observation/records' && req.method === 'POST') {
        const body = await readBody(req);
        const saved = saveObservationRecord(body);
        const tracking = await getObservationRecordsWithTracking();
        return sendJson(res, 200, { ok: true, saved, tracking });
      }

      if (pathname === '/api/daily-observation/records/delete' && req.method === 'POST') {
        const body = await readBody(req);
        const result = deleteObservationRecord(body.id);
        const tracking = await getObservationRecordsWithTracking();
        return sendJson(res, 200, { ok: true, result, tracking });
      }

      if (pathname.startsWith('/api/daily-observation/stock/') && (req.method === 'GET' || req.method === 'POST')) {
        const code = pathname.split('/')[4];
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 종목코드(6자리)를 입력해주세요.' });
        }
        const body = req.method === 'POST' ? await readBody(req) : {};
        const tf = body.tf || urlObj.searchParams.get('tf') || 'day';
        const date = body.date || urlObj.searchParams.get('date') || 'today';
        const listItem = body.item || null;
        const data = await getDailyObservationDetail(code, tf, { date, listItem });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/krx-portal') {
        const data = await fetchKrxMainPortalData();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/surge20') {
        const data = await runSurge20Engine();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/premarket') {
        const data = await runPreMarketAndThemesEngine();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/export-growth') {
        const data = await runExportGrowthEngine();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/foreign-buy') {
        const data = await runForeignBuyEngine();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/sector-stocks') {
        const name = urlObj.searchParams.get('name') || '바이오';
        const data = await getSectorStocks(name);
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/calendar') {
        const year = urlObj.searchParams.get('year');
        const month = urlObj.searchParams.get('month');
        const data = await getStockCalendar(year, month);
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/options-position') {
        const data = await getForeignOptionsPosition();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/semi-longshort') {
        const days = Number(urlObj.searchParams.get('days')) || 65;
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await runSemiLongShortEngine({ days, forceRefresh });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/morning-watch') {
        const data = await getMorningWatch();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/aftermarket-surge') {
        const minRate = Number(urlObj.searchParams.get('minRate')) || 5.0;
        const date = urlObj.searchParams.get('date') || null;
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await runAfterMarketSurgeEngine({ minRate, date, forceRefresh });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/buy-candidates') {
        const forceRefresh = urlObj.searchParams.get('refresh') === '1';
        const data = await runBuyCandidateEngine({ forceRefresh });
        return sendJson(res, 200, data);
      }

      if (pathname.startsWith('/api/buy-candidates/') && (req.method === 'GET' || req.method === 'POST')) {
        const code = pathname.split('/')[3];
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 종목코드(6자리)를 입력해주세요.' });
        }
        const body = req.method === 'POST' ? await readBody(req) : {};
        const tf = body.tf || urlObj.searchParams.get('tf') || 'day';
        const listItem = body.item || null;
        const data = await getBuyCandidateDetail(code, tf, { listItem });
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/pullback-watch' && req.method === 'GET') {
        const data = await getUpperLimitPullbackMonitor();
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/pullback-watch/add' && req.method === 'POST') {
        const body = await readBody(req);
        const added = await addPullbackWatchStock(body.code);
        clearCache();
        return sendJson(res, 200, { ok: true, added });
      }

      if (pathname === '/api/pullback-watch/remove' && req.method === 'POST') {
        const body = await readBody(req);
        const removed = removePullbackWatchStock(body.code);
        return sendJson(res, 200, removed);
      }

      if (pathname === '/api/etfs') {
        const data = await fetchEtfRankings();
        return sendJson(res, 200, data);
      }

      if (pathname.startsWith('/api/etf/') && pathname.endsWith('/constituents')) {
        const code = pathname.split('/')[3];
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 ETF 종목코드(6자리)를 입력해주세요.' });
        }
        const data = await fetchEtfConstituents(code);
        return sendJson(res, 200, data);
      }

      if (pathname.startsWith('/api/theme/')) {
        const themeNo = pathname.split('/')[3];
        if (!/^\d+$/.test(themeNo)) return sendJson(res, 400, { error: '잘못된 테마 번호' });
        const stocks = await fetchThemeStocks(themeNo, true);
        return sendJson(res, 200, {
          themeNo,
          totalCount: stocks.length,
          strongCount: stocks.filter((s) => s.isStrongMover).length,
          stocks
        });
      }

      if (pathname === '/api/search') {
        const q = urlObj.searchParams.get('q') || '';
        const items = await searchStocks(q);
        return sendJson(res, 200, { query: q, items });
      }

      if (pathname.startsWith('/api/stock/') && pathname.endsWith('/chart')) {
        const code = pathname.split('/')[3];
        const tf = urlObj.searchParams.get('tf') || 'day';
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 종목코드(6자리)를 입력해주세요.' });
        }
        const data = await fetchStockChartByTimeframe(code, tf);
        return sendJson(res, 200, data);
      }

      if (pathname.startsWith('/api/stock/')) {
        const code = pathname.split('/')[3];
        if (!/^[A-Za-z0-9]{5,8}$/.test(code)) {
          return sendJson(res, 400, { error: '유효한 종목코드(6자리)를 입력해주세요.' });
        }
        const data = await runDeepStockEngine(code);
        return sendJson(res, 200, data);
      }

      if (pathname === '/api/report' && req.method === 'GET') {
        const slot = urlObj.searchParams.get('slot') || '실시간 종합 보고서';
        const save = urlObj.searchParams.get('save') === '1';
        const report = await generateDailyReport(slot);
        if (save) saveReportArchive(report);
        return sendJson(res, 200, report);
      }

      if (pathname === '/api/reports') {
        return sendJson(res, 200, { reports: listReportArchives() });
      }

      if (pathname.startsWith('/api/reports/')) {
        const id = path.basename(pathname.split('/')[3] || '');
        const file = path.join(REPORTS_DIR, `${id}.json`);
        if (!fs.existsSync(file)) return sendJson(res, 404, { error: '저장된 보고서를 찾을 수 없습니다.' });
        return sendJson(res, 200, JSON.parse(fs.readFileSync(file, 'utf-8')));
      }

      if (pathname === '/api/refresh' && req.method === 'POST') {
        clearCache();
        clearBuyCandidateCache();
        clearMacroIssuesCache();
        clearDailyObservationCache();
        return sendJson(res, 200, { ok: true, message: '실시간 캐시가 초기화되었습니다.' });
      }

      if (pathname === '/api/config' && req.method === 'GET') {
        const cfg = loadConfig();
        return sendJson(res, 200, {
          hasDartApiKey: Boolean(cfg.dartApiKey),
          dartApiKeyMasked: cfg.dartApiKey ? `${cfg.dartApiKey.slice(0, 6)}...${cfg.dartApiKey.slice(-4)}` : '',
          hasKosisApiKey: Boolean(cfg.kosisApiKey),
          kosisApiKeyMasked: cfg.kosisApiKey ? `${cfg.kosisApiKey.slice(0, 6)}...${cfg.kosisApiKey.slice(-4)}` : '',
          autoRefreshSec: cfg.autoRefreshSec ?? 30,
          scheduleEnabled: cfg.scheduleEnabled ?? true
        });
      }

      if (pathname === '/api/config' && req.method === 'POST') {
        const body = await readBody(req);
        const patch = {};
        if (typeof body.dartApiKey === 'string') patch.dartApiKey = body.dartApiKey.trim();
        if (typeof body.kosisApiKey === 'string') patch.kosisApiKey = body.kosisApiKey.trim();
        if (typeof body.autoRefreshSec === 'number') patch.autoRefreshSec = Math.max(15, Math.min(600, body.autoRefreshSec));
        if (typeof body.scheduleEnabled === 'boolean') patch.scheduleEnabled = body.scheduleEnabled;
        const saved = saveConfig(patch);
        clearCache();
        return sendJson(res, 200, {
          ok: true,
          hasDartApiKey: Boolean(saved.dartApiKey),
          hasKosisApiKey: Boolean(saved.kosisApiKey),
          autoRefreshSec: saved.autoRefreshSec,
          scheduleEnabled: saved.scheduleEnabled
        });
      }

      return sendJson(res, 404, { error: 'Unknown API endpoint' });
    }

    // Static Files
    const reqPath = pathname === '/' ? '/index.html' : pathname;
    const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(PUBLIC_DIR, safePath);

    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      const indexPath = path.join(PUBLIC_DIR, 'index.html');
      const html = fs.readFileSync(indexPath);
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache'
      });
      return res.end(html);
    }

    const ext = path.extname(fullPath).toLowerCase();
    const staticHeaders = { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' };
    if (ext === '.html' || ext === '.js' || ext === '.css') {
      staticHeaders['Cache-Control'] = 'no-cache';
    }
    res.writeHead(200, staticHeaders);
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    console.error(`[API Error] ${pathname}:`, err);
    sendJson(res, 500, { error: err.message || '서버 내부 오류' });
  }
});

const HOST = process.env.HOST || '0.0.0.0';
server.listen(PORT, HOST, () => {
  console.log(`\n=========================================================`);
  console.log(`  K-STOCK MASTER — 대한민국 주식시장 전문 투자분석 플랫폼`);
  console.log(`  접속 주소: http://localhost:${PORT} (바인딩: ${HOST}:${PORT})`);
  console.log(`  로그인 보안: 최초 진입 화면 전용 (1회 로그인 후 내부 페이지·API 제한 없음)`);
  console.log(`  연동 소스: 네이버 증권 · 다음 금융 · Yahoo · KRX 한국거래소 · KRX KIND · KOSIS · 국가데이터처(MODS) · OpenDART`);
  console.log(`=========================================================\n`);
});
