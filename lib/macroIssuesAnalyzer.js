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
  fetchMarketNews,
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
    id: 'semi_ai',
    label: '반도체·HBM·AI',
    tags: ['반도체', 'HBM', 'AI'],
    keywords: ['반도체', 'hbm', '엔비디아', 'nvidia', '하이닉스', '삼성전자', '필라델피아', '파운드리', 'tsmc', '마이크론', '브로드컴', 'amd', '소부장', 'ai칩', '데이터센터', 'ai서버', '낸드', '디램', 'dram', 'cxl', '유리기판', '온디바이스'],
    themeKeywords: ['반도체', 'HBM', 'AI', '온디바이스', 'CXL', '유리기판', '시스템반도체', '소부장']
  },
  {
    id: 'power_nuclear',
    label: '전력기기·원전',
    tags: ['전력기기', '원전·SMR', '전선'],
    keywords: ['전력기기', '변압기', '전선', '원전', '원자력', 'smr', '소형모듈원전', '체코원전', '한수원', '두산에너빌리티', '효성중공업', 'hd현대일렉트릭', '전력망', '초고압', '전력수요'],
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
    keywords: ['현대차', '기아', '자동차', '완성차', '로봇', '휴머노이드', '레인보우로보틱스', '두산로보틱스', '자율주행', '로보택시', '모빌리티', '차량용'],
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
    keywords: ['유가', 'wti', '브렌트', '원유', 'opec', '정유', '석유', '가스', '중동', '이란', '이스라엘', '호르무즈', '정제마진', '에너지', 's-oil', 'sk이노베이션'],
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
    keywords: ['관세', '트럼프', '무역전쟁', '보복관세', '미중', '수출', '무역수지', '환율', '원달러', '원/달러', '달러인덱스', '강달러', '원화약세', '외국인 순매수', '외국인 매도', '수급'],
    themeKeywords: ['자동차 대표주', '조선', '반도체 대표주', '화장품', '철강 주요종목']
  },
  {
    id: 'software_platform',
    label: 'AI소프트웨어·기술주·플랫폼',
    tags: ['AI 소프트웨어', '기술주·나스닥', '플랫폼'],
    keywords: ['소프트웨어', '클라우드', '네이버', '카카오', '오픈ai', '챗gpt', '구글', '마이크로소프트', '메타', '애플', '팔란티어', 'ai에이전트', '보안', '사이버보안', '스테이블코인', '가상자산', '비트코인', '핀테크', '나스닥', '기술주', '빅테크', '데드크로스'],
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
  'wti', '국제유가', '브렌트', 'opec', '글로벌', 'cpi', 'pce', '비농업', '고용보고서', '비트코인'
];

const DOMESTIC_SIGNALS = [
  '코스피', '코스닥', '국내증시', '한국증시', '한국은행', '금통위', '이창용', '금융위', '금감원', '기재부',
  '상법', '밸류업', '공매도', '삼성전자', 'sk하이닉스', '하이닉스', '현대차', '기아', 'lg에너지',
  '네이버', '카카오', '셀트리온', '삼성바이오', '알테오젠', '한화에어로', '두산에너빌', '포스코',
  '한화오션', '에코프로', '고려아연', '삼양식품', '외국인', '기관', '개인투자자', '동학개미',
  '원/달러', '원달러', '수출', '관세청', '국고채', '여의도', '증권가', '특징주', '상한가', '장중', '장마감', '프리마켓', '넥스트레이드'
];

const POSITIVE_WORDS = [
  '급등', '강세', '상승', '돌파', '최고치', '신고가', '사상최대', '호실적', '어닝서프라이즈', '서프라이즈',
  '수주', '계약', '승인', '허가', '기대감', '인하 기대', '완화', '부양책', '훈풍', '반등', '회복',
  '순매수', '매수세', '흑자전환', '성장', '확대', '호황', '랠리', '불기둥', '상향', '긍정', '수혜', '폭증', '최대 실적'
];

