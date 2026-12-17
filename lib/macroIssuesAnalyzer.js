// K-STOCK MASTER — Today's Macro · Issues · Themes Integrated Analyzer
// Reuses Yahoo Finance / Naver Stock macro & theme fetchers, aggregates domestic & global news
// headlines with copyright-safe fact summaries (never stores or exposes full article bodies),
// clusters duplicate coverage, ranks TOP 5 Domestic / TOP 5 Global market-moving issues,
// and maps each issue to live moving themes and 3-5 representative reacting stocks.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchDomesticIndices,
  fetchDomesticRankings,
  fetchIndexDailyCandles,
  fetchKrxKindToday,
  fetchMarketNews,
  fetchStockDisclosures,
  fetchStockNews,
  fetchThemeStocks,
  fetchThemes,
  isEtfOrEtn,
  parseNum
} from './fetchers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SNAPSHOT_FILE = path.join(__dirname, '..', 'data', 'macro_issues_snapshot.json');

const NAVER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json, text/plain, */*',
  Referer: 'https://m.stock.naver.com/'
};

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/json'
};

const RSS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8'
};

// In-memory cache keyed by `${dateMode}:${slotKey}`
const engineCache = new Map();
const inFlightRequests = new Map();

export function clearMacroIssuesCache() {
  engineCache.clear();
}

// Expose latest cached payload (for cross-tab enrichment such as morning-watch common issue badges)
export function getLatestCachedMacroIssues(dateMode = 'today') {
  let latest = null;
  for (const [key, entry] of engineCache.entries()) {
    if (!key.startsWith(`${dateMode}:`)) continue;
    if (!latest || (entry.expiresAt || 0) > (latest.expiresAt || 0)) {
      latest = entry;
    }
  }
  return latest?.data || null;
}

// ---------- KST Date & Scheduled Cache Slot (08:30 / 15:45 / 20:00 KST) ----------
function getKstParts(now = new Date()) {
  const sv = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // YYYY-MM-DD HH:mm:ss
  const [dateStr, timeStr] = sv.split(' ');
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute, second] = timeStr.split(':').map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    dateStr,
    timeStr,
    hm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    formattedKst: `${dateStr} ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} KST`,
    year,
    month,
    day,
    hour,
    minute,
    second,
    hhmm: hour * 100 + minute,
    dow
  };
}

export function getMacroIssuesCacheSlotInfo(now = new Date()) {
  const k = getKstParts(now);
  const isWeekend = k.dow === 0 || k.dow === 6;

  if (isWeekend) {
    return {
      slotId: 'WEEKEND_CLOSE',
      slotKey: `${k.dateStr}_WEEKEND`,
      slotLabel: '주말 휴장 · 직전 마감 기준',
      nextRefreshLabel: '평일 08:30 장전 자동 갱신',
      ttlMs: 20 * 60_000,
      kst: k
    };
  }

  if (k.hhmm < 830) {
    return {
      slotId: 'PRE_0830',
      slotKey: `${k.dateStr}_PRE0830`,
      slotLabel: '08:30 장전 갱신 대기 (직전 20:00 NXT 기준)',
      nextRefreshLabel: '08:30 장전 갱신 예정',
      ttlMs: 10 * 60_000,
      kst: k
    };
  }

  if (k.hhmm < 1545) {
    return {
      slotId: 'SLOT_0830',
      slotKey: `${k.dateStr}_0830`,
      slotLabel: '08:30 장전 기준 (장중 실시간 보정)',
      nextRefreshLabel: '15:45 장마감 기준 자동 전환',
      ttlMs: 5 * 60_000, // Live intraday updates every 5 min
      kst: k
    };
  }

  if (k.hhmm < 2000) {
    return {
      slotId: 'SLOT_1545',
      slotKey: `${k.dateStr}_1545`,
      slotLabel: '15:45 장마감 기준',
      nextRefreshLabel: '20:00 NXT 마감 기준 자동 전환',
      ttlMs: 12 * 60_000,
      kst: k
    };
  }

  return {
    slotId: 'SLOT_2000',
    slotKey: `${k.dateStr}_2000`,
    slotLabel: '20:00 NXT 마감 기준',
    nextRefreshLabel: '익일 08:30 장전 기준 자동 전환',
    ttlMs: 20 * 60_000,
    kst: k
  };
}

// ---------- Snapshot Persistence (Local FS optional, safe on read-only Vercel) ----------
function readSnapshotStore() {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return {};
    return JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf-8')) || {};
  } catch {
    return {};
  }
}

function writeSnapshotStore(dateKey, payload) {
  try {
    const dir = path.dirname(SNAPSHOT_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const store = readSnapshotStore();
    store[dateKey] = {
      savedAt: payload.updatedAt,
      updatedAtKst: payload.updatedAtKst,
      slotLabel: payload.cacheSlot?.slotLabel,
      macroSummaryLine: payload.macroBar?.summaryLine
    };
    const keys = Object.keys(store).sort().slice(-14);
    const trimmed = {};
    for (const key of keys) trimmed[key] = store[key];
    fs.writeFileSync(SNAPSHOT_FILE, JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch {
    // Ignore on read-only serverless file systems
  }
}

// ---------- 1. Macro Comparison Series (Yesterday vs Today / Prev-Day vs Yesterday) ----------
const MACRO_YAHOO_ITEMS = [
  {
    id: 'USDKRW',
    name: '원/달러 환율',
    shortName: '원/달러',
    yahoo: 'KRW=X',
    naverFx: 'FX_USDKRW',
    category: 'fx',
    unit: '원',
    decimals: 2,
    sourceLabel: '네이버·Yahoo'
  },
  {
    id: 'US10Y',
    name: '미국 10년물 국채금리',
    shortName: '미 10년물',
    yahoo: '^TNX',
    category: 'bond',
    unit: '%',
    decimals: 3,
    isYieldBp: true,
    sourceLabel: 'Yahoo Finance'
  },
  {
    id: 'NASDAQ',
    name: '나스닥 종합',
    shortName: '나스닥',
    yahoo: '^IXIC',
    category: 'us',
    unit: 'pt',
    decimals: 2,
    sourceLabel: 'Yahoo Finance'
  },
  {
    id: 'SP500',
    name: 'S&P 500',
    shortName: 'S&P500',
    yahoo: '^GSPC',
    category: 'us',
    unit: 'pt',
    decimals: 2,
    sourceLabel: 'Yahoo Finance'
  },
  {
    id: 'SOX',
    name: '필라델피아 반도체(SOX)',
    shortName: '필라델피아 반도체',
    yahoo: '^SOX',
    category: 'us',
    unit: 'pt',
    decimals: 2,
    sourceLabel: 'Yahoo Finance'
  },
  {
    id: 'WTI',
    name: 'WTI 원유',
    shortName: 'WTI 유가',
    yahoo: 'CL=F',
    category: 'commodity',
    unit: 'USD',
    decimals: 2,
    sourceLabel: 'Yahoo Finance'
  }
];

async function fetchYahooDailySeries(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=10d`;
  const res = await fetch(url, { headers: YAHOO_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const data = await res.json();
  const result = data?.chart?.result?.[0];
  if (!result?.meta) throw new Error('Invalid Yahoo payload');

  const meta = result.meta;
  const timestamps = result.timestamp || [];
  const rawCloses = result.indicators?.quote?.[0]?.close || [];
  const points = [];

  for (let i = 0; i < timestamps.length; i += 1) {
    const close = rawCloses[i];
    if (typeof close !== 'number' || !Number.isFinite(close)) continue;
    const d = new Date(timestamps[i] * 1000);
    const dateStr = d.toISOString().slice(0, 10);
    const last = points[points.length - 1];
    if (last && last.date === dateStr) {
      last.close = close;
    } else {
      points.push({ date: dateStr, close });
    }
  }

  // Ensure live regularMarketPrice is reflected on latest bar
  const livePrice = typeof meta.regularMarketPrice === 'number' && Number.isFinite(meta.regularMarketPrice)
    ? meta.regularMarketPrice
    : null;
  if (livePrice !== null && points.length > 0) {
    points[points.length - 1].close = livePrice;
  } else if (livePrice !== null && typeof meta.chartPreviousClose === 'number') {
    points.push({ date: 'prev', close: meta.chartPreviousClose });
    points.push({ date: 'latest', close: livePrice });
  }

  return {
    points,
    livePrice,
    prevCloseMeta: typeof meta.chartPreviousClose === 'number' ? meta.chartPreviousClose : null,
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(sym)}`
  };
}

async function fetchNaverFxQuote(reutersCode) {
  try {
    const url = `https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=${encodeURIComponent(reutersCode)}`;
    const res = await fetch(url, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const json = await res.json();
    const r = json?.result;
    if (!r) return null;
    const price = parseNum(r.calcPrice || r.closePrice);
    const change = parseNum(r.fluctuations);
    const isFall = r.fluctuationsType?.name === 'FALLING';
    const signedChange = change !== null ? (isFall ? -Math.abs(change) : Math.abs(change)) : null;
    return {
      price,
      change: signedChange,
      prevPrice: price !== null && signedChange !== null ? Number((price - signedChange).toFixed(2)) : null,
      sourceUrl: `https://m.stock.naver.com/marketindex/exchange/${reutersCode}`
    };
  } catch {
    return null;
  }
}

function buildComparisonItem(meta, prevObj, currObj, dateMode, extra = {}) {
  const decimals = meta.decimals ?? 2;
  const round = (v) => (v !== null && v !== undefined && Number.isFinite(v) ? Number(v.toFixed(decimals)) : null);
  const prevValue = round(prevObj?.value ?? null);
  const currValue = round(currObj?.value ?? null);

  let change = null;
  let changeRate = null;
  if (prevValue !== null && currValue !== null) {
    change = round(currValue - prevValue);
    if (prevValue !== 0 && !meta.isNetFlow) {
      changeRate = Number((((currValue - prevValue) / Math.abs(prevValue)) * 100).toFixed(2));
    }
  }

  const refDelta = meta.isNetFlow ? currValue : change;
  let direction = 'FLAT';
  let arrow = '─';
  if (refDelta !== null && Math.abs(refDelta) > 0.0001) {
    direction = refDelta > 0 ? 'UP' : 'DOWN';
    arrow = refDelta > 0 ? '▲' : '▼';
  }

  let subText = extra.subText || '';
  if (meta.isYieldBp && change !== null) {
    const bp = Number((change * 100).toFixed(1));
    subText = `${bp > 0 ? '+' : ''}${bp}bp`;
  }

  return {
    id: meta.id,
    name: meta.name,
    shortName: meta.shortName || meta.name,
    category: meta.category,
    unit: meta.unit,
    decimals,
    isNetFlow: Boolean(meta.isNetFlow),
    isYieldBp: Boolean(meta.isYieldBp),
    prevLabel: dateMode === 'yesterday' ? '전전일' : '어제',
    currLabel: dateMode === 'yesterday' ? '어제' : '오늘',
    prevDate: prevObj?.date || null,
    currDate: currObj?.date || null,
    prevValue,
    currValue,
    change,
    changeRate,
    direction,
    arrow,
    subText,
    source: extra.source || meta.sourceLabel || '실시간 연동',
    sourceUrl: extra.sourceUrl || '#'
  };
}

function parseNaverMarketTrendRow(row) {
  const map = {};
  for (const item of row?.netAmounts || []) {
    const val = Number(String(item.diffValue ?? '0').replace(/,/g, ''));
    map[item.investorGubun] = Number.isFinite(val) ? val : 0;
  }
  const toEok = (won) => Math.round((won || 0) / 1e8);
  const rawDate = String(row?.bizdate || '').replace(/\D/g, '');
  const isoDate = rawDate.length === 8 ? `${rawDate.slice(0, 4)}-${rawDate.slice(4, 6)}-${rawDate.slice(6, 8)}` : null;
  return {
    date: isoDate,
    bizdate: rawDate,
    time: row?.time || '',
    foreignEok: toEok(map['9000']),
    instEok: toEok(map['7000']),
    indivEok: toEok(map['8000'])
  };
}

async function fetchForeignNetBuyComparison(dateMode) {
  const kst = getKstParts();
  const bizdate = kst.dateStr.replace(/-/g, '');
  const headers = {
    ...NAVER_HEADERS,
    Referer: 'https://stock.naver.com/market/stock/kr/trend/trader'
  };

  const fetchDaily = async (marketType) => {
    try {
      const r = await fetch(
        `https://stock.naver.com/api/domestic/market/trend/daily?tradeType=KRX&marketType=${marketType}&bizdate=${bizdate}&startIdx=0&pageSize=8`,
        { headers, signal: AbortSignal.timeout(7000) }
      );
      if (!r.ok) return [];
      const j = await r.json();
      return Array.isArray(j?.content) ? j.content.map(parseNaverMarketTrendRow).filter((x) => x.date) : [];
    } catch {
      return [];
    }
  };

  const fetchIntraday = async (marketType) => {
    try {
      const r = await fetch(
        `https://stock.naver.com/api/domestic/market/trend/time?tradeType=KRX&marketType=${marketType}&bizdate=${bizdate}&startIdx=0&pageSize=3`,
        { headers, signal: AbortSignal.timeout(6000) }
      );
      if (!r.ok) return null;
      const j = await r.json();
      const first = Array.isArray(j?.content) ? j.content[0] : null;
      return first ? parseNaverMarketTrendRow(first) : null;
    } catch {
      return null;
    }
  };

  const [kospiDaily, kosdaqDaily, kospiIntra, kosdaqIntra] = await Promise.all([
    fetchDaily('KOSPI'),
    fetchDaily('KOSDAQ'),
    fetchIntraday('KOSPI'),
    fetchIntraday('KOSDAQ')
  ]);

  const byDate = new Map();
  for (const row of kospiDaily) {
    byDate.set(row.date, {
      date: row.date,
      kospiForeignEok: row.foreignEok,
      kosdaqForeignEok: 0
    });
  }
  for (const row of kosdaqDaily) {
    const cur = byDate.get(row.date) || { date: row.date, kospiForeignEok: 0, kosdaqForeignEok: 0 };
    cur.kosdaqForeignEok = row.foreignEok;
    byDate.set(row.date, cur);
  }

  // Merge live intraday if available
  const intraDate = kospiIntra?.date || kosdaqIntra?.date;
  if (intraDate) {
    const cur = byDate.get(intraDate) || { date: intraDate, kospiForeignEok: 0, kosdaqForeignEok: 0 };
    if (kospiIntra) cur.kospiForeignEok = kospiIntra.foreignEok;
    if (kosdaqIntra) cur.kosdaqForeignEok = kosdaqIntra.foreignEok;
    byDate.set(intraDate, cur);
  }

  const asc = [...byDate.values()]
    .map((x) => ({
      ...x,
      totalForeignEok: (x.kospiForeignEok || 0) + (x.kosdaqForeignEok || 0)
    }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const currIdx = dateMode === 'yesterday' ? asc.length - 2 : asc.length - 1;
  const prevIdx = currIdx - 1;
  const currRow = currIdx >= 0 ? asc[currIdx] : null;
  const prevRow = prevIdx >= 0 ? asc[prevIdx] : null;

  const fmtSign = (n) => `${n > 0 ? '+' : ''}${Math.round(n).toLocaleString('ko-KR')}`;
  const subText = currRow
    ? `코스피 ${fmtSign(currRow.kospiForeignEok)}억 · 코스닥 ${fmtSign(currRow.kosdaqForeignEok)}억`
    : '수급 데이터 대기';

  const card = buildComparisonItem(
    {
      id: 'FOREIGN_NET',
      name: '외국인 순매수 (합산)',
      shortName: '외국인 순매수',
      category: 'flow',
      unit: '억원',
      decimals: 0,
      isNetFlow: true,
      sourceLabel: '네이버 증권 (KRX)'
    },
    prevRow ? { date: prevRow.date, value: prevRow.totalForeignEok } : null,
    currRow ? { date: currRow.date, value: currRow.totalForeignEok } : null,
    dateMode,
    {
      subText,
      sourceUrl: 'https://stock.naver.com/market/stock/kr/trend/trader'
    }
  );

  // Override direction arrow to reflect change vs yesterday for comparison clarity, while keeping net direction
  if (currRow && prevRow) {
    const delta = currRow.totalForeignEok - prevRow.totalForeignEok;
    card.deltaVsPrev = delta;
    card.netDirection = currRow.totalForeignEok > 0 ? 'UP' : currRow.totalForeignEok < 0 ? 'DOWN' : 'FLAT';
    card.kospiForeignEok = currRow.kospiForeignEok;
    card.kosdaqForeignEok = currRow.kosdaqForeignEok;
    card.prevKospiForeignEok = prevRow.kospiForeignEok;
    card.prevKosdaqForeignEok = prevRow.kosdaqForeignEok;
  }

  return card;
}

async function fetchMacroComparisonBar(dateMode) {
  const [yahooResults, fxLive, domesticIndices, kospiCandles, kosdaqCandles, foreignCard] = await Promise.all([
    Promise.all(
      MACRO_YAHOO_ITEMS.map(async (meta) => {
        try {
          const series = await fetchYahooDailySeries(meta.yahoo);
          return { meta, series };
        } catch (err) {
          return { meta, series: null, error: err.message };
        }
      })
    ),
    fetchNaverFxQuote('FX_USDKRW'),
    fetchDomesticIndices().catch(() => []),
    fetchIndexDailyCandles('KOSPI', 20).catch(() => []),
    fetchIndexDailyCandles('KOSDAQ', 20).catch(() => []),
    fetchForeignNetBuyComparison(dateMode)
  ]);

  const items = [];

  for (const { meta, series } of yahooResults) {
    const pts = series?.points || [];
    let prevObj = null;
    let currObj = null;

    if (dateMode === 'yesterday') {
      if (pts.length >= 3) {
        prevObj = { date: pts[pts.length - 3].date, value: pts[pts.length - 3].close };
        currObj = { date: pts[pts.length - 2].date, value: pts[pts.length - 2].close };
      } else if (pts.length >= 2) {
        prevObj = { date: pts[0].date, value: pts[0].close };
        currObj = { date: pts[1].date, value: pts[1].close };
      }
    } else {
      if (pts.length >= 2) {
        prevObj = { date: pts[pts.length - 2].date, value: pts[pts.length - 2].close };
        currObj = { date: pts[pts.length - 1].date, value: pts[pts.length - 1].close };
      } else if (pts.length === 1) {
        prevObj = series?.prevCloseMeta ? { date: 'prev', value: series.prevCloseMeta } : null;
        currObj = { date: pts[0].date, value: pts[0].close };
      }
    }

    // Refine USD/KRW with Naver domestic FX for today mode
    let source = meta.sourceLabel;
    let sourceUrl = series?.sourceUrl || `https://finance.yahoo.com/quote/${encodeURIComponent(meta.yahoo)}`;
    if (meta.id === 'USDKRW' && dateMode === 'today' && fxLive?.price) {
      currObj = { date: currObj?.date || getKstParts().dateStr, value: fxLive.price };
      if (fxLive.prevPrice) {
        prevObj = { date: prevObj?.date || 'prev', value: fxLive.prevPrice };
      }
      source = '네이버 증권 (하나은행)';
      sourceUrl = fxLive.sourceUrl;
    }

    items.push(buildComparisonItem(meta, prevObj, currObj, dateMode, { source, sourceUrl }));
  }

  // Build KOSPI & KOSDAQ comparison cards
  const domMap = new Map(domesticIndices.map((d) => [d.code, d]));
  const buildDomesticIndexCard = (code, name, shortName, candles) => {
    const live = domMap.get(code);
    const sorted = [...(candles || [])].sort((a, b) => a.date.localeCompare(b.date));
    let prevObj = null;
    let currObj = null;

    if (dateMode === 'yesterday') {
      if (sorted.length >= 3) {
        prevObj = { date: sorted[sorted.length - 3].date, value: sorted[sorted.length - 3].closePrice };
        currObj = { date: sorted[sorted.length - 2].date, value: sorted[sorted.length - 2].closePrice };
      } else if (sorted.length >= 2) {
        prevObj = { date: sorted[0].date, value: sorted[0].closePrice };
        currObj = { date: sorted[1].date, value: sorted[1].closePrice };
      }
    } else {
      if (live?.price !== null && live?.price !== undefined) {
        const prevVal = live.change !== null && live.change !== undefined
          ? live.price - live.change
          : (sorted.length >= 2 ? sorted[sorted.length - 2].closePrice : null);
        prevObj = prevVal !== null ? { date: sorted[sorted.length - 2]?.date || 'prev', value: prevVal } : null;
        currObj = { date: sorted[sorted.length - 1]?.date || getKstParts().dateStr, value: live.price };
      } else if (sorted.length >= 2) {
        prevObj = { date: sorted[sorted.length - 2].date, value: sorted[sorted.length - 2].closePrice };
        currObj = { date: sorted[sorted.length - 1].date, value: sorted[sorted.length - 1].closePrice };
      }
    }

    return buildComparisonItem(
      {
        id: code,
        name,
        shortName,
        category: 'korea',
        unit: 'pt',
        decimals: 2,
        sourceLabel: '네이버 증권 (KRX)'
      },
      prevObj,
      currObj,
      dateMode,
      {
        source: '네이버 증권 (KRX)',
        sourceUrl: live?.sourceUrl || `https://m.stock.naver.com/domestic/index/${code}/total`,
        subText: live?.marketStatus === 'OPEN' ? '정규장 실시간' : (dateMode === 'yesterday' ? '전일 종가' : '최신 마감/현황')
      }
    );
  };

  items.push(buildDomesticIndexCard('KOSPI', '코스피 (KOSPI)', '코스피', kospiCandles));
  items.push(buildDomesticIndexCard('KOSDAQ', '코스닥 (KOSDAQ)', '코스닥', kosdaqCandles));
  items.push(foreignCard);

  const summaryLine = buildMacroSummaryLine(items, dateMode);
  return {
    dateMode,
    dateModeLabel: dateMode === 'yesterday' ? '어제 기준 (전전일 vs 어제)' : '오늘 기준 (어제 vs 오늘)',
    summaryLine,
    items
  };
}

function buildMacroSummaryLine(items, dateMode) {
  const byId = new Map(items.map((x) => [x.id, x]));
  const tag = dateMode === 'yesterday' ? '[어제 기준]' : '[오늘 기준]';
  const parts = [];

  const fx = byId.get('USDKRW');
  if (fx?.currValue !== null && fx?.currValue !== undefined) {
    const pct = fx.changeRate !== null ? `(${fx.arrow}${Math.abs(fx.changeRate).toFixed(2)}%)` : '';
    parts.push(`원/달러 ${fx.currValue.toLocaleString('ko-KR')}원${pct}`);
  }

  const us10y = byId.get('US10Y');
  if (us10y?.currValue !== null && us10y?.currValue !== undefined) {
    parts.push(`미 10년물 ${us10y.currValue.toFixed(2)}%(${us10y.subText || '보합'})`);
  }

  const nas = byId.get('NASDAQ');
  const sox = byId.get('SOX');
  if (nas?.changeRate !== null || sox?.changeRate !== null) {
    const nStr = nas?.changeRate !== null ? `나스닥 ${nas.changeRate > 0 ? '+' : ''}${nas.changeRate.toFixed(2)}%` : '';
    const sStr = sox?.changeRate !== null ? `SOX ${sox.changeRate > 0 ? '+' : ''}${sox.changeRate.toFixed(2)}%` : '';
    parts.push([nStr, sStr].filter(Boolean).join('·'));
  }

  const kospi = byId.get('KOSPI');
  const kosdaq = byId.get('KOSDAQ');
  if (kospi?.changeRate !== null || kosdaq?.changeRate !== null) {
    const k1 = kospi?.changeRate !== null ? `코스피 ${kospi.changeRate > 0 ? '+' : ''}${kospi.changeRate.toFixed(2)}%` : '';
    const k2 = kosdaq?.changeRate !== null ? `코스닥 ${kosdaq.changeRate > 0 ? '+' : ''}${kosdaq.changeRate.toFixed(2)}%` : '';
    parts.push([k1, k2].filter(Boolean).join('·'));
  }

  const fgn = byId.get('FOREIGN_NET');
  if (fgn?.currValue !== null && fgn?.currValue !== undefined) {
    const flowLabel = fgn.currValue > 0 ? '순매수' : fgn.currValue < 0 ? '순매도' : '보합';
    parts.push(`외국인 ${fgn.currValue > 0 ? '+' : ''}${fgn.currValue.toLocaleString('ko-KR')}억 ${flowLabel}`);
  }

  return `${tag} ${parts.join(' · ')}`;
}

// ---------- 2. Domain Topic Dictionary & News Collection / Clustering ----------
const DOMAIN_TOPICS = [
  {
    id: 'local_currency_fintech',
    label: '지역화폐·핀테크·결제',
    tags: ['지역화폐', '핀테크', '정책수혜'],
    keywords: ['지역화폐', '지역사랑상품권', '유라클', '웹케시', '코나아이', '쿠콘', '한국전자금융', '갤럭시아머니트리', '다날', '간편결제', '핀테크', '국비', '지역상품권'],
    themeKeywords: ['지역화폐', '전자결제', '핀테크', '모바일솔루션']
  },
  {
    id: 'gas_pipe_steel',
    label: '가스관·강관·LNG인프라',
    tags: ['가스관', '강관·철강', '알래스카 LNG'],
    keywords: ['가스관', '알래스카', '강관', '철강주', '중소 철강', '동양철관', 'kbi동양철관', '화성밸브', '하이스틸', '금강철강', '휴스틸', '세아제강', '이렘', '피팅', '밸브', '파이프라인', 'lng 프로젝트', '알래스카 lng'],
    themeKeywords: ['남-북-러 가스관사업', '강관업체', '피팅(관이음쇠)/밸브', '철강 중소형', '철강 주요종목']
  },
  {
    id: 'semi_substrate_socamm',
    label: '소캠(SOCAMM)·반도체 기판·PCB',
    tags: ['소캠(SOCAMM)', '반도체 기판', 'PCB·CXL'],
    keywords: ['소캠', 'socamm', 'lpddr6', '반도체 기판', 'fc-bga', 'pcb', '티엘비', '심텍', '티에프이', '기가비스', '대덕전자', '코리아써키트', '삼성전기', 'lg이노텍', 'cxl', 'pim', '패키징', '기판주'],
    themeKeywords: ['소캠(SOCAMM)', '반도체 기판', 'CXL', '유리기판', '시스템반도체', 'PCB']
  },
  {
    id: 'semi_ai',
    label: '반도체·HBM·AI',
    tags: ['반도체', 'HBM', 'AI'],
    keywords: ['반도체', 'hbm', '엔비디아', 'nvidia', '하이닉스', '삼성전자', '필라델피아', '파운드리', 'tsmc', '마이크론', '브로드컴', 'amd', '소부장', 'ai칩', '데이터센터', 'ai서버', '낸드', '디램', 'dram', '온디바이스', '뉴로모픽'],
    themeKeywords: ['반도체 대표주', 'HBM', 'AI', '온디바이스 AI', '시스템반도체', '뉴로모픽 반도체', '소부장']
  },
  {
    id: 'power_nuclear',
    label: '전력기기·원전',
    tags: ['전력기기', '원전·SMR', '전선'],
    keywords: ['전력기기', '변압기', '전선', '원전', '원자력', 'smr', '소형모듈원전', '체코원전', '한수원', '한전kps', '두산에너빌리티', '효성중공업', 'hd현대일렉트릭', '전력망', '초고압', '전력수요'],
    themeKeywords: ['전력설비', '전선', '원자력발전', '원전', '스마트그리드']
  },
  {
    id: 'defense_space',
    label: '방산·우주항공',
    tags: ['방산', '우주항공', '수출수주'],
    keywords: ['방산', '방위산업', 'k방산', '한화에어로', '현대로템', 'lig넥스원', '한국항공우주', '천궁', 'k2전차', '자주포', '국방비', '나토', '우주항공', '위성', '스페이스x', '드론', '미사일'],
    themeKeywords: ['방위산업', '우주항공', '드론', '전쟁']
  },
  {
    id: 'shipbuilding',
    label: '조선·해운',
    tags: ['조선', 'LNG선', '해운'],
    keywords: ['조선', '조선주', 'lng선', '수주', 'hd한국조선', '한화오션', '삼성중공업', 'mro', '미 해군', '함정', '선박', '해운', '운임', 'scfi', '컨테이너'],
    themeKeywords: ['조선', '조선기자재', '해운']
  },
  {
    id: 'battery_ev',
    label: '2차전지·전기차',
    tags: ['2차전지', '전고체', '리튬·ESS'],
    keywords: ['2차전지', '이차전지', '배터리', '테슬라', '전기차', '리튬', '양극재', '음극재', '전고체', 'lg에너지솔루션', '에코프로', '포스코퓨처엠', '삼성sdi', 'ess', 'ira', '보조금'],
    themeKeywords: ['2차전지', '리튬', '전고체', '전기차', 'ESS']
  },
  {
    id: 'bio_health',
    label: '바이오·제약',
    tags: ['바이오', '비만치료제', '신약·임상'],
    keywords: ['바이오', '제약', '신약', '임상', 'fda', '기술수출', '비만치료제', 'glp-1', 'adc', '알테오젠', '삼성바이오', '셀트리온', '유한양행', '한미약품', '의료기기', '미용기기', 'jp모건', '바이오시밀러', '항암제'],
    themeKeywords: ['제약', '바이오', '비만치료제', '면역항암제', '의료기기', '미용기기', '신약', '치매', '유전자', '헬스케어']
  },
  {
    id: 'auto_robot',
    label: '자동차·로봇·자율주행',
    tags: ['자동차', '휴머노이드·로봇', '자율주행'],
    keywords: ['현대차', '기아', '자동차', '완성차', '로봇', '휴머노이드', '레인보우로보틱스', '두산로보틱스', '자율주행', '로보택시', '모빌리티', '차량용', '퓨런티어', '스마트레이더시스템', '라이다'],
    themeKeywords: ['자동차 대표주', '자동차부품', '로봇', '지능형로봇', '자율주행차']
  },
  {
    id: 'finance_valueup',
    label: '금융·밸류업·지배구조',
    tags: ['금융·은행', '증권·보험', '밸류업'],
    keywords: ['밸류업', '자사주', '배당', '상법개정', '금융주', '은행주', '증권주', '보험주', 'kb금융', '신한지주', '하나금융', '메리츠', '주주환원', '지주사', '저pbr'],
    themeKeywords: ['은행', '증권', '생명보험', '손해보험', '지주사', '코리아 밸류업']
  },
  {
    id: 'energy_oil',
    label: '정유·에너지·유가',
    tags: ['정유·석유', '천연가스', '지정학'],
    keywords: ['유가', 'wti', '브렌트', '원유', 'opec', '정유', '석유', '천연가스', '중동', '이란', '이스라엘', '호르무즈', '정제마진', '에너지', 's-oil', 'sk이노베이션'],
    themeKeywords: ['정유', 'LPG', '셰일가스', '도시가스', '석유화학']
  },
  {
    id: 'macro_fed_rate',
    label: '금리·연준·통화정책',
    tags: ['금리·채권', '연준·FOMC', '성장주'],
    keywords: ['연준', 'fed', 'fomc', '파월', '기준금리', '금리인하', '금리동결', '금리인상', '국채금리', '10년물', 'cpi', 'pce', '물가', '인플레이션', '고용', '실업률', '한국은행', '금통위', '이창용', 'boj', '일본은행', '엔캐리'],
    themeKeywords: ['은행', '증권', '리츠', '건설 대표주', '제약업체']
  },
  {
    id: 'tariff_trade_fx',
    label: '관세·무역·환율',
    tags: ['관세·무역', '환율·수출', '외국인수급'],
    keywords: ['관세', '트럼프', '무역전쟁', '보복관세', '미중', '수출', '무역수지', '환율', '원달러', '원/달러', '원-엔화', '달러인덱스', '강달러', '원화약세', '외국인 순매수', '외국인 매도', '수급'],
    themeKeywords: ['자동차 대표주', '조선', '반도체 대표주', '화장품', '철강 주요종목']
  },
  {
    id: 'software_platform',
    label: 'AI소프트웨어·기술주·플랫폼',
    tags: ['AI 소프트웨어', '기술주·나스닥', '플랫폼'],
    keywords: ['소프트웨어', '클라우드', '네이버', '카카오', '오픈ai', '챗gpt', '구글', '마이크로소프트', '메타', '애플', '팔란티어', 'ai에이전트', '보안', '사이버보안', '스테이블코인', '가상자산', '비트코인', '나스닥', '기술주', '빅테크', '데드크로스'],
    themeKeywords: ['AI 챗봇', '소프트웨어', '인터넷 대표주', '보안주', '클라우드 컴퓨팅', '가상화폐', 'IT 대표주', '지능형로봇']
  },
  {
    id: 'china_consumer',
    label: '화장품·중국소비·K푸드',
    tags: ['화장품', 'K-푸드', '중국경기'],
    keywords: ['화장품', '뷰티', '아모레', '에이피알', '실리콘투', '중국', '부양책', '소비', '면세', '카지노', '여행', '항공', '라면', '삼양식품', '식품', 'k푸드', '엔터', '하이브', '게임'],
    themeKeywords: ['화장품', '음식료업종', '면세점', '엔터테인먼트', '항공', '카지노', '게임']
  },
  {
    id: 'steel_metal_const',
    label: '철강·비철·건설·재건',
    tags: ['철강·구리', '건설·재건', '인프라'],
    keywords: ['철강', '구리', '비철금속', '알루미늄', '희토류', '고려아연', '포스코', '건설', '부동산', '재건', '우크라이나', '인프라', '시멘트', '태양광', '풍력', '신재생'],
    themeKeywords: ['철강 주요종목', '비철금속', '건설 대표주', '우크라이나 재건', '태양광에너지', '풍력에너지']
  }
];

const GLOBAL_SIGNALS = [
  '미국', '미 증시', '뉴욕증시', '월가', '나스닥', 's&p', '다우', '연준', 'fed', 'fomc', '파월',
  '트럼프', '백악관', '관세', '미 국채', '미 10년물', '국채금리', '달러', '엔비디아', '테슬라',
  '애플', '마이크로소프트', '구글', '아마존', '메타', '브로드컴', 'tsmc', '마이크론', '필라델피아',
  '중국', '인민은행', '일본', 'boj', '엔화', '유럽', 'ecb', '중동', '이란', '이스라엘', '우크라이나',
  'wti', '국제유가', '브렌트', 'opec', '글로벌', 'cpi', 'pce', '비농업', '고용보고서', '비트코인', '알래스카'
];

const DOMESTIC_SIGNALS = [
  '코스피', '코스닥', '국내증시', '한국증시', '한국은행', '금통위', '이창용', '금융위', '금감원', '기재부',
  '상법', '밸류업', '공매도', '삼성전자', 'sk하이닉스', '하이닉스', '현대차', '기아', 'lg에너지',
  '네이버', '카카오', '셀트리온', '삼성바이오', '알테오젠', '한화에어로', '두산에너빌', '포스코',
  '한화오션', '에코프로', '고려아연', '삼양식품', '외국인', '기관', '개인투자자', '동학개미',
  '원/달러', '원달러', '수출', '관세청', '국고채', '여의도', '증권가', '특징주', '핫종목', '상한가',
  '장중', '장마감', '프리마켓', '넥스트레이드', '지역화폐', '소캠', '반도체 기판', '강관주', '철강주',
  '유라클', '웹케시', '코나아이', '동양철관', '화성밸브', '하이스틸', '티엘비', '심텍', '티에프이', 'lg이노텍', '삼성전기'
];

// ---------- 2.1 High-Precision Headline-First Sentiment Lexicons ----------
const STRONG_POSITIVE_PATTERNS = [
  /상한가/,
  /52주\s*신고가/,
  /신고가(\s*경신)?/,
  /사상\s*최대/,
  /어닝\s*서프라이즈/,
  /흑자\s*전환/,
  /대규모\s*(수주|투자|계약)/,
  /목표가\s*(상향|↑)/,
  /급등/,
  /폭등/,
  /불기둥/,
  /채택\s*확대/,
  /확대\s*기대/,
  /발행\s*추진/,
  /투자\s*결정/,
  /\d+조\s*(원)?\s*투자/,
  /영업익\s*\d+%\s*(증가|급증|폭증)/,
  /승인\s*획득/,
  /허가\s*획득/
];

const POSITIVE_WORDS = [
  '강세', '상승', '돌파', '최고치', '호실적', '서프라이즈',
  '수주', '계약', '승인', '허가', '기대감', '인하 기대', '완화', '부양책', '훈풍', '반등', '회복',
  '순매수', '매수세', '성장', '확대', '호황', '랠리', '상향', '긍정', '수혜', '폭증', '최대 실적',
  '들썩', '질주', '뛰어', '껑충', '선점', '재점화', '사수', '되찾', '강보합', '↑',
  '낙폭 축소', '하락폭 축소', '낙폭 만회', '우려 완화', '부담 완화', '적자 축소', '협력', '합의'
];

const STRONG_NEGATIVE_PATTERNS = [
  /연저점(\s*경신)?/,
  /52주\s*신저가/,
  /신저가(\s*경신)?/,
  /급락/,
  /폭락/,
  /추락/,
  /붕괴/,
  /적자(\s*전환|\s*지속|\s*확대)?/,
  /영업손실/,
  /어닝\s*쇼크/,
  /차단/,
  /수출\s*통제/,
  /전면\s*금지/,
  /제재/,
  /유상증자/,
  /데드크로스/,
  /약세\s*신호/,
  /정보\s*유출/,
  /유출\s*(의심|가능성|사태)/,
  /해킹/,
  /파산/,
  /부도/,
  /디폴트/,
  /리콜/,
  /매도\s*폭탄/,
  /자금\s*이탈/,
  /하한가/,
  /반토막/,
  /급감/,
  /대규모\s*손실/,
  /하락\s*전환/,
  /약세\s*전환/,
  /역풍에?\s*직면/
];

const NEGATIVE_WORDS = [
  '약세', '하락', '충격', '우려', '리스크', '경고', '관세 폭탄', '보복관세',
  '규제', '인상 우려', '고금리', '인플레', '물가 부담', '쇼크', '부진', '둔화',
  '순매도', '매도세', '이탈', '하향', '위축', '갈등', '전쟁', '긴장', '파업', '하회', '축소',
  '침체', '변동성 확대', '최저', '부담', '압력', '경계감', '숨고르기', '밀려', '발목',
  '저조', '제동', '난항', '지연', '취소', '불확실성', '역성장', '감소', '공포', '악재', '↓',
  '역풍', '압박', '먹구름', '빨간불', '경고음'
];

const IMPACT_BOOST_WORDS = [
  '연준', 'fomc', '금리', '관세', '트럼프', '엔비디아', '반도체', 'hbm', '코스피', '코스닥', '외국인',
  '환율', '국채금리', '유가', 'cpi', 'pce', '고용', '실적', '수주', '밸류업', '상법', '공매도',
  '삼성전자', '하이닉스', '테슬라', '원전', '방산', '조선', '바이오', '2차전지', '중국', '부양책',
  '알래스카', 'lng', '가스관', '강관', '지역화폐', '소캠', 'socamm', '반도체 기판', '리포트', '목표가', '공시'
];

const STOPWORDS = new Set([
  '오늘', '어제', '내일', '이번', '최근', '전망', '분석', '속보', '특징주', '단독', '종합', '마감',
  '개장', '장중', '관련', '영향', '가능성', '예상', '시장', '증시', '주가', '종목', '투자', '국내',
  '해외', '미국', '한국', '글로벌', '대한', '위해', '통해', '따른', '대비', '기준', '이후', '가운데',
  '일제히', '줄줄이', '눈길', '주목', '관심', '이유', '배경', '진짜', '다시', '계속', '결국', '여파',
  '개발', '수혜', '주요', '대표', '최초', '국내외', '확대', '축소', '상승', '하락', '강세', '약세',
  '기자', '뉴스', '경제', '매일경제', '한국경제', '서울경제', '머니투데이', '이데일리', '파이낸셜뉴스',
  '연합뉴스', '연합인포맥스', '조선비즈', '아시아경제', '헤럴드경제', '뉴시스', '뉴스1', '비즈워치', '인포스탁데일리',
  '마켓', '핫종목', '관련주', '테마', '상승세', '강세장'
]);

const NON_MARKET_NOISE_REGEX = /(시의원|도의원|구의원|군의원|행정사무감사|월\s*충전\s*한도|월\s*구매한도|운영\s*방식\s*개편|실효성\s*강화\s*촉구|재정\s*분담체계|교육과정\s*개발|봉사활동|기부|장학금|캠페인|축제|박람회|모집|채용\s*공고|인사발령|부고|포토|인터뷰\s*모집|카드정보\s*유출|해킹\s*공격|정보\s*유출\s*의심|항소심|형량\s*늘어|징역\s*\d+년|구속\s*기소|불구속\s*기소|재판부)/i;

const AUTO_QUOTE_BOT_REGEX = /^특징주,\s*[가-힣A-Za-z0-9]+-[가-힣A-Za-z0-9()\-\s/]+테마\s*(상승세|하락세)에\s*[\d.]+%/;

const MATERIAL_DISCLOSURE_REGEX = /(단일판매|공급계약|영업실적|잠정실적|매출액\s*또는\s*손익구조|신규시설투자|타법인\s*주식|유상증자|무상증자|자기주식|자사주|합병|분할|인수|특허|임상|품목허가|국책과제|수주|전환사채|신주인수권)/i;
const ROUTINE_DISCLOSURE_REGEX = /(주주명부폐쇄|기준일\s*설정|정기주주총회|기업설명회\(IR\)|임원ㆍ주요주주|소유주식수\s*변동|최대주주등소유주식변동|배당을\s*위한\s*주주명부)/i;

function decodeXmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanHeadline(rawTitle) {
  let t = decodeXmlEntities(rawTitle);
  // Remove trailing " - 언론사" from Google News RSS
  t = t.replace(/\s+-\s+[^-]{2,28}$/, '');
  // Remove bracket tags like [속보], [특징주], [뉴욕마감], (종합)
  t = t.replace(/^\s*(?:\[[^\]]{1,20}\]|\([^)]{1,14}\)|【[^】]{1,20}】)\s*/g, '');
  t = t.replace(/\s*(?:\[[^\]]{1,14}\]|\((?:종합|상보|1보|2보|속보|특징주|핫종목)\))\s*$/g, '');
  // Normalize quotes and spaces
  t = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  return t;
}

