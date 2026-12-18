// K-STOCK MASTER — Frontend SPA Application
// Real-time interactive UI connected to /api/* (Naver Stock · Daum Finance · Yahoo Finance · KRX KIND · OpenDART)

import {
  CHART_BG_PRESETS,
  loadChartBgColor,
  loadIndicatorConfig,
  renderIndicatorEditorPanel,
  renderInteractiveStockChart,
  saveChartBgColor
} from './chartEngine.js';

const state = {
  activeTab: 'overview',
  globalData: null,
  surgeData: null,
  preMarketData: null,
  exportGrowthData: null,
  exportSectorFilter: 'ALL',
  growthFilter: 'ALL',
  selectedGrowthCode: null,
  foreignBuyData: null,
  foreignFilter: 'ALL',
  selectedForeignCode: null,
  etfData: null,
  etfSort: 'rise',
  etfCategory: 'ALL',
  etfQuery: '',
  etfMinVal: false,
  etfLimit: 50,
  selectedEtfCode: null,
  currentStock: null,
  currentReport: null,
  surgeFilter: 'ALL',
  feedFilter: 'news',
  krxInvestorTab: 'STK',
  autoRefreshTimer: null,
  autoRefreshSec: 30,
  autoRefreshEnabled: true,
  isAutoRefreshing: false,
  lastLoadedAt: {},
  refreshActiveChartFn: null,
  // New features state
  activeSectorName: null,
  morningData: null,
  morningFilter: 'ALL',
  morningTimer: null,
  selectedMorningThemeNo: null,
  selectedMorningThemeName: null,
  morningThemeStocks: null,
  morningThemeFilterStrongOnly: false,
  // After-Market (15:30~20:00) +5% Surge Analyzer
  aftermarketData: null,
  aftermarketFilter: 'ALL',
  aftermarketMinRate: 5,
  selectedAfterMarketCode: null,
  // Interactive Multi-Timeframe Chart & Custom Indicators
  chartTf: 'day',
  chartVisibleCount: 100,
  chartCandlesCache: {},
  chartIndicators: loadIndicatorConfig(),
  chartBgColor: loadChartBgColor(),
  chartEditorOpen: false,
  pullbackData: null,
  pullbackFilter: 'ALL',
  selectedPullbackCode: null,
  optionsData: null,
  optionsChartMode: 'daily',
  optionsTimer: null,
  lastSeenOptionChangeId: null,
  // Samsung & SK Hynix Spot/Inverse/Leverage + Index Long/Short
  semiLsData: null,
  semiMatrixWindow: '5d',
  semiOppositeActor: 'foreign',
  semiFocusStock: 'samsung',
  semiLastSlotKey: null,
  semiSlotTimer: null,
  // Today's Macro · Issues · Themes Integrated Dashboard
  macroIssuesData: null,
  macroIssuesDateMode: 'today',
  macroIssuesSelectedId: null,
  macroIssuesRegionFilter: 'ALL',
  macroIssuesLastSlotKey: null,
  macroIssuesTimer: null,
  // Today's Daily Observation (오늘의 관찰 종목)
  dailyObsData: null,
  dailyObsDate: 'today',
  dailyObsThemeFilter: 'ALL',
  dailyObsStatusFilter: 'ALL',
  dailyObsQuery: '',
  dailyObsSort: 'priority',
  dailyObsSelectedCode: null,
  dailyObsDetail: null,
  dailyObsTf: 'day',
  dailyObsRecordsData: null,
  dailyObsRecordFilter: 'ALL',
  dailyObsDecision: '관망',
  dailyObsRankHistoryFilter: 'ALL',
  dailyObsRankHistoryDays: 7,
  dailyObsRankHistoryData: null,
  // Buy Candidate Screener (매수 후보 종목 발굴 + 거래량 상위 무윗꼬리 정리)
  buyCandidatesData: null,
  buyPreset: 'recommended',
  buyRatioMin: 150,
  buyMinValEok: 100,
  buyThemeFilter: 'ALL',
  buySortBy: 'score',
  buyQuery: '',
  buyVol60Only: true,
  buySweetSpotOnly: true,
  buyHideOverheat: false,
  buyIncludeNear: false,
  buyViewMode: 'table',
  buyShadowFilter: 'ALL',
  buyShadowSort: 'volume',
  buyModalCode: null,
  buyModalTf: 'day',
  buyTimer: null,
  calendarData: null,
  calYear: null,
  calMonth: null,
  calFilter: 'ALL',
  calSelectedDate: null,
  // In-app Back/Forward navigation history
  navHistory: [{ tab: 'overview', stockCode: null, sectorName: null, label: '통합 대시보드', scrollY: 0 }],
  navIndex: 0,
  isRestoringHistory: false,
  // Auth state
  authUser: null,
  authToken: null,
  appInitialized: false,
  authBound: false
};

const AUTH_TOKEN_STORAGE_KEY = 'kstock_auth_token';

function loadAuthToken() {
  if (state.authToken) return state.authToken;
  try {
    const saved = localStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
    if (saved) {
      state.authToken = saved;
      return saved;
    }
  } catch {
    // ignore storage restriction
  }
  return null;
}

function saveAuthToken(token) {
  state.authToken = token || null;
  try {
    if (token) localStorage.setItem(AUTH_TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(AUTH_TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage restriction
  }
}

function clearAuthToken() {
  saveAuthToken(null);
}

function buildAuthHeaders(extra = {}) {
  const headers = { ...extra };
  const token = loadAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
    headers['X-Auth-Token'] = token;
  }
  return headers;
}

async function safeParseJson(res) {
  const text = await res.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { error: `서버 응답 오류 (HTTP ${res.status})` };
  }
}

// ---------- Utilities ----------
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function dirClass(val) {
  if (val === null || val === undefined || val === 0) return 'flat';
  return val > 0 ? 'up' : 'down';
}

function fmtPct(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  const sign = val > 0 ? '+' : '';
  return `${sign}${Number(val).toFixed(2)}%`;
}

function fmtNum(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  return Number(val).toLocaleString('ko-KR');
}

function fmtSigned(val) {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  const n = Number(val);
  return `${n > 0 ? '+' : ''}${n.toLocaleString('ko-KR')}`;
}

function fmtKrw(won) {
  if (!won || !Number.isFinite(won)) return '데이터 없음';
  const abs = Math.abs(won);
  const sign = won < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}조원`;
  if (abs >= 1e8) return `${sign}${Math.round(abs / 1e8).toLocaleString()}억원`;
  return `${sign}${won.toLocaleString()}원`;
}

function fmtTime(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
  } catch {
    return iso;
  }
}

function showToast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(showToast._tid);
  showToast._tid = setTimeout(() => t.classList.add('hidden'), 3200);
}

async function apiGet(url) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: buildAuthHeaders()
  });
  const data = await safeParseJson(res);
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

async function apiPost(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body)
  });
  const data = await safeParseJson(res);
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ---------- Clock & Live Market Session Badge (08:00~20:00 KRX + NXT) ----------
function startClock() {
  const tick = () => {
    const now = new Date();
    const kstDateTime = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // YYYY-MM-DD HH:mm:ss
    const [datePart, timePart] = kstDateTime.split(' ');
    $('#liveClock').textContent = `${timePart} KST`;

    const badge = $('#liveSessionBadge');
    if (badge) {
      const [y, m, d] = datePart.split('-').map(Number);
      const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
      const [hh, mm] = timePart.split(':').map(Number);
      const hhmm = hh * 100 + mm;
      badge.className = 'session-pill';
      if (dow === 0 || dow === 6) {
        badge.textContent = '⏸ 주말 휴장';
      } else if (hhmm >= 800 && hhmm < 850) {
        badge.classList.add('premarket');
        badge.textContent = '🌅 NXT 프리마켓 (08:00~08:50)';
      } else if (hhmm >= 850 && hhmm < 900) {
        badge.classList.add('premarket');
        badge.textContent = '🌅 KRX 동시호가 (08:50~09:00)';
      } else if (hhmm >= 900 && hhmm < 1530) {
        badge.classList.add('regular');
        badge.textContent = '📈 정규장 개장 (09:00~15:30)';
      } else if (hhmm >= 1530 && hhmm <= 2000) {
        badge.classList.add('aftermarket');
        badge.textContent = '🌙 NXT 애프터마켓 (15:30~20:00)';
      } else {
        badge.textContent = '⏸ 장 마감';
      }
    }
  };
  tick();
  setInterval(tick, 1000);
}

// ---------- Navigation & Back/Forward History ----------
const TAB_LABELS = {
  overview: '통합 대시보드',
  'macro-issues': '오늘의 매크로·이슈·테마',
  'daily-observation': '오늘의 관찰 종목',
  'buy-candidates': '매수 후보 종목 발굴',
  global: '글로벌 · 원자재 · 국채금리',
  morning: '아침 강세 · 테마 감시',
  aftermarket: '애프터마켓 5%↑ 급등주',
  pullback: '20일+ 상한가 눌림목',
  options: '외국인 선물·파생 포지션',
  'semi-longshort': '삼성·하이닉스 · 지수 롱/숏',
  calendar: '주식 핵심 일정 캘린더',
  surge20: '20% 급등주 전수',
  premarket: '장전 후보 · 테마 · 공시',
  'export-growth': '수출 · 성장섹터 · YoY/QoQ',
  'foreign-buy': '외국인 순매수',
  etf: 'ETF 등락순위',
  stock: '종목 심층 분석',
  report: '데일리 리포트',
  integrations: '사이트 연동 · 설정'
};

function updateHistoryButtons() {
  const backBtn = $('#navBackBtn');
  const fwdBtn = $('#navForwardBtn');
  if (!backBtn || !fwdBtn) return;

  const canBack = state.navIndex > 0;
  const canFwd = state.navIndex < state.navHistory.length - 1;
  backBtn.disabled = !canBack;
  fwdBtn.disabled = !canFwd;

  backBtn.title = canBack
    ? `이전으로 돌아가기: ${state.navHistory[state.navIndex - 1].label} (Alt+←)`
    : '이전 화면 없음 (Alt+←)';
  fwdBtn.title = canFwd
    ? `다시 원상태로 이동: ${state.navHistory[state.navIndex + 1].label} (Alt+→)`
    : '다음 화면 없음 (Alt+→)';
}

function pushHistoryEntry(entry) {
  if (state.isRestoringHistory) return;
  const cur = state.navHistory[state.navIndex];
  if (cur) {
    cur.scrollY = window.scrollY || 0;
    // Avoid duplicate consecutive identical states
    if (
      cur.tab === entry.tab &&
      (cur.stockCode || null) === (entry.stockCode || null) &&
      (cur.sectorName || null) === (entry.sectorName || null)
    ) {
      updateHistoryButtons();
      return;
    }
  }
  state.navHistory = state.navHistory.slice(0, state.navIndex + 1);
  state.navHistory.push({
    tab: entry.tab,
    stockCode: entry.stockCode || null,
    sectorName: entry.sectorName || null,
    label: entry.label || TAB_LABELS[entry.tab] || entry.tab,
    scrollY: 0
  });
  if (state.navHistory.length > 60) {
    state.navHistory.shift();
  }
  state.navIndex = state.navHistory.length - 1;
  updateHistoryButtons();
}

async function restoreHistoryAt(index) {
  if (index < 0 || index >= state.navHistory.length) return;
  const cur = state.navHistory[state.navIndex];
  if (cur) cur.scrollY = window.scrollY || 0;

  state.navIndex = index;
  const target = state.navHistory[index];
  state.isRestoringHistory = true;
  try {
    switchTab(target.tab, { recordHistory: false });
    if (target.tab === 'stock' && target.stockCode) {
      if (state.currentStock?.meta?.code !== target.stockCode) {
        await loadDeepStock(target.stockCode, { recordHistory: false });
      }
    }
    if (target.tab === 'overview') {
      if (target.sectorName) {
        await openSectorStocks(target.sectorName, { recordHistory: false, scroll: false });
      } else {
        state.activeSectorName = null;
        $('#overviewSectorPanel')?.classList.add('hidden');
        $$('.sector-pill-btn').forEach((b) => b.classList.remove('active'));
      }
    }
    setTimeout(() => window.scrollTo({ top: target.scrollY || 0, behavior: 'instant' }), 30);
  } finally {
    state.isRestoringHistory = false;
    updateHistoryButtons();
  }
}

function goHistoryBack() {
  if (state.navIndex > 0) restoreHistoryAt(state.navIndex - 1);
}

function goHistoryForward() {
  if (state.navIndex < state.navHistory.length - 1) restoreHistoryAt(state.navIndex + 1);
}

function isTabStale(key, maxAgeMs = 25_000) {
  const ts = state.lastLoadedAt[key];
  return !ts || (Date.now() - ts) >= maxAgeMs;
}

function switchTab(tab, opts = {}) {
  const { recordHistory = true } = opts;
  state.activeTab = tab;
  $$('.nav-item').forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === tab));
  $$('.tab-panel').forEach((sec) => sec.classList.toggle('active', sec.id === `tab-${tab}`));
  $('#sidebar').classList.remove('open');

  if (recordHistory) {
    pushHistoryEntry({
      tab,
      stockCode: tab === 'stock' ? (state.currentStock?.meta?.code || null) : null,
      sectorName: tab === 'overview' ? state.activeSectorName : null,
      label: TAB_LABELS[tab] || tab
    });
  }

  if (tab === 'overview') {
    if (!state.globalData) loadGlobal(false);
    else if (isTabStale('global', 25_000)) loadGlobal(true);
    if (state.preMarketData && isTabStale('premarket', 45_000)) loadPreMarket(true);
    if (state.surgeData && isTabStale('surge20', 45_000)) loadSurge20(true);
    if (!state.buyCandidatesData) loadBuyCandidates(true);
    else if (isTabStale('buy-candidates', 180_000)) loadBuyCandidates(true);
  }
  if (tab === 'macro-issues') {
    if (!state.macroIssuesData) loadMacroIssues(false, false);
    else if (isTabStale('macro-issues', 180_000)) loadMacroIssues(true, false);
  }
  if (tab === 'daily-observation') {
    if (!state.dailyObsData) loadDailyObservation(false, false);
    else if (isTabStale('daily-observation', 300_000)) loadDailyObservation(true, false);
    if (!state.dailyObsRecordsData) loadDailyObservationRecords(true);
  }
  if (tab === 'buy-candidates') {
    if (!state.buyCandidatesData) loadBuyCandidates(false);
    else if (isTabStale('buy-candidates', 180_000)) loadBuyCandidates(true);
  }
  if (tab === 'global') {
    if (!state.globalData) loadGlobal(false);
    else if (isTabStale('global', 25_000)) loadGlobal(true);
  }
  if (tab === 'morning') {
    if (!state.morningData) loadMorningWatch(false);
    else if (isTabStale('morning', 25_000)) loadMorningWatch(true);
  }
  if (tab === 'aftermarket') {
    if (!state.aftermarketData) loadAfterMarketSurge(false);
    else if (isTabStale('aftermarket', 30_000)) loadAfterMarketSurge(true);
  }
  if (tab === 'pullback') {
    if (!state.pullbackData) loadPullbackWatch(false);
    else {
      if (state.selectedPullbackCode) {
        setTimeout(() => {
          const st = state.pullbackData?.stocks?.find((x) => x.code === state.selectedPullbackCode);
          if (st) drawPullbackMiniCanvas($('#pullbackChartCanvas'), st);
        }, 40);
      }
      if (isTabStale('pullback', 60_000)) loadPullbackWatch(true);
    }
  }
  if (tab === 'options') {
    const badge = $('#navOptionsBadge');
    if (badge) {
      badge.classList.remove('pulse-alert');
      badge.textContent = '감시';
    }
    if (!state.optionsData) loadOptionsPosition(false);
    else {
      setTimeout(() => renderOptionsCharts(state.optionsData), 40);
      if (isTabStale('options', 25_000)) loadOptionsPosition(true);
    }
  }
  if (tab === 'semi-longshort') {
    if (!state.semiLsData) loadSemiLongShort(false);
    else {
      setTimeout(() => renderSemiCharts(state.semiLsData), 40);
      if (isTabStale('semi-longshort', 35_000)) loadSemiLongShort(true);
    }
  }
  if (tab === 'calendar' && !state.calendarData) loadCalendar();
  if (tab === 'surge20') {
    if (!state.surgeData) loadSurge20(false);
    else if (isTabStale('surge20', 25_000)) loadSurge20(true);
  }
  if (tab === 'premarket') {
    if (!state.preMarketData) loadPreMarket(false);
    else if (isTabStale('premarket', 30_000)) loadPreMarket(true);
  }
  if (tab === 'export-growth') {
    if (!state.exportGrowthData) loadExportGrowth(false);
    else {
      setTimeout(() => drawExportTrendCanvas($('#exportTrendCanvas'), state.exportGrowthData?.kosis), 40);
      if (isTabStale('export-growth', 120_000)) loadExportGrowth(true);
    }
  }
  if (tab === 'foreign-buy') {
    if (!state.foreignBuyData) loadForeignBuy(false);
    else if (isTabStale('foreign-buy', 35_000)) loadForeignBuy(true);
  }
  if (tab === 'etf') {
    if (!state.etfData) loadEtfs(false);
    else if (isTabStale('etf', 25_000)) loadEtfs(true);
  }
  if (tab === 'stock' && state.currentStock?.meta?.code && isTabStale('stock', 20_000)) {
    loadDeepStock(state.currentStock.meta.code, { recordHistory: false, silent: true });
  }
  if (tab === 'report') loadReportArchives();
  if (tab === 'integrations') loadHealthAndConfig();
}

function openStockAnalyzer(code) {
  switchTab('stock', { recordHistory: false });
  pushHistoryEntry({
    tab: 'stock',
    stockCode: code,
    label: `종목 분석 (${code})`
  });
  loadDeepStock(code, { recordHistory: false });
}

// ---------- Search Autocomplete ----------
function initSearch() {
  const input = $('#globalSearchInput');
  const dd = $('#searchDropdown');
  let debounce = null;

  input.addEventListener('input', () => {
    clearTimeout(debounce);
    const q = input.value.trim();
    if (!q) {
      dd.classList.add('hidden');
      return;
    }
    debounce = setTimeout(async () => {
      try {
        const res = await apiGet(`/api/search?q=${encodeURIComponent(q)}`);
        if (!res.items.length) {
          dd.innerHTML = `<div class="search-item"><span class="muted">검색 결과 없음 (6자리 코드 입력 시 Enter로 바로 분석)</span></div>`;
        } else {
          dd.innerHTML = res.items.map((item) => `
            <div class="search-item" data-code="${esc(item.code)}">
              <div>
                <strong>${esc(item.name)}</strong>
                <span class="mono muted small"> ${esc(item.code)}</span>
              </div>
              <span class="pill">${esc(item.marketKor || item.market)}</span>
            </div>
          `).join('');
        }
        dd.classList.remove('hidden');
      } catch {
        dd.classList.add('hidden');
      }
    }, 220);
  });

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const q = input.value.trim();
      const first = dd.querySelector('.search-item[data-code]');
      if (first) {
        dd.classList.add('hidden');
        openStockAnalyzer(first.dataset.code);
      } else if (/^\d{6}$/.test(q)) {
        dd.classList.add('hidden');
        openStockAnalyzer(q);
      }
    }
  });

  dd.addEventListener('click', (e) => {
    const row = e.target.closest('.search-item[data-code]');
    if (!row) return;
    dd.classList.add('hidden');
    input.value = '';
    openStockAnalyzer(row.dataset.code);
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-box')) dd.classList.add('hidden');
  });
}

// ---------- Health & Sidebar Status ----------
async function loadHealthAndConfig() {
  try {
    const [health, cfg] = await Promise.all([apiGet('/api/health'), apiGet('/api/config')]);
    renderSidebarHealth(health.sources);
    renderIntegrationsTab(health.sources, cfg);
    if (cfg?.autoRefreshSec) {
      const nextSec = Math.max(15, Math.min(600, Number(cfg.autoRefreshSec) || 30));
      if (nextSec !== state.autoRefreshSec || !state.autoRefreshTimer) {
        startAutoRefreshTimer(nextSec);
      }
    }
  } catch (e) {
    console.error(e);
  }
}

function statusLabel(s) {
  return {
    connected: '정상 연동',
    configured: '키 설정됨',
    standby: '대기 (선택)',
    error: '연결 지연/오류',
    unknown: '점검 전'
  }[s] || s;
}

function renderSidebarHealth(sources) {
  const list = Object.values(sources || {});
  $('#sidebarHealthList').innerHTML = list.map((s) => `
    <div class="health-mini-row">
      <span><span class="dot ${esc(s.status)}"></span>${esc(s.name.split(' ')[0])}</span>
      <span class="mono">${s.latencyMs ? `${s.latencyMs}ms` : statusLabel(s.status)}</span>
    </div>
  `).join('');
}

function renderIntegrationsTab(sources, cfg) {
  const list = Object.values(sources || {});
  $('#integrationsGrid').innerHTML = list.map((s) => `
    <div class="int-card">
      <div class="kpi-label">
        <strong>${esc(s.name)}</strong>
        <span class="pill ${s.status === 'connected' ? 'pill-fact' : s.status === 'error' ? 'pill-warn' : ''}">
          <span class="dot ${esc(s.status)}"></span>${statusLabel(s.status)}
        </span>
      </div>
      <div class="small muted" style="margin:6px 0;">
        응답속도: <span class="mono">${s.latencyMs ? `${s.latencyMs}ms` : '-'}</span><br/>
        최근 성공: <span class="mono">${s.lastOk ? fmtTime(s.lastOk) : '-'}</span>
        ${s.lastError ? `<div class="up" style="margin-top:4px;">안내: ${esc(s.lastError)}</div>` : ''}
      </div>
      <a href="${esc(s.url)}" target="_blank" rel="noopener" class="small">원문 사이트 열기 ↗</a>
    </div>
  `).join('');

  if (cfg) {
    $('#dartApiKeyInput').placeholder = cfg.hasDartApiKey ? `등록됨 (${cfg.dartApiKeyMasked})` : '인증키 입력 (비워두면 미사용)';
    const kosisInput = $('#kosisApiKeyInput');
    if (kosisInput) {
      kosisInput.placeholder = cfg.hasKosisApiKey ? `등록됨 (${cfg.kosisApiKeyMasked})` : 'KOSIS 인증키 입력 (비워두면 기본 KOSIS 100대지표 연동)';
    }
    $('#autoRefreshInput').value = cfg.autoRefreshSec || 30;
    $('#scheduleEnabledInput').checked = Boolean(cfg.scheduleEnabled);
  }
}

// ---------- ENGINE 1: Global & Overview ----------
async function loadGlobal(silent = false) {
  if (!silent) {
    $('#domesticIndicesGrid').innerHTML = `<div class="card loading-box" style="grid-column:1/-1"><div class="spinner"></div>국내 지수 및 글로벌 시장 데이터 연동 중...</div>`;
  }
  try {
    const data = await apiGet('/api/global');
    state.globalData = data;
    state.lastLoadedAt.global = Date.now();
    renderOverviewGlobal(data);
    renderGlobalTab(data);
    if (!silent) loadHealthAndConfig();
  } catch (e) {
    if (!silent) {
      $('#domesticIndicesGrid').innerHTML = `<div class="card up" style="grid-column:1/-1">글로벌 데이터 조회 실패: ${esc(e.message)}</div>`;
    }
  }
}

function renderOverviewGlobal(data) {
  const sessionInfo = data.marketSession?.label ? ` · ${data.marketSession.label}` : '';
  $('#overviewTimestamp').textContent = `기준 시각(KST): ${fmtTime(data.asOf)}${sessionInfo} · 네이버 증권(KRX·NXT) · 다음 금융 · Yahoo Finance · KRX 한국거래소 실시간 연동`;

  $('#domesticIndicesGrid').innerHTML = data.domesticIndices.map((idx) => `
    <div class="kpi-card">
      <div class="kpi-label">
        <span>${esc(idx.name)}</span>
        <span class="pill">${esc(idx.marketStatus === 'OPEN' ? '장중' : idx.marketStatus === 'CLOSE' ? '장마감' : idx.marketStatus === 'PREOPEN' && data.marketSession?.isPreMarket ? 'KRX 장전(NXT 개장)' : idx.marketStatus)}</span>
      </div>
      <div class="kpi-value ${dirClass(idx.changeRate)}">${esc(idx.priceText)}</div>
      <div class="kpi-sub">
        <span class="mono ${dirClass(idx.changeRate)}">${esc(idx.changeText)} (${fmtPct(idx.changeRate)})</span>
        <a href="${esc(idx.sourceUrl)}" target="_blank" rel="noopener" class="small">네이버 ↗</a>
      </div>
    </div>
  `).join('');

  // Render Live NXT Pre-Market (08:00~08:50) / After-Market (15:30~20:00) Banner on Overview!
  const nxtBanner = $('#overviewNxtLiveBanner');
  if (nxtBanner) {
    const nxt = data.nxtLiveSummary;
    if (nxt?.active && nxt.topMovers?.length) {
      const isAfter = nxt.session === 'AFTER_MARKET';
      nxtBanner.classList.remove('hidden');
      nxtBanner.classList.toggle('after', isAfter);
      nxtBanner.innerHTML = `
        <div class="card-header" style="margin-bottom:6px;">
          <div>
            <h2>${isAfter ? '🌙' : '🌅'} ${esc(nxt.label)} <span class="pill pill-up">실시간 반영 중</span></h2>
            <p class="muted small">대체거래소 넥스트레이드(NXT) 실시간 체결 상위 강세 종목 — 클릭 시 심층 분석(NXT 실시간가 반영)으로 이동합니다.</p>
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-outline btn-sm" data-go="morning">아침 강세 감시창 →</button>
            ${isAfter ? `<button class="btn btn-primary btn-sm" data-go="aftermarket">애프터 5%↑ 분석 →</button>` : ''}
          </div>
        </div>
        <div class="nxt-movers-strip">
          ${nxt.topMovers.slice(0, 8).map((s) => `
            <div class="nxt-mover-chip" onclick="window.__openStock('${esc(s.code)}')">
              <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <strong style="font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(s.name)}</strong>
                <span class="nxt-chip-badge ${isAfter ? 'after' : ''}">${isAfter ? 'NXT 애프터' : 'NXT 프리'}</span>
              </div>
              <div style="display:flex; justify-content:space-between; align-items:baseline; margin-top:5px;">
                <span class="mono" style="font-weight:700;">${esc(s.priceText)}원</span>
                <span class="mono ${dirClass(s.changeRate)}" style="font-weight:800;">${fmtPct(s.changeRate)}</span>
              </div>
              <div class="small muted mono" style="margin-top:2px;">${esc(s.market)} · 거래대금 ${esc(s.tradingValueText)}</div>
            </div>
          `).join('')}
        </div>
      `;
    } else {
      nxtBanner.classList.add('hidden');
    }
  }

  renderOverviewKrxPortal(data.krxPortal);

  const keyIds = ['NASDAQ', 'SOX', 'NQ_F', 'KOSPI200_FUT', 'USDKRW', 'US10Y', 'US30Y', 'KR10Y', 'GOLD', 'WTI'];
  const core = keyIds.map((id) => data.globalItems.find((x) => x.id === id)).filter(Boolean);
  $('#overviewGlobalStrip').innerHTML = core.map((g) => `
    <div class="global-mini-card">
      <div class="name">${esc(g.name)}</div>
      <div class="val">${g.price !== null ? `${fmtNum(g.price)} <span class="small muted">${esc(g.unit)}</span>` : '데이터 없음'}</div>
      <div class="chg ${dirClass(g.changeRate)}">${fmtPct(g.changeRate)}</div>
      <div class="small muted" style="margin-top:4px;">${esc(g.impact)}</div>
    </div>
  `).join('');

  const o = data.outlook;
  const quickSectors = ['바이오', '반도체 · HBM', '2차전지', 'AI · 소프트웨어', '전력기기·전선', '방산', '조선', '화장품'];
  $('#overviewOutlookBody').innerHTML = `
    <div class="outlook-block">
      <h4 class="up">▲ 시장 긍정 요인</h4>
      <ul>${o.positives.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
    </div>
    <div class="outlook-block">
      <h4 class="down">▼ 시장 부정 · 주의 요인</h4>
      <ul>${o.negatives.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>
    </div>
    <div class="grid-2">
      <div class="outlook-block">
        <h4>강세 예상 업종 <span class="small muted" style="font-weight:400;">(클릭해 종목 보기)</span></h4>
        <div class="sector-tags">
          ${o.bullishSectors.map((s) => `<button type="button" class="pill pill-up sector-pill-btn ${state.activeSectorName === s ? 'active' : ''}" data-sector="${esc(s)}">${esc(s)} ▸</button>`).join('')}
        </div>
      </div>
      <div class="outlook-block">
        <h4>약세 주의 업종 <span class="small muted" style="font-weight:400;">(클릭해 종목 보기)</span></h4>
        <div class="sector-tags">
          ${o.cautiousSectors.map((s) => `<button type="button" class="pill pill-down sector-pill-btn ${state.activeSectorName === s ? 'active' : ''}" data-sector="${esc(s)}">${esc(s)} ▸</button>`).join('')}
        </div>
      </div>
    </div>
    <div class="sector-quick-bar">
      <span class="small muted" style="font-weight:700;">주요 업종 바로보기:</span>
      ${quickSectors.map((s) => `<button type="button" class="chip sector-pill-btn ${state.activeSectorName === s ? 'active' : ''}" data-sector="${esc(s)}">${esc(s)}</button>`).join('')}
    </div>
  `;
}

function renderOverviewKrxPortal(krx) {
  const bodyEl = $('#overviewKrxPortalBody');
  const metaEl = $('#overviewKrxPortalMeta');
  if (!bodyEl) return;

  if (!krx || !krx.ok) {
    if (metaEl) metaEl.textContent = '한국거래소(www.krx.co.kr) 연결 대기 중이거나 일시적 응답 지연입니다.';
    bodyEl.innerHTML = `<div class="empty-state small">한국거래소 공식 포털 데이터를 불러오지 못했습니다. <a href="https://www.krx.co.kr/main/main.jsp" target="_blank" rel="noopener">원문 직접 보기 ↗</a></div>`;
    return;
  }

  const baseDateText = krx.investorFlow?.baseDate ? `${krx.investorFlow.baseDate} 기준` : '직전영업일 기준';
  if (metaEl) {
    metaEl.textContent = `수집 시각(KST): ${fmtTime(krx.asOf)} · 투자자별 매매동향(${baseDateText}) · 상장현황·공매도 과열종목·시장운영공지·보도자료 실시간 연동`;
  }

  const indicesHtml = (krx.indices || []).length
    ? `<div class="krx-indices-strip">
        ${krx.indices.map((idx) => `
          <div class="krx-index-chip">
            <div class="name">${esc(idx.name)}</div>
            <div class="val ${dirClass(idx.changeRate)}">${esc(idx.priceText)}</div>
            <div class="chg ${dirClass(idx.changeRate)}">${esc(idx.changeRaw || fmtPct(idx.changeRate))}</div>
          </div>
        `).join('')}
      </div>`
    : '';

  const markets = krx.investorFlow?.markets || {};
  const activeKey = markets[state.krxInvestorTab]?.rows?.length ? state.krxInvestorTab : 'STK';
  const activeMkt = markets[activeKey] || { name: 'KOSPI', unit: '억원', rows: [] };
  const invTabs = [
    { key: 'STK', label: 'KOSPI' },
    { key: 'KSQ', label: 'KOSDAQ' },
    { key: 'KNX', label: 'KONEX' },
    { key: 'FU', label: '파생상품' }
  ];

  const cc = krx.listing?.companyCounts || {};
  const mc = krx.listing?.marketCapTrillion || {};
  const latestListing = krx.listing?.latestListing;
  const shortAlerts = (krx.listing?.disclosures || []).slice(0, 5);

  const combinedNotices = [
    ...(krx.pressReleases || []).slice(0, 4).map((x) => ({ ...x, badge: '보도자료', pillCls: 'pill-analysis' })),
    ...(krx.marketNotices || []).slice(0, 4).map((x) => ({ ...x, badge: '시장운영', pillCls: 'pill-warn' }))
  ];
  const briefs = (krx.briefs || []).slice(0, 4);

  bodyEl.innerHTML = `
    ${indicesHtml}
    <div class="krx-portal-grid">
      <div class="krx-subcard">
        <div class="krx-subcard-head">
          <h3>📊 KRX 투자자별 매매동향 <span class="small muted">(${esc(baseDateText)} · ${esc(activeMkt.unit)})</span></h3>
          <div class="filter-bar">
            ${invTabs.map((t) => `<button type="button" class="chip ${activeKey === t.key ? 'active' : ''}" data-krx-inv="${t.key}">${t.label}</button>`).join('')}
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead>
              <tr>
                <th>투자자</th>
                <th class="num">매도 (${esc(activeMkt.unit)})</th>
                <th class="num">매수 (${esc(activeMkt.unit)})</th>
                <th class="num">순매수 (${esc(activeMkt.unit)})</th>
              </tr>
            </thead>
            <tbody>
              ${(activeMkt.rows || []).map((r) => `
                <tr>
                  <td><strong>${esc(r.investor)}</strong></td>
                  <td class="num mono muted">${fmtNum(r.ask)}</td>
                  <td class="num mono muted">${fmtNum(r.bid)}</td>
                  <td class="num mono ${dirClass(r.net)}" style="font-weight:700;">${fmtSigned(r.net)}</td>
                </tr>
              `).join('') || `<tr><td colspan="4" class="muted small">데이터 없음</td></tr>`}
            </tbody>
          </table>
        </div>
        ${briefs.length ? `
          <div class="sector-tags" style="margin-top:2px;">
            <span class="small muted" style="font-weight:700;">KRX 공식 브리프:</span>
            ${briefs.map((b) => `<a href="${esc(b.url)}" target="_blank" rel="noopener" class="sector-tag">${esc(b.title)} ↗</a>`).join('')}
          </div>
        ` : ''}
      </div>

      <div class="krx-subcard">
        <div class="krx-subcard-head">
          <h3>🏢 상장 현황 &amp; 공매도·주요공시</h3>
          <a href="https://listing.krx.co.kr" target="_blank" rel="noopener" class="small">KRX 상장 ↗</a>
        </div>
        <div class="krx-stat-row">
          <div class="krx-stat-box">
            <div class="small muted">총 상장기업수</div>
            <div class="big">${cc.total ? `${fmtNum(cc.total)}사` : '-'}</div>
            <div class="small muted">코스피 ${fmtNum(cc.kospi)} · 코스닥 ${fmtNum(cc.kosdaq)} · 코넥스 ${fmtNum(cc.konex)}</div>
          </div>
          <div class="krx-stat-box">
            <div class="small muted">국내 총 시가총액</div>
            <div class="big">${mc.total ? `${fmtNum(mc.total)}조원` : '-'}</div>
            <div class="small muted">코스피 ${fmtNum(mc.kospi)}조 · 코스닥 ${fmtNum(mc.kosdaq)}조</div>
          </div>
        </div>
        ${latestListing ? `
          <div class="small" style="padding:7px 9px; border-radius:8px; background:var(--bg-card); border:1px solid var(--border);">
            <span class="pill pill-fact" style="margin-right:4px;">신규상장</span>
            <a href="${esc(latestListing.url)}" target="_blank" rel="noopener"><strong>${esc(latestListing.title)}</strong></a>
            <span class="muted mono"> (${esc(latestListing.date)})</span>
          </div>
        ` : ''}
        <div class="krx-notice-list">
          ${shortAlerts.map((d) => `
            <div class="krx-notice-item">
              <div class="krx-notice-meta">
                <span><strong>${esc(d.company)}</strong></span>
                <span class="pill pill-warn" style="padding:1px 6px; font-size:10px;">KRX 공시</span>
              </div>
              <a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a>
            </div>
          `).join('') || `<div class="small muted">최근 상장공시 없음</div>`}
        </div>
      </div>

      <div class="krx-subcard">
        <div class="krx-subcard-head">
          <h3>📢 KRX 보도자료 · 시장운영공지</h3>
          <a href="https://www.krx.co.kr/main/main.jsp" target="_blank" rel="noopener" class="small">더보기 ↗</a>
        </div>
        <div class="krx-notice-list" style="max-height:260px;">
          ${combinedNotices.map((n) => `
            <div class="krx-notice-item">
              <div class="krx-notice-meta">
                <span class="pill ${n.pillCls}" style="padding:1px 6px; font-size:10px;">${esc(n.badge)}</span>
                <span class="mono">${esc(n.date)}</span>
              </div>
              <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)}</a>
            </div>
          `).join('') || `<div class="small muted">최근 공지/보도자료 없음</div>`}
        </div>
      </div>
    </div>
  `;

  bodyEl.querySelectorAll('[data-krx-inv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.krxInvestorTab = btn.dataset.krxInv;
      renderOverviewKrxPortal(state.globalData?.krxPortal);
    });
  });
}

async function openSectorStocks(sectorName, opts = {}) {
  const { recordHistory = true, scroll = true } = opts;
  if (state.activeTab !== 'overview') {
    switchTab('overview', { recordHistory: false });
  }
  state.activeSectorName = sectorName;
  $$('.sector-pill-btn').forEach((b) => b.classList.toggle('active', b.dataset.sector === sectorName));

  if (recordHistory) {
    pushHistoryEntry({
      tab: 'overview',
      sectorName,
      label: `${sectorName} 업종 종목`
    });
  }

  const panel = $('#overviewSectorPanel');
  if (!panel) return;
  panel.classList.remove('hidden');
  panel.innerHTML = `<div class="loading-box"><div class="spinner"></div><strong>${esc(sectorName)}</strong> 업종 대표 종목 및 실시간 시세 불러오는 중...</div>`;
  if (scroll) panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  try {
    const data = await apiGet(`/api/sector-stocks?name=${encodeURIComponent(sectorName)}`);
    const sum = data.summary || {};
    panel.innerHTML = `
      <div class="card-header">
        <div>
          <h2>📌 ${esc(data.title)} — 업종 소속 종목 보기 <span class="pill ${dirClass(sum.avgChangeRate) === 'up' ? 'pill-up' : 'pill-down'}">평균 ${fmtPct(sum.avgChangeRate)}</span></h2>
          <p class="muted small">${esc(data.description)} · 총 ${sum.totalCount}종목 (상승 ${sum.risingCount} / 하락 ${sum.fallingCount}) · 종목 클릭 시 심층 분석으로 이동하며 상단 <strong>← 방향키</strong>로 바로 돌아올 수 있습니다.</p>
        </div>
        <button class="btn btn-ghost btn-sm" id="closeSectorPanelBtn">닫기 ✕</button>
      </div>
      ${data.matchedThemes?.length ? `
        <div class="sector-tags" style="margin-bottom:10px;">
          <span class="small muted">연동 실시간 테마:</span>
          ${data.matchedThemes.map((t) => `<span class="sector-tag">${esc(t.name)} <strong class="${dirClass(t.changeRate)}">${fmtPct(t.changeRate)}</strong></span>`).join('')}
        </div>
      ` : ''}
      <div class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>#</th>
              <th>종목명 (코드 · 시장)</th>
              <th>업종 내 역할 / 특징</th>
              <th class="num">현재가</th>
              <th class="num">등락률</th>
              <th class="num">거래대금</th>
              <th>심층 분석</th>
            </tr>
          </thead>
          <tbody>
            ${(data.stocks || []).map((st, idx) => `
              <tr style="cursor:pointer;" onclick="window.__openStock('${esc(st.code)}')">
                <td class="mono muted">${idx + 1}</td>
                <td>
                  <span class="stock-link">${esc(st.name)}</span>
                  <span class="small muted mono"> ${esc(st.code)} · ${esc(st.market)}</span>
                </td>
                <td class="small">
                  ${st.isCoreLeader ? `<span class="pill pill-fact" style="margin-right:4px;">대표</span>` : ''}
                  <span class="muted">${esc(st.role || '-')}</span>
                </td>
                <td class="num mono">${esc(st.priceText)}원</td>
                <td class="num mono ${dirClass(st.changeRate)}" style="font-weight:700;">${fmtPct(st.changeRate)}</td>
                <td class="num mono small">${esc(st.tradingValueText || '-')}</td>
                <td>
                  <button class="btn btn-outline btn-sm" onclick="event.stopPropagation(); window.__openStock('${esc(st.code)}')">심층 →</button>
                </td>
              </tr>
            `).join('') || `<tr><td colspan="7" class="empty-state">해당 업종 종목을 조회할 수 없습니다.</td></tr>`}
          </tbody>
        </table>
      </div>
    `;
    $('#closeSectorPanelBtn')?.addEventListener('click', () => {
      state.activeSectorName = null;
      panel.classList.add('hidden');
      $$('.sector-pill-btn').forEach((b) => b.classList.remove('active'));
    });
  } catch (e) {
    panel.innerHTML = `<div class="up" style="padding:14px;">업종 종목 조회 실패: ${esc(e.message)}</div>`;
  }
}

function renderGlobalCard(g) {
  return `
    <div class="global-full-card">
      <div class="top">
        <strong>${esc(g.name)}</strong>
        <a href="${esc(g.sourceUrl)}" target="_blank" rel="noopener" class="small">${esc(g.source)} ↗</a>
      </div>
      <div class="price-row">
        <span class="price">${g.price !== null ? fmtNum(g.price) : '데이터 없음'}</span>
        <span class="small muted">${esc(g.unit)}</span>
        <span class="mono ${dirClass(g.changeRate)}" style="font-weight:700; margin-left:auto;">
          ${g.change !== null ? fmtSigned(g.change) : '-'} (${fmtPct(g.changeRate)})
        </span>
      </div>
      <div class="impact-box">${esc(g.impact)}</div>
      <div class="sector-tags">${(g.sectors || []).map((s) => `<span class="sector-tag">#${esc(s)}</span>`).join('')}</div>
      <div class="small muted">기준 시각: ${g.timestamp ? fmtTime(g.timestamp) : '확인 불가'}</div>
    </div>
  `;
}

function renderGlobalTab(data) {
  $('#globalTimestamp').textContent = `기준 시각(KST): ${fmtTime(data.asOf)} · 총 ${data.globalItems.length}개 글로벌·선물·원자재·국채금리 지표 실시간 연동`;
  const byCat = (cats) => data.globalItems.filter((g) => cats.includes(g.category)).map(renderGlobalCard).join('');
  $('#globalUsGrid').innerHTML = byCat(['us_index']);
  $('#globalFuturesGrid').innerHTML = byCat(['futures']);
  $('#globalMacroAsiaGrid').innerHTML = byCat(['macro', 'asia']);
  if ($('#globalBondGrid')) $('#globalBondGrid').innerHTML = byCat(['bond']);
  $('#globalCommodityGrid').innerHTML = byCat(['commodity']);
}

// ---------- ENGINE 2A: Surge 20%+ ----------
async function loadSurge20(silent = false) {
  if (!silent) {
    $('#surgeTableBody').innerHTML = `<tr><td colspan="10"><div class="loading-box"><div class="spinner"></div>코스피·코스닥 20% 이상 급등 종목 공시·뉴스·수급 전수 검증 중...</div></td></tr>`;
  }
  try {
    const data = await apiGet('/api/surge20');
    state.surgeData = data;
    state.lastLoadedAt.surge20 = Date.now();
    $('#navSurgeCount').textContent = data.summary.totalCount;
    renderSurge20(data);
    updateOverviewMustCheck();
  } catch (e) {
    if (!silent) {
      $('#surgeTableBody').innerHTML = `<tr><td colspan="10" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
    }
  }
}

function renderSurge20(data) {
  const s = data.summary;
  $('#surgeSummaryStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>20% 이상 급등 종목</span><span class="pill pill-up">KOSPI+KOSDAQ</span></div>
      <div class="kpi-value up">${s.totalCount}종목</div>
      <div class="kpi-sub"><span class="muted">상한가 도달 ${s.upperLimitCount}종목</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>A등급 (공시·실적·수주)</span><span class="grade-badge grade-A">A</span></div>
      <div class="kpi-value">${s.gradeCounts.A}종목</div>
      <div class="kpi-sub"><span class="muted">강력한 공식 재료 확인</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>B / C등급 (이슈·테마)</span><span class="grade-badge grade-B">B/C</span></div>
      <div class="kpi-value">${s.gradeCounts.B + s.gradeCounts.C}종목</div>
      <div class="kpi-sub"><span class="muted">B ${s.gradeCounts.B} · C ${s.gradeCounts.C}</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>D등급 (미확인·고위험)</span><span class="grade-badge grade-D">D</span></div>
      <div class="kpi-value down">${s.gradeCounts.D}종목</div>
      <div class="kpi-sub"><span class="muted">추격매수·급락 각별 주의</span></div>
    </div>
  `;

  const rows = state.surgeFilter === 'ALL'
    ? data.stocks
    : data.stocks.filter((x) => x.grade === state.surgeFilter);

  $('#surgeCountLabel').textContent = `표시: ${rows.length} / 전체 ${data.stocks.length}종목 (기준: ${fmtTime(data.asOf)})`;

  if (!rows.length) {
    $('#surgeTableBody').innerHTML = `<tr><td colspan="10" class="empty-state">해당 조건의 20% 이상 급등 종목이 없습니다.</td></tr>`;
    return;
  }

  $('#surgeTableBody').innerHTML = rows.map((st) => `
    <tr class="surge-row" data-code="${esc(st.code)}" style="cursor:pointer;">
      <td><span class="grade-badge grade-${esc(st.grade)}">${esc(st.grade)}</span></td>
      <td>
        <div class="stock-link">${esc(st.name)}</div>
        <div class="small muted mono">${esc(st.code)} · ${esc(st.market)}${st.isUpperLimit ? ' · <span class="up">상한가</span>' : ''}</div>
      </td>
      <td class="num mono">${esc(st.priceText)}원</td>
      <td class="num mono up" style="font-weight:700;">+${st.changeRate?.toFixed(2)}%</td>
      <td class="num mono">${esc(st.tradingValueText)}</td>
      <td class="num mono small">
        <span class="${dirClass(st.priceFlow.ret5d)}">${fmtPct(st.priceFlow.ret5d)}</span> /
        <span class="${dirClass(st.priceFlow.ret20d)}">${fmtPct(st.priceFlow.ret20d)}</span>
      </td>
      <td class="small mono">
        외 <span class="${dirClass(st.flow.foreign1d)}">${fmtSigned(st.flow.foreign1d)}</span><br/>
        기 <span class="${dirClass(st.flow.inst1d)}">${fmtSigned(st.flow.inst1d)}</span>
      </td>
      <td style="max-width:290px;">
        <div style="font-weight:600; font-size:12.5px;">${esc(st.cause)}</div>
        <div class="small muted">발표: ${esc(st.newsTime)}</div>
      </td>
      <td style="max-width:220px;" class="small">
        <span class="${st.grade === 'D' ? 'up' : 'muted'}">${esc(st.dropRisks[0] || '-')}</span>
      </td>
      <td>
        <button class="btn btn-outline btn-sm deep-go-btn" data-code="${esc(st.code)}">심층 →</button>
      </td>
    </tr>
  `).join('');
}

function showSurgeDetail(code) {
  const st = state.surgeData?.stocks.find((x) => x.code === code);
  if (!st) return;
  const el = $('#surgeDetailCard');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="card-header">
      <div>
        <h2><span class="grade-badge grade-${esc(st.grade)}">${esc(st.grade)}</span> ${esc(st.name)} (${esc(st.code)} · ${esc(st.market)}) — 20% 급등 정밀 검증</h2>
        <p class="muted small">${esc(st.gradeDesc)} · ${esc(st.upperLimitNote)}</p>
      </div>
      <div class="header-actions">
        <a href="${esc(st.links.naver)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
        <a href="${esc(st.links.daum)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">다음 금융 ↗</a>
        <button class="btn btn-primary btn-sm" onclick="window.__openStock('${esc(st.code)}')">엔진 3 심층 분석 →</button>
      </div>
    </div>
    <div class="grid-3">
      <div class="outlook-block">
        <h4><span class="pill pill-fact">확인된 사실</span> 상승 원인 · 공시/뉴스</h4>
        <p style="font-size:13px; margin:6px 0;"><strong>${esc(st.cause)}</strong></p>
        <p class="small muted">발표 시각: ${esc(st.newsTime)} · 지속성 평가: ${esc(st.sustainability)}</p>
        <p class="small muted">수급 기준일(${esc(st.flow.asOf)}): 외인 ${fmtSigned(st.flow.foreign1d)}주 / 기관 ${fmtSigned(st.flow.inst1d)}주 / 개인 ${fmtSigned(st.flow.indiv1d)}주</p>
        ${st.recentDisclosures.length ? `<div class="small" style="margin-top:6px;"><strong>최근 공시:</strong><ul>${st.recentDisclosures.slice(0, 3).map((d) => `<li><a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)}</a> (${esc(d.datetime)})</li>`).join('')}</ul></div>` : ''}
      </div>
      <div class="outlook-block">
        <h4><span class="pill pill-analysis">분석</span> 추가 상승 가능 요인 &amp; 일정</h4>
        <ul>${st.upsideFactors.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>
        <div class="small muted" style="margin-top:8px;"><strong>향후 일정:</strong> ${esc(st.schedules.join(' / '))}</div>
      </div>
      <div class="outlook-block">
        <h4><span class="pill pill-warn">위험 검증</span> 차익실현 및 급락 위험</h4>
        <ul>${st.dropRisks.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      </div>
    </div>
  `;
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- ENGINE 2B: Pre-Market Candidates, Themes, News & Disclosures ----------
async function loadPreMarket(silent = false) {
  if (!silent) {
    $('#candidatesTableBody').innerHTML = `<tr><td colspan="11"><div class="loading-box"><div class="spinner"></div>거래대금·공시·수급·테마 데이터 검증 중...</div></td></tr>`;
  }
  try {
    const data = await apiGet('/api/premarket');
    state.preMarketData = data;
    state.lastLoadedAt.premarket = Date.now();
    renderPreMarket(data);
    renderOverviewWatchlist(data);
    updateOverviewMustCheck();
  } catch (e) {
    if (!silent) {
      $('#candidatesTableBody').innerHTML = `<tr><td colspan="11" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
    }
  }
}

function renderPreMarket(data) {
  $('#candidatesNote').textContent = data.candidatesNote;
  if (!data.topCandidates.length) {
    $('#candidatesTableBody').innerHTML = `<tr><td colspan="11" class="empty-state">현재 엄격한 근거 기준을 충족하는 장전/장중 급등 후보가 없습니다. (근거 없는 종목 미추천 원칙)</td></tr>`;
  } else {
    $('#candidatesTableBody').innerHTML = data.topCandidates.map((c) => `
      <tr>
        <td class="mono" style="font-weight:700;">#${c.rank}</td>
        <td><span class="grade-badge grade-${esc(c.grade)}">${esc(c.grade)}</span></td>
        <td>
          <div class="stock-link" onclick="window.__openStock('${esc(c.code)}')">${esc(c.name)}</div>
          <div class="small muted mono">${esc(c.code)} · ${esc(c.sector)}</div>
        </td>
        <td class="num mono">${esc(c.priceText)}원</td>
        <td class="num mono ${dirClass(c.changeRate)}" style="font-weight:700;">${fmtPct(c.changeRate)}</td>
        <td class="num mono">${esc(c.tradingValueText)}</td>
        <td style="max-width:220px;" class="small">
          ${c.issueUrl ? `<a href="${esc(c.issueUrl)}" target="_blank" rel="noopener">${esc(c.keyIssue.slice(0, 58))}</a>` : esc(c.keyIssue.slice(0, 58))}
        </td>
        <td style="max-width:200px;" class="small muted">${esc(c.basis)}</td>
        <td style="max-width:200px;" class="small">${esc(c.scenarioHint)}</td>
        <td style="max-width:190px;" class="small up">${esc(c.riskSummary)}</td>
        <td><button class="btn btn-outline btn-sm" onclick="window.__openStock('${esc(c.code)}')">분석</button></td>
      </tr>
    `).join('');
  }

  // 12 Core Themes
  $('#coreThemesGrid').innerHTML = data.coreThemes.map((t) => `
    <div class="theme-card" data-themeno="${t.leadTheme?.no || ''}" data-themename="${esc(t.name)}">
      <div class="kpi-label">
        <strong>${esc(t.name)}</strong>
        <span class="mono ${dirClass(t.avgChangeRate)}" style="font-weight:700;">${fmtPct(t.avgChangeRate)}</span>
      </div>
      <div class="small muted">
        ${t.leadTheme ? `주도: ${esc(t.leadTheme.name)} (${fmtPct(t.leadTheme.changeRate)})` : '매칭 테마 없음'}
      </div>
      <div class="small muted" style="margin-top:4px;">연관 테마 ${t.matchedCount}개 · 클릭해 종목 보기</div>
    </div>
  `).join('');

  // Trading Value Top 15
  $('#tradingValueBody').innerHTML = data.tradingValueTop.map((s) => `
    <tr>
      <td>
        <span class="stock-link" onclick="window.__openStock('${esc(s.code)}')">${esc(s.name)}</span>
        <span class="small muted mono"> ${esc(s.code)}</span>
      </td>
      <td class="num mono">${esc(s.priceText)}</td>
      <td class="num mono ${dirClass(s.changeRate)}">${fmtPct(s.changeRate)}</td>
      <td class="num mono">${esc(s.tradingValueText)}</td>
      <td><button class="btn btn-ghost btn-sm" onclick="window.__openStock('${esc(s.code)}')">분석</button></td>
    </tr>
  `).join('');

  renderLiveFeed();
}

function renderLiveFeed() {
  const data = state.preMarketData;
  if (!data) return;
  const el = $('#liveFeedList');
  if (state.feedFilter === 'news') {
    el.innerHTML = data.marketNews.map((n) => `
      <div class="feed-item">
        <div class="meta"><span>${esc(n.office)}</span><span class="mono">${esc(n.datetime)}</span></div>
        <a href="${esc(n.url)}" target="_blank" rel="noopener" class="title">${esc(n.title)}</a>
        ${n.summary ? `<div class="small muted" style="margin-top:4px;">${esc(n.summary.slice(0, 110))}...</div>` : ''}
      </div>
    `).join('') || `<div class="empty-state">뉴스 데이터 없음</div>`;
  } else if (state.feedFilter === 'kind') {
    el.innerHTML = data.kindDisclosures.map((d) => `
      <div class="feed-item">
        <div class="meta"><span><strong>${esc(d.company)}</strong> · ${esc(d.submitter)}</span><span class="mono">${esc(d.time)}</span></div>
        <a href="${esc(d.url)}" target="_blank" rel="noopener" class="title">${esc(d.title)}</a>
      </div>
    `).join('') || `<div class="empty-state">금일 KRX KIND 공시 없음 (장외/휴장일일 수 있습니다)</div>`;
  } else if (state.feedFilter === 'krx_market') {
    const kp = data.krxPortal;
    const rows = [
      ...(kp?.listingDisclosures || []).map((d) => ({
        left: `<strong>${esc(d.company)}</strong> · KRX 공매도/상장공시`,
        right: 'KRX',
        title: d.title,
        url: d.url
      })),
      ...(kp?.marketNotices || []).map((n) => ({
        left: `<strong>${esc(n.category)}</strong> · 한국거래소`,
        right: n.date,
        title: n.title,
        url: n.url
      }))
    ];
    el.innerHTML = rows.map((r) => `
      <div class="feed-item">
        <div class="meta"><span>${r.left}</span><span class="mono">${esc(r.right)}</span></div>
        <a href="${esc(r.url)}" target="_blank" rel="noopener" class="title">${esc(r.title)}</a>
      </div>
    `).join('') || `<div class="empty-state">한국거래소 시장운영공지 / 공매도 공시 없음</div>`;
  } else if (state.feedFilter === 'krx_news') {
    const kp = data.krxPortal;
    const rows = [
      ...(kp?.pressReleases || []).map((n) => ({
        left: `<strong>KRX 보도자료</strong> · 한국거래소`,
        right: n.date,
        title: n.title,
        url: n.url
      })),
      ...(kp?.regulationNotices || []).map((n) => ({
        left: `<strong>KRX 규정예고</strong> · 제도변경`,
        right: n.date,
        title: n.title,
        url: n.url
      })),
      ...(kp?.briefs || []).map((b) => ({
        left: `<strong>KRX 공식 간행물</strong> · 증시/공매도 브리프`,
        right: 'PDF/원문',
        title: b.title,
        url: b.url
      }))
    ];
    el.innerHTML = rows.map((r) => `
      <div class="feed-item">
        <div class="meta"><span>${r.left}</span><span class="mono">${esc(r.right)}</span></div>
        <a href="${esc(r.url)}" target="_blank" rel="noopener" class="title">${esc(r.title)}</a>
      </div>
    `).join('') || `<div class="empty-state">한국거래소 보도자료 / 규정예고 없음</div>`;
  } else {
    const dart = data.dartDisclosures;
    if (!dart?.enabled) {
      el.innerHTML = `<div class="empty-state">OpenDART API 키가 설정되지 않았습니다.<br/><button class="btn btn-outline btn-sm" style="margin-top:10px;" onclick="window.__goTab('integrations')">사이트 연동 · 설정에서 키 입력하기</button></div>`;
    } else if (dart.error) {
      el.innerHTML = `<div class="empty-state up">OpenDART 오류: ${esc(dart.error)}</div>`;
    } else {
      el.innerHTML = dart.items.map((d) => `
        <div class="feed-item">
          <div class="meta"><span><strong>${esc(d.corpName)}</strong> (${esc(d.stockCode || '-')})</span><span class="mono">${esc(d.date)}</span></div>
          <a href="${esc(d.url)}" target="_blank" rel="noopener" class="title">${esc(d.title)}</a>
        </div>
      `).join('') || `<div class="empty-state">최근 OpenDART 공시 없음</div>`;
    }
  }
}

async function loadThemeStocks(themeNo, themeName) {
  const panel = $('#themeStocksPanel');
  if (!themeNo) {
    panel.classList.add('hidden');
    return;
  }
  panel.classList.remove('hidden');
  panel.innerHTML = `<div class="loading-box"><div class="spinner"></div>${esc(themeName)} 전체 구성 종목 조회 중...</div>`;
  try {
    const res = await apiGet(`/api/theme/${themeNo}`);
    panel.innerHTML = `
      <div class="card-header">
        <h3>${esc(themeName)} — 실시간 테마 전 종목 (총 ${res.stocks.length}종목 · 대장/강세 ${res.strongCount ?? 0}종목)</h3>
        <button class="btn btn-ghost btn-sm" onclick="document.getElementById('themeStocksPanel').classList.add('hidden')">닫기 ✕</button>
      </div>
      <div class="table-wrap" style="max-height:460px; overflow-y:auto;">
        <table class="data-table compact">
          <thead>
            <tr><th>순위</th><th>대장 · 강세 표기</th><th>종목명</th><th class="num">현재가</th><th class="num">등락률</th><th class="num">거래대금</th><th>심층 분석</th></tr>
          </thead>
          <tbody>
            ${res.stocks.map((s, i) => `
              <tr style="cursor:pointer;" onclick="window.__openStock('${esc(s.code)}')">
                <td class="mono muted">#${i + 1}</td>
                <td>
                  ${s.leaderBadge
                    ? `<span class="leader-badge-pill tier${s.leaderTier || 1}">${esc(s.leaderBadge)}</span>`
                    : `<span class="small muted">관련주</span>`}
                </td>
                <td><span class="stock-link">${esc(s.name)}</span> <span class="small muted mono">${esc(s.code)} · ${esc(s.market)}</span></td>
                <td class="num mono">${esc(s.priceText)}원</td>
                <td class="num mono ${dirClass(s.changeRate)}" style="font-weight:700;">${fmtPct(s.changeRate)}</td>
                <td class="num mono">${esc(s.tradingValueText)}</td>
                <td><button class="btn btn-outline btn-sm" onclick="event.stopPropagation(); window.__openStock('${esc(s.code)}')">심층 →</button></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  } catch (e) {
    panel.innerHTML = `<div class="up">테마 종목 조회 실패: ${esc(e.message)}</div>`;
  }
}

function renderOverviewWatchlist(preData) {
  const picks = (preData.topCandidates || []).slice(0, 5);
  if (!picks.length) {
    $('#overviewWatchlist').innerHTML = `<div class="empty-state" style="grid-column:1/-1">현재 엄격한 근거 기준을 통과한 관심 종목이 없습니다. (근거 없는 추천 금지 원칙)</div>`;
    return;
  }
  $('#overviewWatchlist').innerHTML = picks.map((w) => `
    <div class="watch-card" onclick="window.__openStock('${esc(w.code)}')">
      <div class="head">
        <div>
          <strong>${esc(w.name)}</strong>
          <span class="small muted mono"> ${esc(w.code)}</span>
        </div>
        <span class="grade-badge grade-${esc(w.grade)}">${esc(w.grade)}</span>
      </div>
      <div class="price-line">
        <span style="font-size:18px; font-weight:700;">${esc(w.priceText)}원</span>
        <span class="${dirClass(w.changeRate)}" style="font-weight:700;">${fmtPct(w.changeRate)}</span>
      </div>
      <div class="small muted">${esc(w.keyIssue.slice(0, 65))}</div>
      <div class="small" style="color:var(--accent);">${esc(w.basis.slice(0, 68))}</div>
      <div class="levels">
        <div><div class="muted">지지선</div><div class="mono">${fmtNum(w.supportPrice)}</div></div>
        <div><div class="muted">저항선</div><div class="mono">${fmtNum(w.resistancePrice)}</div></div>
        <div><div class="muted">손절참고</div><div class="mono up">${fmtNum(w.stopLossPrice)}</div></div>
      </div>
    </div>
  `).join('');
}

function updateOverviewMustCheck() {
  const g = state.globalData;
  const s = state.surgeData;
  const p = state.preMarketData;
  const items = [];
  if (p?.coreThemes?.[0]) {
    const t = p.coreThemes[0];
    items.push(`시장 주도 테마: <strong>${esc(t.name)}</strong> (${fmtPct(t.avgChangeRate)}) — 실제 실적 수혜주와 단순 테마주 구분 필수`);
  }
  if (p?.tradingValueTop?.[0]) {
    const v = p.tradingValueTop[0];
    items.push(`거래대금 1위: <strong>${esc(v.name)}</strong> (${esc(v.tradingValueText)}, ${fmtPct(v.changeRate)}) — 기관·외국인 수급 연속성 확인`);
  }
  if (s?.summary) {
    items.push(`20% 이상 급등주 <strong>${s.summary.totalCount}종목</strong> 중 D등급(원인미확인/고위험) <strong>${s.summary.gradeCounts.D}종목</strong> — 추격매수 및 익일 차익매물 주의`);
  }
  if (g?.outlook) {
    items.push(`해외 변수: ${esc(g.outlook.positives[0])}`);
  }
  items.push(`시세 검증 원칙: 실제 매매 직전 호가·상한가 잔량은 증권사 HTS/MTS 및 DART·KRX KIND 원문 공시에서 최종 확인`);
  $('#overviewMustCheck').innerHTML = items.slice(0, 5).map((txt, i) => `
    <div class="must-check-item">
      <div class="must-num">${i + 1}</div>
      <div>${txt}</div>
    </div>
  `).join('');
}

// ---------- ETF Rankings & Constituents ----------
async function loadEtfs(silent = false) {
  const tbody = $('#etfTableBody');
  if (!silent && tbody) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="loading-box"><div class="spinner"></div>국내 상장 전체 ETF 등락순위 불러오는 중...</div></td></tr>`;
  }
  try {
    const data = await apiGet('/api/etfs');
    state.etfData = data;
    state.lastLoadedAt.etf = Date.now();
    const badge = $('#navEtfCount');
    if (badge) badge.textContent = data.totalCount;
    renderEtfCategories(data);
    renderEtfSummary(data);
    renderEtfTable();
    // Auto-select top ETF in current view if none selected yet
    const list = getFilteredEtfs();
    if (list.length && (!state.selectedEtfCode || !list.some((x) => x.code === state.selectedEtfCode))) {
      loadEtfConstituents(list[0].code);
    } else if (silent && state.selectedEtfCode) {
      loadEtfConstituents(state.selectedEtfCode, false);
    }
  } catch (e) {
    if (!silent && tbody) tbody.innerHTML = `<tr><td colspan="7" class="up">ETF 목록 조회 실패: ${esc(e.message)}</td></tr>`;
  }
}

function renderEtfCategories(data) {
  const bar = $('#etfCategoryBar');
  if (!bar) return;
  bar.innerHTML = [
    `<button class="chip ${state.etfCategory === 'ALL' ? 'active' : ''}" data-etf-cat="ALL">전체 분류 (${data.totalCount})</button>`,
    ...(data.categories || []).map((c) => `
      <button class="chip ${String(state.etfCategory) === String(c.id) ? 'active' : ''}" data-etf-cat="${c.id}">
        ${esc(c.name)} (${c.count})
      </button>
    `)
  ].join('');
}

function renderEtfSummary(data) {
  const s = data.summary || {};
  $('#etfTimestamp').textContent = `기준 시각(KST): ${fmtTime(data.asOf)} · 국내 상장 ETF 총 ${data.totalCount.toLocaleString()}종목 실시간 연동 (종목 클릭 시 편입 구성 종목 표시)`;
  $('#etfSummaryStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>전체 상장 ETF</span><span class="pill">KRX ETF</span></div>
      <div class="kpi-value">${data.totalCount.toLocaleString()}개</div>
      <div class="kpi-sub">
        <span class="up">상승 ${s.risingCount}</span>
        <span class="down">하락 ${s.fallingCount}</span>
        <span class="muted">보합 ${s.flatCount}</span>
      </div>
    </div>
    <div class="kpi-card" style="cursor:pointer;" ${s.topRiser ? `onclick="window.__selectEtf('${esc(s.topRiser.code)}')"` : ''}>
      <div class="kpi-label"><span>상승률 1위 ETF</span><span class="pill pill-up">TOP GAINER</span></div>
      <div class="kpi-value up">${s.topRiser ? fmtPct(s.topRiser.changeRate) : '-'}</div>
      <div class="kpi-sub"><span class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(s.topRiser?.name || '-')}</span></div>
    </div>
    <div class="kpi-card" style="cursor:pointer;" ${s.topFaller ? `onclick="window.__selectEtf('${esc(s.topFaller.code)}')"` : ''}>
      <div class="kpi-label"><span>하락률 1위 ETF</span><span class="pill pill-down">TOP LOSER</span></div>
      <div class="kpi-value down">${s.topFaller ? fmtPct(s.topFaller.changeRate) : '-'}</div>
      <div class="kpi-sub"><span class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(s.topFaller?.name || '-')}</span></div>
    </div>
    <div class="kpi-card" style="cursor:pointer;" ${s.topTradingValue ? `onclick="window.__selectEtf('${esc(s.topTradingValue.code)}')"` : ''}>
      <div class="kpi-label"><span>거래대금 1위 ETF</span><span class="pill pill-fact">자금 집중</span></div>
      <div class="kpi-value" style="font-size:18px;">${esc(s.topTradingValue?.tradingValueText || '-')}</div>
      <div class="kpi-sub"><span class="muted" style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(s.topTradingValue?.name || '-')}</span></div>
    </div>
  `;
}

function getFilteredEtfs() {
  const items = state.etfData?.items || [];
  const q = state.etfQuery.trim().toLowerCase();
  let filtered = items.filter((x) => {
    if (state.etfCategory !== 'ALL' && String(x.tabCode) !== String(state.etfCategory)) return false;
    if (state.etfMinVal && (x.tradingValueMillion || 0) < 1000) return false; // 10억원 이상
    if (q && !x.name.toLowerCase().includes(q) && !x.code.toLowerCase().includes(q)) return false;
    return true;
  });

  filtered = [...filtered];
  if (state.etfSort === 'rise') {
    filtered.sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999) || (b.tradingValueMillion - a.tradingValueMillion));
  } else if (state.etfSort === 'fall') {
    filtered.sort((a, b) => (a.changeRate ?? 999) - (b.changeRate ?? 999) || (b.tradingValueMillion - a.tradingValueMillion));
  } else if (state.etfSort === 'value') {
    filtered.sort((a, b) => (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0));
  } else if (state.etfSort === 'cap') {
    filtered.sort((a, b) => (b.marketCapEok ?? 0) - (a.marketCapEok ?? 0));
  } else if (state.etfSort === 'm3') {
    filtered.sort((a, b) => (b.threeMonthRate ?? -999) - (a.threeMonthRate ?? -999));
  }
  return filtered;
}

function renderEtfTable() {
  if (!state.etfData) return;
  const filtered = getFilteredEtfs();
  const rows = filtered.slice(0, state.etfLimit);
  $('#etfCountLabel').textContent = `표시: ${rows.length} / 조건 일치 ${filtered.length}종목`;

  if (!rows.length) {
    $('#etfTableBody').innerHTML = `<tr><td colspan="7" class="empty-state">조건에 일치하는 ETF가 없습니다.</td></tr>`;
    return;
  }

  $('#etfTableBody').innerHTML = rows.map((etf, idx) => `
    <tr class="etf-row ${state.selectedEtfCode === etf.code ? 'active' : ''}" data-etf-code="${esc(etf.code)}" style="cursor:pointer;">
      <td class="mono muted" style="font-weight:700;">#${idx + 1}</td>
      <td>
        <div class="stock-link">${esc(etf.name)}</div>
        <div class="small muted mono">${esc(etf.code)} · ${esc(etf.category)}${etf.marketCapText !== '-' ? ` · 시총 ${esc(etf.marketCapText)}` : ''}</div>
      </td>
      <td class="num mono">${esc(etf.priceText)}원</td>
      <td class="num mono ${dirClass(etf.changeRate)}" style="font-weight:700;">${fmtPct(etf.changeRate)}</td>
      <td class="num mono">${esc(etf.tradingValueText)}</td>
      <td class="num mono small ${dirClass(etf.threeMonthRate)}">${etf.threeMonthRate !== null ? fmtPct(etf.threeMonthRate) : '-'}</td>
      <td>
        <button class="btn btn-outline btn-sm etf-view-const-btn" data-etf-code="${esc(etf.code)}">구성종목</button>
      </td>
    </tr>
  `).join('');
}

async function loadEtfConstituents(code, scrollMobile = false) {
  state.selectedEtfCode = code;
  $$('#etfTableBody .etf-row').forEach((tr) => tr.classList.toggle('active', tr.dataset.etfCode === code));

  const panel = $('#etfConstituentsPanel');
  const etfMeta = state.etfData?.items?.find((x) => x.code === code);
  panel.innerHTML = `<div class="loading-box"><div class="spinner"></div>${esc(etfMeta?.name || code)} 편입 구성 종목 및 시세 조회 중...</div>`;

  if (scrollMobile && window.innerWidth <= 1100) {
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  try {
    const data = await apiGet(`/api/etf/${encodeURIComponent(code)}/constituents`);
    renderEtfConstituents(data, etfMeta);
  } catch (e) {
    panel.innerHTML = `<div class="up" style="padding:16px;">구성 종목 조회 실패: ${esc(e.message)}</div>`;
  }
}

function renderEtfConstituents(data, etfMeta) {
  const e = data.etf || {};
  const list = data.constituents || [];
  const priceText = e.priceText !== '-' ? e.priceText : (etfMeta?.priceText || '-');
  const changeRate = e.changeRate ?? etfMeta?.changeRate ?? null;
  const maxWeight = Math.max(1, ...list.map((c) => c.weight || 0));

  $('#etfConstituentsPanel').innerHTML = `
    <div class="card-header" style="margin-bottom:10px; align-items:flex-start;">
      <div>
        <div class="small muted mono">${esc(e.code)} · ${esc(etfMeta?.category || 'KRX ETF')}</div>
        <h2 style="margin-top:2px;">${esc(e.name || etfMeta?.name || e.code)}</h2>
      </div>
      <div style="text-align:right;">
        <div class="mono ${dirClass(changeRate)}" style="font-size:18px; font-weight:800;">${esc(priceText)}원</div>
        <div class="mono small ${dirClass(changeRate)}" style="font-weight:700;">${fmtPct(changeRate)}</div>
      </div>
    </div>

    <div class="etf-meta-strip">
      ${etfMeta ? `<span>NAV <strong>${esc(etfMeta.navText)}원</strong></span>` : ''}
      ${etfMeta && etfMeta.disparity !== null ? `<span>괴리율 <strong class="${dirClass(etfMeta.disparity)}">${fmtPct(etfMeta.disparity)}</strong></span>` : ''}
      ${etfMeta ? `<span>거래대금 <strong>${esc(etfMeta.tradingValueText)}</strong></span>` : ''}
      <span>전체 구성 <strong>${data.totalCount}종목</strong></span>
    </div>

    <div style="display:flex; gap:6px; flex-wrap:wrap; margin-bottom:12px;">
      <a href="${esc(e.links?.naver || `https://stock.naver.com/domestic/stock/${e.code}/total`)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
      <a href="${esc(e.links?.daum || `https://finance.daum.net/quotes/A${e.code}`)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">다음 금융 ↗</a>
      <button class="btn btn-ghost btn-sm" onclick="window.__openStock('${esc(e.code)}')">ETF 차트/수급 보기 →</button>
    </div>

    <div class="sidebar-section-title" style="display:flex; justify-content:space-between;">
      <span>편입 상위 구성 종목 (PDF 기준)</span>
      <span class="mono">상위 ${list.length} / 전체 ${data.totalCount}</span>
    </div>

    ${list.length ? `
      <div class="table-wrap">
        <table class="data-table compact">
          <thead>
            <tr>
              <th>#</th>
              <th>구성 종목명</th>
              <th>비중</th>
              <th class="num">현재가</th>
              <th class="num">등락률</th>
              <th>이동</th>
            </tr>
          </thead>
          <tbody>
            ${list.map((c) => `
              <tr>
                <td class="mono muted">${c.rank}</td>
                <td>
                  ${c.isDomestic
                    ? `<div class="stock-link" onclick="window.__openStock('${esc(c.itemCode)}')">${esc(c.name)}</div>`
                    : (c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener" class="stock-link">${esc(c.name)} ↗</a>` : `<strong>${esc(c.name)}</strong>`)
                  }
                  <div class="small muted mono">${esc(c.code || '-')} · ${esc(c.market)}${c.cuUnitQuantity ? ` · ${fmtNum(c.cuUnitQuantity)}${esc(c.cuUnit)}` : ''}</div>
                </td>
                <td style="min-width:96px;">
                  <div class="mono small" style="font-weight:700;">${c.weight !== null ? `${c.weight.toFixed(2)}%` : '-'}</div>
                  <div class="etf-weight-track"><div class="etf-weight-fill" style="width:${c.weight !== null ? Math.min(100, (c.weight / maxWeight) * 100) : 0}%"></div></div>
                </td>
                <td class="num mono small">${c.isDomestic ? `${esc(c.priceText)}원` : '<span class="muted">해외/자산</span>'}</td>
                <td class="num mono small ${dirClass(c.changeRate)}" style="font-weight:700;">${c.changeRate !== null ? fmtPct(c.changeRate) : '-'}</td>
                <td>
                  ${c.isDomestic
                    ? `<button class="btn btn-outline btn-sm" onclick="window.__openStock('${esc(c.itemCode)}')">심층</button>`
                    : (c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener" class="btn btn-ghost btn-sm">원문 ↗</a>` : '-')
                  }
                </td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    ` : `<div class="empty-state" style="padding:24px 10px;">파생·합성·채권형 ETF이거나 공개된 개별 주식 구성 종목이 없습니다.<br/><a href="${esc(e.links?.naver || '#')}" target="_blank" rel="noopener" class="small">네이버 증권에서 기초자산 상세 확인 ↗</a></div>`}
  `;
}

// ---------- ENGINE 3: Deep Single Stock Analyzer ----------
async function loadDeepStock(code, opts = {}) {
  const { recordHistory = true, silent = false } = opts;
  if (recordHistory) {
    pushHistoryEntry({ tab: 'stock', stockCode: code, label: `종목 분석 (${code})` });
  }
  const root = $('#stockAnalyzerRoot');
  if (!silent) {
    root.innerHTML = `<div class="card loading-box"><div class="spinner"></div>종목코드 ${esc(code)} 실시간 시세·일봉 기술지표·외인/기관/개인 수급·공시·뉴스 통합 분석 중...</div>`;
  }
  try {
    const data = await apiGet(`/api/stock/${encodeURIComponent(code)}`);
    state.currentStock = data;
    state.lastLoadedAt.stock = Date.now();
    const curHist = state.navHistory[state.navIndex];
    if (curHist && curHist.tab === 'stock' && curHist.stockCode === code && data?.meta?.name) {
      curHist.label = `${data.meta.name} 심층 분석`;
      updateHistoryButtons();
    }
    if (silent && state.chartEditorOpen) {
      // Do not wipe indicator editor inputs while user is editing; just refresh chart candles in place
      if (typeof state.refreshActiveChartFn === 'function') {
        state.refreshActiveChartFn(true);
      }
      return;
    }
    renderDeepStock(data);
  } catch (e) {
    if (!silent) {
      root.innerHTML = `<div class="card up">종목 분석 실패: ${esc(e.message)}</div>`;
    }
  }
}

function renderDeepStock(d) {
  const m = d.meta;
  const t = d.technicals;
  const c = d.catalyst;
  const sc = d.scenarios;
  const fl = d.flow;

  const root = $('#stockAnalyzerRoot');
  root.innerHTML = `
    <!-- Stock Header Card -->
    <div class="card">
      <div class="stock-hero">
        <div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="grade-badge grade-${esc(c.grade)}">${esc(c.grade)}등급</span>
            <h2 style="margin:0; font-size:22px;">${esc(m.name)}</h2>
            ${m.isOverMarketApplied ? `<span class="nxt-chip-badge ${m.overMarketSession === 'AFTER_MARKET' ? 'after' : ''}">${m.overMarketSession === 'AFTER_MARKET' ? '🌙 NXT 애프터마켓 실시간' : '🌅 NXT 프리마켓 실시간'}</span>` : ''}
            <span class="mono muted">${esc(m.code)} · ${esc(m.market)} · ${esc(m.sector)}</span>
          </div>
          <div class="small muted" style="margin-top:6px;">
            기준 시각: ${esc(m.timestamp || '-')} (${esc(m.delayTimeName)}) · 시총 ${esc(m.marketCapText)} · 거래대금 ${esc(m.tradingValueText)}
            ${m.isOverMarketApplied
              ? ` · KRX 기준가 ${esc(m.regularPriceText)}원 (${fmtPct(m.regularChangeRate)})`
              : (m.overMarket?.overPrice ? ` · 시간외 ${esc(m.overMarket.overPrice)}원 (${esc(m.overMarket.fluctuationsRatio)}%)` : '')}
          </div>
        </div>
        <div style="text-align:right;">
          <div class="stock-hero-price ${dirClass(m.changeRate)}">${esc(m.priceText)}원</div>
          <div class="mono ${dirClass(m.changeRate)}" style="font-weight:700;">
            ${fmtSigned(m.change)}원 (${fmtPct(m.changeRate)})
          </div>
          <div style="margin-top:8px; display:flex; gap:6px; justify-content:flex-end; flex-wrap:wrap;">
            <a href="${esc(m.links.naver)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
            <a href="${esc(m.links.daum)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">다음 금융 ↗</a>
            <a href="${esc(m.links.dart)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">DART 공시 ↗</a>
            <a href="${esc(m.links.kind)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">KRX KIND ↗</a>
          </div>
        </div>
      </div>
      ${c.warnings.length ? `<div class="outlook-block" style="margin-top:12px; border-color:var(--warn);"><strong class="up">⚠ 위험 경고 감지:</strong> ${esc(c.warnings.join(' | '))}</div>` : ''}
    </div>

    <!-- 3-Pillar Strict Separation: [확인된 사실] / [분석] / [전망] -->
    <div class="three-way-grid">
      <div class="pillar-card fact">
        <span class="pill pill-fact">[확인된 사실]</span>
        <ul>${d.sections.facts.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="pillar-card analysis">
        <span class="pill pill-analysis">[분석]</span>
        <ul>${d.sections.analysis.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="pillar-card forecast">
        <span class="pill pill-forecast">[전망 · 조건별 시나리오]</span>
        ${sc.supported ? `
          <div class="forecast-mini-list">
            <div class="forecast-mini-item cons">
              <div class="forecast-mini-head">
                <span class="forecast-mini-tag cons">🛡 보수적</span>
                <span class="mono forecast-mini-range">${esc(sc.conservative.rangeText)}</span>
                <span class="mono forecast-mini-pct down">${esc(sc.conservative.pctText)}</span>
              </div>
              <div class="forecast-mini-cond">${esc(sc.conservative.condition)}</div>
            </div>
            <div class="forecast-mini-item neut">
              <div class="forecast-mini-head">
                <span class="forecast-mini-tag neut">⚖ 중립적</span>
                <span class="mono forecast-mini-range">${esc(sc.neutral.rangeText)}</span>
                <span class="mono forecast-mini-pct" style="color:var(--accent);">${esc(sc.neutral.pctText)}</span>
              </div>
              <div class="forecast-mini-cond">${esc(sc.neutral.condition)}</div>
            </div>
            <div class="forecast-mini-item bull">
              <div class="forecast-mini-head">
                <span class="forecast-mini-tag bull">🚀 긍정적</span>
                <span class="mono forecast-mini-range">${esc(sc.bullish.rangeText)}</span>
                <span class="mono forecast-mini-pct up">${esc(sc.bullish.pctText)}</span>
              </div>
              <div class="forecast-mini-cond">${esc(sc.bullish.condition)}</div>
            </div>
          </div>
          <div class="forecast-key-prices">
            <div class="fkp-chip"><span>1차 지지</span><strong class="mono">${fmtNum(sc.riskLevels.support1)}원</strong></div>
            <div class="fkp-chip"><span>1차 저항</span><strong class="mono">${fmtNum(sc.riskLevels.resistance1)}원</strong></div>
            <div class="fkp-chip warn"><span>손절 참고</span><strong class="mono">${fmtNum(sc.riskLevels.stopLossRef)}원 (${esc(sc.riskLevels.stopLossPct)})</strong></div>
          </div>
          ${(m.changeRate !== null && m.changeRate >= 15) ? `<div class="forecast-warn-box">⚠ 당일 급등(+${m.changeRate}%) 구간으로 재료 선반영·차익매물 변동성이 커 추격매수에 유의하세요.</div>` : ''}
        ` : `<ul>${d.sections.forecast.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`}
      </div>
    </div>

    <!-- Interactive Multi-Timeframe Chart + Customizable Indicators -->
    <div class="card">
      <div class="card-header">
        <div>
          <h2>📊 실시간 차트 · 일봉 / 주봉 / 월봉 / 분봉 &amp; 사용자 맞춤 지표</h2>
          <p id="stockChartSourceNote" class="small muted">네이버 증권(KRX) 실시간 시세 기반 — 주기를 자유롭게 전환하고 지표를 수정·추가할 수 있습니다.</p>
        </div>
        <button type="button" id="toggleIndicatorEditorBtn" class="btn ${state.chartEditorOpen ? 'btn-primary' : 'btn-outline'} btn-sm">
          ⚙ 지표 수정 · 추가 (${state.chartIndicators.filter((x) => x.enabled).length})
        </button>
      </div>

      <!-- Timeframe & Visible Candle Toolbar -->
      <div class="chart-toolbar">
        <div class="filter-bar" id="stockTfBar">
          <button type="button" class="chip ${state.chartTf === 'min1' ? 'active' : ''}" data-tf="min1">1분</button>
          <button type="button" class="chip ${state.chartTf === 'min5' ? 'active' : ''}" data-tf="min5">5분</button>
          <button type="button" class="chip ${state.chartTf === 'min15' ? 'active' : ''}" data-tf="min15">15분</button>
          <button type="button" class="chip ${state.chartTf === 'min30' ? 'active' : ''}" data-tf="min30">30분</button>
          <button type="button" class="chip ${state.chartTf === 'min60' ? 'active' : ''}" data-tf="min60">60분</button>
          <span style="width:1px; height:18px; background:var(--border-light); margin:0 3px;"></span>
          <button type="button" class="chip ${state.chartTf === 'day' ? 'active' : ''}" data-tf="day">일봉</button>
          <button type="button" class="chip ${state.chartTf === 'week' ? 'active' : ''}" data-tf="week">주봉</button>
          <button type="button" class="chip ${state.chartTf === 'month' ? 'active' : ''}" data-tf="month">월봉</button>
        </div>
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <div class="chart-bg-picker" title="차트 배경색 변경">
            <span class="small muted">배경색:</span>
            ${CHART_BG_PRESETS.map((p) => `
              <button type="button" class="bg-swatch-btn ${state.chartBgColor.toLowerCase() === p.color.toLowerCase() ? 'active' : ''}" data-bg-color="${p.color}" title="${esc(p.label)}" style="background:${p.color};"></button>
            `).join('')}
            <input type="color" id="stockChartBgInput" class="ind-color" value="${esc(state.chartBgColor)}" title="원하는 차트 배경색 직접 선택" />
          </div>
          <span class="small muted">봉수:</span>
          <select id="stockChartCountSelect" class="etf-select">
            <option value="60" ${state.chartVisibleCount === 60 ? 'selected' : ''}>최근 60봉</option>
            <option value="100" ${state.chartVisibleCount === 100 ? 'selected' : ''}>최근 100봉</option>
            <option value="160" ${state.chartVisibleCount === 160 ? 'selected' : ''}>최근 160봉</option>
            <option value="0" ${state.chartVisibleCount === 0 ? 'selected' : ''}>전체 봉</option>
          </select>
        </div>
      </div>

      <!-- Expandable Custom Indicator Editor (Edit / Add / Delete / Reset) -->
      <div id="stockIndicatorEditor" class="${state.chartEditorOpen ? '' : 'hidden'}"></div>

      <!-- Hover OHLCV Readout + Active Legend -->
      <div id="stockChartHoverBar" class="chart-hover-bar">차트 위에 마우스를 올리면 봉별 시가·고가·저가·종가·거래량 및 지표 수치가 표시됩니다.</div>
      <div id="stockChartLegend" class="chart-legend"></div>

      <div class="chart-canvas-wrap" style="height:400px;">
        <canvas id="stockChartCanvas"></canvas>
      </div>
    </div>

    <!-- Upside Potential 3 Scenarios -->
    <div class="card">
      <div class="card-header">
        <div>
          <h2>🧭 조건별 시나리오 &amp; 핵심 위험관리 가격 <span class="pill pill-forecast">전망</span></h2>
          <p class="muted small">${esc(sc.supported ? sc.basisNote : sc.reason)}</p>
        </div>
      </div>
      ${sc.supported ? `
        <!-- Visual Price Milestone Ladder -->
        <div class="price-ladder">
          <div class="ladder-step stop">
            <div class="ladder-label">🚨 손절 참고선</div>
            <div class="ladder-price mono">${fmtNum(sc.riskLevels.stopLossRef)}원</div>
            <div class="ladder-pct mono">${esc(sc.riskLevels.stopLossPct)}</div>
          </div>
          <div class="ladder-arrow">›</div>
          <div class="ladder-step sup">
            <div class="ladder-label">🛡 1차 지지선</div>
            <div class="ladder-price mono">${fmtNum(sc.riskLevels.support1)}원</div>
            <div class="ladder-pct mono">${esc(sc.riskLevels.support1Pct || '-')}</div>
          </div>
          <div class="ladder-arrow">›</div>
          <div class="ladder-step cur">
            <div class="ladder-label">📍 현재가</div>
            <div class="ladder-price mono">${esc(m.priceText)}원</div>
            <div class="ladder-pct mono ${dirClass(m.changeRate)}">${fmtPct(m.changeRate)}</div>
          </div>
          <div class="ladder-arrow">›</div>
          <div class="ladder-step res1">
            <div class="ladder-label">🎯 1차 저항선</div>
            <div class="ladder-price mono">${fmtNum(sc.riskLevels.resistance1)}원</div>
            <div class="ladder-pct mono">${esc(sc.riskLevels.resistance1Pct || '-')}</div>
          </div>
          <div class="ladder-arrow">›</div>
          <div class="ladder-step res2">
            <div class="ladder-label">🔥 2차 저항선</div>
            <div class="ladder-price mono">${fmtNum(sc.riskLevels.resistance2)}원</div>
            <div class="ladder-pct mono">${esc(sc.riskLevels.resistance2Pct || '-')}</div>
          </div>
        </div>

        <div class="scenario-grid">
          ${[
            { key: 'cons', badge: '🛡 보수적', pctCls: 'down', item: sc.conservative },
            { key: 'neut', badge: '⚖ 중립적', pctCls: 'accent', item: sc.neutral },
            { key: 'bull', badge: '🚀 긍정적', pctCls: 'up', item: sc.bullish }
          ].map(({ key, badge, pctCls, item }) => `
            <div class="scenario-box ${key}">
              <div class="scenario-head">
                <span class="forecast-mini-tag ${key}">${badge}</span>
                <span class="scenario-basis">${esc(item.basisLabel || item.subtitle || '')}</span>
              </div>
              <div class="scenario-range mono">${esc(item.rangeText)}</div>
              <div class="scenario-pct-row">
                <span class="scenario-pct-badge ${pctCls} mono">현재가 대비 ${esc(item.pctText)}</span>
              </div>
              <div class="scenario-section-label">성립 조건 (체크포인트)</div>
              ${item.checkpoints?.length ? `
                <ul class="scenario-check-list">
                  ${item.checkpoints.map((cp) => `<li>${esc(cp)}</li>`).join('')}
                </ul>
              ` : `<div class="small muted">${esc(item.condition)}</div>`}
              ${item.action ? `
                <div class="scenario-action">
                  <strong>💡 대응:</strong> ${esc(item.action)}
                </div>
              ` : ''}
            </div>
          `).join('')}
        </div>
      ` : `<div class="empty-state">${esc(sc.reason)}</div>`}
    </div>

    <!-- Contract / Issue Revenue Impact Simulator (Section 6 & 7 of 주식 분석.txt) -->
    <div class="card">
      <div class="card-header">
        <div>
          <h2>수주 · 공급계약 실질 영향 시뮬레이터 <span class="muted small">(아직 주가에 반영되지 않은 이슈 검증)</span></h2>
          <p class="muted small">공시된 계약금액을 입력하면 실제 기업 매출액(${fmtKrw(m.financials.sales)}) 대비 비중과 추정 영업이익 기여도를 계산합니다.</p>
        </div>
      </div>
      <div class="calc-grid">
        <label>
          <span>공시 계약/수주 금액 (억원)</span>
          <input id="calcContractBillion" type="number" min="0" step="1" placeholder="예: 500" />
        </label>
        <label>
          <span>계약 기간 (년)</span>
          <input id="calcYears" type="number" min="0.25" step="0.5" value="1" />
        </label>
        <label>
          <span>추정 영업이익률 (%, 기본값: 실제 OPM)</span>
          <input id="calcOpm" type="number" step="0.5" value="${m.financials.sales && m.financials.operatingProfit ? ((m.financials.operatingProfit / m.financials.sales) * 100).toFixed(1) : 10}" />
        </label>
      </div>
      <div id="calcOutput" class="calc-result muted">계약 금액(억원)을 입력하면 매출 대비 비중(%)과 시가총액 대비 규모를 즉시 계산합니다.</div>
    </div>

    <!-- Technical Indicators + Volume Profile -->
    <div class="grid-2">
      <div class="card">
        <div class="card-header"><h2>7. 기술적 지표 종합 (12대 지표)</h2></div>
        ${t.available ? `
          <div class="tech-grid">
            <div class="tech-tile"><div class="label">이평선 배열</div><div class="val" style="font-size:13.5px;">${esc(t.alignment)}</div><div class="desc">5일 ${fmtNum(t.ma.ma5)} / 20일 ${fmtNum(t.ma.ma20)}</div></div>
            <div class="tech-tile"><div class="label">RSI (14)</div><div class="val">${t.rsi14 ?? '-'}</div><div class="desc">${esc(t.rsiState)}</div></div>
            <div class="tech-tile"><div class="label">MACD (12,26,9)</div><div class="val">${t.macd.value ?? '-'}</div><div class="desc">${esc(t.macd.state)}</div></div>
            <div class="tech-tile"><div class="label">볼린저밴드 (20,2)</div><div class="val">%B ${t.bb.percentB ?? '-'}%</div><div class="desc">${esc(t.bb.state)}</div></div>
            <div class="tech-tile"><div class="label">DMI (+DI / -DI / ADX)</div><div class="val">${t.dmi.pdi ?? '-'} / ${t.dmi.mdi ?? '-'}</div><div class="desc">ADX ${t.dmi.adx ?? '-'} · ${esc(t.dmi.state)}</div></div>
            <div class="tech-tile"><div class="label">CCI (20)</div><div class="val">${t.cci20 ?? '-'}</div><div class="desc">${esc(t.cciState)}</div></div>
            <div class="tech-tile"><div class="label">OBV 추세</div><div class="val" style="font-size:13px;">${esc(t.obv.trend)}</div><div class="desc">누적거래량 방향성</div></div>
            <div class="tech-tile"><div class="label">일목균형표</div><div class="val" style="font-size:12.5px;">${esc(t.ichimoku.position)}</div><div class="desc">전환 ${fmtNum(t.ichimoku.tenkan)} / 기준 ${fmtNum(t.ichimoku.kijun)}</div></div>
            <div class="tech-tile"><div class="label">거래량 (vs 20일 평균)</div><div class="val">${t.volume.ratio ?? '-'}배</div><div class="desc">${esc(t.volume.quality)}</div></div>
            <div class="tech-tile"><div class="label">최근 5일 / 20일 수익률</div><div class="val"><span class="${dirClass(t.returns.d5)}">${fmtPct(t.returns.d5)}</span> / <span class="${dirClass(t.returns.d20)}">${fmtPct(t.returns.d20)}</span></div><div class="desc">60일 고점 대비 ${fmtPct(t.range60d.fromHighPct)}</div></div>
          </div>
        ` : `<div class="empty-state">${esc(t.reason)}</div>`}
      </div>

      <div class="card">
        <div class="card-header"><h2>가격대별 매물대 (최근 60거래일) &amp; 유사 기업 비교</h2></div>
        ${t.available ? `
          <div style="margin-bottom:16px;">
            ${t.volumeProfile.slice().reverse().map((vp) => `
              <div class="vp-row">
                <span class="mono small">${fmtNum(vp.low)}~${fmtNum(vp.high)}</span>
                <div class="vp-track"><div class="vp-fill" style="width:${Math.min(100, vp.sharePct * 2.5)}%"></div></div>
                <span class="mono small" style="text-align:right;">${vp.sharePct}%</span>
              </div>
            `).join('')}
          </div>
        ` : ''}
        <div class="sidebar-section-title">동일 업종 유사 기업 반응</div>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead><tr><th>기업명</th><th class="num">현재가</th><th class="num">등락률</th><th>이동</th></tr></thead>
            <tbody>
              ${m.peers.map((p) => `
                <tr>
                  <td><strong>${esc(p.name)}</strong> <span class="small muted mono">${esc(p.code)}</span></td>
                  <td class="num mono">${esc(p.price)}</td>
                  <td class="num mono ${dirClass(p.changeRate)}">${fmtPct(p.changeRate)}</td>
                  <td><button class="btn btn-ghost btn-sm" onclick="window.__openStock('${esc(p.code)}')">분석</button></td>
                </tr>
              `).join('') || `<tr><td colspan="4" class="muted">유사 기업 데이터 없음</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <!-- Supply & Demand + Disclosures & News -->
    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2>분기별 실적 성장 심층 분석 (전년동기 YoY · 전분기 QoQ)</h2>
            <p class="muted small">${d.quarterly?.available ? `${esc(d.quarterly.latestPeriod)} 기준 · ${esc(d.quarterly.growthLabel)} (단위: 억원)` : '분기 재무제표 미제공'}${d.exportSector ? ` · 수출 섹터: ${esc(d.exportSector.name)}` : ''}</p>
          </div>
          ${d.deepGrowth ? `<span class="grade-badge grade-${esc(d.deepGrowth.growthGradeCode)}">${esc(d.deepGrowth.growthGradeCode)} (${d.deepGrowth.growthScore}점)</span>` : ''}
        </div>
        ${d.quarterly?.available ? renderQuarterlyMiniBlock(d.quarterly) : `<div class="empty-state" style="padding:24px;">분기 재무제표 데이터를 제공하지 않는 종목입니다.</div>`}
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2>외국인 수급 배경 · 향후 계약/수주/예정 이슈 분석</h2>
            <p class="muted small">${esc(d.deepGrowth?.verdict || '실적·공시·뉴스 기반 객관적 근거 검증')}</p>
          </div>
        </div>
        ${d.deepGrowth ? renderDeepGrowthCatalystBlock(d.deepGrowth) : `<div class="empty-state" style="padding:24px;">분석 데이터 없음</div>`}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="card-header">
          <div>
            <h2>8. 투자자별 수급 분석 (외국인 · 기관 · 개인)</h2>
            <p class="muted small">${esc(fl.method)} (기준일: ${esc(fl.asOf)})</p>
          </div>
        </div>
        <div class="kpi-grid-4" style="grid-template-columns:repeat(3,1fr);">
          <div class="tech-tile"><div class="label">5일 누적 외국인</div><div class="val ${dirClass(fl.cum5d.foreign)}">${fmtSigned(fl.cum5d.foreign)}주</div></div>
          <div class="tech-tile"><div class="label">5일 누적 기관</div><div class="val ${dirClass(fl.cum5d.institution)}">${fmtSigned(fl.cum5d.institution)}주</div></div>
          <div class="tech-tile"><div class="label">20일 누적 외인/기관</div><div class="val small"><span class="${dirClass(fl.cum20d.foreign)}">${fmtSigned(fl.cum20d.foreign)}</span> / <span class="${dirClass(fl.cum20d.institution)}">${fmtSigned(fl.cum20d.institution)}</span></div></div>
        </div>
        <div class="table-wrap">
          <table class="data-table compact">
            <thead><tr><th>일자</th><th class="num">종가</th><th class="num">외국인</th><th class="num">기관</th><th class="num">개인</th></tr></thead>
            <tbody>
              ${fl.daily.slice(0, 8).map((row) => `
                <tr>
                  <td class="mono small">${esc(row.date)}</td>
                  <td class="num mono">${fmtNum(row.closePrice)}</td>
                  <td class="num mono ${dirClass(row.foreign)}">${fmtSigned(row.foreign)}</td>
                  <td class="num mono ${dirClass(row.institution)}">${fmtSigned(row.institution)}</td>
                  <td class="num mono ${dirClass(row.individual)}">${row.individual !== null ? fmtSigned(row.individual) : '-'}</td>
                </tr>
              `).join('') || `<tr><td colspan="5" class="muted">수급 데이터 없음</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-header"><h2>종목 공식 공시 &amp; 최신 검증 뉴스</h2></div>
        <div class="sidebar-section-title">공식 공시 (KRX / KOSCOM / DART)</div>
        <div class="feed-list" style="max-height:200px; margin-bottom:14px;">
          ${d.disclosures.slice(0, 6).map((x) => `
            <div class="feed-item">
              <div class="meta"><span>${esc(x.author)}</span><span class="mono">${esc(x.datetime)}</span></div>
              <a href="${esc(x.url)}" target="_blank" rel="noopener" class="title">${esc(x.title)}</a>
            </div>
          `).join('') || `<div class="small muted">최근 공시 없음</div>`}
        </div>
        <div class="sidebar-section-title">최신 언론 보도 (발표 시각 포함)</div>
        <div class="feed-list" style="max-height:220px;">
          ${d.news.slice(0, 8).map((x) => `
            <div class="feed-item">
              <div class="meta"><span>${esc(x.office)}</span><span class="mono">${esc(x.datetime)}</span></div>
              <a href="${esc(x.url)}" target="_blank" rel="noopener" class="title">${esc(x.title)}</a>
            </div>
          `).join('') || `<div class="small muted">최근 뉴스 없음</div>`}
        </div>
      </div>
    </div>
  `;

  // Initialize interactive multi-timeframe chart & custom indicator editor
  const initChartUI = () => {
    const redrawCurrentChart = (candles) => {
      renderInteractiveStockChart({
        canvas: $('#stockChartCanvas'),
        legendEl: $('#stockChartLegend'),
        hoverEl: $('#stockChartHoverBar'),
        candles,
        configs: state.chartIndicators,
        levels: state.chartTf === 'day' && sc.supported ? sc.riskLevels : null,
        visibleCount: state.chartVisibleCount,
        bgColor: state.chartBgColor
      });
    };

    const syncEditorUI = () => {
      const btn = $('#toggleIndicatorEditorBtn');
      if (btn) {
        btn.textContent = `⚙ 지표 수정 · 추가 (${state.chartIndicators.filter((x) => x.enabled).length})`;
        btn.classList.toggle('btn-primary', state.chartEditorOpen);
        btn.classList.toggle('btn-outline', !state.chartEditorOpen);
      }
      const editorEl = $('#stockIndicatorEditor');
      if (!editorEl) return;
      editorEl.classList.toggle('hidden', !state.chartEditorOpen);
      if (state.chartEditorOpen) {
        renderIndicatorEditorPanel(editorEl, state.chartIndicators, (nextCfg, rebuildEditor) => {
          state.chartIndicators = nextCfg;
          if (rebuildEditor) syncEditorUI();
          else if (btn) btn.textContent = `⚙ 지표 수정 · 추가 (${state.chartIndicators.filter((x) => x.enabled).length})`;
          const cacheKey = `${m.code}:${state.chartTf}`;
          const cached = state.chartCandlesCache[cacheKey];
          if (cached?.candles) redrawCurrentChart(cached.candles);
        });
      }
    };

    const getChartCacheTtlMs = (tf) => (
      tf.startsWith('min') ? 15_000 : tf === 'day' ? 30_000 : 120_000
    );

    const loadChartTf = async (tf, force = false) => {
      state.chartTf = tf;
      $$('#stockTfBar [data-tf]').forEach((b) => b.classList.toggle('active', b.dataset.tf === tf));
      const noteEl = $('#stockChartSourceNote');
      const cacheKey = `${m.code}:${tf}`;
      const cached = state.chartCandlesCache[cacheKey];
      const isFresh = Boolean(cached && (Date.now() - cached.fetchedAt) < getChartCacheTtlMs(tf));

      // Show existing cached candles immediately to avoid flicker; return early only if still fresh
      if (cached?.candles?.length) {
        redrawCurrentChart(cached.candles);
        if (!force && isFresh) {
          if (noteEl && cached.label) {
            noteEl.textContent = `${cached.label} · 총 ${cached.count}봉 · 출처: ${cached.source}`;
          }
          return;
        }
      }

      // On initial 'day' load, render d.technicals.chartSeries right away, then fetch full 200+ candles in background
      if (!cached && tf === 'day' && t.available && t.chartSeries?.length) {
        const quickCandles = t.chartSeries.map((c) => ({
          time: c.date,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume
        }));
        redrawCurrentChart(quickCandles);
      }

      if (noteEl && !cached) noteEl.textContent = `${m.name} ${tf} 차트 데이터 불러오는 중...`;
      try {
        const res = await apiGet(`/api/stock/${encodeURIComponent(m.code)}/chart?tf=${encodeURIComponent(tf)}`);
        if (res.candles?.length) {
          state.chartCandlesCache[cacheKey] = {
            candles: res.candles,
            fetchedAt: Date.now(),
            label: res.label,
            count: res.count,
            source: res.source
          };
          if (state.currentStock?.meta?.code === m.code && state.chartTf === tf) {
            if (noteEl) noteEl.textContent = `${res.label} · 총 ${res.count}봉 · 출처: ${res.source} (갱신 ${new Date().toLocaleTimeString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false })})`;
            redrawCurrentChart(res.candles);
          }
        } else if (state.currentStock?.meta?.code === m.code && state.chartTf === tf) {
          if (noteEl) noteEl.textContent = `${res.label} 데이터 없음 (장 마감·휴장일 분봉은 직전 거래일 기준)`;
          if (!state.chartCandlesCache[cacheKey]) redrawCurrentChart([]);
        }
      } catch (err) {
        if (noteEl && !cached) noteEl.textContent = `차트 조회 오류: ${err.message}`;
      }
    };

    state.refreshActiveChartFn = (force = true) => loadChartTf(state.chartTf || 'day', force);

    $('#toggleIndicatorEditorBtn')?.addEventListener('click', () => {
      state.chartEditorOpen = !state.chartEditorOpen;
      syncEditorUI();
    });

    $('#stockTfBar')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tf]');
      if (!btn) return;
      loadChartTf(btn.dataset.tf);
    });

    $('#stockChartCountSelect')?.addEventListener('change', (e) => {
      state.chartVisibleCount = Number(e.target.value);
      const cached = state.chartCandlesCache[`${m.code}:${state.chartTf}`];
      if (cached?.candles) redrawCurrentChart(cached.candles);
    });

    const applyChartBg = (color) => {
      state.chartBgColor = color;
      saveChartBgColor(color);
      const inp = $('#stockChartBgInput');
      if (inp) inp.value = color;
      $$('.bg-swatch-btn').forEach((b) => b.classList.toggle('active', (b.dataset.bgColor || '').toLowerCase() === color.toLowerCase()));
      const cached = state.chartCandlesCache[`${m.code}:${state.chartTf}`];
      if (cached?.candles) redrawCurrentChart(cached.candles);
    };

    $('#stockChartBgInput')?.addEventListener('input', (e) => applyChartBg(e.target.value));
    $$('.bg-swatch-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyChartBg(btn.dataset.bgColor));
    });

    syncEditorUI();
    loadChartTf(state.chartTf || 'day');
  };
  initChartUI();

  // Bind Contract Impact Calculator
  const recalc = () => {
    const amountEok = Number($('#calcContractBillion').value);
    const years = Math.max(0.25, Number($('#calcYears').value) || 1);
    const opm = Number($('#calcOpm').value) || 0;
    const out = $('#calcOutput');
    if (!amountEok || amountEok <= 0) {
      out.innerHTML = '계약 금액(억원)을 입력하면 매출 대비 비중(%)과 시가총액 대비 규모를 즉시 계산합니다.';
      return;
    }
    const contractWon = amountEok * 1e8;
    const annualContractWon = contractWon / years;
    const salesRatio = m.financials.sales ? ((contractWon / m.financials.sales) * 100).toFixed(2) : null;
    const annualSalesRatio = m.financials.sales ? ((annualContractWon / m.financials.sales) * 100).toFixed(2) : null;
    const estAnnualOpWon = annualContractWon * (opm / 100);
    const opContribution = m.financials.operatingProfit && m.financials.operatingProfit > 0
      ? ((estAnnualOpWon / m.financials.operatingProfit) * 100).toFixed(2)
      : null;
    const capRatio = m.marketCap ? ((contractWon / m.marketCap) * 100).toFixed(2) : null;

    let impactGrade = '제한적 영향 (연 매출 대비 5% 미만)';
    if (salesRatio !== null) {
      if (Number(salesRatio) >= 20) impactGrade = '매우 큰 실질 재료 (최근 매출 대비 20% 이상 대규모 수주)';
      else if (Number(salesRatio) >= 10) impactGrade = '의미 있는 실적 개선 재료 (최근 매출 대비 10% 이상)';
      else if (Number(salesRatio) >= 5) impactGrade = '중간 수준 재료 (최근 매출 대비 5~10%)';
    }

    out.innerHTML = `
      <div><strong>[분석 결과] ${impactGrade}</strong></div>
      <div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:14px;">
        <span>총 계약액: <strong class="mono">${amountEok.toLocaleString()}억원</strong></span>
        <span>최근 매출 대비: <strong class="mono up">${salesRatio !== null ? `${salesRatio}%` : '매출 데이터 없음'}</strong></span>
        <span>연환산 매출 비중: <strong class="mono">${annualSalesRatio !== null ? `${annualSalesRatio}%` : '-'}</strong></span>
        <span>추정 연간 영업이익 기여: <strong class="mono">${fmtKrw(estAnnualOpWon)} ${opContribution ? `(+${opContribution}%)` : ''}</strong></span>
        <span>시가총액 대비: <strong class="mono">${capRatio !== null ? `${capRatio}%` : '-'}</strong></span>
      </div>
    `;
  };
  ['calcContractBillion', 'calcYears', 'calcOpm'].forEach((id) => {
    const inp = $(`#${id}`);
    if (inp) inp.addEventListener('input', recalc);
  });
}

// ---------- HiDPI Interactive Canvas Candlestick + MA + BB + Volume Chart ----------
function drawStockCanvas(canvas, series, levels) {
  if (!canvas || !series.length) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(320, rect.width);
  const H = Math.max(300, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padL = 14, padR = 72, padT = 16, padB = 26;
  const priceH = (H - padT - padB) * 0.74;
  const volTop = padT + priceH + 14;
  const volH = H - volTop - padB;
  const plotW = W - padL - padR;

  let minP = Infinity, maxP = -Infinity, maxVol = 1;
  for (const c of series) {
    minP = Math.min(minP, c.low || c.close, c.bbLower || Infinity);
    maxP = Math.max(maxP, c.high || c.close, c.bbUpper || -Infinity);
    maxVol = Math.max(maxVol, c.volume || 0);
  }
  const margin = (maxP - minP) * 0.06 || maxP * 0.03;
  minP -= margin;
  maxP += margin;

  const xOf = (i) => padL + ((i + 0.5) / series.length) * plotW;
  const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
  const barW = Math.max(2, Math.min(10, (plotW / series.length) * 0.65));

  // Grid lines & price axis
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  for (let i = 0; i <= 4; i++) {
    const p = minP + ((maxP - minP) * i) / 4;
    const y = yOf(p);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(Math.round(p).toLocaleString(), W - padR + 6, y + 4);
  }

  // Bollinger Band Shading
  ctx.beginPath();
  let started = false;
  for (let i = 0; i < series.length; i++) {
    if (series[i].bbUpper) {
      if (!started) { ctx.moveTo(xOf(i), yOf(series[i].bbUpper)); started = true; }
      else ctx.lineTo(xOf(i), yOf(series[i].bbUpper));
    }
  }
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].bbLower) ctx.lineTo(xOf(i), yOf(series[i].bbLower));
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(148,163,184,0.07)';
  ctx.fill();

  // Support / Resistance dashed lines
  if (levels) {
    const drawLvl = (price, color, label) => {
      if (!price || price < minP || price > maxP) return;
      const y = yOf(price);
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(label, padL + 4, y - 4);
      ctx.restore();
    };
    drawLvl(levels.resistance1, 'rgba(240,68,82,0.55)', `저항1 ${levels.resistance1.toLocaleString()}`);
    drawLvl(levels.support1, 'rgba(49,130,246,0.65)', `지지1 ${levels.support1.toLocaleString()}`);
  }

  // Candlesticks & Volume bars
  for (let i = 0; i < series.length; i++) {
    const c = series[i];
    const x = xOf(i);
    const isUp = c.close >= c.open;
    const color = isUp ? '#f04452' : '#3182f6';

    // Wick
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, yOf(c.high));
    ctx.lineTo(x, yOf(c.low));
    ctx.stroke();

    // Body
    const yOpen = yOf(c.open);
    const yClose = yOf(c.close);
    const top = Math.min(yOpen, yClose);
    const h = Math.max(1.5, Math.abs(yClose - yOpen));
    ctx.fillStyle = color;
    ctx.fillRect(x - barW / 2, top, barW, h);

    // Volume
    const vh = (c.volume / maxVol) * volH;
    ctx.fillStyle = isUp ? 'rgba(240,68,82,0.45)' : 'rgba(49,130,246,0.45)';
    ctx.fillRect(x - barW / 2, volTop + volH - vh, barW, vh);
  }

  // Moving Average Lines
  const drawLine = (key, color) => {
    ctx.beginPath();
    let on = false;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    for (let i = 0; i < series.length; i++) {
      const v = series[i][key];
      if (!v) continue;
      if (!on) { ctx.moveTo(xOf(i), yOf(v)); on = true; }
      else ctx.lineTo(xOf(i), yOf(v));
    }
    ctx.stroke();
  };
  drawLine('ma5', '#f59e0b');
  drawLine('ma20', '#38bdf8');
  drawLine('ma60', '#a855f7');
  drawLine('ma120', '#10b981');

  // X-axis dates
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(series.length / 6));
  for (let i = 0; i < series.length; i += step) {
    ctx.fillText(series[i].date.slice(5), xOf(i), H - 8);
  }
}

// ---------- Daily Report [1] ~ [7] ----------
async function generateAndShowReport() {
  const view = $('#reportMainView');
  view.innerHTML = `<div class="loading-box"><div class="spinner"></div>3개 분석 엔진(글로벌·급등주·이슈/종목) 통합 데일리 리포트 생성 중...</div>`;
  try {
    const report = await apiGet('/api/report?save=1&slot=' + encodeURIComponent('실시간 통합 보고서'));
    state.currentReport = report;
    renderReportView(report);
    loadReportArchives();
    showToast('데일리 리포트가 생성되어 아카이브에 저장되었습니다.');
  } catch (e) {
    view.innerHTML = `<div class="up">보고서 생성 실패: ${esc(e.message)}</div>`;
  }
}

async function loadReportArchives() {
  try {
    const res = await apiGet('/api/reports');
    const el = $('#reportArchiveList');
    if (!res.reports.length) {
      el.innerHTML = `<div class="small muted">저장된 보고서가 아직 없습니다.</div>`;
      return;
    }
    el.innerHTML = res.reports.map((r) => `
      <div class="archive-item" data-report-id="${esc(r.id)}">
        <div><strong>${esc(r.slotLabel)}</strong></div>
        <div class="small muted mono">${esc(r.generatedAtKst)}</div>
        <div class="small muted">20% 급등 ${r.surge20Count}건 · 관심종목 ${r.watchlistCount}건</div>
      </div>
    `).join('');
  } catch { /* ignore */ }
}

function renderReportView(r) {
  $('#reportMainView').innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:12px;">
      <div>
        <h2 style="margin:0;">K-STOCK MASTER DAILY REPORT — ${esc(r.slotLabel)}</h2>
        <div class="small muted">작성 기준 시각(KST): ${esc(r.generatedAtKst)}</div>
      </div>
      <span class="pill pill-fact">사실 · 분석 · 전망 분리 준수</span>
    </div>

    <div class="report-section">
      <h3>[1] 오늘의 글로벌 시장</h3>
      <div class="table-wrap">
        <table class="data-table compact">
          <thead><tr><th>지표</th><th class="num">현재값</th><th class="num">전일 대비</th><th>국내 증시 영향</th><th>출처</th></tr></thead>
          <tbody>
            ${r.section1_global.map((g) => `
              <tr>
                <td><strong>${esc(g.name)}</strong></td>
                <td class="num mono">${g.price !== null ? `${fmtNum(g.price)} ${esc(g.unit)}` : '데이터 없음'}</td>
                <td class="num mono ${dirClass(g.changeRate)}">${fmtPct(g.changeRate)}</td>
                <td class="small">${esc(g.impact)}</td>
                <td class="small"><a href="${esc(g.sourceUrl)}" target="_blank" rel="noopener">링크 ↗</a></td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>

    <div class="report-section">
      <h3>[2] 오늘 국내 증시 전망</h3>
      <ul style="font-size:13px;">
        <li><strong>긍정 요인:</strong> ${esc(r.section2_outlook.positives.join(' / '))}</li>
        <li><strong>부정 요인:</strong> ${esc(r.section2_outlook.negatives.join(' / '))}</li>
        <li><strong>강세 예상 업종:</strong> ${r.section2_outlook.bullishSectors.map((s) => `<button type="button" class="pill pill-up sector-pill-btn" style="margin:2px;" onclick="window.__openSector('${esc(s)}')">${esc(s)} ▸</button>`).join(' ')}</li>
        <li><strong>약세 주의 업종:</strong> ${r.section2_outlook.cautiousSectors.map((s) => `<button type="button" class="pill pill-down sector-pill-btn" style="margin:2px;" onclick="window.__openSector('${esc(s)}')">${esc(s)} ▸</button>`).join(' ')}</li>
      </ul>
    </div>

    <div class="report-section">
      <h3>[3] 장전 · 장중 급등 후보 TOP 10</h3>
      <p class="small muted">${esc(r.section3_note)}</p>
      <div class="table-wrap">
        <table class="data-table compact">
          <thead><tr><th>순위</th><th>종목명</th><th class="num">현재가</th><th class="num">등락률</th><th>핵심 이슈</th><th>상승 근거</th><th>등급</th></tr></thead>
          <tbody>
            ${r.section3_preMarketTop10.map((c) => `
              <tr>
                <td class="mono">#${c.rank}</td>
                <td><span class="stock-link" onclick="window.__openStock('${esc(c.code)}')">${esc(c.name)}</span></td>
                <td class="num mono">${esc(c.priceText)}</td>
                <td class="num mono ${dirClass(c.changeRate)}">${fmtPct(c.changeRate)}</td>
                <td class="small">${esc(c.keyIssue.slice(0, 48))}</td>
                <td class="small muted">${esc(c.basis)}</td>
                <td><span class="grade-badge grade-${esc(c.grade)}">${esc(c.grade)}</span></td>
              </tr>
            `).join('') || `<tr><td colspan="7" class="muted">근거 충족 후보 없음</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="report-section">
      <h3>[4] 전일/당일 20% 이상 급등 종목 분석 (총 ${r.section4_surge20.summary.totalCount}건)</h3>
      <div class="table-wrap">
        <table class="data-table compact">
          <thead><tr><th>등급</th><th>종목명</th><th class="num">등락률</th><th class="num">거래대금</th><th>상승 원인</th><th>위험요인</th></tr></thead>
          <tbody>
            ${r.section4_surge20.stocks.slice(0, 15).map((s) => `
              <tr>
                <td><span class="grade-badge grade-${esc(s.grade)}">${esc(s.grade)}</span></td>
                <td><span class="stock-link" onclick="window.__openStock('${esc(s.code)}')">${esc(s.name)}</span></td>
                <td class="num mono up">+${s.changeRate?.toFixed(2)}%</td>
                <td class="num mono">${esc(s.tradingValueText)}</td>
                <td class="small">${esc(s.cause.slice(0, 56))}</td>
                <td class="small up">${esc(s.dropRisks[0] || '')}</td>
              </tr>
            `).join('') || `<tr><td colspan="6" class="muted">20% 이상 급등 종목 없음</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>

    <div class="report-section">
      <h3>[6] 오늘의 최종 관심 종목 (최대 5종목)</h3>
      ${r.section6_finalWatchlist.length ? r.section6_finalWatchlist.map((w) => `
        <div class="outlook-block" style="margin-bottom:8px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <strong><span class="grade-badge grade-${esc(w.grade)}">${esc(w.grade)}</span> ${esc(w.name)} (${esc(w.code)}) — ${esc(w.priceText)}원 (${fmtPct(w.changeRate)})</strong>
            <button class="btn btn-outline btn-sm" onclick="window.__openStock('${esc(w.code)}')">심층 분석 →</button>
          </div>
          <div class="small muted" style="margin-top:6px;">
            선정 이유: ${esc(w.reason)}<br/>
            주요 재료: ${esc(w.material)}<br/>
            기술적 위치: ${esc(w.technicalPosition)} · 시나리오: ${esc(w.scenario)}<br/>
            핵심 가격: 지지 ${fmtNum(w.supportPrice)}원 / 저항 ${fmtNum(w.resistancePrice)}원 / 손절참고 ${fmtNum(w.stopLossPrice)}원<br/>
            <strong>투자 판단: ${esc(w.judgment)}</strong>
          </div>
        </div>
      `).join('') : `<p class="muted">기준을 동시 충족하는 최종 관심 종목이 없습니다.</p>`}
    </div>

    <div class="report-section">
      <h3>[7] 오늘 반드시 확인해야 할 사항</h3>
      <ol style="font-size:13px;">${r.section7_mustCheck.map((m) => `<li style="margin-bottom:4px;">${esc(m)}</li>`).join('')}</ol>
    </div>
  `;
}

// ---------- ENGINE 4: KOSIS·MODS Export Data, Growing Sectors & YoY/QoQ Growth Stocks ----------
function fmtGrowthMetric(metric) {
  if (!metric) return '<span class="muted">-</span>';
  if (metric.turnaround === 'profit') return `<span class="pill pill-up">흑자전환</span>`;
  if (metric.turnaround === 'loss') return `<span class="pill pill-down">적자전환</span>`;
  if (metric.pct !== null && metric.pct !== undefined) {
    return `<span class="mono ${dirClass(metric.pct)}" style="font-weight:700;">${metric.pct > 0 ? '+' : ''}${metric.pct}%</span>`;
  }
  return `<span class="muted small">${esc(metric.status || '-')}</span>`;
}

function fmtEok(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(2)}조`;
  return `${sign}${Math.round(abs).toLocaleString('ko-KR')}억`;
}

function renderQuarterlyMiniBlock(q) {
  if (!q?.available) return `<div class="empty-state">분기 재무제표 없음</div>`;
  const periods = q.periods || [];
  return `
    <div class="kpi-grid-4" style="grid-template-columns:repeat(4,minmax(0,1fr)); margin-bottom:12px;">
      <div class="tech-tile">
        <div class="label">매출 YoY (${esc(q.latestPeriod)})</div>
        <div class="val">${fmtGrowthMetric(q.yoy.revenue)}</div>
        <div class="desc">전년동기 ${esc(q.yoyPeriod || '-')} 대비</div>
      </div>
      <div class="tech-tile">
        <div class="label">영업이익 YoY</div>
        <div class="val">${fmtGrowthMetric(q.yoy.operatingProfit)}</div>
        <div class="desc">OPM ${q.latest?.opm !== null && q.latest?.opm !== undefined ? `${q.latest.opm}%` : '-'}</div>
      </div>
      <div class="tech-tile">
        <div class="label">매출 QoQ</div>
        <div class="val">${fmtGrowthMetric(q.qoq.revenue)}</div>
        <div class="desc">전분기 ${esc(q.prevQuarterPeriod || '-')} 대비</div>
      </div>
      <div class="tech-tile">
        <div class="label">영업이익 QoQ</div>
        <div class="val">${fmtGrowthMetric(q.qoq.operatingProfit)}</div>
        <div class="desc">ROE ${q.latest?.roe !== null && q.latest?.roe !== undefined ? `${q.latest.roe}%` : '-'}</div>
      </div>
    </div>
    <div class="table-wrap">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>분기</th>
            <th class="num">매출액(억)</th>
            <th class="num">영업이익(억)</th>
            <th class="num">순이익(억)</th>
            <th class="num">영업이익률</th>
            <th class="num">ROE</th>
          </tr>
        </thead>
        <tbody>
          ${periods.map((p) => `
            <tr>
              <td class="mono small"><strong>${esc(p.label)}</strong>${p.isConsensus ? ' <span class="pill pill-forecast">E</span>' : ''}</td>
              <td class="num mono small">${p.revenue !== null ? fmtNum(p.revenue) : '-'}</td>
              <td class="num mono small ${dirClass(p.operatingProfit)}">${p.operatingProfit !== null ? fmtNum(p.operatingProfit) : '-'}</td>
              <td class="num mono small ${dirClass(p.netIncome)}">${p.netIncome !== null ? fmtNum(p.netIncome) : '-'}</td>
              <td class="num mono small">${p.opm !== null ? `${p.opm}%` : '-'}</td>
              <td class="num mono small">${p.roe !== null ? `${p.roe}%` : '-'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderDeepGrowthCatalystBlock(dg) {
  const up = dg.upcoming || { contracts: [], upcomingIssues: [], schedules: [] };
  return `
    <div class="stack-sm">
      <div class="outlook-block">
        <h4><span class="pill pill-fact">매수·수급 배경</span> 외국인 관점 핵심 요인</h4>
        <ul>
          ${(dg.foreignBuyReasons || []).slice(0, 4).map((r) => `<li><strong>[${esc(r.category)}]</strong> ${esc(r.evidence)}</li>`).join('')}
        </ul>
      </div>
      <div class="outlook-block">
        <h4><span class="pill pill-analysis">계약 · 예정 이슈</span> 수주·공급계약 &amp; 향후 모멘텀</h4>
        ${up.contracts.length ? `
          <ul style="margin-bottom:6px;">
            ${up.contracts.slice(0, 3).map((c) => `<li><span class="pill pill-up">계약/수주</span> ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a>` : esc(c.title)} <span class="mono muted">(${esc(c.date.slice(0, 10))})</span></li>`).join('')}
          </ul>
        ` : ''}
        ${up.upcomingIssues.length ? `
          <ul style="margin-bottom:6px;">
            ${up.upcomingIssues.slice(0, 3).map((it) => `<li><span class="pill pill-analysis">${esc(it.keyword)}</span> ${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>` : esc(it.title)}</li>`).join('')}
          </ul>
        ` : ''}
        ${up.consensusNote ? `<div class="small" style="color:var(--accent); margin-top:4px;">• ${esc(up.consensusNote)}</div>` : ''}
        ${up.schedules?.length ? `<div class="small muted" style="margin-top:4px;">• 공식 일정: ${esc(up.schedules.join(' / '))}</div>` : ''}
        ${(!up.contracts.length && !up.upcomingIssues.length && !up.schedules?.length && !up.consensusNote) ? `<div class="small muted">확인된 향후 확정 계약·공식 일정 없음 (추가 공시 모니터링 필요)</div>` : ''}
      </div>
      <div class="outlook-block">
        <h4><span class="pill pill-warn">리스크 점검</span> 주요 위험 요인</h4>
        <ul>
          ${(dg.riskFactors || []).slice(0, 3).map((r) => `<li>${esc(r)}</li>`).join('')}
        </ul>
      </div>
    </div>
  `;
}

async function loadExportGrowth(silent = false) {
  const tbody = $('#yoyQoqTableBody');
  const kpi = $('#kosisKpiStrip');
  if (!silent) {
    if (kpi) kpi.innerHTML = `<div class="card loading-box" style="grid-column:1/-1"><div class="spinner"></div>KOSIS 월별 수출·무역수지 · 국가데이터처(MODS) 산업활동동향 · 10대 수출 섹터 종목 YoY/QoQ 실적 심층 분석 중... (최초 1회 약 5~10초 소요)</div>`;
    if (tbody) tbody.innerHTML = `<tr><td colspan="9"><div class="loading-box"><div class="spinner"></div>전년동기(YoY) · 전분기(QoQ) 실적 데이터 집계 중...</div></td></tr>`;
  }

  try {
    const data = await apiGet('/api/export-growth');
    state.exportGrowthData = data;
    state.lastLoadedAt['export-growth'] = Date.now();
    renderExportGrowth(data);
    renderOverviewExportSummary(data);
    if (!silent) loadHealthAndConfig();
  } catch (e) {
    if (!silent) {
      if (kpi) kpi.innerHTML = `<div class="card up" style="grid-column:1/-1">수출·성장 분석 조회 실패: ${esc(e.message)}</div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="9" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
      const ov = $('#overviewExportSummary');
      if (ov) ov.innerHTML = `<div class="up small">조회 실패: ${esc(e.message)}</div>`;
    }
  }
}

function renderOverviewExportSummary(data) {
  const el = $('#overviewExportSummary');
  if (!el || !data) return;
  const exp = data.kosis?.indicators?.exports;
  const tb = data.kosis?.indicators?.tradeBalance;
  const topStocks = (data.yoyQoqDeepStocks || []).slice(0, 4);
  el.innerHTML = `
    <div class="outlook-block">
      <div class="small muted">KOSIS 수출 진단 (${esc(exp?.latest?.period || '-')})</div>
      <div style="font-weight:700; margin-top:2px;">${esc(data.macroVerdict?.exportCyclePhase || '-')}</div>
      <div class="small mono" style="margin-top:4px;">
        수출 <strong>${exp?.latest ? `$${(exp.latest.value / 1e6).toFixed(1)}B` : '-'}</strong>
        (<span class="${dirClass(exp?.yoyPct)}">YoY ${exp?.yoyPct !== null && exp?.yoyPct !== undefined ? `${exp.yoyPct > 0 ? '+' : ''}${exp.yoyPct}%` : '-'}</span>)
        · 무역수지 <strong class="${dirClass(tb?.latest?.value)}">${tb?.latest ? `${tb.latest.value >= 0 ? '+' : ''}$${(tb.latest.value / 1e6).toFixed(1)}B` : '-'}</strong>
      </div>
    </div>
    ${topStocks.map((s) => `
      <div class="overview-mini-row" onclick="window.__openStock('${esc(s.code)}')">
        <div>
          <span class="grade-badge grade-${esc(s.growthGradeCode)}" style="margin-right:6px;">${esc(s.growthGradeCode)}</span>
          <strong>${esc(s.name)}</strong>
          <span class="small muted"> · ${esc(s.sectorName.split('·')[0].trim())}</span>
        </div>
        <div class="mono small" style="text-align:right;">
          <div>YoY 영익 ${fmtGrowthMetric(s.quarterly?.yoy?.operatingProfit)}</div>
          <div class="muted">QoQ 영익 ${fmtGrowthMetric(s.quarterly?.qoq?.operatingProfit)}</div>
        </div>
      </div>
    `).join('')}
  `;
}

function renderExportGrowth(data) {
  const ind = data.kosis?.indicators || {};
  $('#exportGrowthTimestamp').textContent = `기준 시각(KST): ${fmtTime(data.asOf)} · KOSIS(${ind.exports?.latest?.period || '-'}) · 국가데이터처(MODS) · ${data.summary.analyzedStockCount}개 수출·주도 종목 YoY/QoQ 실시간 분석`;

  const expVal = ind.exports?.latest ? `$${(ind.exports.latest.value / 1_000_000).toFixed(2)}B` : '조회 실패';
  const tbVal = ind.tradeBalance?.latest ? `${ind.tradeBalance.latest.value >= 0 ? '+' : ''}$${(ind.tradeBalance.latest.value / 1_000_000).toFixed(2)}B` : '조회 실패';

  $('#kosisKpiStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>대한민국 월별 수출액 (KOSIS)</span><span class="pill pill-fact">${esc(ind.exports?.latest?.period || '-')}</span></div>
      <div class="kpi-value ${dirClass(ind.exports?.yoyPct)}">${expVal}</div>
      <div class="kpi-sub">
        <span class="mono ${dirClass(ind.exports?.yoyPct)}">YoY ${ind.exports?.yoyPct !== null && ind.exports?.yoyPct !== undefined ? `${ind.exports.yoyPct > 0 ? '+' : ''}${ind.exports.yoyPct}%` : '-'}</span>
        <span class="muted mono">MoM ${ind.exports?.momPct !== null && ind.exports?.momPct !== undefined ? `${ind.exports.momPct > 0 ? '+' : ''}${ind.exports.momPct}%` : '-'}</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>무역수지 (KOSIS)</span><span class="pill">${esc(ind.tradeBalance?.latest?.period || '-')}</span></div>
      <div class="kpi-value ${dirClass(ind.tradeBalance?.latest?.value)}">${tbVal}</div>
      <div class="kpi-sub">
        <span class="muted">최근 3개월 수출 YoY</span>
        <span class="mono ${dirClass(ind.exports?.yoy3mPct)}">${ind.exports?.yoy3mPct !== null && ind.exports?.yoy3mPct !== undefined ? `${ind.exports.yoy3mPct > 0 ? '+' : ''}${ind.exports.yoy3mPct}%` : '-'}</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>제조업생산지수 (KOSIS)</span><span class="pill">${esc(ind.mfgProd?.latest?.period || '-')}</span></div>
      <div class="kpi-value">${esc(ind.mfgProd?.latest?.valueText || '-')}</div>
      <div class="kpi-sub">
        <span class="mono ${dirClass(ind.mfgProd?.yoyPct)}">YoY ${ind.mfgProd?.yoyPct !== null && ind.mfgProd?.yoyPct !== undefined ? `${ind.mfgProd.yoyPct > 0 ? '+' : ''}${ind.mfgProd.yoyPct}%` : '-'}</span>
        <span class="muted mono">가동률 ${esc(ind.mfgUtil?.latest?.valueText || '-')}</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>YoY·QoQ 동반 성장 종목</span><span class="pill pill-up">실적 검증</span></div>
      <div class="kpi-value up">${data.summary.doubleGrowthCount}종목</div>
      <div class="kpi-sub">
        <span class="muted">YoY 성장 ${data.summary.yoyGrowthCount} · 흑전 ${data.summary.turnaroundCount}</span>
      </div>
    </div>
  `;

  $('#exportCycleSubtitle').textContent = `진단: ${data.macroVerdict?.exportCyclePhase || '-'} (단위: 십억달러, KOSIS 실시간)`;
  $('#exportMacroFacts').innerHTML = (data.macroVerdict?.facts || []).map((f) => `
    <div class="mods-bullet">${esc(f)}</div>
  `).join('');

  // Render MODS report & press releases
  const mods = data.mods || {};
  const rep = mods.latestIndustrialReport;
  $('#modsReportMeta').textContent = rep
    ? `최신 공표: ${rep.title}${rep.publishedAt ? ` (${rep.publishedAt})` : ''} · mods.go.kr 실시간 연동`
    : '국가데이터처(mods.go.kr) 보도자료 및 주요통계 연동';

  const modsBlocks = [];
  if (rep?.bullets?.length) {
    modsBlocks.push(`
      <div class="outlook-block">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
          <strong>📌 ${esc(rep.title)}</strong>
          <a href="${esc(rep.url)}" target="_blank" rel="noopener" class="small">원문 보기 ↗</a>
        </div>
        ${rep.bullets.map((b) => `<div class="small" style="margin-bottom:5px;"><span class="pill pill-fact" style="margin-right:5px;">${esc(b.topic)}</span>${esc(b.summary)}</div>`).join('')}
      </div>
    `);
  }
  if (mods.headlineStats?.length) {
    modsBlocks.push(`
      <div class="sector-tags">
        ${mods.headlineStats.slice(0, 6).map((st) => `<span class="sector-tag">${esc(st.name)}(${esc(st.period)}): <strong>${esc(st.value)}${esc(st.unit)}</strong></span>`).join('')}
      </div>
    `);
  }
  if (data.kosis?.sitcOpenApi?.enabled && data.kosis.sitcOpenApi.items?.length) {
    modsBlocks.push(`
      <div class="outlook-block">
        <h4>KOSIS OpenAPI SITC 품목별 수출 상위 (YoY)</h4>
        <ul>
          ${data.kosis.sitcOpenApi.items.slice(0, 5).map((it) => `<li><strong>${esc(it.name)}</strong> (${esc(it.period)}): YoY <span class="${dirClass(it.yoyPct)}">${it.yoyPct !== null ? `${it.yoyPct > 0 ? '+' : ''}${it.yoyPct}%` : '-'}</span></li>`).join('')}
        </ul>
      </div>
    `);
  }
  if (mods.latestPress?.length) {
    modsBlocks.push(`
      <div class="sidebar-section-title" style="margin-top:4px;">국가데이터처(MODS) 최신 보도자료</div>
      <div class="feed-list" style="max-height:190px;">
        ${mods.latestPress.slice(0, 6).map((p) => `
          <div class="feed-item" style="padding:7px 10px;">
            <a href="${esc(p.url)}" target="_blank" rel="noopener" class="title" style="font-size:12.5px;">${esc(p.title)} ↗</a>
          </div>
        `).join('')}
      </div>
    `);
  }
  $('#modsReportBody').innerHTML = modsBlocks.join('') || `<div class="empty-state">국가데이터처 데이터 로딩 대기</div>`;

  // Render Growing Export Sectors Grid
  renderGrowingSectors(data.growingSectors || []);

  // Render YoY/QoQ Table
  renderYoYQoQTable();

  // Draw KOSIS Export + Trade Balance Canvas Chart
  setTimeout(() => drawExportTrendCanvas($('#exportTrendCanvas'), data.kosis), 40);
}

function drawExportTrendCanvas(canvas, kosis) {
  if (!canvas || !kosis?.indicators?.exports?.series?.length) return;
  const expSeries = kosis.indicators.exports.series;
  const tbSeries = kosis.indicators.tradeBalance?.series || [];
  const tbMap = new Map(tbSeries.map((p) => [p.period, p.value]));

  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(320, rect.width);
  const H = Math.max(220, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padL = 48, padR = 52, padT = 24, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const expVals = expSeries.map((p) => p.value / 1_000_000); // Billion USD
  const tbVals = expSeries.map((p) => (tbMap.has(p.period) ? tbMap.get(p.period) / 1_000_000 : null));
  const maxExp = Math.max(...expVals, 50) * 1.15;
  const validTb = tbVals.filter((v) => v !== null);
  const minTb = Math.min(0, ...(validTb.length ? validTb : [0])) * 1.15;
  const maxTb = Math.max(10, ...(validTb.length ? validTb : [10])) * 1.2;

  const xOf = (i) => padL + ((i + 0.5) / expSeries.length) * plotW;
  const yExp = (v) => padT + plotH - (v / maxExp) * plotH;
  const yTb = (v) => padT + plotH - ((v - minTb) / ((maxTb - minTb) || 1)) * plotH;
  const barW = Math.max(8, Math.min(26, (plotW / expSeries.length) * 0.58));

  // Horizontal grid + Left Y axis (Exports $B)
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '11px JetBrains Mono, monospace';
  ctx.textAlign = 'right';
  for (let i = 0; i <= 4; i++) {
    const val = (maxExp * i) / 4;
    const y = yExp(val);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(`$${Math.round(val)}B`, padL - 6, y + 4);
  }

  // Export bars
  for (let i = 0; i < expSeries.length; i++) {
    const x = xOf(i);
    const y = yExp(expVals[i]);
    const h = padT + plotH - y;
    const grad = ctx.createLinearGradient(0, y, 0, padT + plotH);
    grad.addColorStop(0, i === expSeries.length - 1 ? '#f04452' : '#38bdf8');
    grad.addColorStop(1, 'rgba(56,189,248,0.18)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - barW / 2, y, barW, h);
  }

  // Trade Balance line
  if (validTb.length >= 2) {
    ctx.beginPath();
    let started = false;
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < expSeries.length; i++) {
      if (tbVals[i] === null) continue;
      const x = xOf(i);
      const y = yTb(tbVals[i]);
      if (!started) { ctx.moveTo(x, y); started = true; }
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    for (let i = 0; i < expSeries.length; i++) {
      if (tbVals[i] === null) continue;
      ctx.fillStyle = '#10b981';
      ctx.beginPath();
      ctx.arc(xOf(i), yTb(tbVals[i]), 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Right Y axis label (Trade Balance)
  ctx.fillStyle = '#10b981';
  ctx.textAlign = 'left';
  ctx.fillText(`+$${Math.round(maxTb)}B`, W - padR + 5, padT + 6);
  ctx.fillText(`$${Math.round(minTb)}B`, W - padR + 5, padT + plotH);

  // Legend
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.fillStyle = '#38bdf8';
  ctx.fillText('■ 월별 수출액(좌, $B)', padL + 4, 14);
  ctx.fillStyle = '#10b981';
  ctx.fillText('● 무역수지(우, $B)', padL + 138, 14);

  // X-axis labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10.5px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(expSeries.length / 7));
  for (let i = 0; i < expSeries.length; i += step) {
    ctx.fillText(expSeries[i].period.slice(2), xOf(i), H - 10);
  }
  if ((expSeries.length - 1) % step !== 0) {
    ctx.fillText(expSeries[expSeries.length - 1].period.slice(2), xOf(expSeries.length - 1), H - 10);
  }
}

function renderGrowingSectors(sectors) {
  const grid = $('#growingSectorsGrid');
  if (!grid) return;
  grid.innerHTML = sectors.map((sec, idx) => `
    <div class="sector-growth-card ${state.exportSectorFilter === sec.id ? 'active' : ''}" data-export-sector="${esc(sec.id)}">
      <div class="kpi-label" style="margin-bottom:0;">
        <strong style="font-size:13.5px; color:var(--text);">#${idx + 1} ${esc(sec.name)}</strong>
        ${sec.modsMentioned ? `<span class="pill pill-fact">MODS 증가업종</span>` : `<span class="pill">${sec.sectorMomentumScore}점</span>`}
      </div>
      <div class="small muted">${esc(sec.sitc)} · ${esc(sec.sectorStatus)}</div>
      <div class="sector-metrics-row">
        <div>
          <div class="muted" style="font-size:10.5px;">평균 매출 YoY / QoQ</div>
          <div class="mono">
            <span class="${dirClass(sec.avgRevYoY)}">${sec.avgRevYoY !== null ? `${sec.avgRevYoY > 0 ? '+' : ''}${sec.avgRevYoY}%` : '-'}</span> /
            <span class="${dirClass(sec.avgRevQoQ)}">${sec.avgRevQoQ !== null ? `${sec.avgRevQoQ > 0 ? '+' : ''}${sec.avgRevQoQ}%` : '-'}</span>
          </div>
        </div>
        <div>
          <div class="muted" style="font-size:10.5px;">평균 영익 YoY / 동반성장</div>
          <div class="mono">
            <span class="${dirClass(sec.avgOpYoY)}">${sec.avgOpYoY !== null ? `${sec.avgOpYoY > 0 ? '+' : ''}${sec.avgOpYoY}%` : '-'}</span> /
            <span class="up">${sec.doubleGrowthCount}종목</span>
          </div>
        </div>
      </div>
      <div class="sector-stock-chips">
        ${sec.topStocks.slice(0, 4).map((st) => `
          <span class="sector-stock-chip" onclick="event.stopPropagation(); window.__openStock('${esc(st.code)}')">
            ${esc(st.name)} <span class="${dirClass(st.revYoY)}">${st.revYoY !== null ? `${st.revYoY > 0 ? '+' : ''}${st.revYoY}%` : ''}</span>
          </span>
        `).join('')}
      </div>
    </div>
  `).join('');
}

function renderYoYQoQTable() {
  const data = state.exportGrowthData;
  if (!data) return;
  let rows = data.yoyQoqDeepStocks || [];

  if (state.exportSectorFilter !== 'ALL') {
    rows = rows.filter((s) => s.sectorId === state.exportSectorFilter);
  }
  if (state.growthFilter === 'DOUBLE') {
    rows = rows.filter((s) => s.quarterly?.flags?.isDoubleGrowth || s.quarterly?.flags?.isOpDoubleGrowth);
  } else if (state.growthFilter === 'OP30') {
    rows = rows.filter((s) => (s.quarterly?.yoy?.operatingProfit?.pct ?? -999) >= 30 || s.quarterly?.yoy?.operatingProfit?.turnaround === 'profit');
  } else if (state.growthFilter === 'TURNAROUND') {
    rows = rows.filter((s) => s.quarterly?.flags?.isTurnaround);
  } else if (state.growthFilter === 'GRADE_AB') {
    rows = rows.filter((s) => s.growthGradeCode === 'A' || s.growthGradeCode === 'B');
  }

  const resetBtn = $('#resetExportSectorFilterBtn');
  if (resetBtn) resetBtn.classList.toggle('hidden', state.exportSectorFilter === 'ALL');

  const secName = state.exportSectorFilter === 'ALL'
    ? '전체 섹터'
    : (data.growingSectors.find((x) => x.id === state.exportSectorFilter)?.name || state.exportSectorFilter);
  $('#yoyQoqCountLabel').textContent = `${secName} · 표시 ${rows.length} / 전체 ${data.yoyQoqDeepStocks.length}종목`;

  if (!rows.length) {
    $('#yoyQoqTableBody').innerHTML = `<tr><td colspan="9" class="empty-state">선택한 필터 조건에 해당하는 성장 종목이 없습니다.</td></tr>`;
    return;
  }

  $('#yoyQoqTableBody').innerHTML = rows.map((s) => {
    const q = s.quarterly;
    return `
      <tr class="growth-row ${state.selectedGrowthCode === s.code ? 'active' : ''}" data-growth-code="${esc(s.code)}" style="cursor:pointer;">
        <td>
          <span class="grade-badge grade-${esc(s.growthGradeCode)}">${esc(s.growthGradeCode)}</span>
          <div class="mono small muted" style="margin-top:2px;">${s.growthScore}점</div>
        </td>
        <td>
          <div class="stock-link">${esc(s.name)}</div>
          <div class="small muted">${esc(s.code)} · ${esc(s.sectorName.split('·')[0].trim())}</div>
        </td>
        <td class="num mono">
          <div>${esc(s.priceText)}원</div>
          <div class="small ${dirClass(s.changeRate)}">${fmtPct(s.changeRate)}</div>
        </td>
        <td class="num mono small">
          <div>매출 ${fmtEok(q?.latest?.revenue)}</div>
          <div class="${dirClass(q?.latest?.operatingProfit)}">영익 ${fmtEok(q?.latest?.operatingProfit)}</div>
          <div class="muted">${esc(q?.latestPeriod || '-')}</div>
        </td>
        <td class="num small">
          <div>매출 ${fmtGrowthMetric(q?.yoy?.revenue)}</div>
          <div>영익 ${fmtGrowthMetric(q?.yoy?.operatingProfit)}</div>
        </td>
        <td class="num small">
          <div>매출 ${fmtGrowthMetric(q?.qoq?.revenue)}</div>
          <div>영익 ${fmtGrowthMetric(q?.qoq?.operatingProfit)}</div>
        </td>
        <td>
          <span class="pill ${q?.flags?.isDoubleGrowth ? 'pill-up' : q?.flags?.isTurnaround ? 'pill-forecast' : q?.flags?.isYoYGrowth ? 'pill-fact' : ''}">${esc(q?.growthLabel || '-')}</span>
          ${s.valuation?.consensusUpsidePct !== null ? `<div class="small muted mono" style="margin-top:3px;">목표괴리 ${s.valuation.consensusUpsidePct > 0 ? '+' : ''}${s.valuation.consensusUpsidePct}%</div>` : ''}
        </td>
        <td style="max-width:230px;" class="small">${esc(s.upcoming?.summary || '-')}</td>
        <td>
          <button class="btn btn-outline btn-sm deep-go-btn" data-code="${esc(s.code)}">심층 →</button>
        </td>
      </tr>
    `;
  }).join('');

  if (rows.length && (!state.selectedGrowthCode || !rows.some((r) => r.code === state.selectedGrowthCode))) {
    showExportGrowthDetail(rows[0].code, false);
  }
}

function showExportGrowthDetail(code, shouldScroll = true) {
  const s = state.exportGrowthData?.yoyQoqDeepStocks?.find((x) => x.code === code);
  if (!s) return;
  state.selectedGrowthCode = code;
  $$('#yoyQoqTableBody .growth-row').forEach((tr) => tr.classList.toggle('active', tr.dataset.growthCode === code));

  const el = $('#exportGrowthDetailCard');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="card-header">
      <div>
        <h2><span class="grade-badge grade-${esc(s.growthGradeCode)}">${esc(s.growthGrade)}</span> ${esc(s.name)} (${esc(s.code)} · ${esc(s.sectorName)}) — YoY/QoQ 실적 &amp; 성장 심층 분석</h2>
        <p class="muted small">${esc(s.verdict)} · 시총 ${esc(s.marketCapText)} · PER ${s.valuation?.per ?? '-'}배 · PBR ${s.valuation?.pbr ?? '-'}배 · 외국인 지분율 ${s.valuation?.foreignRatio ?? '-'}%</p>
      </div>
      <div class="header-actions">
        <a href="${esc(s.links.naver)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
        <a href="${esc(s.links.daum)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">다음 금융 ↗</a>
        <button class="btn btn-primary btn-sm" onclick="window.__openStock('${esc(s.code)}')">엔진 3 차트·심층 분석 →</button>
      </div>
    </div>
    <div class="grid-2">
      <div>
        <div class="sidebar-section-title">분기별 실적 추이 (전년동기 YoY · 전분기 QoQ · 컨센서스)</div>
        ${renderQuarterlyMiniBlock(s.quarterly)}
      </div>
      <div>
        <div class="sidebar-section-title">성장 근거 · 향후 계약/수주/예정 이슈 · 리스크</div>
        ${renderDeepGrowthCatalystBlock(s)}
      </div>
    </div>
  `;
  if (shouldScroll) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// ---------- ENGINE 5: Foreign Net-Buy Top Stocks, Buying Reasons, Growth & Upcoming Contracts/Issues ----------
async function loadForeignBuy(silent = false) {
  const tbody = $('#foreignTableBody');
  const strip = $('#foreignSummaryStrip');
  if (!silent) {
    if (strip) strip.innerHTML = `<div class="card loading-box" style="grid-column:1/-1"><div class="spinner"></div>코스피·코스닥 외국인 순매수 상위 종목의 매수 이유 · YoY/QoQ 실적 · 향후 계약/이슈 정밀 분석 중...</div>`;
    if (tbody) tbody.innerHTML = `<tr><td colspan="10"><div class="loading-box"><div class="spinner"></div>외국인 순매수 종목 분석 중...</div></td></tr>`;
  }

  try {
    const data = await apiGet('/api/foreign-buy');
    state.foreignBuyData = data;
    state.lastLoadedAt['foreign-buy'] = Date.now();
    const badge = $('#navForeignCount');
    if (badge) badge.textContent = `${data.summary.totalCount}종목`;
    renderForeignBuy(data);
    renderOverviewForeignSummary(data);
    if (!silent) loadHealthAndConfig();
  } catch (e) {
    if (!silent) {
      if (strip) strip.innerHTML = `<div class="card up" style="grid-column:1/-1">외국인 순매수 분석 실패: ${esc(e.message)}</div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="10" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
      const ov = $('#overviewForeignSummary');
      if (ov) ov.innerHTML = `<div class="up small">조회 실패: ${esc(e.message)}</div>`;
    }
  }
}

function renderOverviewForeignSummary(data) {
  const el = $('#overviewForeignSummary');
  if (!el || !data) return;
  const picks = (data.stocks || []).slice(0, 5);
  el.innerHTML = picks.map((s) => `
    <div class="overview-mini-row" onclick="window.__openForeignStock('${esc(s.code)}')">
      <div style="min-width:0;">
        <div>
          <span class="mono muted small">#${s.overallRank}</span>
          <strong> ${esc(s.name)}</strong>
          ${s.isDualBuy ? `<span class="pill pill-up" style="margin-left:4px;">쌍끌이</span>` : ''}
          <span class="grade-badge grade-${esc(s.growthGradeCode)}" style="margin-left:4px; height:20px; font-size:11px;">${esc(s.growthGradeCode)}</span>
        </div>
        <div class="small muted" style="white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${esc(s.primaryForeignReason.slice(0, 58))}</div>
      </div>
      <div class="mono small" style="text-align:right; flex-shrink:0;">
        <div class="up" style="font-weight:700;">+${fmtNum(s.foreignNetAmountEok)}억</div>
        <div class="${dirClass(s.changeRate)}">${fmtPct(s.changeRate)}</div>
      </div>
    </div>
  `).join('') || `<div class="muted small">외국인 순매수 데이터 없음</div>`;
}

function renderForeignBuy(data) {
  const s = data.summary;
  $('#foreignBuyTimestamp').innerHTML = `기준일: <strong>${esc(data.baseDate || '-')}</strong> (갱신: ${fmtTime(data.asOf)}) · 코스피·코스닥 외국인 순매수 상위 <strong>${s.totalCount}개 개별 종목</strong>(ETF·ETN 제외)의 매수 이유·실적 성장성·향후 계약/이슈 정밀 검증`;

  $('#foreignSummaryStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>외국인 순매수 집중 (TOP ${s.totalCount})</span><span class="pill pill-up">KOSPI ${s.kospiCount} · KOSDAQ ${s.kosdaqCount}</span></div>
      <div class="kpi-value up">+${fmtEok(s.totalForeignNetEok)}</div>
      <div class="kpi-sub"><span class="muted">ETF·ETN 제외 개별 상장기업 합산</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>외국인 · 기관 쌍끌이 매수</span><span class="pill pill-fact">수급 강력</span></div>
      <div class="kpi-value">${s.dualBuyCount}종목</div>
      <div class="kpi-sub"><span class="muted">외국인·기관 동시 순매수 유입</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>YoY·QoQ 실적 동반성장</span><span class="pill pill-analysis">실적 뒷받침</span></div>
      <div class="kpi-value">${s.doubleGrowthCount}종목</div>
      <div class="kpi-sub"><span class="muted">수출 성장 섹터 소속 ${s.exportSectorCount}종목</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>수주 · 공급계약 이슈 확인</span><span class="pill pill-forecast">모멘텀</span></div>
      <div class="kpi-value">${s.contractConfirmedCount}종목</div>
      <div class="kpi-sub"><span class="muted">공시·검증 뉴스 기반 계약 포착</span></div>
    </div>
  `;

  renderForeignBuyTable();

  // Foreign Net Sell Reference
  $('#foreignSellStrip').innerHTML = (data.topSell || []).map((st, idx) => `
    <div class="foreign-sell-tile" onclick="window.__openStock('${esc(st.code)}')">
      <div class="kpi-label" style="margin-bottom:2px;">
        <strong>#${idx + 1} ${esc(st.name)}</strong>
        <span class="small muted">${esc(st.market)}</span>
      </div>
      <div class="mono down" style="font-weight:700;">${st.foreignNetAmountEok > 0 ? '-' : ''}${fmtNum(Math.abs(st.foreignNetAmountEok))}억원</div>
      <div class="small mono muted">${esc(st.priceText)}원 (<span class="${dirClass(st.changeRate)}">${fmtPct(st.changeRate)}</span>)</div>
    </div>
  `).join('') || `<div class="muted small">순매도 참고 데이터 없음</div>`;
}

function renderForeignBuyTable() {
  const data = state.foreignBuyData;
  if (!data) return;
  let rows = data.stocks || [];
  const f = state.foreignFilter;
  if (f === 'KOSPI') rows = rows.filter((x) => x.market === 'KOSPI');
  else if (f === 'KOSDAQ') rows = rows.filter((x) => x.market === 'KOSDAQ');
  else if (f === 'DUAL') rows = rows.filter((x) => x.isDualBuy);
  else if (f === 'GROWTH') rows = rows.filter((x) => x.quarterly?.flags?.isDoubleGrowth || x.quarterly?.flags?.isOpDoubleGrowth || x.quarterly?.flags?.isYoYGrowth);
  else if (f === 'CONTRACT') rows = rows.filter((x) => x.upcoming?.hasConfirmedContract);
  else if (f === 'EXPORT') rows = rows.filter((x) => Boolean(x.exportSectorId));

  $('#foreignCountLabel').textContent = `표시: ${rows.length} / 전체 ${data.stocks.length}종목 (행 클릭 시 아래 정밀 분석 패널 표시)`;

  if (!rows.length) {
    $('#foreignTableBody').innerHTML = `<tr><td colspan="10" class="empty-state">해당 필터 조건에 일치하는 외국인 순매수 종목이 없습니다.</td></tr>`;
    return;
  }

  $('#foreignTableBody').innerHTML = rows.map((st) => {
    const q = st.quarterly;
    return `
      <tr class="foreign-row ${state.selectedForeignCode === st.code ? 'active' : ''}" data-foreign-code="${esc(st.code)}" style="cursor:pointer;">
        <td class="mono" style="font-weight:700;">#${st.overallRank}</td>
        <td>
          <span class="grade-badge grade-${esc(st.growthGradeCode)}">${esc(st.growthGradeCode)}</span>
          <div class="mono small muted">${st.growthScore}점</div>
        </td>
        <td>
          <div class="stock-link">${esc(st.name)}</div>
          <div class="small muted">
            <span class="mono">${esc(st.code)}</span> · ${esc(st.market)}
            ${st.exportSectorName ? `<span class="pill pill-fact" style="margin-left:3px; font-size:10px;">수출</span>` : ''}
          </div>
          <div class="small muted">${esc(st.exportSectorName ? st.exportSectorName.split('·')[0].trim() : st.wicsSector)}</div>
        </td>
        <td class="num mono">
          <div>${esc(st.priceText)}원</div>
          <div class="small ${dirClass(st.changeRate)}">${fmtPct(st.changeRate)}</div>
        </td>
        <td class="num mono">
          <div class="up" style="font-weight:700;">+${fmtNum(st.foreignNetAmountEok)}억</div>
          <div class="small muted">${fmtNum(st.foreignNetVolume)}주</div>
          ${st.isDualBuy ? `<span class="pill pill-up" style="font-size:10px;">기관쌍끌이</span>` : ''}
        </td>
        <td class="num mono small">
          <div>5일 <span class="${dirClass(st.flow.foreign5d)}">${fmtSigned(st.flow.foreign5d)}</span></div>
          <div>20일 <span class="${dirClass(st.flow.foreign20d)}">${fmtSigned(st.flow.foreign20d)}</span></div>
          ${st.flow.consecutiveForeignBuyDays >= 2 ? `<div class="up">${st.flow.consecutiveForeignBuyDays}일 연속매수</div>` : ''}
        </td>
        <td class="small">
          ${q?.available ? `
            <div>YoY 영익 ${fmtGrowthMetric(q.yoy.operatingProfit)}</div>
            <div>QoQ 영익 ${fmtGrowthMetric(q.qoq.operatingProfit)}</div>
          ` : `<span class="muted">미제공</span>`}
        </td>
        <td style="max-width:260px;" class="small">
          <div style="font-weight:600;">${esc(st.foreignBuyReasons?.[0]?.category || '-')}</div>
          <div class="muted">${esc((st.foreignBuyReasons?.[0]?.evidence || '').slice(0, 74))}</div>
        </td>
        <td style="max-width:220px;" class="small">
          ${st.upcoming?.hasConfirmedContract ? `<span class="pill pill-up" style="margin-bottom:3px;">수주·계약</span><br/>` : ''}
          ${esc((st.upcoming?.summary || '-').slice(0, 68))}
        </td>
        <td>
          <button class="btn btn-outline btn-sm deep-go-btn" data-code="${esc(st.code)}">심층 →</button>
        </td>
      </tr>
    `;
  }).join('');

  if (rows.length && (!state.selectedForeignCode || !rows.some((r) => r.code === state.selectedForeignCode))) {
    showForeignDetail(rows[0].code, false);
  }
}

function showForeignDetail(code, shouldScroll = true) {
  const st = state.foreignBuyData?.stocks?.find((x) => x.code === code);
  if (!st) return;
  state.selectedForeignCode = code;
  $$('#foreignTableBody .foreign-row').forEach((tr) => tr.classList.toggle('active', tr.dataset.foreignCode === code));

  const el = $('#foreignDetailCard');
  el.classList.remove('hidden');
  const up = st.upcoming || { contracts: [], upcomingIssues: [], schedules: [] };

  el.innerHTML = `
    <div class="card-header">
      <div>
        <h2>
          <span class="grade-badge grade-${esc(st.growthGradeCode)}">${esc(st.growthGrade)}</span>
          ${esc(st.name)} (${esc(st.code)} · ${esc(st.market)}) — 외국인 순매수 정밀 해부
        </h2>
        <p class="muted small">
          외국인 당일 순매수 <strong class="up">+${fmtNum(st.foreignNetAmountEok)}억원</strong> (${fmtNum(st.foreignNetVolume)}주)
          ${st.isDualBuy ? ` · 기관 동반 순매수 (+${fmtNum(st.instNetAmountEok)}억원)` : ''}
          · 외국인 지분율 ${st.valuation?.foreignRatio ?? '-'}%
          · 시총 ${esc(st.marketCapText)}
        </p>
      </div>
      <div class="header-actions">
        <a href="${esc(st.links.naver)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
        <a href="${esc(st.links.daum)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">다음 금융 ↗</a>
        <button class="btn btn-primary btn-sm" onclick="window.__openStock('${esc(st.code)}')">엔진 3 차트·시나리오 심층 분석 →</button>
      </div>
    </div>

    <div class="grid-3" style="margin-bottom:14px;">
      <!-- Column 1: Why Foreigners are Buying -->
      <div class="outlook-block">
        <h4><span class="pill pill-fact">1. 외국인 매수 이유 분석</span> 객관적 근거</h4>
        <div class="reason-pill-list" style="margin-top:8px;">
          ${(st.foreignBuyReasons || []).map((r) => `
            <div class="reason-row">
              <div style="font-weight:700; color:var(--accent); margin-bottom:2px;">[${esc(r.category)}]</div>
              <div class="small">${esc(r.evidence)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- Column 2: Can this stock rise & grow? -->
      <div class="outlook-block">
        <h4><span class="pill pill-analysis">2. 상승 · 성장 가능성 평가</span> ${st.growthScore} / 100점</h4>
        <div class="score-bar-track"><div class="score-bar-fill" style="width:${st.growthScore}%"></div></div>
        <div style="font-weight:700; font-size:13px; margin:6px 0;">${esc(st.verdict)}</div>
        <div class="small muted" style="margin-bottom:6px;">
          PER ${st.valuation?.per ?? '-'}배 · PBR ${st.valuation?.pbr ?? '-'}배
          ${st.valuation?.consensusTarget ? ` · 컨센서스 ${fmtNum(st.valuation.consensusTarget)}원 (<span class="${dirClass(st.valuation.consensusUpsidePct)}">${st.valuation.consensusUpsidePct > 0 ? '+' : ''}${st.valuation.consensusUpsidePct}%</span>)` : ''}
        </div>
        ${st.technicalsSummary ? `
          <div class="small muted" style="margin-bottom:8px;">
            이평: ${esc(st.technicalsSummary.alignment)} · RSI ${st.technicalsSummary.rsi14 ?? '-'} · 지지 ${fmtNum(st.technicalsSummary.support1)} / 저항 ${fmtNum(st.technicalsSummary.resistance1)}원
          </div>
        ` : ''}
        <div class="small"><strong>상승·성장 동력:</strong></div>
        <ul>${(st.growthDrivers || []).map((d) => `<li>${esc(d)}</li>`).join('')}</ul>
        <div class="small up" style="margin-top:6px;"><strong>주의 리스크:</strong></div>
        <ul>${(st.riskFactors || []).map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
      </div>

      <!-- Column 3: Upcoming Contracts, Orders & Issues -->
      <div class="outlook-block">
        <h4><span class="pill pill-forecast">3. 향후 계약 · 수주 · 예정 이슈</span></h4>
        <div class="small" style="margin-top:8px;"><strong>📄 확인된 수주 · 공급계약:</strong></div>
        ${up.contracts.length ? `
          <ul>
            ${up.contracts.map((c) => `<li><span class="pill pill-up">${esc(c.type)}</span> ${c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(c.title)}</a>` : esc(c.title)} <span class="mono muted">(${esc(c.date.slice(0, 10))})</span></li>`).join('')}
          </ul>
        ` : `<div class="small muted" style="margin:4px 0 8px;">최근 공시·뉴스에서 확인된 신규 확정 계약 없음</div>`}

        <div class="small" style="margin-top:6px;"><strong>⚡ 예정 · 모멘텀 이슈:</strong></div>
        ${up.upcomingIssues.length ? `
          <ul>
            ${up.upcomingIssues.map((it) => `<li><span class="pill pill-analysis">${esc(it.keyword)}</span> ${it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>` : esc(it.title)} <span class="mono muted">(${esc(it.date.slice(0, 10))})</span></li>`).join('')}
          </ul>
        ` : `<div class="small muted" style="margin:4px 0 8px;">추가 확인된 단기 이벤트 이슈 없음</div>`}

        ${up.consensusNote ? `<div class="small" style="color:var(--accent); margin-top:6px;"><strong>📊 실적 전망:</strong> ${esc(up.consensusNote)}</div>` : ''}
        ${up.schedules?.length ? `<div class="small muted" style="margin-top:6px;"><strong>📅 공식 일정:</strong> ${esc(up.schedules.join(' / '))}</div>` : ''}
      </div>
    </div>

    <!-- Quarterly Financial Table for this Foreign Net-Buy Stock -->
    ${st.quarterly?.available ? `
      <div>
        <div class="sidebar-section-title">분기별 실적 성장 검증 (전년동기 YoY · 전분기 QoQ · 차기 분기 컨센서스)</div>
        ${renderQuarterlyMiniBlock(st.quarterly)}
      </div>
    ` : ''}
  `;
  if (shouldScroll) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

// =========================================================================
// NEW MODULE A: MORNING STRONG STOCKS & TODAY'S STRONG THEMES AT-A-GLANCE
// =========================================================================
async function loadMorningWatch(silent = false) {
  const tbody = $('#morningStocksBody');
  const themesEl = $('#morningThemesAtGlance');
  if (!silent && tbody) {
    tbody.innerHTML = `<tr><td colspan="7"><div class="loading-box"><div class="spinner"></div>아침 강세 종목 및 오늘 테마 강세 종목 스캔 중...</div></td></tr>`;
  }
  if (!silent && themesEl) {
    themesEl.innerHTML = `<div class="loading-box"><div class="spinner"></div>오늘 강세 테마·대장주 불러오는 중...</div>`;
  }
  try {
    const data = await apiGet('/api/morning-watch');
    state.morningData = data;
    state.lastLoadedAt.morning = Date.now();
    renderMorningWatch(data);
  } catch (e) {
    if (!silent && tbody) tbody.innerHTML = `<tr><td colspan="7" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
  }
}

function renderMorningWatch(data) {
  const s = data.summary || {};
  const top3 = s.topThemes3 || [];
  $('#morningTimestamp').textContent = `최근 스캔: ${data.asOfKst} · ${data.sessionNote}`;
  if ($('#morningSessionNote')) $('#morningSessionNote').textContent = data.sessionNote;

  $('#morningSummaryStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>포착 강세 종목 (+3%↑)</span><span class="pill pill-up">LIVE</span></div>
      <div class="kpi-value up">${s.strongCount || 0}종목</div>
      <div class="kpi-sub"><span class="muted">상한가 ${s.upperLimitCount || 0} · 신규포착 ${s.newEntryCount || 0}</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>+10% 이상 초강세 급등</span><span class="pill pill-up">MOMENTUM</span></div>
      <div class="kpi-value up">${s.surge10Count || 0}종목</div>
      <div class="kpi-sub"><span class="muted">단기 탄력 집중 종목군</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>거래대금 300억↑ 주도주</span><span class="pill pill-fact">자금 집중</span></div>
      <div class="kpi-value">${s.highValCount || 0}종목</div>
      <div class="kpi-sub"><span class="muted">유동성 확보 강세주</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>오늘 강세 테마 순위 TOP 3</span><span class="pill pill-forecast">상승 ${s.risingThemeCount ?? 0}개</span></div>
      <div class="stack-sm" style="gap:3px; margin-top:4px;">
        ${top3.map((th) => `
          <div style="display:flex; justify-content:space-between; align-items:center; font-size:12px; cursor:pointer;" onclick="window.__openMorningTheme('${esc(th.no)}', '${esc(th.name)}', ${th.rank})">
            <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
              <strong class="mono" style="color:${th.rank === 1 ? '#fcd34d' : 'var(--accent)'};">${th.rank}위</strong> ${esc(th.name)}
            </span>
            <span class="mono ${dirClass(th.changeRate)}" style="font-weight:700; margin-left:6px; flex-shrink:0;">${fmtPct(th.changeRate)}</span>
          </div>
        `).join('') || `<div class="muted small">테마 데이터 없음</div>`}
      </div>
    </div>
  `;

  renderMorningStocksTable();

  // Today's Strong Theme Rankings TOP 20 (with rank medals + leader/strong stock badges + similar/common issue badges!)
  const cards = data.strongThemeCards || [];
  const macroThemeMap = new Map(
    (state.macroIssuesData?.strongThemeRankings || []).map((mt) => [String(mt.no), mt])
  );
  $('#morningThemesAtGlance').innerHTML = cards.length
    ? cards.map((t) => {
      const medalCls = t.rank === 1 ? 'r1' : t.rank === 2 ? 'r2' : t.rank === 3 ? 'r3' : '';
      const medalText = t.rank === 1 ? '🥇 1위' : t.rank === 2 ? '🥈 2위' : t.rank === 3 ? '🥉 3위' : `${t.rank}위`;
      const isSelected = String(state.selectedMorningThemeNo) === String(t.no);
      const macroSync = macroThemeMap.get(String(t.no));
      const commonIssueLabel = t.commonIssueLabel || macroSync?.commonIssueLabel || '';
      const relatedThemes = (t.relatedThemes && t.relatedThemes.length ? t.relatedThemes : macroSync?.relatedThemes) || [];
      const overlapStocks = (t.overlapStocks && t.overlapStocks.length ? t.overlapStocks : macroSync?.overlapStocks) || [];
      const hasRelationBadges = Boolean(commonIssueLabel || relatedThemes.length);
      return `
        <div class="morning-theme-box ${isSelected ? 'active' : ''}" data-morning-theme-no="${esc(t.no)}" data-morning-theme-name="${esc(t.name)}" data-morning-theme-rank="${t.rank}">
          <div class="morning-theme-head">
            <div style="display:flex; align-items:center; gap:6px; min-width:0;">
              <span class="rank-medal ${medalCls}">${medalText}</span>
              <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(t.name)}</strong>
            </div>
            <span class="mono ${dirClass(t.changeRate)}" style="font-weight:800; flex-shrink:0;">${fmtPct(t.changeRate)}</span>
          </div>
          ${hasRelationBadges ? `
            <div class="theme-relation-badges">
              ${commonIssueLabel ? `<span class="theme-common-issue-badge" title="${esc(commonIssueLabel)}">🔗 공통 이슈: ${esc(commonIssueLabel)}</span>` : ''}
              ${relatedThemes.length ? `<span class="theme-related-badge" title="공통 대장주: ${esc(overlapStocks.join(', '))}">🧩 연관 테마: ${relatedThemes.slice(0, 2).map((r) => `${esc(r.name)}${r.rank ? `(#${r.rank})` : ''}`).join(' · ')}${overlapStocks.length ? ` · ${esc(overlapStocks.slice(0, 2).join('·'))}` : ''}</span>` : ''}
            </div>
          ` : ''}
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; font-size:11.5px;" class="muted">
              <span>상승 <strong class="up">${t.riseCount}</strong> · 하락 ${t.fallCount} (총 ${t.totalCount}종목)</span>
              <span style="color:var(--accent); font-weight:600;">전 종목 보기 ▸</span>
            </div>
            <div class="theme-rise-bar" style="margin-top:4px;">
              <div class="theme-rise-fill" style="width:${Math.min(100, t.riseRatioPct || 0)}%"></div>
            </div>
          </div>
          ${t.stocks?.length ? `
            <div class="stack-sm" style="gap:5px;">
              ${t.stocks.map((st, idx) => `
                <div class="morning-theme-stock-row" onclick="event.stopPropagation(); window.__openStock('${esc(st.code)}')">
                  <div style="display:flex; align-items:center; gap:4px; min-width:0; overflow:hidden;">
                    ${st.leaderBadge
                      ? `<span class="leader-badge-pill tier${st.leaderTier || 1}">${esc(st.leaderBadge)}</span>`
                      : `<span class="mono muted small">${idx + 1}.</span>`}
                    <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(st.name)}</strong>
                  </div>
                  <div class="mono" style="flex-shrink:0; text-align:right;">
                    <span class="${dirClass(st.changeRate)}" style="font-weight:700;">${fmtPct(st.changeRate)}</span>
                    <span class="muted small" style="margin-left:4px;">${esc(st.priceText)}</span>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : `<div class="small muted" style="padding:4px 0;">카드를 클릭하면 해당 테마 <strong>전 종목(${t.totalCount}개)</strong>과 대장주를 즉시 조회합니다.</div>`}
        </div>
      `;
    }).join('')
    : `<div class="empty-state">오늘 강세 테마 데이터가 아직 없습니다.</div>`;
}

async function openMorningThemeAllStocks(themeNo, themeName, themeRank = '') {
  if (!themeNo) return;
  state.selectedMorningThemeNo = themeNo;
  state.selectedMorningThemeName = themeName;
  state.morningThemeFilterStrongOnly = false;
  $$('#morningThemesAtGlance .morning-theme-box').forEach((el) => {
    el.classList.toggle('active', String(el.dataset.morningThemeNo) === String(themeNo));
  });

  const panel = $('#morningThemeAllStocksPanel');
  if (!panel) return;
  panel.classList.remove('hidden');
  panel.innerHTML = `<div class="loading-box"><div class="spinner"></div><strong>${esc(themeName)}</strong> 테마 전 종목(대장주·강세주·전체 구성종목) 불러오는 중...</div>`;
  panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

  try {
    const res = await apiGet(`/api/theme/${encodeURIComponent(themeNo)}`);
    state.morningThemeStocks = { themeNo, themeName, themeRank, ...res };
    renderMorningThemeAllStocksPanel();
  } catch (e) {
    panel.innerHTML = `<div class="up" style="padding:14px;">테마 전 종목 조회 실패: ${esc(e.message)}</div>`;
  }
}

function renderMorningThemeAllStocksPanel() {
  const data = state.morningThemeStocks;
  const panel = $('#morningThemeAllStocksPanel');
  if (!data || !panel) return;

  const all = data.stocks || [];
  const rows = state.morningThemeFilterStrongOnly ? all.filter((s) => s.isStrongMover) : all;
  const riseCnt = all.filter((s) => (s.changeRate ?? 0) > 0).length;
  const upperCnt = all.filter((s) => s.isUpperLimit).length;

  panel.innerHTML = `
    <div class="card-header">
      <div>
        <h2>
          ${data.themeRank ? `<span class="rank-medal ${data.themeRank <= 3 ? `r${data.themeRank}` : ''}">${data.themeRank}위</span>` : ''}
          🔥 ${esc(data.themeName)} — 테마 전 종목 보기
          <span class="pill pill-up">전체 ${all.length}종목</span>
          <span class="pill pill-forecast">대장·강세 ${data.strongCount ?? 0}종목</span>
        </h2>
        <p class="muted small">상승 ${riseCnt}종목 · 상한가 ${upperCnt}종목 · 대장으로 치고 나가는 강세 종목을 상단에 표기했습니다. 종목 클릭 시 심층 분석·차트로 이동합니다.</p>
      </div>
      <div class="header-actions">
        <button type="button" id="morningThemeToggleStrongBtn" class="chip ${state.morningThemeFilterStrongOnly ? 'active' : ''}">
          🔥 대장·강세 종목만 (${data.strongCount ?? 0})
        </button>
        <button type="button" id="morningThemeShowAllBtn" class="chip ${!state.morningThemeFilterStrongOnly ? 'active' : ''}">
          전체 종목 (${all.length})
        </button>
        <button type="button" class="btn btn-ghost btn-sm" id="closeMorningThemePanelBtn">닫기 ✕</button>
      </div>
    </div>

    <div class="table-wrap" style="max-height:540px; overflow-y:auto;">
      <table class="data-table compact">
        <thead>
          <tr>
            <th>순위</th>
            <th>대장 · 강세 표기</th>
            <th>종목명 (코드 · 시장)</th>
            <th class="num">현재가</th>
            <th class="num">등락률</th>
            <th class="num">거래대금</th>
            <th class="num">거래량</th>
            <th>심층 분석</th>
          </tr>
        </thead>
        <tbody>
          ${rows.map((st, idx) => `
            <tr style="cursor:pointer;" onclick="window.__openStock('${esc(st.code)}')">
              <td class="mono muted">#${st.themeRank || idx + 1}</td>
              <td>
                ${st.leaderBadge
                  ? `<span class="leader-badge-pill tier${st.leaderTier || 1}">${esc(st.leaderBadge)}</span>`
                  : `<span class="small muted">일반 구성주</span>`}
              </td>
              <td>
                <span class="stock-link">${esc(st.name)}</span>
                <span class="small muted mono"> ${esc(st.code)} · ${esc(st.market)}</span>
              </td>
              <td class="num mono">${esc(st.priceText)}원</td>
              <td class="num mono ${dirClass(st.changeRate)}" style="font-weight:800;">${fmtPct(st.changeRate)}</td>
              <td class="num mono">${esc(st.tradingValueText)}</td>
              <td class="num mono small muted">${esc(st.volumeText)}</td>
              <td><button class="btn btn-outline btn-sm" onclick="event.stopPropagation(); window.__openStock('${esc(st.code)}')">심층 →</button></td>
            </tr>
          `).join('') || `<tr><td colspan="8" class="empty-state">표시할 종목이 없습니다.</td></tr>`}
        </tbody>
      </table>
    </div>
  `;

  $('#morningThemeToggleStrongBtn')?.addEventListener('click', () => {
    state.morningThemeFilterStrongOnly = true;
    renderMorningThemeAllStocksPanel();
  });
  $('#morningThemeShowAllBtn')?.addEventListener('click', () => {
    state.morningThemeFilterStrongOnly = false;
    renderMorningThemeAllStocksPanel();
  });
  $('#closeMorningThemePanelBtn')?.addEventListener('click', () => {
    state.selectedMorningThemeNo = null;
    panel.classList.add('hidden');
    $$('#morningThemesAtGlance .morning-theme-box').forEach((el) => el.classList.remove('active'));
  });
}

function renderMorningStocksTable() {
  const data = state.morningData;
  if (!data) return;
  let rows = data.strongStocks || [];
  const f = state.morningFilter;
  if (f === 'SURGE10') rows = rows.filter((x) => (x.changeRate ?? 0) >= 10);
  else if (f === 'VAL300') rows = rows.filter((x) => (x.tradingValueEok ?? 0) >= 300);
  else if (f === 'KOSPI') rows = rows.filter((x) => x.market === 'KOSPI');
  else if (f === 'KOSDAQ') rows = rows.filter((x) => x.market === 'KOSDAQ');

  if ($('#morningCountLabel')) {
    $('#morningCountLabel').textContent = `표시: ${rows.length} / 전체 ${data.strongStocks.length}종목`;
  }
  if (!rows.length) {
    $('#morningStocksBody').innerHTML = `<tr><td colspan="7" class="empty-state">해당 필터 조건에 맞는 강세 종목이 없습니다.</td></tr>`;
    return;
  }

  $('#morningStocksBody').innerHTML = rows.map((s) => `
    <tr style="cursor:pointer;" onclick="window.__openStock('${esc(s.code)}')">
      <td class="mono" style="font-weight:700;">
        #${s.rank}
        ${s.rankDelta > 0 ? `<div class="small up">▲${s.rankDelta}</div>` : s.isNewEntry ? `<div class="small" style="color:var(--forecast);">NEW</div>` : ''}
      </td>
      <td>
        <div class="stock-link">
          ${esc(s.name)}
          ${s.exchangeBadge ? `<span class="nxt-chip-badge ${s.tradingSessionType === 'AFTER_MARKET' ? 'after' : ''}" style="margin-left:4px;">${esc(s.exchangeBadge)}</span>` : ''}
        </div>
        <div class="small muted mono">
          ${esc(s.code)} · ${esc(s.market)}
          <span class="strength-bar-wrap"><span class="strength-bar-fill" style="width:${s.strengthScore}%"></span></span>
        </div>
      </td>
      <td class="num mono">${esc(s.priceText)}원</td>
      <td class="num mono up" style="font-weight:800;">
        ${fmtPct(s.changeRate)}
        ${s.rateDelta > 0 ? `<div class="small up">+${s.rateDelta}%p↑</div>` : s.rateDelta < 0 ? `<div class="small down">${s.rateDelta}%p</div>` : ''}
      </td>
      <td class="num mono small">${esc(s.tradingValueText)}</td>
      <td class="small">
        <span class="pill ${s.isUpperLimit ? 'pill-up' : s.strengthScore >= 70 ? 'pill-forecast' : ''}">${esc(s.strengthTag)}</span>
      </td>
      <td><button class="btn btn-outline btn-sm" onclick="event.stopPropagation(); window.__openStock('${esc(s.code)}')">심층</button></td>
    </tr>
  `).join('');
}

// =========================================================================
// NEW MODULE A2: AFTER-MARKET (15:30~20:00) +5% SURGE & CAUSE ANALYZER
// =========================================================================
async function loadAfterMarketSurge(silent = false, forceRefresh = false) {
  const tbody = $('#afterMarketTableBody');
  const overviewBody = $('#overviewAfterMarketBody');
  if (!silent && tbody) {
    tbody.innerHTML = `<tr><td colspan="9"><div class="loading-box"><div class="spinner"></div>15:30~20:00 넥스트레이드(NXT) 전 종목 스캔 및 장후 공시·뉴스 원인 분석 중...</div></td></tr>`;
  }
  if (!silent && overviewBody && !state.aftermarketData) {
    overviewBody.innerHTML = `<div class="muted small">15:30~20:00 애프터마켓 5% 이상 급등주 스캔 중...</div>`;
  }
  try {
    const qs = new URLSearchParams({ minRate: String(state.aftermarketMinRate || 5) });
    if (forceRefresh) qs.set('refresh', '1');
    const data = await apiGet(`/api/aftermarket-surge?${qs.toString()}`);
    state.aftermarketData = data;
    state.lastLoadedAt.aftermarket = Date.now();
    renderOverviewAfterMarketSummary(data);
    renderAfterMarketTab(data);
  } catch (e) {
    if (!silent && tbody) {
      tbody.innerHTML = `<tr><td colspan="9" class="up">애프터마켓 분석 조회 실패: ${esc(e.message)}</td></tr>`;
    }
    if (overviewBody && !state.aftermarketData) {
      overviewBody.innerHTML = `<div class="up small">애프터마켓 데이터 조회 실패: ${esc(e.message)}</div>`;
    }
  }
}

function renderOverviewAfterMarketSummary(data) {
  const body = $('#overviewAfterMarketBody');
  const meta = $('#overviewAfterMarketMeta');
  const pill = $('#overviewAfterMarketPill');
  const navBadge = $('#navAfterMarketCount');
  if (!data) return;

  const s = data.summary || {};
  if (navBadge) {
    navBadge.textContent = `${s.realMoverCount ?? 0}건 (${s.totalSurgeCount ?? 0})`;
  }
  if (pill) {
    pill.textContent = data.isLive ? 'LIVE 15:30~20:00' : `${data.targetDateIso} 마감 분석`;
    pill.className = `pill ${data.isLive ? 'pill-up' : 'pill-forecast'}`;
  }
  if (meta) {
    meta.textContent = `${data.sessionWindowLabel} · NXT ${s.activeAfterMarketCount || 0}종목 전수 스캔 · 종가 +${data.minRate}%↑ ${s.closedSurgeCount || 0}종목 · 장중 터치 ${s.intradayTouchCount || 0}종목`;
  }
  if (!body) return;

  const realMovers = (data.stocks || []).filter((x) => !x.isThinLiquiditySpike);
  const topList = realMovers.length ? realMovers.slice(0, 3) : (data.stocks || []).slice(0, 3);

  if (!topList.length) {
    body.innerHTML = `<div class="muted small">${esc(data.targetDateIso)} 애프터마켓(15:30~20:00)에서 +${data.minRate}% 이상 급등 종목이 없습니다.</div>`;
    return;
  }

  body.innerHTML = `
    <div class="am-overview-grid">
      ${topList.map((st) => `
        <div class="nxt-mover-chip" onclick="window.__openAfterMarketStock('${esc(st.code)}')">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <div style="display:flex; align-items:center; gap:5px; min-width:0;">
              <span class="grade-badge grade-${esc(st.grade)}" style="font-size:10px; padding:1px 6px;">${esc(st.grade)}</span>
              <strong style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(st.name)}</strong>
            </div>
            <span class="mono up" style="font-weight:800; flex-shrink:0;">
              ${st.status === 'CLOSED_SURGE' ? fmtPct(st.afterCloseRate) : `고가 ${fmtPct(st.afterHighRate)}`}
            </span>
          </div>
          <div class="small muted mono" style="margin-top:4px;">
            15:30 ${esc(st.regCloseText)} → 20:00 ${esc(st.afterCloseText)}원 (${fmtPct(st.afterCloseRate)}) · 거래대금 ${esc(st.afterTradingValueText)}
          </div>
          <div class="small" style="margin-top:5px; color:var(--text); line-height:1.4;">
            <strong>${esc(st.catalystTag)}:</strong> ${esc(st.primaryReason.slice(0, 68))}${st.primaryReason.length > 68 ? '...' : ''}
          </div>
        </div>
      `).join('')}
    </div>
    ${data.sessionInsights?.length ? `<div class="small muted" style="margin-top:4px;">${esc(data.sessionInsights[0])}</div>` : ''}
  `;
}

function renderAfterMarketTab(data) {
  if (!data) return;
  const s = data.summary || {};

  if ($('#afterMarketTimestamp')) {
    $('#afterMarketTimestamp').textContent = `${data.sessionWindowLabel} · 스캔 기준: ${data.asOfKst} (NXT ${s.scannedOkCount || 0}/${s.nxtUniverseCount || 0}종목 전수 완료)`;
  }

  if ($('#afterMarketKpiStrip')) {
    $('#afterMarketKpiStrip').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>대상 세션 · +${data.minRate}%↑ 포착</span><span class="pill ${data.isLive ? 'pill-up' : 'pill-forecast'}">${data.isLive ? 'LIVE' : esc(data.targetDateIso)}</span></div>
        <div class="kpi-value up">${s.totalSurgeCount || 0}종목</div>
        <div class="kpi-sub"><span class="muted">실질 급등 ${s.realMoverCount || 0} · 단발 스파이크 ${s.spikeCount || 0}</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>종가 +${data.minRate}%↑ 유지 확정</span><span class="pill pill-up">STRONG</span></div>
        <div class="kpi-value up">${s.closedSurgeCount || 0}종목</div>
        <div class="kpi-sub"><span class="muted">20:00 마감까지 강세 유지</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>장중 +${data.minRate}%↑ 터치</span><span class="pill pill-analysis">INTRADAY</span></div>
        <div class="kpi-value">${s.intradayTouchCount || 0}종목</div>
        <div class="kpi-sub"><span class="muted">15:30~20:00 고가 기준 돌파</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>장후 공시·뉴스 원인 확인</span><span class="pill pill-fact">A·B등급</span></div>
        <div class="kpi-value" style="color:var(--ok);">${s.confirmedCauseCount || 0}종목</div>
        <div class="kpi-sub"><span class="muted">A:${s.gradeCounts?.A || 0} · B:${s.gradeCounts?.B || 0} · C:${s.gradeCounts?.C || 0} · D:${s.gradeCounts?.D || 0}</span></div>
      </div>
    `;
  }

  if ($('#afterMarketInsightsBox')) {
    $('#afterMarketInsightsBox').innerHTML = `
      <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
        <span class="pill pill-analysis">15:30~20:00 애프터마켓 핵심 요약</span>
        <span class="small muted">정규장 종가(15:30) 대비 애프터마켓(15:30~20:00) 상승률 기준</span>
      </div>
      <ul style="margin:0; padding-left:18px; display:flex; flex-direction:column; gap:4px; font-size:13px;">
        ${(data.sessionInsights || []).map((line) => `<li>${esc(line)}</li>`).join('')}
      </ul>
    `;
  }

  renderAfterMarketTable();

  // Auto-open top real mover detail if nothing selected yet
  if (data.stocks?.length) {
    const keep = state.selectedAfterMarketCode && data.stocks.some((x) => x.code === state.selectedAfterMarketCode);
    const targetCode = keep ? state.selectedAfterMarketCode : data.stocks[0].code;
    showAfterMarketDetail(targetCode, false);
  } else {
    $('#afterMarketDetailCard')?.classList.add('hidden');
  }

  // Near-miss reference (+2% ~ +4.99%)
  const nmCard = $('#afterMarketNearMissCard');
  const nmBody = $('#afterMarketNearMissBody');
  if (nmCard && nmBody) {
    const nm = data.nearMissTop || [];
    if (nm.length) {
      nmCard.classList.remove('hidden');
      nmBody.innerHTML = nm.map((st) => `
        <div class="global-mini-card" style="cursor:pointer;" onclick="window.__openStock('${esc(st.code)}')">
          <div class="name">${esc(st.name)} <span class="mono muted">${esc(st.code)}</span></div>
          <div class="val">${fmtNum(st.afterClose)}원</div>
          <div class="chg up">${fmtPct(st.afterCloseRate)} <span class="small muted">(고가 ${fmtPct(st.afterHighRate)})</span></div>
          <div class="small muted" style="margin-top:4px;">15:30 ${fmtNum(st.regClose)}원 · 거래대금 ${esc(st.afterTradingValueText)}</div>
        </div>
      `).join('');
    } else {
      nmCard.classList.add('hidden');
    }
  }
}

function renderAfterMarketTable() {
  const data = state.aftermarketData;
  const tbody = $('#afterMarketTableBody');
  if (!data || !tbody) return;

  let rows = data.stocks || [];
  const f = state.aftermarketFilter;
  if (f === 'REAL') rows = rows.filter((x) => !x.isThinLiquiditySpike);
  else if (f === 'CLOSED') rows = rows.filter((x) => x.status === 'CLOSED_SURGE');
  else if (f === 'TOUCH') rows = rows.filter((x) => x.status === 'INTRADAY_TOUCH');
  else if (f === 'CAUSE') rows = rows.filter((x) => x.isPostCloseCatalyst || x.grade === 'A' || x.grade === 'B');

  if ($('#afterMarketCountLabel')) {
    $('#afterMarketCountLabel').textContent = `표시: ${rows.length} / 전체 ${data.stocks.length}종목`;
  }

  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty-state">선택한 필터 조건에 해당하는 애프터마켓 급등 종목이 없습니다.</td></tr>`;
    return;
  }

  tbody.innerHTML = rows.map((st) => {
    const isSel = state.selectedAfterMarketCode === st.code;
    const ns = st.nextSession;
    return `
      <tr class="am-row ${isSel ? 'active' : ''} ${st.isThinLiquiditySpike ? 'spike-row' : ''}" data-am-code="${esc(st.code)}" style="cursor:pointer;">
        <td>
          <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">
            <span class="grade-badge grade-${esc(st.grade)}">${esc(st.grade)}등급</span>
            <span class="pill ${st.status === 'CLOSED_SURGE' ? 'pill-up' : 'pill-analysis'}" style="font-size:10.5px;">${esc(st.statusLabel)}</span>
          </div>
        </td>
        <td>
          <div class="stock-link">${esc(st.name)}</div>
          <div class="small muted mono">${esc(st.code)} · ${esc(st.market)} · ${esc(st.sector)}</div>
        </td>
        <td class="num mono">${esc(st.regCloseText)}원</td>
        <td class="num mono">
          <div class="up" style="font-weight:800;">${esc(st.afterHighText)}원 (${fmtPct(st.afterHighRate)})</div>
          <div class="small muted">${esc(st.afterHighTime)} (${fmtNum(st.highBarVolume)}주)</div>
        </td>
        <td class="num mono">
          <div class="${dirClass(st.afterCloseRate)}" style="font-weight:800;">${esc(st.afterCloseText)}원 (${fmtPct(st.afterCloseRate)})</div>
          <div class="small muted">${esc(st.afterLastTime)} 기준</div>
        </td>
        <td class="num">
          <div class="mono" style="font-weight:700;">${esc(st.afterTradingValueText)}</div>
          <div class="small muted mono">${esc(st.afterVolumeText)}주</div>
          <div style="margin-top:3px;"><span class="liquidity-pill ${esc(st.liquidityTier)}">${esc(st.liquidityBadge)}</span></div>
        </td>
        <td style="max-width:340px;">
          <div style="font-weight:700; font-size:12.5px; color:${st.isPostCloseCatalyst ? '#6ee7b7' : st.isThinLiquiditySpike ? '#fcd34d' : 'var(--text)'};">
            ${st.isPostCloseCatalyst ? '✅ ' : ''}${esc(st.catalystTag)}
          </div>
          <div class="small" style="margin-top:2px; line-height:1.45;">
            ${st.reasonUrl
              ? `<a href="${esc(st.reasonUrl)}" target="_blank" rel="noopener" onclick="event.stopPropagation();">${esc(st.primaryReason)} ↗</a>`
              : esc(st.primaryReason)}
          </div>
          <div class="small muted mono" style="margin-top:2px;">시각: ${esc(st.reasonTime)}</div>
        </td>
        <td class="num mono">
          ${ns ? `
            <div style="font-weight:700;">${esc(ns.priceText)}원</div>
            <div class="small ${dirClass(ns.gapFromAfterClosePct)}">애프터比 ${fmtPct(ns.gapFromAfterClosePct)}</div>
            <div class="small muted">${esc(ns.sessionLabel)}</div>
          ` : `<span class="muted small">-</span>`}
        </td>
        <td>
          <button type="button" class="btn btn-outline btn-sm am-open-deep" data-code="${esc(st.code)}">심층 →</button>
        </td>
      </tr>
    `;
  }).join('');
}

function showAfterMarketDetail(code, shouldScroll = true) {
  const data = state.aftermarketData;
  const card = $('#afterMarketDetailCard');
  if (!data || !card) return;
  const st = (data.stocks || []).find((x) => x.code === code);
  if (!st) return;

  state.selectedAfterMarketCode = code;
  $$('#afterMarketTableBody .am-row').forEach((tr) => tr.classList.toggle('active', tr.dataset.amCode === code));

  card.classList.remove('hidden');
  card.innerHTML = `
    <div class="card-header">
      <div>
        <h2>
          <span class="grade-badge grade-${esc(st.grade)}">${esc(st.grade)}등급</span>
          ${esc(st.name)} <span class="mono muted small">${esc(st.code)} · ${esc(st.market)} · ${esc(st.sector)}</span>
          <span class="liquidity-pill ${esc(st.liquidityTier)}" style="margin-left:6px;">${esc(st.liquidityBadge)}</span>
        </h2>
        <p class="muted small">15:30 정규장 종가 ${esc(st.regCloseText)}원 → 애프터 고가 ${esc(st.afterHighText)}원(${fmtPct(st.afterHighRate)}, ${esc(st.afterHighTime)}) → 20:00 마감 ${esc(st.afterCloseText)}원(${fmtPct(st.afterCloseRate)})</p>
      </div>
      <div class="header-actions">
        <button type="button" class="btn btn-primary btn-sm" onclick="window.__openStock('${esc(st.code)}')">종목 심층 분석·차트 열기 →</button>
        <a href="${esc(st.links.naver)}" target="_blank" rel="noopener" class="btn btn-outline btn-sm">네이버 증권 ↗</a>
      </div>
    </div>

    <div class="outlook-block" style="margin-bottom:14px; border-color:${st.isPostCloseCatalyst ? 'rgba(16,185,129,0.5)' : st.isThinLiquiditySpike ? 'rgba(245,158,11,0.55)' : 'var(--border-light)'};">
      <h4 style="margin-bottom:6px;">🔎 종합 원인 분석 (${esc(data.targetDateIso)} 15:30~20:00)</h4>
      <p style="margin:0; font-size:13.5px; line-height:1.6;">${esc(st.analysisSummary)}</p>
    </div>

    <div class="grid-2" style="margin-bottom:14px;">
      <div>
        <h3 style="margin:0 0 8px 0; font-size:14px;">📈 15:30 ~ 20:00 애프터마켓 주가 추이 (기준선: 15:30 종가 ${esc(st.regCloseText)}원)</h3>
        <div class="chart-canvas-wrap" style="height:220px;">
          <canvas id="afterMarketMiniChart"></canvas>
        </div>
      </div>
      <div class="stack-sm">
        <div class="outlook-block">
          <h4 class="up">▲ 상승 · 지속 모멘텀 근거</h4>
          <ul>${(st.upsideFactors || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
        <div class="outlook-block">
          <h4 class="down">▼ 리스크 · 주의 사항</h4>
          <ul>${(st.riskFactors || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
      </div>
    </div>

    <div class="grid-2">
      <div class="outlook-block">
        <h4>📄 확인된 공시 (장마감 후 공시 우선)</h4>
        ${(st.postCloseDisclosures?.length ? st.postCloseDisclosures : st.recentDisclosures || []).length
          ? `<ul>${(st.postCloseDisclosures?.length ? st.postCloseDisclosures : st.recentDisclosures).map((d) => `
              <li>
                <span class="mono small muted">[${esc(d._label || d.datetime || '-')}]</span>
                <a href="${esc(d.url)}" target="_blank" rel="noopener">${esc(d.title)} ↗</a>
              </li>
            `).join('')}</ul>`
          : `<div class="muted small">최근 10일 이내 확인된 주요 공시 없음</div>`}
      </div>
      <div class="outlook-block">
        <h4>📰 관련 뉴스 (장마감 후 보도 우선)</h4>
        ${(st.postCloseNews?.length ? st.postCloseNews : st.recentNews || []).length
          ? `<ul>${(st.postCloseNews?.length ? st.postCloseNews : st.recentNews).map((n) => `
              <li>
                <span class="mono small muted">[${esc(n._label || n.datetime || '-')}]</span>
                <a href="${esc(n.url)}" target="_blank" rel="noopener">${esc(n.title)} ↗</a>
              </li>
            `).join('')}</ul>`
          : `<div class="muted small">최근 10일 이내 관련 뉴스 없음</div>`}
      </div>
    </div>
  `;

  setTimeout(() => drawAfterMarketMiniCanvas($('#afterMarketMiniChart'), st), 20);
  if (shouldScroll) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function drawAfterMarketMiniCanvas(canvas, st) {
  if (!canvas || !st?.chartSeries?.length) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const w = Math.max(280, rect.width || 460);
  const h = Math.max(180, rect.height || 220);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const pts = [{ t: '15:30', p: st.regClose, h: st.regClose, v: 0 }, ...st.chartSeries];
  const vals = pts.flatMap((x) => [x.p, x.h]).filter((v) => v > 0);
  const minP = Math.min(...vals, st.regClose) * 0.996;
  const maxP = Math.max(...vals, st.regClose) * 1.004;
  const range = Math.max(1, maxP - minP);

  const padL = 58;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const xAt = (idx) => padL + (pts.length > 1 ? (idx / (pts.length - 1)) * plotW : plotW / 2);
  const yAt = (price) => padT + ((maxP - price) / range) * plotH;

  // Grid + 15:30 base line
  ctx.strokeStyle = 'rgba(148,163,184,0.16)';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 3; g++) {
    const gy = padT + (plotH * g) / 3;
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(w - padR, gy);
    ctx.stroke();
    const gp = maxP - (range * g) / 3;
    ctx.fillStyle = '#94a3b8';
    ctx.font = '10.5px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(Math.round(gp).toLocaleString(), padL - 6, gy + 3);
  }

  const baseY = yAt(st.regClose);
  ctx.save();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
  ctx.beginPath();
  ctx.moveTo(padL, baseY);
  ctx.lineTo(w - padR, baseY);
  ctx.stroke();
  ctx.restore();

  // +5% threshold line if inside chart range
  const p5 = st.regClose * 1.05;
  if (p5 <= maxP && p5 >= minP) {
    const y5 = yAt(p5);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = 'rgba(240, 68, 82, 0.65)';
    ctx.beginPath();
    ctx.moveTo(padL, y5);
    ctx.lineTo(w - padR, y5);
    ctx.stroke();
    ctx.fillStyle = '#fca5a5';
    ctx.font = '10px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText('+5%', padL + 4, y5 - 3);
    ctx.restore();
  }

  // Price line + fill
  ctx.beginPath();
  pts.forEach((pt, idx) => {
    const x = xAt(idx);
    const y = yAt(pt.p);
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Peak marker
  const peakIdx = pts.findIndex((x) => x.t === st.afterHighTime);
  if (peakIdx >= 0) {
    const px = xAt(peakIdx);
    const py = yAt(st.afterHigh);
    ctx.fillStyle = '#f04452';
    ctx.beginPath();
    ctx.arc(px, py, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fca5a5';
    ctx.font = 'bold 10.5px "JetBrains Mono", monospace';
    ctx.textAlign = px > w * 0.72 ? 'right' : 'left';
    ctx.fillText(`고가 ${st.afterHighTime} (+${st.afterHighRate}%)`, px + (px > w * 0.72 ? -6 : 6), Math.max(13, py - 5));
  }

  // X-axis time labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  const labelIdxs = [0, Math.floor(pts.length / 3), Math.floor((pts.length * 2) / 3), pts.length - 1];
  for (const li of [...new Set(labelIdxs)]) {
    if (pts[li]) ctx.fillText(pts[li].t, xAt(li), h - 8);
  }
}

window.__openAfterMarketStock = (code) => {
  switchTab('aftermarket');
  if (state.aftermarketData) {
    showAfterMarketDetail(code, true);
  } else {
    state.selectedAfterMarketCode = code;
    loadAfterMarketSurge(false);
  }
};

// =========================================================================
// NEW MODULE B: 20+ DAY UPPER-LIMIT (상한가) WATCHLIST & PULLBACK MONITOR
// =========================================================================
async function loadPullbackWatch(silent = false) {
  const tbody = $('#pullbackTableBody');
  const strip = $('#pullbackSummaryStrip');
  if (!silent) {
    if (strip) strip.innerHTML = `<div class="card loading-box" style="grid-column:1/-1"><div class="spinner"></div>최근 20~60거래일 상한가 이력 종목 일봉 전수 스캔 및 눌림목 구간 분석 중... (약 5~10초 소요)</div>`;
    if (tbody) tbody.innerHTML = `<tr><td colspan="9"><div class="loading-box"><div class="spinner"></div>상한가 기준봉·이평선 지지·거래량 감소 분석 중...</div></td></tr>`;
  }

  try {
    const data = await apiGet('/api/pullback-watch');
    state.pullbackData = data;
    state.lastLoadedAt.pullback = Date.now();
    const badge = $('#navPullbackCount');
    if (badge) badge.textContent = `${data.summary.strongPullbackCount}포착`;
    renderPullbackWatch(data);
  } catch (e) {
    if (!silent) {
      if (strip) strip.innerHTML = `<div class="card up" style="grid-column:1/-1">상한가 눌림목 조회 실패: ${esc(e.message)}</div>`;
      if (tbody) tbody.innerHTML = `<tr><td colspan="9" class="up">조회 실패: ${esc(e.message)}</td></tr>`;
    }
  }
}

function renderPullbackWatch(data) {
  const s = data.summary || {};
  $('#pullbackTimestamp').textContent = `기준 시각: ${data.asOfKst} · ${data.scannedCount}개 활성·감시 종목의 최근 65거래일 일봉을 검증해 상한가 이력 ${s.totalMonitored}종목을 추적 중입니다.`;

  $('#pullbackSummaryStrip').innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label"><span>상한가 이력 감시 종목</span><span class="pill">20~60거래일</span></div>
      <div class="kpi-value">${s.totalMonitored}종목</div>
      <div class="kpi-sub"><span class="muted">20일+ 경과 ${s.over20DaysCount} · 20일 이내 ${s.within20DaysCount}</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>🟢 강력 눌림목 포착</span><span class="pill pill-fact">진입 관심</span></div>
      <div class="kpi-value" style="color:var(--fact);">${s.strongPullbackCount}종목</div>
      <div class="kpi-sub"><span class="muted">고점조정·이평지지·거래량감소 충족</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>🟡 눌림목 진행중</span><span class="pill pill-analysis">관찰</span></div>
      <div class="kpi-value" style="color:var(--accent);">${s.watchPullbackCount}종목</div>
      <div class="kpi-sub"><span class="muted">지지선 근접 여부 지속 추적</span></div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label"><span>🔴 단기 고점/과열권</span><span class="pill pill-up">눌림 대기</span></div>
      <div class="kpi-value up">${s.overheatedCount}종목</div>
      <div class="kpi-sub"><span class="muted">추격매수 주의 · 조정 대기</span></div>
    </div>
  `;

  renderPullbackTable();
}

function renderPullbackTable() {
  const data = state.pullbackData;
  if (!data) return;
  let rows = data.stocks || [];
  const f = state.pullbackFilter;
  if (f === 'STRONG') rows = rows.filter((x) => x.status === 'PULLBACK_STRONG');
  else if (f === 'WATCH') rows = rows.filter((x) => x.status === 'PULLBACK_WATCH');
  else if (f === 'OVER20') rows = rows.filter((x) => (x.latestLimit?.daysAgo ?? 0) >= 20);
  else if (f === 'WITHIN20') rows = rows.filter((x) => (x.latestLimit?.daysAgo ?? 999) < 20);
  else if (f === 'OVERHEATED') rows = rows.filter((x) => x.status === 'OVERHEATED');

  $('#pullbackCountLabel').textContent = `표시: ${rows.length} / 전체 ${data.stocks.length}종목 (행 클릭 시 상한가 기준봉·눌림목 차트 표시)`;

  if (!rows.length) {
    $('#pullbackTableBody').innerHTML = `<tr><td colspan="9" class="empty-state">해당 필터 조건에 일치하는 상한가 눌림목 종목이 없습니다. 상단에서 관심 상한가 종목 코드를 직접 추가할 수도 있습니다.</td></tr>`;
    return;
  }

  $('#pullbackTableBody').innerHTML = rows.map((st) => `
    <tr class="pullback-row ${state.selectedPullbackCode === st.code ? 'active' : ''}" data-pb-code="${esc(st.code)}" style="cursor:pointer;">
      <td>
        <span class="pill ${esc(st.statusPill)}">${esc(st.statusLabel)}</span>
        <div class="mono small muted" style="margin-top:3px;">눌림 점수 <strong>${st.pullbackScore}점</strong></div>
      </td>
      <td>
        <div class="stock-link">${esc(st.name)}${st.isManual ? ' <span class="pill" style="font-size:10px;">수동</span>' : ''}</div>
        <div class="small muted mono">${esc(st.code)} · ${esc(st.market)}</div>
      </td>
      <td class="num mono">
        <div>${esc(st.priceText)}원</div>
        <div class="small ${dirClass(st.todayChangeRate)}">${fmtPct(st.todayChangeRate)}</div>
      </td>
      <td class="small">
        <div class="mono"><strong>${esc(st.latestLimit?.date || '-')}</strong> <span class="pill pill-up" style="font-size:10px;">D+${st.latestLimit?.daysAgo ?? 0}일</span></div>
        <div class="muted">${esc(st.latestLimit?.type || '')} (+${st.latestLimit?.closeRet ?? 0}%) · 총 ${st.limitCount}회</div>
      </td>
      <td class="num mono">
        <div class="down" style="font-weight:700;">${st.pullbackFromPeakPct}%</div>
        <div class="small muted">고점 ${fmtNum(st.peakHigh)}</div>
      </td>
      <td class="small">
        <div><strong>${esc(st.supportZoneTag)}</strong></div>
        <div class="mono muted">20일선 ${fmtNum(st.ma?.ma20)} (${st.ma?.distMa20 !== null ? `${st.ma.distMa20 > 0 ? '+' : ''}${st.ma.distMa20}%` : '-'})</div>
      </td>
      <td class="num mono small">
        <div style="font-weight:700; color:${(st.volVsLimitPct ?? 100) <= 45 ? 'var(--fact)' : 'var(--text)'};">${st.volVsLimitPct !== null ? `${st.volVsLimitPct}%` : '-'}</div>
        <div class="muted">상한가 대비</div>
      </td>
      <td style="max-width:250px;" class="small">
        ${esc(st.signals?.[0] || st.risks?.[0] || '-')}
      </td>
      <td>
        <button class="btn btn-outline btn-sm deep-go-btn" data-code="${esc(st.code)}">심층 →</button>
      </td>
    </tr>
  `).join('');

  if (rows.length && (!state.selectedPullbackCode || !rows.some((r) => r.code === state.selectedPullbackCode))) {
    showPullbackDetail(rows[0].code, false);
  }
}

function showPullbackDetail(code, shouldScroll = true) {
  const st = state.pullbackData?.stocks?.find((x) => x.code === code);
  if (!st) return;
  state.selectedPullbackCode = code;
  $$('#pullbackTableBody .pullback-row').forEach((tr) => tr.classList.toggle('active', tr.dataset.pbCode === code));

  const el = $('#pullbackDetailCard');
  el.classList.remove('hidden');
  el.innerHTML = `
    <div class="card-header">
      <div>
        <h2>
          <span class="pill ${esc(st.statusPill)}">${esc(st.statusLabel)}</span>
          ${esc(st.name)} (${esc(st.code)}) — 상한가 기준봉 &amp; 눌림목 정밀 진단 (${st.pullbackScore}점)
        </h2>
        <p class="muted small">
          최근 상한가: ${esc(st.latestLimit?.date)} (D+${st.latestLimit?.daysAgo}거래일, +${st.latestLimit?.closeRet}%) ·
          기준봉 중심가 ${fmtNum(st.refMidpoint)}원 · 기준봉 시가(손절참고) ${fmtNum(st.refBase)}원 · RSI(14) ${st.rsi14 ?? '-'}
        </p>
      </div>
      <div class="header-actions">
        ${st.isManual ? `<button class="btn btn-ghost btn-sm" id="removePbStockBtn" data-code="${esc(st.code)}">감시 제거</button>` : ''}
        <button class="btn btn-primary btn-sm" onclick="window.__openStock('${esc(st.code)}')">엔진 3 심층 분석 →</button>
      </div>
    </div>

    <div class="grid-2">
      <div>
        <div class="chart-legend">
          <span><span class="legend-dot" style="background:#f59e0b; height:8px;"></span>상한가 기준봉 강조</span>
          <span><span class="legend-dot" style="background:#f59e0b;"></span>MA5 (${fmtNum(st.ma?.ma5)})</span>
          <span><span class="legend-dot" style="background:#a855f7;"></span>MA10 (${fmtNum(st.ma?.ma10)})</span>
          <span><span class="legend-dot" style="background:#38bdf8;"></span>MA20 (${fmtNum(st.ma?.ma20)})</span>
        </div>
        <div class="chart-canvas-wrap" style="height:260px;">
          <canvas id="pullbackChartCanvas"></canvas>
        </div>
      </div>
      <div class="stack-sm">
        <div class="outlook-block">
          <h4><span class="pill pill-fact">눌림목 긍정 신호</span></h4>
          <ul>${(st.signals || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>뚜렷한 눌림목 신호 대기 중</li>'}</ul>
        </div>
        <div class="outlook-block">
          <h4><span class="pill pill-warn">주의 · 위험 요인</span></h4>
          <ul>${(st.risks || []).map((x) => `<li>${esc(x)}</li>`).join('') || '<li>특이 이탈 경고 없음 (단, 기준봉 시가 이탈 시 손절 원칙 준수)</li>'}</ul>
        </div>
        <div class="kpi-grid-4" style="grid-template-columns:repeat(3,1fr); margin-bottom:0;">
          <div class="tech-tile"><div class="label">상한가 이후 고점</div><div class="val">${fmtNum(st.peakHigh)}원</div></div>
          <div class="tech-tile"><div class="label">기준봉 중심가</div><div class="val" style="color:var(--fact);">${fmtNum(st.refMidpoint)}원</div></div>
          <div class="tech-tile"><div class="label">기준봉 시가 (방어선)</div><div class="val up">${fmtNum(st.refBase)}원</div></div>
        </div>
      </div>
    </div>
  `;

  $('#removePbStockBtn')?.addEventListener('click', async () => {
    await apiPost('/api/pullback-watch/remove', { code: st.code });
    showToast(`${st.name} 수동 감시에서 제거되었습니다.`);
    loadPullbackWatch();
  });

  setTimeout(() => drawPullbackMiniCanvas($('#pullbackChartCanvas'), st), 30);
  if (shouldScroll) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function drawPullbackMiniCanvas(canvas, st) {
  const series = st?.miniSeries || [];
  if (!canvas || !series.length) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(300, rect.width);
  const H = Math.max(220, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padL = 12, padR = 66, padT = 16, padB = 24;
  const priceH = (H - padT - padB) * 0.74;
  const volTop = padT + priceH + 10;
  const volH = H - volTop - padB;
  const plotW = W - padL - padR;

  let minP = Infinity, maxP = -Infinity, maxVol = 1;
  for (const c of series) {
    minP = Math.min(minP, c.low || c.close);
    maxP = Math.max(maxP, c.high || c.close);
    maxVol = Math.max(maxVol, c.volume || 0);
  }
  const margin = (maxP - minP) * 0.08 || maxP * 0.04;
  minP -= margin;
  maxP += margin;

  const xOf = (i) => padL + ((i + 0.5) / series.length) * plotW;
  const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
  const barW = Math.max(3, Math.min(12, (plotW / series.length) * 0.62));

  // Highlight upper-limit candle columns
  for (let i = 0; i < series.length; i++) {
    if (series[i].isLimitUp) {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
      ctx.fillRect(xOf(i) - barW, padT, barW * 2, H - padT - padB);
      ctx.fillStyle = '#fbbf24';
      ctx.font = 'bold 10px Noto Sans KR, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('상한가', xOf(i), padT + 10);
    }
  }

  // Grid & price axis
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10.5px JetBrains Mono, monospace';
  ctx.textAlign = 'left';
  for (let i = 0; i <= 3; i++) {
    const p = minP + ((maxP - minP) * i) / 3;
    const y = yOf(p);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(Math.round(p).toLocaleString(), W - padR + 5, y + 4);
  }

  // Reference midpoint & base lines
  const drawRef = (price, color, label) => {
    if (!price || price < minP || price > maxP) return;
    const y = yOf(price);
    ctx.save();
    ctx.setLineDash([4, 3]);
    ctx.strokeStyle = color;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.fillText(label, padL + 4, y - 3);
    ctx.restore();
  };
  drawRef(st.refMidpoint, 'rgba(16,185,129,0.75)', `중심가 ${st.refMidpoint?.toLocaleString()}`);
  drawRef(st.refBase, 'rgba(240,68,82,0.65)', `기준시가 ${st.refBase?.toLocaleString()}`);

  // Candles & volume
  for (let i = 0; i < series.length; i++) {
    const c = series[i];
    const x = xOf(i);
    const isUp = c.close >= c.open;
    const color = c.isLimitUp ? '#f59e0b' : (isUp ? '#f04452' : '#3182f6');
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, yOf(c.high));
    ctx.lineTo(x, yOf(c.low));
    ctx.stroke();

    const yO = yOf(c.open), yC = yOf(c.close);
    ctx.fillStyle = color;
    ctx.fillRect(x - barW / 2, Math.min(yO, yC), barW, Math.max(1.5, Math.abs(yC - yO)));

    const vh = (c.volume / maxVol) * volH;
    ctx.fillStyle = c.isLimitUp ? 'rgba(245,158,11,0.65)' : (isUp ? 'rgba(240,68,82,0.4)' : 'rgba(49,130,246,0.4)');
    ctx.fillRect(x - barW / 2, volTop + volH - vh, barW, vh);
  }

  // MA5, MA10, MA20
  const drawMa = (key, color) => {
    ctx.beginPath();
    let on = false;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    for (let i = 0; i < series.length; i++) {
      const v = series[i][key];
      if (!v) continue;
      if (!on) { ctx.moveTo(xOf(i), yOf(v)); on = true; }
      else ctx.lineTo(xOf(i), yOf(v));
    }
    ctx.stroke();
  };
  drawMa('ma5', '#f59e0b');
  drawMa('ma10', '#a855f7');
  drawMa('ma20', '#38bdf8');

  // Dates
  ctx.fillStyle = '#64748b';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(series.length / 5));
  for (let i = 0; i < series.length; i += step) {
    ctx.fillText(series[i].date.slice(5), xOf(i), H - 7);
  }
}

// =========================================================================
// NEW MODULE C: FOREIGNER OPTIONS POSITION + CHARTS + REAL-TIME CHANGE ALERT
// =========================================================================
function playChangeAlertBeep() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.12);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch { /* autoplay policy */ }
}

async function loadOptionsPosition(isPoll = false) {
  if (!isPoll && $('#optionsKpiStrip')) {
    $('#optionsKpiStrip').innerHTML = `<div class="card loading-box" style="grid-column:1/-1"><div class="spinner"></div>코스피200 외국인 선물 · 현물 포지션 실시간 조회 중...</div>`;
  }
  try {
    const data = await apiGet('/api/options-position');
    const prevId = state.lastSeenOptionChangeId;
    const newId = data.latestChangeId;

    // Detect if a brand new change occurred since last check
    const isFreshChange = Boolean(newId && prevId && newId !== prevId) || Boolean(data.hasNewChange && newId !== prevId);
    if (newId) state.lastSeenOptionChangeId = newId;

    state.optionsData = data;
    state.lastLoadedAt.options = Date.now();
    renderOptionsPosition(data, isFreshChange);

    if (isFreshChange && data.latestChange) {
      showToast(`🔔 외국인 선물 포지션 변경: ${data.latestChange.summary.slice(0, 72)}`);
      if ($('#optionsSoundToggle')?.checked) playChangeAlertBeep();
      if (state.activeTab !== 'options') {
        const badge = $('#navOptionsBadge');
        if (badge) {
          badge.textContent = '변경!';
          badge.classList.add('pulse-alert');
        }
      }
    }
  } catch (e) {
    if (!isPoll && $('#optionsKpiStrip')) {
      $('#optionsKpiStrip').innerHTML = `<div class="card up" style="grid-column:1/-1">외국인 선물 포지션 데이터 조회 실패: ${esc(e.message)}</div>`;
    }
  }
}

function fmtContracts(val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  const n = Math.round(Number(val));
  return `${n > 0 ? '+' : ''}${n.toLocaleString('ko-KR')}계약`;
}

function renderOptionsPosition(data, showAlertBanner = false) {
  const c = data.current || {};
  const st = c.todayStrategy || {};
  const cumSt = c.cumStrategy || {};
  const sync = c.spotFuturesSync || {};
  const d = c.deltasFromPrev || { call: 0, put: 0, fut: 0, futContracts: 0, kospi: 0 };
  const hasOptions = Boolean(data.optionsAvailable);

  if ($('#optionsTimestamp')) {
    const idxParts = [];
    if (data.indices?.futures) idxParts.push(`코스피200 선물 ${data.indices.futures.priceText} (${fmtPct(data.indices.futures.changeRate)})`);
    if (data.indices?.kpi200) idxParts.push(`코스피200 ${data.indices.kpi200.priceText} (${fmtPct(data.indices.kpi200.changeRate)})`);
    $('#optionsTimestamp').textContent = `기준: ${c.timeLabel || '-'} (갱신 ${data.asOfKst}) · 출처: ${data.source}${idxParts.length ? ` · ${idxParts.join(' · ')}` : ''}`;
  }

  // Change Alert Banner
  const banner = $('#optionsChangeAlertBanner');
  if (banner) {
    if ((showAlertBanner || data.hasNewChange) && data.latestChange) {
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <div>
          <strong class="up">🔔 외국인 선물 포지션 변경 감지!</strong>
          <span class="mono small muted" style="margin-left:8px;">${esc(data.latestChange.detectedAtKst)}</span>
          <div style="margin-top:4px; font-weight:600;">${esc(data.latestChange.summary)}</div>
        </div>
        <button class="btn btn-outline btn-sm" onclick="document.getElementById('optionsChangeAlertBanner').classList.add('hidden')">확인</button>
      `;
    }
  }

  // 4 KPI Cards
  if (hasOptions) {
    $('#optionsKpiStrip').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>외국인 당일 파생 전략</span><span class="pill ${esc(st.badge || '')}">${esc(c.timeLabel || '당일')}</span></div>
        <div class="kpi-value" style="font-size:15.5px; line-height:1.3;">${esc(st.label || '-')}</div>
        <div class="kpi-sub"><span class="muted">5일 누적: ${esc(cumSt.label?.split('(')[0] || '-')}</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>콜옵션 외국인 순매수 (상방)</span><span class="pill pill-up">CALL</span></div>
        <div class="kpi-value ${dirClass(c.todayCall)}">${fmtSigned(c.todayCall)}억</div>
        <div class="kpi-sub">
          <span class="mono muted">5일 누적 ${fmtSigned(c.cum5dCall)}억</span>
          ${d.call ? `<span class="mono ${dirClass(d.call)}">Δ ${fmtSigned(d.call)}억</span>` : ''}
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>풋옵션 외국인 순매수 (하방)</span><span class="pill pill-down">PUT</span></div>
        <div class="kpi-value ${dirClass(c.todayPut)}">${fmtSigned(c.todayPut)}억</div>
        <div class="kpi-sub">
          <span class="mono muted">5일 누적 ${fmtSigned(c.cum5dPut)}억</span>
          ${d.put ? `<span class="mono ${dirClass(d.put)}">Δ ${fmtSigned(d.put)}억</span>` : ''}
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>코스피200 선물 &amp; 콜-풋 방향</span><span class="pill pill-forecast">FUTURES</span></div>
        <div class="kpi-value ${dirClass(c.todayFut)}">${fmtSigned(c.todayFut)}억</div>
        <div class="kpi-sub">
          <span class="mono ${dirClass(c.callPutSpread)}">콜-풋 ${fmtSigned(c.callPutSpread)}억</span>
          <span class="muted mono">5일 선물 ${fmtSigned(c.cum5dFut)}억</span>
        </div>
      </div>
    `;
  } else {
    const hasCon = c.todayFutContracts !== null && c.todayFutContracts !== undefined;
    $('#optionsKpiStrip').innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label"><span>외국인 당일 선물 전략</span><span class="pill ${esc(st.badge || '')}">${esc(c.timeLabel || '당일')}</span></div>
        <div class="kpi-value" style="font-size:15.5px; line-height:1.3;">${esc(st.label || '-')}</div>
        <div class="kpi-sub"><span class="muted">5일 누적: ${esc(cumSt.label?.split('(')[0] || '-')}</span></div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>외국인 코스피200 선물 순매수</span><span class="pill pill-forecast">FUTURES</span></div>
        <div class="kpi-value ${dirClass(hasCon ? c.todayFutContracts : c.todayFut)}">
          ${hasCon ? fmtContracts(c.todayFutContracts) : `${fmtSigned(c.todayFut)}억`}
        </div>
        <div class="kpi-sub">
          <span class="mono ${dirClass(c.todayFut)}">${fmtSigned(c.todayFut)}억원</span>
          <span class="mono muted">5일 ${c.cum5dFutContracts !== null ? fmtContracts(c.cum5dFutContracts) : `${fmtSigned(c.cum5dFut)}억`}</span>
          ${d.futContracts ? `<span class="mono ${dirClass(d.futContracts)}">Δ ${fmtContracts(d.futContracts)}</span>` : ''}
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>기관 · 개인 선물 대응 포지션</span><span class="pill pill-analysis">INST / INDIV</span></div>
        <div class="kpi-value ${dirClass(c.todayFutInstContracts ?? c.todayFutInst)}" style="font-size:18px;">
          기관 ${c.todayFutInstContracts !== null ? fmtContracts(c.todayFutInstContracts) : `${fmtSigned(c.todayFutInst)}억`}
        </div>
        <div class="kpi-sub">
          <span class="mono ${dirClass(c.todayFutIndivContracts ?? c.todayFutIndiv)}">개인 ${c.todayFutIndivContracts !== null ? fmtContracts(c.todayFutIndivContracts) : `${fmtSigned(c.todayFutIndiv)}억`}</span>
          <span class="mono muted">기관 ${fmtSigned(c.todayFutInst)}억</span>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label"><span>코스피 현물(외국인) &amp; 동조화</span><span class="pill ${esc(sync.badge || '')}">${esc(sync.label || '-')}</span></div>
        <div class="kpi-value ${dirClass(c.todayKospiForeign)}">${fmtSigned(c.todayKospiForeign)}억</div>
        <div class="kpi-sub">
          <span class="mono muted">${esc(c.todayKospiTimeLabel || '당일')} 기준</span>
          <span class="mono muted">5일 누적 ${fmtSigned(c.cum5dKospiForeign)}억</span>
        </div>
      </div>
    `;
  }

  // Strategy Explanation & Guide + KRX Cross-check
  const pillEl = $('#optionsStrategyPill');
  if (pillEl) {
    pillEl.className = `pill ${st.badge || ''}`;
    pillEl.textContent = st.label || '-';
  }

  const krxFu = data.krxFutures;
  const krxCrossHtml = krxFu?.rows?.length
    ? `<div class="small muted" style="margin-top:6px; padding-top:6px; border-top:1px dashed var(--border);">
        • <strong>KRX 공식 파생상품 교차확인</strong> (${esc(krxFu.baseDate || '직전영업일')} 기준 · 단위: ${esc(krxFu.unit)}):
        ${krxFu.rows.map((r) => `${esc(r.investor)} <strong class="${dirClass(r.net)}">${fmtSigned(r.net)}</strong> (매수 ${fmtNum(r.bid)} / 매도 ${fmtNum(r.ask)})`).join(' · ')}
      </div>`
    : '';

  const buySellDetail = (c.todayFutBuyContracts !== null && c.todayFutSellContracts !== null)
    ? ` · 당일 외국인 매수 <strong>${fmtNum(c.todayFutBuyContracts)}계약</strong> / 매도 <strong>${fmtNum(c.todayFutSellContracts)}계약</strong>`
    : '';

  const noticeHtml = !hasOptions && data.optionsUnavailableReason
    ? `<div class="small muted" style="margin-top:6px; padding:6px 10px; border-radius:8px; background:rgba(148,163,184,0.08); border:1px solid var(--border);">
        ℹ️ ${esc(data.optionsUnavailableReason)}
      </div>`
    : '';

  $('#optionsStrategySummary').innerHTML = `
    <div class="outlook-block" style="margin-bottom:8px;">
      <div style="font-size:13.5px; font-weight:700; margin-bottom:4px;">📌 현재 외국인 선물 포지션 쉬운 해석</div>
      <div class="small" style="color:var(--text);">${esc(st.plainExplain || '')}</div>
      <div class="small muted" style="margin-top:6px;">
        • 최근 5거래일 누적: 외국인 선물 <strong class="${dirClass(c.cum5dFutContracts ?? c.cum5dFut)}">${c.cum5dFutContracts !== null ? fmtContracts(c.cum5dFutContracts) : ''} (${fmtSigned(c.cum5dFut)}억)</strong> ·
        코스피 현물 <strong class="${dirClass(c.cum5dKospiForeign)}">${fmtSigned(c.cum5dKospiForeign)}억</strong>
        (20일 누적 선물: <strong class="${dirClass(c.cum20dFutContracts ?? c.cum20dFut)}">${c.cum20dFutContracts !== null ? fmtContracts(c.cum20dFutContracts) : ''} / ${fmtSigned(c.cum20dFut)}억</strong>)${buySellDetail}
      </div>
      ${krxCrossHtml}
      ${noticeHtml}
    </div>
    <div class="options-quad-grid">
      <div class="options-quad-tile ${st.code === 'STRONG_BULL' ? 'active' : ''}">
        <div class="up" style="font-weight:700;">▲ 강한 상방 (선물 대량 매수)</div>
        <div class="muted" style="margin-top:3px;">외국인 선물 +1,000계약 이상 매수. 프로그램 차익매수·코스피200 대형주 강세 신호</div>
      </div>
      <div class="options-quad-tile ${st.code === 'MILD_BULL' ? 'active' : ''}">
        <div class="up" style="font-weight:700;">↗ 완만한 상방 (선물 순매수)</div>
        <div class="muted" style="margin-top:3px;">외국인 선물 순매수 우위 유지. 지수 하방 경직성 확보 및 점진적 상승 우호</div>
      </div>
      <div class="options-quad-tile ${st.code === 'HEDGE_MIXED' || st.code === 'NEUTRAL' ? 'active' : ''}">
        <div style="color:var(--forecast); font-weight:700;">↔ 현·선물 엇갈림 / 중립 탐색</div>
        <div class="muted" style="margin-top:3px;">현물과 선물 방향이 다르거나 소폭 혼조. 차익거래·헤지 성격으로 개별 종목장세 경향</div>
      </div>
      <div class="options-quad-tile ${st.code === 'STRONG_BEAR' || st.code === 'MILD_BEAR' ? 'active' : ''}">
        <div class="down" style="font-weight:700;">▼ 하방 경계 / 헤지 (선물 순매도)</div>
        <div class="muted" style="margin-top:3px;">외국인 선물 순매도 확대. 프로그램 매도 출회 및 단기 지수 조정 압력 유의</div>
      </div>
    </div>
  `;

  // Chart titles & Payoff subtitle
  if ($('#optionsPayoffSub') && data.payoff?.mode === 'futures') {
    const p = data.payoff;
    $('#optionsPayoffSub').textContent = `최근 5일 누적 외국인 선물(${fmtContracts(p.netContracts)}) 기준 · 코스피200 10pt 변동 시 추정 손익 ${fmtSigned(p.pnlPer10PtEok)}억원`;
  }

  // Change Log
  const logs = data.changeLog || [];
  if ($('#optionsChangeCount')) $('#optionsChangeCount').textContent = `누적 감지 ${logs.length}건`;
  $('#optionsChangeLogList').innerHTML = logs.length
    ? logs.map((l) => `
      <div class="feed-item" style="border-left:3px solid ${l.severity === 'ALERT' ? 'var(--up)' : l.severity === 'UPDATE' ? 'var(--forecast)' : 'var(--accent)'};">
        <div class="meta">
          <span class="pill ${l.severity === 'ALERT' ? 'pill-up' : l.severity === 'UPDATE' ? 'pill-forecast' : 'pill-fact'}" style="font-size:10px;">
            ${l.type === 'STRATEGY_SHIFT' ? '전략 전환' : l.type === 'POSITION_CHANGE' ? '포지션 변동' : '감시 시작'}
          </span>
          <span class="mono">${esc(l.detectedAtKst)}</span>
        </div>
        <div class="small" style="font-weight:600; color:var(--text);">${esc(l.summary)}</div>
      </div>
    `).join('')
    : `<div class="empty-state">아직 기록된 포지션 변동 이력이 없습니다.</div>`;

  // Daily Table (newest first)
  const rowsDesc = [...(data.dailySeries || [])].reverse();
  $('#optionsDailyTableBody').innerHTML = rowsDesc.length
    ? rowsDesc.map((r) => `
      <tr>
        <td class="mono small">${esc(r.date)}</td>
        <td class="num mono ${dirClass(r.futForeignContracts)}" style="font-weight:700;">${r.futForeignContracts !== null ? fmtSigned(r.futForeignContracts) : '-'}</td>
        <td class="num mono ${dirClass(r.futForeign)}" style="font-weight:700;">${fmtSigned(r.futForeign)}</td>
        <td class="num mono ${dirClass(r.futInstContracts)}">${r.futInstContracts !== null ? fmtSigned(r.futInstContracts) : '-'}</td>
        <td class="num mono ${dirClass(r.futIndivContracts)}">${r.futIndivContracts !== null ? fmtSigned(r.futIndivContracts) : '-'}</td>
        <td class="num mono ${dirClass(r.kospiForeign)}">${fmtSigned(r.kospiForeign)}</td>
      </tr>
    `).join('')
    : `<tr><td colspan="6" class="empty-state">Npay 증권 선물 매매동향 데이터를 불러오지 못했습니다.</td></tr>`;

  if (state.activeTab === 'options') {
    setTimeout(() => renderOptionsCharts(data), 40);
  }
}

function renderOptionsCharts(data) {
  if (!data) return;
  const isIntra = state.optionsChartMode === 'intraday' && data.intradaySeries?.length;
  const series = isIntra
    ? data.intradaySeries.map((x) => ({
        label: x.time,
        primary: x.futForeignContracts ?? x.futForeign ?? 0,
        secondary: x.futInstContracts ?? x.futInst ?? 0,
        line: x.futForeignContracts ?? x.futForeign ?? 0,
        unit: x.futForeignContracts !== null && x.futForeignContracts !== undefined ? '계약' : '억',
        isIntraday: true
      }))
    : (data.dailySeries || []).map((x) => ({
        label: x.date.slice(3),
        primary: x.futForeignContracts ?? x.futForeign ?? 0,
        secondary: x.futInstContracts ?? x.futInst ?? 0,
        line: x.cumFutContracts ?? x.cumFut ?? 0,
        unit: x.futForeignContracts !== null && x.futForeignContracts !== undefined ? '계약' : '억',
        isIntraday: false
      }));
  drawOptionsFlowCanvas($('#optionsFlowCanvas'), series);
  drawOptionsPayoffCanvas($('#optionsPayoffCanvas'), data.payoff);
}

function drawOptionsFlowCanvas(canvas, series) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(300, rect.width);
  const H = Math.max(240, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  if (!series.length) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('표시할 선물 시계열 데이터가 없습니다 (장중 데이터는 개장 후 집계)', W / 2, H / 2);
    return;
  }

  const unit = series[0]?.unit || '계약';
  const isIntra = Boolean(series[0]?.isIntraday);
  const padL = 62, padR = 16, padT = 26, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = series.flatMap((s) => [s.primary, s.secondary, s.line, 0]);
  const maxAbs = Math.max(50, ...vals.map((v) => Math.abs(v))) * 1.18;
  const xOf = (i) => padL + ((i + 0.5) / series.length) * plotW;
  const yOf = (v) => padT + plotH / 2 - (v / maxAbs) * (plotH / 2);
  const yZero = yOf(0);
  const barW = Math.max(4, Math.min(14, (plotW / series.length) * 0.34));

  // Horizontal grid + Y labels
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10.5px JetBrains Mono, monospace';
  ctx.textAlign = 'right';
  for (const frac of [-1, -0.5, 0, 0.5, 1]) {
    const val = Math.round(maxAbs * frac);
    const y = yOf(val);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    const shortVal = Math.abs(val) >= 10000 ? `${(val / 1000).toFixed(1)}k` : val.toLocaleString('ko-KR');
    ctx.fillText(`${val > 0 ? '+' : ''}${shortVal}${unit === '억' ? '억' : ''}`, padL - 6, y + 4);
  }
  // Zero line highlight
  ctx.strokeStyle = 'rgba(148,163,184,0.45)';
  ctx.beginPath();
  ctx.moveTo(padL, yZero);
  ctx.lineTo(W - padR, yZero);
  ctx.stroke();

  // Grouped Bars (Foreigner Futures = Red, Inst Futures = Blue)
  for (let i = 0; i < series.length; i++) {
    const s = series[i];
    const cx = xOf(i);
    const y1 = yOf(s.primary);
    ctx.fillStyle = 'rgba(240, 68, 82, 0.84)';
    ctx.fillRect(cx - barW - 1, Math.min(yZero, y1), barW, Math.max(1.5, Math.abs(y1 - yZero)));
    const y2 = yOf(s.secondary);
    ctx.fillStyle = 'rgba(49, 130, 246, 0.82)';
    ctx.fillRect(cx + 1, Math.min(yZero, y2), barW, Math.max(1.5, Math.abs(y2 - yZero)));
  }

  // Cumulative / Trend Line (Yellow)
  ctx.beginPath();
  ctx.strokeStyle = '#fbbf24';
  ctx.lineWidth = 2;
  for (let i = 0; i < series.length; i++) {
    const x = xOf(i), y = yOf(series[i].line);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  for (let i = 0; i < series.length; i++) {
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath();
    ctx.arc(xOf(i), yOf(series[i].line), 2.5, 0, Math.PI * 2);
    ctx.fill();
  }

  // Legend
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f04452'; ctx.fillText(`■ 외국인 선물(${unit})`, padL + 4, 14);
  ctx.fillStyle = '#3182f6'; ctx.fillText(`■ 기관 선물(${unit})`, padL + 122, 14);
  ctx.fillStyle = '#fbbf24'; ctx.fillText(isIntra ? '● 외국인 장중 추이' : '● 외국인 누적 선물', padL + 230, 14);

  // X labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.ceil(series.length / 7));
  for (let i = 0; i < series.length; i += step) {
    ctx.fillText(series[i].label, xOf(i), H - 8);
  }
}

function drawOptionsPayoffCanvas(canvas, payoff) {
  if (!canvas || !payoff?.points?.length) return;
  const pts = payoff.points;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(300, rect.width);
  const H = Math.max(240, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const padL = 56, padR = 20, padT = 26, padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const maxAbs = Math.max(5, ...pts.map((p) => Math.abs(p.payoff))) * 1.25;
  const xOf = (i) => padL + (i / (pts.length - 1)) * plotW;
  const yOf = (v) => padT + plotH / 2 - (v / maxAbs) * (plotH / 2);
  const yZero = yOf(0);

  // Horizontal grid + Y labels (억원 for futures mode)
  const unitSuffix = payoff.unit === '억원' ? '억' : '';
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'right';
  for (const frac of [-1, -0.5, 0, 0.5, 1]) {
    const val = Math.round(maxAbs * frac);
    const y = yOf(val);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.fillText(`${val > 0 ? '+' : ''}${val.toLocaleString('ko-KR')}${unitSuffix}`, padL - 6, y + 3);
  }

  // Zero line
  ctx.strokeStyle = 'rgba(148,163,184,0.45)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(padL, yZero);
  ctx.lineTo(W - padR, yZero);
  ctx.stroke();
  ctx.setLineDash([]);

  // Profit / Loss Area shading
  for (let i = 0; i < pts.length - 1; i++) {
    const x1 = xOf(i), x2 = xOf(i + 1);
    const y1 = yOf(pts[i].payoff), y2 = yOf(pts[i + 1].payoff);
    const avg = (pts[i].payoff + pts[i + 1].payoff) / 2;
    ctx.beginPath();
    ctx.moveTo(x1, yZero);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.lineTo(x2, yZero);
    ctx.closePath();
    ctx.fillStyle = avg >= 0 ? 'rgba(16, 185, 129, 0.22)' : 'rgba(240, 68, 82, 0.18)';
    ctx.fill();
  }

  // Payoff Curve
  ctx.beginPath();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  for (let i = 0; i < pts.length; i++) {
    const x = xOf(i), y = yOf(pts[i].payoff);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Current KOSPI200 Vertical Line
  const curIdx = pts.findIndex((p) => p.isCurrent);
  if (curIdx >= 0) {
    const cx = xOf(curIdx);
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx, padT);
    ctx.lineTo(cx, padT + plotH);
    ctx.stroke();
    ctx.fillStyle = '#fbbf24';
    ctx.font = 'bold 11px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`현재 ${payoff.currentIndex}`, cx, padT - 7);
    ctx.restore();
  }

  // Labels
  ctx.fillStyle = '#10b981';
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('▲ 외국인 유리 구간(이익)', padL + 4, padT + 12);
  ctx.fillStyle = '#f04452';
  ctx.fillText('▼ 외국인 불리 구간(손실)', padL + 4, padT + plotH - 6);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  for (let i = 0; i < pts.length; i += 4) {
    ctx.fillText(String(pts[i].index), xOf(i), H - 8);
  }
  ctx.fillText(String(pts[pts.length - 1].index), xOf(pts.length - 1), H - 8);
}

// =========================================================================
// NEW MODULE C2: SAMSUNG / SK HYNIX SPOT · INVERSE · LEVERAGE + INDEX LONG/SHORT
// =========================================================================
function fmtEokSigned(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  const n = Number(v);
  const abs = Math.abs(n);
  const sign = n > 0 ? '+' : n < 0 ? '-' : '';
  if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(2)}조`;
  return `${sign}${abs.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}억`;
}

function getSemiCurrentSupplySlotKey() {
  const kstStr = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
  const [datePart, timePart] = kstStr.split(' ');
  const [hh, mm] = (timePart || '00:00').split(':').map(Number);
  const hhmm = (hh || 0) * 100 + (mm || 0);
  const slots = [
    { key: '18:10', v: 1810 },
    { key: '16:10', v: 1610 },
    { key: '15:40', v: 1540 },
    { key: '14:30', v: 1430 },
    { key: '13:20', v: 1320 },
    { key: '11:20', v: 1120 },
    { key: '10:00', v: 1000 },
    { key: '09:30', v: 930 }
  ];
  const matched = slots.find((s) => hhmm >= s.v);
  return `${datePart}_${matched ? matched.key : 'pre'}`;
}

function ensureSemiSupplySlotWatcher() {
  if (state.semiSlotTimer) return;
  state.semiLastSlotKey = getSemiCurrentSupplySlotKey();
  state.semiSlotTimer = setInterval(() => {
    const nowKey = getSemiCurrentSupplySlotKey();
    if (nowKey !== state.semiLastSlotKey) {
      state.semiLastSlotKey = nowKey;
      if (state.semiLsData || state.activeTab === 'semi-longshort') {
        loadSemiLongShort(true, true);
      }
    }
  }, 30_000);
}

async function loadSemiLongShort(silent = false, forceRefresh = false) {
  ensureSemiSupplySlotWatcher();
  if (!silent && $('#semiTopKpiGrid')) {
    $('#semiTopKpiGrid').innerHTML = `<div class="loading-box" style="grid-column:1/-1"><div class="spinner"></div>삼성전자 · SK하이닉스 본주/인버스/레버리지 수급 및 지수 롱/숏 사이클 분석 중...</div>`;
  }
  try {
    const qs = forceRefresh ? 'days=65&refresh=1' : 'days=65';
    const data = await apiGet(`/api/semi-longshort?${qs}`);
    state.semiLsData = data;
    state.semiLastSlotKey = getSemiCurrentSupplySlotKey();
    state.lastLoadedAt['semi-longshort'] = Date.now();
    renderOverviewSemiLongShort(data);
    renderSemiLongShort(data);
  } catch (err) {
    if ($('#overviewSemiLsBody')) {
      $('#overviewSemiLsBody').innerHTML = `<div class="muted small">삼성·하이닉스 수급 분석 로드 실패: ${esc(err.message)}</div>`;
    }
    if (!silent && $('#semiTopKpiGrid')) {
      $('#semiTopKpiGrid').innerHTML = `<div class="empty-state" style="grid-column:1/-1">분석 데이터를 불러오지 못했습니다: ${esc(err.message)}</div>`;
    }
  }
}

function renderOverviewSemiLongShort(data) {
  const body = $('#overviewSemiLsBody');
  const pill = $('#overviewSemiLsPill');
  if (!body || !data?.ok) return;

  const sam = data.stocks?.samsung;
  const hyn = data.stocks?.hynix;
  const ls = data.indexLongShort;
  if (pill && ls?.band) {
    pill.className = `pill ${ls.band.pill || 'pill-analysis'}`;
    pill.textContent = `지수 ${ls.band.shortLabel} (${ls.compositeScore > 0 ? '+' : ''}${ls.compositeScore})`;
  }
  const navBadge = $('#navSemiLsBadge');
  if (navBadge && ls?.band) {
    navBadge.textContent = `${ls.compositeScore > 0 ? '+' : ''}${ls.compositeScore}`;
  }

  const miniCard = (st) => {
    if (!st) return '';
    const v = st.cycleAnalysis?.timing?.verdict;
    const t = st.cycleAnalysis?.timing;
    const m = st.matrix5d?.foreign;
    return `
      <div class="semi-price-pill" style="cursor:pointer;" data-go="semi-longshort">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
          <strong>${esc(st.name)} <span class="mono muted small">${esc(st.code)}</span></strong>
          <span class="pill ${esc(v?.pill || 'pill')}" style="font-size:10.5px;">${esc(v?.shortLabel || '-')}</span>
        </div>
        <div class="mono" style="font-size:14px; font-weight:700;">
          ${esc(st.priceText)}원 <span class="${dirClass(st.changeRate)} small">${fmtPct(st.changeRate)}</span>
        </div>
        <div class="small muted" style="margin-top:4px;">
          매수점수 <strong class="up">${t?.buyScore ?? '-'}</strong> · 매도점수 <strong class="down">${t?.sellScore ?? '-'}</strong> · 5일 외인 <strong class="${dirClass(m?.spotEok)}">${fmtEokSigned(m?.spotEok)}</strong>
        </div>
        <div class="small" style="margin-top:3px; color:var(--text-dim);">포지션: ${esc(m?.regime?.shortLabel || '-')}</div>
      </div>
    `;
  };

  body.innerHTML = `
    <div class="semi-overview-grid">
      ${miniCard(sam)}
      ${miniCard(hyn)}
      <div class="semi-price-pill" style="cursor:pointer;" data-go="semi-longshort">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
          <strong>코스피 지수 롱/숏 지표</strong>
          <span class="pill ${esc(ls?.band?.pill || 'pill')}" style="font-size:10.5px;">${esc(ls?.band?.shortLabel || '-')}</span>
        </div>
        <div class="mono ${dirClass(ls?.compositeScore)}" style="font-size:18px; font-weight:800;">
          ${ls ? `${ls.compositeScore > 0 ? '+' : ''}${ls.compositeScore}점` : '-'} <span class="muted small">/ ±100</span>
        </div>
        <div class="small muted" style="margin-top:4px;">${esc(ls?.band?.allocation || '-')}</div>
      </div>
    </div>
  `;
}

function renderSemiLongShort(data) {
  if (!data?.ok) return;
  const sam = data.stocks?.samsung;
  const hyn = data.stocks?.hynix;
  const ls = data.indexLongShort;
  const focus = state.semiFocusStock === 'hynix' ? hyn : sam;
  const winKey = state.semiMatrixWindow === '1d' ? 'matrix1d' : 'matrix5d';

  if ($('#semiLsTimestamp')) {
    const idxStr = [
      data.indices?.kospi?.priceText ? `코스피 ${data.indices.kospi.priceText} (${fmtPct(data.indices.kospi.changeRate)})` : '',
      data.indices?.kpi200?.priceText ? `코스피200 ${data.indices.kpi200.priceText} (${fmtPct(data.indices.kpi200.changeRate)})` : '',
      data.indices?.futures?.priceText ? `선물 ${data.indices.futures.priceText} (${fmtPct(data.indices.futures.changeRate)})` : ''
    ].filter(Boolean).join(' · ');
    $('#semiLsTimestamp').textContent = `기준: ${data.asOfKst} · 최근 ${data.analyzedDays}거래일 실측 사이클 기반${idxStr ? ` · ${idxStr}` : ''}`;
  }

  if ($('#semiMatrixWindowPill')) {
    $('#semiMatrixWindowPill').textContent = state.semiMatrixWindow === '1d'
      ? `당일(1일 · ${sam?.matrix1d?.date || '-'}) 기준`
      : '최근 5거래일 누적 기준';
  }

  // 0) 가집계 / 장 마감 확정치 기준 시각 대형 배너
  const clockBanner = $('#semiSupplyClockBanner');
  if (clockBanner) {
    const sch = data.supplySchedule;
    if (sch) {
      const bannerStateCls = sch.mode === 'CONFIRMED'
        ? 'is-confirmed'
        : (sch.mode === 'PROVISIONAL' || sch.mode === 'CLOSING_PENDING')
          ? 'is-provisional'
          : '';
      const badgeCls = sch.mode === 'CONFIRMED'
        ? 'is-confirmed'
        : (sch.mode === 'PROVISIONAL' || sch.mode === 'CLOSING_PENDING')
          ? 'is-provisional'
          : 'is-waiting';
      const badgeIcon = sch.mode === 'CONFIRMED' ? '✅' : sch.mode === 'PROVISIONAL' ? '⏱️' : '🕒';

      const renderSlotChips = (actorInfo) => {
        const curSlot = actorInfo?.currentSlot;
        const isConf = Boolean(actorInfo?.isConfirmed);
        const curHhmm = Number(String(sch.checkedTimeHm || '00:00').replace(':', '')) || 0;
        const chips = (actorInfo?.slots || []).map((slot) => {
          const sHhmm = Number(slot.replace(':', '')) || 0;
          const isCur = !isConf && curSlot === slot;
          const isPassed = isConf || curHhmm >= sHhmm;
          const cls = isCur ? 'current' : isPassed ? 'passed' : '';
          return `<span class="semi-slot-chip ${cls}">${esc(slot)}</span>`;
        });
        chips.push(`<span class="semi-slot-chip ${isConf ? 'confirmed' : ''}">마감 확정</span>`);
        return chips.join('');
      };

      const metaParts = [
        `조회 시각 ${sch.checkedTimeHm || '-'} KST`,
        sch.intradayKospiTime ? `코스피 장중 ${sch.intradayKospiTime} 반영` : null,
        sch.intradayFutTime ? `선물 장중 ${sch.intradayFutTime} 반영` : null,
        `본주 일별 수급 ${sch.latestSpotDate || '-'}${sch.spotIsToday ? ' (당일 반영)' : ' (직전 확정치)'}`,
        sch.nextRefreshAt ? `다음 자동 갱신 ${sch.nextRefreshAt}` : '최종 확정치 반영 완료'
      ].filter(Boolean);

      clockBanner.className = `semi-supply-clock-banner ${bannerStateCls}`;
      clockBanner.innerHTML = `
        <div class="semi-clock-main">
          <div class="semi-clock-title-row">
            <span class="semi-clock-badge ${badgeCls}">${badgeIcon} ${esc(sch.badgeLabel)}</span>
            <strong class="semi-clock-headline">${esc(sch.headlineTime)}</strong>
          </div>
          <div class="semi-clock-sub mono">
            ${metaParts.map((p) => `<span>• ${esc(p)}</span>`).join('')}
          </div>
        </div>
        <div class="semi-clock-slots-wrap">
          <div class="semi-clock-slot-row">
            <span class="semi-clock-slot-label">🌏 외국인</span>
            ${renderSlotChips(sch.foreign)}
          </div>
          <div class="semi-clock-slot-row">
            <span class="semi-clock-slot-label">🏛️ 기관</span>
            ${renderSlotChips(sch.inst)}
          </div>
        </div>
      `;
    }
  }

  // 1) Top 4 KPI Cards
  const kpiStockHtml = (st) => {
    const t = st?.cycleAnalysis?.timing;
    const w = st?.cycleAnalysis?.currentWave;
    return `
      <div class="kpi-card">
        <div class="kpi-label">
          <span>${esc(st?.name || '-')} 매매 시점 판정</span>
          <span class="pill ${esc(t?.verdict?.pill || 'pill')}">${esc(t?.verdict?.shortLabel || '-')}</span>
        </div>
        <div class="kpi-value" style="font-size:17px;">
          ${esc(st?.priceText || '-')}원 <span class="${dirClass(st?.changeRate)} small mono">${fmtPct(st?.changeRate)}</span>
        </div>
        <div class="kpi-sub">
          <span class="mono up">매수 ${t?.buyScore ?? '-'}점</span>
          <span class="mono down">매도 ${t?.sellScore ?? '-'}점</span>
          <span class="muted small">바닥대비 ${w ? `${w.riseFromBottomPct >= 0 ? '+' : ''}${w.riseFromBottomPct}%` : '-'}</span>
        </div>
      </div>
    `;
  };

  const twin5F = (sam?.windows?.d5?.spotForeignEok || 0) + (hyn?.windows?.d5?.spotForeignEok || 0);
  const fut5C = sam?.windows?.d5?.futForeignContracts || 0;
  const inv5F = sam?.windows?.d5?.invForeignEok || 0;

  $('#semiTopKpiGrid').innerHTML = `
    ${kpiStockHtml(sam)}
    ${kpiStockHtml(hyn)}
    <div class="kpi-card">
      <div class="kpi-label">
        <span>코스피 지수 롱/숏 종합 지표</span>
        <span class="pill ${esc(ls?.band?.pill || 'pill')}">${esc(ls?.band?.shortLabel || '-')}</span>
      </div>
      <div class="kpi-value ${dirClass(ls?.compositeScore)}">${ls?.compositeScore > 0 ? '+' : ''}${ls?.compositeScore ?? 0}점</div>
      <div class="kpi-sub">
        <span class="muted small">${esc(ls?.band?.allocation || '-')}</span>
      </div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">
        <span>외국인 5일 투톱 · 인버스 · 선물</span>
        <span class="pill ${twin5F >= 0 && fut5C >= 0 ? 'pill-up' : twin5F < 0 && fut5C < 0 ? 'pill-down' : 'pill-forecast'}">
          ${twin5F >= 0 && fut5C >= 0 ? '동반 롱' : twin5F < 0 && fut5C < 0 ? '동반 숏' : '혼조/헤지'}
        </span>
      </div>
      <div class="kpi-value ${dirClass(twin5F)}" style="font-size:18px;">투톱 ${fmtEokSigned(twin5F)}</div>
      <div class="kpi-sub">
        <span class="mono ${dirClass(fut5C)}">선물 ${fmtSigned(fut5C)}계약</span>
        <span class="mono ${dirClass(inv5F)}">인버스 ${fmtEokSigned(inv5F)}</span>
      </div>
    </div>
  `;

  // 2) Section 2: Foreign & Inst Simultaneous Position Cross-Matrix
  const renderMatrixStockCard = (st) => {
    if (!st) return '';
    const m = st[winKey];
    const renderActor = (title, actorData) => {
      const cell = (lbl, valStr, stObj, rawVal) => {
        const cls = stObj.code === 'BUY' ? 'is-up'
          : stObj.code === 'SELL' ? 'is-down' : '';
        const tagCls = stObj.code === 'BUY' ? 'up'
          : stObj.code === 'SELL' ? 'down' : 'flat';
        const valCls = stObj.code === 'BUY' ? 'up'
          : stObj.code === 'SELL' ? 'down' : dirClass(rawVal);
        return `
          <div class="semi-pos-cell ${cls}">
            <div class="lbl">${lbl}</div>
            <div class="val ${valCls}">${valStr}</div>
            <div class="tag ${tagCls}">${esc(stObj.label)}</div>
          </div>
        `;
      };
      const futRaw = actorData.futContracts || actorData.futEok;
      const futValStr = actorData.futContracts === 0 && actorData.futEok
        ? fmtEokSigned(actorData.futEok)
        : `${fmtSigned(actorData.futContracts)}계약`;
      return `
        <div class="semi-actor-row">
          <div class="semi-actor-top">
            <strong style="font-size:13px;">${title}</strong>
            <span class="pill ${esc(actorData.regime.pill)}" style="font-size:11px;">${esc(actorData.regime.label)}</span>
          </div>
          <div class="semi-pos-grid-4">
            ${cell('본주 현물', fmtEokSigned(actorData.spotEok), actorData.spotState, actorData.spotEok)}
            ${cell('레버리지 ETF', fmtEokSigned(actorData.levEok), actorData.levState, actorData.levEok)}
            ${cell('인버스 ETF', fmtEokSigned(actorData.invEok), actorData.invState, actorData.invEok)}
            ${cell('지수 선물', futValStr, actorData.futState, futRaw)}
          </div>
          <div class="small muted" style="margin-top:6px;">${esc(actorData.regime.plainExplain)}</div>
        </div>
      `;
    };

    const ol = m?.oneLineSummary;
    const oneLineHtml = ol ? (() => {
      const empCls = ol.empiricalNextDayPct !== null && ol.empiricalNextDayPct !== undefined
        ? dirClass(ol.empiricalNextDayPct)
        : 'muted';
      const empTitle = ol.empiricalSampleDays > 0
        ? `최근 ${ol.empiricalWindowDays || 60}거래일 중 ${ol.empiricalBasis || '이 패턴'} ${ol.empiricalSampleDays}회 실측 평균`
        : '최근 60거래일 실측 기준';
      return `
        <div class="semi-oneline-box tone-${esc(ol.tone || 'neutral')}">
          <div class="semi-oneline-left">
            <span class="semi-oneline-tag">💬 ${esc(ol.tag)}</span>
            <span class="semi-oneline-text">${esc(ol.headline)}</span>
          </div>
          ${ol.empiricalNote ? `<span class="semi-oneline-empirical ${empCls}" title="${esc(empTitle)}">${esc(ol.empiricalNote)}${ol.empiricalSampleDays ? ` (${ol.empiricalSampleDays}회)` : ''}</span>` : ''}
        </div>
      `;
    })() : '';

    return `
      <div class="semi-matrix-stock-card">
        <div class="semi-matrix-head">
          <div>
            <strong style="font-size:15px;">${esc(st.name)}</strong>
            <span class="mono muted small"> ${esc(st.code)}</span>
            <span class="mono ${dirClass(st.changeRate)}" style="margin-left:8px; font-weight:700;">${esc(st.priceText)}원 (${fmtPct(st.changeRate)})</span>
          </div>
          <button class="btn btn-ghost btn-sm semi-open-deep-btn" data-code="${esc(st.code)}">심층분석 →</button>
        </div>
        ${oneLineHtml}
        ${renderActor('🌏 외국인 동시 포지션', m.foreign)}
        ${renderActor('🏛️ 기관 동시 포지션', m.inst)}
      </div>
    `;
  };

  $('#semiPositionMatrixBody').innerHTML = `${renderMatrixStockCard(sam)}${renderMatrixStockCard(hyn)}`;

  // 2B) Opposite Situation Empirical Comparison (When Selling Spot vs When Buying Spot)
  const actorKey = state.semiOppositeActor === 'inst' ? 'inst' : 'foreign';
  const actorKor = actorKey === 'inst' ? '기관' : '외국인';
  const renderOppositeCard = (st) => {
    const opp = st?.oppositeStats?.[actorKey];
    if (!opp) return '';
    const s = opp.whenSellingSpot;
    const b = opp.whenBuyingSpot;
    const pctStr = (v) => (v !== null && v !== undefined ? `${v}%` : '-');
    return `
      <div class="semi-opp-card">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <strong style="font-size:14px;">${esc(st.name)} · ${actorKor} 실측 포지션 패턴</strong>
          <span class="muted small">분석 표본 ${st.oppositeStats.totalAnalyzedDays}거래일</span>
        </div>
        <div class="semi-opp-grid">
          <div class="semi-opp-box sell-side">
            <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;" class="down">▼ 본주 순매도 시 (${s.daysCount}일 · 평균 ${fmtEokSigned(s.avgSpotEok)})</div>
            <div class="semi-opp-stat-line"><span class="muted">인버스 동시 매수 비율</span><strong class="mono"><span class="up">${pctStr(s.invBuyRatePct)}</span> (<span class="${dirClass(s.avgInvEok)}">${fmtEokSigned(s.avgInvEok)}</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">지수 선물 동시 숏 비율</span><strong class="mono"><span class="down">${pctStr(s.futShortRatePct)}</span> (<span class="${dirClass(s.avgFutContracts)}">${fmtSigned(s.avgFutContracts)}계약</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">레버리지 동시 매도 비율</span><strong class="mono"><span class="down">${pctStr(s.levSellRatePct)}</span> (<span class="${dirClass(s.avgLevEok)}">${fmtEokSigned(s.avgLevEok)}</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">${actorKey === 'foreign' ? '기관' : '외국인'} 동반 매도 비율</span><strong class="mono">${pctStr(s.peerSameDirRatePct)}</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">익일 본주 평균 등락</span><strong class="mono ${dirClass(s.avgNextDayReturnPct)}">${fmtPct(s.avgNextDayReturnPct)}</strong></div>
          </div>
          <div class="semi-opp-box buy-side">
            <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;" class="up">▲ 반대 상황: 본주 순매수 시 (${b.daysCount}일 · 평균 ${fmtEokSigned(b.avgSpotEok)})</div>
            <div class="semi-opp-stat-line"><span class="muted">레버리지 동시 매수 비율</span><strong class="mono"><span class="up">${pctStr(b.levBuyRatePct)}</span> (<span class="${dirClass(b.avgLevEok)}">${fmtEokSigned(b.avgLevEok)}</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">지수 선물 동시 롱 비율</span><strong class="mono"><span class="up">${pctStr(b.futLongRatePct)}</span> (<span class="${dirClass(b.avgFutContracts)}">${fmtSigned(b.avgFutContracts)}계약</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">인버스 동시 매도(청산) 비율</span><strong class="mono"><span class="down">${pctStr(b.invSellRatePct)}</span> (<span class="${dirClass(b.avgInvEok)}">${fmtEokSigned(b.avgInvEok)}</span>)</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">${actorKey === 'foreign' ? '기관' : '외국인'} 동반 매수 비율</span><strong class="mono">${pctStr(b.peerSameDirRatePct)}</strong></div>
            <div class="semi-opp-stat-line"><span class="muted">익일 본주 평균 등락</span><strong class="mono ${dirClass(b.avgNextDayReturnPct)}">${fmtPct(b.avgNextDayReturnPct)}</strong></div>
          </div>
        </div>
      </div>
    `;
  };

  $('#semiOppositeStatsBody').innerHTML = `${renderOppositeCard(sam)}${renderOppositeCard(hyn)}`;

  // 3) Section 3: Focus Stock Cycle Analysis & Buy/Sell Timing
  if (focus) renderSemiFocusStockSection(focus);

  // 4) Section 4: KOSPI Index Long/Short Composite Indicator
  renderSemiIndexLongShortSection(ls);

  // 5) Section 5: Related ETF Table & Daily Cross Log
  renderSemiEtfAndLogTables(data, focus);

  if ($('#semiDataNotesBox') && data.dataNotes?.length) {
    $('#semiDataNotesBox').innerHTML = `
      <div class="small muted" style="display:flex; flex-direction:column; gap:4px;">
        <strong style="color:var(--text);">ℹ️ 실측 데이터 산출 원칙 · 해석 유의사항</strong>
        ${data.dataNotes.map((n) => `<div>• ${esc(n)}</div>`).join('')}
      </div>
    `;
  }

  if (state.activeTab === 'semi-longshort') {
    setTimeout(() => renderSemiCharts(data), 45);
  }
}

function renderSemiFocusStockSection(st) {
  const cy = st.cycleAnalysis;
  if (!cy?.available) {
    $('#semiTimingBanner').innerHTML = `<div class="muted">${esc(cy?.reason || '사이클 분석 데이터 부족')}</div>`;
    $('#semiCycleMetricCards').innerHTML = '';
    $('#semiChecklistsGrid').innerHTML = '';
    $('#semiCycleHistoryBody').innerHTML = '';
    return;
  }

  const bm = cy.benchmarks;
  const cw = cy.currentWave;
  const tm = cy.timing;
  const pg = tm.priceGuide;
  const v = tm.verdict;

  const bannerCls = v.code === 'STRONG_BUY' || v.code === 'ACCUMULATE_BUY' ? 'is-buy'
    : v.code === 'STRONG_SELL' ? 'is-sell'
    : v.code === 'TAKE_PROFIT_PREP' ? 'is-warn' : '';

  $('#semiTimingBanner').className = `semi-timing-banner ${bannerCls}`;
  $('#semiTimingBanner').innerHTML = `
    <div style="flex:1; min-width:260px;">
      <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
        <span class="pill ${esc(v.pill)}" style="font-size:12px;">${esc(v.label)}</span>
        <span class="pill pill-fact" style="font-size:11px;">${esc(cw.phaseLabel)} (${cw.activeDaysCount}거래일째)</span>
        <span class="mono small muted">${esc(st.name)} 현재가 ${esc(st.priceText)}원 (${fmtPct(st.changeRate)})</span>
      </div>
      <div style="font-size:13.5px; font-weight:600; color:var(--text);">${esc(v.action)}</div>
    </div>
    <div class="semi-score-pills">
      <div class="semi-score-box">
        <div class="small muted">본주 매수 시점 점수</div>
        <div class="num-big up">${tm.buyScore}<span class="small muted">/100</span></div>
      </div>
      <div class="semi-score-box">
        <div class="small muted">본주 매도 시점 점수</div>
        <div class="num-big down">${tm.sellScore}<span class="small muted">/100</span></div>
      </div>
      <div class="semi-score-box">
        <div class="small muted">매도 선행 경보</div>
        <div class="num-big" style="color:${cw.preSellAlertPct >= 65 ? 'var(--forecast)' : 'var(--accent)'};">${cw.preSellAlertPct}%</div>
      </div>
    </div>
  `;

  const progBar = (label, curText, pct, color) => `
    <div class="semi-progress-row">
      <div class="semi-progress-meta">
        <span class="muted">${label}</span>
        <strong class="mono">${curText} (${pct}%)</strong>
      </div>
      <div class="semi-progress-track">
        <div class="semi-progress-fill" style="width:${Math.min(100, Math.max(0, pct))}%; background:${color};"></div>
      </div>
    </div>
  `;

  $('#semiCycleMetricCards').innerHTML = `
    <!-- Q1: Foreign Buy Amount & Rise from Bottom before Selling -->
    <div class="semi-q-card">
      <div class="semi-q-title">
        <span>① 얼마 매수하고 바닥에서 몇 % 오르면 매도 전환하나?</span>
        <span class="pill pill-up">매수→매도 실측 (${bm.buyCycleCount}회)</span>
      </div>
      <div class="small" style="color:var(--text);">
        과거 실측 평균 외국인은 <strong class="up mono">${fmtEokSigned(bm.avgForeignBuyBeforeSellEok)}</strong>${bm.avgForeignBuyBeforeSellManJu ? ` (약 ${fmtNum(bm.avgForeignBuyBeforeSellManJu)}만주)` : ''} 매집,
        바닥 저점 대비 <strong class="up mono">+${bm.avgRiseFromBottomBeforeSellPct}%</strong> 상승(평균 ${bm.avgBuyCycleDays}거래일) 구간에서 매도로 전환했습니다.
      </div>
      ${progBar('현재 바닥 대비 상승 진행률', `+${cw.riseFromBottomPct}% / 기준 +${bm.avgRiseFromBottomBeforeSellPct}%`, cw.buyPhaseRiseProgressPct, cw.buyPhaseRiseProgressPct >= 80 ? 'var(--up)' : 'var(--accent)')}
      ${progBar('현재 외국인 누적 매집 진행률', `${fmtEokSigned(Math.max(0, cw.activeCumForeignEok))} / 기준 ${fmtEokSigned(bm.avgForeignBuyBeforeSellEok)}`, cw.buyPhaseForeignProgressPct, cw.buyPhaseForeignProgressPct >= 80 ? 'var(--forecast)' : 'var(--fact)')}
    </div>

    <!-- Q2: Pre-Sell Inverse / Leverage / Index Futures Positions -->
    <div class="semi-q-card">
      <div class="semi-q-title">
        <span>② 매도 전환 직전(D-5~D-1) 인버스·레버리지·선물 포지션</span>
        <span class="pill ${cw.preSellAlertPct >= 65 ? 'pill-forecast' : 'pill-analysis'}">선행 경보 ${cw.preSellAlertPct}%</span>
      </div>
      <div class="small" style="color:var(--text);">
        본주 매도 돌입 직전 5일간 실측 평균:
        인버스 <strong class="${dirClass(bm.avgPreSellInvForeignEok)} mono">${fmtEokSigned(bm.avgPreSellInvForeignEok)}</strong> ·
        레버리지 <strong class="${dirClass(bm.avgPreSellLevForeignEok)} mono">${fmtEokSigned(bm.avgPreSellLevForeignEok)}</strong> ·
        지수선물 <strong class="${dirClass(bm.avgPreSellFutContracts)} mono">${bm.avgPreSellFutContracts !== null ? `${fmtSigned(bm.avgPreSellFutContracts)}계약` : '-'}</strong>
      </div>
      <div class="small muted" style="margin-top:6px;">
        현재 최근 5일 실측: 인버스 <strong class="mono ${dirClass(cw.recent5d.invForeignEok)}">${fmtEokSigned(cw.recent5d.invForeignEok)}</strong> ·
        레버리지 <strong class="mono ${dirClass(cw.recent5d.levForeignEok)}">${fmtEokSigned(cw.recent5d.levForeignEok)}</strong> ·
        선물 <strong class="mono ${dirClass(cw.recent5d.futForeignContracts)}">${fmtSigned(cw.recent5d.futForeignContracts)}계약</strong>
      </div>
      ${progBar('매도 전환 선행 파생 경보도', `선행 경보 지수`, cw.preSellAlertPct, cw.preSellAlertPct >= 65 ? 'var(--up)' : cw.preSellAlertPct >= 40 ? 'var(--forecast)' : 'var(--fact)')}
    </div>

    <!-- Q3: Foreign Sell Exhaustion Volume before Re-Buy -->
    <div class="semi-q-card">
      <div class="semi-q-title">
        <span>③ 외국인 본주 매도 물량이 얼마 나오면 다시 매수 들어가나?</span>
        <span class="pill pill-down">매도→재매수 실측 (${bm.sellCycleCount}회)</span>
      </div>
      <div class="small" style="color:var(--text);">
        과거 실측 평균 외국인 누적 매도 <strong class="down mono">-${fmtNum(bm.avgForeignSellBeforeBuyEok)}억</strong>${bm.avgForeignSellBeforeBuyManJu ? ` (약 ${fmtNum(bm.avgForeignSellBeforeBuyManJu)}만주)` : ''} 출회 ·
        고점 대비 <strong class="down mono">${bm.avgDrawdownBeforeBuyPct}%</strong> 조정(평균 ${bm.avgSellCycleDays}거래일) 후 매수로 전환했습니다.
      </div>
      <div class="small muted" style="margin-top:4px;">
        재매수 직전 5일 선행 평균: 지수선물 <strong class="mono ${dirClass(bm.avgPreBuyFutContracts)}">${bm.avgPreBuyFutContracts !== null ? `${fmtSigned(bm.avgPreBuyFutContracts)}계약` : '-'}</strong> · 인버스 <strong class="mono ${dirClass(bm.avgPreBuyInvForeignEok)}">${fmtEokSigned(bm.avgPreBuyInvForeignEok)}</strong>
      </div>
      ${progBar('현재 외국인 매도 물량 소진율 (높을수록 저점 매수 근접)', `${fmtNum(Math.max(0, -cw.activeCumForeignEok))}억 / 기준 ${fmtNum(bm.avgForeignSellBeforeBuyEok)}억`, cw.sellExhaustionForeignPct, cw.sellExhaustionForeignPct >= 75 ? 'var(--fact)' : 'var(--down)')}
      ${progBar('현재 고점 대비 조정 진행률', `${cw.drawdownFromPeakPct}% / 기준 ${bm.avgDrawdownBeforeBuyPct}%`, cw.sellExhaustionDrawdownPct, cw.sellExhaustionDrawdownPct >= 75 ? 'var(--fact)' : 'var(--accent)')}
    </div>

    <!-- Q4: Actionable Price Guide (Buy Zone / Sell Zone / Stop Loss) -->
    <div class="semi-q-card">
      <div class="semi-q-title">
        <span>④ ${esc(st.name)} 실측 사이클 기반 매수·매도 가격대 가이드</span>
        <span class="pill pill-fact">현재가 ${esc(st.priceText)}원</span>
      </div>
      <div class="small muted">최근 바닥 저점 ${fmtNum(cw.refBottomPrice)}원 · 최근 고점 ${fmtNum(cw.refPeakPrice)}원 · 20일선 ${fmtNum(pg.ma20)}원 · RSI(14) ${pg.rsi14 ?? '-'}</div>
      <div class="semi-price-guide-grid">
        <div class="semi-price-pill" style="border-top:2px solid var(--fact);">
          <div class="small muted">🟢 분할 매수 관심 구간</div>
          <div class="mono up" style="font-weight:700; font-size:13px; margin-top:3px;">${fmtNum(pg.buyZoneLow)} ~ ${fmtNum(pg.buyZoneHigh)}원</div>
          <div class="small muted" style="font-size:10.5px;">매도소진·지지 확인 시</div>
        </div>
        <div class="semi-price-pill" style="border-top:2px solid var(--forecast);">
          <div class="small muted">🟠 분할 매도(익절) 경계</div>
          <div class="mono" style="color:var(--forecast); font-weight:700; font-size:13px; margin-top:3px;">${fmtNum(pg.sellZoneLow)} ~ ${fmtNum(pg.sellZoneHigh)}원</div>
          <div class="small muted" style="font-size:10.5px;">평균 상승폭·선행숏 포착 시</div>
        </div>
        <div class="semi-price-pill" style="border-top:2px solid var(--down);">
          <div class="small muted">🛡️ 추세 훼손 리스크 기준</div>
          <div class="mono down" style="font-weight:700; font-size:13px; margin-top:3px;">${fmtNum(pg.stopLossPrice)}원 이탈</div>
          <div class="small muted" style="font-size:10.5px;">바닥 지지 붕괴 시 비중축소</div>
        </div>
      </div>
    </div>
  `;

  // Buy vs Sell 5-Point Checklists
  const renderChecks = (title, score, checks, accentCls) => `
    <div class="semi-checklist-card">
      <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
        <strong style="font-size:13.5px;">${title}</strong>
        <span class="mono ${accentCls}" style="font-weight:800; font-size:14px;">${score} / 100점</span>
      </div>
      ${checks.map((c) => {
        const icon = c.status === 'PASS' ? '✅' : c.status === 'WARN' ? '🟡' : '⬜';
        return `
          <div class="semi-check-item">
            <span class="semi-check-icon">${icon}</span>
            <div style="flex:1;">
              <div style="display:flex; justify-content:space-between; gap:8px; font-size:12.5px; font-weight:600;">
                <span>${esc(c.label)}</span>
                <span class="mono muted small">${c.points}/${c.maxPoints}</span>
              </div>
              <div class="small muted">${esc(c.detail)}</div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('#semiChecklistsGrid').innerHTML = `
    ${renderChecks(`🟢 ${st.name} 본주 매수 시점 5대 체크리스트`, tm.buyScore, tm.buyChecks, 'up')}
    ${renderChecks(`🔴 ${st.name} 본주 매도 시점 5대 체크리스트`, tm.sellScore, tm.sellChecks, 'down')}
  `;

  // Chart titles
  if ($('#semiCycleChartTitle')) {
    $('#semiCycleChartTitle').textContent = `📈 ${st.name} 주가 · 외국인 누적 순매수 · 매수(▲)/매도(▼) 전환 시점`;
  }
  if ($('#semiSyncChartTitle')) {
    $('#semiSyncChartTitle').textContent = `⚡ ${st.name} 본주 vs 인버스·레버리지 vs 지수선물 일별 싱크로 (최근 25일)`;
  }

  // Historical Cycle Table
  const cycles = cy.cycles || [];
  $('#semiCycleHistoryBody').innerHTML = cycles.length
    ? cycles.map((c) => {
        const isBuyLeg = c.type === 'BUY_TO_SELL';
        const priceMove = isBuyLeg
          ? `${fmtNum(c.troughPrice)} → ${fmtNum(c.peakPrice)} (<span class="up">+${c.riseFromBottomPct}%</span>)`
          : `${fmtNum(c.peakPrice)} → ${fmtNum(c.troughPrice)} (<span class="down">${c.drawdownFromPeakPct}%</span>)`;
        const fAmt = isBuyLeg ? fmtEokSigned(c.foreignNetBuyEok) : fmtEokSigned(-c.foreignNetSellEok);
        const fJu = isBuyLeg ? (c.foreignNetBuyManJu ? ` (${fmtNum(c.foreignNetBuyManJu)}만주)` : '') : (c.foreignNetSellManJu ? ` (-${fmtNum(c.foreignNetSellManJu)}만주)` : '');
        const preInv = isBuyLeg ? c.preSellInvForeignEok : c.preBuyInvForeignEok;
        const preLev = isBuyLeg ? c.preSellLevForeignEok : c.preBuyLevForeignEok;
        const preFut = isBuyLeg ? c.preSellFutForeignContracts : c.preBuyFutForeignContracts;
        return `
          <tr>
            <td><span class="pill ${isBuyLeg ? 'pill-up' : 'pill-down'}" style="font-size:10.5px;">${isBuyLeg ? '▲ 매수→매도전환' : '▼ 매도→재매수'}</span></td>
            <td class="mono small">${esc(c.startDate.slice(5))} ~ ${esc(c.endDate.slice(5))} (${c.tradingDays}일)</td>
            <td class="num mono small">${priceMove}</td>
            <td class="num mono ${isBuyLeg ? 'up' : 'down'}" style="font-weight:700;">${fAmt}<span class="muted small">${fJu}</span></td>
            <td class="num mono ${dirClass(c.instNetEok)}">${fmtEokSigned(c.instNetEok)}</td>
            <td class="num mono ${dirClass(preInv)}">${fmtEokSigned(preInv)}</td>
            <td class="num mono ${dirClass(preLev)}">${fmtEokSigned(preLev)}</td>
            <td class="num mono ${dirClass(preFut)}">${fmtSigned(preFut)}계약</td>
          </tr>
        `;
      }).join('')
    : `<tr><td colspan="8" class="empty-state">최근 기간 내 완료된 스윙 사이클 표본을 집계 중입니다.</td></tr>`;
}

function renderSemiIndexLongShortSection(ls) {
  if (!ls) return;
  const pill = $('#semiIndexLsPill');
  if (pill) {
    pill.className = `pill ${ls.band?.pill || 'pill'}`;
    pill.textContent = `${ls.band?.shortLabel || '-'} (${ls.compositeScore > 0 ? '+' : ''}${ls.compositeScore}점)`;
  }

  const needlePct = Math.max(2, Math.min(98, ((ls.compositeScore + 100) / 200) * 100));
  $('#semiIndexGaugeSection').innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
      <div>
        <div style="font-size:16px; font-weight:800;">${esc(ls.band?.label || '-')}</div>
        <div class="small muted" style="margin-top:2px;">권장 비중: <strong style="color:var(--text);">${esc(ls.band?.allocation || '-')}</strong></div>
      </div>
      <div class="mono ${dirClass(ls.compositeScore)}" style="font-size:28px; font-weight:800;">
        ${ls.compositeScore > 0 ? '+' : ''}${ls.compositeScore}<span class="small muted" style="font-size:13px;"> / ±100</span>
      </div>
    </div>
    <div class="semi-ls-bar-track">
      <div class="semi-ls-bar-center"></div>
      <div class="semi-ls-bar-needle" style="left:${needlePct}%;"></div>
    </div>
    <div class="semi-ls-scale">
      <span class="down">-100 강력 숏</span>
      <span class="down">-55 숏 진입</span>
      <span class="muted">-20</span>
      <span>0 중립</span>
      <span class="muted">+20</span>
      <span class="up">+55 롱 진입</span>
      <span class="up">+100 강력 롱</span>
    </div>
    <div class="grid-2" style="margin-top:12px;">
      <div class="semi-price-pill">
        <div class="small muted">🎯 지수 롱/숏 실전 대응 액션</div>
        <div class="small" style="color:var(--text); margin-top:4px; font-weight:600;">${esc(ls.band?.etfAction || '-')}</div>
      </div>
      <div class="semi-price-pill">
        <div class="small muted">⚠️ 포지션 전환 / 리스크 트리거</div>
        <div class="small" style="color:var(--text); margin-top:4px;">${esc(ls.band?.riskTrigger || '-')}</div>
      </div>
    </div>
  `;

  $('#semiIndexFactorsGrid').innerHTML = (ls.factors || []).map((f) => {
    const sigPill = f.signal === 'LONG' ? 'pill-up' : f.signal === 'SHORT' ? 'pill-down' : 'pill';
    const sigLabel = f.signal === 'LONG' ? '롱 우위' : f.signal === 'SHORT' ? '숏 우위' : '중립';
    return `
      <div class="semi-factor-card">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
          <strong style="font-size:12.5px;">${esc(f.name)}</strong>
          <span class="pill ${sigPill}" style="font-size:10px;">${sigLabel} (${f.weight}%)</span>
        </div>
        <div class="mono ${dirClass(f.score)}" style="font-size:17px; font-weight:800; margin-bottom:3px;">
          ${f.score > 0 ? '+' : ''}${f.score}점
        </div>
        <div class="small muted">${esc(f.metricText)}</div>
      </div>
    `;
  }).join('');

  $('#semiIndexPlaybookBody').innerHTML = (ls.playbook || []).map((p) => {
    const isActive = (p.zone === ls.band?.shortLabel)
      || (p.zone.includes('강력 롱') && ls.band?.code === 'STRONG_LONG')
      || (p.zone.includes('완만 롱') && ls.band?.code === 'MILD_LONG')
      || (p.zone.includes('중립') && ls.band?.code === 'NEUTRAL')
      || (p.zone.includes('숏 경계') && ls.band?.code === 'MILD_SHORT')
      || (p.zone.includes('강력 숏') && ls.band?.code === 'STRONG_SHORT');
    return `
      <div class="semi-price-pill" style="${isActive ? 'border-color:var(--accent); background:rgba(56,189,248,0.10);' : ''}">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:3px;">
          <strong class="${p.cls}" style="font-size:12.5px;">${isActive ? '▶ ' : ''}${esc(p.zone)} <span class="mono small muted">(${esc(p.range)})</span></strong>
          ${isActive ? '<span class="pill pill-analysis" style="font-size:10px;">현재 구간</span>' : ''}
        </div>
        <div class="small" style="color:var(--text-dim);">${esc(p.action)}</div>
      </div>
    `;
  }).join('');
}

function renderSemiEtfAndLogTables(data, focus) {
  const etfs = data.etfTable || [];
  $('#semiEtfTableBody').innerHTML = etfs.length
    ? etfs.map((e) => `
      <tr>
        <td><span class="pill ${e.side === 'LONG' ? 'pill-up' : 'pill-down'}" style="font-size:10px;">${e.side === 'LONG' ? '롱/레버' : '숏/인버'}</span></td>
        <td>
          <div style="font-weight:600; font-size:12.5px;">${esc(e.name)}</div>
          <div class="mono muted" style="font-size:10.5px;">${esc(e.code)} · ${esc(e.role)}</div>
        </td>
        <td class="num mono small">${esc(e.priceText)}<div class="${dirClass(e.changeRate)}">${fmtPct(e.changeRate)}</div></td>
        <td class="num mono ${dirClass(e.foreign1dEok)}">${fmtEokSigned(e.foreign1dEok)}</td>
        <td class="num mono ${dirClass(e.foreign5dEok)}" style="font-weight:700;">${fmtEokSigned(e.foreign5dEok)}</td>
        <td class="num mono ${dirClass(e.inst5dEok)}">${fmtEokSigned(e.inst5dEok)}</td>
        <td class="num mono ${dirClass(e.indiv5dEok)}">${fmtEokSigned(e.indiv5dEok)}</td>
      </tr>
    `).join('')
    : `<tr><td colspan="7" class="empty-state">연동 ETF 수급 데이터를 불러오는 중입니다.</td></tr>`;

  if ($('#semiDailyLogTitle') && focus) {
    $('#semiDailyLogTitle').textContent = `📋 ${focus.name} 최근 일별 본주 · 인버스 · 레버리지 · 지수선물 크로스 로그`;
  }
  const logs = focus?.recentLogDesc || [];
  $('#semiDailyLogBody').innerHTML = logs.length
    ? logs.map((r) => `
      <tr>
        <td class="mono small">${esc(r.date.slice(5))}</td>
        <td class="num mono small">${fmtNum(r.close)}</td>
        <td class="num mono ${dirClass(r.spotForeignEok)}" style="font-weight:700;">${fmtEokSigned(r.spotForeignEok)}</td>
        <td class="num mono ${dirClass(r.spotInstEok)}">${fmtEokSigned(r.spotInstEok)}</td>
        <td class="num mono ${dirClass(r.invForeignEok)}">${fmtEokSigned(r.invForeignEok)}</td>
        <td class="num mono ${dirClass(r.levForeignEok)}">${fmtEokSigned(r.levForeignEok)}</td>
        <td class="num mono ${dirClass(r.futForeignContracts)}">${fmtSigned(r.futForeignContracts)}</td>
        <td><span class="pill" style="font-size:10px;">${esc(r.foreignRegime)}</span></td>
      </tr>
    `).join('')
    : `<tr><td colspan="8" class="empty-state">일별 크로스 로그 데이터가 없습니다.</td></tr>`;
}

// ---------- 3 Custom DPR-Scaled Canvas Charts ----------
function renderSemiCharts(data) {
  if (!data?.ok) return;
  const focus = state.semiFocusStock === 'hynix' ? data.stocks?.hynix : data.stocks?.samsung;
  drawSemiCycleCanvas($('#semiCycleCanvas'), focus);
  drawSemiSyncCanvas($('#semiSyncCanvas'), focus);
  drawSemiIndexLsCanvas($('#semiIndexLsCanvas'), data.indexLongShort);
}

function setupHiDpiCanvas(canvas, minH = 250) {
  if (!canvas) return null;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.parentElement.getBoundingClientRect();
  const W = Math.max(300, rect.width);
  const H = Math.max(minH, rect.height);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  return { ctx, W, H };
}

function drawSemiCycleCanvas(canvas, stock) {
  const env = setupHiDpiCanvas(canvas, 250);
  if (!env) return;
  const { ctx, W, H } = env;
  const series = stock?.chartSeries || [];
  if (series.length < 3) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('주가 및 외국인 누적 수급 시계열 데이터가 부족합니다.', W / 2, H / 2);
    return;
  }

  const padL = 62, padR = 56, padT = 26, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xOf = (i) => padL + (i / Math.max(1, series.length - 1)) * plotW;

  const prices = series.map((s) => s.close);
  const minP = Math.min(...prices) * 0.985;
  const maxP = Math.max(...prices) * 1.015;
  const yPrice = (p) => padT + plotH - ((p - minP) / Math.max(1, maxP - minP)) * plotH;

  const cumVals = series.map((s) => s.cumForeignEok || 0);
  const minC = Math.min(...cumVals);
  const maxC = Math.max(...cumVals);
  const cSpan = Math.max(100, maxC - minC);
  const yCum = (c) => padT + plotH - ((c - minC) / cSpan) * plotH;

  const maxDailyAbs = Math.max(200, ...series.map((s) => Math.abs(s.spotForeignEok || 0)));

  // Grid & Left Price Labels
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  for (let k = 0; k <= 4; k++) {
    const y = padT + (k / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    const pVal = Math.round(maxP - (k / 4) * (maxP - minP));
    ctx.textAlign = 'right';
    ctx.fillText(pVal.toLocaleString('ko-KR'), padL - 6, y + 3);
    const cVal = Math.round(maxC - (k / 4) * cSpan);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${cVal >= 0 ? '+' : ''}${Math.abs(cVal) >= 10000 ? `${(cVal / 10000).toFixed(1)}조` : `${cVal}억`}`, W - padR + 5, y + 3);
    ctx.fillStyle = '#94a3b8';
  }

  // Daily Foreign Flow subtle bars at bottom 28%
  const barBaseY = padT + plotH * 0.86;
  const barW = Math.max(2, Math.min(7, (plotW / series.length) * 0.55));
  for (let i = 0; i < series.length; i++) {
    const v = series[i].spotForeignEok || 0;
    const h = (Math.abs(v) / maxDailyAbs) * (plotH * 0.16);
    ctx.fillStyle = v >= 0 ? 'rgba(240, 68, 82, 0.35)' : 'rgba(49, 130, 246, 0.35)';
    ctx.fillRect(xOf(i) - barW / 2, v >= 0 ? barBaseY - h : barBaseY, barW, h);
  }

  // Cumulative Foreign Flow Line (Cyan)
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  series.forEach((s, i) => {
    const x = xOf(i), y = yCum(s.cumForeignEok || 0);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Stock Price Line (Crisp White)
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  series.forEach((s, i) => {
    const x = xOf(i), y = yPrice(s.close);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Actual Detected Buy-Turn (▲) and Sell-Turn (▼) Markers on Price Line
  const markers = stock?.cycleAnalysis?.markers || [];
  for (const m of markers) {
    if (m.index < 0 || m.index >= series.length) continue;
    const mx = xOf(m.index);
    const my = yPrice(series[m.index].close);
    const isBuy = m.type === 'BUY_TURN';
    ctx.fillStyle = isBuy ? '#f04452' : '#3182f6';
    ctx.beginPath();
    if (isBuy) {
      ctx.moveTo(mx, my + 4);
      ctx.lineTo(mx - 6, my + 14);
      ctx.lineTo(mx + 6, my + 14);
    } else {
      ctx.moveTo(mx, my - 4);
      ctx.lineTo(mx - 6, my - 14);
      ctx.lineTo(mx + 6, my - 14);
    }
    ctx.closePath();
    ctx.fill();

    ctx.font = 'bold 10px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(isBuy ? '매수전환' : '매도전환', mx, isBuy ? my + 24 : my - 17);
  }

  // X Axis labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(series.length / 6));
  for (let i = 0; i < series.length; i += step) {
    ctx.fillText(series[i].label, xOf(i), H - 8);
  }
  ctx.fillText(series[series.length - 1].label, xOf(series.length - 1), H - 8);

  // Legend
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f8fafc'; ctx.fillText('━ 주가(좌)', padL, 14);
  ctx.fillStyle = '#38bdf8'; ctx.fillText('━ 외인누적(우)', padL + 72, 14);
  ctx.fillStyle = '#f04452'; ctx.fillText('▲매수전환', padL + 168, 14);
  ctx.fillStyle = '#3182f6'; ctx.fillText('▼매도전환', padL + 234, 14);
}

function drawSemiSyncCanvas(canvas, stock) {
  const env = setupHiDpiCanvas(canvas, 250);
  if (!env) return;
  const { ctx, W, H } = env;
  const series = (stock?.chartSeries || []).slice(-25);
  if (series.length < 3) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('일별 포지션 싱크로 데이터가 부족합니다.', W / 2, H / 2);
    return;
  }

  const padL = 56, padR = 52, padT = 26, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xOf = (i) => padL + ((i + 0.5) / series.length) * plotW;

  const maxSpot = Math.max(300, ...series.map((s) => Math.abs(s.spotForeignEok || 0))) * 1.15;
  const maxFut = Math.max(1000, ...series.map((s) => Math.abs(s.futForeignContracts || 0))) * 1.15;
  const netInvBear = series.map((s) => (s.invForeignEok || 0) - (s.levForeignEok || 0));
  const maxDeriv = Math.max(50, ...netInvBear.map((v) => Math.abs(v))) * 1.2;

  const ySpot = (v) => padT + plotH / 2 - (v / maxSpot) * (plotH / 2);
  const yFut = (v) => padT + plotH / 2 - (v / maxFut) * (plotH / 2);
  const yDeriv = (v) => padT + plotH / 2 - (v / maxDeriv) * (plotH / 2);
  const yZero = padT + plotH / 2;

  // Grid + Zero line
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  for (const frac of [-1, -0.5, 0, 0.5, 1]) {
    const y = ySpot(maxSpot * frac);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${frac > 0 ? '+' : ''}${Math.round(maxSpot * frac)}억`, padL - 5, y + 3);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#f59e0b';
    ctx.fillText(`${frac > 0 ? '+' : ''}${Math.round(maxFut * frac)}`, W - padR + 4, y + 3);
    ctx.fillStyle = '#94a3b8';
  }
  ctx.strokeStyle = 'rgba(148,163,184,0.38)';
  ctx.beginPath(); ctx.moveTo(padL, yZero); ctx.lineTo(W - padR, yZero); ctx.stroke();

  // Spot Foreign Bars
  const barW = Math.max(4, Math.min(12, (plotW / series.length) * 0.52));
  series.forEach((s, i) => {
    const v = s.spotForeignEok || 0;
    const y = ySpot(v);
    ctx.fillStyle = v >= 0 ? 'rgba(240, 68, 82, 0.72)' : 'rgba(49, 130, 246, 0.72)';
    ctx.fillRect(xOf(i) - barW / 2, Math.min(y, yZero), barW, Math.max(1.5, Math.abs(y - yZero)));
  });

  // Futures Contracts Line (Gold)
  ctx.strokeStyle = '#f59e0b';
  ctx.lineWidth = 2;
  ctx.beginPath();
  series.forEach((s, i) => {
    const x = xOf(i), y = yFut(s.futForeignContracts || 0);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();

  // Inverse - Leverage Net Bearish Line (Purple Dashed)
  ctx.save();
  ctx.strokeStyle = '#c084fc';
  ctx.lineWidth = 1.8;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  netInvBear.forEach((v, i) => {
    const x = xOf(i), y = yDeriv(v);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  });
  ctx.stroke();
  ctx.restore();

  // X Labels
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(series.length / 5));
  for (let i = 0; i < series.length; i += step) ctx.fillText(series[i].label, xOf(i), H - 8);
  ctx.fillText(series[series.length - 1].label, xOf(series.length - 1), H - 8);

  // Legend
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f04452'; ctx.fillText('■ 본주외인(좌)', padL, 14);
  ctx.fillStyle = '#f59e0b'; ctx.fillText('━ 지수선물(우)', padL + 92, 14);
  ctx.fillStyle = '#c084fc'; ctx.fillText('╌ 인버스-레버리지', padL + 186, 14);
}

function drawSemiIndexLsCanvas(canvas, indexLs) {
  const env = setupHiDpiCanvas(canvas, 240);
  if (!env) return;
  const { ctx, W, H } = env;
  const series = indexLs?.historySeries || [];
  if (series.length < 3) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('지수 롱/숏 지표 히스토리 데이터가 부족합니다.', W / 2, H / 2);
    return;
  }

  const padL = 48, padR = 50, padT = 26, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xOf = (i) => padL + ((i + 0.5) / series.length) * plotW;
  const yScore = (s) => padT + plotH / 2 - (s / 100) * (plotH / 2);
  const yZero = yScore(0);

  const kpiVals = series.map((s) => s.kpi200Close).filter((v) => typeof v === 'number');
  const minK = kpiVals.length ? Math.min(...kpiVals) * 0.992 : 300;
  const maxK = kpiVals.length ? Math.max(...kpiVals) * 1.008 : 400;
  const yKpi = (v) => padT + plotH - ((v - minK) / Math.max(1, maxK - minK)) * plotH;

  // Threshold Bands (+55 / +20 / 0 / -20 / -55)
  ctx.strokeStyle = 'rgba(148,163,184,0.12)';
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  for (const lvl of [100, 55, 20, 0, -20, -55, -100]) {
    const y = yScore(lvl);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(W - padR, y);
    ctx.stroke();
    if ([100, 55, 0, -55, -100].includes(lvl)) {
      ctx.textAlign = 'right';
      ctx.fillText(`${lvl > 0 ? '+' : ''}${lvl}`, padL - 5, y + 3);
    }
  }
  ctx.strokeStyle = 'rgba(148,163,184,0.4)';
  ctx.beginPath(); ctx.moveTo(padL, yZero); ctx.lineTo(W - padR, yZero); ctx.stroke();

  // Right KOSPI200 labels
  if (kpiVals.length) {
    ctx.fillStyle = '#f59e0b';
    ctx.textAlign = 'left';
    ctx.fillText(maxK.toFixed(1), W - padR + 4, padT + 4);
    ctx.fillText(((maxK + minK) / 2).toFixed(1), W - padR + 4, yZero + 3);
    ctx.fillText(minK.toFixed(1), W - padR + 4, padT + plotH);
  }

  // Long/Short Score Bars
  const barW = Math.max(4, Math.min(13, (plotW / series.length) * 0.56));
  series.forEach((s, i) => {
    const y = yScore(s.score);
    ctx.fillStyle = s.score >= 20 ? 'rgba(240, 68, 82, 0.80)'
      : s.score <= -20 ? 'rgba(49, 130, 246, 0.80)'
      : 'rgba(148, 163, 184, 0.45)';
    ctx.fillRect(xOf(i) - barW / 2, Math.min(y, yZero), barW, Math.max(2, Math.abs(y - yZero)));
  });

  // KOSPI200 Index Overlay Line
  if (kpiVals.length >= 2) {
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    let started = false;
    series.forEach((s, i) => {
      if (typeof s.kpi200Close !== 'number') return;
      const x = xOf(i), y = yKpi(s.kpi200Close);
      if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  // X Axis
  ctx.fillStyle = '#94a3b8';
  ctx.font = '10px JetBrains Mono, monospace';
  ctx.textAlign = 'center';
  const step = Math.max(1, Math.floor(series.length / 5));
  for (let i = 0; i < series.length; i += step) ctx.fillText(series[i].label, xOf(i), H - 8);
  ctx.fillText(series[series.length - 1].label, xOf(series.length - 1), H - 8);

  // Legend
  ctx.font = '11px Noto Sans KR, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f04452'; ctx.fillText('■ 롱(+)', padL, 14);
  ctx.fillStyle = '#3182f6'; ctx.fillText('■ 숏(-)', padL + 52, 14);
  ctx.fillStyle = '#f59e0b'; ctx.fillText('━ 코스피200 지수(우)', padL + 106, 14);
}

// =========================================================================
// NEW MODULE D: STOCK MARKET CORE CALENDAR (중요 일정만 엄선)
// =========================================================================
async function loadCalendar(year = state.calYear, month = state.calMonth) {
  const grid = $('#calendarGrid');
  if (grid) grid.innerHTML = `<div class="loading-box" style="grid-column:1/-1"><div class="spinner"></div>주식 핵심 일정 캘린더 불러오는 중...</div>`;
  try {
    const qs = year && month ? `?year=${year}&month=${month}` : '';
    const data = await apiGet(`/api/calendar${qs}`);
    state.calendarData = data;
    state.calYear = data.year;
    state.calMonth = data.month;
    if (!state.calSelectedDate || !state.calSelectedDate.startsWith(`${data.year}-${String(data.month).padStart(2, '0')}`)) {
      state.calSelectedDate = data.todayKst.startsWith(`${data.year}-${String(data.month).padStart(2, '0')}`)
        ? data.todayKst
        : (data.events[0]?.date || `${data.year}-${String(data.month).padStart(2, '0')}-01`);
    }
    renderCalendar(data);
  } catch (e) {
    if (grid) grid.innerHTML = `<div class="up" style="grid-column:1/-1; padding:16px;">캘린더 조회 실패: ${esc(e.message)}</div>`;
  }
}

function getFilteredCalendarEvents(events) {
  const f = state.calFilter;
  if (f === 'ALL') return events;
  if (f === 'CRITICAL') return events.filter((e) => e.importance === 'CRITICAL');
  if (f === 'earnings') return events.filter((e) => e.category === 'earnings' || e.category === 'market');
  return events.filter((e) => e.category === f);
}

function renderCalendar(data) {
  $('#calMonthLabel').textContent = `${data.year}년 ${String(data.month).padStart(2, '0')}월`;
  const filtered = getFilteredCalendarEvents(data.events || []);

  const byDate = new Map();
  for (const ev of filtered) {
    if (!byDate.has(ev.date)) byDate.set(ev.date, []);
    byDate.get(ev.date).push(ev);
  }

  const cells = [];
  for (let i = 0; i < data.firstWeekday; i++) {
    cells.push(`<div class="cal-cell empty"></div>`);
  }
  for (let d = 1; d <= data.daysInMonth; d++) {
    const dateStr = `${data.year}-${String(data.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const dow = (data.firstWeekday + d - 1) % 7;
    const dayEvs = byDate.get(dateStr) || [];
    const isToday = dateStr === data.todayKst;
    const isSelected = dateStr === state.calSelectedDate;
    cells.push(`
      <div class="cal-cell ${isToday ? 'today' : ''} ${isSelected ? 'selected' : ''}" data-cal-date="${dateStr}">
        <div class="cal-day-num ${dow === 0 ? 'sun' : dow === 6 ? 'sat' : ''}">
          <span>${d}</span>
          ${isToday ? `<span class="pill pill-fact" style="font-size:9.5px; padding:1px 5px;">오늘</span>` : ''}
        </div>
        ${dayEvs.slice(0, 3).map((ev) => `
          <div class="cal-ev-chip ${esc(ev.importance)}" title="${esc(ev.title)}">${esc(ev.title)}</div>
        `).join('')}
        ${dayEvs.length > 3 ? `<div class="small muted" style="font-size:10px;">+${dayEvs.length - 3}건 더보기</div>` : ''}
      </div>
    `);
  }
  $('#calendarGrid').innerHTML = cells.join('');

  renderCalendarDayDetail(state.calSelectedDate);

  // Upcoming TOP Highlights
  const upcoming = getFilteredCalendarEvents(data.upcomingTop || []);
  $('#calUpcomingList').innerHTML = upcoming.length
    ? upcoming.map((ev) => `
      <div class="cal-event-card ${esc(ev.importance)}" style="cursor:pointer;" data-jump-date="${esc(ev.date)}">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:4px;">
          <span class="pill ${ev.importance === 'CRITICAL' ? 'pill-up' : 'pill-analysis'}">${esc(ev.dDayLabel)}</span>
          <span class="mono small muted">${esc(ev.date)} · ${esc(ev.time)}</span>
        </div>
        <div style="font-weight:700; font-size:13px;">${esc(ev.title)}</div>
        <div class="small muted" style="margin-top:3px;">${esc(ev.impact)}</div>
      </div>
    `).join('')
    : `<div class="small muted">다가오는 해당 카테고리 중요 일정이 없습니다.</div>`;
}

function renderCalendarDayDetail(dateStr) {
  const data = state.calendarData;
  if (!data) return;
  state.calSelectedDate = dateStr;
  $$('#calendarGrid .cal-cell').forEach((c) => c.classList.toggle('selected', c.dataset.calDate === dateStr));

  $('#calSelectedDateTitle').textContent = `📌 ${dateStr} 핵심 일정`;
  const dayEvents = (data.events || []).filter((e) => e.date === dateStr);
  if (!dayEvents.length) {
    $('#calDayDetailBody').innerHTML = `<div class="small muted">선택한 날짜(${esc(dateStr)})에는 등록된 최상·상급 핵심 일정이 없습니다. 중요 일정이 표시된 날짜를 클릭해 보세요.</div>`;
    return;
  }

  $('#calDayDetailBody').innerHTML = dayEvents.map((ev) => `
    <div class="cal-event-card ${esc(ev.importance)}">
      <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:5px;">
        <span class="pill ${ev.importance === 'CRITICAL' ? 'pill-up' : 'pill-analysis'}">
          ${ev.importance === 'CRITICAL' ? '🔥 최상 (필수)' : '⭐ 중요'}
        </span>
        <span class="mono small muted">${esc(ev.time)} (${esc(ev.dDayLabel)})</span>
      </div>
      <div style="font-weight:700; font-size:13.5px; margin-bottom:5px;">${esc(ev.title)}</div>
      <div class="small" style="color:var(--text); margin-bottom:6px;"><strong>핵심 영향:</strong> ${esc(ev.impact)}</div>
      <div class="sector-tags">
        ${(ev.sectors || []).map((s) => `<button type="button" class="sector-tag sector-pill-btn" onclick="window.__openSector('${esc(s)}')">#${esc(s)}</button>`).join('')}
      </div>
    </div>
  `).join('');
}

// ---------- Event Listeners & Init ----------
window.__openStock = openStockAnalyzer;
window.__goTab = switchTab;
window.__openSector = (name) => openSectorStocks(name, { recordHistory: true, scroll: true });
window.__openMorningTheme = (no, name, rank) => openMorningThemeAllStocks(no, name, rank);
window.__selectEtf = (code) => loadEtfConstituents(code, true);
window.__openForeignStock = (code) => {
  switchTab('foreign-buy');
  if (state.foreignBuyData) showForeignDetail(code, true);
};

function bindEvents() {
  $$('.nav-item').forEach((btn) => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
  $$('[data-go]').forEach((el) => el.addEventListener('click', () => switchTab(el.dataset.go)));
  $('#menuToggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));

  // Back / Forward Direction Keys (Buttons + Alt+ArrowLeft / Alt+ArrowRight)
  $('#navBackBtn')?.addEventListener('click', goHistoryBack);
  $('#navForwardBtn')?.addEventListener('click', goHistoryForward);
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.altKey && e.key === 'ArrowLeft') {
      e.preventDefault();
      goHistoryBack();
    } else if (e.altKey && e.key === 'ArrowRight') {
      e.preventDefault();
      goHistoryForward();
    }
  });
  updateHistoryButtons();

  // Clickable sector pills in Overview ([2] 강세 예상 업종 / 바이오 등)
  $('#overviewOutlookBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.sector-pill-btn[data-sector]');
    if (!btn) return;
    openSectorStocks(btn.dataset.sector, { recordHistory: true, scroll: true });
  });

  // Morning Watch Controls
  $('#morningRefreshBtn')?.addEventListener('click', () => loadMorningWatch(false));
  $('#morningThemesAtGlance')?.addEventListener('click', (e) => {
    const box = e.target.closest('.morning-theme-box[data-morning-theme-no]');
    if (!box) return;
    openMorningThemeAllStocks(box.dataset.morningThemeNo, box.dataset.morningThemeName, box.dataset.morningThemeRank);
  });
  $('#morningFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-morning-filter]');
    if (!btn) return;
    $$('#morningFilterBar [data-morning-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.morningFilter = btn.dataset.morningFilter;
    renderMorningStocksTable();
  });

  // Pullback Monitor Controls
  $('#pullbackRefreshBtn')?.addEventListener('click', loadPullbackWatch);
  $('#pullbackFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pb-filter]');
    if (!btn) return;
    $$('#pullbackFilterBar [data-pb-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.pullbackFilter = btn.dataset.pbFilter;
    renderPullbackTable();
  });
  $('#pullbackTableBody')?.addEventListener('click', (e) => {
    const deepBtn = e.target.closest('.deep-go-btn');
    if (deepBtn) {
      e.stopPropagation();
      openStockAnalyzer(deepBtn.dataset.code);
      return;
    }
    const row = e.target.closest('.pullback-row[data-pb-code]');
    if (row) showPullbackDetail(row.dataset.pbCode, true);
  });
  $('#addPullbackForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('#addPullbackInput');
    const code = inp.value.trim();
    if (!code) return;
    try {
      const res = await apiPost('/api/pullback-watch/add', { code });
      inp.value = '';
      showToast(`${res.added?.name || code} 종목이 상한가 눌림목 감시에 추가되었습니다.`);
      loadPullbackWatch();
    } catch (err) {
      showToast(`추가 실패: ${err.message}`);
    }
  });

  // Foreigner Options Position Controls
  $('#optionsRefreshBtn')?.addEventListener('click', () => loadOptionsPosition(false));
  $('#optionsChartModeBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-opt-mode]');
    if (!btn) return;
    $$('#optionsChartModeBar [data-opt-mode]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.optionsChartMode = btn.dataset.optMode;
    if (state.optionsData) renderOptionsCharts(state.optionsData);
  });

  // Stock Core Calendar Controls
  $('#calPrevBtn')?.addEventListener('click', () => {
    let y = state.calYear || new Date().getFullYear();
    let m = (state.calMonth || (new Date().getMonth() + 1)) - 1;
    if (m < 1) { m = 12; y -= 1; }
    loadCalendar(y, m);
  });
  $('#calNextBtn')?.addEventListener('click', () => {
    let y = state.calYear || new Date().getFullYear();
    let m = (state.calMonth || (new Date().getMonth() + 1)) + 1;
    if (m > 12) { m = 1; y += 1; }
    loadCalendar(y, m);
  });
  $('#calTodayBtn')?.addEventListener('click', () => {
    state.calYear = null;
    state.calMonth = null;
    state.calSelectedDate = null;
    loadCalendar();
  });
  $('#calFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-cal-filter]');
    if (!btn) return;
    $$('#calFilterBar [data-cal-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.calFilter = btn.dataset.calFilter;
    if (state.calendarData) renderCalendar(state.calendarData);
  });
  $('#calendarGrid')?.addEventListener('click', (e) => {
    const cell = e.target.closest('.cal-cell[data-cal-date]');
    if (cell) renderCalendarDayDetail(cell.dataset.calDate);
  });
  $('#calUpcomingList')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-jump-date]');
    if (!card) return;
    const dt = card.dataset.jumpDate;
    const [yy, mm] = dt.split('-').map(Number);
    state.calSelectedDate = dt;
    if (yy !== state.calYear || mm !== state.calMonth) {
      loadCalendar(yy, mm);
    } else {
      renderCalendarDayDetail(dt);
    }
  });

  $('#refreshAllBtn').addEventListener('click', async () => {
    showToast('현재 화면의 실시간 데이터를 새로 불러오는 중...');
    await apiPost('/api/refresh');
    state.lastLoadedAt = {};
    state.chartCandlesCache = {};
    await refreshActiveTab(false);
    await loadHealthAndConfig();
    showToast('최신 실시간 데이터로 갱신되었습니다.');
  });

  $('#globalAutoRefreshToggle')?.addEventListener('change', (e) => {
    state.autoRefreshEnabled = e.target.checked;
    updateAutoRefreshBadge();
    if (state.autoRefreshEnabled) {
      startAutoRefreshTimer(state.autoRefreshSec);
      showToast(`실시간 자동 갱신 활성화 (${state.autoRefreshSec}초 주기)`);
    } else {
      if (state.autoRefreshTimer) {
        clearInterval(state.autoRefreshTimer);
        state.autoRefreshTimer = null;
      }
      showToast('실시간 자동 갱신이 일시 정지되었습니다.');
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.autoRefreshEnabled && isTabStale(state.activeTab === 'overview' ? 'global' : state.activeTab, 20_000)) {
      refreshActiveTab(true);
    }
  });

  // Engine 4: Export Sector Filter & YoY/QoQ Growth Filter
  $('#growingSectorsGrid')?.addEventListener('click', (e) => {
    const card = e.target.closest('.sector-growth-card[data-export-sector]');
    if (!card) return;
    const secId = card.dataset.exportSector;
    state.exportSectorFilter = state.exportSectorFilter === secId ? 'ALL' : secId;
    renderGrowingSectors(state.exportGrowthData?.growingSectors || []);
    renderYoYQoQTable();
  });

  $('#resetExportSectorFilterBtn')?.addEventListener('click', () => {
    state.exportSectorFilter = 'ALL';
    renderGrowingSectors(state.exportGrowthData?.growingSectors || []);
    renderYoYQoQTable();
  });

  $('#yoyQoqFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-growth-filter]');
    if (!btn) return;
    $$('#yoyQoqFilterBar [data-growth-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.growthFilter = btn.dataset.growthFilter;
    renderYoYQoQTable();
  });

  $('#yoyQoqTableBody')?.addEventListener('click', (e) => {
    const deepBtn = e.target.closest('.deep-go-btn');
    if (deepBtn) {
      e.stopPropagation();
      openStockAnalyzer(deepBtn.dataset.code);
      return;
    }
    const row = e.target.closest('.growth-row[data-growth-code]');
    if (row) showExportGrowthDetail(row.dataset.growthCode, true);
  });

  // Engine 5: Foreign Net-Buy Filter & Detail Selection
  $('#foreignFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-foreign-filter]');
    if (!btn) return;
    $$('#foreignFilterBar [data-foreign-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.foreignFilter = btn.dataset.foreignFilter;
    renderForeignBuyTable();
  });

  $('#foreignTableBody')?.addEventListener('click', (e) => {
    const deepBtn = e.target.closest('.deep-go-btn');
    if (deepBtn) {
      e.stopPropagation();
      openStockAnalyzer(deepBtn.dataset.code);
      return;
    }
    const row = e.target.closest('.foreign-row[data-foreign-code]');
    if (row) showForeignDetail(row.dataset.foreignCode, true);
  });

  // ETF tab controls
  $('#etfSortBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-etf-sort]');
    if (!btn) return;
    $$('#etfSortBar [data-etf-sort]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.etfSort = btn.dataset.etfSort;
    renderEtfTable();
  });

  bindDailyObservationEvents();

  $('#etfCategoryBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-etf-cat]');
    if (!btn) return;
    $$('#etfCategoryBar [data-etf-cat]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.etfCategory = btn.dataset.etfCat;
    renderEtfTable();
  });

  $('#etfSearchInput')?.addEventListener('input', (e) => {
    state.etfQuery = e.target.value;
    renderEtfTable();
  });

  $('#etfMinValueToggle')?.addEventListener('change', (e) => {
    state.etfMinVal = e.target.checked;
    renderEtfTable();
  });

  $('#etfLimitSelect')?.addEventListener('change', (e) => {
    state.etfLimit = Number(e.target.value) || 50;
    renderEtfTable();
  });

  $('#etfTableBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.etf-view-const-btn');
    const row = e.target.closest('.etf-row[data-etf-code]');
    const code = btn?.dataset.etfCode || row?.dataset.etfCode;
    if (code) loadEtfConstituents(code, true);
  });

  // Surge grade filter
  $$('#tab-surge20 [data-grade]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('#tab-surge20 [data-grade]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.surgeFilter = btn.dataset.grade;
      if (state.surgeData) renderSurge20(state.surgeData);
    });
  });

  $('#surgeTableBody').addEventListener('click', (e) => {
    const deepBtn = e.target.closest('.deep-go-btn');
    if (deepBtn) {
      e.stopPropagation();
      openStockAnalyzer(deepBtn.dataset.code);
      return;
    }
    const row = e.target.closest('.surge-row');
    if (row) showSurgeDetail(row.dataset.code);
  });

  // Theme click
  $('#coreThemesGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.theme-card');
    if (!card) return;
    $$('.theme-card').forEach((c) => c.classList.remove('active'));
    card.classList.add('active');
    loadThemeStocks(card.dataset.themeno, card.dataset.themename);
  });

  // Feed filter
  $$('#tab-premarket [data-feed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $$('#tab-premarket [data-feed]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.feedFilter = btn.dataset.feed;
      renderLiveFeed();
    });
  });

  // Quick stock buttons
  $$('.quick-stock-pills [data-stock]').forEach((btn) => {
    btn.addEventListener('click', () => loadDeepStock(btn.dataset.stock));
  });

  // After-Market (15:30~20:00) +5% Surge tab controls
  $('#afterMarketFilterBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-am-filter]');
    if (!btn) return;
    $$('#afterMarketFilterBar [data-am-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.aftermarketFilter = btn.dataset.amFilter;
    renderAfterMarketTable();
  });

  $('#afterMarketMinRateBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-am-minrate]');
    if (!btn) return;
    $$('#afterMarketMinRateBar [data-am-minrate]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.aftermarketMinRate = Number(btn.dataset.amMinrate) || 5;
    loadAfterMarketSurge(false, false);
  });

  $('#afterMarketRefreshBtn')?.addEventListener('click', async () => {
    await apiPost('/api/refresh').catch(() => {});
    loadAfterMarketSurge(false, true);
  });

  $('#afterMarketTableBody')?.addEventListener('click', (e) => {
    const deepBtn = e.target.closest('.am-open-deep[data-code]');
    if (deepBtn) {
      e.stopPropagation();
      openStockAnalyzer(deepBtn.dataset.code);
      return;
    }
    const row = e.target.closest('.am-row[data-am-code]');
    if (row) showAfterMarketDetail(row.dataset.amCode, true);
  });

  // Samsung & SK Hynix + Index Long/Short tab controls
  $('#semiMatrixWindowBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-semi-win]');
    if (!btn) return;
    $$('#semiMatrixWindowBar [data-semi-win]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.semiMatrixWindow = btn.dataset.semiWin;
    if (state.semiLsData) renderSemiLongShort(state.semiLsData);
  });

  $('#semiOppositeActorBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-opp-actor]');
    if (!btn) return;
    $$('#semiOppositeActorBar [data-opp-actor]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.semiOppositeActor = btn.dataset.oppActor;
    if (state.semiLsData) renderSemiLongShort(state.semiLsData);
  });

  $('#semiFocusStockBar')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-semi-stock]');
    if (!btn) return;
    $$('#semiFocusStockBar [data-semi-stock]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.semiFocusStock = btn.dataset.semiStock;
    if (state.semiLsData) renderSemiLongShort(state.semiLsData);
  });

  $('#semiLsRefreshBtn')?.addEventListener('click', async () => {
    loadSemiLongShort(false, true);
  });

  $('#semiPositionMatrixBody')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.semi-open-deep-btn[data-code]');
    if (btn) openStockAnalyzer(btn.dataset.code);
  });

  $('#overviewSemiLsBody')?.addEventListener('click', (e) => {
    const card = e.target.closest('[data-go="semi-longshort"]');
    if (card) switchTab('semi-longshort');
  });

  // Report buttons
  $('#generateReportBtn').addEventListener('click', generateAndShowReport);
  $('#copyReportBtn').addEventListener('click', async () => {
    if (!state.currentReport?.markdown) return showToast('먼저 보고서를 생성하세요.');
    await navigator.clipboard.writeText(state.currentReport.markdown);
    showToast('데일리 리포트 마크다운이 클립보드에 복사되었습니다.');
  });
  $('#downloadReportBtn').addEventListener('click', () => {
    if (!state.currentReport?.markdown) return showToast('먼저 보고서를 생성하세요.');
    const blob = new Blob([state.currentReport.markdown], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `K-STOCK-MASTER-${new Date().toISOString().slice(0, 10)}.md`;
    a.click();
  });

  $('#reportArchiveList').addEventListener('click', async (e) => {
    const item = e.target.closest('.archive-item[data-report-id]');
    if (!item) return;
    try {
      const rep = await apiGet(`/api/reports/${encodeURIComponent(item.dataset.reportId)}`);
      state.currentReport = rep;
      renderReportView(rep);
    } catch (err) {
      showToast(`보고서 불러오기 실패: ${err.message}`);
    }
  });

  // Config form
  $('#configForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const payload = {
      autoRefreshSec: Math.max(15, Math.min(600, Number($('#autoRefreshInput').value) || 30)),
      scheduleEnabled: $('#scheduleEnabledInput').checked
    };
    const keyVal = $('#dartApiKeyInput').value.trim();
    if (keyVal) payload.dartApiKey = keyVal;
    const kosisKeyVal = $('#kosisApiKeyInput')?.value?.trim();
    if (kosisKeyVal) payload.kosisApiKey = kosisKeyVal;
    try {
      const saved = await apiPost('/api/config', payload);
      $('#dartApiKeyInput').value = '';
      if ($('#kosisApiKeyInput')) $('#kosisApiKeyInput').value = '';
      startAutoRefreshTimer(saved.autoRefreshSec || payload.autoRefreshSec);
      $('#configStatusMsg').textContent = `저장 완료! 자동 갱신 주기 ${state.autoRefreshSec}초가 즉시 적용되었습니다.`;
      showToast(`연동 설정 저장 완료 (자동 갱신 ${state.autoRefreshSec}초)`);
      loadHealthAndConfig();
    } catch (err) {
      $('#configStatusMsg').textContent = `저장 실패: ${err.message}`;
    }
  });

  $('#testConnectionsBtn').addEventListener('click', async () => {
    showToast('외부 사이트(KRX 한국거래소·KOSIS·국가데이터처 포함) 연동 상태를 점검 중...');
    await apiPost('/api/refresh');
    await Promise.all([loadGlobal(true), loadPreMarket(true), loadExportGrowth(true), loadForeignBuy(true)]);
    await loadHealthAndConfig();
    showToast('연동 상태 점검 완료');
  });

  bindBuyCandidateEvents();
}

// ============================================================
// 매수 후보 종목 발굴 (RSI 9 · MACD 6·13·4 · 60분봉 150%↑ + 무윗꼬리 분리 정리)
// ============================================================
const BUY_MODAL_CHART_CONFIGS = [
  { id: 'buy_sma5', type: 'SMA', enabled: true, period: 5, color: '#f59e0b' },
  { id: 'buy_sma20', type: 'SMA', enabled: true, period: 20, color: '#38bdf8' },
  { id: 'buy_ichi', type: 'ICHIMOKU', enabled: true, tenkan: 9, kijun: 26, spanB: 52, color: '#14b8a6' },
  { id: 'buy_vol', type: 'VOLUME', enabled: true, maPeriod: 20, color: '#38bdf8' },
  { id: 'buy_rsi', type: 'RSI', enabled: true, period: 9, overbought: 70, oversold: 30, color: '#c084fc' },
  { id: 'buy_macd', type: 'MACD', enabled: true, fast: 6, slow: 13, signal: 4, color: '#38bdf8' }
];

function signalEmoji(sig) {
  if (sig === 'green') return '🟢';
  if (sig === 'yellow') return '🟡';
  if (sig === 'warn') return '⚠️';
  if (sig === 'red') return '🔴';
  return '⚪';
}

function fmtVolumeShares(v) {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || n <= 0) return '-';
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(2)}억주`;
  if (n >= 10_000) return `${Math.round(n / 10_000).toLocaleString('ko-KR')}만주`;
  return `${Math.round(n).toLocaleString('ko-KR')}주`;
}

function renderMiniCandleBar(trend) {
  if (!trend || !trend.high || !trend.low || trend.high <= trend.low) {
    return `<div class="candle-mini-wrap"><span class="muted small">-</span></div>`;
  }
  const range = Math.max(1, trend.high - trend.low);
  const bodyLow = Math.min(trend.open, trend.close);
  const bodyHigh = Math.max(trend.open, trend.close);
  const lowPct = Math.max(0, Math.min(100, ((bodyLow - trend.low) / range) * 100));
  const bodyWidthPct = Math.max(6, Math.min(100 - lowPct, ((bodyHigh - bodyLow) / range) * 100));
  const cls = trend.isBullishCandle ? 'bull' : 'bear';
  return `
    <div class="candle-mini-wrap" title="저가 ${fmtNum(trend.low)} · 시가 ${fmtNum(trend.open)} · 종가 ${fmtNum(trend.close)} · 고가 ${fmtNum(trend.high)}">
      <div class="candle-mini-track">
        <div class="candle-mini-wick"></div>
        <div class="candle-mini-body ${cls}" style="left:${lowPct.toFixed(1)}%; width:${bodyWidthPct.toFixed(1)}%;"></div>
      </div>
    </div>
  `;
}

async function loadBuyCandidates(silent = false, forceRefresh = false) {
  const wrap = $('#buyCandidatesListWrap');
  if (!silent && wrap && !state.buyCandidatesData) {
    wrap.innerHTML = `<div class="muted small" style="padding:26px 0; text-align:center;">🔍 전 시장 거래대금·60분봉 거래량(20봉 평균)·일목·RSI(9)·MACD(6·13·4)·무윗꼬리·공시/뉴스를 종합 스캔하는 중입니다 (약 5~10초 소요)...</div>`;
  }
  try {
    const qs = forceRefresh ? '?refresh=1' : '';
    const data = await apiGet(`/api/buy-candidates${qs}`);
    state.buyCandidatesData = data;
    state.lastLoadedAt['buy-candidates'] = Date.now();
    renderBuyCandidatesTab(data);
    renderOverviewBuyCandidatesCard(data);
    if (!silent && forceRefresh) {
      showToast(`매수 후보 재스캔 완료 (선정 ${data.summary?.stage1PassedCount ?? 0}종목 · 무윗꼬리 ${data.summary?.noUpperShadowCount ?? 0}종목)`);
    }
  } catch (err) {
    if (!silent && wrap) {
      wrap.innerHTML = `<div class="warn-box">매수 후보 스캔 오류: ${esc(err.message)}</div>`;
    }
    const ovBody = $('#overviewBuyBody');
    if (ovBody && !state.buyCandidatesData) {
      ovBody.innerHTML = `<div class="muted small">매수 후보 스캔 실패: ${esc(err.message)}</div>`;
    }
  }
}

function getFilteredBuyCandidates(data = state.buyCandidatesData) {
  const list = data?.candidates || [];
  const preset = state.buyPreset;
  const minRatio = Number(state.buyRatioMin) || 0;
  const minVal = Number(state.buyMinValEok) || 0;
  const themeFilter = state.buyThemeFilter || 'ALL';
  const query = (state.buyQuery || '').trim().toLowerCase();
  const vol60Only = Boolean(state.buyVol60Only);
  const sweetSpotOnly = Boolean(state.buySweetSpotOnly);
  const hideOverheat = Boolean(state.buyHideOverheat);
  const includeNear = Boolean(state.buyIncludeNear);

  const filtered = list.filter((item) => {
    if (!includeNear && !item.passedStage1) return false;
    if (vol60Only && !item.vol60m?.pass150) return false;
    if (minRatio > 0 && (item.tradingValue?.projectedRatioPct ?? 0) < minRatio) return false;
    if (minVal > 0 && (item.tradingValue?.projectedEok ?? 0) < minVal) return false;
    if (sweetSpotOnly && ((item.changeRate ?? 0) < 2 || (item.changeRate ?? 0) > 15)) return false;
    if (hideOverheat && item.rsi?.value !== null && item.rsi.value >= 75) return false;

    if (preset === 'vol60_no_shadow') {
      if (!item.vol60m?.pass150 || !item.trend?.isNoUpperShadow) return false;
    }
    if (preset === 'score80' && item.score < 80) return false;
    if (preset === 'cloud') {
      const okCloud = ['BREAKOUT', 'ALIGNED_ABOVE', 'ABOVE_CLOUD', 'NEAR_BREAKOUT'].includes(item.ichimoku?.statusCode);
      if (!okCloud) return false;
    }
    if (preset === 'catalyst') {
      const hasMat = (item.positiveDisclosureCount || 0) > 0 || (item.positiveNewsCount || 0) > 0;
      if (!hasMat || (item.tradingValue?.projectedRatioPct ?? 0) < 200) return false;
    }
    if (preset === 'no_overheat') {
      if ((item.rsi?.value !== null && item.rsi.value > 70) || (item.changeRate ?? 0) > 15) return false;
    }

    if (themeFilter !== 'ALL') {
      const hasTheme = (item.themes || []).some((t) => String(t.themeNo) === String(themeFilter) || t.themeName === themeFilter);
      if (!hasTheme) return false;
    }

    if (query) {
      const hay = [
        item.name,
        item.code,
        ...(item.themes || []).map((t) => t.themeName),
        item.latestDisclosure?.title || '',
        item.latestNews?.title || ''
      ].join(' ').toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const sortBy = state.buySortBy || 'score';
  filtered.sort((a, b) => {
    if (sortBy === 'vol60') {
      return (b.vol60m?.effectiveRatioPct ?? 0) - (a.vol60m?.effectiveRatioPct ?? 0);
    }
    if (sortBy === 'ratio') {
      return (b.tradingValue?.projectedRatioPct ?? 0) - (a.tradingValue?.projectedRatioPct ?? 0);
    }
    if (sortBy === 'value') {
      return (b.tradingValue?.projectedEok ?? 0) - (a.tradingValue?.projectedEok ?? 0);
    }
    if (sortBy === 'disclosure') {
      const aPos = (a.positiveDisclosureCount || 0) > 0 ? 0 : 1;
      const bPos = (b.positiveDisclosureCount || 0) > 0 ? 0 : 1;
      if (aPos !== bPos) return aPos - bPos;
      if ((a.latestDiscDaysAgo ?? 999) !== (b.latestDiscDaysAgo ?? 999)) {
        return (a.latestDiscDaysAgo ?? 999) - (b.latestDiscDaysAgo ?? 999);
      }
      return b.score - a.score;
    }
    if (b.score !== a.score) return b.score - a.score;
    return (b.vol60m?.effectiveRatioPct ?? 0) - (a.vol60m?.effectiveRatioPct ?? 0);
  });

  return filtered;
}

function syncBuyFilterInputs() {
  if ($('#buyRatioSelect')) $('#buyRatioSelect').value = String(state.buyRatioMin);
  if ($('#buyMinValSelect')) $('#buyMinValSelect').value = String(state.buyMinValEok);
  if ($('#buyThemeSelect')) $('#buyThemeSelect').value = state.buyThemeFilter;
  if ($('#buySortSelect')) $('#buySortSelect').value = state.buySortBy;
  if ($('#buyVol60Toggle')) $('#buyVol60Toggle').checked = Boolean(state.buyVol60Only);
  if ($('#buySweetSpotToggle')) $('#buySweetSpotToggle').checked = Boolean(state.buySweetSpotOnly);
  if ($('#buyHideOverheatToggle')) $('#buyHideOverheatToggle').checked = Boolean(state.buyHideOverheat);
  if ($('#buyIncludeNearToggle')) $('#buyIncludeNearToggle').checked = Boolean(state.buyIncludeNear);
  $$('[data-buy-preset]').forEach((b) => b.classList.toggle('active', b.dataset.buyPreset === state.buyPreset));
  $$('[data-buy-view]').forEach((b) => b.classList.toggle('active', b.dataset.buyView === state.buyViewMode));
  const clrBtn = $('#buyClearThemeFilterBtn');
  if (clrBtn) clrBtn.classList.toggle('hidden', state.buyThemeFilter === 'ALL');
}

function applyBuyPreset(preset) {
  state.buyPreset = preset;
  if (preset === 'recommended') {
    state.buyRatioMin = 150;
    state.buyMinValEok = 100;
    state.buyVol60Only = true;
    state.buySweetSpotOnly = true;
    state.buyHideOverheat = false;
    state.buyIncludeNear = false;
    state.buySortBy = 'score';
  } else if (preset === 'vol60_no_shadow') {
    state.buyRatioMin = 150;
    state.buyMinValEok = 100;
    state.buyVol60Only = true;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = false;
    state.buyIncludeNear = true;
    state.buySortBy = 'vol60';
  } else if (preset === 'score80') {
    state.buyRatioMin = 150;
    state.buyMinValEok = 100;
    state.buyVol60Only = true;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = false;
    state.buyIncludeNear = true;
    state.buySortBy = 'score';
  } else if (preset === 'cloud') {
    state.buyRatioMin = 150;
    state.buyMinValEok = 50;
    state.buyVol60Only = false;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = false;
    state.buyIncludeNear = true;
    state.buySortBy = 'score';
  } else if (preset === 'catalyst') {
    state.buyRatioMin = 200;
    state.buyMinValEok = 50;
    state.buyVol60Only = false;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = false;
    state.buyIncludeNear = true;
    state.buySortBy = 'score';
  } else if (preset === 'no_overheat') {
    state.buyRatioMin = 150;
    state.buyMinValEok = 100;
    state.buyVol60Only = true;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = true;
    state.buyIncludeNear = false;
    state.buySortBy = 'score';
  } else if (preset === 'all_relaxed') {
    state.buyRatioMin = 0;
    state.buyMinValEok = 0;
    state.buyVol60Only = false;
    state.buySweetSpotOnly = false;
    state.buyHideOverheat = false;
    state.buyIncludeNear = true;
    state.buySortBy = 'score';
  }
  syncBuyFilterInputs();
  renderBuyCandidatesListOnly();
}

function renderBuyCandidatesTab(data) {
  if (!data) return;
  const s = data.summary || {};
  const adj = data.intradayAdjustment || {};

  // Sidebar badge & Section Nav badges
  const navBadge = $('#navBuyCandidatesCount');
  if (navBadge) navBadge.textContent = `${s.stage1PassedCount ?? 0}종목`;
  if ($('#buySecScreenerCount')) $('#buySecScreenerCount').textContent = `${s.stage1PassedCount ?? 0}종목`;
  if ($('#buySecShadowCount')) $('#buySecShadowCount').textContent = `${s.noUpperShadowCount ?? 0}종목`;

  // Header & Mode pill
  const modePill = $('#buyModePill');
  if (modePill) {
    modePill.className = `pill ${adj.mode === 'INTRADAY_LIVE' ? 'pill-fact' : 'pill-analysis'}`;
    modePill.textContent = adj.mode === 'INTRADAY_LIVE' ? '장중 실시간(시간보정)' : '종가 확정 · 익일 후보';
  }
  const tsEl = $('#buyCandidatesTimestamp');
  if (tsEl) {
    tsEl.textContent = `기준 시각: ${data.generatedAtKst || '-'} · RSI(9) · MACD(6·13·4) · 60분봉 20봉 평균 150%↑ 기준 · ${s.evaluatedCount ?? 0}종목 정밀 분석 (${((data.elapsedMs || 0) / 1000).toFixed(1)}초${data.fromCache ? ' · 캐시' : ''})`;
  }

  // Mode banner
  const banner = $('#buyModeBanner');
  if (banner) {
    banner.className = `buy-mode-banner ${adj.mode === 'INTRADAY_LIVE' ? 'intraday' : 'eod'}`;
    banner.innerHTML = `
      <div>
        <strong>${adj.mode === 'INTRADAY_LIVE' ? '📈 장중 실시간 수급·60분봉 스캔 모드' : '🌙 장 마감 종가 확정 · 내일의 매수 관심 종목 모드'}</strong>
        <span class="muted"> — ${esc(adj.note || '')} (RSI 9 · MACD 6·13·4 · 60분봉 20봉 평균 150%↑ 적용)</span>
      </div>
      <div class="mono small" style="display:flex; gap:6px; flex-wrap:wrap;">
        <span class="pill pill-analysis">RSI 9 · MACD 6·13·4</span>
        ${data.dartEnabled ? '<span class="pill pill-fact">OpenDART 연동됨</span>' : '<span class="pill">KRX KIND · 네이버/다음 공시</span>'}
      </div>
    `;
  }

  // 4 KPI Cards
  const kpiEl = $('#buyKpiGrid');
  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="kpi-card">
        <div class="kpi-label">전체 기준 선정 종목 (기존+60분봉+지표)</div>
        <div class="kpi-val up">${s.stage1PassedCount ?? 0}<span class="small muted"> 종목</span></div>
        <div class="kpi-sub">추격방지(+2~+15%): <strong>${s.sweetSpotCount ?? 0}종목</strong> · 기존기준: ${s.legacyStage1PassedCount ?? 0}종목</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">60분봉 거래량 150%↑ 돌파</div>
        <div class="kpi-val" style="color:#38bdf8;">${s.vol60mPassedCount ?? 0}<span class="small muted"> 종목</span></div>
        <div class="kpi-sub">80점↑ 최우선 후보: <strong style="color:#34d399;">${s.highScore80Count ?? 0}종목</strong></div>
      </div>
      <div class="kpi-card" id="buyShadowKpiCard" style="cursor:pointer;" title="클릭하여 오늘 거래량 상위 무윗꼬리 정리 섹션으로 바로 이동합니다">
        <div class="kpi-label">거래량 상위 · 무윗꼬리 종목 🕯️</div>
        <div class="kpi-val" style="color:#34d399;">${s.noUpperShadowCount ?? 0}<span class="small muted"> 종목</span></div>
        <div class="kpi-sub">완전 무윗꼬리(종가=고가): <strong>${s.perfectNoUpperShadowCount ?? 0}종목</strong> · 바로보기 ▾</div>
      </div>
      <div class="kpi-card" id="buyExcludedKpiCard" style="cursor:pointer;" title="클릭하여 악재 공시로 자동 제외된 종목을 확인하세요">
        <div class="kpi-label">악재 공시 자동 제외 🚫</div>
        <div class="kpi-val" style="color:var(--warn);">${s.excludedBadCount ?? 0}<span class="small muted"> 종목</span></div>
        <div class="kpi-sub">${(s.excludedBadCount ?? 0) > 0 ? '클릭하여 제외 사유 보기 ▾' : '최근 30일 치명적 악재 감지 없음'}</div>
      </div>
    `;
    $('#buyShadowKpiCard')?.addEventListener('click', () => {
      $('#buyNoUpperShadowSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    $('#buyExcludedKpiCard')?.addEventListener('click', () => {
      if ((data.excludedStocks || []).length === 0) {
        showToast('최근 30일 내 치명적 악재 공시로 제외된 종목이 없습니다.');
        return;
      }
      $('#buyExcludedPanel')?.classList.toggle('hidden');
    });
  }

  // Excluded bad disclosure panel
  const exList = $('#buyExcludedList');
  if (exList) {
    const ex = data.excludedStocks || [];
    if (!ex.length) {
      exList.innerHTML = `<div class="muted small">제외된 종목이 없습니다.</div>`;
    } else {
      exList.innerHTML = ex.map((item) => `
        <div class="buy-mat-row" style="border-color:rgba(240,68,82,0.45);">
          <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:6px;">
            <strong>${esc(item.name)} <span class="mono muted small">${esc(item.code)}</span></strong>
            <span class="mono small ${dirClass(item.changeRate)}">${fmtNum(item.price)}원 (${fmtPct(item.changeRate)}) · 거래대금 ${item.tradingValueRatioPct}% (${fmtNum(item.tradingValueEok)}억)</span>
          </div>
          <div class="small" style="margin-top:3px;">
            ${item.reasons.map((r) => `<a href="${esc(r.url)}" target="_blank" rel="noopener" style="color:#fda4af; margin-right:10px;">🚫 [${esc(r.tag)}] ${esc(r.title)} (${esc(r.datetime)}) ↗</a>`).join('')}
          </div>
        </div>
      `).join('');
    }
  }

  // Top Themes strip & Theme dropdown
  const themes = (data.topThemes || []).slice(0, 10);
  const stripEl = $('#buyTopThemesBar');
  if (stripEl) {
    if (!themes.length) {
      stripEl.innerHTML = `<div class="muted small">주도 테마 데이터를 불러오지 못했습니다.</div>`;
    } else {
      stripEl.innerHTML = themes.map((t) => `
        <button class="buy-theme-chip ${String(state.buyThemeFilter) === String(t.no) ? 'active' : ''}" data-buy-theme-no="${esc(t.no)}" title="거래대금 합계 약 ${fmtNum(t.totalValueEok)}억 · 상승비율 ${t.risingRatio}%">
          <span class="buy-theme-rank">${t.rank}</span>
          <span>#${esc(t.name)}</span>
          <span class="mono ${dirClass(t.changeRate)}">${fmtPct(t.changeRate)}</span>
        </button>
      `).join('');
    }
  }

  const themeSel = $('#buyThemeSelect');
  if (themeSel) {
    const prevVal = state.buyThemeFilter;
    themeSel.innerHTML = `<option value="ALL">전체 테마 (${themes.length}개 주도 테마)</option>` +
      themes.map((t) => `<option value="${esc(t.no)}">${t.rank}위 #${esc(t.name)} (${fmtPct(t.changeRate)})</option>`).join('');
    themeSel.value = prevVal;
  }

  syncBuyFilterInputs();
  renderBuyCandidatesListOnly();
  renderBuyNoUpperShadowSection(data);
}

function renderBuyCandidatesListOnly() {
  const wrap = $('#buyCandidatesListWrap');
  if (!wrap || !state.buyCandidatesData) return;

  // Update theme chips active state
  $$('[data-buy-theme-no]').forEach((el) => {
    el.classList.toggle('active', String(el.dataset.buyThemeNo) === String(state.buyThemeFilter));
  });
  $('#buyClearThemeFilterBtn')?.classList.toggle('hidden', state.buyThemeFilter === 'ALL');

  const items = getFilteredBuyCandidates(state.buyCandidatesData);
  const countEl = $('#buyFilterCountText');
  if (countEl) {
    countEl.textContent = `${items.length}종목 표시 (전체 스캔 ${state.buyCandidatesData.candidates?.length ?? 0}종목)`;
  }

  if (!items.length) {
    wrap.innerHTML = `
      <div style="text-align:center; padding:34px 16px;">
        <div style="font-size:15px; font-weight:700; margin-bottom:6px;">현재 필터 조건(기존 기준 + 60분봉 150%↑ + RSI 9 · MACD 6·13·4)에 모두 일치하는 종목이 없습니다.</div>
        <div class="muted small" style="margin-bottom:14px;">장 초반이거나 약세장일 때는 <strong>추격 매수 방지(+2%~+15%)</strong> 또는 <strong>근접 후보 포함</strong>을 켜서 조건에 근접한 종목을 확인해 보세요.</div>
        <button id="buyRelaxEmptyBtn" class="btn btn-primary btn-sm">🔓 조건 완화하여 전체 후보 보기</button>
      </div>
    `;
    $('#buyRelaxEmptyBtn')?.addEventListener('click', () => applyBuyPreset('all_relaxed'));
    return;
  }

  if (state.buyViewMode === 'card') {
    wrap.innerHTML = `<div class="buy-cards-grid">${items.map((item) => renderBuyCandidateCardHtml(item)).join('')}</div>`;
  } else {
    wrap.innerHTML = `
      <div class="buy-table-wrap">
        <table class="buy-table">
          <thead>
            <tr>
              <th>종목명 / 현재가 / 등락률</th>
              <th>종합 점수</th>
              <th>일봉 거래대금 · 60분봉(20봉 평균)</th>
              <th>3대 지표 (일목 · RSI 9 · MACD 6·13·4)</th>
              <th>소속 이슈 · 테마</th>
              <th>최근 공시 · 뉴스</th>
              <th>리스크 · 캔들</th>
            </tr>
          </thead>
          <tbody>
            ${items.map((item) => renderBuyCandidateRowHtml(item)).join('')}
          </tbody>
        </table>
      </div>
    `;
  }
}

function renderBuyCandidateRowHtml(item) {
  const tv = item.tradingValue || {};
  const v60 = item.vol60m || {};
  const ratioText = tv.isIntradayAdjusted
    ? `일봉 20일 대비 <strong>${tv.projectedRatioPct}%</strong> <span class="muted small">(예상 ${fmtNum(tv.projectedEok)}억)</span>`
    : `일봉 20일 대비 <strong>${tv.projectedRatioPct}%</strong> <span class="muted small">(당일 ${fmtNum(tv.actualEok)}억)</span>`;

  const vol60Badge = v60.available
    ? `<div style="margin-top:4px;"><span class="vol60-pill ${v60.pass150 ? 'pass' : 'fail'}" title="최신 60분봉 ${v60.latestRatioPct}% · 당일 최대 ${v60.todayMaxRatioPct}% (${esc(v60.todayMaxBarTime || '')}) · 20봉 평균 ${fmtVolumeShares(v60.avg20Vol)}">${v60.pass150 ? '⚡' : '•'} ${esc(v60.label)}</span></div>`
    : `<div style="margin-top:4px;"><span class="vol60-pill muted">60분봉 집계 대기</span></div>`;

  const themeTagsHtml = (item.themes || []).length
    ? item.themes.map((t) => `
        <button type="button" class="buy-theme-tag ${t.isLeader ? 'leader' : ''}" data-click-theme="${esc(t.themeNo)}" title="클릭하여 #${esc(t.themeName)} 테마 종목 묶어보기">
          #${esc(t.themeName)} <span>${t.isLeader ? '👑대장' : `${t.stockRankInTheme}위`}</span>
        </button>
      `).join('')
    : `<span class="muted small">개별 수급</span>`;

  const matParts = [];
  if (item.latestDisclosure) {
    matParts.push(`<a class="buy-mat-link" href="${esc(item.latestDisclosure.url)}" target="_blank" rel="noopener" data-stop-modal="1" title="${esc(item.latestDisclosure.title)}"><span class="mat-badge disc">공시</span>${esc(item.latestDisclosure.title)}</a>`);
  }
  if (item.latestNews) {
    matParts.push(`<a class="buy-mat-link" href="${esc(item.latestNews.url)}" target="_blank" rel="noopener" data-stop-modal="1" title="${esc(item.latestNews.title)}"><span class="mat-badge news">뉴스</span>${esc(item.latestNews.title)}</a>`);
  }
  const matHtml = matParts.length ? matParts.join('') : `<span class="muted small">최근 특이 공시·뉴스 없음</span>`;

  const shadowTag = item.trend?.isPerfectNoUpperShadow
    ? `<span class="shadow-badge perfect">🕯️ 완전 무윗꼬리</span>`
    : item.trend?.isNoUpperShadow
      ? `<span class="shadow-badge near">🕯️ 무윗꼬리급(${item.trend.upperShadowPct}%)</span>`
      : '';

  const riskHtml = (item.riskAlerts || []).length
    ? `${shadowTag}${item.riskAlerts.map((r) => `<span class="risk-badge ${r.level}">${esc(r.label)} ⚠️</span>`).join('')}`
    : `${shadowTag}<span class="risk-badge ok">이상 없음 ✅</span>`;

  const b = item.scoreBreakdown || {};
  return `
    <tr class="buy-row ${item.passedStage1 ? '' : 'near-row'}" data-buy-open="${esc(item.code)}">
      <td>
        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
          <strong>${esc(item.name)}</strong>
          <span class="mono muted small">${esc(item.code)}</span>
          ${item.passedStage1 ? '<span class="pill pill-fact" style="font-size:10px; padding:1px 5px;">기준선정</span>' : '<span class="pill" style="font-size:10px; padding:1px 5px;">근접</span>'}
        </div>
        <div class="mono" style="margin-top:3px;">
          <strong>${fmtNum(item.price)}원</strong>
          <span class="${dirClass(item.changeRate)}" style="font-weight:700; margin-left:4px;">${fmtPct(item.changeRate)}</span>
        </div>
      </td>
      <td class="buy-score-cell">
        <div class="buy-score-num ${esc(item.gradeCode)}">${item.score}점</div>
        <div class="buy-score-bar"><div class="buy-score-fill ${esc(item.gradeCode)}" style="width:${item.score}%;"></div></div>
        <div class="small muted">${esc(item.grade)}</div>
        <div class="mono muted" style="font-size:10.5px; margin-top:2px;">수급${b.tradingValue?.score ?? 0}·지표${b.technicals?.score ?? 0}·테마${b.theme?.score ?? 0}·재료${b.materials?.score ?? 0}</div>
      </td>
      <td>
        <div style="line-height:1.45;">${ratioText}</div>
        ${vol60Badge}
      </td>
      <td>
        <div class="buy-signals-stack">
          <span class="sig-pill ${esc(item.ichimoku?.signal || 'gray')}">일목 ${esc(item.ichimoku?.label || '-')} ${signalEmoji(item.ichimoku?.signal)}</span>
          <span class="sig-pill ${esc(item.rsi?.signal || 'gray')}">RSI(9) ${esc(item.rsi?.label || '-')} ${signalEmoji(item.rsi?.signal)}</span>
          <span class="sig-pill ${esc(item.macd?.signal || 'gray')}">MACD(6·13·4) ${esc(item.macd?.label || '-')} ${signalEmoji(item.macd?.signal)}</span>
        </div>
      </td>
      <td style="min-width:135px;">${themeTagsHtml}</td>
      <td><div class="buy-material-cell">${matHtml}</div></td>
      <td style="min-width:125px;"><div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">${riskHtml}</div></td>
    </tr>
  `;
}

function renderBuyCandidateCardHtml(item) {
  const tv = item.tradingValue || {};
  const v60 = item.vol60m || {};
  const themeTags = (item.themes || []).map((t) => `
    <button type="button" class="buy-theme-tag ${t.isLeader ? 'leader' : ''}" data-click-theme="${esc(t.themeNo)}">
      #${esc(t.themeName)} ${t.isLeader ? '👑대장' : `${t.stockRankInTheme}위`}
    </button>
  `).join('') || `<span class="muted small">개별 수급</span>`;

  const shadowTag = item.trend?.isPerfectNoUpperShadow
    ? `<span class="shadow-badge perfect">🕯️ 완전 무윗꼬리</span>`
    : item.trend?.isNoUpperShadow
      ? `<span class="shadow-badge near">🕯️ 무윗꼬리급(${item.trend.upperShadowPct}%)</span>`
      : '';

  const riskHtml = (item.riskAlerts || []).length
    ? `${shadowTag}${item.riskAlerts.map((r) => `<span class="risk-badge ${r.level}">${esc(r.label)} ⚠️</span>`).join('')}`
    : `${shadowTag}<span class="risk-badge ok">이상 없음 ✅</span>`;

  return `
    <div class="buy-card" data-buy-open="${esc(item.code)}">
      <div class="buy-card-top">
        <div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <strong style="font-size:15px;">${esc(item.name)}</strong>
            <span class="mono muted small">${esc(item.code)}</span>
            ${item.passedStage1 ? '<span class="pill pill-fact" style="font-size:10px;">기준선정</span>' : '<span class="pill" style="font-size:10px;">근접</span>'}
          </div>
          <div class="mono" style="margin-top:3px; font-size:14px;">
            <strong>${fmtNum(item.price)}원</strong>
            <span class="${dirClass(item.changeRate)}" style="font-weight:700; margin-left:6px;">${fmtPct(item.changeRate)}</span>
          </div>
        </div>
        <div style="text-align:right;">
          <div class="buy-score-num ${esc(item.gradeCode)}">${item.score}점</div>
          <div class="small muted">${esc(item.grade)}</div>
        </div>
      </div>

      <div class="small" style="padding:7px 9px; background:var(--bg-card); border-radius:8px; display:flex; flex-direction:column; gap:4px;">
        <div>💰 <strong>일봉 거래대금:</strong> 20일 평균 대비 <strong class="up">${tv.projectedRatioPct}%</strong>
        (${tv.isIntradayAdjusted ? `예상 ${fmtNum(tv.projectedEok)}억 / 현재 ${fmtNum(tv.actualEok)}억` : `당일 ${fmtNum(tv.actualEok)}억`})</div>
        <div>${v60.available ? `<span class="vol60-pill ${v60.pass150 ? 'pass' : 'fail'}">${v60.pass150 ? '⚡' : '•'} ${esc(v60.label)} (20봉 평균 대비)</span>` : '<span class="muted">60분봉 집계 대기</span>'}</div>
      </div>

      <div style="display:flex; flex-wrap:wrap; gap:5px;">
        <span class="sig-pill ${esc(item.ichimoku?.signal || 'gray')}">일목 ${esc(item.ichimoku?.label || '-')} ${signalEmoji(item.ichimoku?.signal)}</span>
        <span class="sig-pill ${esc(item.rsi?.signal || 'gray')}">RSI(9) ${esc(item.rsi?.label || '-')} ${signalEmoji(item.rsi?.signal)}</span>
        <span class="sig-pill ${esc(item.macd?.signal || 'gray')}">MACD(6·13·4) ${esc(item.macd?.label || '-')} ${signalEmoji(item.macd?.signal)}</span>
      </div>

      <div>${themeTags}</div>

      <div class="small muted" style="line-height:1.45;">
        ${(item.summaryLines || []).slice(0, 2).map((l) => `• ${esc(l)}`).join('<br/>')}
      </div>

      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; border-top:1px solid var(--border); padding-top:8px;">
        <div style="display:flex; flex-wrap:wrap; gap:4px;">${riskHtml}</div>
        <span class="small" style="color:var(--accent); font-weight:600;">60분봉·일봉 차트 →</span>
      </div>
    </div>
  `;
}

// ---------- 오늘 거래량 상위 중 윗꼬리 없는(무윗꼬리) 종목 분리 정리 섹션 ----------
function renderBuyNoUpperShadowSection(data = state.buyCandidatesData) {
  const wrap = $('#buyNoUpperShadowWrap');
  const summaryEl = $('#buyShadowSummaryStrip');
  const countPill = $('#buyShadowCountPill');
  if (!wrap || !data) return;

  const vs = data.volumeShadowSummary || {};
  const allItems = data.noUpperShadowVolumeStocks || [];

  if (countPill) {
    countPill.textContent = `무윗꼬리 ${allItems.length}종목 (완전 ${vs.perfectNoUpperShadowCount ?? 0})`;
  }

  if (summaryEl) {
    summaryEl.innerHTML = `
      <div class="shadow-stat-box">
        <span class="shadow-stat-label">거래량 상위 스캔</span>
        <strong class="mono">${vs.scannedVolumeTopCount ?? 0}종목</strong>
      </div>
      <div class="shadow-stat-box accent-perfect">
        <span class="shadow-stat-label">🔥 완전 무윗꼬리 (종가=고가)</span>
        <strong class="mono">${vs.perfectNoUpperShadowCount ?? 0}종목</strong>
      </div>
      <div class="shadow-stat-box accent-near">
        <span class="shadow-stat-label">🕯️ 무윗꼬리급 (윗꼬리 10%↓)</span>
        <strong class="mono">${vs.nearZeroUpperShadowCount ?? 0}종목</strong>
      </div>
      <div class="shadow-stat-box muted-box">
        <span class="shadow-stat-label">윗꼬리 발생 (분리 제외)</span>
        <strong class="mono">${vs.withUpperShadowCount ?? 0}종목</strong>
      </div>
      <div class="shadow-stat-box muted-box">
        <span class="shadow-stat-label">음봉 · 보합/하락 (분리 제외)</span>
        <strong class="mono">${vs.bearishOrFlatCount ?? 0}종목</strong>
      </div>
    `;
  }

  // Filter & Sort
  const fMode = state.buyShadowFilter || 'ALL';
  const sMode = state.buyShadowSort || 'volume';
  $$('[data-shadow-filter]').forEach((b) => b.classList.toggle('active', b.dataset.shadowFilter === fMode));
  if ($('#buyShadowSortSelect')) $('#buyShadowSortSelect').value = sMode;

  let filtered = allItems.filter((item) => {
    if (fMode === 'PERFECT') return Boolean(item.trend?.isPerfectNoUpperShadow);
    if (fMode === 'NO_LIMIT') return !item.isUpperLimit && (item.changeRate ?? 0) < 28.5;
    if (fMode === 'VOL60') return Boolean(item.vol60m?.pass150);
    if (fMode === 'STAGE1') return Boolean(item.passedStage1);
    return true;
  });

  filtered = [...filtered].sort((a, b) => {
    if (sMode === 'value') return (b.tradingValueEok ?? 0) - (a.tradingValueEok ?? 0);
    if (sMode === 'rate') return (b.changeRate ?? -999) - (a.changeRate ?? -999);
    if (sMode === 'shadow') {
      const diff = (a.trend?.upperShadowPct ?? 999) - (b.trend?.upperShadowPct ?? 999);
      if (Math.abs(diff) > 0.01) return diff;
      return (b.volume ?? 0) - (a.volume ?? 0);
    }
    if (sMode === 'vol60') return (b.vol60m?.effectiveRatioPct ?? 0) - (a.vol60m?.effectiveRatioPct ?? 0);
    return (b.volume ?? 0) - (a.volume ?? 0);
  });

  if (!filtered.length) {
    wrap.innerHTML = `
      <div style="text-align:center; padding:26px 14px;">
        <div style="font-weight:700; margin-bottom:4px;">선택한 조건에 해당하는 무윗꼬리 거래량 상위 종목이 없습니다.</div>
        <div class="muted small">장중 변동성이 커서 윗꼬리가 형성된 종목이 많거나 필터가 엄격할 수 있습니다. <strong>전체 무윗꼬리(10%↓)</strong>로 전환해 보세요.</div>
      </div>
    `;
    return;
  }

  wrap.innerHTML = `
    <div class="buy-table-wrap">
      <table class="buy-table">
        <thead>
          <tr>
            <th>거래량 순위</th>
            <th>종목명 / 현재가 / 등락률</th>
            <th>오늘 거래량 · 거래대금</th>
            <th>당일 캔들 · 윗꼬리 분석</th>
            <th>60분봉 거래량 (20봉 평균)</th>
            <th>RSI(9) · MACD(6·13·4) · 일목</th>
            <th>발굴기준 · 테마</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map((item) => {
            const t = item.trend || {};
            const v60 = item.vol60m || {};
            const tv = item.tradingValue || {};
            const shadowBadge = t.isPerfectNoUpperShadow
              ? `<span class="shadow-badge perfect">🔥 완전 무윗꼬리 (종가=고가)</span>`
              : `<span class="shadow-badge near">🕯️ 무윗꼬리급 (윗꼬리 ${t.upperShadowPct ?? 0}%)</span>`;
            const themeText = (item.themes || []).slice(0, 1).map((th) => `#${esc(th.themeName)}`).join('') || '개별 수급';

            return `
              <tr class="buy-row" data-buy-open="${esc(item.code)}">
                <td class="mono" style="text-align:center; font-weight:700; width:74px;">
                  <span class="vol-rank-pill">${item.volumeRank}위</span>
                </td>
                <td>
                  <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                    <strong>${esc(item.name)}</strong>
                    <span class="mono muted small">${esc(item.code)}</span>
                    <span class="muted small">${esc(item.market || '')}</span>
                    ${item.isUpperLimit ? '<span class="pill pill-up" style="font-size:10px; padding:1px 5px;">상한가</span>' : ''}
                  </div>
                  <div class="mono" style="margin-top:3px;">
                    <strong>${fmtNum(item.price)}원</strong>
                    <span class="${dirClass(item.changeRate)}" style="font-weight:700; margin-left:4px;">${fmtPct(item.changeRate)}</span>
                  </div>
                </td>
                <td>
                  <div class="mono"><strong>${fmtVolumeShares(item.volume)}</strong></div>
                  <div class="small muted mono">대금 ${fmtNum(item.tradingValueEok)}억 · 20일 대비 ${tv.volumeRatio20dPct ?? tv.projectedRatioPct ?? '-'}%</div>
                </td>
                <td style="min-width:195px;">
                  <div>${shadowBadge}</div>
                  ${renderMiniCandleBar(t)}
                  <div class="mono muted" style="font-size:10.5px;">
                    시 ${fmtNum(t.open)} · 고 ${fmtNum(t.high)} · 종 ${fmtNum(t.close)} (고가대비 -${t.highToCloseDropPct ?? 0}%)
                  </div>
                </td>
                <td>
                  ${v60.available
                    ? `<span class="vol60-pill ${v60.pass150 ? 'pass' : 'fail'}">${v60.pass150 ? '⚡' : '•'} ${esc(v60.label)}</span>`
                    : `<span class="muted small">60분봉 집계 없음</span>`}
                </td>
                <td>
                  <div class="buy-signals-stack">
                    <span class="sig-pill ${esc(item.rsi?.signal || 'gray')}">RSI(9) ${esc(item.rsi?.label || '-')} ${signalEmoji(item.rsi?.signal)}</span>
                    <span class="sig-pill ${esc(item.macd?.signal || 'gray')}">MACD(6·13·4) ${esc(item.macd?.label || '-')} ${signalEmoji(item.macd?.signal)}</span>
                    <span class="sig-pill ${esc(item.ichimoku?.signal || 'gray')}">일목 ${esc(item.ichimoku?.label || '-')} ${signalEmoji(item.ichimoku?.signal)}</span>
                  </div>
                </td>
                <td style="min-width:120px;">
                  <div style="display:flex; flex-direction:column; gap:4px; align-items:flex-start;">
                    ${item.passedStage1
                      ? `<span class="pill pill-fact" style="font-size:10.5px;">💎 매수후보 일치 (${item.score}점)</span>`
                      : item.score !== null
                        ? `<span class="pill" style="font-size:10.5px;">근접 (${item.score}점)</span>`
                        : `<span class="pill" style="font-size:10.5px;">거래량 특화</span>`}
                    <span class="small muted">${themeText}</span>
                  </div>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderOverviewBuyCandidatesCard(data) {
  const pill = $('#overviewBuyModePill');
  const meta = $('#overviewBuyMeta');
  const body = $('#overviewBuyBody');
  if (!body || !data) return;

  const s = data.summary || {};
  const adj = data.intradayAdjustment || {};
  if (pill) {
    pill.textContent = `${adj.mode === 'INTRADAY_LIVE' ? '장중 실시간' : '익일 후보'} · 선정 ${s.stage1PassedCount ?? 0}종목`;
  }
  if (meta) {
    meta.textContent = `RSI(9) · MACD(6·13·4) · 60분봉 150%↑ ${s.vol60mPassedCount ?? 0}종목 · 거래량 상위 무윗꼬리 ${s.noUpperShadowCount ?? 0}종목 · 악재 ${s.excludedBadCount ?? 0}종목 제외`;
  }

  const topPicks = (data.candidates || []).filter((c) => c.passedStage1).slice(0, 3);
  const picks = topPicks.length ? topPicks : (data.candidates || []).slice(0, 3);
  if (!picks.length) {
    body.innerHTML = `<div class="muted small">현재 조건을 충족하는 매수 후보가 없습니다. 상단 버튼을 눌러 필터와 무윗꼬리 섹션을 확인해 보세요.</div>`;
    return;
  }

  body.innerHTML = `
    <div class="buy-overview-grid">
      ${picks.map((item) => `
        <div class="buy-overview-item" data-overview-buy-code="${esc(item.code)}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
            <div>
              <strong>${esc(item.name)}</strong>
              <span class="mono muted small"> ${esc(item.code)}</span>
            </div>
            <span class="buy-score-num ${esc(item.gradeCode)}" style="font-size:15px;">${item.score}점</span>
          </div>
          <div class="mono small" style="margin:4px 0;">
            ${fmtNum(item.price)}원 <span class="${dirClass(item.changeRate)}" style="font-weight:700;">${fmtPct(item.changeRate)}</span>
            · <span class="muted">일봉 ${item.tradingValue?.projectedRatioPct ?? 0}%</span>
            ${item.vol60m?.available ? `· <span class="${item.vol60m.pass150 ? 'up' : 'muted'}">60분 ${item.vol60m.effectiveRatioPct}%</span>` : ''}
          </div>
          <div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:5px;">
            <span class="sig-pill ${esc(item.ichimoku?.signal || 'gray')}" style="font-size:10.5px;">일목 ${signalEmoji(item.ichimoku?.signal)}</span>
            <span class="sig-pill ${esc(item.rsi?.signal || 'gray')}" style="font-size:10.5px;">RSI9 ${item.rsi?.value ?? '-'} ${signalEmoji(item.rsi?.signal)}</span>
            <span class="sig-pill ${esc(item.macd?.signal || 'gray')}" style="font-size:10.5px;">MACD ${signalEmoji(item.macd?.signal)}</span>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

// ---------- 상세 팝업 모달 (일봉·60분봉·주봉 차트 + 3줄 요약 + 7일 뉴스·공시 + 같은 테마 비교표) ----------
function closeBuyCandidateModal() {
  state.buyModalCode = null;
  $('#buyCandidateModal')?.classList.add('hidden');
  document.body.style.overflow = '';
}

function mergeBuyCandidateItem(serverCandidate, listItem) {
  if (!listItem) return serverCandidate;
  if (!serverCandidate) return listItem;

  // 목록에 이미 계산된 점수·테마(scoreBreakdown)가 있으면 단일 원본으로 보존하고,
  // 서버 응답의 차트·공시·뉴스 등 누락 보조 필드만 안전하게 병합한다.
  if (listItem.scoreBreakdown) {
    return {
      ...serverCandidate,
      ...listItem,
      recentDisclosures7d: listItem.recentDisclosures7d?.length
        ? listItem.recentDisclosures7d
        : (serverCandidate.recentDisclosures7d || []),
      recentNews7d: listItem.recentNews7d?.length
        ? listItem.recentNews7d
        : (serverCandidate.recentNews7d || []),
      themes: listItem.themes?.length ? listItem.themes : (serverCandidate.themes || []),
      themePeers: listItem.themePeers?.length ? listItem.themePeers : (serverCandidate.themePeers || []),
      vol60m: listItem.vol60m?.available ? listItem.vol60m : (serverCandidate.vol60m || listItem.vol60m)
    };
  }

  // 무윗꼬리 목록 등 scoreBreakdown이 없는 항목이라도 테마 정보가 있으면 보존
  return {
    ...serverCandidate,
    themes: listItem.themes?.length ? listItem.themes : (serverCandidate.themes || []),
    themePeers: listItem.themePeers?.length ? listItem.themePeers : (serverCandidate.themePeers || [])
  };
}

async function openBuyCandidateModal(code, tf = 'day') {
  const modal = $('#buyCandidateModal');
  if (!modal) return;
  state.buyModalCode = code;
  state.buyModalTf = tf;

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  $$('[data-buy-modal-tf]').forEach((b) => b.classList.toggle('active', b.dataset.buyModalTf === tf));

  // 캐시된 후보(발굴 후보 우선, 없으면 무윗꼬리 목록)로 헤더 즉시 표시
  const cachedItem =
    state.buyCandidatesData?.candidates?.find((c) => c.code === code) ||
    state.buyCandidatesData?.noUpperShadowVolumeStocks?.find((c) => c.code === code) ||
    null;
  if (cachedItem && cachedItem.scoreBreakdown) {
    renderBuyModalMeta(cachedItem);
  } else {
    $('#buyModalTitle').textContent = cachedItem ? `${cachedItem.name} (상세 분석 중...)` : `불러오는 중... (${code})`;
    $('#buyModalSummaryBox').innerHTML = `<div class="muted small">종목의 RSI(9)·MACD(6·13·4)·60분봉 거래량·공시·뉴스 데이터를 불러오는 중입니다...</div>`;
  }

  try {
    const detail = await apiPost(`/api/buy-candidates/${encodeURIComponent(code)}`, {
      tf,
      item: cachedItem?.scoreBreakdown ? cachedItem : null
    });
    if (state.buyModalCode !== code) return; // 닫혔거나 다른 종목 열림
    const item = mergeBuyCandidateItem(detail.candidate, cachedItem);
    if (item) renderBuyModalMeta(item);

    // 일목균형표(구름대)·거래량(20봉 이평)·RSI(9)·MACD(6·13·4) 통합 차트 렌더링
    requestAnimationFrame(() => {
      renderInteractiveStockChart({
        canvas: $('#buyModalChartCanvas'),
        legendEl: $('#buyModalChartLegend'),
        hoverEl: $('#buyModalChartHover'),
        candles: detail.candles || [],
        configs: BUY_MODAL_CHART_CONFIGS,
        levels: detail.levels,
        visibleCount: tf === 'min60' ? 68 : (tf === 'week' ? 80 : 95),
        bgColor: state.chartBgColor || '#111827'
      });
    });
  } catch (err) {
    showToast(`상세 정보 조회 실패: ${err.message}`);
  }
}

function renderBuyModalMeta(item) {
  $('#buyModalTitle').textContent = item.name || item.code;
  $('#buyModalCode').textContent = `${item.code} · ${item.market || 'KRX'}`;
  const scorePill = $('#buyModalScorePill');
  scorePill.className = `pill ${item.score >= 80 ? 'pill-fact' : item.score >= 65 ? 'pill-analysis' : 'pill-forecast'}`;
  scorePill.textContent = item.score !== null && item.score !== undefined
    ? `종합 ${item.score}점 (${item.grade || '-'})`
    : '상세 분석';

  const v60 = item.vol60m || {};
  const primaryTheme = item.themes?.[0] || null;
  const themeChip = primaryTheme
    ? `<span class="pill pill-analysis">#${esc(primaryTheme.themeName)} ${esc(primaryTheme.role || (primaryTheme.isLeader ? '대장' : ''))}</span>`
    : `<span class="pill">개별/미소속</span>`;
  const shadowChip = item.trend?.isPerfectNoUpperShadow
    ? `<span class="shadow-badge perfect">🔥 완전 무윗꼬리</span>`
    : item.trend?.isNoUpperShadow
      ? `<span class="shadow-badge near">🕯️ 무윗꼬리급(${item.trend.upperShadowPct}%)</span>`
      : '';

  $('#buyModalPriceRow').innerHTML = `
    <strong class="mono" style="font-size:17px;">${fmtNum(item.price)}원</strong>
    <span class="mono ${dirClass(item.changeRate)}" style="font-weight:700;">${fmtPct(item.changeRate)}</span>
    ${themeChip}
    <span class="muted small">일봉 거래대금 20일 대비 <strong>${item.tradingValue?.projectedRatioPct ?? 0}%</strong> (${fmtNum(item.tradingValue?.projectedEok ?? 0)}억)</span>
    ${v60.available ? `<span class="vol60-pill ${v60.pass150 ? 'pass' : 'fail'}">${v60.pass150 ? '⚡' : '•'} ${esc(v60.label)}</span>` : ''}
    ${shadowChip}
    ${(item.riskAlerts || []).length
      ? item.riskAlerts.map((r) => `<span class="risk-badge ${r.level}">${esc(r.label)} ⚠️</span>`).join('')
      : '<span class="risk-badge ok">리스크 이상 없음 ✅</span>'}
  `;

  if ($('#buyModalNaverLink')) $('#buyModalNaverLink').href = item.links?.naver || `https://finance.naver.com/item/main.naver?code=${item.code}`;
  if ($('#buyModalDartLink')) $('#buyModalDartLink').href = item.links?.dart || 'https://dart.fss.or.kr/';

  // 3줄 선정 사유 요약
  $('#buyModalSummaryBox').innerHTML = `
    <h4>✨ 선정 사유 3줄 요약 (RSI 9 · MACD 6·13·4 · 60분봉 기준)</h4>
    <ol>
      ${(item.summaryLines || []).map((line) => `<li>${esc(line)}</li>`).join('')}
    </ol>
  `;

  // 4대 영역 점수 breakdown
  const b = item.scoreBreakdown || {};
  $('#buyModalScoreGrid').innerHTML = `
    <div class="buy-score-card">
      <div class="buy-score-card-head"><span>① 거래대금 · 60분봉 수급</span><span class="buy-score-card-val">${b.tradingValue?.score ?? 0} / 25</span></div>
      <div class="small muted">${esc(b.tradingValue?.reason || '-')}</div>
    </div>
    <div class="buy-score-card">
      <div class="buy-score-card-head"><span>② 3대 지표 (일목·RSI9·MACD)</span><span class="buy-score-card-val">${b.technicals?.score ?? 0} / 35</span></div>
      <div class="small muted">${esc(b.technicals?.reason || '-')}</div>
    </div>
    <div class="buy-score-card">
      <div class="buy-score-card-head"><span>③ 테마·이슈 집중도</span><span class="buy-score-card-val">${b.theme?.score ?? 0} / 20</span></div>
      <div class="small muted">${esc(b.theme?.reason || '-')}</div>
    </div>
    <div class="buy-score-card">
      <div class="buy-score-card-head"><span>④ 뉴스·공시 재료</span><span class="buy-score-card-val">${b.materials?.score ?? 0} / 20</span></div>
      <div class="small muted">${esc(b.materials?.reason || '-')}</div>
    </div>
  `;

  // 최근 7일 공시·뉴스 목록
  const discs = item.recentDisclosures7d || [];
  const news = item.recentNews7d || [];
  const matEl = $('#buyModalMaterials');
  const matRows = [];
  for (const d of discs.slice(0, 6)) {
    matRows.push(`
      <a class="buy-mat-row ${d.sentiment === 'positive' ? 'positive' : ''}" href="${esc(d.url)}" target="_blank" rel="noopener">
        <div><span class="mat-badge disc">공시 · ${esc(d.tag)}</span><strong>${esc(d.title)}</strong></div>
        <div class="muted small">${esc(d.source)} · ${esc(d.datetime)} ↗</div>
      </a>
    `);
  }
  for (const n of news.slice(0, 6)) {
    matRows.push(`
      <a class="buy-mat-row ${n.sentiment === 'positive' ? 'positive' : ''}" href="${esc(n.url)}" target="_blank" rel="noopener">
        <div><span class="mat-badge news">뉴스 · ${esc(n.tag)}</span>${esc(n.title)}</div>
        <div class="muted small">${esc(n.office)} · ${esc(n.datetime)} ↗</div>
      </a>
    `);
  }
  matEl.innerHTML = matRows.length
    ? matRows.join('')
    : `<div class="muted small">최근 7일 내 확인된 공시·뉴스가 없습니다. (수급·차트 지표 중심)</div>`;

  // 같은 테마 비교표
  const peers = item.themePeers || [];
  $('#buyModalPeersTitle').textContent = primaryTheme
    ? `🔥 같은 테마 비교표 — #${primaryTheme.themeName} (테마 ${fmtPct(primaryTheme.themeChangeRate)})`
    : '🔥 같은 테마 내 다른 종목 비교표';

  const peersEl = $('#buyModalPeers');
  if (!peers.length) {
    peersEl.innerHTML = `<div class="muted small">당일 상위 주도 테마에 속하지 않은 개별 종목입니다.</div>`;
  } else {
    peersEl.innerHTML = `
      <table class="buy-table" style="font-size:12px;">
        <thead>
          <tr>
            <th>순위/역할</th>
            <th>종목명</th>
            <th>현재가</th>
            <th>등락률</th>
            <th>거래대금</th>
          </tr>
        </thead>
        <tbody>
          ${peers.map((p) => `
            <tr class="buy-row" data-peer-code="${esc(p.code)}" style="${p.code === item.code ? 'background:rgba(56,189,248,0.14);' : ''}">
              <td>${p.rank}위 <span class="pill" style="font-size:10px; padding:1px 5px;">${esc(p.role)}</span></td>
              <td><strong>${esc(p.name)}</strong> ${p.code === item.code ? '<span class="small" style="color:var(--accent);">(현재)</span>' : ''}</td>
              <td class="mono">${fmtNum(p.price)}원</td>
              <td class="mono ${dirClass(p.changeRate)}" style="font-weight:700;">${fmtPct(p.changeRate)}</td>
              <td class="mono">${fmtNum(p.tradingValueEok)}억</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }
}

function bindBuyCandidateEvents() {
  $('#buyRefreshBtn')?.addEventListener('click', () => loadBuyCandidates(false, true));
  $('#buyExcludedCloseBtn')?.addEventListener('click', () => $('#buyExcludedPanel')?.classList.add('hidden'));

  // Quick Section Jump Tabs
  $('#buyJumpScreenerBtn')?.addEventListener('click', () => {
    $$('[data-buy-sec]').forEach((b) => b.classList.toggle('active', b.dataset.buySec === 'screener'));
    $('#buyScreenerAnchor')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#buyJumpShadowBtn')?.addEventListener('click', () => {
    $$('[data-buy-sec]').forEach((b) => b.classList.toggle('active', b.dataset.buySec === 'shadow'));
    $('#buyNoUpperShadowSection')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('#buyPresetGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-buy-preset]');
    if (!btn) return;
    applyBuyPreset(btn.dataset.buyPreset);
  });

  $('#buyRatioSelect')?.addEventListener('change', (e) => {
    state.buyRatioMin = Number(e.target.value) || 0;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });
  $('#buyMinValSelect')?.addEventListener('change', (e) => {
    state.buyMinValEok = Number(e.target.value) || 0;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });
  $('#buyThemeSelect')?.addEventListener('change', (e) => {
    state.buyThemeFilter = e.target.value || 'ALL';
    renderBuyCandidatesListOnly();
  });
  $('#buySortSelect')?.addEventListener('change', (e) => {
    state.buySortBy = e.target.value || 'score';
    renderBuyCandidatesListOnly();
  });
  $('#buySearchInput')?.addEventListener('input', (e) => {
    state.buyQuery = e.target.value || '';
    renderBuyCandidatesListOnly();
  });
  $('#buyVol60Toggle')?.addEventListener('change', (e) => {
    state.buyVol60Only = e.target.checked;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });
  $('#buySweetSpotToggle')?.addEventListener('change', (e) => {
    state.buySweetSpotOnly = e.target.checked;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });
  $('#buyHideOverheatToggle')?.addEventListener('change', (e) => {
    state.buyHideOverheat = e.target.checked;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });
  $('#buyIncludeNearToggle')?.addEventListener('change', (e) => {
    state.buyIncludeNear = e.target.checked;
    state.buyPreset = 'custom';
    syncBuyFilterInputs();
    renderBuyCandidatesListOnly();
  });

  $$('[data-buy-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.buyViewMode = btn.dataset.buyView;
      syncBuyFilterInputs();
      renderBuyCandidatesListOnly();
    });
  });

  $('#buyTopThemesBar')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-buy-theme-no]');
    if (!chip) return;
    const no = chip.dataset.buyThemeNo;
    state.buyThemeFilter = String(state.buyThemeFilter) === String(no) ? 'ALL' : no;
    if ($('#buyThemeSelect')) $('#buyThemeSelect').value = state.buyThemeFilter;
    renderBuyCandidatesListOnly();
  });

  $('#buyClearThemeFilterBtn')?.addEventListener('click', () => {
    state.buyThemeFilter = 'ALL';
    if ($('#buyThemeSelect')) $('#buyThemeSelect').value = 'ALL';
    renderBuyCandidatesListOnly();
  });

  // Table/Card clicks (theme tag filter vs row detail modal)
  $('#buyCandidatesListWrap')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-stop-modal]')) return;
    const themeTag = e.target.closest('[data-click-theme]');
    if (themeTag) {
      e.stopPropagation();
      const no = themeTag.dataset.clickTheme;
      state.buyThemeFilter = String(state.buyThemeFilter) === String(no) ? 'ALL' : no;
      if ($('#buyThemeSelect')) $('#buyThemeSelect').value = state.buyThemeFilter;
      renderBuyCandidatesListOnly();
      showToast(state.buyThemeFilter === 'ALL' ? '테마 필터가 해제되었습니다.' : '선택한 테마 소속 종목으로 묶어봅니다.');
      return;
    }
    const row = e.target.closest('[data-buy-open]');
    if (row) {
      openBuyCandidateModal(row.dataset.buyOpen, 'day');
    }
  });

  // No-Upper-Shadow Volume Section events
  $('#buyShadowFilterBar')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-shadow-filter]');
    if (!chip) return;
    state.buyShadowFilter = chip.dataset.shadowFilter || 'ALL';
    renderBuyNoUpperShadowSection();
  });
  $('#buyShadowSortSelect')?.addEventListener('change', (e) => {
    state.buyShadowSort = e.target.value || 'volume';
    renderBuyNoUpperShadowSection();
  });
  $('#buyNoUpperShadowWrap')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-buy-open]');
    if (row) openBuyCandidateModal(row.dataset.buyOpen, 'day');
  });

  // Overview summary card click
  $('#overviewBuyBody')?.addEventListener('click', (e) => {
    const item = e.target.closest('[data-overview-buy-code]');
    if (item) openBuyCandidateModal(item.dataset.overviewBuyCode, 'day');
  });

  // Modal events
  $('#buyModalCloseBtn')?.addEventListener('click', closeBuyCandidateModal);
  $('#buyCandidateModal')?.addEventListener('click', (e) => {
    if (e.target === $('#buyCandidateModal')) closeBuyCandidateModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.buyModalCode) closeBuyCandidateModal();
  });
  $('#buyModalDeepBtn')?.addEventListener('click', () => {
    const code = state.buyModalCode;
    if (!code) return;
    closeBuyCandidateModal();
    openStockAnalyzer(code);
  });
  $$('[data-buy-modal-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.buyModalCode) return;
      openBuyCandidateModal(state.buyModalCode, btn.dataset.buyModalTf);
    });
  });
  $('#buyModalPeers')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-peer-code]');
    if (!row) return;
    openBuyCandidateModal(row.dataset.peerCode, state.buyModalTf || 'day');
  });

  // Today's Macro · Issues · Themes Dashboard Events
  $$('[data-macro-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextMode = btn.dataset.macroDate === 'yesterday' ? 'yesterday' : 'today';
      if (state.macroIssuesDateMode === nextMode && state.macroIssuesData?.dateMode === nextMode) return;
      state.macroIssuesDateMode = nextMode;
      state.macroIssuesSelectedId = null;
      syncMacroDateButtons();
      loadMacroIssues(false, false);
    });
  });

  $('#macroIssuesRefreshBtn')?.addEventListener('click', () => {
    loadMacroIssues(false, true);
  });

  const handleIssueCardClick = (e) => {
    const stockBtn = e.target.closest('[data-macro-stock-code]');
    if (stockBtn) {
      e.preventDefault();
      e.stopPropagation();
      openStockAnalyzer(stockBtn.dataset.macroStockCode);
      return;
    }
    const card = e.target.closest('[data-issue-id]');
    if (!card) return;
    const id = card.dataset.issueId;
    state.macroIssuesSelectedId = state.macroIssuesSelectedId === id ? null : id;
    renderMacroIssueColumns();
    renderMacroLinkTable();
    renderMacroStrongThemes();
    if (state.macroIssuesSelectedId) {
      $('#macroLinkTableSection')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  };
  $('#domesticIssuesTop5')?.addEventListener('click', handleIssueCardClick);
  $('#globalIssuesTop5')?.addEventListener('click', handleIssueCardClick);

  $$('[data-link-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.macroIssuesRegionFilter = btn.dataset.linkFilter || 'ALL';
      state.macroIssuesSelectedId = null;
      $$('[data-link-filter]').forEach((b) => b.classList.toggle('active', b === btn));
      renderMacroIssueColumns();
      renderMacroLinkTable();
      renderMacroStrongThemes();
    });
  });

  $('#macroClearIssueFilterBtn')?.addEventListener('click', () => {
    state.macroIssuesSelectedId = null;
    renderMacroIssueColumns();
    renderMacroLinkTable();
    renderMacroStrongThemes();
  });

  $('#macroLinkTableBody')?.addEventListener('click', (e) => {
    const stockBtn = e.target.closest('[data-macro-stock-code]');
    if (stockBtn) {
      e.preventDefault();
      openStockAnalyzer(stockBtn.dataset.macroStockCode);
    }
  });

  $('#macroStrongThemesGrid')?.addEventListener('click', (e) => {
    const stockBtn = e.target.closest('[data-macro-stock-code]');
    if (stockBtn) {
      e.preventDefault();
      e.stopPropagation();
      openStockAnalyzer(stockBtn.dataset.macroStockCode);
      return;
    }
    const card = e.target.closest('[data-strong-theme-issue-id]');
    const linkedId = card?.dataset.strongThemeIssueId;
    if (linkedId) {
      state.macroIssuesSelectedId = state.macroIssuesSelectedId === linkedId ? null : linkedId;
      renderMacroIssueColumns();
      renderMacroLinkTable();
      renderMacroStrongThemes();
      const targetCard = document.querySelector(`[data-issue-id="${CSS.escape(linkedId)}"]`);
      targetCard?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  });
}

// ---------- Today's Macro · Issues · Themes Integrated Dashboard ----------
function syncMacroDateButtons() {
  $$('[data-macro-date]').forEach((b) => {
    b.classList.toggle('active', b.dataset.macroDate === state.macroIssuesDateMode);
  });
}

function fmtMacroVal(item, val) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  const num = Number(val);
  if (item.isNetFlow) {
    const sign = num > 0 ? '+' : '';
    return `${sign}${Math.round(num).toLocaleString('ko-KR')}억`;
  }
  const d = item.decimals ?? 2;
  const formatted = num.toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d });
  if (item.unit === '%') return `${formatted}%`;
  if (item.unit === '원') return `${formatted}원`;
  if (item.unit === 'USD') return `$${formatted}`;
  return formatted;
}

function fmtMacroDeltaBadge(item) {
  if (item.isNetFlow) {
    const curr = item.currValue;
    const prev = item.prevValue;
    if (curr === null || curr === undefined) return { cls: 'flat', text: '─ 데이터 없음' };
    const delta = prev !== null && prev !== undefined ? curr - prev : null;
    const cls = curr > 0 ? 'up' : curr < 0 ? 'down' : 'flat';
    const arrow = curr > 0 ? '▲' : curr < 0 ? '▼' : '─';
    const deltaStr = delta !== null ? `전일비 ${delta > 0 ? '+' : ''}${Math.round(delta).toLocaleString('ko-KR')}억` : '당일 합산';
    return { cls, text: `${arrow} ${deltaStr}` };
  }
  if (item.changeRate === null || item.changeRate === undefined) {
    return { cls: 'flat', text: '─ 변동 없음' };
  }
  const rate = Number(item.changeRate);
  const cls = rate > 0 ? 'up' : rate < 0 ? 'down' : 'flat';
  const arrow = rate > 0 ? '▲' : rate < 0 ? '▼' : '─';
  const sign = rate > 0 ? '+' : '';
  if (item.isYieldBp && item.subText) {
    return { cls, text: `${arrow} ${sign}${rate.toFixed(2)}% (${item.subText})` };
  }
  return { cls, text: `${arrow} ${sign}${rate.toFixed(2)}%` };
}

function renderMacroCompareBar() {
  const data = state.macroIssuesData;
  const grid = $('#macroCompareGrid');
  if (!data || !grid) return;

  const macroBar = data.macroBar || {};
  const modeBadge = $('#macroModeBadge');
  if (modeBadge) modeBadge.textContent = macroBar.dateModeLabel || (data.dateMode === 'yesterday' ? '어제 기준' : '오늘 기준');

  const summaryEl = $('#macroSummaryLine');
  if (summaryEl) summaryEl.textContent = macroBar.summaryLine || '매크로 비교 요약을 불러왔습니다.';

  const slotPill = $('#macroIssuesSlotPill');
  if (slotPill) {
    slotPill.textContent = data.cacheSlot?.slotLabel || '실시간 기준';
  }

  // Highlight active schedule slot chip (08:30 / 15:45 / 20:00)
  const slotId = data.cacheSlot?.slotId || '';
  $$('[data-slot-mark]').forEach((chip) => {
    const mark = chip.dataset.slotMark;
    const isActive =
      (mark === '0830' && slotId === 'SLOT_0830') ||
      (mark === '1545' && slotId === 'SLOT_1545') ||
      (mark === '2000' && (slotId === 'SLOT_2000' || slotId === 'PRE_0830'));
    chip.classList.toggle('active', isActive);
  });

  const items = macroBar.items || [];
  if (!items.length) {
    grid.innerHTML = '<div class="muted small">표시할 매크로 지표가 없습니다.</div>';
    return;
  }

  grid.innerHTML = items.map((item) => {
    const delta = fmtMacroDeltaBadge(item);
    const borderCls = delta.cls === 'up' ? 'up-border' : delta.cls === 'down' ? 'down-border' : 'flat-border';
    const currCls = item.isNetFlow
      ? (item.currValue > 0 ? 'up' : item.currValue < 0 ? 'down' : '')
      : (delta.cls === 'up' ? 'up' : delta.cls === 'down' ? 'down' : '');
    const subInfo = item.isYieldBp
      ? (item.currDate ? `기준일 ${item.currDate}` : item.source)
      : (item.subText || (item.currDate ? `기준 ${item.currDate}` : item.source));

    return `
      <div class="macro-card ${borderCls}">
        <div class="macro-card-top">
          <span class="macro-card-name">${esc(item.name)}</span>
          <span class="macro-card-src">${esc(item.source || '')}</span>
        </div>
        <div class="macro-card-values">
          <div class="macro-val-col">
            <span class="macro-val-label">${esc(item.prevLabel || '어제')}</span>
            <span class="macro-val-prev">${esc(fmtMacroVal(item, item.prevValue))}</span>
          </div>
          <span class="macro-val-arrow">→</span>
          <div class="macro-val-col right">
            <span class="macro-val-label">${esc(item.currLabel || '오늘')}</span>
            <span class="macro-val-curr ${currCls}">${esc(fmtMacroVal(item, item.currValue))}</span>
          </div>
        </div>
        <div class="macro-card-bottom">
          <span class="macro-delta-badge ${delta.cls}">${esc(delta.text)}</span>
          <span class="macro-card-sub" title="${esc(subInfo || '')}">${esc(subInfo || '')}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderSingleIssueList(container, issues) {
  if (!container) return;
  if (!issues || !issues.length) {
    container.innerHTML = '<div class="muted small">집계된 이슈가 없습니다.</div>';
    return;
  }

  container.innerHTML = issues.map((iss) => {
    const selected = state.macroIssuesSelectedId === iss.id ? 'selected' : '';
    const rankCls = iss.rank <= 3 ? `rank-${iss.rank}` : '';
    const sentCls = iss.sentimentCode === 'positive' ? 'positive' : iss.sentimentCode === 'negative' ? 'negative' : 'mixed';
    const sentIcon = iss.sentimentCode === 'positive' ? '▲' : iss.sentimentCode === 'negative' ? '▼' : '◆';
    const dupLabel = iss.articleCount >= 2 ? `관련 보도 ${iss.articleCount}건 통합` : '핵심 이슈';
    const strongRankBadge = iss.linkedThemeRank
      ? `<span class="issue-strong-rank-badge">🔥 강세 테마 #${iss.linkedThemeRank}</span>`
      : '';
    const sourceBadgesHtml = (iss.sourceBadges || [])
      .filter((b) => !b.startsWith('강세 테마'))
      .slice(0, 2)
      .map((b) => `<span class="issue-source-badge">${esc(b)}</span>`)
      .join('');
    const relatedNames = (iss.relatedThemes || []).slice(0, 2).map((r) => r.name);
    const themeRateHtml = iss.linkedThemeName
      ? `<span class="mono ${dirClass(iss.linkedThemeRate)}">${esc(iss.linkedThemeName)} ${fmtPct(iss.linkedThemeRate)}</span>`
      : '';
    const repStocksHtml = (iss.representativeStocks || []).slice(0, 3).map((st) => `
      <button type="button" class="issue-mini-stock" data-macro-stock-code="${esc(st.code)}" title="${esc(st.name)} 심층 분석">
        <span>${esc(st.name)}</span>
        <span class="mono ${dirClass(st.changeRate)}">${fmtPct(st.changeRate)}</span>
      </button>
    `).join('');

    return `
      <article class="issue-card ${selected} ${iss.isStrongThemeBacktrack ? 'strong-theme-linked' : ''}" data-issue-id="${esc(iss.id)}" tabindex="0" role="button" aria-pressed="${selected ? 'true' : 'false'}">
        <div class="issue-card-head">
          <div class="issue-rank-title-wrap">
            <span class="issue-rank-badge ${rankCls}">${iss.rank}</span>
            <h3 class="issue-title">${esc(iss.title)}</h3>
          </div>
          <span class="sentiment-pill ${sentCls}">${sentIcon} ${esc(iss.sentiment)}</span>
        </div>
        ${(strongRankBadge || sourceBadgesHtml || relatedNames.length) ? `
          <div class="issue-context-badges">
            ${strongRankBadge}
            ${sourceBadgesHtml}
            ${relatedNames.length ? `<span class="theme-related-badge">🧩 연관 테마: ${esc(relatedNames.join(' · '))}</span>` : ''}
          </div>
        ` : ''}
        <p class="issue-summary">${esc(iss.impactSummary)}</p>
        ${repStocksHtml ? `<div class="issue-mini-stocks">${repStocksHtml}</div>` : ''}
        <div class="issue-card-foot">
          <div class="issue-tags">
            ${(iss.tags || []).map((t) => `<span class="issue-tag">#${esc(t)}</span>`).join('')}
          </div>
          <div class="issue-meta-mini">
            <span>${esc(dupLabel)}</span>
            ${themeRateHtml}
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderMacroIssueColumns() {
  const data = state.macroIssuesData;
  if (!data) return;
  renderSingleIssueList($('#domesticIssuesTop5'), data.domesticTop5 || []);
  renderSingleIssueList($('#globalIssuesTop5'), data.globalTop5 || []);
  const domBadge = $('#domesticIssuesCountBadge');
  const gloBadge = $('#globalIssuesCountBadge');
  if (domBadge) domBadge.textContent = `국내 ${(data.domesticTop5 || []).length}건`;
  if (gloBadge) gloBadge.textContent = `해외 ${(data.globalTop5 || []).length}건`;
}

function renderMacroLinkTable() {
  const data = state.macroIssuesData;
  const tbody = $('#macroLinkTableBody');
  const clearBtn = $('#macroClearIssueFilterBtn');
  const banner = $('#macroSelectedIssueBanner');
  if (!data || !tbody) return;

  const allLinks = data.issueThemeLinks || [];
  let rows = allLinks;

  if (state.macroIssuesSelectedId) {
    rows = allLinks.filter((r) => r.issueId === state.macroIssuesSelectedId);
    clearBtn?.classList.remove('hidden');
    if (banner && rows[0]) {
      banner.classList.remove('hidden');
      const relStr = (rows[0].relatedThemes || []).length
        ? ` · 연관 테마: ${rows[0].relatedThemes.slice(0, 2).map((x) => x.name).join(', ')}`
        : '';
      banner.innerHTML = `
        <span>선택된 이슈: <strong>[${esc(rows[0].regionLabel)} #${rows[0].rank}] ${esc(rows[0].issueTitle)}</strong> → 연결 테마 <strong>${esc(rows[0].themeName)}</strong> (${fmtPct(rows[0].themeAvgChangeRate)})${esc(relStr)}</span>
        <span class="muted small">상단 이슈 카드를 다시 누르거나 [선택 이슈 해제]를 누르면 전체 TOP 10을 볼 수 있습니다.</span>
      `;
    }
  } else {
    clearBtn?.classList.add('hidden');
    banner?.classList.add('hidden');
    if (state.macroIssuesRegionFilter !== 'ALL') {
      rows = allLinks.filter((r) => r.region === state.macroIssuesRegionFilter);
    }
  }

  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="4" class="muted small" style="text-align:center; padding:24px;">조건에 맞는 이슈-테마 연결 데이터가 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = rows.map((row) => {
    const sentCls = row.sentimentCode === 'positive' ? 'positive' : row.sentimentCode === 'negative' ? 'negative' : 'mixed';
    const sentIcon = row.sentimentCode === 'positive' ? '▲' : row.sentimentCode === 'negative' ? '▼' : '◆';
    const rateCls = dirClass(row.themeAvgChangeRate);
    const rateArrow = row.themeAvgChangeRate > 0 ? '▲' : row.themeAvgChangeRate < 0 ? '▼' : '─';
    const highlighted = state.macroIssuesSelectedId === row.issueId ? 'highlighted' : '';
    const relThemes = (row.relatedThemes || []).slice(0, 2);

    const stocksHtml = (row.stocks || []).map((st) => {
      const stCls = dirClass(st.changeRate);
      return `
        <button type="button" class="link-stock-pill" data-macro-stock-code="${esc(st.code)}" title="${esc(st.name)} (${esc(st.code)}) 심층 분석 열기">
          <span class="link-stock-name">${esc(st.name)}</span>
          <span class="link-stock-rate ${stCls}">${fmtPct(st.changeRate)}</span>
          <span class="link-stock-val">${esc(st.tradingValueText || `${st.tradingValueEok ?? 0}억`)}</span>
        </button>
      `;
    }).join('');

    return `
      <tr class="macro-link-row ${highlighted}">
        <td>
          <div class="link-issue-cell">
            <div class="link-issue-badges">
              <span class="region-chip ${row.region}">${esc(row.regionLabel)} #${row.rank}</span>
              <span class="sentiment-pill ${sentCls}">${sentIcon} ${esc(row.sentiment)}</span>
              ${row.themeRank ? `<span class="issue-strong-rank-badge">강세 #${row.themeRank}</span>` : ''}
            </div>
            <div class="link-issue-title">${esc(row.issueTitle)}</div>
          </div>
        </td>
        <td>
          <div class="link-theme-cell">
            <a class="link-theme-name" href="${esc(row.themeSourceUrl || '#')}" target="_blank" rel="noopener">${esc(row.themeName)} ↗</a>
            <span class="link-theme-breadth">상승 ${row.themeRiseCount ?? 0} · 하락 ${row.themeFallCount ?? 0} (총 ${row.themeTotalCount ?? 0})</span>
            ${relThemes.length ? `<span class="theme-related-badge">🧩 연관: ${relThemes.map((r) => `${esc(r.name)}${r.rank ? `(#${r.rank})` : ''}`).join(' · ')}</span>` : ''}
          </div>
        </td>
        <td style="text-align:right;">
          <span class="link-rate-val ${rateCls}">${rateArrow} ${fmtPct(row.themeAvgChangeRate)}</span>
        </td>
        <td>
          <div class="link-stocks-wrap">
            ${stocksHtml || '<span class="muted small">연결 종목 집계 중</span>'}
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function renderMacroStrongThemes() {
  const data = state.macroIssuesData;
  const grid = $('#macroStrongThemesGrid');
  if (!data || !grid) return;

  const themes = data.strongThemeRankings || [];
  const metaEl = $('#macroStrongThemesMeta');
  if (metaEl) {
    const linkedCnt = themes.filter((t) => (t.linkedIssueIds || []).length > 0).length;
    const groupedCnt = themes.filter((t) => (t.relatedThemes || []).length > 0).length;
    metaEl.textContent = `이슈 매칭 ${linkedCnt}개 · 유사 테마 연결 ${groupedCnt}개`;
  }

  if (!themes.length) {
    grid.innerHTML = '<div class="muted small">오늘 강세 테마 순위 데이터가 없습니다.</div>';
    return;
  }

  // Find selected issue's linked themeNo / themeGroupId for bidirectional highlight
  const allIssues = [...(data.domesticTop5 || []), ...(data.globalTop5 || [])];
  const selectedIss = state.macroIssuesSelectedId
    ? allIssues.find((x) => x.id === state.macroIssuesSelectedId)
    : null;

  grid.innerHTML = themes.map((th) => {
    const medalCls = th.rank === 1 ? 'r1' : th.rank === 2 ? 'r2' : th.rank === 3 ? 'r3' : '';
    const medalText = th.rank === 1 ? '🥇 1위' : th.rank === 2 ? '🥈 2위' : th.rank === 3 ? '🥉 3위' : `${th.rank}위`;
    const isLinkedSelected = Boolean(
      selectedIss && (
        (th.linkedIssueIds || []).includes(selectedIss.id) ||
        (selectedIss.linkedThemeNo && String(selectedIss.linkedThemeNo) === String(th.no)) ||
        (selectedIss.themeGroupId && th.themeGroupId && selectedIss.themeGroupId === th.themeGroupId)
      )
    );
    const primaryIssueId = th.commonIssueId || (th.linkedIssueIds || [])[0] || '';
    const relThemes = (th.relatedThemes || []).slice(0, 2);
    const overlapStocks = (th.overlapStocks || []).slice(0, 3);

    return `
      <div class="macro-strong-theme-card ${isLinkedSelected ? 'linked-highlight' : ''} ${primaryIssueId ? 'clickable' : ''}" ${primaryIssueId ? `data-strong-theme-issue-id="${esc(primaryIssueId)}"` : ''}>
        <div class="macro-strong-theme-head">
          <div class="macro-strong-theme-title-wrap">
            <span class="rank-medal ${medalCls}">${medalText}</span>
            <strong class="macro-strong-theme-name">${esc(th.name)}</strong>
          </div>
          <span class="mono ${dirClass(th.changeRate)}" style="font-weight:800; font-size:13.5px; flex-shrink:0;">${fmtPct(th.changeRate)}</span>
        </div>
        <div class="macro-strong-theme-breadth muted small">
          <span>상승 <strong class="up">${th.riseCount}</strong> · 하락 ${th.fallCount} (총 ${th.totalCount}종목)</span>
          ${primaryIssueId ? '<span class="macro-issue-jump-hint">연결 이슈 보기 ↑</span>' : ''}
        </div>
        ${(th.commonIssueLabel || relThemes.length) ? `
          <div class="theme-relation-badges">
            ${th.commonIssueLabel ? `<span class="theme-common-issue-badge" title="${esc(th.commonIssueLabel)}">🔗 공통 이슈: ${esc(th.commonIssueLabel)}</span>` : ''}
            ${relThemes.length ? `<span class="theme-related-badge" title="공통 대장주: ${esc(overlapStocks.join(', '))}">🧩 연관 테마: ${relThemes.map((r) => `${esc(r.name)}(#${r.rank})`).join(' · ')}${overlapStocks.length ? ` · ${esc(overlapStocks.slice(0, 2).join('·'))}` : ''}</span>` : ''}
          </div>
        ` : ''}
        <div class="macro-strong-theme-stocks">
          ${(th.stocks || []).slice(0, 4).map((st) => `
            <button type="button" class="issue-mini-stock" data-macro-stock-code="${esc(st.code)}" title="${esc(st.name)} 심층 분석">
              <span>${esc(st.name)}</span>
              <span class="mono ${dirClass(st.changeRate)}">${fmtPct(st.changeRate)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `;
  }).join('');
}

function renderMacroIssues() {
  const data = state.macroIssuesData;
  if (!data) return;

  syncMacroDateButtons();
  renderMacroCompareBar();
  renderMacroIssueColumns();
  renderMacroLinkTable();
  renderMacroStrongThemes();

  // Keep Morning Watch's Strong Theme Cards synced with latest common issue labels
  if (state.morningData) {
    renderMorningWatch(state.morningData);
  }

  const updatedEl = $('#macroUpdatedAtText');
  if (updatedEl) updatedEl.textContent = data.updatedAtKst || fmtTime(data.updatedAt);

  const slotEl = $('#macroCacheSlotText');
  if (slotEl) slotEl.textContent = data.cacheSlot?.slotLabel || '실시간 기준';

  const navBadge = $('#navMacroIssuesBadge');
  if (navBadge) {
    const domCnt = data.domesticTop5?.length || 0;
    const gloCnt = data.globalTop5?.length || 0;
    navBadge.textContent = `${domCnt}+${gloCnt}`;
  }
}

async function loadMacroIssues(silent = false, forceRefresh = false) {
  const btn = $('#macroIssuesRefreshBtn');
  if (!silent && btn) {
    btn.disabled = true;
    btn.textContent = '↻ 갱신 중...';
  }
  if (!silent && !state.macroIssuesData) {
    const grid = $('#macroCompareGrid');
    if (grid) grid.innerHTML = '<div class="loading-box"><div class="spinner"></div>어제 vs 오늘 매크로·이슈·테마 통합 데이터 수집 중...</div>';
  }

  try {
    const qs = new URLSearchParams({ date: state.macroIssuesDateMode });
    if (forceRefresh) qs.set('refresh', '1');
    const data = await apiGet(`/api/macro-issues?${qs.toString()}`);
    state.macroIssuesData = data;
    state.macroIssuesLastSlotKey = data.cacheSlot?.slotKey || null;
    state.lastLoadedAt['macro-issues'] = Date.now();
    renderMacroIssues();
    if (forceRefresh && !silent) {
      showToast(`매크로·이슈·테마 데이터가 최신 기준으로 갱신되었습니다 (${data.updatedAtKst || ''}).`);
    }
  } catch (err) {
    console.error('[MacroIssues Error]', err);
    if (!silent) {
      showToast(`매크로·이슈 데이터 조회 실패: ${err.message}`);
    }
  } finally {
    if (!silent && btn) {
      btn.disabled = false;
      btn.textContent = '↻ 즉시 갱신';
    }
  }
}

function updateAutoRefreshBadge() {
  const badge = $('#autoRefreshBadge');
  if (!badge) return;
  badge.textContent = state.autoRefreshEnabled ? `자동 ${state.autoRefreshSec}초` : '자동 OFF';
}

async function refreshActiveTab(silent = true) {
  if (state.isAutoRefreshing && silent) return;
  state.isAutoRefreshing = true;
  try {
    const tab = state.activeTab;
    if (tab === 'overview') {
      const jobs = [loadGlobal(silent)];
      if (!silent || isTabStale('premarket', 45_000)) jobs.push(loadPreMarket(silent));
      if (!silent || isTabStale('surge20', 45_000)) jobs.push(loadSurge20(silent));
      await Promise.all(jobs);
    } else if (tab === 'macro-issues') {
      await loadMacroIssues(silent, !silent);
    } else if (tab === 'daily-observation') {
      await loadDailyObservation(silent, !silent);
      await loadDailyObservationRecords(true);
    } else if (tab === 'buy-candidates') {
      await loadBuyCandidates(silent, !silent);
    } else if (tab === 'global') {
      await loadGlobal(silent);
    } else if (tab === 'surge20') {
      await loadSurge20(silent);
    } else if (tab === 'premarket') {
      await loadPreMarket(silent);
    } else if (tab === 'etf') {
      await loadEtfs(silent);
    } else if (tab === 'foreign-buy') {
      await loadForeignBuy(silent);
    } else if (tab === 'export-growth') {
      if (!silent || isTabStale('export-growth', 120_000)) await loadExportGrowth(silent);
    } else if (tab === 'pullback') {
      if (!silent || isTabStale('pullback', 60_000)) await loadPullbackWatch(silent);
    } else if (tab === 'morning') {
      await loadMorningWatch(silent);
    } else if (tab === 'aftermarket') {
      await loadAfterMarketSurge(silent);
    } else if (tab === 'options') {
      await loadOptionsPosition(silent);
    } else if (tab === 'semi-longshort') {
      await loadSemiLongShort(silent);
    } else if (tab === 'calendar') {
      if (!silent) await loadCalendar();
    } else if (tab === 'stock' && state.currentStock?.meta?.code) {
      await loadDeepStock(state.currentStock.meta.code, { recordHistory: false, silent });
    } else if (tab === 'integrations') {
      await loadHealthAndConfig();
    }
  } finally {
    state.isAutoRefreshing = false;
  }
}

function startAutoRefreshTimer(sec = state.autoRefreshSec) {
  state.autoRefreshSec = Math.max(15, Math.min(600, Number(sec) || 30));
  updateAutoRefreshBadge();
  if (state.autoRefreshTimer) {
    clearInterval(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
  }
  if (!state.autoRefreshEnabled) return;

  state.autoRefreshTimer = setInterval(() => {
    if (document.hidden || !state.autoRefreshEnabled) return;
    // Morning & Options tabs have their own dedicated live monitors when active
    if (state.activeTab === 'morning' && $('#morningAutoToggle')?.checked) return;
    if (state.activeTab === 'options' && $('#optionsAutoToggle')?.checked) return;
    if (state.activeTab === 'buy-candidates') return; // Buy candidates uses 5-min intraday monitor
    if (state.activeTab === 'macro-issues') return; // Macro-Issues uses 08:30 / 15:45 / 20:00 & dedicated auto monitor
    if (state.activeTab === 'daily-observation') return; // Daily observation refreshes on demand / tab switch
    refreshActiveTab(true);
  }, state.autoRefreshSec * 1000);
}

function startBackgroundMonitors() {
  // 0) Global Active-Tab Auto-Refresh Timer (uses configured autoRefreshSec)
  startAutoRefreshTimer(state.autoRefreshSec);

  // 1) Foreigner Options Position Live Change Detector (polls every 30s when enabled)
  if (state.optionsTimer) clearInterval(state.optionsTimer);
  state.optionsTimer = setInterval(() => {
    if (!document.hidden && $('#optionsAutoToggle')?.checked) {
      loadOptionsPosition(true);
    }
  }, 30_000);

  // 2) Morning Strong Stocks Auto-Refresh (polls every 30s while Morning tab is open & enabled)
  if (state.morningTimer) clearInterval(state.morningTimer);
  state.morningTimer = setInterval(() => {
    if (!document.hidden && state.activeTab === 'morning' && $('#morningAutoToggle')?.checked) {
      loadMorningWatch(true);
    }
  }, 30_000);

  // 3) Buy Candidates Screener Intraday Auto-Refresh (every 5 minutes during 09:10~15:20 KST)
  if (state.buyTimer) clearInterval(state.buyTimer);
  state.buyTimer = setInterval(() => {
    if (document.hidden || !$('#buyAutoToggle')?.checked) return;
    const nowKst = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
    const [hh, mm] = nowKst.split(' ')[1].split(':').map(Number);
    const hhmm = hh * 100 + mm;
    if (hhmm >= 910 && hhmm <= 1525 && (state.activeTab === 'buy-candidates' || state.activeTab === 'overview')) {
      loadBuyCandidates(true, true);
    }
  }, 300_000);
  // 4) Macro · Issues · Themes Scheduled Slot Monitor (08:30 / 15:45 / 20:00 KST + 5-min active refresh)
  if (state.macroIssuesTimer) clearInterval(state.macroIssuesTimer);
  state.macroIssuesTimer = setInterval(() => {
    if (document.hidden || !$('#macroIssuesAutoToggle')?.checked) return;
    const nowKst = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
    const [dPart, tPart] = nowKst.split(' ');
    const [hh, mm] = tPart.split(':').map(Number);
    const hhmm = hh * 100 + mm;
    const expectedSlot = hhmm < 830
      ? `${dPart}_PRE0830`
      : hhmm < 1545
        ? `${dPart}_0830`
        : hhmm < 2000
          ? `${dPart}_1545`
          : `${dPart}_2000`;
    const slotChanged = Boolean(state.macroIssuesLastSlotKey && state.macroIssuesLastSlotKey !== expectedSlot);
    if (slotChanged || (state.activeTab === 'macro-issues' && isTabStale('macro-issues', 300_000))) {
      loadMacroIssues(true, slotChanged);
    }
  }, 60_000);
}

function stopBackgroundMonitors() {
  if (state.autoRefreshTimer) {
    clearInterval(state.autoRefreshTimer);
    state.autoRefreshTimer = null;
  }
  if (state.optionsTimer) {
    clearInterval(state.optionsTimer);
    state.optionsTimer = null;
  }
  if (state.morningTimer) {
    clearInterval(state.morningTimer);
    state.morningTimer = null;
  }
  if (state.buyTimer) {
    clearInterval(state.buyTimer);
    state.buyTimer = null;
  }
  if (state.macroIssuesTimer) {
    clearInterval(state.macroIssuesTimer);
    state.macroIssuesTimer = null;
  }
}

function showAuthError(msg) {
  const errEl = $('#loginError');
  const card = $('#authCard');
  if (!errEl) return;
  if (!msg) {
    errEl.textContent = '';
    errEl.classList.add('hidden');
    return;
  }
  errEl.textContent = msg;
  errEl.classList.remove('hidden');
  if (card) {
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  }
}

function showAuthGate(errorMsg = '') {
  stopBackgroundMonitors();
  state.authUser = null;
  $('#appShell')?.classList.add('hidden');
  $('#authGate')?.classList.remove('hidden');
  showAuthError(errorMsg);
  const pwInput = $('#loginPassword');
  if (pwInput) {
    pwInput.value = '';
    pwInput.type = 'password';
  }
  const eyeBtn = $('#togglePasswordBtn');
  if (eyeBtn) {
    eyeBtn.textContent = '👁';
    eyeBtn.title = '비밀번호 보기';
  }
  const userInput = $('#loginUsername');
  if (userInput) {
    if (!userInput.value) userInput.focus();
    else pwInput?.focus();
  }
}

function showAppShell(username) {
  state.authUser = username;
  const badge = $('#authUserBadge');
  if (badge) badge.textContent = `👤 ${username}`;
  showAuthError('');
  $('#authGate')?.classList.add('hidden');
  $('#appShell')?.classList.remove('hidden');
}

async function startAuthenticatedApp() {
  if (!state.appInitialized) {
    startClock();
    initSearch();
    bindEvents();
    state.appInitialized = true;
  }
  startBackgroundMonitors();
  // Initial load: Global + PreMarket + Surge20 first, plus After-Market 5%+, Export/Growth, Foreign-Buy & Options baseline in background
  await Promise.all([loadGlobal(), loadPreMarket(), loadSurge20()]);
  loadMacroIssues(true, false);
  loadBuyCandidates(true);
  loadAfterMarketSurge(true);
  loadExportGrowth();
  loadForeignBuy();
  loadOptionsPosition(true);
  loadSemiLongShort(true);
  await loadHealthAndConfig();
}

function bindAuthEvents() {
  if (state.authBound) return;
  state.authBound = true;

  const form = $('#loginForm');
  const userInput = $('#loginUsername');
  const pwInput = $('#loginPassword');
  const submitBtn = $('#loginSubmitBtn');
  const eyeBtn = $('#togglePasswordBtn');

  eyeBtn?.addEventListener('click', () => {
    if (!pwInput) return;
    const isHidden = pwInput.type === 'password';
    pwInput.type = isHidden ? 'text' : 'password';
    eyeBtn.textContent = isHidden ? '🙈' : '👁';
    eyeBtn.title = isHidden ? '비밀번호 숨기기' : '비밀번호 보기';
    pwInput.focus();
  });

  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = (userInput?.value || '').trim();
    const password = pwInput?.value || '';

    if (!username || !password) {
      showAuthError('아이디와 비밀번호를 모두 입력해주세요.');
      (!username ? userInput : pwInput)?.focus();
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '로그인 확인 중...';
    }
    showAuthError('');

    let loginResult = null;
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const data = await safeParseJson(res);
      if (!res.ok) {
        showAuthError(data.error || '아이디 또는 비밀번호가 올바르지 않습니다.');
        if (pwInput) {
          pwInput.value = '';
          pwInput.focus();
        }
        return;
      }
      loginResult = data;
    } catch {
      showAuthError('서버와 연결할 수 없습니다. 잠시 후 다시 시도해주세요.');
      return;
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '로그인';
      }
    }

    if (loginResult?.token) {
      saveAuthToken(loginResult.token);
    }
    if (pwInput) pwInput.value = '';
    showAppShell(loginResult?.username || username);
    showToast(`${loginResult?.username || username}님, 환영합니다. 전체 기능이 열렸습니다.`);
    try {
      await startAuthenticatedApp();
    } catch (err) {
      console.error('[App Init Error]', err);
    }
  });

  $('#logoutBtn')?.addEventListener('click', async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: buildAuthHeaders()
      });
    } catch {
      // ignore network error on logout
    }
    clearAuthToken();
    if (userInput) userInput.value = '';
    showAuthGate();
    showToast('로그아웃되었습니다.');
  });

  window.addEventListener('storage', (e) => {
    if (e.key !== AUTH_TOKEN_STORAGE_KEY) return;
    if (e.newValue) {
      state.authToken = e.newValue;
      if (!state.authUser) {
        boot();
      }
    } else if (state.authUser) {
      state.authToken = null;
      showAuthGate();
    }
  });
}

async function boot() {
  bindAuthEvents();
  const savedToken = loadAuthToken();
  if (savedToken) {
    // Already unlocked on initial entry: open immediately without blocking on auth check
    showAppShell(state.authUser || 'min');
    try {
      await startAuthenticatedApp();
    } catch (err) {
      console.error('[Boot Init Error]', err);
    }
    return;
  }
  try {
    const res = await fetch('/api/auth/me', {
      credentials: 'same-origin',
      headers: buildAuthHeaders()
    });
    const data = await safeParseJson(res);
    if (res.ok && data.authenticated) {
      if (data.token) saveAuthToken(data.token);
      showAppShell(data.username || 'min');
      try {
        await startAuthenticatedApp();
      } catch (err) {
        console.error('[Boot Init Error]', err);
      }
      return;
    }
  } catch {
    // Fall through to initial entry login screen
  }
  showAuthGate();
}

// ============================================================
// 오늘의 관찰 종목 (주도 테마 내 A등급 최대 20개 · 변화감지 · 분석카드 · 기록/성적표 · 유튜브 변환)
// ============================================================
const OBS_CHART_CONFIGS = [
  { id: 'obs_sma5', type: 'SMA', enabled: true, period: 5, color: '#f59e0b' },
  { id: 'obs_sma20', type: 'SMA', enabled: true, period: 20, color: '#38bdf8' },
  { id: 'obs_sma60', type: 'SMA', enabled: true, period: 60, color: '#a855f7' },
  { id: 'obs_sma120', type: 'SMA', enabled: true, period: 120, color: '#10b981' },
  { id: 'obs_vol', type: 'VOLUME', enabled: true, maPeriod: 20, color: '#38bdf8' },
  { id: 'obs_rsi', type: 'RSI', enabled: true, period: 14, overbought: 70, oversold: 30, color: '#c084fc' }
];

const OBS_SOURCE_LABELS = {
  buy_candidates: '매수후보',
  premarket: '장전후보',
  export_growth: '수출성장',
  foreign_buy: '외인수급'
};

const OBS_LOCAL_BACKUP_KEY = 'kstock_daily_obs_backup_v1';

function loadObsLocalBackupMap() {
  try {
    const raw = localStorage.getItem(OBS_LOCAL_BACKUP_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveObsSnapshotToLocalBackup(payload) {
  if (!payload || payload.ok === false || !payload.date || !Array.isArray(payload.items)) return;
  try {
    const map = loadObsLocalBackupMap();
    map[payload.date] = {
      date: payload.date,
      updatedAt: payload.updatedAt,
      updatedAtKst: payload.updatedAtKst,
      leadingThemes: payload.leadingThemes || [],
      sourceStats: payload.sourceStats || {},
      summary: payload.summary || {},
      items: payload.items || [],
      droppedItems: payload.droppedItems || [],
      gradeChanges: payload.gradeChanges || { upgradedBtoA: [], downgradedAtoB: [], totalCount: 0 }
    };
    const dates = Object.keys(map).sort();
    while (dates.length > 30) {
      delete map[dates.shift()];
    }
    localStorage.setItem(OBS_LOCAL_BACKUP_KEY, JSON.stringify(map));
  } catch {
    // 브라우저 저장 용량 초과/차단 시 무시 (서버 DB가 기본 저장소)
  }
}

function getObsNavigableDates(data) {
  const todayDate = data?.todayDate || null;
  const serverDates = Array.isArray(data?.availableDates) ? data.availableDates : [];
  const pastServerDates = serverDates.filter((d) => d && d !== todayDate);
  const localMap = loadObsLocalBackupMap();
  const browserOnlyDates = Object.keys(localMap)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== todayDate && !serverDates.includes(d))
    .sort()
    .reverse();

  return {
    todayDate,
    orderedValues: ['today', ...pastServerDates, ...browserOnlyDates],
    pastServerDates,
    browserOnlyDates
  };
}

function fmtShortDateMd(dateStr) {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.length < 10) return dateStr || '-';
  return `${dateStr.slice(5, 7)}/${dateStr.slice(8, 10)}`;
}

async function loadDailyObservationHistoryMatrix(days = 7) {
  try {
    const res = await apiGet(`/api/daily-observation/history?days=${encodeURIComponent(days)}`);
    if (res?.ok) {
      state.dailyObsRankHistoryData = res;
      renderDailyObservationRankHistory();
    }
  } catch (err) {
    console.error('[DailyObs History Error]', err);
  }
}

async function copyTextToClipboard(text, label = '내용') {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    showToast(`${label}이(가) 클립보드에 복사되었습니다.`);
  } catch {
    showToast('복사에 실패했습니다. 텍스트 영역에서 직접 복사해주세요.');
  }
}

function getLatestRecordMapByCode() {
  const map = new Map();
  const list = state.dailyObsRecordsData?.records || [];
  for (const r of list) {
    if (!map.has(r.code)) map.set(r.code, r);
  }
  return map;
}

async function loadDailyObservation(silent = false, forceRefresh = false) {
  const btn = $('#obsRefreshBtn');
  if (!silent && btn) {
    btn.disabled = true;
    btn.textContent = '↻ 집계 중...';
  }
  if (!silent && !state.dailyObsData) {
    const grid = $('#obsLeadingThemesGrid');
    if (grid) {
      grid.innerHTML = '<div class="loading-box"><div class="spinner"></div>1단계 주도 테마 선정 → 2단계 네 메뉴 통합 → A등급 최대 20개 추출 중...</div>';
    }
  }

  try {
    const requestedDate = state.dailyObsDate || 'today';
    const qs = new URLSearchParams({ date: requestedDate });
    if (forceRefresh) qs.set('refresh', '1');
    const [obsRes] = await Promise.all([
      apiGet(`/api/daily-observation?${qs.toString()}`),
      state.dailyObsRecordsData ? Promise.resolve(null) : loadDailyObservationRecords(true)
    ]);

    let finalObs = obsRes;
    if (obsRes && obsRes.ok === false && requestedDate !== 'today') {
      const backup = loadObsLocalBackupMap()[requestedDate];
      if (backup) {
        finalObs = {
          ...obsRes,
          ...backup,
          ok: true,
          isHistorical: true,
          fromBrowserBackup: true
        };
      }
    } else if (obsRes && obsRes.ok !== false) {
      saveObsSnapshotToLocalBackup(obsRes);
    }

    state.dailyObsData = finalObs;
    if (state.dailyObsRankHistoryDays === 7) {
      state.dailyObsRankHistoryData = null;
    }
    state.lastLoadedAt['daily-observation'] = Date.now();
    renderDailyObservation();

    if (state.dailyObsRankHistoryDays > 7) {
      loadDailyObservationHistoryMatrix(state.dailyObsRankHistoryDays);
    }

    // 선택된 종목이 없으면 첫 번째 종목을 자동 열어 바로 분석 카드를 확인 가능하게 함
    const items = finalObs.items || [];
    if (items.length > 0) {
      const keepSelected = state.dailyObsSelectedCode && items.some((x) => x.code === state.dailyObsSelectedCode);
      const targetCode = keepSelected ? state.dailyObsSelectedCode : items[0].code;
      if (!state.dailyObsDetail || state.dailyObsDetail.code !== targetCode || forceRefresh) {
        selectDailyObservationStock(targetCode, state.dailyObsTf || 'day', false);
      }
    }

    if (forceRefresh && !silent) {
      showToast(`오늘의 관찰 종목이 최신 기준으로 재집계되었습니다 (${finalObs.updatedAtKst || ''}).`);
    }
  } catch (err) {
    console.error('[DailyObservation Error]', err);
    if (!silent) {
      showToast(`오늘의 관찰 종목 조회 실패: ${err.message}`);
    }
    const grid = $('#obsLeadingThemesGrid');
    if (grid && !state.dailyObsData) {
      grid.innerHTML = `<div class="muted small" style="padding:18px;">데이터 조회 중 오류가 발생했습니다: ${esc(err.message)}</div>`;
    }
  } finally {
    if (!silent && btn) {
      btn.disabled = false;
      btn.textContent = '↻ 실시간 재집계';
    }
  }
}

function renderDailyObservation() {
  const data = state.dailyObsData;
  if (!data) return;

  // 1) 헤더 & 지난 순위 날짜 선택기
  const isHist = Boolean(data.isHistorical);
  const todayDate = data.todayDate || data.date;
  const nav = getObsNavigableDates(data);
  const summaryByDate = new Map((data.snapshotDates || []).map((x) => [x.date, x]));
  const curVal = state.dailyObsDate || 'today';
  const normalizedVal = curVal === todayDate ? 'today' : curVal;

  const metaEl = $('#obsHeaderMeta');
  if (metaEl) {
    if (isHist) {
      const vsText = data.vsToday?.available
        ? `오늘(${data.vsToday.todayDate}) 비교: 유지 ${data.vsToday.summary.retainedCount} · 신규 ${data.vsToday.summary.newInTodayCount} · 이탈 ${data.vsToday.summary.droppedByTodayCount}`
        : (data.comparedDate ? `직전 비교 기준: ${data.comparedDate}` : '단독 저장 스냅샷');
      metaEl.textContent = `[지난 순위 조회] ${data.date} 저장 스냅샷 (${data.updatedAtKst || '-'}) · ${vsText}`;
    } else {
      metaEl.textContent = `${data.date} 기준 (${data.updatedAtKst || '-'}) · 주도 테마 내 A등급 최대 20개 관찰 · ${data.comparedDate ? `비교 기준: ${data.comparedDate}` : '첫 저장일 (다음 거래일부터 신규/이탈/순위 변화 비교)'}`;
    }
  }

  const cmpBadge = $('#obsComparedBadge');
  if (cmpBadge) {
    if (isHist && data.vsToday?.available) {
      cmpBadge.textContent = `${data.date} 스냅샷 · 오늘(${data.vsToday.todayDate})과 비교`;
    } else {
      cmpBadge.textContent = data.comparedDate ? `${data.comparedDate} 대비 변화 감지` : '첫 기록일 (기준 스냅샷 저장됨)';
    }
  }

  const navBadge = $('#navDailyObsBadge');
  if (navBadge) {
    const cnt = data.items?.length ?? 0;
    const newCnt = data.summary?.newCount ?? 0;
    navBadge.textContent = newCnt > 0 ? `${cnt}·신규${newCnt}` : `A·${cnt}`;
  }

  const dateSelect = $('#obsDateSelect');
  if (dateSelect) {
    const opts = [`<option value="today">오늘 (${esc(todayDate || '실시간')} · 실시간)</option>`];
    for (const d of nav.pastServerDates) {
      const info = summaryByDate.get(d);
      const cntTxt = info ? ` · ${info.itemCount}종목` : '';
      opts.push(`<option value="${esc(d)}">${esc(d)} 저장 순위${cntTxt}</option>`);
    }
    for (const d of nav.browserOnlyDates) {
      opts.push(`<option value="${esc(d)}">${esc(d)} (이 브라우저 백업)</option>`);
    }
    dateSelect.innerHTML = opts.join('');
    dateSelect.value = nav.orderedValues.includes(normalizedVal) ? normalizedVal : 'today';
  }

  // 이전/다음 날짜 버튼 상태
  const curIdx = nav.orderedValues.indexOf(normalizedVal);
  const prevBtn = $('#obsPrevDateBtn');
  const nextBtn = $('#obsNextDateBtn');
  const goTodayBtn = $('#obsGoTodayBtn');
  if (prevBtn) prevBtn.disabled = curIdx < 0 || curIdx >= nav.orderedValues.length - 1;
  if (nextBtn) nextBtn.disabled = curIdx <= 0;
  if (goTodayBtn) goTodayBtn.classList.toggle('hidden', !isHist);

  // 저장소 상태 & 빠른 날짜 칩 바
  const storageBadge = $('#obsStorageBadge');
  if (storageBadge) {
    const st = data.storageInfo || {};
    if (data.fromBrowserBackup) {
      storageBadge.textContent = '💾 브라우저 백업 조회 중';
      storageBadge.className = 'obs-badge obs-badge-upgrade';
    } else {
      storageBadge.textContent = `🗄️ ${st.label || '서버 DB'} · ${st.totalDates ?? nav.orderedValues.length}일 보관 (어디서나 공유)`;
      storageBadge.className = 'obs-badge obs-badge-grade-a';
    }
  }

  const rangeEl = $('#obsHistoryRangeText');
  if (rangeEl) {
    const st = data.storageInfo || {};
    rangeEl.textContent = st.oldestDate && st.latestDate
      ? `저장 구간: ${st.oldestDate} ~ ${st.latestDate} (최대 ${st.maxKeepDays || 180}일)`
      : '';
  }

  const quickChipsEl = $('#obsQuickDateChips');
  if (quickChipsEl) {
    const chipItems = nav.orderedValues.slice(0, 8);
    quickChipsEl.innerHTML = chipItems.map((val) => {
      const active = val === normalizedVal;
      if (val === 'today') {
        const todayInfo = summaryByDate.get(todayDate);
        const cnt = todayInfo ? todayInfo.itemCount : (!isHist ? (data.items?.length ?? 0) : null);
        return `<button type="button" class="obs-date-chip ${active ? 'active' : ''}" data-obs-quick-date="today">오늘(${esc(fmtShortDateMd(todayDate))})${cnt != null ? ` · ${cnt}` : ''}</button>`;
      }
      const info = summaryByDate.get(val);
      const isBrowserOnly = nav.browserOnlyDates.includes(val);
      const cntTxt = info ? ` · ${info.itemCount}` : '';
      return `<button type="button" class="obs-date-chip ${active ? 'active' : ''} ${isBrowserOnly ? 'browser-only' : ''}" data-obs-quick-date="${esc(val)}" title="${esc(val)}${isBrowserOnly ? ' (이 브라우저 백업)' : ' 서버 저장 순위'}">${esc(fmtShortDateMd(val))}${cntTxt}</button>`;
    }).join('');
  }

  // 과거 날짜 조회 배너
  const histBanner = $('#obsHistoricalBanner');
  if (histBanner) {
    if (isHist) {
      histBanner.classList.remove('hidden');
      const titleEl = $('#obsHistoricalBannerTitle');
      const subEl = $('#obsHistoricalBannerSub');
      if (titleEl) {
        titleEl.textContent = `📅 지난 순위 보기 중: ${data.date} 저장 스냅샷 (${data.updatedAtKst || '-'})${data.fromBrowserBackup ? ' [브라우저 백업]' : ''}`;
      }
      if (subEl) {
        if (data.vsToday?.available) {
          const vs = data.vsToday.summary;
          subEl.textContent = `오늘(${data.vsToday.todayDate}) 목록과 비교: 유지 ${vs.retainedCount}종목 (순위상승 ${vs.rankUpCount} · 하락 ${vs.rankDownCount} · 동일 ${vs.rankSameCount}) · 오늘 신규 진입 ${vs.newInTodayCount}종목 · 오늘 이탈 ${vs.droppedByTodayCount}종목`;
        } else {
          subEl.textContent = '오늘 실시간 목록을 한 번 집계하면 선택한 날짜와 오늘 순위를 바로 비교할 수 있습니다.';
        }
      }
    } else {
      histBanner.classList.add('hidden');
    }
  }

  // 2) 상단 KPI 요약 스트립
  const s = data.summary || {};
  const sc = state.dailyObsRecordsData?.scorecard || {};
  const dayWord = isHist ? fmtShortDateMd(data.date) : '오늘';
  const kpiEl = $('#obsSummaryKpi');
  if (kpiEl) {
    const rankSub = data.comparedDate
      ? `상승 ${s.rankUpCount ?? 0} · 하락 ${s.rankDownCount ?? 0} · 유지 ${s.rankSameCount ?? 0}`
      : 'B등급 전체 제외';
    kpiEl.innerHTML = `
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">${esc(dayWord)} 주도 테마</span>
        <span class="obs-kpi-value">${s.leadingThemeCount ?? 0}개</span>
        <span class="obs-kpi-sub">1위: ${esc(s.topThemeName || '-')}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">A등급 관찰 대상</span>
        <span class="obs-kpi-value up">${s.totalCount ?? 0} <span class="small muted">/ 20</span></span>
        <span class="obs-kpi-sub">${esc(rankSub)}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🆕 ${esc(dayWord)} 신규 진입</span>
        <span class="obs-kpi-value up">${s.newCount ?? 0}개</span>
        <span class="obs-kpi-sub">B→A 승격 ${s.upgradedBtoACount ?? 0}개 포함</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🔗 교집합 (2개+ 메뉴)</span>
        <span class="obs-kpi-value" style="color:#a5b4fc;">${s.intersectionCount ?? 0}개</span>
        <span class="obs-kpi-sub">우선순위 상단 배치</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">📉 ${esc(dayWord)} 이탈 / A→B</span>
        <span class="obs-kpi-value down">${s.droppedCount ?? 0}개</span>
        <span class="obs-kpi-sub">등급 하락 A→B ${s.downgradedAtoBCount ?? 0}개</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">📝 내 기록 · 유튜브</span>
        <span class="obs-kpi-value">${sc.totalCount ?? 0}건</span>
        <span class="obs-kpi-sub">유튜브 ${sc.youtubeCount ?? 0}편 · 적중률 ${sc.overallHitRatePct !== null && sc.overallHitRatePct !== undefined ? `${sc.overallHitRatePct}%` : '-'}</span>
      </div>
    `;
  }

  // 3) 상단: 오늘 주도 테마와 강도 카드
  // 테마 카드 A등급 종목 수는 최종 관찰 목록(중복 합침 완료된 itemsAll)의 대표 themeName 기준으로만 집계
  // -> 모든 테마 카드 A등급 수 합계 === 최종 목록 개수 100% 일치 보장
  const themesGrid = $('#obsLeadingThemesGrid');
  const themes = data.leadingThemes || [];
  const itemsAll = data.items || [];
  const themeCountMap = new Map();
  for (const it of itemsAll) {
    if (!it?.themeName) continue;
    themeCountMap.set(it.themeName, (themeCountMap.get(it.themeName) || 0) + 1);
  }
  if (themesGrid) {
    if (!themes.length) {
      themesGrid.innerHTML = '<div class="muted small" style="padding:14px;">오늘 주도 테마 데이터가 아직 없습니다. 실시간 재집계를 눌러주세요.</div>';
    } else {
      themesGrid.innerHTML = themes.map((th) => {
        const aCount = themeCountMap.get(th.name) || 0;
        const isActive = state.dailyObsThemeFilter === th.name;
        const rateCls = dirClass(th.changeRate);
        const strengthBadgeCls = th.strengthScore >= 80 ? 'obs-badge-new' : th.strengthScore >= 65 ? 'obs-badge-upgrade' : 'obs-badge-keep';
        return `
          <div class="obs-theme-card ${isActive ? 'active' : ''}" data-obs-theme="${esc(th.name)}">
            <div class="obs-theme-head">
              <span class="obs-theme-rank">#${th.rank}</span>
              <span class="obs-theme-name" title="${esc(th.name)}">${esc(th.name)}</span>
              <span class="obs-badge ${strengthBadgeCls}">강도 ${th.strengthScore}</span>
            </div>
            <div class="obs-strength-bar-wrap">
              <div class="obs-strength-bar" style="width:${Math.max(8, Math.min(100, th.strengthScore || 0))}%;"></div>
            </div>
            <div class="obs-theme-meta">
              <span class="mono ${rateCls}"><strong>${fmtPct(th.changeRate)}</strong> · 상승 ${th.riseRatioPct ?? 0}%</span>
              <span class="small"><strong>A등급 ${aCount}종목</strong></span>
            </div>
            <div class="obs-theme-issue" title="${esc(th.commonIssueLabel || '')}">
              ${th.commonIssueLabel ? `📌 ${esc(th.commonIssueLabel)}` : `강도 등급: ${esc(th.strengthLevel || '-')}`}
            </div>
          </div>
        `;
      }).join('');
    }
  }

  // 4) 네 메뉴 연동 상태 칩
  const srcRow = $('#obsSourceStatusRow');
  if (srcRow && data.sourceStats) {
    const keys = ['buy_candidates', 'premarket', 'export_growth', 'foreign_buy'];
    srcRow.innerHTML = keys.map((k) => {
      const st = data.sourceStats[k] || {};
      return `<span class="obs-source-pill ${st.ok ? 'ok' : ''}">${st.ok ? '●' : '○'} ${OBS_SOURCE_LABELS[k]} (${st.count ?? 0})</span>`;
    }).join('');
  }

  // 5) 중단: A등급 관찰 목록 테이블 렌더링
  renderDailyObservationTable();

  // 6) 과거 날짜 선택 시 오늘 목록과 직접 비교 패널
  renderDailyObservationVsTodayPanel();

  // 7) 등급 변화 (B→A / A→B) & 이탈 종목
  renderDailyObservationDiffPanels();

  // 8) 종목별 지난 며칠간 순위 변화 추이 표
  renderDailyObservationRankHistory();
}

function renderDailyObservationTable() {
  const data = state.dailyObsData;
  const tbody = $('#obsTableBody');
  if (!data || !tbody) return;

  const isHist = Boolean(data.isHistorical);
  let list = [...(data.items || [])];

  if (state.dailyObsThemeFilter && state.dailyObsThemeFilter !== 'ALL') {
    list = list.filter((it) => it.themeName === state.dailyObsThemeFilter);
  }
  if (state.dailyObsStatusFilter === 'NEW') {
    list = list.filter((it) => it.isNew);
  } else if (state.dailyObsStatusFilter === 'RANK_UP') {
    list = list.filter((it) => (isHist && it.todayCompare ? it.todayCompare.status === 'UP' : it.rankChangeType === 'UP'));
  } else if (state.dailyObsStatusFilter === 'RANK_DOWN') {
    list = list.filter((it) => (isHist && it.todayCompare ? it.todayCompare.status === 'DOWN' : it.rankChangeType === 'DOWN'));
  } else if (state.dailyObsStatusFilter === 'INTERSECTION') {
    list = list.filter((it) => it.isIntersection);
  } else if (state.dailyObsStatusFilter === 'B_TO_A') {
    list = list.filter((it) => it.gradeChange === 'B→A');
  }

  const q = (state.dailyObsQuery || '').trim().toLowerCase();
  if (q) {
    list = list.filter((it) =>
      String(it.name || '').toLowerCase().includes(q) ||
      String(it.code || '').toLowerCase().includes(q) ||
      String(it.themeName || '').toLowerCase().includes(q)
    );
  }

  if (state.dailyObsSort === 'rankDelta') {
    const getDelta = (x) => (isHist && x.todayCompare ? (x.todayCompare.rankDelta ?? -99) : (x.rankDelta ?? -99));
    list.sort((a, b) => getDelta(b) - getDelta(a) || (a.rank || 99) - (b.rank || 99));
  } else if (state.dailyObsSort === 'new') {
    list.sort((a, b) => (b.isNew ? 1 : 0) - (a.isNew ? 1 : 0) || (b.priorityScore || 0) - (a.priorityScore || 0));
  } else if (state.dailyObsSort === 'changeRate') {
    list.sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));
  } else if (state.dailyObsSort === 'themeStrength') {
    list.sort((a, b) => (b.themeStrengthScore || 0) - (a.themeStrengthScore || 0) || (b.priorityScore || 0) - (a.priorityScore || 0));
  } else {
    list.sort((a, b) => (a.rank || 99) - (b.rank || 99));
  }

  const countPill = $('#obsListCountPill');
  if (countPill) {
    const themeTag = state.dailyObsThemeFilter !== 'ALL' ? ` · ${state.dailyObsThemeFilter}` : '';
    const dateTag = isHist ? ` · ${data.date}` : '';
    countPill.textContent = `${list.length} / 20개${dateTag}${themeTag}`;
  }

  if (!list.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="muted" style="text-align:center; padding:26px;">조건에 맞는 주도 테마 내 A등급 종목이 없습니다. (B등급 전체는 표시하지 않습니다)</td></tr>`;
    return;
  }

  const recMap = getLatestRecordMapByCode();
  const prevDateShort = data.comparedDate ? fmtShortDateMd(data.comparedDate) : '';

  tbody.innerHTML = list.map((it) => {
    const isSel = state.dailyObsSelectedCode === it.code;
    const rateCls = dirClass(it.changeRate);
    const rec = recMap.get(it.code) || null;

    // 순위 변화 배지 구성
    let rankBadgeHtml = '';
    let rankSubHtml = '';
    if (isHist && it.todayCompare) {
      const tc = it.todayCompare;
      if (tc.status === 'UP') {
        rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-up" title="${esc(tc.text)}">▲${tc.rankDelta}</span>`;
        rankSubHtml = `<span class="obs-rank-sub up">오늘 #${tc.todayRank}</span>`;
      } else if (tc.status === 'DOWN') {
        rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-down" title="${esc(tc.text)}">▼${Math.abs(tc.rankDelta)}</span>`;
        rankSubHtml = `<span class="obs-rank-sub down">오늘 #${tc.todayRank}</span>`;
      } else if (tc.status === 'SAME') {
        rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-same" title="${esc(tc.text)}">유지</span>`;
        rankSubHtml = `<span class="obs-rank-sub">오늘 #${tc.todayRank}</span>`;
      } else {
        rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-down" title="${esc(tc.text)}">이탈</span>`;
        rankSubHtml = `<span class="obs-rank-sub">오늘 제외</span>`;
      }
    } else if (it.rankChangeType === 'UP') {
      rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-up" title="${esc(it.rankComparisonText || '')}">▲${it.rankDelta}</span>`;
      rankSubHtml = `<span class="obs-rank-sub">${esc(prevDateShort)} #${it.prevRank}</span>`;
    } else if (it.rankChangeType === 'DOWN') {
      rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-down" title="${esc(it.rankComparisonText || '')}">▼${Math.abs(it.rankDelta)}</span>`;
      rankSubHtml = `<span class="obs-rank-sub">${esc(prevDateShort)} #${it.prevRank}</span>`;
    } else if (it.rankChangeType === 'SAME') {
      rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-same" title="${esc(it.rankComparisonText || '')}">—</span>`;
      rankSubHtml = `<span class="obs-rank-sub">${esc(prevDateShort)} #${it.prevRank}</span>`;
    } else if (it.rankChangeType === 'NEW') {
      rankBadgeHtml = `<span class="obs-rank-delta obs-rank-delta-new" title="${esc(it.rankComparisonText || '')}">신규</span>`;
      rankSubHtml = `<span class="obs-rank-sub">${esc(prevDateShort)} 없음</span>`;
    } else {
      rankSubHtml = `<span class="obs-rank-sub">첫 기록</span>`;
    }

    const statusBadges = [];
    statusBadges.push(`<span class="obs-badge obs-badge-grade-a">A등급</span>`);
    if (it.gradeChange === 'B→A') {
      statusBadges.push(`<span class="obs-badge obs-badge-upgrade">⬆️ B→A 신규</span>`);
    } else if (it.isNew) {
      statusBadges.push(`<span class="obs-badge obs-badge-new">🆕 신규</span>`);
    } else if (it.changeStatus === '연속 관찰') {
      statusBadges.push(`<span class="obs-badge obs-badge-keep">유지${it.consecutiveDays >= 2 ? ` ${it.consecutiveDays}일` : ''}</span>`);
    }

    const trailLine = isHist && it.todayCompare?.text
      ? it.todayCompare.text
      : (it.rankTrailText || it.rankComparisonText || '');

    const menuChips = (it.sources || []).map((src) =>
      `<span class="obs-menu-chip" title="${esc(src.reason || '')}">${esc(src.shortLabel || OBS_SOURCE_LABELS[src.key] || src.key)} <b>${esc(src.grade)}</b></span>`
    ).join('');

    const interBadge = it.isIntersection
      ? `<span class="obs-badge obs-badge-inter">🔗 교집합 ${it.sourceCount}/4</span>`
      : '';

    const recCell = rec
      ? `<div class="obs-menu-chips">
          <span class="obs-badge ${rec.decision === '매수' ? 'obs-badge-grade-a' : rec.decision === '제외' ? 'obs-badge-keep' : 'obs-badge-upgrade'}">${esc(rec.decision)}</span>
          ${rec.youtubeUploaded ? '<span class="obs-badge obs-badge-new">🎬 YT</span>' : ''}
        </div>`
      : `<span class="muted small">미기록</span>`;

    return `
      <tr class="${isSel ? 'obs-row-selected' : ''}" data-obs-code="${esc(it.code)}">
        <td class="mono">
          <div class="obs-rank-cell">
            <div class="obs-rank-main"><strong>#${it.rank}</strong>${rankBadgeHtml}</div>
            ${rankSubHtml}
          </div>
        </td>
        <td>
          <div><strong>${esc(it.name)}</strong></div>
          <div class="mono small muted">${esc(it.code)} · ${esc(it.market || 'KRX')}</div>
        </td>
        <td>
          <div><strong>${esc(it.themeName)}</strong></div>
          <div class="small muted">강도 ${it.themeStrengthScore || '-'} (${esc(it.themeStrengthLevel || '-')})</div>
        </td>
        <td>
          <div class="obs-menu-chips">${statusBadges.join('')}</div>
          ${trailLine ? `<div class="obs-rank-trail-inline">${esc(trailLine)}</div>` : ''}
          ${it.promotedByIntersection ? '<div class="small muted" style="margin-top:2px;">교집합 시너지 A</div>' : ''}
        </td>
        <td class="right mono">
          <div><strong>${it.price ? `${fmtNum(it.price)}원` : esc(it.priceText || '-')}</strong></div>
          <div class="small ${rateCls}">${fmtPct(it.changeRate)}</div>
        </td>
        <td>
          <div class="obs-menu-chips">${interBadge}${menuChips}</div>
        </td>
        <td>${recCell}</td>
        <td>
          <button type="button" class="btn btn-outline btn-sm obs-open-card-btn" data-obs-code="${esc(it.code)}">카드 보기</button>
        </td>
      </tr>
    `;
  }).join('');
}

function renderDailyObservationVsTodayPanel() {
  const data = state.dailyObsData;
  const panel = $('#obsVsTodayPanel');
  if (!panel) return;

  const vs = data?.vsToday;
  if (!data?.isHistorical || !vs?.available) {
    panel.classList.add('hidden');
    return;
  }

  panel.classList.remove('hidden');
  const s = vs.summary || {};

  const titleEl = $('#obsVsTodayTitle');
  if (titleEl) {
    titleEl.textContent = `🔍 ${vs.baseDate} (${vs.baseLabel}) vs ${vs.todayDate} (${vs.todayLabel}) 목록 비교`;
  }
  const badgeEl = $('#obsVsTodaySummaryBadge');
  if (badgeEl) {
    badgeEl.textContent = `유지 ${s.retainedCount ?? 0} · 신규 ${s.newInTodayCount ?? 0} · 이탈 ${s.droppedByTodayCount ?? 0}`;
  }

  const kpiEl = $('#obsVsTodayKpi');
  if (kpiEl) {
    kpiEl.innerHTML = `
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">유지 종목</span>
        <span class="obs-kpi-value">${s.retainedCount ?? 0}종목</span>
        <span class="obs-kpi-sub">선택일 ${s.baseCount ?? 0} → ${esc(vs.todayLabel)} ${s.todayCount ?? 0}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">↕️ 순위 변화</span>
        <span class="obs-kpi-value up">▲${s.rankUpCount ?? 0} <span class="down">▼${s.rankDownCount ?? 0}</span></span>
        <span class="obs-kpi-sub">순위 동일 ${s.rankSameCount ?? 0}종목</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🆕 ${esc(vs.todayLabel)} 신규 진입</span>
        <span class="obs-kpi-value up">${s.newInTodayCount ?? 0}종목</span>
        <span class="obs-kpi-sub">${esc(vs.baseLabel)} 목록에 없던 종목</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">📉 ${esc(vs.todayLabel)} 이탈</span>
        <span class="obs-kpi-value down">${s.droppedByTodayCount ?? 0}종목</span>
        <span class="obs-kpi-sub">${esc(vs.baseLabel)} 목록에서 빠진 종목</span>
      </div>
    `;
  }

  const newList = vs.newInTodayItems || [];
  const dropList = vs.droppedByTodayItems || [];
  const moveList = vs.rankMovers || [];

  if ($('#obsVsTodayNewCount')) $('#obsVsTodayNewCount').textContent = `${newList.length}건`;
  if ($('#obsVsTodayDropCount')) $('#obsVsTodayDropCount').textContent = `${dropList.length}건`;
  if ($('#obsVsTodayMoveCount')) $('#obsVsTodayMoveCount').textContent = `${moveList.length}건`;

  const newBox = $('#obsVsTodayNewBox');
  if (newBox) {
    newBox.innerHTML = newList.length
      ? newList.map((x) => `
          <div class="obs-diff-row clickable" data-obs-code="${esc(x.code)}">
            <div>
              <span class="obs-badge obs-badge-new">${esc(vs.todayLabel)} #${x.todayRank}</span>
              <strong style="margin-left:5px;">${esc(x.name)}</strong>
              <span class="small muted">· ${esc(x.themeName || '-')}</span>
            </div>
            <div class="mono small ${dirClass(x.changeRate)}">${x.price ? `${fmtNum(x.price)}원` : '-'} (${fmtPct(x.changeRate)})</div>
          </div>
        `).join('')
      : `<div class="muted small">${esc(vs.baseLabel)} 이후 새로 진입한 종목이 없습니다.</div>`;
  }

  const dropBox = $('#obsVsTodayDropBox');
  if (dropBox) {
    dropBox.innerHTML = dropList.length
      ? dropList.map((x) => `
          <div class="obs-diff-row clickable" data-obs-code="${esc(x.code)}">
            <div>
              <span class="obs-badge obs-badge-downgrade">${esc(vs.baseLabel)} #${x.prevRank}</span>
              <strong style="margin-left:5px;">${esc(x.name)}</strong>
              <span class="small muted">· ${esc(x.dropReason || '-')}</span>
            </div>
            <div class="mono small muted">${esc(vs.todayLabel)} ${esc(x.currentGrade || '이탈')}</div>
          </div>
        `).join('')
      : `<div class="muted small">${esc(vs.baseLabel)} 목록에서 이탈한 종목이 없습니다.</div>`;
  }

  const moveBox = $('#obsVsTodayMoveBox');
  if (moveBox) {
    moveBox.innerHTML = moveList.length
      ? moveList.map((x) => {
          const dCls = x.rankDelta > 0 ? 'obs-rank-delta-up' : x.rankDelta < 0 ? 'obs-rank-delta-down' : 'obs-rank-delta-same';
          const dLbl = x.rankDelta > 0 ? `▲${x.rankDelta}` : x.rankDelta < 0 ? `▼${Math.abs(x.rankDelta)}` : '유지';
          return `
            <div class="obs-diff-row clickable" data-obs-code="${esc(x.code)}">
              <div>
                <span class="obs-rank-delta ${dCls}">${dLbl}</span>
                <strong style="margin-left:5px;">${esc(x.name)}</strong>
              </div>
              <div class="mono small muted">${esc(x.summaryText)}</div>
            </div>
          `;
        }).join('')
      : `<div class="muted small">공통으로 유지된 종목이 없습니다.</div>`;
  }
}

function renderDailyObservationRankHistory() {
  const container = $('#obsRankHistoryBody');
  if (!container) return;

  const matrix = state.dailyObsRankHistoryData?.matrix || state.dailyObsData?.rankHistoryMatrix;
  const pill = $('#obsRankHistoryRangePill');
  if (pill) {
    const dayCnt = matrix?.dates?.length ?? 0;
    pill.textContent = dayCnt > 0 ? `저장된 최근 ${dayCnt}일 비교` : `최근 ${state.dailyObsRankHistoryDays}일`;
  }

  if (!matrix || !Array.isArray(matrix.dates) || !matrix.dates.length) {
    container.innerHTML = '<div class="muted small" style="padding:14px;">저장된 날짜별 스냅샷이 쌓이면 종목별 순위 변화 추이가 자동으로 표시됩니다.</div>';
    return;
  }

  const filter = state.dailyObsRankHistoryFilter || 'ALL';
  let rows = [...(matrix.rows || [])];
  if (filter === 'UP') rows = rows.filter((r) => r.status === 'UP');
  else if (filter === 'DOWN') rows = rows.filter((r) => r.status === 'DOWN');
  else if (filter === 'NEW') rows = rows.filter((r) => r.status === 'NEW');
  else if (filter === 'DROPPED') rows = rows.filter((r) => r.status === 'DROPPED');
  else if (filter === 'STREAK') rows = rows.filter((r) => (r.consecutiveDays || 0) >= 2);

  if (!rows.length) {
    container.innerHTML = `<div class="muted small" style="padding:16px; text-align:center;">선택한 조건(${esc(filter)})에 해당하는 종목이 없습니다.</div>`;
    return;
  }

  const dateHeadersHtml = matrix.dates.map((d) => `
    <th class="obs-rh-date-col ${d.isToday ? 'is-today' : ''}" title="${esc(d.date)}">
      <div>${esc(d.relativeLabel)}</div>
      <div class="small muted mono" style="font-weight:400;">${esc(d.shortDate)}</div>
    </th>
  `).join('');

  const rowsHtml = rows.slice(0, 40).map((r) => {
    let badgeHtml = '';
    if (r.status === 'UP') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-up">▲${r.rankDelta}</span>`;
    else if (r.status === 'DOWN') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-down">▼${Math.abs(r.rankDelta)}</span>`;
    else if (r.status === 'NEW') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-new">신규</span>`;
    else if (r.status === 'DROPPED') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-down">이탈</span>`;
    else if (r.status === 'SAME') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-same">유지</span>`;
    else if (r.status === 'FIRST') badgeHtml = `<span class="obs-rank-delta obs-rank-delta-same">첫 기록</span>`;

    const cellsHtml = (r.cells || []).map((c) => {
      if (c.rank != null) {
        return `<td class="obs-rh-date-col"><span class="obs-rh-cell-pill ${c.rank <= 3 ? 'top3' : ''}" title="${esc(c.date)} · ${c.rank}위 (${c.price ? `${fmtNum(c.price)}원` : '-'})">#${c.rank}</span></td>`;
      }
      return `<td class="obs-rh-date-col"><span class="obs-rh-cell-empty">—</span></td>`;
    }).join('');

    return `
      <tr class="clickable" data-obs-code="${esc(r.code)}">
        <td>
          <div><strong>${esc(r.name)}</strong> <span class="mono small muted">${esc(r.code)}</span></div>
          <div class="small muted">${esc(r.themeName || '-')}</div>
        </td>
        <td>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            ${badgeHtml}
            <span class="mono small">${esc(r.summaryText || '-')}</span>
          </div>
        </td>
        <td class="mono small">
          <div>${r.consecutiveDays > 0 ? `연속 ${r.consecutiveDays}일` : `포착 ${r.appearDays}일`}</div>
          <div class="muted">최고 ${r.bestRank ? `#${r.bestRank}` : '-'}</div>
        </td>
        ${cellsHtml}
      </tr>
    `;
  }).join('');

  container.innerHTML = `
    <table class="data-table obs-table obs-rh-table">
      <thead>
        <tr>
          <th style="min-width:160px;">종목명 · 테마</th>
          <th style="min-width:210px;">최근 순위 변화</th>
          <th style="width:90px;">연속 · 최고</th>
          ${dateHeadersHtml}
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;
}

function renderDailyObservationDiffPanels() {
  const data = state.dailyObsData;
  if (!data) return;

  const isHist = Boolean(data.isHistorical);
  const gcTitle = $('#obsGradeChangesTitle');
  const dropTitle = $('#obsDroppedTitle');
  if (gcTitle) {
    gcTitle.textContent = isHist
      ? `🔄 ${data.date} 등급 변화 (직전일 대비)`
      : '🔄 등급 변화 종목 (B→A 승격 · A→B 하락)';
  }
  if (dropTitle) {
    dropTitle.textContent = isHist
      ? `📉 ${data.date} 목록 이탈 종목 (직전일 대비)`
      : '📉 오늘 A등급 목록 이탈 종목';
  }

  const gc = data.gradeChanges || { upgradedBtoA: [], downgradedAtoB: [], totalCount: 0 };
  const gcCount = $('#obsGradeChangeCount');
  if (gcCount) gcCount.textContent = `${gc.totalCount || 0}건`;

  const gcBox = $('#obsGradeChangesBox');
  if (gcBox) {
    if (!data.comparedDate) {
      gcBox.innerHTML = '<div class="muted small">오늘이 첫 저장 기준일입니다. 내일(다음 거래일)부터 어제 대비 B→A 승격 및 A→B 하락 종목이 자동 표시됩니다.</div>';
    } else if (!gc.upgradedBtoA.length && !gc.downgradedAtoB.length) {
      gcBox.innerHTML = `<div class="muted small">${esc(data.comparedDate)} 대비 등급 변화(B→A, A→B) 종목이 없습니다.</div>`;
    } else {
      const upHtml = (gc.upgradedBtoA || []).map((x) => `
        <div class="obs-diff-row clickable" data-obs-code="${esc(x.code)}">
          <div>
            <span class="obs-badge obs-badge-upgrade">⬆️ B→A 신규</span>
            <strong style="margin-left:6px;">${esc(x.name)}</strong>
            <span class="mono small muted">${esc(x.code)}</span>
            <span class="small muted">· ${esc(x.themeName || '-')}</span>
          </div>
          <div class="mono ${dirClass(x.changeRate)}">${x.price ? `${fmtNum(x.price)}원` : '-'} (${fmtPct(x.changeRate)})</div>
        </div>
      `).join('');

      const downHtml = (gc.downgradedAtoB || []).map((x) => `
        <div class="obs-diff-row clickable" data-obs-code="${esc(x.code)}">
          <div>
            <span class="obs-badge obs-badge-downgrade">⬇️ A→B 하락</span>
            <strong style="margin-left:6px;">${esc(x.name)}</strong>
            <span class="mono small muted">${esc(x.code)}</span>
            <span class="small muted">· ${esc(x.themeName || '-')}</span>
          </div>
          <div class="mono ${dirClass(x.changeRate)}">${x.price ? `${fmtNum(x.price)}원` : '-'} (${fmtPct(x.changeRate)})</div>
        </div>
      `).join('');

      gcBox.innerHTML = upHtml + downHtml;
    }
  }

  const dropped = data.droppedItems || [];
  const dropCount = $('#obsDroppedCount');
  if (dropCount) dropCount.textContent = `${dropped.length}건`;

  const dropBox = $('#obsDroppedBox');
  if (dropBox) {
    if (!data.comparedDate) {
      dropBox.innerHTML = '<div class="muted small">오늘 스냅샷이 저장되었습니다. 다음 거래일부터 어제 A등급 20개에서 빠진 이탈 종목이 기록됩니다.</div>';
    } else if (!dropped.length) {
      dropBox.innerHTML = `<div class="muted small">${esc(data.comparedDate)} A등급 목록에서 이탈한 종목이 없습니다.</div>`;
    } else {
      dropBox.innerHTML = dropped.map((d) => `
        <div class="obs-diff-row clickable" data-obs-code="${esc(d.code)}">
          <div>
            <span class="obs-badge obs-badge-downgrade">이탈</span>
            <strong style="margin-left:6px;">${esc(d.name)}</strong>
            <span class="mono small muted">${esc(d.code)}</span>
            <span class="small muted">· ${esc(d.dropReason || '-')}</span>
          </div>
          <div class="small muted mono">
            ${esc(d.rankComparisonText || `전일 #${d.prevRank || '-'} → 이탈`)} · ${esc(d.currentGrade || '-')}
          </div>
        </div>
      `).join('');
    }
  }
}

function findDailyObsListItem(code) {
  const clean = String(code || '').replace(/^A/i, '').trim();
  return (state.dailyObsData?.items || []).find((x) => x.code === clean) || null;
}

function mergeObsListItemIntoDetail(detail, listItem) {
  if (!detail) return detail;
  if (!listItem) return detail;

  // 목록 항목이 이미 갖고 있는 테마·등급·선정메뉴·교집합 정보를 단일 원본으로 그대로 유지 (덮어쓰기 금지)
  const sources = Array.isArray(listItem.sources) ? listItem.sources : (detail.observation?.sources || []);
  const sourceCount = typeof listItem.sourceCount === 'number' ? listItem.sourceCount : sources.length;
  const isIntersection = typeof listItem.isIntersection === 'boolean' ? listItem.isIntersection : sourceCount >= 2;

  return {
    ...detail,
    name: listItem.name || detail.name,
    themeName: listItem.themeName || detail.themeName,
    grade: listItem.grade || detail.grade,
    observation: {
      ...(detail.observation || {}),
      ...listItem,
      themeName: listItem.themeName || detail.themeName,
      grade: listItem.grade || detail.grade,
      sources,
      sourceKeys: Array.isArray(listItem.sourceKeys) ? listItem.sourceKeys : sources.map((s) => s.key),
      sourceCount,
      isIntersection
    }
  };
}

async function selectDailyObservationStock(code, tf = 'day', scrollToCard = true) {
  if (!code) return;
  state.dailyObsSelectedCode = code;
  state.dailyObsTf = tf;

  // 테이블 하이라이트 즉시 갱신
  $$('#obsTableBody tr[data-obs-code]').forEach((tr) => {
    tr.classList.toggle('obs-row-selected', tr.dataset.obsCode === code);
  });
  $$('[data-obs-tf]').forEach((b) => b.classList.toggle('active', b.dataset.obsTf === tf));

  const emptyEl = $('#obsDetailEmpty');
  const contentEl = $('#obsDetailContent');
  if (emptyEl) emptyEl.classList.add('hidden');
  if (contentEl) contentEl.classList.remove('hidden');

  const listItem = findDailyObsListItem(code);
  $('#obsDetailTitle').textContent = listItem
    ? `${listItem.name} (차트·수급 불러오는 중...)`
    : `📊 분석 카드 불러오는 중... (${code})`;

  if (scrollToCard) {
    $('#obsDetailCard')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  try {
    const rawDetail = await apiPost(`/api/daily-observation/stock/${encodeURIComponent(code)}`, {
      tf,
      date: state.dailyObsDate || 'today',
      item: listItem
    });
    if (state.dailyObsSelectedCode !== code) return;
    const detail = mergeObsListItemIntoDetail(rawDetail, listItem);
    state.dailyObsDetail = detail;
    renderDailyObservationDetail(detail);
    renderDailyObservationYoutube(detail);
    syncRecordFormTarget(detail);
  } catch (err) {
    showToast(`종목 분석 카드 조회 실패: ${err.message}`);
    $('#obsDetailTitle').textContent = `📊 종목 분석 카드 오류 (${code})`;
  }
}

function renderDailyObservationDetail(detail) {
  const obs = detail.observation || {};
  const rateCls = dirClass(detail.changeRate);

  $('#obsDetailTitle').textContent = `${detail.name}`;
  $('#obsDetailCodeBadge').textContent = `${detail.code} · ${detail.market || 'KRX'}`;

  const gradePill = $('#obsDetailGradePill');
  if (gradePill) {
    gradePill.textContent = `${detail.grade || 'A'}등급`;
    gradePill.classList.remove('hidden');
  }

  const themePill = $('#obsDetailThemePill');
  if (themePill) {
    const interText = obs.isIntersection ? ` · 🔗 교집합 ${obs.sourceCount}/4` : '';
    themePill.textContent = `주도 테마: ${detail.themeName || '-'}${obs.themeStrengthScore ? ` (강도 ${obs.themeStrengthScore})` : ''}${interText}`;
    themePill.classList.remove('hidden');
  }

  const chgPill = $('#obsDetailChangePill');
  if (chgPill) {
    if (obs.gradeChange === 'B→A') {
      chgPill.textContent = '⬆️ B→A 신규 진입';
      chgPill.classList.remove('hidden');
    } else if (obs.isNew) {
      chgPill.textContent = '🆕 오늘 신규 진입';
      chgPill.classList.remove('hidden');
    } else {
      chgPill.classList.add('hidden');
    }
  }

  const priceBar = $('#obsDetailPriceBar');
  if (priceBar) {
    priceBar.innerHTML = `
      <strong class="mono" style="font-size:18px; color:var(--text);">${detail.price ? `${fmtNum(detail.price)}원` : esc(detail.priceText)}</strong>
      <span class="mono ${rateCls}" style="font-size:15px; font-weight:700;">${fmtPct(detail.changeRate)}</span>
      <span class="small muted">시가총액 ${esc(detail.marketCapText || '-')}</span>
      <span class="small muted">거래대금 ${esc(detail.tradingValueText || '-')}</span>
      <span class="small muted">업종 ${esc(detail.wicsSector || '-')}</span>
    `;
  }

  const ytBtn = $('#obsOpenYoutubeBtn');
  if (ytBtn) ytBtn.disabled = false;
  const deepBtn = $('#obsOpenDeepStockBtn');
  if (deepBtn) {
    deepBtn.disabled = false;
    deepBtn.dataset.code = detail.code;
  }
  const naverLink = $('#obsNaverLink');
  if (naverLink && detail.links?.naverMain) {
    naverLink.href = detail.links.naverMain;
    naverLink.classList.remove('hidden');
  }
  const dartLink = $('#obsDartLink');
  if (dartLink && detail.links?.dartSearch) {
    dartLink.href = detail.links.dartSearch;
    dartLink.classList.remove('hidden');
  }

  // 선정 출처 4개 메뉴 카드 + 교집합 여부
  const sourcesEl = $('#obsDetailSources');
  if (sourcesEl) {
    const srcMap = new Map((obs.sources || []).map((s) => [s.key, s]));
    const allMenus = [
      { key: 'buy_candidates', label: '매수 후보 종목 발굴' },
      { key: 'premarket', label: '장전 후보·테마·공시' },
      { key: 'export_growth', label: '수출·성장섹터·YoY/QoQ' },
      { key: 'foreign_buy', label: '외국인 순매수·매수이유' }
    ];
    sourcesEl.innerHTML = allMenus.map((m) => {
      const hit = srcMap.get(m.key);
      return `
        <div class="obs-source-card ${hit ? 'matched' : ''}">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; margin-bottom:4px;">
            <strong>${hit ? '✅' : '○'} ${esc(m.label)}</strong>
            ${hit ? `<span class="obs-badge obs-badge-grade-a">${esc(hit.grade)}등급${hit.score != null ? ` · ${hit.score}점` : ''}</span>` : '<span class="small muted">미포함</span>'}
          </div>
          <div class="small muted">${hit ? esc(hit.reason || '조건 충족') : '해당 메뉴 상위 목록 미등장'}</div>
        </div>
      `;
    }).join('');
  }

  // 종목별 최근 며칠간 순위 변화 타임라인
  const rhEl = $('#obsDetailRankHistory');
  if (rhEl) {
    const rh = detail.rankHistory;
    if (!rh || !Array.isArray(rh.timeline) || !rh.timeline.length) {
      rhEl.innerHTML = `
        <div class="obs-detail-rh-head">
          <h3>📅 이 종목의 최근 순위 변화</h3>
          <span class="small muted">날짜별 스냅샷이 누적되면 순위 추이가 표시됩니다.</span>
        </div>
      `;
    } else {
      const deltaBadge = rh.rankDelta > 0
        ? `<span class="obs-rank-delta obs-rank-delta-up">▲${rh.rankDelta}</span>`
        : rh.rankDelta < 0
          ? `<span class="obs-rank-delta obs-rank-delta-down">▼${Math.abs(rh.rankDelta)}</span>`
          : '';
      const cardsHtml = rh.timeline.map((t) => {
        const cls = ['obs-rh-day-card', t.inList ? 'in-list' : 'out-list', t.isToday ? 'is-today' : ''].join(' ');
        if (!t.inList) {
          return `
            <div class="${cls}" title="${esc(t.date)} 목록 미포함">
              <div class="mono small muted">${esc(t.relativeLabel)} (${esc(t.shortDate)})</div>
              <div class="mono muted"><strong>목록 밖</strong></div>
              <div class="small muted">—</div>
            </div>
          `;
        }
        return `
          <div class="${cls}" title="${esc(t.date)} · ${t.rank}위 · ${esc(t.themeName || '')}">
            <div class="mono small muted">${esc(t.relativeLabel)} (${esc(t.shortDate)})</div>
            <div class="mono" style="font-size:14px;"><strong>#${t.rank}위</strong> <span class="small muted">${esc(t.grade || 'A')}</span></div>
            <div class="mono small ${dirClass(t.changeRate)}">${t.price ? `${fmtNum(t.price)}원` : '-'} ${t.changeRate != null ? fmtPct(t.changeRate) : ''}</div>
          </div>
        `;
      }).join('');

      rhEl.innerHTML = `
        <div class="obs-detail-rh-head">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <h3>📅 ${esc(detail.name)} 최근 순위 변화</h3>
            ${deltaBadge}
            <span class="mono small" style="color:var(--text);"><strong>${esc(rh.summaryText || '-')}</strong></span>
          </div>
          <div class="obs-menu-chips">
            <span class="obs-badge obs-badge-keep">최근 ${rh.totalTrackedDays}일 중 ${rh.appearDays}일 포착</span>
            ${rh.consecutiveDays >= 2 ? `<span class="obs-badge obs-badge-grade-a">🔥 ${rh.consecutiveDays}일 연속</span>` : ''}
            ${rh.bestRank ? `<span class="obs-badge obs-badge-inter">최고 #${rh.bestRank}위</span>` : ''}
          </div>
        </div>
        <div class="obs-detail-rh-timeline">${cardsHtml}</div>
      `;
    }
  }

  // 차트 렌더링 (캔들 + 5/20/60/120 이동평균선 + 거래량 + RSI 14)
  requestAnimationFrame(() => {
    renderInteractiveStockChart({
      canvas: $('#obsDetailChartCanvas'),
      legendEl: $('#obsDetailChartLegend'),
      hoverEl: $('#obsDetailChartHover'),
      candles: detail.candles || [],
      configs: OBS_CHART_CONFIGS,
      levels: detail.chartLevels,
      visibleCount: detail.tf === 'min60' ? 68 : (detail.tf === 'week' ? 80 : 95),
      bgColor: state.chartBgColor || '#111827'
    });
  });

  // ① 눌림목 여부 판정과 근거
  const pb = detail.pullbackAnalysis || {};
  const pbEl = $('#obsDetailPullback');
  if (pbEl) {
    const pbBadgeCls = pb.statusCode === 'PULLBACK'
      ? 'obs-badge-grade-a'
      : pb.statusCode === 'NEAR_PULLBACK'
        ? 'obs-badge-upgrade'
        : pb.statusCode === 'EXTENDED'
          ? 'obs-badge-new'
          : 'obs-badge-downgrade';
    pbEl.innerHTML = `
      <div class="obs-analysis-head">
        <h3>📍 눌림목 여부 판정과 근거</h3>
        <span class="obs-badge ${pbBadgeCls}">${esc(pb.status || '판정 불가')}</span>
      </div>
      <div class="small muted mono">
        20일 고점(${pb.high20 ? `${fmtNum(pb.high20)}원` : '-'}) 대비 <strong>${pb.pullbackFromHighPct !== null && pb.pullbackFromHighPct !== undefined ? `${pb.pullbackFromHighPct}%` : '-'}</strong>
        · RSI(14) <strong>${detail.technicals?.rsi14 ?? '-'}</strong>
        · ${esc(detail.technicals?.alignment || '-')}
      </div>
      <ul class="obs-reason-list">
        ${(pb.reasons || []).map((r) => `<li>${esc(r)}</li>`).join('')}
      </ul>
    `;
  }

  // ② 하락할 수 있는 지점 (지지선, 손절 참고 가격)
  const ds = detail.downsideLevels || {};
  const dsEl = $('#obsDetailDownside');
  if (dsEl) {
    dsEl.innerHTML = `
      <div class="obs-analysis-head">
        <h3>🛡️ 하락할 수 있는 지점 (지지선 · 손절 참고)</h3>
        <span class="obs-badge obs-badge-downgrade">리스크 체크</span>
      </div>
      <div class="obs-level-grid">
        <div class="obs-level-box">
          <span class="small muted">1차 지지선</span>
          <strong class="mono">${ds.support1 ? `${fmtNum(ds.support1)}원` : '-'}</strong>
          <span class="small down mono">${ds.support1Pct != null ? `${ds.support1Pct}%` : '-'} · ${esc(ds.support1Basis || '-')}</span>
        </div>
        <div class="obs-level-box">
          <span class="small muted">2차 지지선</span>
          <strong class="mono">${ds.support2 ? `${fmtNum(ds.support2)}원` : '-'}</strong>
          <span class="small down mono">${ds.support2Pct != null ? `${ds.support2Pct}%` : '-'} · ${esc(ds.support2Basis || '-')}</span>
        </div>
        <div class="obs-level-box danger">
          <span class="small muted">손절 참고 가격</span>
          <strong class="mono up">${ds.stopLossRef ? `${fmtNum(ds.stopLossRef)}원` : '-'}</strong>
          <span class="small up mono">${ds.stopLossPct != null ? `${ds.stopLossPct}%` : '-'} (이탈 주의)</span>
        </div>
      </div>
      <div class="small muted">${esc(ds.cautionText || '')}</div>
      <div class="small muted mono">참고 상단 저항: 1차 ${ds.resistance1 ? `${fmtNum(ds.resistance1)}원` : '-'} / 2차 ${ds.resistance2 ? `${fmtNum(ds.resistance2)}원` : '-'}</div>
    `;
  }

  // ③ 거래량이 붙고 있는지 여부
  const vf = detail.volumeAnalysis || {};
  const vfEl = $('#obsDetailVolume');
  if (vfEl) {
    const vfBadgeCls = vf.statusCode === 'STRONG_INFLOW'
      ? 'obs-badge-new'
      : vf.statusCode === 'INFLOW'
        ? 'obs-badge-grade-a'
        : vf.statusCode === 'LOW'
          ? 'obs-badge-downgrade'
          : 'obs-badge-keep';
    vfEl.innerHTML = `
      <div class="obs-analysis-head">
        <h3>📊 거래량이 붙고 있는지 여부</h3>
        <span class="obs-badge ${vfBadgeCls}">${esc(vf.status || '-')}</span>
      </div>
      <div class="small muted mono">
        20일 평균 대비 <strong>${vf.ratio != null ? `${vf.ratio}배 (${vf.ratioPct}%)` : '-'}</strong>
        ${vf.vol60RatioPct != null ? ` · 60분봉 <strong>${vf.vol60RatioPct}%</strong>` : ''}
      </div>
      <ul class="obs-reason-list">
        ${(vf.details || []).map((d) => `<li>${esc(d)}</li>`).join('')}
      </ul>
    `;
  }

  // ④ 외국인·기관 수급
  const fl = detail.investorFlow || {};
  const flEl = $('#obsDetailFlow');
  if (flEl) {
    const f5 = fl.cum5d?.foreign;
    const i5 = fl.cum5d?.institution;
    const f20 = fl.cum20d?.foreign;
    const i20 = fl.cum20d?.institution;
    flEl.innerHTML = `
      <div class="obs-analysis-head">
        <h3>🌏 외국인 · 기관 수급</h3>
        <span class="obs-badge ${(f5 > 0 && i5 > 0) ? 'obs-badge-grade-a' : 'obs-badge-keep'}">${esc(fl.status || '-')}</span>
      </div>
      <div class="small muted mono">
        5일 누적: 외국인 <strong class="${dirClass(f5)}">${fmtSigned(f5)}주</strong> · 기관 <strong class="${dirClass(i5)}">${fmtSigned(i5)}주</strong>
        ${fl.foreignStreak >= 2 ? ` · 외국인 ${fl.foreignStreak}일 연속 순매수` : ''}
      </div>
      <div class="small muted mono">
        20일 누적: 외국인 <strong class="${dirClass(f20)}">${fmtSigned(f20)}주</strong> · 기관 <strong class="${dirClass(i20)}">${fmtSigned(i20)}주</strong>
        ${fl.foreignRatio != null ? ` · 외인보유 ${fl.foreignRatio}%` : ''}
      </div>
      ${(fl.daily || []).length ? `
        <table class="obs-flow-mini-table mono">
          <thead>
            <tr><th>일자</th><th>외국인(주)</th><th>기관(주)</th></tr>
          </thead>
          <tbody>
            ${fl.daily.map((r) => `
              <tr>
                <td>${esc(r.date || '-')}</td>
                <td class="${dirClass(r.foreign)}">${fmtSigned(r.foreign)}</td>
                <td class="${dirClass(r.institution)}">${fmtSigned(r.institution)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      ` : '<div class="small muted">일별 수급 데이터가 없습니다.</div>'}
    `;
  }
}

function renderDailyObservationYoutube(detail) {
  const yt = detail?.youtubePack;
  if (!yt) return;

  const tag = $('#obsYoutubeStockTag');
  if (tag) tag.textContent = `${detail.name} (${detail.code})`;
  const safety = $('#obsYoutubeSafetyBadge');
  if (safety) {
    safety.textContent = yt.safetyVerified ? '✅ 추천 표현 차단 검증 완료' : '⚠️ 표현 재검토 필요';
  }

  const titlesEl = $('#obsYoutubeTitlesList');
  if (titlesEl) {
    titlesEl.innerHTML = (yt.titles || []).map((t, idx) => `
      <div class="obs-yt-title-item">
        <span><strong class="mono muted" style="margin-right:6px;">#${idx + 1}</strong>${esc(t)}</span>
        <button type="button" class="btn btn-ghost btn-sm obs-copy-title-btn" data-copy-idx="${idx}">복사</button>
      </div>
    `).join('');
  }

  const longEl = $('#obsYoutubeLongText');
  if (longEl) longEl.value = yt.longFormOutline || '';

  const shortsEl = $('#obsYoutubeShortsText');
  if (shortsEl) shortsEl.value = yt.shorts45s || '';
}

function syncRecordFormTarget(detail) {
  if (!detail) return;
  const editId = $('#obsRecordEditId')?.value;
  if (editId) return; // 기존 기록 수정 중일 때는 덮어쓰지 않음
  const lbl = $('#obsRecordStockLabel');
  if (lbl) {
    lbl.className = '';
    lbl.textContent = `${detail.name} (${detail.code}) · ${detail.themeName || '-'} · 기록 기준가 ${detail.price ? `${fmtNum(detail.price)}원` : '-'}`;
  }
}

function setObsDecision(decision) {
  state.dailyObsDecision = decision;
  $$('#obsRecordForm .obs-decision-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.decision === decision);
  });
}

function resetObsRecordForm() {
  if ($('#obsRecordEditId')) $('#obsRecordEditId').value = '';
  if ($('#obsRecordReason')) $('#obsRecordReason').value = '';
  if ($('#obsRecordYoutubeCheck')) $('#obsRecordYoutubeCheck').checked = false;
  if ($('#obsRecordYoutubeTitle')) $('#obsRecordYoutubeTitle').value = '';
  setObsDecision('관망');
  $('#obsRecordCancelEditBtn')?.classList.add('hidden');
  if ($('#obsRecordSaveBtn')) $('#obsRecordSaveBtn').textContent = '💾 판단 기록 저장';
  if (state.dailyObsDetail) syncRecordFormTarget(state.dailyObsDetail);
}

async function loadDailyObservationRecords(silent = false) {
  try {
    const res = await apiGet('/api/daily-observation/records');
    state.dailyObsRecordsData = res;
    renderDailyObservationRecords();
    if (state.dailyObsData) renderDailyObservation();
    if (!silent) showToast('기록된 종목의 실시간 등락률과 성적표가 갱신되었습니다.');
  } catch (err) {
    console.error('[DailyObs Records Error]', err);
    if (!silent) showToast(`성적표 조회 실패: ${err.message}`);
  }
}

function renderDailyObservationRecords() {
  const data = state.dailyObsRecordsData;
  if (!data) return;

  const sc = data.scorecard || {};
  const scEl = $('#obsScorecardSummary');
  if (scEl) {
    const buyRateStr = sc.buyHitRatePct != null ? `${sc.buyHitRatePct}%` : '-';
    const exRateStr = sc.excludeHitRatePct != null ? `${sc.excludeHitRatePct}%` : '-';
    scEl.innerHTML = `
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">전체 기록 (맞음/틀림 투명 집계)</span>
        <span class="obs-kpi-value">${sc.totalCount ?? 0}건</span>
        <span class="obs-kpi-sub">맞음 ${sc.overallHits ?? 0} · 틀림 ${sc.overallMisses ?? 0}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🟢 매수 판단 성적표</span>
        <span class="obs-kpi-value ${dirClass(sc.buyAvgReturnPct)}">${sc.buyAvgReturnPct != null ? fmtPct(sc.buyAvgReturnPct) : '-'}</span>
        <span class="obs-kpi-sub">${sc.buyCount ?? 0}건 · 맞음 ${sc.buyHits ?? 0} / 틀림 ${sc.buyMisses ?? 0} (${buyRateStr})</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">⚪ 제외 판단 회피 성적표</span>
        <span class="obs-kpi-value">${exRateStr}</span>
        <span class="obs-kpi-sub">${sc.excludeCount ?? 0}건 · 회피 ${sc.excludeHits ?? 0} / 놓침 ${sc.excludeMisses ?? 0}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🟡 관망 기록</span>
        <span class="obs-kpi-value">${sc.watchCount ?? 0}건</span>
        <span class="obs-kpi-sub">전체 평균 등락 ${sc.allAvgReturnPct != null ? fmtPct(sc.allAvgReturnPct) : '-'}</span>
      </div>
      <div class="obs-kpi-item">
        <span class="obs-kpi-label">🎬 유튜브 제작 완료</span>
        <span class="obs-kpi-value up">${sc.youtubeCount ?? 0}편</span>
        <span class="obs-kpi-sub">업로드 여부 추적 중</span>
      </div>
    `;
  }

  const upd = $('#obsRecordsUpdatedText');
  if (upd) upd.textContent = data.updatedAtKst ? `실시간 추적 기준: ${data.updatedAtKst}` : '';

  const tbody = $('#obsRecordsTableBody');
  if (!tbody) return;

  let records = [...(data.records || [])];
  const f = state.dailyObsRecordFilter || 'ALL';
  if (f === '매수' || f === '관망' || f === '제외') {
    records = records.filter((r) => r.decision === f);
  } else if (f === 'YOUTUBE') {
    records = records.filter((r) => r.youtubeUploaded);
  } else if (f === 'HIT') {
    records = records.filter((r) => r.outcomeCode === 'HIT');
  } else if (f === 'MISS') {
    records = records.filter((r) => r.outcomeCode === 'MISS');
  }

  if (!records.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="muted" style="text-align:center; padding:22px;">표시할 기록이 없습니다.</td></tr>';
    return;
  }

  tbody.innerHTML = records.map((r) => {
    const retCls = dirClass(r.returnPct);
    const decCls = r.decision === '매수' ? 'obs-badge-grade-a' : r.decision === '제외' ? 'obs-badge-keep' : 'obs-badge-upgrade';
    const outCls = r.outcomeCode === 'HIT' ? 'obs-outcome-hit' : r.outcomeCode === 'MISS' ? 'obs-outcome-miss' : 'obs-outcome-pending';
    return `
      <tr>
        <td class="mono small">
          <div>${esc(r.date)}</div>
          <div class="muted">+${r.daysElapsed ?? 0}일</div>
        </td>
        <td>
          <a href="#" class="obs-rec-jump" data-obs-code="${esc(r.code)}"><strong>${esc(r.name)}</strong></a>
          <div class="small muted">${esc(r.code)} · ${esc(r.themeName || '-')}</div>
        </td>
        <td><span class="obs-badge ${decCls}">${esc(r.decision)}</span></td>
        <td class="right mono small">
          <div>${fmtNum(r.recordedPrice)}원 → <strong>${fmtNum(r.currentPrice)}원</strong></div>
          ${r.stopLossBroken ? '<div class="up">⚠️ 손절 참고가 이탈</div>' : ''}
        </td>
        <td class="right mono ${retCls}">
          <strong>${fmtPct(r.returnPct)}</strong>
          <div class="small">${fmtSigned(r.priceDiff)}원</div>
        </td>
        <td><span class="obs-outcome-badge ${outCls}">${esc(r.outcome || '-')}</span></td>
        <td class="small">
          ${r.youtubeUploaded
            ? `<span class="obs-badge obs-badge-new" title="${esc(r.youtubeTitle || '')}">🎬 올림</span>`
            : '<span class="muted">미업로드</span>'}
        </td>
        <td class="small" style="max-width:220px; word-break:keep-all;">
          <div>${esc(r.reason || '-')}</div>
          ${r.youtubeTitle ? `<div class="muted" style="margin-top:2px;">🎬 ${esc(r.youtubeTitle)}</div>` : ''}
        </td>
        <td>
          <div style="display:flex; gap:4px;">
            <button type="button" class="btn btn-ghost btn-sm obs-rec-edit-btn" data-rec-id="${esc(r.id)}">수정</button>
            <button type="button" class="btn btn-ghost btn-sm obs-rec-del-btn" data-rec-id="${esc(r.id)}">삭제</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
}

function bindDailyObservationEvents() {
  // 기준 날짜 변경 (드롭다운 / 이전·다음 / 빠른 칩 / 오늘로 돌아가기)
  const switchObsDate = (targetDate) => {
    state.dailyObsDate = targetDate || 'today';
    state.dailyObsThemeFilter = 'ALL';
    loadDailyObservation(false, false);
  };

  $('#obsDateSelect')?.addEventListener('change', (e) => {
    switchObsDate(e.target.value || 'today');
  });

  $('#obsPrevDateBtn')?.addEventListener('click', () => {
    const nav = getObsNavigableDates(state.dailyObsData);
    const curVal = state.dailyObsDate === nav.todayDate ? 'today' : (state.dailyObsDate || 'today');
    const idx = nav.orderedValues.indexOf(curVal);
    if (idx >= 0 && idx < nav.orderedValues.length - 1) {
      switchObsDate(nav.orderedValues[idx + 1]);
    }
  });

  $('#obsNextDateBtn')?.addEventListener('click', () => {
    const nav = getObsNavigableDates(state.dailyObsData);
    const curVal = state.dailyObsDate === nav.todayDate ? 'today' : (state.dailyObsDate || 'today');
    const idx = nav.orderedValues.indexOf(curVal);
    if (idx > 0) {
      switchObsDate(nav.orderedValues[idx - 1]);
    }
  });

  $('#obsGoTodayBtn')?.addEventListener('click', () => switchObsDate('today'));
  $('#obsBannerGoTodayBtn')?.addEventListener('click', () => switchObsDate('today'));

  $('#obsQuickDateChips')?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-obs-quick-date]');
    if (!chip) return;
    switchObsDate(chip.dataset.obsQuickDate || 'today');
  });

  // 오늘 비교 패널 & 종목별 순위 추이 표 클릭 -> 하단 분석 카드 열기
  $('#obsVsTodayPanel')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-obs-code]');
    if (row) selectDailyObservationStock(row.dataset.obsCode, state.dailyObsTf || 'day', true);
  });

  $('#obsRankHistoryFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rh-filter]');
    if (!btn) return;
    $$('#obsRankHistoryFilterGroup [data-rh-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.dailyObsRankHistoryFilter = btn.dataset.rhFilter || 'ALL';
    renderDailyObservationRankHistory();
  });

  $('#obsRankHistoryDaysSelect')?.addEventListener('change', (e) => {
    const days = Number(e.target.value) || 7;
    state.dailyObsRankHistoryDays = days;
    loadDailyObservationHistoryMatrix(days);
  });

  $('#obsRankHistoryBody')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-obs-code]');
    if (row) selectDailyObservationStock(row.dataset.obsCode, state.dailyObsTf || 'day', true);
  });

  // 실시간 재집계
  $('#obsRefreshBtn')?.addEventListener('click', () => {
    state.dailyObsDate = 'today';
    loadDailyObservation(false, true);
  });

  // 전체 주도 테마 보기
  $('#obsResetThemeBtn')?.addEventListener('click', () => {
    state.dailyObsThemeFilter = 'ALL';
    renderDailyObservation();
  });

  // 상단 주도 테마 카드 클릭 -> 테마 필터 토글
  $('#obsLeadingThemesGrid')?.addEventListener('click', (e) => {
    const card = e.target.closest('.obs-theme-card[data-obs-theme]');
    if (!card) return;
    const themeName = card.dataset.obsTheme;
    state.dailyObsThemeFilter = state.dailyObsThemeFilter === themeName ? 'ALL' : themeName;
    renderDailyObservation();
  });

  // 중단 상태 필터 (전체 / 신규 / 교집합 / B→A)
  $('#obsStatusFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-obs-filter]');
    if (!btn) return;
    $$('#obsStatusFilterGroup [data-obs-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.dailyObsStatusFilter = btn.dataset.obsFilter;
    renderDailyObservationTable();
  });

  // 검색 및 정렬
  $('#obsSearchInput')?.addEventListener('input', (e) => {
    state.dailyObsQuery = e.target.value || '';
    renderDailyObservationTable();
  });
  $('#obsSortSelect')?.addEventListener('change', (e) => {
    state.dailyObsSort = e.target.value || 'priority';
    renderDailyObservationTable();
  });

  // 중단 테이블 행 클릭 -> 하단 종목 분석 카드 열기
  $('#obsTableBody')?.addEventListener('click', (e) => {
    const rowOrBtn = e.target.closest('[data-obs-code]');
    if (!rowOrBtn) return;
    selectDailyObservationStock(rowOrBtn.dataset.obsCode, state.dailyObsTf || 'day', true);
  });

  // 등급 변화 / 이탈 종목 클릭 -> 하단 분석 카드 열기
  $('#obsGradeChangesBox')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-obs-code]');
    if (row) selectDailyObservationStock(row.dataset.obsCode, state.dailyObsTf || 'day', true);
  });
  $('#obsDroppedBox')?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-obs-code]');
    if (row) selectDailyObservationStock(row.dataset.obsCode, state.dailyObsTf || 'day', true);
  });

  // 차트 주기 전환 (일봉 / 주봉 / 60분봉)
  $$('[data-obs-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.dailyObsSelectedCode) return;
      selectDailyObservationStock(state.dailyObsSelectedCode, btn.dataset.obsTf, false);
    });
  });

  // 종목 심층 분석 열기
  $('#obsOpenDeepStockBtn')?.addEventListener('click', () => {
    const code = $('#obsOpenDeepStockBtn')?.dataset?.code || state.dailyObsSelectedCode;
    if (code) openStockAnalyzer(code);
  });

  // 유튜브 변환 버튼 & 복사 버튼들
  $('#obsOpenYoutubeBtn')?.addEventListener('click', () => {
    if (!state.dailyObsDetail) {
      showToast('먼저 분석할 종목을 선택해주세요.');
      return;
    }
    const card = $('#obsYoutubeCard');
    if (card) {
      card.classList.remove('hidden');
      renderDailyObservationYoutube(state.dailyObsDetail);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
  $('#obsCloseYoutubeBtn')?.addEventListener('click', () => {
    $('#obsYoutubeCard')?.classList.add('hidden');
  });
  $('#obsYoutubeTitlesList')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.obs-copy-title-btn[data-copy-idx]');
    if (!btn || !state.dailyObsDetail?.youtubePack) return;
    const idx = Number(btn.dataset.copyIdx);
    const title = state.dailyObsDetail.youtubePack.titles?.[idx];
    if (title) copyTextToClipboard(title, `제목 후보 #${idx + 1}`);
  });
  $('#obsCopyTitlesBtn')?.addEventListener('click', () => {
    const titles = state.dailyObsDetail?.youtubePack?.titles || [];
    if (titles.length) copyTextToClipboard(titles.map((t, i) => `${i + 1}. ${t}`).join('\n'), '제목 후보 전체');
  });
  $('#obsCopyLongBtn')?.addEventListener('click', () => {
    const text = $('#obsYoutubeLongText')?.value || '';
    if (text) copyTextToClipboard(text, '롱폼 대본 개요');
  });
  $('#obsCopyShortsBtn')?.addEventListener('click', () => {
    const text = $('#obsYoutubeShortsText')?.value || '';
    if (text) copyTextToClipboard(text, '45초 쇼츠 대본');
  });
  $('#obsCopyAllYoutubeBtn')?.addEventListener('click', () => {
    const yt = state.dailyObsDetail?.youtubePack;
    if (!yt) return;
    const combined = [
      '=== 영상 제목 후보 ===',
      ...(yt.titles || []).map((t, i) => `${i + 1}. ${t}`),
      '',
      '=== 롱폼 대본 개요 ===',
      yt.longFormOutline || '',
      '',
      '=== 45초 쇼츠 대본 ===',
      yt.shorts45s || ''
    ].join('\n');
    copyTextToClipboard(combined, '유튜브 전체 패키지');
  });

  // 판단 선택 버튼 (매수 / 관망 / 제외)
  $$('#obsRecordForm .obs-decision-btn').forEach((btn) => {
    btn.addEventListener('click', () => setObsDecision(btn.dataset.decision));
  });

  // 수정 취소
  $('#obsRecordCancelEditBtn')?.addEventListener('click', () => resetObsRecordForm());

  // 기록 저장 폼 제출
  $('#obsRecordForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = ($('#obsRecordEditId')?.value || '').trim();
    const editingRec = editId ? (state.dailyObsRecordsData?.records || []).find((r) => r.id === editId) : null;
    const detail = state.dailyObsDetail;

    if (!editingRec && !detail) {
      showToast('먼저 위 목록에서 기록할 종목을 선택해주세요.');
      return;
    }

    const payload = editingRec
      ? {
        id: editingRec.id,
        code: editingRec.code,
        name: editingRec.name,
        themeName: editingRec.themeName,
        gradeAtRecord: editingRec.gradeAtRecord,
        recordedPrice: editingRec.recordedPrice,
        supportPrice: editingRec.supportPrice,
        stopLossRef: editingRec.stopLossRef,
        pullbackStatus: editingRec.pullbackStatus,
        sourceMenus: editingRec.sourceMenus,
        isIntersection: editingRec.isIntersection,
        decision: state.dailyObsDecision,
        reason: ($('#obsRecordReason')?.value || '').trim(),
        youtubeUploaded: Boolean($('#obsRecordYoutubeCheck')?.checked),
        youtubeTitle: ($('#obsRecordYoutubeTitle')?.value || '').trim()
      }
      : {
        code: detail.code,
        name: detail.name,
        themeName: detail.themeName,
        gradeAtRecord: detail.grade || 'A',
        recordedPrice: detail.price,
        supportPrice: detail.downsideLevels?.support1 || null,
        stopLossRef: detail.downsideLevels?.stopLossRef || null,
        pullbackStatus: detail.pullbackAnalysis?.status || '',
        sourceMenus: (detail.observation?.sources || []).map((s) => s.label),
        isIntersection: Boolean(detail.observation?.isIntersection),
        decision: state.dailyObsDecision,
        reason: ($('#obsRecordReason')?.value || '').trim(),
        youtubeUploaded: Boolean($('#obsRecordYoutubeCheck')?.checked),
        youtubeTitle: ($('#obsRecordYoutubeTitle')?.value || '').trim()
      };

    const saveBtn = $('#obsRecordSaveBtn');
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = '저장 중...';
    }
    try {
      const res = await apiPost('/api/daily-observation/records', payload);
      if (res.tracking) {
        state.dailyObsRecordsData = res.tracking;
        renderDailyObservationRecords();
        if (state.dailyObsData) renderDailyObservation();
      }
      resetObsRecordForm();
      showToast(`${payload.name} (${payload.decision}) 판단 기록이 저장되었습니다.`);
    } catch (err) {
      showToast(`기록 저장 실패: ${err.message}`);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = '💾 판단 기록 저장';
      }
    }
  });

  // 성적표 실시간 수익률 갱신 & 필터
  $('#obsRefreshRecordsBtn')?.addEventListener('click', () => loadDailyObservationRecords(false));
  $('#obsRecordFilterGroup')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-rec-filter]');
    if (!btn) return;
    $$('#obsRecordFilterGroup [data-rec-filter]').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.dailyObsRecordFilter = btn.dataset.recFilter;
    renderDailyObservationRecords();
  });

  // 성적표 테이블 내 종목 클릭 / 수정 / 삭제
  $('#obsRecordsTableBody')?.addEventListener('click', async (e) => {
    const jump = e.target.closest('.obs-rec-jump[data-obs-code]');
    if (jump) {
      e.preventDefault();
      selectDailyObservationStock(jump.dataset.obsCode, state.dailyObsTf || 'day', true);
      return;
    }

    const editBtn = e.target.closest('.obs-rec-edit-btn[data-rec-id]');
    if (editBtn) {
      const rec = (state.dailyObsRecordsData?.records || []).find((r) => r.id === editBtn.dataset.recId);
      if (!rec) return;
      $('#obsRecordEditId').value = rec.id;
      $('#obsRecordStockLabel').className = '';
      $('#obsRecordStockLabel').textContent = `[수정] ${rec.name} (${rec.code}) · ${rec.date} 기록가 ${fmtNum(rec.recordedPrice)}원`;
      setObsDecision(rec.decision);
      $('#obsRecordReason').value = rec.reason || '';
      $('#obsRecordYoutubeCheck').checked = Boolean(rec.youtubeUploaded);
      $('#obsRecordYoutubeTitle').value = rec.youtubeTitle || '';
      $('#obsRecordCancelEditBtn')?.classList.remove('hidden');
      $('#obsRecordSaveBtn').textContent = '💾 수정 내용 저장';
      $('#obsRecordForm')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const delBtn = e.target.closest('.obs-rec-del-btn[data-rec-id]');
    if (delBtn) {
      const id = delBtn.dataset.recId;
      if (!confirm('이 관찰 기록을 삭제하시겠습니까?')) return;
      try {
        const res = await apiPost('/api/daily-observation/records/delete', { id });
        if (res.tracking) {
          state.dailyObsRecordsData = res.tracking;
          renderDailyObservationRecords();
          if (state.dailyObsData) renderDailyObservation();
        }
        showToast('기록이 삭제되었습니다.');
      } catch (err) {
        showToast(`삭제 실패: ${err.message}`);
      }
    }
  });
}

boot();