const NEGATIVE_WORDS = [
  '급락', '약세', '하락', '추락', '폭락', '충격', '우려', '리스크', '경고', '관세 폭탄', '보복관세',
  '제재', '규제', '인상 우려', '고금리', '인플레', '물가 부담', '적자', '어닝쇼크', '쇼크', '부진', '둔화',
  '순매도', '매도세', '이탈', '하향', '위축', '갈등', '전쟁', '긴장', '파업', '유상증자', '하회', '축소',
  '침체', '변동성 확대', '최저', '신저가', '반토막', '급감', '부담', '압력', '경계감', '숨고르기', '밀려'
];

const IMPACT_BOOST_WORDS = [
  '연준', 'fomc', '금리', '관세', '트럼프', '엔비디아', '반도체', 'hbm', '코스피', '코스닥', '외국인',
  '환율', '국채금리', '유가', 'cpi', 'pce', '고용', '실적', '수주', '밸류업', '상법', '공매도',
  '삼성전자', '하이닉스', '테슬라', '원전', '방산', '조선', '바이오', '2차전지', '중국', '부양책'
];

const STOPWORDS = new Set([
  '오늘', '어제', '내일', '이번', '최근', '전망', '분석', '속보', '특징주', '단독', '종합', '마감',
  '개장', '장중', '관련', '영향', '가능성', '예상', '시장', '증시', '주가', '종목', '투자', '국내',
  '해외', '미국', '한국', '글로벌', '대한', '위해', '통해', '따른', '대비', '기준', '이후', '가운데',
  '일제히', '줄줄이', '눈길', '주목', '관심', '이유', '배경', '진짜', '다시', '계속', '결국', '여파',
  '개발', '수혜', '주요', '대표', '최초', '국내외', '확대', '축소', '상승', '하락', '강세', '약세',
  '기자', '뉴스', '경제', '매일경제', '한국경제', '서울경제', '머니투데이', '이데일리', '파이낸셜뉴스',
  '연합뉴스', '연합인포맥스', '조선비즈', '아시아경제', '헤럴드경제', '뉴시스', '뉴스1', '비즈워치', '인포스탁데일리'
]);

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
  t = t.replace(/\s+-\s+[^-]{2,26}$/, '');
  // Remove bracket tags like [속보], [특징주], [뉴욕마감], (종합)
  t = t.replace(/^\s*(?:\[[^\]]{1,18}\]|\([^)]{1,14}\)|【[^】]{1,18}】)\s*/g, '');
  t = t.replace(/\s*(?:\[[^\]]{1,12}\]|\((?:종합|상보|1보|2보|속보|특징주)\))\s*$/g, '');
  // Remove quote wrappers and normalize spaces
  t = t.replace(/[“”]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
  return t;
}

function parseGoogleNewsRss(xml, feedTag) {
  const items = [];
  const itemMatches = String(xml || '').match(/<item>[\s\S]*?<\/item>/gi) || [];
  for (const block of itemMatches) {
    const titleRaw = block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
    const pubDateRaw = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
    const sourceRaw = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';
    const title = cleanHeadline(titleRaw);
    if (!title || title.length < 8) continue;
    const publishedMs = pubDateRaw ? Date.parse(pubDateRaw) : Date.now();
    items.push({
      title,
      office: decodeXmlEntities(sourceRaw) || '주요 경제지',
      publishedAt: Number.isFinite(publishedMs) ? publishedMs : Date.now(),
      feedTag
    });
  }
  return items;
}