function parseGoogleNewsRss(xml, feedTag, extraMeta = {}) {
  const items = [];
  const itemMatches = String(xml || '').match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';
    const rawDecoded = decodeXmlEntities(titleRaw);
    const isFeaturedTag = /\[특징주\]|\[핫종목\]|특징주,/.test(rawDecoded);
    const title = cleanHeadline(rawDecoded);
    if (!title || title.length < 8) continue;
    const publishedMs = pubDateRaw ? Date.parse(pubDateRaw) : Date.now();
    items.push({
      title,
      rawTitle: rawDecoded,
      office: decodeXmlEntities(sourceRaw) || '주요 경제지',
      publishedAt: Number.isFinite(publishedMs) ? publishedMs : Date.now(),
      feedTag,
      sourceKind: isFeaturedTag ? 'featured' : (extraMeta.sourceKind || 'news'),
      ...extraMeta
    });
  }
  return items;
}

async function fetchGoogleNewsQuery(query, feedTag, limit = 45, extraMeta = {}) {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko&gl=KR&ceid=KR:ko`;
    const res = await fetch(url, { headers: RSS_HEADERS, signal: AbortSignal.timeout(7500) });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseGoogleNewsRss(xml, feedTag, extraMeta).slice(0, limit);
  } catch {
    return [];
  }
}

async function fetchNaverMainNewsMultiPage() {
  const fetchCategoryPage = async (category, page, pageSize = 25) => {
    try {
      const url = `https://m.stock.naver.com/api/news/list?category=${category}&pageSize=${pageSize}&page=${page}`;
      const res = await fetch(url, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(6500) });
      if (!res.ok) return [];
      const data = await res.json();
      if (!Array.isArray(data)) return [];
      return data.map((n) => {
        const dtStr = String(n.dt || '').replace(/\D/g, '');
        let publishedAt = Date.now();
        if (dtStr.length >= 12) {
          const iso = `${dtStr.slice(0, 4)}-${dtStr.slice(4, 6)}-${dtStr.slice(6, 8)}T${dtStr.slice(8, 10)}:${dtStr.slice(10, 12)}:00+09:00`;
          const parsed = Date.parse(iso);
          if (Number.isFinite(parsed)) publishedAt = parsed;
        }
        const rawTitle = decodeXmlEntities(n.tit || '');
        return {
          title: cleanHeadline(rawTitle),
          rawTitle,
          office: n.ohnm || '네이버 증권',
          publishedAt,
          feedTag: category === 'flashnews' ? 'naver_flash' : 'naver_main',
          sourceKind: /\[특징주\]|\[핫종목\]/.test(rawTitle) ? 'featured' : 'news'
        };
      }).filter((x) => x.title && x.title.length >= 8);
    } catch {
      return [];
    }
  };

  const [p1, p2, flash] = await Promise.all([
    fetchCategoryPage('mainnews', 1, 25),
    fetchCategoryPage('mainnews', 2, 25),
    fetchCategoryPage('flashnews', 1, 20)
  ]);
  if (p1.length === 0 && p2.length === 0 && flash.length === 0) {
    const fallback = await fetchMarketNews().catch(() => []);
    return fallback.map((n) => ({
      title: cleanHeadline(n.title || ''),
      rawTitle: n.title || '',
      office: n.office || '네이버 증권',
      publishedAt: Date.now(),
      feedTag: 'naver_main',
      sourceKind: 'news'
    })).filter((x) => x.title);
  }
  return [...p1, ...p2, ...flash];
}

// Fetch recent brokerage research reports for a stock via Naver integration endpoint
async function fetchStockResearchReports(code, stockName) {
  try {
    const url = `https://m.stock.naver.com/api/stock/${encodeURIComponent(code)}/integration`;
    const res = await fetch(url, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(5500) });
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data?.researches) ? data.researches : [];
    const nowMs = Date.now();
    const out = [];
    for (const r of list.slice(0, 4)) {
      const wdt = String(r.wdt || '').replace(/\D/g, '');
      if (wdt.length !== 8) continue;
      const iso = `${wdt.slice(0, 4)}-${wdt.slice(4, 6)}-${wdt.slice(6, 8)}T08:30:00+09:00`;
      const publishedAt = Date.parse(iso);
      if (!Number.isFinite(publishedAt) || nowMs - publishedAt > 10 * 24 * 3600_000) continue;
      const nm = r.nm || stockName || '';
      const bnm = r.bnm || '증권사';
      const tit = cleanHeadline(r.tit || '');
      if (!tit || tit.length < 6) continue;
      out.push({
        title: `${nm}, ${tit} (${bnm} 리포트)`,
        rawTitle: `[리포트] ${nm} - ${tit}`,
        office: bnm,
        publishedAt,
        feedTag: 'naver_report',
        sourceKind: 'report'
      });
    }
    return out;
  } catch {
    return [];
  }
}