async function fetchGoogleNewsQuery(query, feedTag) {
  try {
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ko&gl=KR&ceid=KR:ko`;
    const res = await fetch(url, { headers: RSS_HEADERS, signal: AbortSignal.timeout(7500) });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseGoogleNewsRss(xml, feedTag).slice(0, 45);
  } catch {
    return [];
  }
}

async function fetchNaverMainNewsMultiPage() {
  const fetchPage = async (page) => {
    try {
      const url = `https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=25&page=${page}`;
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
        return {
          title: cleanHeadline(n.tit || ''),
          office: n.ohnm || '네이버 증권',
          publishedAt,
          feedTag: 'naver_main'
        };
      }).filter((x) => x.title && x.title.length >= 8);
    } catch {
      return [];
    }
  };

  const [p1, p2] = await Promise.all([fetchPage(1), fetchPage(2)]);
  if (p1.length === 0 && p2.length === 0) {
    // Fallback to existing shared fetcher
    const fallback = await fetchMarketNews().catch(() => []);
    return fallback.map((n) => ({
      title: cleanHeadline(n.title || ''),
      office: n.office || '네이버 증권',
      publishedAt: Date.now(),
      feedTag: 'naver_main'
    })).filter((x) => x.title);
  }
  return [...p1, ...p2];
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
  let globalScore = item.feedTag === 'gnews_global' ? 1.5 : 0;
  let domesticScore = item.feedTag === 'gnews_domestic' ? 1.5 : (item.feedTag === 'naver_main' ? 0.5 : 0);

  for (const kw of GLOBAL_SIGNALS) {
    if (lower.includes(kw)) globalScore += 2;
  }
  for (const kw of DOMESTIC_SIGNALS) {
    if (lower.includes(kw)) domesticScore += 2;
  }

  // Explicitly global markers (Wall Street / Fed / Trump / Nvidia / US CPI) dominate unless clearly about KRX domestic index
  if (/(뉴욕증시|월가|연준|fomc|파월|트럼프|미 국채|미 증시|필라델피아|나스닥|s&p|엔비디아|테슬라|boj|ecb|opec|브렌트|wti)/.test(lower) && !/(코스피|코스닥|한국은행|금통위|삼성전자|현대차|기아)/.test(lower)) {
    return 'global';
  }
  if (/(코스피|코스닥|한국은행|금통위|국내증시|한국증시|상법|밸류업|삼성전자|하이닉스|현대차|기아|알테오젠|에코프로|한화에어로|특징주)/.test(lower) && globalScore <= domesticScore + 1) {
    return 'domestic';
  }

  return globalScore > domesticScore ? 'global' : 'domestic';
}

function analyzeHeadlineSentiment(repTitle, allTitles, primaryTopicId) {
  const scoreText = (text, weight = 1) => {
    const lower = String(text || '').toLowerCase();
    let pos = 0;
    let neg = 0;
    for (const w of POSITIVE_WORDS) {
      if (lower.includes(w.toLowerCase())) pos += weight;
    }
    for (const w of NEGATIVE_WORDS) {
      if (lower.includes(w.toLowerCase())) neg += weight;
    }
    // Macro inversion: rising FX (원/달러 상승), rising bond yields/inflation/tariff pressures are headwinds for equities
    if (/(환율|원·달러|원달러|국채금리|물가|인플레|관세)/.test(lower)) {
      if (/(상승|급등|압력|재점화|돌파|고점)/.test(lower)) {
        neg += weight * 2.2;
        pos = Math.max(0, pos - weight);
      }
      if (/(하락|안정|완화|둔화|진정)/.test(lower) && !/(증시 하락|뉴욕증시 하락|주가 하락)/.test(lower)) {
        pos += weight * 1.5;
      }
    }
    return { pos, neg };
  };

  // Representative headline carries 3x weight so badge never contradicts displayed title
  const repScore = scoreText(repTitle, 3);
  const restScore = scoreText(allTitles.filter((t) => t !== repTitle).join(' '), 0.6);
  let pos = repScore.pos + restScore.pos;
  let neg = repScore.neg + restScore.neg;

  if (primaryTopicId === 'tariff_trade_fx' && /(압력|우려|공방|관세|약세)/.test(repTitle)) {
    neg += 1.5;
  }
  return { pos, neg, repPos: repScore.pos, repNeg: repScore.neg };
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
    // Fallback to 16h~72h ago window
    const wide = allNews.filter((n) => n.publishedAt <= nowMs - 14 * 3600_000 && n.publishedAt >= nowMs - 76 * 3600_000);
    return wide.length >= 15 ? wide : allNews;
  }

  const recent = allNews.filter((n) => n.publishedAt >= nowMs - 34 * 3600_000);
  return recent.length >= 25 ? recent : allNews;
}

function clusterRegionNews(items, region, themeIndex, dateMode) {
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
      topics: detectTopics(it.title)
    });
  }

  // Sort newest first so cluster representatives are timely
  unique.sort((a, b) => b.publishedAt - a.publishedAt);

  const clusters = [];
  for (const art of unique) {
    const artPrimaryTopic = art.topics[0]?.topic?.id || null;
    let matchedCluster = null;
    let bestSim = 0;

    for (const cl of clusters) {
      // Never chain-merge two articles with clearly different primary topics
      if (artPrimaryTopic && cl.primaryTopicId && artPrimaryTopic !== cl.primaryTopicId) {
        continue;
      }
      const sim = jaccardSimilarity(art.tokens, cl.seedTokens);
      const shared = countSharedTokens(art.tokens, cl.seedTokens);
      const sameTopic = Boolean(artPrimaryTopic && cl.primaryTopicId === artPrimaryTopic);
      const isMatch = sim >= 0.34 || shared >= 3 || (sameTopic && shared >= 2 && sim >= 0.22);
      if (isMatch && sim + (sameTopic ? 0.1 : 0) > bestSim) {
        bestSim = sim + (sameTopic ? 0.1 : 0);
        matchedCluster = cl;
      }
    }

    if (matchedCluster) {
      matchedCluster.articles.push(art);
      matchedCluster.offices.add(art.office);
      if (art.publishedAt > matchedCluster.latestAt) matchedCluster.latestAt = art.publishedAt;
      if (!matchedCluster.primaryTopicId && artPrimaryTopic) {
        matchedCluster.primaryTopicId = artPrimaryTopic;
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
        topicScores
      });
    }
  }

  // Score each cluster by duplicate volume + market impact keywords + live theme move + recency
  const nowMs = Date.now();
  const scored = clusters.map((cl) => {
    const titles = cl.articles.map((a) => a.title);
    const joinedLower = titles.join(' ').toLowerCase();

    // Pick cleanest mid-length headline that matches the cluster's primary topic
    const repArticle = [...cl.articles].sort((a, b) => {
      const scoreTitle = (art) => {
        const s = art.title;
        let sc = 0;
        if (s.length >= 18 && s.length <= 46) sc += 5;
        if (!/[?!]{2}|충격|대박|미쳤다/.test(s)) sc += 3;
        if (art.feedTag === 'naver_main') sc += 2;
        if (cl.primaryTopicId && art.topics[0]?.topic?.id === cl.primaryTopicId) sc += 6;
        return sc;
      };
      return scoreTitle(b) - scoreTitle(a) || b.publishedAt - a.publishedAt;
    })[0];

    // Dominant topic: prioritize representative article's detected topic to guarantee title-topic coherence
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
      if (joinedLower.includes(kw)) kwBoost += 2.2;
    }

    // Match best live theme using representative tokens & primary topic
    const matchedTheme = findBestThemeForTopic(primaryTopic, secondaryTopic, repArticle.tokens, themeIndex);
    const themeMoveAbs = matchedTheme ? Math.abs(matchedTheme.changeRate ?? 0) : 0;

    // Duplicate volume weight (unique media coverage count)
    const coverageCount = cl.articles.length;
    const mediaBreadth = cl.offices.size;
    const ageHours = Math.max(0, (nowMs - cl.latestAt) / 3600_000);
    const recencyScore = dateMode === 'yesterday'
      ? Math.max(0, 8 - Math.abs(ageHours - 28) * 0.25)
      : Math.max(0, 10 - ageHours * 0.35);

    const impactScore =
      Math.min(28, coverageCount * 6.5 + mediaBreadth * 2.5) +
      Math.min(18, kwBoost) +
      Math.min(12, themeMoveAbs * 2.5) +
      recencyScore +
      (primaryTopic ? 5 : 0);

    // Determine sentiment: representative headline dominates, supplemented by theme direction
    const { pos, neg, repPos, repNeg } = analyzeHeadlineSentiment(repArticle.title, titles, primaryTopic?.id);
    const themeRate = matchedTheme?.changeRate ?? 0;
    let netTone = pos - neg;
    if (repPos === 0 && repNeg === 0) {
      if (themeRate >= 1.2) netTone += 1.5;
      else if (themeRate <= -1.2) netTone -= 1.5;
    }

    let sentiment = '혼조';
    let sentimentCode = 'mixed';
    if (repNeg > repPos && repNeg >= 3) {
      sentiment = '악재';
      sentimentCode = 'negative';
    } else if (repPos > repNeg && repPos >= 3 && neg <= pos) {
      sentiment = '호재';
      sentimentCode = 'positive';
    } else if (netTone >= 1.5) {
      sentiment = '호재';
      sentimentCode = 'positive';
    } else if (netTone <= -1.5) {
      sentiment = '악재';
      sentimentCode = 'negative';
    } else if (repPos > 0 && repNeg > 0) {
      sentiment = '혼조';
      sentimentCode = 'mixed';
    } else if (themeRate >= 2.0 && repNeg === 0) {
      sentiment = '호재';
      sentimentCode = 'positive';
    } else if (themeRate <= -2.0 && repPos === 0) {
      sentiment = '악재';
      sentimentCode = 'negative';
    }

    // Build copyright-safe factual title & 1-2 sentence market impact summary
    const compactTitle = buildFactualOneLineTitle(repArticle.title);
    const tags = buildSectorTags(primaryTopic, secondaryTopic, matchedTheme);
    const impactSummary = buildImpactSummary({
      region,
      primaryTopic,
      coverageCount,
      sentiment,
      matchedTheme,
      dateMode
    });

    return {
      region,
      title: compactTitle,
      impactSummary,
      sentiment,
      sentimentCode,
      tags,
      articleCount: coverageCount,
      mediaCount: mediaBreadth,
      latestAtKst: getKstParts(new Date(cl.latestAt)).formattedKst,
      impactScore: Number(impactScore.toFixed(1)),
      primaryTopicId: primaryTopic?.id || 'general',
      primaryTopicLabel: primaryTopic?.label || (region === 'global' ? '글로벌 매크로' : '국내 증시 수급'),
      repTokens: repArticle.tokens,
      primaryTopicObj: primaryTopic,
      secondaryTopicObj: secondaryTopic,
      matchedTheme
    };
  });

  scored.sort((a, b) => b.impactScore - a.impactScore);

  // Enforce topic diversity so TOP 5 isn't 5 identical semiconductor headlines
  const selected = [];
  const topicUsage = new Map();
  for (const item of scored) {
    if (selected.length >= 5) break;
    const tKey = item.primaryTopicId;
    const used = topicUsage.get(tKey) || 0;
    if (tKey !== 'general' && used >= 2) continue;
    selected.push(item);
    topicUsage.set(tKey, used + 1);
  }
  // Fill up to 5 if strict diversity left fewer than 5
  for (const item of scored) {
    if (selected.length >= 5) break;
    if (!selected.includes(item)) selected.push(item);
  }

  return selected;
}

function buildFactualOneLineTitle(rawTitle) {
  let clean = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  // Remove sensational exclamation tails
  clean = clean.replace(/[!…]+$/g, '').trim();
  if (clean.length > 52) {
    clean = `${clean.slice(0, 50).trim()}…`;
  }
  return clean;
}

function buildSectorTags(primaryTopic, secondaryTopic, matchedTheme) {
  const set = new Set();
  if (matchedTheme?.name) set.add(matchedTheme.name);
  for (const tag of primaryTopic?.tags || []) set.add(tag);
  for (const tag of (secondaryTopic?.tags || []).slice(0, 1)) set.add(tag);
  if (set.size === 0) set.add('시장 전반');
  return [...set].slice(0, 3);
}

function buildImpactSummary({ region, primaryTopic, coverageCount, sentiment, matchedTheme, dateMode }) {
  const timeWord = dateMode === 'yesterday' ? '전일 장에서' : '오늘 장에서';
  const scopeWord = region === 'global' ? '해외발 핵심 변수로' : '국내 증시 핵심 이슈로';
  const topicName = primaryTopic?.label || (region === 'global' ? '글로벌 거시·증시' : '국내 업종·수급');
  const dupNote = coverageCount >= 2 ? `(관련 보도 ${coverageCount}건 통합)` : '';

  let directionPhrase = '업종별 종목 차별화와 변동성 장세를 유도하고 있습니다.';
  if (sentiment === '호재') {
    directionPhrase = '관련 업종의 투자심리 개선과 매수세 유입 요인으로 작용하고 있습니다.';
  } else if (sentiment === '악재') {
    directionPhrase = '비용·밸류에이션 부담과 외국인·기관 차익실현 경계감을 자극하고 있습니다.';
  }

  const s1 = `${topicName} 이슈가 ${scopeWord} 부각되며${dupNote ? ` ${dupNote}` : ''} ${directionPhrase}`;

  if (matchedTheme?.name && matchedTheme.changeRate !== null && matchedTheme.changeRate !== undefined) {
    const r = Number(matchedTheme.changeRate);
    const rText = `${r > 0 ? '+' : ''}${r.toFixed(2)}%`;
    const tone = r >= 1 ? '강세' : r <= -1 ? '약세' : '보합권';
    const s2 = `${timeWord} 연관 테마인 '${matchedTheme.name}'이 평균 ${rText} ${tone} 흐름을 보이며 관련 대표주로 수급이 집중되었습니다.`;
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
      { id: 'SOX', topic: DOMAIN_TOPICS[0], label: '필라델피아 반도체(SOX) 등락에 따른 국내 반도체 수급 연동' },
      { id: 'US10Y', topic: DOMAIN_TOPICS[9], label: '미국 10년물 국채금리 변동과 글로벌 성장주 밸류에이션 점검' },
      { id: 'NASDAQ', topic: DOMAIN_TOPICS[11], label: '나스닥·미국 빅테크 흐름에 따른 국내 AI·IT 투자심리 변화' },
      { id: 'WTI', topic: DOMAIN_TOPICS[8], label: '국제 유가(WTI) 변동성과 정유·에너지·운송 업종 원가 영향' },
      { id: 'USDKRW', topic: DOMAIN_TOPICS[10], label: '원/달러 환율 흐름과 수출주·외국인 자금 유출입 방향성' }
    ];
    for (const p of presets) {
      if (fallbacks.length >= needed) break;
      const m = byId.get(p.id);
      const rate = m?.changeRate ?? 0;
      const isRateInverse = p.id === 'US10Y' || p.id === 'USDKRW';
      const positiveMove = isRateInverse ? rate < -0.15 : rate > 0.3;
      const negativeMove = isRateInverse ? rate > 0.15 : rate < -0.3;
      const sentiment = positiveMove ? '호재' : negativeMove ? '악재' : '혼조';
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
        articleCount: 1,
        mediaCount: 1,
        latestAtKst: getKstParts().formattedKst,
        impactScore: 10,
        primaryTopicId: p.topic.id,
        primaryTopicLabel: p.topic.label,
        matchedTheme
      });
    }
  } else {
    const topThemes = [...themes]
      .sort((a, b) => Math.abs(b.changeRate ?? 0) - Math.abs(a.changeRate ?? 0))
      .slice(0, 8);
    for (const th of topThemes) {
      if (fallbacks.length >= needed) break;
      const r = th.changeRate ?? 0;
      const sentiment = r >= 0.8 ? '호재' : r <= -0.8 ? '악재' : '혼조';
      const sentimentCode = r >= 0.8 ? 'positive' : r <= -0.8 ? 'negative' : 'mixed';
      fallbacks.push({
        region: 'domestic',
        title: `국내 '${th.name}' 테마 ${r >= 0 ? '강세' : '약세'} (${r > 0 ? '+' : ''}${r.toFixed(2)}%) 수급 집중`,
        impactSummary: `당일 국내 증시에서 '${th.name}' 테마가 평균 ${r > 0 ? '+' : ''}${r.toFixed(2)}% 움직이며 상승 ${th.riseCount ?? 0}종목·하락 ${th.fallCount ?? 0}종목으로 뚜렷한 반응을 보였습니다.`,
        sentiment,
        sentimentCode,
        tags: [th.name, '국내 주도주'],
        articleCount: 1,
        mediaCount: 1,
        latestAtKst: getKstParts().formattedKst,
        impactScore: 10,
        primaryTopicId: 'general',
        primaryTopicLabel: th.name,
        matchedTheme: th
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
    // Only use non-generic headline tokens for theme name overlap
    for (const tk of tokenSet || []) {
      if (tk.length >= 3 && !STOPWORDS.has(tk) && nameLower.includes(tk)) score += 3;
    }

    if (score > 0) {
      const moveBonus = Math.min(7, Math.abs(th.changeRate ?? 0) * 1.4);
      const dupPenalty = excludeThemeNos.has(String(th.no)) ? -10 : 0;
      candidates.push({ theme: th, score: score + moveBonus + dupPenalty });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  if (candidates.length > 0) return candidates[0].theme;

  // Fallback to strongest moving unused theme
  const unused = themes.filter((t) => !excludeThemeNos.has(String(t.no)));
  const pool = unused.length ? unused : themes;
  return [...pool].sort((a, b) => Math.abs(b.changeRate ?? 0) - Math.abs(a.changeRate ?? 0))[0] || null;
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
      const valScore = Math.log10(Math.max(1, val) + 1) * 8;
      if (sentimentCode === 'positive') {
        return (rate > 0 ? rate * 2.2 : rate * 0.5) + valScore;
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
    // 1. Fetch macro comparison, ALL live themes (up to 300), rankings, and domestic/global news in parallel
    const [
      macroBar,
      themes,
      rankings,
      naverNews,
      gnewsDom1,
      gnewsDom2,
      gnewsGlo1,
      gnewsGlo2
    ] = await Promise.all([
      fetchMacroComparisonBar(dateMode),
      fetchFullNaverThemes(),
      fetchDomesticRankings().catch(() => ({ topValue: [], topRise: [] })),
      fetchNaverMainNewsMultiPage(),
      fetchGoogleNewsQuery('코스피 OR 코스닥 OR 한국은행 OR 외국인 순매수 OR 반도체 OR 방산 OR 조선 when:3d', 'gnews_domestic'),
      fetchGoogleNewsQuery('국내증시 OR 특징주 OR 밸류업 OR 2차전지 OR 바이오 OR 원전 OR 전력기기 when:3d', 'gnews_domestic'),
      fetchGoogleNewsQuery('미국 증시 OR 나스닥 OR S&P500 OR 연준 OR FOMC OR 국채금리 OR 달러 when:3d', 'gnews_global'),
      fetchGoogleNewsQuery('엔비디아 OR 필라델피아 반도체 OR 테슬라 OR 트럼프 관세 OR WTI 유가 OR 중국 부양책 when:3d', 'gnews_global')
    ]);

    const allNews = [...naverNews, ...gnewsDom1, ...gnewsDom2, ...gnewsGlo1, ...gnewsGlo2];
    const windowedNews = filterNewsByDateMode(allNews, dateMode);

    const domesticPool = [];
    const globalPool = [];
    for (const item of windowedNews) {
      const region = classifyRegion(item);
      if (region === 'global') globalPool.push(item);
      else domesticPool.push(item);
    }

    let domesticTop5 = clusterRegionNews(domesticPool, 'domestic', themes, dateMode);
    let globalTop5 = clusterRegionNews(globalPool, 'global', themes, dateMode);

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

    // 2. Diversify matched themes across TOP 10 so each row shows distinct relevant moving themes where possible
    const allTop10 = [...domesticTop5, ...globalTop5];
    const usedThemeNos = new Set();
    for (const iss of allTop10) {
      if (iss.matchedTheme?.no && usedThemeNos.has(String(iss.matchedTheme.no))) {
        const alt = findBestThemeForTopic(iss.primaryTopicObj, iss.secondaryTopicObj, iss.repTokens, themes, usedThemeNos);
        if (alt) {
          iss.matchedTheme = alt;
          iss.tags = buildSectorTags(iss.primaryTopicObj, iss.secondaryTopicObj, alt);
          iss.impactSummary = buildImpactSummary({
            region: iss.region,
            primaryTopic: iss.primaryTopicObj,
            coverageCount: iss.articleCount,
            sentiment: iss.sentiment,
            matchedTheme: alt,
            dateMode
          });
        }
      }
      if (iss.matchedTheme?.no) usedThemeNos.add(String(iss.matchedTheme.no));
    }

    const uniqueThemeNos = new Set();
    for (const iss of allTop10) {
      if (iss.matchedTheme?.no) uniqueThemeNos.add(String(iss.matchedTheme.no));
    }

    // Fetch live stocks for each matched theme in parallel (limit page1 for speed)
    const themeStocksMap = new Map();
    await Promise.all(
      [...uniqueThemeNos].map(async (themeNo) => {
        try {
          const stocks = await fetchThemeStocks(themeNo, false);
          themeStocksMap.set(themeNo, stocks);
        } catch {
          themeStocksMap.set(themeNo, []);
        }
      })
    );

    const fallbackStockPool = [
      ...(rankings.tradingValueTop || []),
      ...(rankings.rising || []),
      ...(rankings.falling || [])
    ].filter((s) => s && s.code && !isEtfOrEtn(s));

    // Build [Issue -> Moving Theme -> Representative Stocks (3~5)] link table
    const issueThemeLinks = allTop10.map((iss) => {
      const th = iss.matchedTheme;
      const rawStocks = th?.no ? (themeStocksMap.get(String(th.no)) || []) : [];
      const repStocks = selectRepresentativeStocks(rawStocks, iss.sentimentCode, fallbackStockPool);

      // Enrich issue summary with top representative stock names if helpful
      return {
        issueId: iss.id,
        region: iss.region,
        regionLabel: iss.regionLabel,
        rank: iss.rank,
        issueTitle: iss.title,
        sentiment: iss.sentiment,
        sentimentCode: iss.sentimentCode,
        tags: iss.tags,
        themeNo: th?.no || null,
        themeName: th?.name || iss.primaryTopicLabel,
        themeAvgChangeRate: th?.changeRate !== null && th?.changeRate !== undefined ? Number(Number(th.changeRate).toFixed(2)) : 0,
        themeRiseCount: th?.riseCount ?? 0,
        themeFallCount: th?.fallCount ?? 0,
        themeTotalCount: th?.totalCount ?? repStocks.length,
        themeSourceUrl: th?.sourceUrl || 'https://m.stock.naver.com/domestic/theme',
        stocks: repStocks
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
        articleCount: iss.articleCount,
        mediaCount: iss.mediaCount,
        latestAtKst: iss.latestAtKst,
        impactScore: iss.impactScore,
        linkedThemeName: link?.themeName || null,
        linkedThemeRate: link?.themeAvgChangeRate ?? null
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
        collectedHeadlines: allNews.length,
        windowedHeadlines: windowedNews.length,
        domesticPoolCount: domesticPool.length,
        globalPoolCount: globalPool.length,
        activeThemeCount: themes.length
      },
      macroBar,
      domesticTop5: domesticTop5.map(formatIssueCard),
      globalTop5: globalTop5.map(formatIssueCard),
      issueThemeLinks,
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