function parseLooseKstDatetime(dtStr) {
  const s = String(dtStr || '').trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length >= 12) {
    const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T${digits.slice(8, 10)}:${digits.slice(10, 12)}:00+09:00`;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (digits.length >= 8) {
    const iso = `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}T09:00:00+09:00`;
    const parsed = Date.parse(iso);
    if (Number.isFinite(parsed)) return parsed;
  }
  const parsed = Date.parse(s);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

// ---------- 2.2 Strong Theme Keyword Extraction & Similar/Overlapping Theme Clustering ----------
export function extractThemeSearchTerms(themeName) {
  const raw = String(themeName || '').trim();
  if (!raw) return [];
  const terms = new Set();

  // Split outer name and parenthetical aliases
  const parenMatches = [...raw.matchAll(/\(([^)]+)\)/g)].map((m) => m[1]);
  const baseOnly = raw.replace(/\([^)]*\)/g, ' ').replace(/\s+/g, ' ').trim();

  // Clean base suffixes like 업체, 사업, 관련주, 대표주, 주요종목
  const cleanedBase = baseOnly
    .replace(/^(남-북-러|한-미|미-중)\s*/i, '')
    .replace(/(업체|사업|관련주|대표주|주요종목|업종|테마)$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanedBase.length >= 2) terms.add(cleanedBase);
  if (baseOnly.length >= 2 && baseOnly.length <= 16) terms.add(baseOnly);

  // Split slash-separated parts
  for (const part of baseOnly.split(/[/·,]/)) {
    const p = part.replace(/(업체|사업|관련주|대표주|주요종목)$/g, '').trim();
    if (p.length >= 2 && !/^(등|기타|국내|해외)$/.test(p)) terms.add(p);
  }

  // Extract useful parenthetical tokens (e.g., SOCAMM, FC-BGA, PCB, CXL)
  for (const pm of parenMatches) {
    for (const part of pm.split(/[/·,\s]+/)) {
      const p = part.replace(/등$/, '').trim();
      if (p.length >= 3 && !/^(pipe|steel|etc)$/i.test(p)) terms.add(p);
    }
  }

  // Special compound normalization: e.g., "반도체 기판" -> also add "반도체기판"
  for (const t of [...terms]) {
    if (t.includes(' ') && t.length <= 12) {
      terms.add(t.replace(/\s+/g, ''));
    }
  }

  return [...terms].slice(0, 5);
}

// Build a concise common material label from an issue title or shared leaders
function shortenCommonIssueLabel(title) {
  let s = cleanHeadline(title || '');
  s = s.replace(/\s*[\[(][^)\]]{1,16}[\])]\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length <= 36) return s;
  const firstClause = s.split(/(?:\.\.\.|…|—)/)[0].trim();
  if (firstClause.length >= 14 && firstClause.length <= 34) return firstClause;
  return `${s.slice(0, 34).trim()}…`;
}

/**
 * Detect similar/overlapping themes that share leader/strong stocks (e.g., '남-북-러 가스관사업' & '강관업체'
 * sharing KBI동양철관·하이스틸, or '소캠(SOCAMM)' & '반도체 기판' sharing 티엘비·심텍)
 * and annotate each theme card with `themeGroupId`, `relatedThemes`, `overlapStocks`, and `commonIssueLabel`.
 */
export function annotateRelatedThemes(themeCards, issues = []) {
  const cards = (themeCards || []).map((t) => ({
    ...t,
    relatedThemes: [],
    overlapStocks: [],
    themeGroupId: `tg_${t.no}`,
    commonIssueLabel: t.commonIssueLabel || null,
    linkedIssueIds: [...(t.linkedIssueIds || [])]
  }));

  if (cards.length === 0) return cards;

  // Build leader/strong stock code map per theme (prioritize top 5 stocks with positive move)
  const stockSets = cards.map((card) => {
    const stocks = (card.stocks || []).filter((s) => s && s.code && !isEtfOrEtn(s));
    const top5 = stocks.slice(0, 5);
    const topLeaders = stocks
      .filter((s) => (s.changeRate ?? 0) >= 3 || s.leaderTier === 1 || s.leaderTier === 2)
      .slice(0, 3);
    const leaderCodes = new Set((topLeaders.length ? topLeaders : top5.slice(0, 2)).map((s) => String(s.code)));
    const allTopCodes = new Map(top5.map((s) => [String(s.code), s]));
    return { leaderCodes, allTopCodes };
  });

  // Union-Find to group connected themes into shared themeGroupId
  const parent = cards.map((_, i) => i);
  const find = (x) => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      // Keep higher-ranked (smaller index) as group root
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    }
  };

  for (let i = 0; i < cards.length; i += 1) {
    for (let j = i + 1; j < cards.length; j += 1) {
      const a = stockSets[i];
      const b = stockSets[j];
      if (!a.allTopCodes.size || !b.allTopCodes.size) continue;

      const sharedAll = [];
      let sharedLeaderCount = 0;
      let hasSurgeLeaderOverlap = false;

      for (const [code, stockObj] of a.allTopCodes.entries()) {
        if (!b.allTopCodes.has(code)) continue;
        sharedAll.push(stockObj);
        const isLeaderBoth = a.leaderCodes.has(code) && b.leaderCodes.has(code);
        if (isLeaderBoth) {
          sharedLeaderCount += 1;
          if ((stockObj.changeRate ?? 0) >= 6) hasSurgeLeaderOverlap = true;
        }
      }

      // Connect if >=2 overlapping top stocks (with at least one +5% strong mover) OR >=1 shared surging leader (+7%↑)
      const hasNotableOverlap = sharedAll.some((s) => (s.changeRate ?? 0) >= 5);
      const isRelated = (sharedAll.length >= 2 && hasNotableOverlap) || (sharedLeaderCount >= 1 && hasSurgeLeaderOverlap);
      if (!isRelated) continue;

      const overlapNames = sharedAll
        .sort((x, y) => (y.changeRate ?? 0) - (x.changeRate ?? 0))
        .map((s) => s.name)
        .slice(0, 3);

      cards[i].relatedThemes.push({
        no: cards[j].no,
        name: cards[j].name,
        rank: cards[j].rank,
        changeRate: cards[j].changeRate,
        overlapStocks: overlapNames
      });
      cards[j].relatedThemes.push({
        no: cards[i].no,
        name: cards[i].name,
        rank: cards[i].rank,
        changeRate: cards[i].changeRate,
        overlapStocks: overlapNames
      });

      // Merge into same group when core surging leaders overlap strongly
      if ((sharedAll.length >= 2 && hasNotableOverlap) || (sharedLeaderCount >= 1 && hasSurgeLeaderOverlap)) {
        union(i, j);
      }
    }
  }

  // Assign group IDs, aggregated overlap stock names, and common issue labels
  const groupMembers = new Map();
  for (let i = 0; i < cards.length; i += 1) {
    const root = find(i);
    const gid = `tg_${cards[root].no}`;
    cards[i].themeGroupId = gid;
    if (!groupMembers.has(gid)) groupMembers.set(gid, []);
    groupMembers.get(gid).push(cards[i]);

    const overlapSet = new Set();
    for (const rel of cards[i].relatedThemes) {
      for (const nm of rel.overlapStocks || []) overlapSet.add(nm);
    }
    cards[i].overlapStocks = [...overlapSet].slice(0, 4);
    cards[i].relatedThemes.sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
  }

  // Attach commonIssueLabel from matched issues (if provided) across the whole connected group
  if (issues && issues.length > 0) {
    for (const [, members] of groupMembers.entries()) {
      const memberNos = new Set(members.map((m) => String(m.no)));
      const matchedIssues = issues.filter((iss) => {
        const lNo = String(iss.linkedThemeNo || iss.matchedTheme?.no || '');
        if (lNo && memberNos.has(lNo)) return true;
        const lGroup = iss.themeGroupId || iss.matchedThemeGroupId;
        if (lGroup && lGroup === members[0].themeGroupId) return true;
        return false;
      });

      if (matchedIssues.length > 0) {
        matchedIssues.sort((a, b) => (b.impactScore ?? 0) - (a.impactScore ?? 0));
        const topIss = matchedIssues[0];
        const shortLabel = shortenCommonIssueLabel(topIss.title || topIss.issueTitle || '');
        for (const m of members) {
          m.commonIssueLabel = shortLabel;
          m.commonIssueId = topIss.id || topIss.issueId || null;
          m.linkedIssueIds = [...new Set([...m.linkedIssueIds, ...matchedIssues.map((x) => x.id || x.issueId).filter(Boolean)])];
        }
      }
    }
  }

  return cards;
}

// ---------- 2.3 Strong Theme Backtrack Issue Collector (TOP 1~5 Themes + Leaders) ----------
function pickThemeLeaders(themeStocks) {
  const valid = (themeStocks || []).filter((s) => s && s.code && s.name && !isEtfOrEtn(s));
  const rising = valid.filter((s) => (s.changeRate ?? 0) > 0);
  const pool = rising.length > 0 ? rising : valid;

  const byRate = [...pool].sort((a, b) => (b.changeRate ?? -99) - (a.changeRate ?? -99));
  const chosen = [];
  const seen = new Set();

  // Top 2 by rise rate
  for (const s of byRate.slice(0, 2)) {
    seen.add(s.code);
    chosen.push(s);
  }
  // Plus top 1 by trading value (among stocks rising >= 3%) so major liquid leaders (e.g., 심텍, 하이스틸) are always included
  const byVal = [...pool]
    .filter((s) => !seen.has(s.code) && (s.changeRate ?? 0) >= 3)
    .sort((a, b) => (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0));
  if (byVal[0]) {
    seen.add(byVal[0].code);
    chosen.push(byVal[0]);
  }
  return chosen;
}

function buildThemeBacktrackQueries(theme, leaders, whenWindow) {
  const terms = extractThemeSearchTerms(theme.name);
  const primaryTerm = terms[0] || theme.name;
  const secondaryTerm = terms[1] && terms[1] !== primaryTerm ? terms[1] : null;
  const leaderNames = leaders.map((l) => l.name).filter(Boolean).slice(0, 3);

  const queries = [];
  // Query 1: Theme keywords + Leader stock names (broad direct hit)
  const q1Parts = [primaryTerm];
  if (secondaryTerm) q1Parts.push(secondaryTerm);
  for (const ln of leaderNames) q1Parts.push(ln);
  queries.push(`${[...new Set(q1Parts)].slice(0, 5).join(' OR ')} ${whenWindow}`);

  // Query 2: Theme + market catalyst / [특징주] / budget / investment / report keywords
  const q2Parts = [
    `${primaryTerm} 특징주`,
    `${primaryTerm} 주가`,
    `${primaryTerm} 투자`,
    `${primaryTerm} 예산`
  ];
  if (secondaryTerm) q2Parts.push(`${secondaryTerm} 특징주`);
  queries.push(`${q2Parts.slice(0, 4).join(' OR ')} ${whenWindow}`);

  return queries;
}

async function fetchStrongThemeBacktrackNews(strongThemesTop5, dateMode, kindDisclosures = []) {
  if (!strongThemesTop5?.length) return [];
  const whenWindow = dateMode === 'yesterday' ? 'when:4d' : 'when:2d';
  const nowMs = Date.now();
  const maxAgeMs = dateMode === 'yesterday' ? 76 * 3600_000 : 48 * 3600_000;

  const collected = [];
  const fetchedStockCodes = new Set();

  await Promise.all(
    strongThemesTop5.map(async (theme) => {
      const leaders = pickThemeLeaders(theme.stocks || []);
      const queries = buildThemeBacktrackQueries(theme, leaders, whenWindow);

      // 1) Google News RSS queries for this strong theme + its leaders
      const gnewsPromise = Promise.all(
        queries.map((q) =>
          fetchGoogleNewsQuery(q, 'gnews_theme_backtrack', 22, {
            rawBacktrackHintThemeNo: String(theme.no)
          })
        )
      ).then((arrs) => arrs.flat());

      // 2) Leader stocks' Naver stock news, research reports, and material disclosures
      const uniqueLeaders = leaders.filter((l) => {
        if (fetchedStockCodes.has(l.code)) return false;
        fetchedStockCodes.add(l.code);
        return true;
      });

      const stockTasksPromise = Promise.all(
        uniqueLeaders.map(async (leader) => {
          const [stNews, stReports, stDisc] = await Promise.all([
            fetchStockNews(leader.code, 6).catch(() => []),
            fetchStockResearchReports(leader.code, leader.name).catch(() => []),
            fetchStockDisclosures(leader.code, 4).catch(() => [])
          ]);

          const items = [];
          for (const n of stNews) {
            const pubMs = parseLooseKstDatetime(n.rawDatetime || n.datetime);
            if (nowMs - pubMs > maxAgeMs) continue;
            const rawTitle = decodeXmlEntities(n.title || '');
            const title = cleanHeadline(rawTitle);
            if (!title || title.length < 8) continue;
            items.push({
              title,
              rawTitle,
              office: n.office || '네이버 증권',
              publishedAt: pubMs,
              feedTag: 'naver_stock_backtrack',
              sourceKind: /\[특징주\]|\[핫종목\]/.test(rawTitle) ? 'featured' : 'news',
              hintLeaderName: leader.name,
              rawBacktrackHintThemeNo: String(theme.no)
            });
          }

          for (const rep of stReports) {
            items.push({
              ...rep,
              hintLeaderName: leader.name,
              rawBacktrackHintThemeNo: String(theme.no)
            });
          }

          for (const d of stDisc) {
            const pubMs = parseLooseKstDatetime(d.datetime);
            if (nowMs - pubMs > maxAgeMs) continue;
            const dTitle = cleanHeadline(d.title || '');
            if (!dTitle || ROUTINE_DISCLOSURE_REGEX.test(dTitle) || !MATERIAL_DISCLOSURE_REGEX.test(dTitle)) continue;
            items.push({
              title: `${leader.name}, ${dTitle} 공시`,
              rawTitle: `[공시] ${leader.name} ${dTitle}`,
              office: d.source || 'KRX 공시',
              publishedAt: pubMs,
              feedTag: 'disclosure_backtrack',
              sourceKind: 'disclosure',
              hintLeaderName: leader.name,
              rawBacktrackHintThemeNo: String(theme.no)
            });
          }
          return items;
        })
      ).then((arrs) => arrs.flat());

      const [gItems, sItems] = await Promise.all([gnewsPromise, stockTasksPromise]);
      collected.push(...gItems, ...sItems);
    })
  );

  // 3) KRX KIND today's material disclosures matching any TOP 5 strong theme leader stock
  if (kindDisclosures.length > 0) {
    const leaderByName = new Map();
    for (const th of strongThemesTop5) {
      for (const s of (th.stocks || []).slice(0, 5)) {
        if (s?.name && (s.changeRate ?? 0) >= 3) {
          leaderByName.set(s.name.toLowerCase(), { stock: s, theme: th });
        }
      }
    }
    for (const row of kindDisclosures) {
      const compLower = String(row.company || '').trim().toLowerCase();
      const hit = leaderByName.get(compLower);
      if (!hit) continue;
      const dTitle = cleanHeadline(row.title || '');
      if (!dTitle || ROUTINE_DISCLOSURE_REGEX.test(dTitle) || !MATERIAL_DISCLOSURE_REGEX.test(dTitle)) continue;
      collected.push({
        title: `${hit.stock.name}, ${dTitle} (KRX 공시)`,
        rawTitle: `[공시] ${hit.stock.name} ${dTitle}`,
        office: 'KRX KIND',
        publishedAt: Date.now(),
        feedTag: 'disclosure_backtrack',
        sourceKind: 'disclosure',
        hintLeaderName: hit.stock.name,
        rawBacktrackHintThemeNo: String(hit.theme.no)
      });
    }
  }

  return collected;
}

// Match an article against strong TOP 1~5 themes strictly by headline evidence (prevents false theme attribution)
function matchArticleToStrongTheme(item, strongThemesTop5) {
  if (!strongThemesTop5?.length) return null;
  const title = String(item.title || '');
  const rawTitle = String(item.rawTitle || title);
  const lower = title.toLowerCase();

  // Filter out clearly non-market civic/crime/admin articles when attributing to a strong theme
  const hasMarketCue = /(주가|특징주|핫종목|급등|강세|상승|상한가|테마|관련주|수혜|목표가|리포트|실적|영업익|매출|수주|공급계약|투자|예산|국비|발행\s*추진|채택|트럼프|알래스카|lng|외국인|기관|순매수|공시|들썩|↑)/i.test(rawTitle);
  if (NON_MARKET_NOISE_REGEX.test(title) && !hasMarketCue) {
    return null;
  }

  let best = null;
  for (const th of strongThemesTop5) {
    const terms = extractThemeSearchTerms(th.name).filter((t) => t.length >= 2);
    const topStocks = (th.stocks || []).filter((s) => s && s.name && !isEtfOrEtn(s)).slice(0, 6);
    const risingLeaders = topStocks.filter((s) => (s.changeRate ?? 0) >= 3);

    let score = 0;
    const matchedReasons = [];

    // Direct leader stock mention in headline (strongest signal)
    for (let idx = 0; idx < risingLeaders.length; idx += 1) {
      const st = risingLeaders[idx];
      const stLower = st.name.toLowerCase();
      // Also match short core name e.g. 'KBI동양철관' -> '동양철관'
      const altName = stLower.replace(/^[a-z]{2,4}(?=[가-힣])/, '');
      if (lower.includes(stLower) || (altName.length >= 3 && lower.includes(altName))) {
        score += idx < 2 ? 12 : 8;
        matchedReasons.push(st.name);
      }
    }

    // Direct theme keyword mention in headline
    for (const term of terms) {
      const tLower = term.toLowerCase();
      if (tLower.length >= 2 && lower.includes(tLower)) {
        score += tLower.length >= 3 ? 9 : 6;
        matchedReasons.push(term);
      }
    }

    // Special domain catalyst cue aligned with theme (e.g., 알래스카 LNG for 가스관/강관)
    if (/(가스관|강관|피팅|밸브)/.test(th.name) && /(알래스카\s*lng|알래스카\s*가스관|중소\s*철강주|강관주)/.test(lower)) {
      score += 11;
      matchedReasons.push('알래스카 LNG');
    }

    if (score === 0) continue;

    // Require market relevance unless it directly names a surging leader stock or is a report/disclosure
    const hasDirectLeader = matchedReasons.some((r) => risingLeaders.some((l) => l.name === r));
    if (!hasMarketCue && !hasDirectLeader && item.sourceKind !== 'report' && item.sourceKind !== 'disclosure') {
      continue;
    }

    // Slight tie-breaker toward higher-ranked theme
    const rankBonus = (6 - (th.rank || 5)) * 0.8;
    const total = score + rankBonus;
    if (!best || total > best.score) {
      best = {
        theme: th,
        score: total,
        matchedReasons: [...new Set(matchedReasons)]
      };
    }
  }

  return best;
}

// Score how well a headline explains the *cause/catalyst* (vs generic quote-bot ticker text)
function evaluateCauseQuality(item) {
  const title = String(item.title || '');
  const rawTitle = String(item.rawTitle || title);
  const ageHours = Math.max(0, (Date.now() - (item.publishedAt || Date.now())) / 3600_000);
  let score = 0;

  // Penalize auto-generated "특징주, A-B 테마 상승세에 X.XX% ↑" filler headlines
  if (AUTO_QUOTE_BOT_REGEX.test(title) || AUTO_QUOTE_BOT_REGEX.test(rawTitle)) {
    score -= 16;
  }
  if (/매일경제\s*마켓/i.test(item.office || '')) {
    score -= 9;
  }

  // Reward explicit market catalysts/causes
  if (/(알래스카|트럼프|재언급|못\s*박기|예산|국비|발행\s*추진|확대\s*기대|채택\s*확대|\d+조\s*(원)?\s*투자|영업익|매출|실적|목표가|공급계약|단일판매|수주|신사업|수급\s*확산|순매수|합의|협약|상용화)/i.test(title)) {
    score += 11;
  }

  // Prefer fresh intraday/today articles over multi-day-old generic profile reports
  if (ageHours <= 18) score += 7;
  else if (ageHours > 36) score -= 7;

  if (item.sourceKind === 'report') {
    const isActionableReport = /(목표가|상향|실적|영업익|어닝|수혜|성장|호실적|급증|돌파|확대)/i.test(title);
    const isIntroOrg = /한국IR협의회|기업분석보고서/i.test(item.office || '');
    if (isActionableReport && ageHours <= 48 && !isIntroOrg) score += 4;
    else score -= 8;
  }
  if (item.sourceKind === 'disclosure') score += 4;
  if (NON_MARKET_NOISE_REGEX.test(title)) score -= 25;

  return score;
}

function tokenizeHeadline(title) {
  const lower = String(title || '').toLowerCase();
  const rawTokens = lower.match(/[a-z0-9가-힣]{2,}/g) || [];
  const tokens = new Set();
  for (const tk of rawTokens) {
    if (STOPWORDS.has(tk)) continue;
    if (/^\d+$/.test(tk)) continue;
    tokens.add(tk);
  }
  return tokens;
}

function detectTopics(title) {
  const lower = String(title || '').toLowerCase();
  const scored = [];
  for (const topic of DOMAIN_TOPICS) {
    let hits = 0;
    const matchedKeywords = [];
    for (const kw of topic.keywords) {
      if (lower.includes(kw.toLowerCase())) {
        hits += kw.length >= 3 ? 2 : 1;
        matchedKeywords.push(kw);
      }
    }
    if (hits > 0) {
      scored.push({ topic, hits, matchedKeywords });
    }
  }
  scored.sort((a, b) => b.hits - a.hits);
  return scored;
}

function classifyRegion(item) {
  const lower = String(item.title || '').toLowerCase();
  const rawLower = String(item.rawTitle || lower).toLowerCase();
  let globalScore = item.feedTag === 'gnews_global' ? 1.5 : 0;
  let domesticScore = (item.feedTag === 'gnews_domestic' || item.feedTag === 'naver_stock_backtrack' || item.feedTag === 'naver_report' || item.feedTag === 'disclosure_backtrack')
    ? 2.0
    : (item.feedTag === 'naver_main' || item.feedTag === 'naver_flash' ? 0.8 : 0);

  // If this article directly matched a domestic strong theme via Korean leader stock / 특징주 / 리포트 / 공시, keep it domestic
  if (item.strongThemeMatch) {
    const hasDomesticStockOrFeatured =
      /(\[특징주\]|\[핫종목\]|특징주|철강주|강관주|기판주|관련주|코스피|코스닥|주가|리포트|공시)/.test(rawLower) ||
      item.strongThemeMatch.matchedReasons.some((r) => /[가-힣]{2,}/.test(r) && r !== '알래스카 LNG');
    // Pure Trump foreign policy statement without KRX stock focus stays global; KRX reacting stock stays domestic
    if (hasDomesticStockOrFeatured && !/^트럼프,/.test(lower)) {
      return 'domestic';
    }
  }

  for (const kw of GLOBAL_SIGNALS) {
    if (lower.includes(kw)) globalScore += 2;
  }
  for (const kw of DOMESTIC_SIGNALS) {
    if (lower.includes(kw)) domesticScore += 2;
  }

  // Explicitly global markers (Wall Street / Fed / Trump / Nvidia / US CPI) dominate unless clearly about KRX domestic index/stocks
  if (/(뉴욕증시|월가|연준|fomc|파월|트럼프|미 국채|미 증시|필라델피아|나스닥|s&p|엔비디아|테슬라|boj|ecb|opec|브렌트|wti|비트코인)/.test(lower) && !/(코스피|코스닥|한국은행|금통위|삼성전자|현대차|기아|동양철관|하이스틸|화성밸브|철강주|특징주|핫종목)/.test(rawLower)) {
    return 'global';
  }
  if (/(코스피|코스닥|한국은행|금통위|국내증시|한국증시|상법|밸류업|삼성전자|하이닉스|현대차|기아|알테오젠|에코프로|한화에어로|특징주|핫종목|지역화폐|소캠|반도체 기판|유라클|웹케시|티엘비|심텍)/.test(rawLower) && globalScore <= domesticScore + 1.5) {
    return 'domestic';
  }

  return globalScore > domesticScore ? 'global' : 'domestic';
}

// ---------- 2.4 Headline-First Context-Aware Sentiment Classifier (호재 / 악재 / 혼조·중립) ----------
function splitHeadlineClauses(title) {
  const s = String(title || '').trim();
  // Split primary clause (subject/event) from trailing commentary clause only on explicit clause separators
  const match = s.match(/^(.{6,}?)(?:\.\.\.|…|\s+—\s+|\s+-\s+)(.*)$/);
  if (match) {
    return {
      lead: match[1].trim(),
      tail: match[2].trim()
    };
  }
  return { lead: s, tail: '' };
}

function scoreClauseSentiment(text, weight = 1) {
  const s = String(text || '');
  const lower = s.toLowerCase();
  if (!lower) return { pos: 0, neg: 0, strongNegCount: 0, strongPosCount: 0 };

  // Detect "overcame drop to rebound" reversal (e.g., "급락 딛고 5000선 되찾은 코스피", "4900선 붕괴 딛고 5030선 마감")
  const hasReboundOverride = /(급락|하락|약세|충격|부진|붕괴)\s*(딛고|만회|뚫고|불구|출발.{0,18}(반등|상승\s*전환|회복|강보합|되찾))/.test(s);
  // Detect "relief/rebuttal of negative" phrases (e.g., "낙폭 축소", "우려 완화", "쇼크 반박", "우려 일축")
  const hasNegativeRelief = /(낙폭\s*축소|하락폭\s*축소|낙폭\s*만회|우려\s*완화|부담\s*완화|적자\s*축소|손실\s*축소|반박|일축|기우)/.test(s);
  // Detect "faded rally into drop" reversal (e.g., "반등 시도에도 급락", "상승 출발 ... 하락 전환")
  const hasFadeOverride = /(상승|반등|강세)\s*(시도에도|출발.{0,18}(하락\s*전환|약세\s*전환|급락|붕괴|밀려))/.test(s);

  let pos = 0;
  let neg = 0;
  let strongNegCount = 0;
  let strongPosCount = 0;

  for (const re of STRONG_POSITIVE_PATTERNS) {
    if (re.test(s)) {
      if (hasFadeOverride && /(상승|반등|강세)/.test(re.source)) continue;
      pos += weight * 4.5;
      strongPosCount += 1;
    }
  }
  for (const w of POSITIVE_WORDS) {
    if (lower.includes(w.toLowerCase())) {
      if (hasFadeOverride && ['상승', '반등', '강세'].includes(w)) continue;
      pos += weight * 1.8;
    }
  }

  for (const re of STRONG_NEGATIVE_PATTERNS) {
    if (re.test(s)) {
      if (hasReboundOverride && /(급락|하락|붕괴)/.test(re.source)) continue;
      if (hasNegativeRelief && /적자/.test(re.source) && /적자\s*축소/.test(s)) continue;
      neg += weight * 5.0;
      strongNegCount += 1;
    }
  }
  for (const w of NEGATIVE_WORDS) {
    if (lower.includes(w.toLowerCase())) {
      if (hasReboundOverride && ['하락', '약세', '부진', '충격'].includes(w)) continue;
      if (hasNegativeRelief && ['축소', '우려', '부담'].includes(w)) continue;
      neg += weight * 1.9;
    }
  }

  // Macro inversion: rising FX (원/달러·원/엔화 상승), rising bond yields/inflation/tariff pressures are equity headwinds
  if (/(환율|원·달러|원달러|원-엔화|원엔|국채금리|물가|인플레|관세)/.test(lower)) {
    if (/(상승|급등|압력|재점화|돌파|고점|도달|확대)/.test(lower)) {
      neg += weight * 3.0;
      pos = Math.max(0, pos - weight * 2.2);
    }
    if (/(하락|안정|완화|둔화|진정)/.test(lower) && !/(증시 하락|뉴욕증시 하락|주가 하락|코스피 하락|코스닥 하락)/.test(lower)) {
      pos += weight * 1.8;
    }
  }

  return { pos, neg, strongNegCount, strongPosCount, hasReboundOverride };
}

export function analyzeHeadlineSentiment(repTitle, allTitles = [], primaryTopicId = null) {
  const { lead, tail } = splitHeadlineClauses(repTitle);
  const isConditionalTail = /(관건|할까|가능성|전망|주목|시험대|주시|기대\s*vs\s*우려|변수)/.test(tail);
  const isQuestionTitle = /[?？]$|(왜\s*움직였나|어디로|이어질까|갈까)/.test(repTitle);
  const isRebuttalTitle = /(반박|일축|기우|사실무근)/.test(repTitle);

  // Lead clause (headline subject/main event) carries highest weight; conditional/quoted tail is downweighted
  const leadScore = scoreClauseSentiment(lead, 1.55);
  const tailWeight = isConditionalTail ? 0.32 : 0.72;
  const tailScore = tail ? scoreClauseSentiment(tail, tailWeight) : { pos: 0, neg: 0, strongNegCount: 0, strongPosCount: 0, hasReboundOverride: false };

  const repPos = leadScore.pos + tailScore.pos;
  const repNeg = leadScore.neg + tailScore.neg;
  const repStrongNeg = leadScore.strongNegCount + (isConditionalTail ? 0 : tailScore.strongNegCount);
  const repStrongPos = leadScore.strongPosCount + (isConditionalTail ? 0 : tailScore.strongPosCount);
  const leadHasReboundOverride = leadScore.hasReboundOverride || tailScore.hasReboundOverride;

  // Other articles in the cluster only act as a gentle tie-breaker (0.2x) so body/sibling bounce words never flip a negative headline
  const restTitles = (allTitles || []).filter((t) => t && t !== repTitle).slice(0, 4);
  let restPos = 0;
  let restNeg = 0;
  for (const rt of restTitles) {
    const r = scoreClauseSentiment(rt, 0.22);
    restPos += r.pos;
    restNeg += r.neg;
  }

  let pos = repPos + restPos;
  let neg = repNeg + restNeg;

  if (primaryTopicId === 'tariff_trade_fx' && /(압력|우려|공방|관세|약세)/.test(repTitle)) {
    neg += 2.0;
  }

  // Final classification with strict headline-first guards
  let sentiment = '혼조·중립';
  let sentimentCode = 'mixed';

  // Hard Guard 1: If headline subject/lead has strong negative trigger (연저점 경신, 급락, 붕괴, 적자, 차단, 데드크로스 등)
  // without a clear "rebound override" (e.g., "급락 딛고 반등") or "rebuttal" (e.g., "보안 쇼크 반박"), NEVER classify as 호재!
  if (isRebuttalTitle && repNeg > 0) {
    sentiment = '혼조·중립';
    sentimentCode = 'mixed';
  } else if (repStrongNeg > 0 && !leadHasReboundOverride) {
    if (leadScore.neg >= leadScore.pos * 0.9) {
      sentiment = '악재';
      sentimentCode = 'negative';
    } else {
      sentiment = '혼조·중립';
      sentimentCode = 'mixed';
    }
  } else if (leadScore.neg > 0 && leadScore.neg > leadScore.pos * 1.15) {
    // Hard Guard 2: Lead clause itself is clearly negative -> 악재 (or 혼조·중립 if strong positive appears in tail)
    if (tailScore.pos >= leadScore.neg * 1.2 && !isConditionalTail) {
      sentiment = '혼조·중립';
      sentimentCode = 'mixed';
    } else {
      sentiment = '악재';
      sentimentCode = 'negative';
    }
  } else if (leadScore.pos > 0 && leadScore.neg > 0 && Math.abs(leadScore.pos - leadScore.neg) < 2.2) {
    // Both positive and negative signals co-exist in lead clause -> 혼조·중립
    sentiment = '혼조·중립';
    sentimentCode = 'mixed';
  } else if (repNeg > repPos && repNeg >= 2.4) {
    sentiment = '악재';
    sentimentCode = 'negative';
  } else if (repPos > repNeg && repPos >= 2.4 && repNeg < repPos * 0.55) {
    sentiment = isQuestionTitle && repStrongPos === 0 ? '혼조·중립' : '호재';
    sentimentCode = sentiment === '호재' ? 'positive' : 'mixed';
  } else if (repPos === 0 && repNeg === 0) {
    // Purely factual/neutral or interrogative headline stays 혼조·중립
    sentiment = '혼조·중립';
    sentimentCode = 'mixed';
  } else if (pos - neg >= 2.5 && repNeg === 0) {
    sentiment = '호재';
    sentimentCode = 'positive';
  } else if (neg - pos >= 2.5 && repPos === 0) {
    sentiment = '악재';
    sentimentCode = 'negative';
  }

  return {
    pos,
    neg,
    repPos,
    repNeg,
    repStrongNeg,
    repStrongPos,
    sentiment,
    sentimentCode
  };
}

function jaccardSimilarity(setA, setB) {
  if (!setA.size || !setB.size) return 0;
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  const union = setA.size + setB.size - inter;
  return union > 0 ? inter / union : 0;
}

function countSharedTokens(setA, setB) {
  let inter = 0;
  for (const x of setA) {
    if (setB.has(x)) inter += 1;
  }
  return inter;
}

function filterNewsByDateMode(allNews, dateMode) {
  const nowMs = Date.now();
  const kst = getKstParts();
  // Today start in KST (ms)
  const todayStartMs = Date.parse(`${kst.dateStr}T00:00:00+09:00`);
  const yesterdayStartMs = todayStartMs - 24 * 3600_000;

  if (dateMode === 'yesterday') {
    const strict = allNews.filter((n) => n.publishedAt >= yesterdayStartMs - 4 * 3600_000 && n.publishedAt < todayStartMs + 2 * 3600_000);
    if (strict.length >= 24) return strict;
    const wide = allNews.filter((n) => n.publishedAt <= nowMs - 14 * 3600_000 && n.publishedAt >= nowMs - 76 * 3600_000);
    return wide.length >= 15 ? wide : allNews;
  }

  // Keep today/recent 36h headlines + recent brokerage reports (up to 7d) for strong theme catalysts
  const recent = allNews.filter((n) => {
    if (n.sourceKind === 'report') return n.publishedAt >= nowMs - 7 * 24 * 3600_000;
    return n.publishedAt >= nowMs - 36 * 3600_000;
  });
  return recent.length >= 25 ? recent : allNews;
}

function clusterRegionNews(items, region, themeIndex, dateMode, strongThemesTop5 = [], strongThemeMap = new Map()) {
  // Deduplicate exact titles first
  const unique = [];
  const seenExact = new Set();
  for (const it of items) {
    const key = it.title.toLowerCase().replace(/[^a-z0-9가-힣]/g, '').slice(0, 36);
    if (!key || seenExact.has(key)) continue;
    seenExact.add(key);
    unique.push({
      ...it,
      tokens: tokenizeHeadline(it.title),
      topics: detectTopics(it.title),
      causeQuality: evaluateCauseQuality(it)
    });
  }

  // Sort high-cause-quality & newest first so cluster seeds represent real market catalysts
  unique.sort((a, b) => {
    const aBot = a.causeQuality < -10 ? 1 : 0;
    const bBot = b.causeQuality < -10 ? 1 : 0;
    if (aBot !== bBot) return aBot - bBot;
    return b.publishedAt - a.publishedAt;
  });

  const clusters = [];
  for (const art of unique) {
    const artPrimaryTopic = art.topics[0]?.topic?.id || null;
    const artGroupId = art.strongThemeMatch?.theme?.themeGroupId || null;
    let matchedCluster = null;
    let bestSim = 0;

    for (const cl of clusters) {
      // Group strong-theme backtrack articles sharing the exact same strong theme group (e.g. 가스관+강관 or 소캠+기판)
      const sameStrongGroup = Boolean(artGroupId && cl.strongThemeGroupId && artGroupId === cl.strongThemeGroupId);

      // Never chain-merge two general articles with clearly different primary topics (unless same strong theme group)
      if (!sameStrongGroup && artPrimaryTopic && cl.primaryTopicId && artPrimaryTopic !== cl.primaryTopicId) {
        continue;
      }

      const sim = jaccardSimilarity(art.tokens, cl.seedTokens);
      const shared = countSharedTokens(art.tokens, cl.seedTokens);
      const sameTopic = Boolean(artPrimaryTopic && cl.primaryTopicId === artPrimaryTopic);
      const isMatch =
        sameStrongGroup ||
        sim >= 0.34 ||
        shared >= 3 ||
        (sameTopic && shared >= 2 && sim >= 0.22);

      if (isMatch) {
        const rankScore = sim + (sameTopic ? 0.1 : 0) + (sameStrongGroup ? 0.5 : 0);
        if (rankScore > bestSim) {
          bestSim = rankScore;
          matchedCluster = cl;
        }
      }
    }

    if (matchedCluster) {
      matchedCluster.articles.push(art);
      matchedCluster.offices.add(art.office);
      if (art.publishedAt > matchedCluster.latestAt) matchedCluster.latestAt = art.publishedAt;
      if (!matchedCluster.primaryTopicId && artPrimaryTopic) {
        matchedCluster.primaryTopicId = artPrimaryTopic;
      }
      if (!matchedCluster.strongThemeGroupId && artGroupId) {
        matchedCluster.strongThemeGroupId = artGroupId;
      }
      if (art.strongThemeMatch) {
        const prevBest = matchedCluster.bestStrongMatch;
        const artRank = art.strongThemeMatch.theme.rank ?? 99;
        const prevRank = prevBest?.theme?.rank ?? 99;
        if (!prevBest || artRank < prevRank || (artRank === prevRank && art.strongThemeMatch.score > prevBest.score)) {
          matchedCluster.bestStrongMatch = art.strongThemeMatch;
        }
      }
      for (const t of art.topics) {
        matchedCluster.topicScores.set(t.topic.id, (matchedCluster.topicScores.get(t.topic.id) || 0) + t.hits);
      }
    } else {
      const topicScores = new Map();
      for (const t of art.topics) topicScores.set(t.topic.id, t.hits);
      clusters.push({
        region,
        articles: [art],
        seedTokens: new Set(art.tokens),
        offices: new Set([art.office]),
        latestAt: art.publishedAt,
        primaryTopicId: artPrimaryTopic,
        strongThemeGroupId: artGroupId,
        bestStrongMatch: art.strongThemeMatch || null,
        topicScores
      });
    }
  }

  // Score each cluster by duplicate volume + market impact keywords + strong theme backtrack boost + recency
  const nowMs = Date.now();
  const scored = clusters.map((cl) => {
    const titles = cl.articles.map((a) => a.title);
    const joinedLower = titles.join(' ').toLowerCase();

    // Pick cleanest, catalyst-explaining headline (strongly avoiding auto-generated quote-bot filler)
    const bestThemeTerms = cl.bestStrongMatch?.theme
      ? extractThemeSearchTerms(cl.bestStrongMatch.theme.name).map((x) => x.toLowerCase())
      : [];
    const repArticle = [...cl.articles].sort((a, b) => {
      const scoreTitle = (art) => {
        const s = art.title;
        const sLower = s.toLowerCase();
        let sc = art.causeQuality || 0;
        if (s.length >= 16 && s.length <= 52) sc += 5;
        if (!/[?!]{2}|충격|대박|미쳤다/.test(s)) sc += 3;
        if (art.feedTag === 'naver_main' || art.feedTag === 'naver_stock_backtrack') sc += 3;
        if (art.sourceKind === 'featured' && !AUTO_QUOTE_BOT_REGEX.test(s)) sc += 3;
        if (art.strongThemeMatch) sc += 5;
        if (bestThemeTerms.some((t) => t.length >= 2 && sLower.includes(t))) sc += 6;
        if (cl.primaryTopicId && art.topics[0]?.topic?.id === cl.primaryTopicId) sc += 4;
        return sc;
      };
      return scoreTitle(b) - scoreTitle(a) || b.publishedAt - a.publishedAt;
    })[0];

    // Dominant topic: prioritize representative article's detected topic for title-topic coherence
    const repTopic = repArticle.topics[0]?.topic || null;
    const sortedTopics = [...cl.topicScores.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => DOMAIN_TOPICS.find((t) => t.id === id))
      .filter(Boolean);
    const primaryTopic = repTopic || sortedTopics[0] || null;
    const secondaryTopic = sortedTopics.find((t) => t.id !== primaryTopic?.id) || null;

    // Keyword impact score
    let kwBoost = 0;
    for (const kw of IMPACT_BOOST_WORDS) {
      if (joinedLower.includes(kw)) kwBoost += 2.0;
    }

    // Match best live theme: strong theme backtrack match takes absolute precedence
    const strongMatchTheme = cl.bestStrongMatch?.theme
      ? (strongThemeMap.get(String(cl.bestStrongMatch.theme.no)) || cl.bestStrongMatch.theme)
      : null;
    const matchedTheme = strongMatchTheme || findBestThemeForTopic(primaryTopic, secondaryTopic, repArticle.tokens, themeIndex);
    const matchedStrongDetail = matchedTheme?.no ? strongThemeMap.get(String(matchedTheme.no)) || null : null;
    const themeMoveAbs = matchedTheme ? Math.abs(matchedTheme.changeRate ?? 0) : 0;

    // Duplicate volume weight (unique media coverage count)
    const coverageCount = cl.articles.length;
    const mediaBreadth = cl.offices.size;
    const ageHours = Math.max(0, (nowMs - cl.latestAt) / 3600_000);
    const recencyScore = dateMode === 'yesterday'
      ? Math.max(0, 8 - Math.abs(ageHours - 28) * 0.25)
      : Math.max(0, 10 - ageHours * 0.35);

    // Strong Theme Backtrack Priority Weighting (Requirement 1)
    let strongThemeBoost = 0;
    const isStrongThemeBacktrack = Boolean(strongMatchTheme && (strongMatchTheme.rank ?? 99) <= 5);
    if (isStrongThemeBacktrack) {
      const rankWeight = Math.max(1, 6 - (strongMatchTheme.rank || 5)) * 5.2;
      const moveWeight = Math.min(12, Math.max(0, strongMatchTheme.changeRate ?? 0) * 1.6);
      const causeBonus = Math.max(0, Math.min(12, repArticle.causeQuality || 0));
      strongThemeBoost = rankWeight + moveWeight + causeBonus;
    }

    // Penalize non-market noise or pure auto quote-bot clusters with no real cause
    const noisePenalty = NON_MARKET_NOISE_REGEX.test(repArticle.title)
      ? -35
      : (AUTO_QUOTE_BOT_REGEX.test(repArticle.title) && coverageCount <= 1 ? -14 : 0);

    const impactScore =
      Math.min(26, coverageCount * 5.8 + mediaBreadth * 2.2) +
      Math.min(16, kwBoost) +
      Math.min(12, themeMoveAbs * 2.2) +
      recencyScore +
      (primaryTopic ? 5 : 0) +
      strongThemeBoost +
      noisePenalty;

    // Headline-first context-aware sentiment classification (Requirement 3)
    const sent = analyzeHeadlineSentiment(repArticle.title, titles, primaryTopic?.id);
    const sentiment = sent.sentiment;
    const sentimentCode = sent.sentimentCode;

    // Source kind badge hint (e.g., 특징주 / 리포트 / 공시)
    const hasReport = cl.articles.some((a) => a.sourceKind === 'report');
    const hasDisclosure = cl.articles.some((a) => a.sourceKind === 'disclosure');
    const hasFeatured = cl.articles.some((a) => a.sourceKind === 'featured');
    const sourceBadges = [];
    if (isStrongThemeBacktrack) sourceBadges.push(`강세 테마 #${strongMatchTheme.rank}`);
    if (hasFeatured) sourceBadges.push('특징주');
    if (hasReport) sourceBadges.push('증권사 리포트');
    if (hasDisclosure) sourceBadges.push('공시 속보');

    // Build copyright-safe factual title & 1-2 sentence market impact summary
    const compactTitle = buildFactualOneLineTitle(repArticle.title);
    const relatedThemes = matchedStrongDetail?.relatedThemes || [];
    const tags = buildSectorTags(primaryTopic, secondaryTopic, matchedTheme, relatedThemes);
    const impactSummary = buildImpactSummary({
      region,
      primaryTopic,
      coverageCount,
      sentiment,
      matchedTheme,
      matchedStrongDetail,
      dateMode,
      isStrongThemeBacktrack
    });

    return {
      region,
      title: compactTitle,
      impactSummary,
      sentiment,
      sentimentCode,
      tags,
      sourceBadges,
      articleCount: coverageCount,
      mediaCount: mediaBreadth,
      latestAtKst: getKstParts(new Date(cl.latestAt)).formattedKst,
      impactScore: Number(impactScore.toFixed(1)),
      primaryTopicId: primaryTopic?.id || 'general',
      primaryTopicLabel: primaryTopic?.label || (region === 'global' ? '글로벌 매크로' : '국내 증시 수급'),
      repTokens: repArticle.tokens,
      primaryTopicObj: primaryTopic,
      secondaryTopicObj: secondaryTopic,
      matchedTheme,
      matchedThemeRank: matchedStrongDetail?.rank ?? null,
      matchedThemeGroupId: matchedStrongDetail?.themeGroupId || cl.strongThemeGroupId || null,
      relatedThemes,
      isStrongThemeBacktrack,
      repCauseQuality: repArticle.causeQuality || 0
    };
  });

  // Drop severe non-market noise candidates before ranking
  const cleanScored = scored.filter((x) => !NON_MARKET_NOISE_REGEX.test(x.title));
  const pool = cleanScored.length >= 5 ? cleanScored : scored;
  pool.sort((a, b) => b.impactScore - a.impactScore);

  const selected = [];
  const usedGroupIds = new Set();
  const topicUsage = new Map();

  // Requirement 1: For domestic TOP 5, prioritize the direct-cause issues of the TOP 3 distinct strong theme groups
  if (region === 'domestic' && strongThemesTop5.length > 0) {
    const distinctTopGroups = [];
    const seenGids = new Set();
    for (const th of strongThemesTop5) {
      const gid = th.themeGroupId || `tg_${th.no}`;
      if (seenGids.has(gid)) continue;
      seenGids.add(gid);
      distinctTopGroups.push({ gid, rank: th.rank, theme: th });
      if (distinctTopGroups.length >= 4) break;
    }

    for (const grp of distinctTopGroups) {
      if (selected.length >= 3) break;
      const bestForGroup = pool.find(
        (item) =>
          !selected.includes(item) &&
          (item.matchedThemeGroupId === grp.gid || String(item.matchedTheme?.no || '') === String(grp.theme.no))
      );
      if (bestForGroup) {
        selected.push(bestForGroup);
        usedGroupIds.add(grp.gid);
        topicUsage.set(bestForGroup.primaryTopicId, (topicUsage.get(bestForGroup.primaryTopicId) || 0) + 1);
      }
    }
  }

  // Fill remaining slots up to 5 while enforcing topic & strong-theme-group diversity
  for (const item of pool) {
    if (selected.length >= 5) break;
    if (selected.includes(item)) continue;
    if (item.matchedThemeGroupId && usedGroupIds.has(item.matchedThemeGroupId)) continue;
    const tKey = item.primaryTopicId;
    const used = topicUsage.get(tKey) || 0;
    if (tKey !== 'general' && used >= 2) continue;
    selected.push(item);
    if (item.matchedThemeGroupId) usedGroupIds.add(item.matchedThemeGroupId);
    topicUsage.set(tKey, used + 1);
  }

  // Final fill if strict diversity left fewer than 5
  for (const item of pool) {
    if (selected.length >= 5) break;
    if (!selected.includes(item)) selected.push(item);
  }

  selected.sort((a, b) => b.impactScore - a.impactScore);
  return selected;
}

function buildFactualOneLineTitle(rawTitle) {
  let clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  clean = clean.replace(/\[\s*(?:\.{2,}|…)\s*$/, '').replace(/[!…]+$/g, '').trim();
  if (clean.length > 56) {
    clean = `${clean.slice(0, 54).trim()}…`;
  }
  return clean;
}

function buildSectorTags(primaryTopic, secondaryTopic, matchedTheme, relatedThemes = []) {
  const set = new Set();
  if (matchedTheme?.name) set.add(matchedTheme.name);
  for (const rel of (relatedThemes || []).slice(0, 1)) {
    if (rel?.name) set.add(rel.name);
  }
  for (const tag of primaryTopic?.tags || []) set.add(tag);
  for (const tag of (secondaryTopic?.tags || []).slice(0, 1)) set.add(tag);
  if (set.size === 0) set.add('시장 전반');
  return [...set].slice(0, 3);
}

function buildImpactSummary({ region, primaryTopic, coverageCount, sentiment, matchedTheme, matchedStrongDetail, dateMode, isStrongThemeBacktrack }) {
  const timeWord = dateMode === 'yesterday' ? '전일 장에서' : '오늘 장에서';
  const scopeWord = isStrongThemeBacktrack
    ? '당일 강세 테마 수급의 직접 재료로'
    : (region === 'global' ? '해외발 핵심 변수로' : '국내 증시 핵심 이슈로');
  const topicName = matchedTheme?.name || primaryTopic?.label || (region === 'global' ? '글로벌 거시·증시' : '국내 업종·수급');
  const dupNote = coverageCount >= 2 ? `(관련 보도 ${coverageCount}건 통합)` : '';

  let directionPhrase = '업종별 종목 차별화와 변동성 장세를 유도하고 있습니다.';
  if (sentiment === '호재') {
    directionPhrase = '관련 업종의 투자심리 개선과 매수세 유입 요인으로 작용하고 있습니다.';
  } else if (sentiment === '악재') {
    directionPhrase = '투자심리 위축과 밸류에이션·수급 부담 경계감을 자극하고 있습니다.';
  }

  const s1 = `${topicName} 이슈가 ${scopeWord} 부각되며${dupNote ? ` ${dupNote}` : ''} ${directionPhrase}`;

  if (matchedTheme?.name && matchedTheme.changeRate !== null && matchedTheme.changeRate !== undefined) {
    const r = Number(matchedTheme.changeRate);
    const rText = `${r > 0 ? '+' : ''}${r.toFixed(2)}%`;
    const tone = r >= 1 ? '강세' : r <= -1 ? '약세' : '보합권';
    const rankLabel = matchedStrongDetail?.rank ? `오늘 강세 테마 ${matchedStrongDetail.rank}위 ` : '';
    const relNames = (matchedStrongDetail?.relatedThemes || []).slice(0, 2).map((x) => `'${x.name}'`).join('·');
    const relNote = relNames ? ` (연관 테마 ${relNames} 동반 반응)` : '';
    const s2 = `${timeWord} ${rankLabel}'${matchedTheme.name}' 테마가 평균 ${rText} ${tone} 흐름을 보이며 관련 대표주로 수급이 집중되었습니다.${relNote}`;
    return `${s1} ${s2}`;
  }

  return s1;
}

// Fallback generator if an external RSS feed is temporarily unreachable (uses real macro & live themes)
function buildFallbackIssues(region, existingCount, macroItems, themes, dateMode) {
  const needed = Math.max(0, 5 - existingCount);
  if (needed <= 0) return [];
  const byId = new Map(macroItems.map((x) => [x.id, x]));
  const fallbacks = [];

  if (region === 'global') {
    const presets = [
      { id: 'SOX', topic: DOMAIN_TOPICS.find((t) => t.id === 'semi_ai'), label: '필라델피아 반도체(SOX) 등락에 따른 국내 반도체 수급 연동' },
      { id: 'US10Y', topic: DOMAIN_TOPICS.find((t) => t.id === 'macro_fed_rate'), label: '미국 10년물 국채금리 변동과 글로벌 성장주 밸류에이션 점검' },
      { id: 'NASDAQ', topic: DOMAIN_TOPICS.find((t) => t.id === 'software_platform'), label: '나스닥·미국 빅테크 흐름에 따른 국내 AI·IT 투자심리 변화' },
      { id: 'WTI', topic: DOMAIN_TOPICS.find((t) => t.id === 'energy_oil'), label: '국제 유가(WTI) 변동성과 정유·에너지·운송 업종 원가 영향' },
      { id: 'USDKRW', topic: DOMAIN_TOPICS.find((t) => t.id === 'tariff_trade_fx'), label: '원/달러 환율 흐름과 수출주·외국인 자금 유출입 방향성' }
    ];
    for (const p of presets) {
      if (fallbacks.length >= needed) break;
      const m = byId.get(p.id);
      const rate = m?.changeRate ?? 0;
      const isRateInverse = p.id === 'US10Y' || p.id === 'USDKRW';
      const positiveMove = isRateInverse ? rate < -0.15 : rate > 0.3;
      const negativeMove = isRateInverse ? rate > 0.15 : rate < -0.3;
      const sentiment = positiveMove ? '호재' : negativeMove ? '악재' : '혼조·중립';
      const sentimentCode = positiveMove ? 'positive' : negativeMove ? 'negative' : 'mixed';
      const matchedTheme = findBestThemeForTopic(p.topic, null, new Set(), themes);
      fallbacks.push({
        region: 'global',
        title: `${p.label}${m?.changeRate !== null && m?.changeRate !== undefined ? ` (${m.changeRate > 0 ? '+' : ''}${m.changeRate.toFixed(2)}%)` : ''}`,
        impactSummary: buildImpactSummary({
          region: 'global',
          primaryTopic: p.topic,
          coverageCount: 1,
          sentiment,
          matchedTheme,
          dateMode
        }),
        sentiment,
        sentimentCode,
        tags: buildSectorTags(p.topic, null, matchedTheme),
        sourceBadges: [],
        articleCount: 1,
        mediaCount: 1,
        latestAtKst: getKstParts().formattedKst,
        impactScore: 10,
        primaryTopicId: p.topic?.id || 'general',
        primaryTopicLabel: p.topic?.label || '글로벌 매크로',
        matchedTheme,
        relatedThemes: []
      });
    }
  } else {
    const topThemes = [...themes]
      .sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999))
      .slice(0, 8);
    for (const th of topThemes) {
      if (fallbacks.length >= needed) break;
      const r = th.changeRate ?? 0;
      const sentiment = r >= 0.8 ? '호재' : r <= -0.8 ? '악재' : '혼조·중립';
      const sentimentCode = r >= 0.8 ? 'positive' : r <= -0.8 ? 'negative' : 'mixed';
      fallbacks.push({
        region: 'domestic',
        title: `국내 '${th.name}' 테마 ${r >= 0 ? '강세' : '약세'} (${r > 0 ? '+' : ''}${r.toFixed(2)}%) 수급 집중`,
        impactSummary: `당일 국내 증시에서 '${th.name}' 테마가 평균 ${r > 0 ? '+' : ''}${r.toFixed(2)}% 움직이며 상승 ${th.riseCount ?? 0}종목·하락 ${th.fallCount ?? 0}종목으로 뚜렷한 반응을 보였습니다.`,
        sentiment,
        sentimentCode,
        tags: [th.name, '국내 주도주'],
        sourceBadges: [],
        articleCount: 1,
        mediaCount: 1,
        latestAtKst: getKstParts().formattedKst,
        impactScore: 10,
        primaryTopicId: 'general',
        primaryTopicLabel: th.name,
        matchedTheme: th,
        relatedThemes: []
      });
    }
  }

  return fallbacks;
}

// ---------- 3. Issue -> Moving Theme -> 3~5 Representative Stocks Mapping ----------
function findBestThemeForTopic(primaryTopic, secondaryTopic, tokenSet, themes, excludeThemeNos = new Set()) {
  if (!themes?.length) return null;
  const candidates = [];

  for (const th of themes) {
    const nameLower = String(th.name || '').toLowerCase();
    let score = 0;

    for (const kw of primaryTopic?.themeKeywords || []) {
      if (nameLower.includes(kw.toLowerCase())) score += 16;
    }
    for (const kw of primaryTopic?.keywords || []) {
      if (kw.length >= 2 && nameLower.includes(kw.toLowerCase())) score += 8;
    }
    for (const kw of secondaryTopic?.themeKeywords || []) {
      if (nameLower.includes(kw.toLowerCase())) score += 5;
    }
    for (const tk of tokenSet || []) {
      if (tk.length >= 2 && !STOPWORDS.has(tk) && nameLower.includes(tk)) {
        score += tk.length >= 3 ? 12 : 9;
      }
    }

    if (score >= 4) {
      const moveBonus = Math.min(6, Math.abs(th.changeRate ?? 0) * 1.2);
      const dupPenalty = excludeThemeNos.has(String(th.no)) ? -10 : 0;
      candidates.push({ theme: th, score: score + moveBonus + dupPenalty });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length > 0) return candidates[0].theme;

  // Do NOT attach an unrelated #1 surging theme (e.g. 지역화폐) to an unrelated headline!
  return null;
}

function selectRepresentativeStocks(themeStocks, sentimentCode, fallbackPool = []) {
  const valid = (themeStocks || []).filter((s) => s && s.code && s.name && !isEtfOrEtn(s));
  const pool = valid.length >= 3 ? valid : [...valid, ...fallbackPool.filter((f) => !valid.some((v) => v.code === f.code))];

  const ranked = [...pool].sort((a, b) => {
    const rateA = Number(a.changeRate ?? 0);
    const rateB = Number(b.changeRate ?? 0);
    const valA = Number(a.tradingValueEok ?? Math.round((a.tradingValueMillion ?? 0) / 100));
    const valB = Number(b.tradingValueEok ?? Math.round((b.tradingValueMillion ?? 0) / 100));

    const scoreStock = (rate, val) => {
      const valScore = Math.log10(Math.max(1, val) + 1) * 7.5;
      if (sentimentCode === 'positive') {
        return (rate > 0 ? rate * 2.4 : rate * 0.5) + valScore;
      }
      if (sentimentCode === 'negative') {
        return (rate < 0 ? Math.abs(rate) * 2.2 : -rate * 0.3) + valScore;
      }
      return Math.abs(rate) * 1.8 + valScore;
    };

    return scoreStock(rateB, valB) - scoreStock(rateA, valA);
  });

  return ranked.slice(0, 5).map((s) => {
    const valEok = s.tradingValueEok !== undefined
      ? Math.round(Number(s.tradingValueEok))
      : Math.round(Number(s.tradingValueMillion ?? 0) / 100);
    return {
      code: s.code,
      name: s.name,
      market: s.market || '',
      price: s.price ?? null,
      changeRate: s.changeRate !== null && s.changeRate !== undefined ? Number(Number(s.changeRate).toFixed(2)) : 0,
      tradingValueEok: valEok,
      tradingValueText: valEok >= 10000
        ? `${(valEok / 10000).toFixed(2)}조`
        : `${valEok.toLocaleString('ko-KR')}억`,
      leaderBadge: s.leaderBadge || '',
      direction: (s.changeRate ?? 0) > 0 ? 'UP' : (s.changeRate ?? 0) < 0 ? 'DOWN' : 'FLAT'
    };
  });
}

async function fetchFullNaverThemes() {
  const pages = [1, 2, 3, 4, 5];
  const results = await Promise.all(
    pages.map((p) =>
      fetch(`https://m.stock.naver.com/api/stocks/theme?page=${p}&pageSize=60`, {
        headers: NAVER_HEADERS,
        signal: AbortSignal.timeout(7000)
      })
        .then((r) => (r.ok ? r.json() : { groups: [] }))
        .catch(() => ({ groups: [] }))
    )
  );
  const seen = new Set();
  const merged = [];
  for (const res of results) {
    for (const g of res?.groups || []) {
      if (!g?.no || seen.has(g.no)) continue;
      seen.add(g.no);
      merged.push({
        no: g.no,
        name: g.name,
        totalCount: g.totalCount,
        changeRate: parseNum(g.changeRate),
        riseCount: g.riseCount,
        fallCount: g.fallCount,
        steadyCount: g.steadyCount,
        sourceUrl: `https://m.stock.naver.com/domestic/theme/${g.no}`
      });
    }
  }
  if (merged.length > 0) return merged;
  return fetchThemes().catch(() => []);
}

// ---------- Main Engine Orchestrator ----------
export async function runMacroIssuesEngine({ date = 'today', forceRefresh = false } = {}) {
  const dateMode = date === 'yesterday' ? 'yesterday' : 'today';
  const slotInfo = getMacroIssuesCacheSlotInfo();
  const cacheKey = `${dateMode}:${slotInfo.slotKey}`;
  const now = Date.now();

  if (!forceRefresh) {
    const hit = engineCache.get(cacheKey);
    if (hit && hit.expiresAt > now) {
      return {
        ...hit.data,
        fromCache: true
      };
    }
  }

  // Deduplicate concurrent identical requests
  if (!forceRefresh && inFlightRequests.has(cacheKey)) {
    return inFlightRequests.get(cacheKey);
  }

  const job = (async () => {
    // 1. Fetch macro comparison, ALL live themes (up to 300), rankings, base news, and KRX KIND disclosures in parallel
    const [
      macroBar,
      themes,
      rankings,
      naverNews,
      gnewsDom1,
      gnewsDom2,
      gnewsGlo1,
      gnewsGlo2,
      kindDisclosures
    ] = await Promise.all([
      fetchMacroComparisonBar(dateMode),
      fetchFullNaverThemes(),
      fetchDomesticRankings().catch(() => ({ topValue: [], topRise: [] })),
      fetchNaverMainNewsMultiPage(),
      fetchGoogleNewsQuery('코스피 OR 코스닥 OR 한국은행 OR 외국인 순매수 OR 반도체 OR 방산 OR 조선 when:3d', 'gnews_domestic'),
      fetchGoogleNewsQuery('국내증시 OR 특징주 OR 밸류업 OR 2차전지 OR 바이오 OR 원전 OR 전력기기 when:3d', 'gnews_domestic'),
      fetchGoogleNewsQuery('미국 증시 OR 나스닥 OR S&P500 OR 연준 OR FOMC OR 국채금리 OR 달러 when:3d', 'gnews_global'),
      fetchGoogleNewsQuery('엔비디아 OR 필라델피아 반도체 OR 테슬라 OR 트럼프 관세 OR WTI 유가 OR 중국 부양책 when:3d', 'gnews_global'),
      fetchKrxKindToday().catch(() => [])
    ]);

    // 2. Identify Today's Strong Theme Rankings TOP 10 & fetch their live constituents in parallel
    const sortedStrongThemes = [...themes]
      .filter((t) => t.changeRate !== null && t.changeRate !== undefined)
      .sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));

    const top10StrongRaw = sortedStrongThemes.slice(0, 10);
    const themeStocksMap = new Map();

    await Promise.all(
      top10StrongRaw.map(async (th) => {
        try {
          const stocks = await fetchThemeStocks(th.no, false);
          themeStocksMap.set(String(th.no), stocks);
        } catch {
          themeStocksMap.set(String(th.no), []);
        }
      })
    );

    const top10DetailedBase = top10StrongRaw.map((th, idx) => {
      const stocks = themeStocksMap.get(String(th.no)) || [];
      const riseRatioPct = th.totalCount ? Math.round(((th.riseCount || 0) / th.totalCount) * 100) : 0;
      return {
        rank: idx + 1,
        ...th,
        riseRatioPct,
        leaders: pickThemeLeaders(stocks),
        stocks: stocks.slice(0, 5)
      };
    });

    // Annotate similar/overlapping themes (e.g., 남-북-러 가스관사업 <-> 강관업체, 소캠 <-> 반도체 기판)
    const top10AnnotatedPre = annotateRelatedThemes(top10DetailedBase, []);
    const top5StrongThemes = top10AnnotatedPre.slice(0, 5);
    const strongThemeMap = new Map(top10AnnotatedPre.map((t) => [String(t.no), t]));

    // 3. Backtrack issue collection using Today's Strong Themes TOP 1~5 + their top leader stocks (news, [특징주], reports, disclosures)
    const backtrackNews = await fetchStrongThemeBacktrackNews(top5StrongThemes, dateMode, kindDisclosures);

    const allNewsRaw = [...backtrackNews, ...naverNews, ...gnewsDom1, ...gnewsDom2, ...gnewsGlo1, ...gnewsGlo2];
    const windowedNews = filterNewsByDateMode(allNewsRaw, dateMode);

    // Annotate every news item with strict headline-verified strong-theme match
    const enrichedNews = windowedNews.map((item) => ({
      ...item,
      strongThemeMatch: matchArticleToStrongTheme(item, top5StrongThemes)
    }));

    const domesticPool = [];
    const globalPool = [];
    for (const item of enrichedNews) {
      const region = classifyRegion(item);
      if (region === 'global') globalPool.push(item);
      else domesticPool.push(item);
    }

    let domesticTop5 = clusterRegionNews(domesticPool, 'domestic', themes, dateMode, top5StrongThemes, strongThemeMap);
    let globalTop5 = clusterRegionNews(globalPool, 'global', themes, dateMode, top5StrongThemes, strongThemeMap);

    // Ensure 5 items each even if one feed had few articles
    if (domesticTop5.length < 5) {
      domesticTop5 = [
        ...domesticTop5,
        ...buildFallbackIssues('domestic', domesticTop5.length, macroBar.items, themes, dateMode)
      ].slice(0, 5);
    }
    if (globalTop5.length < 5) {
      globalTop5 = [
        ...globalTop5,
        ...buildFallbackIssues('global', globalTop5.length, macroBar.items, themes, dateMode)
      ].slice(0, 5);
    }

    // Assign stable IDs & ranks 1..5
    domesticTop5 = domesticTop5.map((item, idx) => ({
      ...item,
      id: `dom_${idx + 1}`,
      rank: idx + 1,
      regionLabel: '국내'
    }));
    globalTop5 = globalTop5.map((item, idx) => ({
      ...item,
      id: `glo_${idx + 1}`,
      rank: idx + 1,
      regionLabel: '해외'
    }));

    // 4. Diversify matched themes across TOP 10 (NEVER overwrite a strong-theme backtrack match!)
    const allTop10 = [...domesticTop5, ...globalTop5];
    const usedThemeNos = new Set();
    for (const iss of allTop10) {
      if (iss.isStrongThemeBacktrack && iss.matchedTheme?.no) {
        usedThemeNos.add(String(iss.matchedTheme.no));
        continue;
      }
      if (iss.matchedTheme?.no && usedThemeNos.has(String(iss.matchedTheme.no))) {
        const alt = findBestThemeForTopic(iss.primaryTopicObj, iss.secondaryTopicObj, iss.repTokens, themes, usedThemeNos);
        if (alt) {
          const altStrong = strongThemeMap.get(String(alt.no)) || null;
          iss.matchedTheme = alt;
          iss.matchedThemeRank = altStrong?.rank ?? null;
          iss.matchedThemeGroupId = altStrong?.themeGroupId ?? iss.matchedThemeGroupId;
          iss.relatedThemes = altStrong?.relatedThemes || [];
          iss.tags = buildSectorTags(iss.primaryTopicObj, iss.secondaryTopicObj, alt, iss.relatedThemes);
          iss.impactSummary = buildImpactSummary({
            region: iss.region,
            primaryTopic: iss.primaryTopicObj,
            coverageCount: iss.articleCount,
            sentiment: iss.sentiment,
            matchedTheme: alt,
            matchedStrongDetail: altStrong,
            dateMode,
            isStrongThemeBacktrack: false
          });
        }
      }
      if (iss.matchedTheme?.no) usedThemeNos.add(String(iss.matchedTheme.no));
    }

    // Fetch live stocks for any matched theme not already in themeStocksMap
    const missingThemeNos = [];
    for (const iss of allTop10) {
      const noStr = iss.matchedTheme?.no ? String(iss.matchedTheme.no) : null;
      if (noStr && !themeStocksMap.has(noStr)) {
        missingThemeNos.push(noStr);
      }
    }
    if (missingThemeNos.length > 0) {
      await Promise.all(
        [...new Set(missingThemeNos)].map(async (themeNo) => {
          try {
            const stocks = await fetchThemeStocks(themeNo, false);
            themeStocksMap.set(themeNo, stocks);
          } catch {
            themeStocksMap.set(themeNo, []);
          }
        })
      );
    }

    const fallbackStockPool = [
      ...(rankings.tradingValueTop || []),
      ...(rankings.rising || []),
      ...(rankings.falling || [])
    ].filter((s) => s && s.code && !isEtfOrEtn(s));

    // Finalize strongThemeRankings TOP 10 with bidirectional links to TOP 10 issues + commonIssueLabel
    const strongThemeRankingsRaw = annotateRelatedThemes(top10DetailedBase, allTop10);
    const finalStrongMap = new Map(strongThemeRankingsRaw.map((t) => [String(t.no), t]));

    // Build [Issue -> Moving Theme -> Representative Stocks (3~5)] link table
    const issueThemeLinks = allTop10.map((iss) => {
      const th = iss.matchedTheme;
      const strongMeta = th?.no ? finalStrongMap.get(String(th.no)) : null;
      const rawStocks = th?.no ? (themeStocksMap.get(String(th.no)) || []) : [];
      const repStocks = selectRepresentativeStocks(rawStocks, iss.sentimentCode, fallbackStockPool);

      return {
        issueId: iss.id,
        region: iss.region,
        regionLabel: iss.regionLabel,
        rank: iss.rank,
        issueTitle: iss.title,
        sentiment: iss.sentiment,
        sentimentCode: iss.sentimentCode,
        tags: iss.tags,
        sourceBadges: iss.sourceBadges || [],
        isStrongThemeBacktrack: Boolean(iss.isStrongThemeBacktrack),
        themeNo: th?.no || null,
        themeName: th?.name || iss.primaryTopicLabel,
        themeRank: strongMeta?.rank ?? null,
        themeGroupId: strongMeta?.themeGroupId || iss.matchedThemeGroupId || null,
        relatedThemes: strongMeta?.relatedThemes || iss.relatedThemes || [],
        commonIssueLabel: strongMeta?.commonIssueLabel || null,
        themeAvgChangeRate: th?.changeRate !== null && th?.changeRate !== undefined ? Number(Number(th.changeRate).toFixed(2)) : 0,
        themeRiseCount: th?.riseCount ?? 0,
        themeFallCount: th?.fallCount ?? 0,
        themeTotalCount: th?.totalCount ?? repStocks.length,
        themeSourceUrl: th?.sourceUrl || 'https://m.stock.naver.com/domestic/theme',
        stocks: repStocks
      };
    });

    // Format strongThemeRankings TOP 10 for the UI (bidirectional matching + similar/overlapping theme badges)
    const strongThemeRankings = strongThemeRankingsRaw.map((th) => {
      const repStocks = selectRepresentativeStocks(themeStocksMap.get(String(th.no)) || th.stocks || [], 'positive', []);
      return {
        rank: th.rank,
        no: th.no,
        name: th.name,
        changeRate: th.changeRate !== null && th.changeRate !== undefined ? Number(Number(th.changeRate).toFixed(2)) : 0,
        riseCount: th.riseCount ?? 0,
        fallCount: th.fallCount ?? 0,
        totalCount: th.totalCount ?? repStocks.length,
        riseRatioPct: th.riseRatioPct ?? 0,
        sourceUrl: th.sourceUrl,
        themeGroupId: th.themeGroupId,
        overlapStocks: th.overlapStocks || [],
        relatedThemes: (th.relatedThemes || []).slice(0, 3),
        commonIssueLabel: th.commonIssueLabel || null,
        commonIssueId: th.commonIssueId || null,
        linkedIssueIds: th.linkedIssueIds || [],
        stocks: repStocks.slice(0, 4)
      };
    });

    // Clean internal fields on issue cards before returning
    const formatIssueCard = (iss) => {
      const link = issueThemeLinks.find((l) => l.issueId === iss.id);
      return {
        id: iss.id,
        rank: iss.rank,
        region: iss.region,
        regionLabel: iss.regionLabel,
        title: iss.title,
        impactSummary: iss.impactSummary,
        sentiment: iss.sentiment,
        sentimentCode: iss.sentimentCode,
        tags: iss.tags,
        sourceBadges: iss.sourceBadges || [],
        isStrongThemeBacktrack: Boolean(iss.isStrongThemeBacktrack),
        articleCount: iss.articleCount,
        mediaCount: iss.mediaCount,
        latestAtKst: iss.latestAtKst,
        impactScore: iss.impactScore,
        linkedThemeNo: link?.themeNo || null,
        linkedThemeName: link?.themeName || null,
        linkedThemeRate: link?.themeAvgChangeRate ?? null,
        linkedThemeRank: link?.themeRank ?? null,
        themeGroupId: link?.themeGroupId || null,
        relatedThemes: link?.relatedThemes || [],
        representativeStocks: (link?.stocks || []).slice(0, 3)
      };
    };

    const kstNow = getKstParts();
    const payload = {
      ok: true,
      dateMode,
      updatedAt: new Date().toISOString(),
      updatedAtKst: kstNow.formattedKst,
      fromCache: false,
      cacheSlot: {
        slotId: slotInfo.slotId,
        slotKey: slotInfo.slotKey,
        slotLabel: slotInfo.slotLabel,
        nextRefreshLabel: slotInfo.nextRefreshLabel,
        scheduleWindows: ['08:30 장전', '15:45 장마감', '20:00 NXT 마감']
      },
      stats: {
        collectedHeadlines: allNewsRaw.length,
        backtrackHeadlines: backtrackNews.length,
        windowedHeadlines: windowedNews.length,
        domesticPoolCount: domesticPool.length,
        globalPoolCount: globalPool.length,
        activeThemeCount: themes.length
      },
      macroBar,
      domesticTop5: domesticTop5.map(formatIssueCard),
      globalTop5: globalTop5.map(formatIssueCard),
      issueThemeLinks,
      strongThemeRankings,
      disclaimer: {
        text: '본 서비스에서 제공하는 모든 정보·분석·지표는 특정 종목 추천이 아니며, 모든 투자 판단과 책임은 본인에게 있습니다. 뉴스 이슈는 저작권 보호를 위해 기사 원문 전문을 저장·노출하지 않으며 핵심 사실 요약만 제공합니다.',
        updatedAtKst: kstNow.formattedKst
      }
    };

    const ttlMs = dateMode === 'yesterday' ? 30 * 60_000 : slotInfo.ttlMs;
    engineCache.set(cacheKey, { data: payload, expiresAt: Date.now() + ttlMs });
    if (dateMode === 'today') {
      writeSnapshotStore(kstNow.dateStr, payload);
    }

    return payload;
  })();

  inFlightRequests.set(cacheKey, job);
  try {
    return await job;
  } finally {
    inFlightRequests.delete(cacheKey);
  }
}
