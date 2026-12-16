// K-STOCK MASTER — Live External Site Connectors
// Integrated Sources: Naver Stock, Daum Finance, Yahoo Finance, KRX Main Portal (www.krx.co.kr), KRX KIND, OpenDART, KOSIS, MODS (국가데이터처)

import fs from 'node:fs';
import path from 'node:path';

const NAVER_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8'
};

const DAUM_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Referer': 'https://finance.daum.net/',
  'Accept': 'application/json, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9'
};

const YAHOO_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json'
};

const KOSIS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  'Referer': 'https://kosis.kr/index/index.do'
};

const MODS_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'text/html, application/xhtml+xml, application/xml;q=0.9, */*;q=0.8',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  'Referer': 'https://mods.go.kr/index.es?sid=a1'
};

const KRX_MAIN_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  'Accept': 'application/json, text/html, text/plain, */*',
  'Accept-Language': 'ko-KR,ko;q=0.9,en;q=0.8',
  'Referer': 'https://www.krx.co.kr/main/main.jsp'
};

// Simple in-memory TTL cache + in-flight request deduplication
const cache = new Map();
const inFlight = new Map();

export const sourceHealth = {
  naver: { name: '네이버 증권 (stock.naver.com)', url: 'https://stock.naver.com/', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  nxt: { name: '넥스트레이드 NXT (08:00~20:00 프리·애프터)', url: 'https://stock.naver.com/market/stock/kr', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  daum: { name: '다음 금융 (finance.daum.net)', url: 'https://finance.daum.net/', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  yahoo: { name: 'Yahoo Finance (해외·선물·원자재)', url: 'https://finance.yahoo.com/', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  krxMain: { name: '한국거래소 KRX (www.krx.co.kr)', url: 'https://www.krx.co.kr/main/main.jsp', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  kind: { name: 'KRX KIND (기업공시채널)', url: 'https://kind.krx.co.kr/', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  kosis: { name: 'KOSIS 국가통계포털 (수출·무역·경기)', url: 'https://kosis.kr/index/index.do', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  mods: { name: '국가데이터처 MODS (산업활동·보도자료)', url: 'https://mods.go.kr/index.es?sid=a1', status: 'unknown', lastOk: null, lastError: null, latencyMs: null },
  dart: { name: '금융감독원 OpenDART', url: 'https://opendart.fss.or.kr/', status: 'standby', lastOk: null, lastError: 'API 키 미설정 (선택사항)', latencyMs: null }
};

export function getKstMarketSession(date = new Date()) {
  const kstStr = date.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // YYYY-MM-DD HH:mm:ss
  const [datePart, timePart] = kstStr.split(' ');
  const [y, m, d] = datePart.split('-').map(Number);
  const [hh, mm] = timePart.split(':').map(Number);
  // Determine weekday reliably in KST
  const kstDow = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun, 6=Sat
  const isWeekend = kstDow === 0 || kstDow === 6;
  const hhmm = hh * 100 + mm;

  let session = 'CLOSED';
  let label = '장 마감 (최근 거래일 기준)';
  let shortLabel = '장 마감';
  let isNxtActive = false;

  if (!isWeekend) {
    if (hhmm >= 800 && hhmm < 850) {
      session = 'PRE_MARKET';
      label = '🌅 NXT 프리마켓 실시간 개장 (08:00~08:50)';
      shortLabel = 'NXT 프리마켓';
      isNxtActive = true;
    } else if (hhmm >= 850 && hhmm < 900) {
      session = 'PRE_AUCTION';
      label = '🌅 NXT 프리마켓 마감 · KRX 동시호가 (08:50~09:00)';
      shortLabel = '동시호가 대기';
      isNxtActive = true;
    } else if (hhmm >= 900 && hhmm < 1530) {
      session = 'REGULAR';
      label = '📈 KRX · NXT 정규장 실시간 거래 중 (09:00~15:30)';
      shortLabel = '정규장 개장';
      isNxtActive = false;
    } else if (hhmm >= 1530 && hhmm <= 2000) {
      session = 'AFTER_MARKET';
      label = '🌙 NXT 애프터마켓 실시간 개장 (15:30~20:00)';
      shortLabel = 'NXT 애프터마켓';
      isNxtActive = true;
    }
  }

  return {
    datePart,
    dateCompact: datePart.replace(/-/g, ''),
    timePart,
    hhmm,
    isWeekend,
    session,
    label,
    shortLabel,
    isNxtActive,
    isPreMarket: session === 'PRE_MARKET' || session === 'PRE_AUCTION',
    isAfterMarket: session === 'AFTER_MARKET',
    isRegular: session === 'REGULAR',
    kstFull: `${datePart} ${timePart} KST`
  };
}

function recordHealth(key, ok, latencyMs, errMsg = null) {
  const entry = sourceHealth[key];
  if (!entry) return;
  entry.latencyMs = latencyMs;
  if (ok) {
    entry.status = 'connected';
    entry.lastOk = new Date().toISOString();
    entry.lastError = null;
  } else {
    // Do not downgrade a source to 'error' if it succeeded within the last 60s
    // (e.g. a single preferred/special stock code 404 should not mark Daum Finance down)
    const recentOk = entry.lastOk && (Date.now() - Date.parse(entry.lastOk)) < 60_000;
    if (!recentOk) {
      entry.status = 'error';
      entry.lastError = errMsg;
    }
  }
}

async function fetchJsonCached(cacheKey, url, headers, ttlMs, sourceKey) {
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) {
    return hit.data;
  }
  if (inFlight.has(cacheKey)) {
    return inFlight.get(cacheKey);
  }
  const t0 = Date.now();
  const reqPromise = (async () => {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(9000) });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      recordHealth(sourceKey, true, Date.now() - t0);
      cache.set(cacheKey, { data, expiresAt: Date.now() + ttlMs });
      return data;
    } catch (err) {
      recordHealth(sourceKey, false, Date.now() - t0, err.message);
      // Stale fallback only if cached within the last 5 minutes
      if (hit && (Date.now() - hit.expiresAt) < 300_000) return hit.data;
      throw err;
    } finally {
      inFlight.delete(cacheKey);
    }
  })();
  inFlight.set(cacheKey, reqPromise);
  return reqPromise;
}

export function clearCache() {
  cache.clear();
  inFlight.clear();
}

export function parseNum(val) {
  if (val === null || val === undefined || val === '' || val === 'N/A') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const cleaned = String(val).replace(/,/g, '').replace(/%/g, '').replace(/\+/g, '').trim();
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

// ---------- Config (OpenDART & Optional KOSIS OpenAPI Key) ----------
const CONFIG_PATH = path.resolve(process.cwd(), 'data', 'config.json');

export function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const cfg = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      if (cfg.dartApiKey) {
        sourceHealth.dart.status = 'configured';
        sourceHealth.dart.lastError = null;
      }
      return { dartApiKey: '', kosisApiKey: '', autoRefreshSec: 30, scheduleEnabled: true, ...cfg };
    }
  } catch { /* ignore */ }
  return { dartApiKey: '', kosisApiKey: '', autoRefreshSec: 30, scheduleEnabled: true };
}

export function saveConfig(cfg) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  const merged = { ...loadConfig(), ...cfg };
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(merged, null, 2), 'utf-8');
  if (merged.dartApiKey) {
    sourceHealth.dart.status = 'configured';
    sourceHealth.dart.lastError = null;
  } else {
    sourceHealth.dart.status = 'standby';
    sourceHealth.dart.lastError = 'API 키 미설정 (선택사항)';
  }
  return merged;
}

// ---------- 1. Domestic Market Indices (Naver Stock) ----------
export async function fetchDomesticIndices() {
  const codes = [
    { code: 'KOSPI', label: '코스피 (KOSPI)' },
    { code: 'KOSDAQ', label: '코스닥 (KOSDAQ)' },
    { code: 'KPI200', label: '코스피 200' },
    { code: 'FUT', label: '코스피 200 선물/야간' }
  ];
  const results = await Promise.all(codes.map(async (item) => {
    try {
      const data = await fetchJsonCached(
        `naver:index:${item.code}`,
        `https://m.stock.naver.com/api/index/${item.code}/basic`,
        NAVER_HEADERS,
        15_000,
        'naver'
      );
      return {
        code: item.code,
        name: data.stockName || item.label,
        price: parseNum(data.closePrice),
        priceText: data.closePrice || '-',
        change: parseNum(data.compareToPreviousClosePrice),
        changeText: data.compareToPreviousClosePrice || '0',
        changeRate: parseNum(data.fluctuationsRatio),
        direction: data.compareToPreviousPrice?.name || 'UNCHANGED',
        marketStatus: data.marketStatus || 'UNKNOWN',
        delayTimeName: data.delayTimeName || (data.delayTime === 0 ? '실시간' : `${data.delayTime}분 지연`),
        timestamp: data.localTradedAt || null,
        source: '네이버 증권 (KRX)',
        sourceUrl: `https://m.stock.naver.com/domestic/index/${item.code}/total`
      };
    } catch (e) {
      return {
        code: item.code,
        name: item.label,
        price: null,
        priceText: '데이터 없음',
        change: null,
        changeRate: null,
        direction: 'UNKNOWN',
        marketStatus: 'ERROR',
        timestamp: null,
        source: '네이버 증권',
        sourceUrl: 'https://stock.naver.com/',
        error: e.message
      };
    }
  }));
  return results;
}

// ---------- 2. Global Markets, Futures, Rates, FX, Commodities (Yahoo + Naver + Daum) ----------
const GLOBAL_SYMBOLS = [
  // US Equities
  { id: 'DJI', yahoo: '^DJI', naver: '.DJI', category: 'us_index', name: '미국 다우존스', unit: 'pt', sectors: ['대형가치주', '금융', '산업재'] },
  { id: 'SP500', yahoo: '^GSPC', naver: '.INX', category: 'us_index', name: 'S&P 500', unit: 'pt', sectors: ['코스피 대형주', '글로벌 경기민감'] },
  { id: 'NASDAQ', yahoo: '^IXIC', naver: '.IXIC', category: 'us_index', name: '미국 나스닥', unit: 'pt', sectors: ['AI', '소프트웨어', '코스닥 성장주', '바이오'] },
  { id: 'SOX', yahoo: '^SOX', naver: '.SOX', category: 'us_index', name: '필라델피아 반도체 (SOX)', unit: 'pt', sectors: ['반도체·HBM', '소부장', '데이터센터'] },
  // Futures
  { id: 'NQ_F', yahoo: 'NQ=F', category: 'futures', name: '나스닥100 선물', unit: 'pt', sectors: ['국내 장전 갭상승/하락', 'AI·반도체'] },
  { id: 'ES_F', yahoo: 'ES=F', category: 'futures', name: 'S&P500 선물', unit: 'pt', sectors: ['코스피 시가 방향성'] },
  // Macro / FX
  { id: 'DXY', yahoo: 'DX-Y.NYB', category: 'macro', name: '달러인덱스 (DXY)', unit: 'pt', sectors: ['외국인 수급', '신흥국 자금흐름'] },
  { id: 'USDKRW', yahoo: 'KRW=X', naverFx: 'FX_USDKRW', category: 'macro', name: '원/달러 환율', unit: '원', sectors: ['자동차·조선 수출주', '외국인 수급', '항공·유틸리티'] },
  // Asia
  { id: 'N225', yahoo: '^N225', naver: '.N225', category: 'asia', name: '일본 닛케이 225', unit: 'pt', sectors: ['아시아 증시 동조화', '반도체·자동차'] },
  { id: 'SSEC', yahoo: '000001.SS', naver: '.SSEC', category: 'asia', name: '중국 상해종합', unit: 'pt', sectors: ['중국 소비·화장품·면세', '철강·화학', '2차전지'] },
  // Government Bond Yields (국채금리)
  { id: 'US10Y', yahoo: '^TNX', naverBond: 'IRR_TBOND10Y', category: 'bond', name: '미국 10년물 국채금리', unit: '%', sectors: ['성장주 밸류에이션', '바이오', '금융·은행'] },
  { id: 'US30Y', yahoo: '^TYX', category: 'bond', name: '미국 30년물 국채금리', unit: '%', sectors: ['장기 금리·인플레 기대', '보험·금융', '성장주'] },
  { id: 'US5Y', yahoo: '^FVX', category: 'bond', name: '미국 5년물 국채금리', unit: '%', sectors: ['중기 통화정책 기대', '기술주·성장주'] },
  { id: 'US3M', yahoo: '^IRX', category: 'bond', name: '미국 3개월 국채금리', unit: '%', sectors: ['연준 기준금리 민감', '단기 자금시장'] },
  { id: 'KR3Y', yahoo: null, naverBond: 'IRR_GOVT03Y', category: 'bond', name: '한국 국고채 3년물 금리', unit: '%', sectors: ['한은 기준금리 기대', '은행·증권·건설'] },
  { id: 'KR10Y', yahoo: null, naverBond: 'IRR_GOVT10Y', category: 'bond', name: '한국 국고채 10년물 금리', unit: '%', sectors: ['국내 장기 금리', '바이오·성장주', '보험·금융'] },
  // Commodities
  { id: 'GOLD', yahoo: 'GC=F', category: 'commodity', name: '국제 금 (COMEX)', unit: 'USD/oz', sectors: ['금·귀금속', '안전자산 선호'] },
  { id: 'SILVER', yahoo: 'SI=F', category: 'commodity', name: '국제 은 (COMEX)', unit: 'USD/oz', sectors: ['귀금속', '태양광·산업소재'] },
  { id: 'WTI', yahoo: 'CL=F', category: 'commodity', name: 'WTI 원유', unit: 'USD/bbl', sectors: ['정유·에너지', '조선·해양플랜트', '항공·운송'] },
  { id: 'BRENT', yahoo: 'BZ=F', category: 'commodity', name: '브렌트유', unit: 'USD/bbl', sectors: ['정유·에너지', '인플레이션 압력'] },
  { id: 'COPPER', yahoo: 'HG=F', category: 'commodity', name: '국제 구리', unit: 'USD/lb', sectors: ['전력기기·전선', '경기선행지표', '비철금속'] }
];

async function fetchYahooSymbol(sym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`;
  const data = await fetchJsonCached(`yahoo:${sym}`, url, YAHOO_HEADERS, 30_000, 'yahoo');
  const result = data?.chart?.result?.[0];
  if (!result?.meta) throw new Error('Invalid Yahoo payload');
  const meta = result.meta;
  const closes = (result.indicators?.quote?.[0]?.close || []).filter((v) => typeof v === 'number');
  const price = meta.regularMarketPrice ?? closes[closes.length - 1] ?? null;
  const prevClose = meta.chartPreviousClose ?? meta.previousClose ?? (closes.length >= 2 ? closes[closes.length - 2] : null);
  const change = (price !== null && prevClose !== null) ? price - prevClose : null;
  const changeRate = (change !== null && prevClose) ? (change / prevClose) * 100 : null;
  const ts = meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null;
  return {
    price: price !== null ? Number(price.toFixed(2)) : null,
    prevClose: prevClose !== null ? Number(prevClose.toFixed(2)) : null,
    change: change !== null ? Number(change.toFixed(2)) : null,
    changeRate: changeRate !== null ? Number(changeRate.toFixed(2)) : null,
    timestamp: ts,
    exchange: meta.fullExchangeName || meta.exchangeName || 'Global',
    source: 'Yahoo Finance',
    sourceUrl: `https://finance.yahoo.com/quote/${encodeURIComponent(sym)}`
  };
}

async function fetchNaverFx(reutersCode) {
  const url = `https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=${reutersCode}`;
  const data = await fetchJsonCached(`naver:fx:${reutersCode}`, url, NAVER_HEADERS, 30_000, 'naver');
  const r = data?.result;
  if (!r) throw new Error('Invalid Naver FX payload');
  const price = parseNum(r.calcPrice || r.closePrice);
  const change = parseNum(r.fluctuations);
  const changeRate = parseNum(r.fluctuationsRatio);
  return {
    price,
    change,
    changeRate,
    timestamp: r.localTradedAt || null,
    exchange: r.stockExchangeType?.nameKor || '하나은행 고시',
    source: '네이버 증권 (시장지표)',
    sourceUrl: `https://m.stock.naver.com/marketindex/exchange/${reutersCode}`
  };
}

async function fetchNaverBond(marketindexCd) {
  const cacheKey = `naver:bond:${marketindexCd}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  // Try Naver mobile front-api first, then finance.naver.com HTML fallback
  const t0 = Date.now();
  try {
    const apiUrl = `https://m.stock.naver.com/front-api/marketIndex/productDetail?category=bond&reutersCode=${encodeURIComponent(marketindexCd)}`;
    const res = await fetch(apiUrl, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(7000) });
    if (res.ok) {
      const json = await res.json();
      const r = json?.result;
      const price = parseNum(r?.closePrice || r?.calcPrice);
      if (price !== null) {
        const change = parseNum(r?.fluctuations);
        const changeRate = parseNum(r?.fluctuationsRatio);
        const isFall = r?.fluctuationsType?.name === 'FALLING';
        const signedChg = change !== null ? (isFall ? -Math.abs(change) : change) : null;
        const signedRate = changeRate !== null ? (isFall ? -Math.abs(changeRate) : changeRate) : null;
        const payload = {
          price: Number(price.toFixed(3)),
          change: signedChg !== null ? Number(signedChg.toFixed(3)) : null,
          changeRate: signedRate !== null ? Number(signedRate.toFixed(2)) : null,
          timestamp: r?.localTradedAt || new Date().toISOString(),
          exchange: r?.stockExchangeType?.nameKor || '금융투자협회',
          source: '네이버 증권 (채권/금리)',
          sourceUrl: `https://finance.naver.com/marketindex/interestDetail.naver?marketindexCd=${encodeURIComponent(marketindexCd)}`
        };
        recordHealth('naver', true, Date.now() - t0);
        cache.set(cacheKey, { data: payload, expiresAt: now + 90_000 });
        return payload;
      }
    }
  } catch { /* try HTML fallback */ }

  // HTML fallback: finance.naver.com/marketindex/interestDetail.naver
  const htmlUrl = `https://finance.naver.com/marketindex/interestDetail.naver?marketindexCd=${encodeURIComponent(marketindexCd)}`;
  const res = await fetch(htmlUrl, { headers: NAVER_HEADERS, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const html = new TextDecoder('euc-kr').decode(buf);
  const todayBlock = html.match(/class="no_today"[\s\S]*?<\/p>/i)?.[0] || '';
  const priceMatch = todayBlock.match(/<span class="no\d|point">([\d.]+)<\/span>/gi);
  let price = null;
  if (priceMatch) {
    const digits = todayBlock.replace(/<[^>]+>/g, '').replace(/[^0-9.]/g, '');
    price = parseNum(digits);
  }
  const exdayBlock = html.match(/class="no_exday"[\s\S]*?<\/p>/i)?.[0] || '';
  const isDown = /ico\s+down|no_down/i.test(exdayBlock);
  const diffNums = exdayBlock.replace(/<[^>]+>/g, ' ').match(/[\d.]+/g) || [];
  const rawDiff = diffNums[0] ? parseNum(diffNums[0]) : null;
  const change = rawDiff !== null ? (isDown ? -Math.abs(rawDiff) : Math.abs(rawDiff)) : null;
  const changeRate = (price && change !== null && (price - change) !== 0)
    ? Number(((change / (price - change)) * 100).toFixed(2))
    : null;
  if (price === null) throw new Error('Naver bond parse failed');
  recordHealth('naver', true, Date.now() - t0);
  const payload = {
    price: Number(price.toFixed(3)),
    change: change !== null ? Number(change.toFixed(3)) : null,
    changeRate,
    timestamp: new Date().toISOString(),
    exchange: '금융투자협회 / 국채',
    source: '네이버 금융 (국채금리)',
    sourceUrl: htmlUrl
  };
  cache.set(cacheKey, { data: payload, expiresAt: now + 90_000 });
  return payload;
}

async function fetchNaverGlobalIndex(code) {
  const url = `https://api.stock.naver.com/index/${encodeURIComponent(code)}/basic`;
  const data = await fetchJsonCached(`naver:global:${code}`, url, NAVER_HEADERS, 30_000, 'naver');
  return {
    price: parseNum(data.closePrice),
    change: parseNum(data.compareToPreviousClosePrice),
    changeRate: parseNum(data.fluctuationsRatio),
    timestamp: data.localTradedAt || null,
    exchange: data.stockExchangeType?.nameKor || data.stockExchangeName || 'Global',
    source: '네이버 증권 (해외지수)',
    sourceUrl: `https://m.stock.naver.com/worldstock/index/${encodeURIComponent(code)}/total`
  };
}

export async function fetchGlobalMarkets() {
  // Fetch KOSPI 200 Futures from Naver alongside global symbols
  const [kospiFut, ...items] = await Promise.all([
    fetchJsonCached('naver:index:FUT', 'https://m.stock.naver.com/api/index/FUT/basic', NAVER_HEADERS, 15_000, 'naver')
      .then((d) => ({
        id: 'KOSPI200_FUT',
        category: 'futures',
        name: '코스피200 선물/야간선물',
        unit: 'pt',
        sectors: ['코스피 시가 갭', '외국인 선물 수급', '대형주'],
        price: parseNum(d.closePrice),
        change: parseNum(d.compareToPreviousClosePrice),
        changeRate: parseNum(d.fluctuationsRatio),
        timestamp: d.localTradedAt || null,
        exchange: d.stockExchangeName || 'KRX',
        source: '네이버 증권 (KRX 선물)',
        sourceUrl: 'https://m.stock.naver.com/domestic/index/FUT/total'
      }))
      .catch((e) => ({
        id: 'KOSPI200_FUT',
        category: 'futures',
        name: '코스피200 선물/야간선물',
        unit: 'pt',
        sectors: ['코스피 시가 갭'],
        price: null,
        change: null,
        changeRate: null,
        timestamp: null,
        source: '네이버 증권',
        sourceUrl: 'https://stock.naver.com/',
        error: e.message
      })),
    ...GLOBAL_SYMBOLS.map(async (item) => {
      try {
        // Prefer Naver FX for USD/KRW (domestic bank rate) and Naver Global Index if available, fallback Yahoo
        let quote;
        if (item.naverFx) {
          try {
            quote = await fetchNaverFx(item.naverFx);
          } catch {
            quote = await fetchYahooSymbol(item.yahoo);
          }
        } else if (item.naverBond) {
          if (item.yahoo) {
            try {
              quote = await fetchYahooSymbol(item.yahoo);
            } catch {
              quote = await fetchNaverBond(item.naverBond);
            }
          } else {
            quote = await fetchNaverBond(item.naverBond);
          }
        } else if (item.naver) {
          try {
            quote = await fetchNaverGlobalIndex(item.naver);
            if (quote.price === null) quote = await fetchYahooSymbol(item.yahoo);
          } catch {
            quote = await fetchYahooSymbol(item.yahoo);
          }
        } else {
          quote = await fetchYahooSymbol(item.yahoo);
        }
        return { ...item, ...quote };
      } catch (e) {
        return {
          ...item,
          price: null,
          change: null,
          changeRate: null,
          timestamp: null,
          source: '조회 실패',
          sourceUrl: item.yahoo
            ? `https://finance.yahoo.com/quote/${encodeURIComponent(item.yahoo)}`
            : `https://finance.naver.com/marketindex/interestDetail.naver?marketindexCd=${encodeURIComponent(item.naverBond || '')}`,
          error: e.message
        };
      }
    })
  ]);

  // Also ping Daum global quotes for cross-check health
  fetchJsonCached('daum:global', 'https://finance.daum.net/api/global/quotes', DAUM_HEADERS, 120_000, 'daum').catch(() => {});

  // Insert KOSPI200_FUT right after ES_F
  const all = [...items];
  const esIdx = all.findIndex((x) => x.id === 'ES_F');
  if (esIdx >= 0) all.splice(esIdx + 1, 0, kospiFut);
  else all.push(kospiFut);

  return all;
}

// ---------- ETF / ETN Detection (Multi-Layer: Naver/Daum Metadata + KRX Naming Rules) ----------
const ETF_ETN_TOKEN_RE = /(?:^|[\s(\[])(?:ETF|ETN)(?:\d+)?(?:$|[\s)\]\-.,/])/i;
const ETF_UNIQUE_BRAND_RE = /^(?:KODEX|TIGER|KBSTAR|KINDEX|ARIRANG|KOSEF|HANARO|TIMEFOLIO|KoAct|KTOP|TRUSTON|UNICORN|TREX|KCGI)(?:[\s0-9]|$)/i;
const ETF_SPACED_BRAND_RE = /^(?:RISE|ACE|SOL|SMART|PLUS|KIWOOM|1Q|WON|WOORI|FOCUS|BNK|HK|ITF|VITA|DAOL|히어로즈|마이티|파워|에셋플러스|마이다스)\s+/i;
const ETF_TIME_BRAND_RE = /^TIME\s+.*(?:액티브|인버스|레버리지|선물|채권|배당|인덱스|코스피|코스닥|S&P|나스닥|미국|글로벌|차이나|코리아|KRX|200|150)/i;
const ETF_STRUCTURAL_RE = /(?:\(합성(?:\s*H)?\)|\((?:H|UH)\)$|선물인버스|인버스\s*2X|레버리지\s*(?:2X|1\.5X)|CD금리|KOFR|SOFR|머니마켓액티브|국고채\d+년|코스피200|코스닥150)/i;

export function isEtfOrEtn(item) {
  if (!item || typeof item !== 'object') return false;

  const sources = [item, item.basic, item.daumQuote].filter(Boolean);
  for (const src of sources) {
    if (src.isEtf || src.isEtn) return true;

    const endType = String(src.stockEndType || '').trim();
    if (/^(?:etf|etn)$/i.test(endType)) return true;

    const endUrl = String(src.stockEndUrl || src.endUrl || '');
    if (/\/(?:etf|etn)\//i.test(endUrl)) return true;

    const secGroup = String(src.securityGroup || '').trim();
    if (/^(?:EF|EN|ETF|ETN)$/i.test(secGroup)) return true;

    for (const key of ['stockType', 'itemType', 'productType', 'typeCode', 'typeName', 'category', 'marketType', 'sectorName', 'wicsSectorName']) {
      const val = src[key];
      if (typeof val === 'string' && /\b(?:etf|etn)\b/i.test(val)) return true;
    }
  }

  const name = String(item.name || item.stockName || item.basic?.stockName || item.daumQuote?.name || '').trim();
  if (!name) return false;

  return (
    ETF_ETN_TOKEN_RE.test(name) ||
    ETF_UNIQUE_BRAND_RE.test(name) ||
    ETF_SPACED_BRAND_RE.test(name) ||
    ETF_TIME_BRAND_RE.test(name) ||
    ETF_STRUCTURAL_RE.test(name)
  );
}

// ---------- 3. Domestic Stock Lists (Rising, Falling, Trading Value Top, Themes) ----------
function normalizeNaverStockRow(s, market) {
  const code = s.itemCode || s.reutersCode;
  const rate = parseNum(s.fluctuationsRatio);
  const price = parseNum(s.closePrice);
  const change = parseNum(s.compareToPreviousClosePrice);
  const volume = parseNum(s.accumulatedTradingVolume);
  const tradingValueMillion = parseNum(s.accumulatedTradingValue); // 백만원 단위
  return {
    code,
    name: s.stockName,
    market: market || (s.sosok === '0' ? 'KOSPI' : 'KOSDAQ'),
    stockEndType: s.stockEndType || null,
    stockEndUrl: s.stockEndUrl || null,
    price,
    priceText: s.closePrice || '-',
    change,
    changeRate: rate,
    direction: s.compareToPreviousPrice?.name || (rate > 0 ? 'RISING' : rate < 0 ? 'FALLING' : 'UNCHANGED'),
    isUpperLimit: s.compareToPreviousPrice?.name === 'UPPER_LIMIT' || (rate !== null && rate >= 29.5),
    volume,
    volumeText: s.accumulatedTradingVolume || '-',
    tradingValueMillion,
    tradingValueText: s.accumulatedTradingValueKrwHangeul || (tradingValueMillion ? `${Math.round(tradingValueMillion / 100)}억원` : '-'),
    marketCapText: s.marketValueHangeul || '-',
    marketCapBillion: parseNum(s.marketValue),
    marketStatus: s.marketStatus || 'UNKNOWN',
    tradeStop: s.tradeStopType?.name !== 'TRADING',
    tradeStopText: s.tradeStopType?.text || '',
    timestamp: s.localTradedAt || null,
    links: buildStockLinks(code)
  };
}

export function buildStockLinks(code) {
  return {
    naver: `https://stock.naver.com/domestic/stock/${code}/total`,
    naverMobile: `https://m.stock.naver.com/domestic/stock/${code}/total`,
    daum: `https://finance.daum.net/quotes/A${code}`,
    dart: `https://dart.fss.or.kr/dsab007/main.do?option=corp`,
    kind: `https://kind.krx.co.kr/corpgeneral/corpList.do?method=loadInitPage`
  };
}

// ---------- 3B. Nextrade (NXT) Live Pre-Market (08:00~08:50) & After-Market (15:30~20:00) ----------
const NXT_HEADERS = {
  ...NAVER_HEADERS,
  Referer: 'https://stock.naver.com/market/stock/kr'
};

function normalizeNxtStockRow(s) {
  const code = String(s.itemcode || '').trim();
  const price = parseNum(s.nowPrice);
  const rawChange = parseNum(s.prevChangePrice);
  const rawRate = parseNum(s.prevChangeRate);
  const isFall = s.upDownGb === '4' || s.upDownGb === '5';
  const change = rawChange !== null ? (isFall && rawChange > 0 ? -rawChange : rawChange) : null;
  const rate = rawRate !== null ? (isFall && rawRate > 0 ? -rawRate : rawRate) : null;
  const volume = parseNum(s.tradeVolume) ?? 0;
  const tradeAmountWon = parseNum(s.tradeAmount) ?? 0;
  const tradingValueMillion = Math.round(tradeAmountWon / 1_000_000);
  const marketSumWon = parseNum(s.marketSum);
  const marketCapEok = marketSumWon !== null ? Math.round(marketSumWon / 1e8) : null;
  const sessionType = s.tradingSessionType || 'UNKNOWN';
  const sessionBadge = sessionType === 'PRE_MARKET'
    ? 'NXT 프리마켓'
    : sessionType === 'AFTER_MARKET'
      ? 'NXT 애프터마켓'
      : 'NXT';

  let direction = 'UNCHANGED';
  if (s.upDownGb === '1') direction = 'UPPER_LIMIT';
  else if (s.upDownGb === '2' || (rate !== null && rate > 0)) direction = 'RISING';
  else if (s.upDownGb === '4') direction = 'LOWER_LIMIT';
  else if (s.upDownGb === '5' || (rate !== null && rate < 0)) direction = 'FALLING';

  return {
    code,
    name: s.itemname || code,
    market: s.sosok === '0' ? 'KOSPI' : 'KOSDAQ',
    exchange: 'NXT',
    exchangeBadge: sessionBadge,
    tradingSessionType: sessionType,
    stockEndType: s.type === 'ST' ? 'stock' : (s.etfType ? 'etf' : 'stock'),
    stockEndUrl: `https://m.stock.naver.com/domestic/stock/${code}/total`,
    price,
    priceText: price !== null ? price.toLocaleString('ko-KR') : '-',
    openPrice: parseNum(s.openPrice),
    highPrice: parseNum(s.highPrice),
    lowPrice: parseNum(s.lowPrice),
    change,
    changeRate: rate,
    direction,
    isUpperLimit: s.upDownGb === '1' || (rate !== null && rate >= 29.5),
    volume,
    volumeText: volume.toLocaleString('ko-KR'),
    tradingValueMillion,
    tradingValueText: formatMillionKrw(tradingValueMillion),
    marketCapText: marketCapEok !== null ? formatEokKrw(marketCapEok) : '-',
    marketCapBillion: marketCapEok,
    marketStatus: s.marketStatus || 'UNKNOWN',
    tradeStop: s.tradeStopYn === 'Y',
    tradeStopText: s.tradeStopYn === 'Y' ? '거래정지' : '',
    marketAlertType: s.marketAlertType || '00',
    timestamp: new Date().toISOString(),
    links: buildStockLinks(code)
  };
}

export async function fetchNxtMarketStocks(orderType = 'up', marketType = 'ALL', pageSize = 150) {
  const url = `https://stock.naver.com/api/domestic/market/stock/default?tradeType=NXT&marketType=${encodeURIComponent(marketType)}&orderType=${encodeURIComponent(orderType)}&startIdx=0&pageSize=${pageSize}`;
  const raw = await fetchJsonCached(`naver:nxt:${marketType}:${orderType}:${pageSize}`, url, NXT_HEADERS, 15_000, 'nxt');
  const arr = Array.isArray(raw) ? raw : [];
  return arr
    .filter((s) => s && s.itemcode && !isEtfOrEtn({ name: s.itemname, stockEndType: s.etfType ? 'etf' : 'stock' }))
    .map(normalizeNxtStockRow);
}

export async function fetchAllNxtStocks() {
  const cacheKey = 'naver:nxt:universe:all';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const [kospi, kosdaq] = await Promise.all([
    fetchNxtMarketStocks('marketSum', 'KOSPI', 1000).catch(() => []),
    fetchNxtMarketStocks('marketSum', 'KOSDAQ', 1000).catch(() => [])
  ]);
  const seen = new Set();
  const merged = [];
  for (const s of [...kospi, ...kosdaq]) {
    if (!s.code || seen.has(s.code)) continue;
    seen.add(s.code);
    merged.push(s);
  }
  cache.set(cacheKey, { data: merged, expiresAt: now + 20_000 });
  return merged;
}

export async function fetchNxtPriceMap() {
  const list = await fetchAllNxtStocks().catch(() => []);
  const map = new Map();
  for (const s of list) {
    map.set(s.code, s);
  }
  return map;
}

export async function fetchDomesticRankings() {
  const kstSession = getKstMarketSession();
  const [upKospi, upKosdaq, downKospi, downKosdaq, topKospi, topKosdaq] = await Promise.all([
    fetchJsonCached('naver:up:KOSPI', 'https://m.stock.naver.com/api/stocks/up/KOSPI?page=1&pageSize=100', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:up:KOSDAQ', 'https://m.stock.naver.com/api/stocks/up/KOSDAQ?page=1&pageSize=80', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:down:KOSPI', 'https://m.stock.naver.com/api/stocks/down/KOSPI?page=1&pageSize=40', NAVER_HEADERS, 30_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:down:KOSDAQ', 'https://m.stock.naver.com/api/stocks/down/KOSDAQ?page=1&pageSize=30', NAVER_HEADERS, 30_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:priceTop:KOSPI', 'https://m.stock.naver.com/api/stocks/priceTop/KOSPI?page=1&pageSize=60', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:priceTop:KOSDAQ', 'https://m.stock.naver.com/api/stocks/priceTop/KOSDAQ?page=1&pageSize=40', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] }))
  ]);

  let rising = [
    ...(upKospi.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSPI')),
    ...(upKosdaq.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSDAQ'))
  ].sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));

  let falling = [
    ...(downKospi.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSPI')),
    ...(downKosdaq.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSDAQ'))
  ].sort((a, b) => (a.changeRate ?? 999) - (b.changeRate ?? 999));

  let tradingValueTop = [
    ...(topKospi.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSPI')),
    ...(topKosdaq.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSDAQ'))
  ].sort((a, b) => (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0));

  let exchangeSource = 'KRX';
  let isNxtApplied = false;

  // 08:00~08:59 Pre-Market (or whenever KRX returns empty lists before 09:00 open) -> Live NXT Feed!
  const krxEmpty = rising.length === 0 && tradingValueTop.length === 0;
  if (krxEmpty || kstSession.isPreMarket) {
    try {
      const [nxtUp, nxtDown, nxtTop] = await Promise.all([
        fetchNxtMarketStocks('up', 'ALL', 180),
        fetchNxtMarketStocks('down', 'ALL', 80),
        fetchNxtMarketStocks('priceTop', 'ALL', 120)
      ]);
      const tradedNxtUp = nxtUp.filter((s) => (s.volume ?? 0) > 0 || (s.changeRate ?? 0) !== 0);
      const tradedNxtDown = nxtDown.filter((s) => (s.volume ?? 0) > 0 || (s.changeRate ?? 0) !== 0);
      const tradedNxtTop = nxtTop.filter((s) => (s.volume ?? 0) > 0);
      if (tradedNxtUp.length > 0 || tradedNxtTop.length > 0) {
        rising = tradedNxtUp.sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));
        falling = tradedNxtDown.sort((a, b) => (a.changeRate ?? 999) - (b.changeRate ?? 999));
        tradingValueTop = tradedNxtTop.sort((a, b) => (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0));
        exchangeSource = kstSession.isPreMarket ? 'NXT_PRE_MARKET' : 'NXT';
        isNxtApplied = true;
      }
    } catch { /* fallback to KRX */ }
  } else if (kstSession.isAfterMarket) {
    // 15:30~20:00 After-Market: overlay live NXT after-market quotes onto KRX list & include NXT movers
    try {
      const nxtMap = await fetchNxtPriceMap();
      if (nxtMap.size > 0) {
        const applyNxtOverlay = (list) => {
          const byCode = new Map();
          for (const row of list) {
            const nxt = nxtMap.get(row.code);
            if (nxt && nxt.price && nxt.tradingSessionType === 'AFTER_MARKET' && (nxt.volume ?? 0) > 0) {
              byCode.set(row.code, {
                ...row,
                regularPrice: row.price,
                regularChangeRate: row.changeRate,
                price: nxt.price,
                priceText: nxt.priceText,
                change: nxt.change,
                changeRate: nxt.changeRate,
                exchange: 'KRX+NXT',
                exchangeBadge: 'NXT 애프터마켓',
                tradingSessionType: 'AFTER_MARKET',
                nxtVolume: nxt.volume,
                nxtTradingValueText: nxt.tradingValueText
              });
            } else {
              byCode.set(row.code, row);
            }
          }
          return [...byCode.values()];
        };
        rising = applyNxtOverlay(rising).sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));
        falling = applyNxtOverlay(falling).sort((a, b) => (a.changeRate ?? 999) - (b.changeRate ?? 999));
        tradingValueTop = applyNxtOverlay(tradingValueTop);
        exchangeSource = 'KRX+NXT_AFTER_MARKET';
        isNxtApplied = true;
      }
    } catch { /* non-fatal */ }
  }

  // Cross-check Daum rising stocks for data verification (ETF/ETN excluded)
  let daumRising = [];
  try {
    const [dKospi, dKosdaq] = await Promise.all([
      fetchJsonCached('daum:up:KOSPI', 'https://finance.daum.net/api/trend/price_performance?page=1&perPage=30&fieldName=changeRate&order=desc&market=KOSPI&changeType=RISE', DAUM_HEADERS, 30_000, 'daum'),
      fetchJsonCached('daum:up:KOSDAQ', 'https://finance.daum.net/api/trend/price_performance?page=1&perPage=30&fieldName=changeRate&order=desc&market=KOSDAQ&changeType=RISE', DAUM_HEADERS, 30_000, 'daum')
    ]);
    daumRising = [...(dKospi.data || []), ...(dKosdaq.data || [])]
      .filter((d) => !isEtfOrEtn(d))
      .map((d) => ({
        code: (d.symbolCode || '').replace(/^A/, ''),
        name: d.name,
        price: d.tradePrice,
        changeRate: typeof d.changeRate === 'number' ? Number((d.changeRate * 100).toFixed(2)) : null,
        accTradePrice: d.accTradePrice
      }));
  } catch { /* non-fatal */ }

  return {
    rising,
    falling,
    tradingValueTop,
    daumRising,
    marketSession: kstSession,
    exchangeSource,
    isNxtApplied
  };
}

// ---------- 4. Themes (Naver Stock Theme API) ----------
export async function fetchThemes() {
  const [p1, p2] = await Promise.all([
    fetchJsonCached(
      'naver:themes:p1',
      'https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=60',
      NAVER_HEADERS,
      25_000,
      'naver'
    ),
    fetchJsonCached(
      'naver:themes:p2',
      'https://m.stock.naver.com/api/stocks/theme?page=2&pageSize=60',
      NAVER_HEADERS,
      25_000,
      'naver'
    ).catch(() => ({ groups: [] }))
  ]);
  const seen = new Set();
  const merged = [];
  for (const g of [...(p1.groups || []), ...(p2.groups || [])]) {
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
  return merged;
}

export function tagThemeStocksWithLeaders(stocks) {
  const sorted = [...(stocks || [])].sort((a, b) => {
    const uA = a.isUpperLimit ? 1 : 0;
    const uB = b.isUpperLimit ? 1 : 0;
    if (uA !== uB) return uB - uA;
    const rDiff = (b.changeRate ?? -999) - (a.changeRate ?? -999);
    if (Math.abs(rDiff) >= 0.5) return rDiff;
    return (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0);
  });

  // Identify trading-value leader among rising stocks as co-leader reference
  const maxValRising = sorted
    .filter((s) => (s.changeRate ?? 0) >= 3)
    .sort((a, b) => (b.tradingValueMillion ?? 0) - (a.tradingValueMillion ?? 0))[0]?.code || null;

  return sorted.map((s, idx) => {
    const rate = s.changeRate ?? 0;
    const valEok = (s.tradingValueMillion ?? 0) / 100;
    const isLeader = idx === 0 && rate > 0;
    let leaderBadge = '';
    let leaderTier = 0; // 3 = 대장/상한가, 2 = 초강세/주도, 1 = 강세/자금유입, 0 = 일반

    if (isLeader && s.isUpperLimit) {
      leaderBadge = '👑 대장·상한가';
      leaderTier = 3;
    } else if (isLeader) {
      leaderBadge = '👑 테마 대장주';
      leaderTier = 3;
    } else if (s.isUpperLimit) {
      leaderBadge = '🔥 상한가 강세';
      leaderTier = 3;
    } else if (rate >= 12 || (idx <= 2 && rate >= 6 && valEok >= 50)) {
      leaderBadge = '⚡ 대장급 강세';
      leaderTier = 2;
    } else if (s.code === maxValRising && rate >= 4 && valEok >= 200) {
      leaderBadge = '💰 거래대금 대장';
      leaderTier = 2;
    } else if (rate >= 5) {
      leaderBadge = '🚀 강세 주도';
      leaderTier = 1;
    } else if (valEok >= 300 && rate > 1.5) {
      leaderBadge = '💰 자금 집중';
      leaderTier = 1;
    }

    return {
      ...s,
      themeRank: idx + 1,
      tradingValueEok: Math.round(valEok),
      isLeader,
      isStrongMover: leaderTier >= 1,
      leaderTier,
      leaderBadge
    };
  });
}

export async function fetchThemeStocks(themeNo, fetchAll = true) {
  const first = await fetchJsonCached(
    `naver:theme:${themeNo}:p1`,
    `https://m.stock.naver.com/api/stocks/theme/${themeNo}?page=1&pageSize=100`,
    NAVER_HEADERS,
    25_000,
    'naver'
  );
  let rawStocks = [...(first.stocks || [])];
  const totalCount = first.totalCount || rawStocks.length;

  if (fetchAll && totalCount > rawStocks.length && rawStocks.length >= 100) {
    const pages = Math.min(4, Math.ceil(totalCount / 100));
    const extra = await Promise.all(
      Array.from({ length: pages - 1 }, (_, i) =>
        fetchJsonCached(
          `naver:theme:${themeNo}:p${i + 2}`,
          `https://m.stock.naver.com/api/stocks/theme/${themeNo}?page=${i + 2}&pageSize=100`,
          NAVER_HEADERS,
          25_000,
          'naver'
        ).then((d) => d.stocks || []).catch(() => [])
      )
    );
    rawStocks = [...rawStocks, ...extra.flat()];
  }

  const kstSession = getKstMarketSession();
  const nxtMap = (kstSession.isPreMarket || kstSession.isAfterMarket)
    ? await fetchNxtPriceMap().catch(() => new Map())
    : new Map();

  const seen = new Set();
  const normalized = [];
  for (const s of rawStocks) {
    if (isEtfOrEtn(s)) continue;
    let row = normalizeNaverStockRow(s);
    if (!row.code || seen.has(row.code)) continue;
    seen.add(row.code);
    const nxt = nxtMap.get(row.code);
    if (nxt && nxt.price && ((kstSession.isPreMarket && (nxt.volume ?? 0) > 0) || (kstSession.isAfterMarket && nxt.tradingSessionType === 'AFTER_MARKET' && (nxt.volume ?? 0) > 0))) {
      row = {
        ...row,
        regularPrice: row.price,
        regularChangeRate: row.changeRate,
        price: nxt.price,
        priceText: nxt.priceText,
        change: nxt.change,
        changeRate: nxt.changeRate,
        direction: nxt.direction,
        isUpperLimit: nxt.isUpperLimit,
        volume: nxt.volume,
        volumeText: nxt.volumeText,
        tradingValueMillion: nxt.tradingValueMillion,
        tradingValueText: nxt.tradingValueText,
        exchange: 'NXT',
        exchangeBadge: nxt.exchangeBadge,
        tradingSessionType: nxt.tradingSessionType
      };
    }
    normalized.push(row);
  }
  return tagThemeStocksWithLeaders(normalized);
}

// ---------- 5. Market Main News & Stock News & Disclosures ----------
export async function fetchMarketNews() {
  const data = await fetchJsonCached(
    'naver:mainnews',
    'https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=25&page=1',
    NAVER_HEADERS,
    60_000,
    'naver'
  );
  const items = Array.isArray(data) ? data : [];
  return items.map((n) => ({
    id: `${n.oid}_${n.aid}`,
    title: decodeHtmlEntities(n.tit || ''),
    summary: decodeHtmlEntities(n.subcontent || ''),
    office: n.ohnm || '언론사',
    datetime: formatCompactDatetime(n.dt),
    rawDatetime: n.dt || '',
    url: n.oid && n.aid ? `https://n.news.naver.com/mnews/article/${n.oid}/${n.aid}` : 'https://stock.naver.com/news',
    source: '네이버 증권 주요뉴스'
  }));
}

export async function fetchStockNews(code, pageSize = 10) {
  try {
    const data = await fetchJsonCached(
      `naver:stocknews:${code}:${pageSize}`,
      `https://m.stock.naver.com/api/news/stock/${code}?pageSize=${pageSize}&page=1`,
      NAVER_HEADERS,
      90_000,
      'naver'
    );
    const flat = [];
    for (const cluster of (Array.isArray(data) ? data : [])) {
      for (const item of (cluster.items || [])) {
        flat.push({
          id: item.id,
          title: decodeHtmlEntities(item.title || ''),
          office: item.officeName || '언론사',
          datetime: formatCompactDatetime(item.datetime),
          rawDatetime: item.datetime || '',
          url: item.officeId && item.articleId
            ? `https://n.news.naver.com/mnews/article/${item.officeId}/${item.articleId}`
            : `https://m.stock.naver.com/domestic/stock/${code}/news`,
          source: '네이버 증권 뉴스'
        });
      }
    }
    return flat.slice(0, pageSize);
  } catch {
    return [];
  }
}

export async function fetchStockDisclosures(code, pageSize = 10) {
  const [naverDisc, daumDisc] = await Promise.all([
    fetchJsonCached(
      `naver:disc:${code}:${pageSize}`,
      `https://m.stock.naver.com/api/stock/${code}/disclosure?pageSize=${pageSize}&page=1`,
      NAVER_HEADERS,
      90_000,
      'naver'
    ).catch(() => []),
    fetchJsonCached(
      `daum:disc:${code}:${pageSize}`,
      `https://finance.daum.net/api/disclosures?symbolCode=A${code}&page=1&perPage=${pageSize}`,
      DAUM_HEADERS,
      90_000,
      'daum'
    ).then((r) => r?.data || []).catch(() => [])
  ]);

  const list = [];
  const seen = new Set();
  for (const d of (Array.isArray(naverDisc) ? naverDisc : [])) {
    const key = `${(d.datetime || '').slice(0, 10)}_${d.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      id: String(d.disclosureId || key),
      title: decodeHtmlEntities(d.title || ''),
      author: d.author || 'KRX/KOSCOM',
      datetime: (d.datetime || '').replace('T', ' '),
      url: `https://m.stock.naver.com/domestic/stock/${code}/disclosure`,
      source: 'KRX/네이버 공시'
    });
  }
  for (const d of daumDisc) {
    const key = `${(d.createdAt || '').slice(0, 10)}_${d.title}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      id: String(d.disclosureId || key),
      title: decodeHtmlEntities(d.title || ''),
      author: d.author || 'KRX/DART',
      datetime: d.createdAt || '',
      url: `https://finance.daum.net/quotes/A${code}#disclosures`,
      source: '다음 금융 공시'
    });
  }
  list.sort((a, b) => (b.datetime || '').localeCompare(a.datetime || ''));
  return list.slice(0, pageSize);
}

// Optional OpenDART official disclosures when API key is configured
export async function fetchOpenDartRecent(stockName = '') {
  const cfg = loadConfig();
  if (!cfg.dartApiKey) return { enabled: false, items: [] };
  const today = new Date();
  const endDe = formatYmd(today);
  const start = new Date(today.getTime() - 7 * 86400_000);
  const bgnDe = formatYmd(start);
  const url = `https://opendart.fss.or.kr/api/list.json?crtfc_key=${encodeURIComponent(cfg.dartApiKey)}&bgn_de=${bgnDe}&end_de=${endDe}&page_count=40`;
  try {
    const data = await fetchJsonCached(`dart:list:${endDe}`, url, NAVER_HEADERS, 180_000, 'dart');
    if (data.status !== '000') {
      sourceHealth.dart.status = 'error';
      sourceHealth.dart.lastError = data.message || `DART status ${data.status}`;
      return { enabled: true, error: data.message, items: [] };
    }
    let items = (data.list || []).map((d) => ({
      corpName: d.corp_name,
      stockCode: d.stock_code,
      title: d.report_nm,
      rceptNo: d.rcept_no,
      flrNm: d.flr_nm,
      date: d.rcept_dt,
      url: `https://dart.fss.or.kr/dsaf001/main.do?rcpNo=${d.rcept_no}`,
      source: '금융감독원 OpenDART'
    }));
    if (stockName) {
      items = items.filter((x) => x.corpName.includes(stockName) || x.stockCode === stockName);
    }
    return { enabled: true, items };
  } catch (e) {
    return { enabled: true, error: e.message, items: [] };
  }
}

// KRX KIND Today's / Recent Disclosures (live HTML parse of kind.krx.co.kr)
function parseKindRows(html) {
  const rows = [];
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let match;
  while ((match = trRegex.exec(html)) !== null) {
    const tr = match[1];
    const tds = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length >= 4) {
      const time = stripHtml(tds[0]);
      const company = stripHtml(tds[1]);
      const title = stripHtml(tds[2]);
      const submitter = stripHtml(tds[3]);
      const acptMatch = tds[2].match(/openDisclsViewer\('(\d+)'/);
      const acptNo = acptMatch ? acptMatch[1] : null;
      if (company && title && !title.includes('조회된 결과')) {
        rows.push({
          time,
          company,
          title,
          submitter,
          url: acptNo
            ? `https://kind.krx.co.kr/common/disclsviewer.do?method=search&acptno=${acptNo}`
            : 'https://kind.krx.co.kr/disclosure/todaydisclosure.do?method=searchTodayDisclosureMain',
          source: 'KRX KIND'
        });
      }
    }
  }
  return rows;
}

export async function fetchKrxKindToday() {
  const cacheKey = 'krx:kind:today';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  try {
    const fetchKindPage = async (selDate = '') => {
      const bodyParams = new URLSearchParams({
        method: 'searchTodayDisclosureSub',
        currentPageSize: '30',
        pageIndex: '1',
        orderMode: '0',
        orderStat: 'D',
        forward: 'todaydisclosure_sub',
        chose: 'S',
        todayFlag: selDate ? 'N' : 'Y',
        ...(selDate ? { selDate } : {})
      });
      const res = await fetch('https://kind.krx.co.kr/disclosure/todaydisclosure.do', {
        method: 'POST',
        headers: {
          ...NAVER_HEADERS,
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'Referer': 'https://kind.krx.co.kr/disclosure/todaydisclosure.do?method=searchTodayDisclosureMain'
        },
        body: bodyParams.toString(),
        signal: AbortSignal.timeout(8000)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseKindRows(await res.text());
    };

    let rows = await fetchKindPage();
    // If weekend/early morning has 0 disclosures today, look back up to 4 days for the latest trading day
    if (rows.length === 0) {
      for (let d = 1; d <= 4 && rows.length === 0; d++) {
        const dt = new Date(Date.now() - d * 86400_000);
        const sel = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        rows = await fetchKindPage(sel);
      }
    }
    recordHealth('kind', true, Date.now() - t0);
    cache.set(cacheKey, { data: rows, expiresAt: now + 90_000 });
    return rows;
  } catch (err) {
    recordHealth('kind', false, Date.now() - t0, err.message);
    return hit ? hit.data : [];
  }
}

// ---------- 6. Full Single-Stock Data Bundle (Naver + Daum + Daily Candles + Investor Flows) ----------
export async function fetchStockFullData(code) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const today = new Date();
  const start = new Date(today.getTime() - 220 * 86400_000); // ~150 trading days for MA120 + Ichimoku
  const startStr = `${formatYmd(start)}0000`;
  const endStr = `${formatYmd(today)}2359`;

  const [basic, integration, candles, daumQuote, daumInvestor, news, disclosures] = await Promise.all([
    fetchJsonCached(`naver:basic:${cleanCode}`, `https://m.stock.naver.com/api/stock/${cleanCode}/basic`, NAVER_HEADERS, 15_000, 'naver'),
    fetchJsonCached(`naver:integ:${cleanCode}`, `https://m.stock.naver.com/api/stock/${cleanCode}/integration`, NAVER_HEADERS, 45_000, 'naver').catch(() => null),
    fetchJsonCached(`naver:chart:${cleanCode}`, `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/day?startDateTime=${startStr}&endDateTime=${endStr}`, NAVER_HEADERS, 30_000, 'naver').catch(() => []),
    fetchJsonCached(`daum:quote:${cleanCode}`, `https://finance.daum.net/api/quotes/A${cleanCode}?summary=false&changeStatistics=true`, DAUM_HEADERS, 15_000, 'daum').catch(() => null),
    fetchJsonCached(`daum:inv:${cleanCode}`, `https://finance.daum.net/api/investor/days?symbolCode=A${cleanCode}&perPage=20&page=1`, DAUM_HEADERS, 60_000, 'daum').then((r) => r?.data || []).catch(() => []),
    fetchStockNews(cleanCode, 12),
    fetchStockDisclosures(cleanCode, 12)
  ]);

  return {
    code: cleanCode,
    basic,
    integration,
    candles: Array.isArray(candles) ? candles : [],
    daumQuote,
    daumInvestor,
    news,
    disclosures,
    links: buildStockLinks(cleanCode)
  };
}

// ---------- 7. Stock Search Autocomplete (Naver Stock) ----------
export async function searchStocks(query) {
  if (!query || !query.trim()) return [];
  const data = await fetchJsonCached(
    `naver:search:${query.trim()}`,
    `https://ac.stock.naver.com/ac?q=${encodeURIComponent(query.trim())}&target=stock`,
    NAVER_HEADERS,
    120_000,
    'naver'
  );
  return (data.items || [])
    .filter((i) => i.nationCode === 'KOR' && (i.typeCode === 'KOSPI' || i.typeCode === 'KOSDAQ'))
    .slice(0, 12)
    .map((i) => ({
      code: i.code,
      name: i.name,
      market: i.typeCode,
      marketKor: i.typeName,
      links: buildStockLinks(i.code)
    }));
}

// ---------- 8. ETF Rankings & ETF Constituents (Naver Finance / Naver Stock) ----------
const ETF_CATEGORIES = {
  1: '국내 시장지수',
  2: '국내 업종/테마',
  3: '국내 파생',
  4: '해외 주식',
  5: '원자재',
  6: '채권',
  7: '기타/혼합'
};

function formatMillionKrw(million) {
  if (million === null || million === undefined || !Number.isFinite(million)) return '-';
  if (million >= 1_000_000) {
    const jo = Math.floor(million / 1_000_000);
    const eok = Math.round((million % 1_000_000) / 100);
    return eok > 0 ? `${jo}조 ${eok.toLocaleString()}억원` : `${jo}조원`;
  }
  if (million >= 100) return `${Math.round(million / 100).toLocaleString()}억원`;
  if (million > 0) return `${Math.round(million).toLocaleString()}백만원`;
  return '0원';
}

function formatEokKrw(eok) {
  if (eok === null || eok === undefined || !Number.isFinite(eok)) return '-';
  if (eok >= 10_000) {
    const jo = Math.floor(eok / 10_000);
    const rem = Math.round(eok % 10_000);
    return rem > 0 ? `${jo}조 ${rem.toLocaleString()}억원` : `${jo}조원`;
  }
  return `${Math.round(eok).toLocaleString()}억원`;
}

export async function fetchEtfRankings() {
  const cacheKey = 'naver:etf:list';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  try {
    const res = await fetch('https://finance.naver.com/api/sise/etfItemList.nhn', {
      headers: NAVER_HEADERS,
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = await res.arrayBuffer();
    const rawText = new TextDecoder('euc-kr').decode(buf);
    const json = JSON.parse(rawText);
    recordHealth('naver', true, Date.now() - t0);

    const rawList = json?.result?.etfItemList || [];
    const items = rawList.map((x) => {
      const code = String(x.itemcode || '').trim();
      const price = parseNum(x.nowVal);
      const nav = parseNum(x.nav);
      const change = parseNum(x.changeVal);
      const changeRate = parseNum(x.changeRate);
      const threeMonthRate = parseNum(x.threeMonthEarnRate);
      const volume = parseNum(x.quant) || 0;
      const tradingValueMillion = parseNum(x.amonut) || 0; // Naver API field typo: amonut (백만원)
      const marketCapEok = parseNum(x.marketSum) || 0; // 억원
      const disparity = (price && nav && nav > 0) ? Number((((price - nav) / nav) * 100).toFixed(2)) : null;
      const tabCode = Number(x.etfTabCode) || 7;
      return {
        code,
        name: x.itemname || code,
        tabCode,
        category: ETF_CATEGORIES[tabCode] || '기타/혼합',
        price,
        priceText: price !== null ? price.toLocaleString('ko-KR') : '-',
        change,
        changeRate,
        nav,
        navText: nav !== null ? nav.toLocaleString('ko-KR') : '-',
        disparity,
        threeMonthRate: threeMonthRate !== null ? Number(threeMonthRate.toFixed(2)) : null,
        volume,
        tradingValueMillion,
        tradingValueText: formatMillionKrw(tradingValueMillion),
        marketCapEok,
        marketCapText: formatEokKrw(marketCapEok),
        links: buildStockLinks(code)
      };
    });

    const risingCount = items.filter((x) => (x.changeRate ?? 0) > 0).length;
    const fallingCount = items.filter((x) => (x.changeRate ?? 0) < 0).length;
    const flatCount = items.length - risingCount - fallingCount;
    const byRise = [...items].sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999) || b.tradingValueMillion - a.tradingValueMillion);
    const byFall = [...items].sort((a, b) => (a.changeRate ?? 999) - (b.changeRate ?? 999) || b.tradingValueMillion - a.tradingValueMillion);
    const byValue = [...items].sort((a, b) => b.tradingValueMillion - a.tradingValueMillion);

    const payload = {
      asOf: new Date().toISOString(),
      totalCount: items.length,
      categories: Object.entries(ETF_CATEGORIES).map(([id, name]) => ({
        id: Number(id),
        name,
        count: items.filter((x) => x.tabCode === Number(id)).length
      })),
      summary: {
        risingCount,
        fallingCount,
        flatCount,
        topRiser: byRise[0] || null,
        topFaller: byFall[0] || null,
        topTradingValue: byValue[0] || null
      },
      items
    };

    cache.set(cacheKey, { data: payload, expiresAt: now + 20_000 });
    return payload;
  } catch (err) {
    recordHealth('naver', false, Date.now() - t0, err.message);
    if (hit) return hit.data;
    throw err;
  }
}

export async function fetchEtfConstituents(code) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const [constData, basic] = await Promise.all([
    fetchJsonCached(
      `naver:etf:const:${cleanCode}`,
      `https://m.stock.naver.com/api/etf/${cleanCode}/constituent`,
      NAVER_HEADERS,
      120_000,
      'naver'
    ),
    fetchJsonCached(
      `naver:basic:${cleanCode}`,
      `https://m.stock.naver.com/api/stock/${cleanCode}/basic`,
      NAVER_HEADERS,
      30_000,
      'naver'
    ).catch(() => null)
  ]);

  const rawRows = Array.isArray(constData?.result) ? constData.result : [];

  // Enrich domestic constituent stocks with live price & changeRate in parallel
  const constituents = await Promise.all(rawRows.map(async (row, idx) => {
    const itemCode = row.itemCode ? String(row.itemCode).trim() : null;
    const reutersCode = row.reutersCode ? String(row.reutersCode).trim() : null;
    const isDomestic = Boolean(itemCode && /^[0-9A-Za-z]{6}$/.test(itemCode) && !reutersCode);

    let price = null;
    let priceText = '-';
    let changeRate = null;
    let market = isDomestic ? 'KRX' : (reutersCode ? '해외' : '자산');

    if (isDomestic) {
      try {
        const stBasic = await fetchJsonCached(
          `naver:basic:${itemCode}`,
          `https://m.stock.naver.com/api/stock/${itemCode}/basic`,
          NAVER_HEADERS,
          45_000,
          'naver'
        );
        price = parseNum(stBasic?.closePrice);
        priceText = stBasic?.closePrice || '-';
        changeRate = parseNum(stBasic?.fluctuationsRatio);
        market = stBasic?.stockExchangeName || (stBasic?.sosok === '0' ? 'KOSPI' : 'KOSDAQ');
      } catch { /* non-fatal */ }
    }

    return {
      rank: idx + 1,
      code: itemCode || reutersCode || null,
      itemCode,
      reutersCode,
      isDomestic,
      name: row.itemName || itemCode || reutersCode || '-',
      market,
      weight: typeof row.constituentWeight === 'number' ? Number(row.constituentWeight.toFixed(2)) : parseNum(row.constituentWeight),
      cuUnitQuantity: row.cuUnitQuantity ?? null,
      cuUnit: row.cuUnit || '',
      price,
      priceText,
      changeRate,
      url: row.newPcUrl || row.endUrl || (itemCode ? `https://stock.naver.com/domestic/stock/${itemCode}/total` : null)
    };
  }));

  return {
    asOf: new Date().toISOString(),
    etf: {
      code: cleanCode,
      name: basic?.stockName || cleanCode,
      price: parseNum(basic?.closePrice),
      priceText: basic?.closePrice || '-',
      change: parseNum(basic?.compareToPreviousClosePrice),
      changeRate: parseNum(basic?.fluctuationsRatio),
      marketStatus: basic?.marketStatus || '',
      timestamp: basic?.localTradedAt || null,
      links: buildStockLinks(cleanCode)
    },
    totalCount: constData?.totalCount ?? constituents.length,
    totalWeight: constData?.totalWeight ?? null,
    constituents
  };
}

// ---------- 9. KOSIS (국가통계포털: kosis.kr) Export, Trade & Macro Time-Series ----------
async function fetchKosisIndicatorSeries({ key, name, unit, listId, statJipyoId, vStatJipyoId, isRelation = false }) {
  const cacheKey = `kosis:ind:${key}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  try {
    const endpoint = isRelation
      ? 'https://kosis.kr/visual/nsportalStats/selectRelationJipyoInfo.do'
      : 'https://kosis.kr/visual/nsportalStats/selectDetailJipyoInfo.do';
    const body = isRelation
      ? new URLSearchParams({ listId, vStatJipyoId: String(vStatJipyoId), statJipyoId: String(statJipyoId), data_gubun: '2' })
      : new URLSearchParams({ listId, vStatJipyoId: String(vStatJipyoId), statJipyoId: String(statJipyoId), relation: '' });

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        ...KOSIS_HEADERS,
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'Referer': `https://kosis.kr/visual/nsportalStats/detailContents.do?statJipyoId=${statJipyoId}&listId=${listId}&vStatJipyoId=${vStatJipyoId}`
      },
      body: body.toString(),
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    recordHealth('kosis', true, Date.now() - t0);

    const rawList = Array.isArray(json.detailIxValList) ? json.detailIxValList : [];
    const points = rawList
      .filter((r) => String(r.V_STAT_JIPYO_ID) === String(vStatJipyoId) || !r.V_STAT_JIPYO_ID)
      .map((r) => ({
        period: String(r.PRD_DE || '').trim(),
        value: parseNum(r.VAL),
        valueText: r.VAL_STRING || String(r.VAL ?? '')
      }))
      .filter((p) => p.period && p.value !== null)
      .sort((a, b) => a.period.localeCompare(b.period));

    const latest = points[points.length - 1] || null;
    const prev = points[points.length - 2] || null;

    // Find same month one year ago (YYYY.MM -> (YYYY-1).MM)
    let yoyPoint = null;
    if (latest && /^\d{4}\.\d{2}$/.test(latest.period)) {
      const [yy, mm] = latest.period.split('.');
      const target = `${Number(yy) - 1}.${mm}`;
      yoyPoint = points.find((p) => p.period === target) || null;
    }

    const calcRate = (cur, base) => {
      if (cur === null || base === null || base === 0) return null;
      return Number((((cur - base) / Math.abs(base)) * 100).toFixed(2));
    };

    // 3-month average YoY if monthly data exists
    let yoy3m = null;
    if (points.length >= 15 && /^\d{4}\.\d{2}$/.test(latest?.period || '')) {
      const cur3 = points.slice(-3);
      const prev3 = cur3.map((p) => {
        const [yy, mm] = p.period.split('.');
        return points.find((x) => x.period === `${Number(yy) - 1}.${mm}`);
      }).filter(Boolean);
      if (prev3.length === 3) {
        const sumCur = cur3.reduce((a, b) => a + b.value, 0);
        const sumPrev = prev3.reduce((a, b) => a + b.value, 0);
        yoy3m = calcRate(sumCur, sumPrev);
      }
    }

    const result = {
      key,
      name,
      unit,
      latest,
      prev,
      yoyPoint,
      momPct: latest && prev ? calcRate(latest.value, prev.value) : null,
      yoyPct: latest && yoyPoint ? calcRate(latest.value, yoyPoint.value) : null,
      yoy3mPct: yoy3m,
      momDiff: latest && prev ? Number((latest.value - prev.value).toFixed(2)) : null,
      yoyDiff: latest && yoyPoint ? Number((latest.value - yoyPoint.value).toFixed(2)) : null,
      series: points.slice(-15),
      source: 'KOSIS 국가통계포털',
      sourceUrl: `https://kosis.kr/visual/nsportalStats/detailContents.do?statJipyoId=${statJipyoId}&listId=${listId}&vStatJipyoId=${vStatJipyoId}`
    };

    cache.set(cacheKey, { data: result, expiresAt: now + 300_000 });
    return result;
  } catch (err) {
    recordHealth('kosis', false, Date.now() - t0, err.message);
    if (hit) return hit.data;
    return {
      key,
      name,
      unit,
      latest: null,
      momPct: null,
      yoyPct: null,
      yoy3mPct: null,
      series: [],
      source: 'KOSIS 국가통계포털',
      sourceUrl: 'https://kosis.kr/index/index.do',
      error: err.message
    };
  }
}

export async function fetchKosisSitcOpenApi() {
  const cfg = loadConfig();
  if (!cfg.kosisApiKey) return { enabled: false, items: [] };
  const cacheKey = 'kosis:openapi:sitc';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  try {
    // 한국무역협회 SITC에의한무역통계 「품목별 수출액, 수입액」 (orgId=360, tblId=DT_1R11001_FRM101)
    const d = new Date();
    const endYm = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
    const startDate = new Date(d.getFullYear() - 1, d.getMonth() - 2, 1);
    const startYm = `${startDate.getFullYear()}${String(startDate.getMonth() + 1).padStart(2, '0')}`;
    const url = `https://kosis.kr/openapi/Param/statisticsParameterData.do?method=getList&apiKey=${encodeURIComponent(cfg.kosisApiKey)}&orgId=360&tblId=DT_1R11001_FRM101&itmId=T1+&objL1=ALL+&format=json&jsonVD=Y&prdSe=M&startPrdDe=${startYm}&endPrdDe=${endYm}`;
    const res = await fetch(url, { headers: KOSIS_HEADERS, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!Array.isArray(data)) {
      return { enabled: true, error: data.errMsg || 'KOSIS OpenAPI 응답 오류', items: [] };
    }
    recordHealth('kosis', true, Date.now() - t0);
    // Group by C1_NM (item name) & compute latest vs prior-year same month
    const byItem = new Map();
    for (const row of data) {
      const itemName = row.C1_NM || row.ITM_NM || '';
      const prd = String(row.PRD_DE || '');
      const val = parseNum(row.DT);
      if (!itemName || !prd || val === null) continue;
      if (!byItem.has(itemName)) byItem.set(itemName, []);
      byItem.get(itemName).push({ period: prd, value: val });
    }
    const items = [];
    for (const [name, arr] of byItem.entries()) {
      arr.sort((a, b) => a.period.localeCompare(b.period));
      const lat = arr[arr.length - 1];
      if (!lat || lat.period.length < 6) continue;
      const yoyPrd = `${Number(lat.period.slice(0, 4)) - 1}${lat.period.slice(4)}`;
      const prevY = arr.find((x) => x.period === yoyPrd);
      const yoyPct = prevY && prevY.value ? Number((((lat.value - prevY.value) / Math.abs(prevY.value)) * 100).toFixed(2)) : null;
      items.push({ name, period: lat.period, value: lat.value, yoyPct });
    }
    items.sort((a, b) => (b.yoyPct ?? -999) - (a.yoyPct ?? -999));
    const payload = { enabled: true, items: items.slice(0, 20) };
    cache.set(cacheKey, { data: payload, expiresAt: now + 600_000 });
    return payload;
  } catch (err) {
    return { enabled: true, error: err.message, items: [] };
  }
}

export async function fetchKosisTradeAndMacro() {
  const [exportsData, importsData, tradeBalance, mfgProd, mfgUtil, allIndProd, facilityInvest, compositeIndex, sitcOpenApi] = await Promise.all([
    fetchKosisIndicatorSeries({ key: 'exports', name: '대한민국 월별 수출액', unit: '천달러', listId: 'B', statJipyoId: 3660, vStatJipyoId: 5193 }),
    fetchKosisIndicatorSeries({ key: 'imports', name: '대한민국 월별 수입액', unit: '천달러', listId: 'B', statJipyoId: 3660, vStatJipyoId: 1393, isRelation: true }),
    fetchKosisIndicatorSeries({ key: 'tradeBalance', name: '무역수지 (수출-수입)', unit: '천달러', listId: 'B', statJipyoId: 3660, vStatJipyoId: 5194, isRelation: true }),
    fetchKosisIndicatorSeries({ key: 'mfgProd', name: '제조업생산지수', unit: '2020=100', listId: 'N', statJipyoId: 3728, vStatJipyoId: 4837 }),
    fetchKosisIndicatorSeries({ key: 'mfgUtil', name: '제조업 가동률지수', unit: '2020=100', listId: 'N', statJipyoId: 3727, vStatJipyoId: 4838 }),
    fetchKosisIndicatorSeries({ key: 'allIndProd', name: '전산업생산지수', unit: '2020=100', listId: 'B', statJipyoId: 3652, vStatJipyoId: 5178 }),
    fetchKosisIndicatorSeries({ key: 'facilityInvest', name: '설비투자지수', unit: '2020=100', listId: 'B', statJipyoId: 3650, vStatJipyoId: 5162 }),
    fetchKosisIndicatorSeries({ key: 'compositeIndex', name: '경기종합지수', unit: '2020=100', listId: 'B', statJipyoId: 3648, vStatJipyoId: 4970 }),
    fetchKosisSitcOpenApi().catch(() => ({ enabled: false, items: [] }))
  ]);

  return {
    asOf: new Date().toISOString(),
    sourceUrl: 'https://kosis.kr/index/index.do',
    exportStatUrl: 'https://kosis.kr/visual/nsportalStats/detailContents.do?statJipyoId=3660&listId=B&vStatJipyoId=5193',
    indicators: {
      exports: exportsData,
      imports: importsData,
      tradeBalance,
      mfgProd,
      mfgUtil,
      allIndProd,
      facilityInvest,
      compositeIndex
    },
    sitcOpenApi
  };
}

// ---------- 10. MODS (국가데이터처, 구 통계청: mods.go.kr) Industrial Activity & Press Releases ----------
function parseModsBoardLinks(html, categoryLabel) {
  const items = [];
  const seen = new Set();
  const re = /addSearchParam\('(\/board\.es\?[^']+)'\)[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const relUrl = m[1].replace(/&amp;/g, '&');
    const title = stripHtml(m[2].replace(/-->/g, ' '));
    if (!title || title.length < 4 || seen.has(relUrl)) continue;
    seen.add(relUrl);
    items.push({
      title,
      category: categoryLabel,
      url: `https://mods.go.kr${relUrl}`,
      source: '국가데이터처 (MODS)'
    });
  }
  return items;
}

export async function fetchModsPortalData() {
  const cacheKey = 'mods:portal:bundle';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  try {
    const [indexHtml, indHtml, allPressHtml] = await Promise.all([
      fetch('https://mods.go.kr/index.es?sid=a1', { headers: MODS_HEADERS, signal: AbortSignal.timeout(10_000) }).then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.text();
      }),
      fetch('https://mods.go.kr/menu.es?mid=a10301050100', { headers: MODS_HEADERS, signal: AbortSignal.timeout(10_000) }).then((r) => r.ok ? r.text() : '').catch(() => ''),
      fetch('https://mods.go.kr/menu.es?mid=a10301010000', { headers: MODS_HEADERS, signal: AbortSignal.timeout(10_000) }).then((r) => r.ok ? r.text() : '').catch(() => '')
    ]);
    recordHealth('mods', true, Date.now() - t0);

    // Parse headline indicators embedded in MODS index page
    const headlineStats = [];
    const statRe = /<span>([^<]+)<em[^>]*>\([´'`]?([^)]+)\)<\/em><\/span>\s*<strong>([^<]+)<\/strong>\s*<em>([^<]*)<\/em>/gi;
    let sm;
    while ((sm = statRe.exec(indexHtml)) !== null) {
      headlineStats.push({
        name: stripHtml(sm[1]),
        period: stripHtml(sm[2]),
        value: stripHtml(sm[3]),
        unit: stripHtml(sm[4])
      });
    }

    // Parse release schedule text if present
    const schedMatch = indexHtml.match(/(\d{1,2}월\s*주요통계\s*공표일정[\s\S]*?)<\/span>/i);
    const releaseSchedule = schedMatch ? stripHtml(schedMatch[1]) : null;

    const industrialPress = parseModsBoardLinks(indHtml, '산업활동동향').slice(0, 8);
    const latestPress = parseModsBoardLinks(allPressHtml, '보도자료').slice(0, 10);

    // Fetch the latest 산업활동동향 press release body to extract real official growth sectors
    let latestIndustrialReport = null;
    if (industrialPress.length > 0) {
      try {
        const artRes = await fetch(industrialPress[0].url, { headers: MODS_HEADERS, signal: AbortSignal.timeout(10_000) });
        if (artRes.ok) {
          const artHtml = await artRes.text();
          const pubMatch = artHtml.match(/게시일[\s\S]{0,120}?(\d{4}-\d{2}-\d{2})/);
          const endPos = artHtml.indexOf('공공누리');
          const rawSection = endPos > 0 ? artHtml.slice(Math.max(0, endPos - 4500), endPos) : artHtml;
          const cleanText = stripHtml(rawSection.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, ''));
          const bullets = [];
          const bRe = /□\s*\(([^)]+)\)\s*([^□]+)/g;
          let bm;
          while ((bm = bRe.exec(cleanText)) !== null) {
            bullets.push({
              topic: bm[1].trim(),
              summary: bm[2].trim().replace(/\s+/g, ' ').slice(0, 260)
            });
          }

          // Detect which sectors MODS explicitly highlights as expanding in production/sales/investment
          const fullBulletText = bullets.map((b) => `${b.topic}: ${b.summary}`).join(' ');
          const sectorMentionMap = [
            { sectorId: 'semi', keywords: ['반도체', '전자부품', '컴퓨터'] },
            { sectorId: 'auto', keywords: ['자동차', '승용차', '운송장비'] },
            { sectorId: 'power', keywords: ['전기장비', '전력', '전자'] },
            { sectorId: 'ship', keywords: ['기타운송장비', '선박', '조선'] },
            { sectorId: 'machinery', keywords: ['기계장비', '기계류', '금속가공'] },
            { sectorId: 'bio', keywords: ['의약품', '의료', '바이오'] },
            { sectorId: 'food', keywords: ['음식료품', '식료품'] },
            { sectorId: 'beauty', keywords: ['화장품', '화학제품'] },
            { sectorId: 'defense', keywords: ['무기', '항공', '우주'] },
            { sectorId: 'battery', keywords: ['축전지', '배터리', '이차전지'] }
          ];
          const mentionedGrowingSectors = [];
          for (const smap of sectorMentionMap) {
            const matchedKw = smap.keywords.find((kw) => fullBulletText.includes(kw));
            if (matchedKw) {
              mentionedGrowingSectors.push({ sectorId: smap.sectorId, keyword: matchedKw });
            }
          }

          latestIndustrialReport = {
            title: industrialPress[0].title,
            publishedAt: pubMatch ? pubMatch[1] : null,
            url: industrialPress[0].url,
            bullets,
            mentionedGrowingSectors
          };
        }
      } catch { /* non-fatal */ }
    }

    const payload = {
      asOf: new Date().toISOString(),
      sourceUrl: 'https://mods.go.kr/index.es?sid=a1',
      headlineStats: headlineStats.slice(0, 12),
      releaseSchedule,
      latestIndustrialReport,
      industrialPress,
      latestPress
    };
    cache.set(cacheKey, { data: payload, expiresAt: now + 300_000 });
    return payload;
  } catch (err) {
    recordHealth('mods', false, Date.now() - t0, err.message);
    if (hit) return hit.data;
    return {
      asOf: new Date().toISOString(),
      sourceUrl: 'https://mods.go.kr/index.es?sid=a1',
      headlineStats: [],
      releaseSchedule: null,
      latestIndustrialReport: null,
      industrialPress: [],
      latestPress: [],
      error: err.message
    };
  }
}

// ---------- 11. Quarterly & Annual Financials (Naver Stock — Exact YoY & QoQ Growth) ----------
function calcGrowthMetric(cur, prev) {
  if (cur === null || cur === undefined || prev === null || prev === undefined) {
    return { pct: null, status: '데이터 부족' };
  }
  if (prev <= 0 && cur > 0) return { pct: null, status: '흑자전환', turnaround: 'profit' };
  if (prev > 0 && cur <= 0) return { pct: null, status: '적자전환', turnaround: 'loss' };
  if (prev < 0 && cur < 0) {
    return cur > prev ? { pct: null, status: '적자축소' } : { pct: null, status: '적자확대' };
  }
  if (prev === 0) return { pct: null, status: '-' };
  const pct = Number((((cur - prev) / Math.abs(prev)) * 100).toFixed(1));
  return { pct, status: pct > 0 ? '성장' : pct < 0 ? '감소' : '보합' };
}

export async function fetchStockQuarterlyFinancials(code) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const cacheKey = `naver:fin:q:${cleanCode}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  try {
    const qJson = await fetchJsonCached(
      `naver:rawfin:q:${cleanCode}`,
      `https://m.stock.naver.com/api/stock/${cleanCode}/finance/quarter`,
      NAVER_HEADERS,
      300_000,
      'naver'
    );
    const info = qJson?.financeInfo;
    if (!info?.trTitleList?.length || !info?.rowList?.length) {
      return { available: false, reason: '분기 재무제표 미제공' };
    }

    const rowByTitle = {};
    for (const r of info.rowList) {
      rowByTitle[r.title] = r.columns || {};
    }

    const getVal = (rowTitle, key) => {
      const cell = rowByTitle[rowTitle]?.[key];
      if (!cell || cell.value === undefined || cell.value === '-' || cell.value === '') return null;
      return parseNum(cell.value);
    };

    const periods = info.trTitleList.map((t) => ({
      key: t.key,
      label: t.title.replace(/\.$/, ''),
      isConsensus: t.isConsensus === 'Y',
      revenue: getVal('매출액', t.key), // 억원 단위
      operatingProfit: getVal('영업이익', t.key), // 억원 단위
      netIncome: getVal('당기순이익', t.key), // 억원 단위
      opm: getVal('영업이익률', t.key),
      roe: getVal('ROE', t.key),
      debtRatio: getVal('부채비율', t.key),
      eps: getVal('EPS', t.key),
      per: getVal('PER', t.key),
      pbr: getVal('PBR', t.key)
    }));

    // Find latest actual quarter with real revenue or operatingProfit
    const actuals = periods.filter((p) => !p.isConsensus && (p.revenue !== null || p.operatingProfit !== null));
    const consensus = periods.find((p) => p.isConsensus && (p.revenue !== null || p.operatingProfit !== null)) || null;
    const latest = actuals[actuals.length - 1] || null;
    const prevQ = actuals.length >= 2 ? actuals[actuals.length - 2] : null;

    // Find same quarter last year (key YYYYMM -> (YYYY-1)MM)
    let yoyQ = null;
    if (latest && /^\d{6}$/.test(latest.key)) {
      const targetKey = `${Number(latest.key.slice(0, 4)) - 1}${latest.key.slice(4)}`;
      yoyQ = periods.find((p) => p.key === targetKey && !p.isConsensus) || null;
    }

    const revYoY = latest && yoyQ ? calcGrowthMetric(latest.revenue, yoyQ.revenue) : { pct: null, status: '비교불가' };
    const opYoY = latest && yoyQ ? calcGrowthMetric(latest.operatingProfit, yoyQ.operatingProfit) : { pct: null, status: '비교불가' };
    const niYoY = latest && yoyQ ? calcGrowthMetric(latest.netIncome, yoyQ.netIncome) : { pct: null, status: '비교불가' };

    const revQoQ = latest && prevQ ? calcGrowthMetric(latest.revenue, prevQ.revenue) : { pct: null, status: '비교불가' };
    const opQoQ = latest && prevQ ? calcGrowthMetric(latest.operatingProfit, prevQ.operatingProfit) : { pct: null, status: '비교불가' };
    const niQoQ = latest && prevQ ? calcGrowthMetric(latest.netIncome, prevQ.netIncome) : { pct: null, status: '비교불가' };

    // Consensus next-quarter vs latest actual (QoQ) & vs prior year same quarter (YoY)
    let consensusForecast = null;
    if (consensus) {
      const cYoyKey = /^\d{6}$/.test(consensus.key) ? `${Number(consensus.key.slice(0, 4)) - 1}${consensus.key.slice(4)}` : null;
      const cYoyBase = cYoyKey ? periods.find((p) => p.key === cYoyKey && !p.isConsensus) : null;
      consensusForecast = {
        label: consensus.label,
        revenue: consensus.revenue,
        operatingProfit: consensus.operatingProfit,
        revYoY: cYoyBase ? calcGrowthMetric(consensus.revenue, cYoyBase.revenue) : { pct: null, status: '-' },
        opYoY: cYoyBase ? calcGrowthMetric(consensus.operatingProfit, cYoyBase.operatingProfit) : { pct: null, status: '-' },
        revQoQ: latest ? calcGrowthMetric(consensus.revenue, latest.revenue) : { pct: null, status: '-' },
        opQoQ: latest ? calcGrowthMetric(consensus.operatingProfit, latest.operatingProfit) : { pct: null, status: '-' }
      };
    }

    const isRevYoYPos = (revYoY.pct !== null && revYoY.pct > 0);
    const isOpYoYPos = (opYoY.pct !== null && opYoY.pct > 0) || opYoY.turnaround === 'profit';
    const isRevQoQPos = (revQoQ.pct !== null && revQoQ.pct > 0);
    const isOpQoQPos = (opQoQ.pct !== null && opQoQ.pct > 0) || opQoQ.turnaround === 'profit';

    const isDoubleGrowth = isRevYoYPos && isOpYoYPos && isRevQoQPos && isOpQoQPos;
    const isOpDoubleGrowth = isOpYoYPos && isOpQoQPos;
    const isTurnaround = opYoY.turnaround === 'profit' || opQoQ.turnaround === 'profit';

    let growthLabel = '혼조/둔화';
    if (isDoubleGrowth) growthLabel = 'YoY·QoQ 동반 고성장 (매출+영익)';
    else if (isTurnaround) growthLabel = '흑자전환 턴어라운드';
    else if (isOpDoubleGrowth) growthLabel = '영업이익 YoY·QoQ 동반 성장';
    else if (isRevYoYPos && isOpYoYPos) growthLabel = '전년동기(YoY) 실적 성장';
    else if (isRevQoQPos && isOpQoQPos) growthLabel = '전분기(QoQ) 실적 반등';
    else if (isRevYoYPos || isOpYoYPos) growthLabel = '전년동기 일부 성장';

    const result = {
      available: Boolean(latest),
      unit: '억원',
      latestPeriod: latest?.label || null,
      prevQuarterPeriod: prevQ?.label || null,
      yoyPeriod: yoyQ?.label || null,
      latest,
      prevQ,
      yoyQ,
      yoy: { revenue: revYoY, operatingProfit: opYoY, netIncome: niYoY },
      qoq: { revenue: revQoQ, operatingProfit: opQoQ, netIncome: niQoQ },
      consensus: consensusForecast,
      flags: {
        isDoubleGrowth,
        isOpDoubleGrowth,
        isTurnaround,
        isYoYGrowth: isRevYoYPos && isOpYoYPos,
        isQoQGrowth: isRevQoQPos && isOpQoQPos
      },
      growthLabel,
      periods
    };

    cache.set(cacheKey, { data: result, expiresAt: now + 300_000 });
    return result;
  } catch (err) {
    return { available: false, reason: err.message };
  }
}

// ---------- 12. Foreign & Institutional Net Buy Rankings (Daum Finance — ETF/ETN Excluded) ----------
export async function fetchForeignNetBuyRankings() {
  const [fKospi, fKosdaq, iKospi, iKosdaq] = await Promise.all([
    fetchJsonCached('daum:foreign:KOSPI', 'https://finance.daum.net/api/trend/investor_purchase?market=KOSPI&investorType=FOREIGN&page=1&perPage=30', DAUM_HEADERS, 30_000, 'daum').catch(() => ({ data: { BUY: [], SELL: [] } })),
    fetchJsonCached('daum:foreign:KOSDAQ', 'https://finance.daum.net/api/trend/investor_purchase?market=KOSDAQ&investorType=FOREIGN&page=1&perPage=30', DAUM_HEADERS, 30_000, 'daum').catch(() => ({ data: { BUY: [], SELL: [] } })),
    fetchJsonCached('daum:inst:KOSPI', 'https://finance.daum.net/api/trend/investor_purchase?market=KOSPI&investorType=INSTITUTION&page=1&perPage=30', DAUM_HEADERS, 30_000, 'daum').catch(() => ({ data: { BUY: [], SELL: [] } })),
    fetchJsonCached('daum:inst:KOSDAQ', 'https://finance.daum.net/api/trend/investor_purchase?market=KOSDAQ&investorType=INSTITUTION&page=1&perPage=30', DAUM_HEADERS, 30_000, 'daum').catch(() => ({ data: { BUY: [], SELL: [] } }))
  ]);

  const instBuyMap = new Map();
  for (const row of [...(iKospi?.data?.BUY || []), ...(iKosdaq?.data?.BUY || [])]) {
    const code = String(row.symbolCode || '').replace(/^A/, '');
    if (code) {
      instBuyMap.set(code, {
        amountWon: row.straightPurchasePrice || 0,
        volume: row.straightPurchaseVolume || 0,
        rank: row.rank
      });
    }
  }

  const normalizeRow = (row, market) => {
    const code = String(row.symbolCode || '').replace(/^A/, '');
    const instInfo = instBuyMap.get(code) || null;
    const netAmountWon = row.straightPurchasePrice || 0;
    return {
      code,
      name: row.name,
      market,
      marketRank: row.rank,
      price: row.tradePrice ?? null,
      priceText: row.tradePrice ? Number(row.tradePrice).toLocaleString('ko-KR') : '-',
      change: row.changePrice ?? null,
      changeRate: typeof row.changeRate === 'number' ? Number((row.changeRate * 100).toFixed(2)) : null,
      foreignNetVolume: row.straightPurchaseVolume ?? 0,
      foreignNetAmountWon: netAmountWon,
      foreignNetAmountEok: Number((netAmountWon / 1e8).toFixed(1)),
      baseDate: row.baseDate || null,
      isDualBuy: Boolean(instInfo),
      instNetAmountEok: instInfo ? Number((instInfo.amountWon / 1e8).toFixed(1)) : null,
      links: buildStockLinks(code)
    };
  };

  const kospiBuy = (fKospi?.data?.BUY || []).filter((r) => !isEtfOrEtn(r)).map((r) => normalizeRow(r, 'KOSPI'));
  const kosdaqBuy = (fKosdaq?.data?.BUY || []).filter((r) => !isEtfOrEtn(r)).map((r) => normalizeRow(r, 'KOSDAQ'));
  const combinedBuy = [...kospiBuy, ...kosdaqBuy].sort((a, b) => (b.foreignNetAmountWon || 0) - (a.foreignNetAmountWon || 0));

  const kospiSell = (fKospi?.data?.SELL || []).filter((r) => !isEtfOrEtn(r)).slice(0, 10).map((r) => normalizeRow(r, 'KOSPI'));
  const kosdaqSell = (fKosdaq?.data?.SELL || []).filter((r) => !isEtfOrEtn(r)).slice(0, 10).map((r) => normalizeRow(r, 'KOSDAQ'));

  return {
    asOf: new Date().toISOString(),
    baseDate: combinedBuy[0]?.baseDate || null,
    kospiBuy,
    kosdaqBuy,
    combinedBuy,
    topSell: [...kospiSell, ...kosdaqSell].sort((a, b) => (a.foreignNetAmountWon || 0) - (b.foreignNetAmountWon || 0)).slice(0, 10)
  };
}

// ---------- 13. Lightweight Stock Helpers, Volume Top & Foreigner Options Trend ----------
export function resolveOverMarketQuote(basicData) {
  const over = basicData?.overMarketPriceInfo || null;
  const regPrice = parseNum(basicData?.closePrice);
  const regChange = parseNum(basicData?.compareToPreviousClosePrice);
  const regRate = parseNum(basicData?.fluctuationsRatio);
  const isRegOpen = basicData?.marketStatus === 'OPEN';

  const overPrice = parseNum(over?.overPrice);
  const overRate = parseNum(over?.fluctuationsRatio);
  const rawOverChange = parseNum(over?.compareToPreviousClosePrice);
  const overDir = over?.compareToPreviousPrice?.name || (overRate > 0 ? 'RISING' : overRate < 0 ? 'FALLING' : 'UNCHANGED');
  const overChange = rawOverChange !== null
    ? (overDir === 'FALLING' || overDir === 'LOWER_LIMIT' ? -Math.abs(rawOverChange) : Math.abs(rawOverChange))
    : null;
  const sessionType = over?.tradingSessionType || null;
  const overOpen = over?.overMarketStatus === 'OPEN';

  // Apply live NXT pre-market / after-market price whenever KRX regular market is not OPEN and overMarketPriceInfo is live (or PREOPEN pre-market)
  const kstSession = getKstMarketSession();
  const shouldApplyOver = Boolean(
    !isRegOpen &&
    overPrice !== null &&
    (overOpen || (kstSession.isPreMarket && sessionType === 'PRE_MARKET') || (kstSession.isAfterMarket && sessionType === 'AFTER_MARKET'))
  );

  const sessionLabel = sessionType === 'PRE_MARKET'
    ? 'NXT 프리마켓 (08:00~08:50)'
    : sessionType === 'AFTER_MARKET'
      ? 'NXT 애프터마켓 (15:30~20:00)'
      : '시간외 거래';

  return {
    price: shouldApplyOver ? overPrice : regPrice,
    priceText: shouldApplyOver ? over.overPrice : (basicData?.closePrice || '-'),
    change: shouldApplyOver ? overChange : regChange,
    changeRate: shouldApplyOver ? overRate : regRate,
    direction: shouldApplyOver ? overDir : (basicData?.compareToPreviousPrice?.name || 'UNCHANGED'),
    regularPrice: regPrice,
    regularPriceText: basicData?.closePrice || '-',
    regularChange: regChange,
    regularChangeRate: regRate,
    isOverMarketApplied: shouldApplyOver,
    overMarketSession: sessionType,
    overMarketStatus: over?.overMarketStatus || null,
    overMarketLabel: sessionLabel,
    overMarketTime: over?.localTradedAt || null,
    overMarket: over
  };
}

export async function fetchStockBasic(code) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const data = await fetchJsonCached(
    `naver:basic:${cleanCode}`,
    `https://m.stock.naver.com/api/stock/${cleanCode}/basic`,
    NAVER_HEADERS,
    15_000,
    'naver'
  );
  const resolved = resolveOverMarketQuote(data);
  return {
    code: cleanCode,
    name: data.stockName || cleanCode,
    market: data.stockExchangeName || (data.sosok === '0' ? 'KOSPI' : 'KOSDAQ'),
    price: resolved.price,
    priceText: resolved.priceText,
    change: resolved.change,
    changeRate: resolved.changeRate,
    regularPrice: resolved.regularPrice,
    regularChangeRate: resolved.regularChangeRate,
    isOverMarketApplied: resolved.isOverMarketApplied,
    exchange: resolved.isOverMarketApplied ? 'NXT' : 'KRX',
    exchangeBadge: resolved.isOverMarketApplied ? resolved.overMarketLabel : null,
    overMarket: resolved.overMarket,
    direction: resolved.direction,
    isUpperLimit: resolved.direction === 'UPPER_LIMIT' || (resolved.changeRate ?? 0) >= 29.5,
    volume: parseNum(data.accumulatedTradingVolume),
    volumeText: data.accumulatedTradingVolume || '-',
    tradingValueMillion: parseNum(data.accumulatedTradingValue),
    tradingValueText: data.accumulatedTradingValueKrwHangeul || '-',
    marketCapText: data.marketValueHangeul || '-',
    marketStatus: data.marketStatus || 'UNKNOWN',
    timestamp: resolved.isOverMarketApplied ? (resolved.overMarketTime || data.localTradedAt) : (data.localTradedAt || null),
    links: buildStockLinks(cleanCode)
  };
}

export async function fetchStockMinuteBarsRaw(code, startDateTime, endDateTime, ttlMs = 30_000) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const url = `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/minute?startDateTime=${startDateTime}&endDateTime=${endDateTime}`;
  const data = await fetchJsonCached(`naver:minraw:${cleanCode}:${startDateTime}:${endDateTime}`, url, NAVER_HEADERS, ttlMs, 'naver');
  return Array.isArray(data) ? data : [];
}

export async function fetchStockDailyCandles(code, calendarDays = 110) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const today = new Date();
  const start = new Date(today.getTime() - calendarDays * 86400_000);
  const startStr = `${formatYmd(start)}0000`;
  const endStr = `${formatYmd(today)}2359`;
  const data = await fetchJsonCached(
    `naver:chart:${cleanCode}:${calendarDays}`,
    `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/day?startDateTime=${startStr}&endDateTime=${endStr}`,
    NAVER_HEADERS,
    180_000,
    'naver'
  );
  return Array.isArray(data) ? data : [];
}

function aggregateCandlesByKey(candles, keyFn) {
  const groups = new Map();
  for (const c of candles) {
    const key = keyFn(c);
    if (!groups.has(key)) {
      groups.set(key, {
        time: key,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume || 0
      });
    } else {
      const g = groups.get(key);
      g.high = Math.max(g.high, c.high);
      g.low = Math.min(g.low, c.low);
      g.close = c.close;
      g.volume += (c.volume || 0);
    }
  }
  return [...groups.values()];
}

function normalizeNaverDateBar(c) {
  const raw = String(c.localDate || c.localDateTime || '');
  const time = raw.length >= 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
  const close = Number(c.closePrice ?? c.currentPrice ?? 0);
  const open = Number(c.openPrice ?? close);
  const high = Number(c.highPrice ?? Math.max(open, close));
  const low = Number(c.lowPrice ?? Math.min(open, close));
  const volume = Number(c.accumulatedTradingVolume ?? c.tradingVolume ?? 0);
  return { time, open, high, low, close, volume };
}

function normalizeNaverMinuteBars(rawList, intervalMinutes = 5) {
  if (!Array.isArray(rawList) || !rawList.length) return [];
  const sorted = [...rawList]
    .filter((c) => c && (c.localDateTime || c.localDate))
    .sort((a, b) => String(a.localDateTime || a.localDate).localeCompare(String(b.localDateTime || b.localDate)));

  // Convert cumulative intraday volume to per-bar delta if monotonic within same day
  let prevDay = null;
  let prevAccVol = 0;
  const oneMin = [];
  for (const c of sorted) {
    const dt = String(c.localDateTime || c.localDate);
    if (dt.length < 12) continue;
    const dayKey = dt.slice(0, 8);
    const hh = Number(dt.slice(8, 10));
    const mm = Number(dt.slice(10, 12));
    const close = Number(c.currentPrice ?? c.closePrice ?? 0);
    if (!close) continue;
    const open = Number(c.openPrice ?? close);
    const high = Number(c.highPrice ?? Math.max(open, close));
    const low = Number(c.lowPrice ?? Math.min(open, close));
    const rawVol = Number(c.accumulatedTradingVolume ?? c.tradingVolume ?? 0);

    let barVol = rawVol;
    if (dayKey === prevDay) {
      barVol = rawVol >= prevAccVol ? (rawVol - prevAccVol) : rawVol;
    }
    prevDay = dayKey;
    prevAccVol = rawVol;

    oneMin.push({
      dayKey,
      hh,
      mm,
      time: `${dt.slice(4, 6)}-${dt.slice(6, 8)} ${dt.slice(8, 10)}:${dt.slice(10, 12)}`,
      open,
      high,
      low,
      close,
      volume: Math.max(0, barVol)
    });
  }

  if (intervalMinutes <= 1) return oneMin.slice(-240);

  return aggregateCandlesByKey(oneMin, (b) => {
    const totalMin = b.hh * 60 + b.mm;
    const bucket = Math.floor(totalMin / intervalMinutes) * intervalMinutes;
    const bh = String(Math.floor(bucket / 60)).padStart(2, '0');
    const bm = String(bucket % 60).padStart(2, '0');
    return `${b.dayKey.slice(4, 6)}-${b.dayKey.slice(6, 8)} ${bh}:${bm}`;
  }).slice(-240);
}

export async function fetchStock60MinCandles(code) {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const cacheKey = `chart:min60:bundle:${cleanCode}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const today = new Date();
  const start = new Date(today.getTime() - 12 * 86400_000); // 12일치 조회로 정규장 60분봉 25봉 이상 확보
  const startStr = `${formatYmd(start)}0800`;
  const endStr = `${formatYmd(today)}2359`;

  let candles = [];
  let source = '네이버 증권 (60분봉)';
  try {
    const raw = await fetchJsonCached(
      `naver:chart:min12d:${cleanCode}`,
      `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/minute?startDateTime=${startStr}&endDateTime=${endStr}`,
      NAVER_HEADERS,
      45_000,
      'naver'
    );
    candles = normalizeNaverMinuteBars(raw, 60);
  } catch { /* fallback below */ }

  // 네이버 분봉이 21봉 미만이면 Yahoo 60분봉(1개월)으로 보강
  const regularCount = candles.filter((c) => {
    const m = String(c.time || '').match(/\s(\d{2}):(\d{2})$/);
    if (!m) return false;
    const hh = Number(m[1]);
    return hh >= 9 && hh <= 15;
  }).length;

  if (regularCount < 21) {
    for (const suffix of ['.KS', '.KQ']) {
      try {
        const yUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${cleanCode}${suffix}?interval=60m&range=1mo`;
        const yData = await fetchJsonCached(`yahoo:min60:1mo:${cleanCode}${suffix}`, yUrl, YAHOO_HEADERS, 60_000, 'yahoo');
        const res = yData?.chart?.result?.[0];
        const ts = res?.timestamp || [];
        const q = res?.indicators?.quote?.[0] || {};
        const list = [];
        for (let i = 0; i < ts.length; i++) {
          const c = q.close?.[i];
          if (typeof c !== 'number') continue;
          const d = new Date(ts[i] * 1000);
          const kst = d.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
          list.push({
            time: kst.slice(5, 16),
            open: Math.round(q.open?.[i] ?? c),
            high: Math.round(q.high?.[i] ?? c),
            low: Math.round(q.low?.[i] ?? c),
            close: Math.round(c),
            volume: Math.round(q.volume?.[i] ?? 0)
          });
        }
        if (list.length > candles.length) {
          candles = list.slice(-180);
          source = 'Yahoo Finance (60분봉)';
          break;
        }
      } catch { /* try next suffix */ }
    }
  }

  const payload = { candles, source };
  cache.set(cacheKey, { data: payload, expiresAt: now + 45_000 });
  return payload;
}

export async function fetchStockChartByTimeframe(code, tf = 'day') {
  const cleanCode = String(code).replace(/^A/i, '').trim();
  const validTf = ['day', 'week', 'month', 'min1', 'min3', 'min5', 'min15', 'min30', 'min60'].includes(tf) ? tf : 'day';
  const tfLabels = {
    day: '일봉',
    week: '주봉',
    month: '월봉',
    min1: '1분봉',
    min3: '3분봉',
    min5: '5분봉',
    min15: '15분봉',
    min30: '30분봉',
    min60: '60분봉'
  };

  const today = new Date();
  const endStr = `${formatYmd(today)}2359`;

  if (validTf === 'min60') {
    const res60 = await fetchStock60MinCandles(cleanCode);
    return {
      code: cleanCode,
      tf: validTf,
      label: tfLabels[validTf],
      count: res60.candles.length,
      source: res60.source,
      candles: res60.candles
    };
  }

  if (validTf.startsWith('min')) {
    const interval = Number(validTf.replace('min', '')) || 5;
    const start = new Date(today.getTime() - 7 * 86400_000);
    const startStr = `${formatYmd(start)}0800`;
    let candles = [];
    let source = '네이버 증권 (KRX · NXT 분봉)';
    try {
      const raw = await fetchJsonCached(
        `naver:chart:min:${cleanCode}`,
        `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/minute?startDateTime=${startStr}&endDateTime=${endStr}`,
        NAVER_HEADERS,
        15_000,
        'naver'
      );
      candles = normalizeNaverMinuteBars(raw, interval);
    } catch { /* try Yahoo fallback below */ }

    // Yahoo Finance intraday fallback if Naver minute API returns empty
    if (!candles.length) {
      const yInterval = interval <= 1 ? '1m' : interval <= 5 ? '5m' : interval <= 15 ? '15m' : interval <= 30 ? '30m' : '60m';
      for (const suffix of ['.KS', '.KQ']) {
        try {
          const yUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${cleanCode}${suffix}?interval=${yInterval}&range=5d`;
          const yData = await fetchJsonCached(`yahoo:min:${cleanCode}:${yInterval}`, yUrl, YAHOO_HEADERS, 20_000, 'yahoo');
          const res = yData?.chart?.result?.[0];
          const ts = res?.timestamp || [];
          const q = res?.indicators?.quote?.[0] || {};
          const list = [];
          for (let i = 0; i < ts.length; i++) {
            const c = q.close?.[i];
            if (typeof c !== 'number') continue;
            const d = new Date(ts[i] * 1000);
            const kst = d.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' });
            list.push({
              time: kst.slice(5, 16),
              open: Math.round(q.open?.[i] ?? c),
              high: Math.round(q.high?.[i] ?? c),
              low: Math.round(q.low?.[i] ?? c),
              close: Math.round(c),
              volume: Math.round(q.volume?.[i] ?? 0)
            });
          }
          if (list.length) {
            candles = list.slice(-240);
            source = 'Yahoo Finance (분봉)';
            break;
          }
        } catch { /* try next suffix */ }
      }
    }

    return {
      code: cleanCode,
      tf: validTf,
      label: tfLabels[validTf],
      count: candles.length,
      source,
      candles
    };
  }

  // Day / Week / Month
  const lookbackDays = validTf === 'month' ? 4000 : validTf === 'week' ? 1600 : 340;
  const start = new Date(today.getTime() - lookbackDays * 86400_000);
  const startStr = `${formatYmd(start)}0000`;
  const endpointType = validTf; // 'day' | 'week' | 'month'

  let candles = [];
  let source = `네이버 증권 (KRX ${tfLabels[validTf]})`;
  try {
    const raw = await fetchJsonCached(
      `naver:chart:${endpointType}:${cleanCode}`,
      `https://api.stock.naver.com/chart/domestic/item/${cleanCode}/${endpointType}?startDateTime=${startStr}&endDateTime=${endStr}`,
      NAVER_HEADERS,
      endpointType === 'day' ? 30_000 : 120_000,
      'naver'
    );
    if (Array.isArray(raw) && raw.length) {
      candles = raw
        .map(normalizeNaverDateBar)
        .filter((c) => c.close > 0)
        .sort((a, b) => a.time.localeCompare(b.time))
        .slice(-240);
    }
  } catch { /* fallback aggregation below if week/month failed */ }

  if (!candles.length && (validTf === 'week' || validTf === 'month')) {
    const dailyRaw = await fetchStockDailyCandles(cleanCode, 900).catch(() => []);
    const daily = dailyRaw.map(normalizeNaverDateBar).filter((c) => c.close > 0).sort((a, b) => a.time.localeCompare(b.time));
    if (validTf === 'month') {
      candles = aggregateCandlesByKey(daily, (c) => c.time.slice(0, 7));
    } else {
      candles = aggregateCandlesByKey(daily, (c) => {
        const dt = new Date(`${c.time}T00:00:00Z`);
        const day = dt.getUTCDay() || 7;
        dt.setUTCDate(dt.getUTCDate() - day + 1);
        return dt.toISOString().slice(0, 10);
      });
    }
    source = `네이버 증권 일봉 집계 (${tfLabels[validTf]})`;
  }

  return {
    code: cleanCode,
    tf: validTf,
    label: tfLabels[validTf],
    count: candles.length,
    source,
    candles
  };
}

export async function fetchVolumeTopRankings() {
  const kstSession = getKstMarketSession();
  const [vKospi, vKosdaq] = await Promise.all([
    fetchJsonCached('naver:quantTop:KOSPI', 'https://m.stock.naver.com/api/stocks/quantTop/KOSPI?page=1&pageSize=50', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] })),
    fetchJsonCached('naver:quantTop:KOSDAQ', 'https://m.stock.naver.com/api/stocks/quantTop/KOSDAQ?page=1&pageSize=50', NAVER_HEADERS, 20_000, 'naver').catch(() => ({ stocks: [] }))
  ]);
  const krxList = [
    ...(vKospi.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSPI')),
    ...(vKosdaq.stocks || []).filter((s) => !isEtfOrEtn(s)).map((s) => normalizeNaverStockRow(s, 'KOSDAQ'))
  ];
  if (krxList.length === 0 || kstSession.isPreMarket) {
    const nxtQuant = await fetchNxtMarketStocks('quantTop', 'ALL', 100).catch(() => []);
    const activeNxt = nxtQuant.filter((s) => (s.volume ?? 0) > 0);
    if (activeNxt.length > 0) return activeNxt;
  }
  return krxList;
}

function getKstBizdate() {
  return new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 10).replace(/-/g, '');
}

function parseNaverNewTrendRow(row, isFutures = false) {
  const amounts = Array.isArray(row?.netAmounts) ? row.netAmounts : [];
  const byGubun = new Map();
  for (const item of amounts) {
    byGubun.set(String(item.investorGubun || ''), item);
  }

  const instCodes = ['1000', '2000', '3000', '3100', '4000', '5000', '6000'];

  if (isFutures) {
    // For marketType=FUT:
    // diffValue, buyQuant, sellQuant are in contracts (계약)
    // buyPrice, sellPrice are in million KRW (백만원) -> (buyPrice - sellPrice) / 100 = 억원
    const getFut = (code) => {
      const it = byGubun.get(code);
      if (!it) return { contracts: 0, buyContracts: 0, sellContracts: 0, amountEok: 0 };
      const contracts = parseNum(it.diffValue) ?? 0;
      const buyContracts = parseNum(it.buyQuant) ?? 0;
      const sellContracts = parseNum(it.sellQuant) ?? 0;
      const buyP = parseNum(it.buyPrice) ?? 0;
      const sellP = parseNum(it.sellPrice) ?? 0;
      const amountEok = Number(((buyP - sellP) / 100).toFixed(1));
      return { contracts, buyContracts, sellContracts, amountEok };
    };

    const foreign = getFut('9000');
    const indiv = getFut('8000');
    let instContracts = 0;
    let instBuyP = 0;
    let instSellP = 0;
    for (const c of instCodes) {
      const it = byGubun.get(c);
      if (!it) continue;
      instContracts += parseNum(it.diffValue) ?? 0;
      instBuyP += parseNum(it.buyPrice) ?? 0;
      instSellP += parseNum(it.sellPrice) ?? 0;
    }
    const instAmountEok = Number(((instBuyP - instSellP) / 100).toFixed(1));
    const finInvest = getFut('1000');
    const pension = getFut('6000');
    const otherCorp = getFut('7100');

    return {
      bizdate: String(row.bizdate || ''),
      time: String(row.time || ''),
      foreignContracts: foreign.contracts,
      foreignBuyContracts: foreign.buyContracts,
      foreignSellContracts: foreign.sellContracts,
      foreignAmountEok: foreign.amountEok,
      indivContracts: indiv.contracts,
      indivAmountEok: indiv.amountEok,
      instContracts,
      instAmountEok,
      finInvestContracts: finInvest.contracts,
      pensionContracts: pension.contracts,
      otherCorpContracts: otherCorp.contracts
    };
  }

  // For marketType=KOSPI / KOSDAQ: diffValue is in KRW (원) -> / 1e8 = 억원
  const getEok = (code) => {
    const it = byGubun.get(code);
    const val = parseNum(it?.diffValue);
    return val !== null ? Number((val / 1e8).toFixed(1)) : 0;
  };
  let instWon = 0;
  for (const c of instCodes) {
    const it = byGubun.get(c);
    if (it) instWon += parseNum(it.diffValue) ?? 0;
  }
  return {
    bizdate: String(row.bizdate || ''),
    time: String(row.time || ''),
    foreignAmountEok: getEok('9000'),
    indivAmountEok: getEok('8000'),
    instAmountEok: Number((instWon / 1e8).toFixed(1))
  };
}

function formatTrendDateLabel(bizdate) {
  const s = String(bizdate || '');
  if (/^\d{8}$/.test(s)) return `${s.slice(2, 4)}.${s.slice(4, 6)}.${s.slice(6, 8)}`;
  return s;
}

function formatTrendTimeLabel(timeStr) {
  const s = String(timeStr || '');
  if (/^\d{4,6}$/.test(s)) return `${s.slice(0, 2)}:${s.slice(2, 4)}`;
  return s;
}

export async function fetchNaverInvestorOptionsTrend() {
  const cacheKey = 'naver:options:investorTrend';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  const bizdate = getKstBizdate();
  const trendHeaders = {
    ...NAVER_HEADERS,
    Referer: 'https://stock.naver.com/market/stock/kr/trend/trader'
  };

  const fetchMarketTrend = async (marketType, isIntraday = false, pageSize = 25) => {
    const endpoint = isIntraday
      ? 'https://stock.naver.com/api/domestic/market/trend/time'
      : 'https://stock.naver.com/api/domestic/market/trend/daily';
    const url = `${endpoint}?tradeType=KRX&marketType=${marketType}&bizdate=${bizdate}&startIdx=0&pageSize=${pageSize}`;
    const res = await fetch(url, {
      headers: trendHeaders,
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const list = Array.isArray(json?.content) ? json.content : [];
    const isFut = marketType === 'FUT';
    return list.map((row) => parseNaverNewTrendRow(row, isFut));
  };

  try {
    const [futDay, futTime, kospiDay, kospiTime, kosdaqDay, quickFutSnap] = await Promise.all([
      fetchMarketTrend('FUT', false, 25).catch(() => []),
      fetchMarketTrend('FUT', true, 40).catch(() => []),
      fetchMarketTrend('KOSPI', false, 25).catch(() => []),
      fetchMarketTrend('KOSPI', true, 40).catch(() => []),
      fetchMarketTrend('KOSDAQ', false, 25).catch(() => []),
      fetchJsonCached('naver:index:FUT:trend', 'https://m.stock.naver.com/api/index/FUT/trend', NAVER_HEADERS, 15_000, 'naver').catch(() => null)
    ]);

    const ok = futDay.length > 0 || futTime.length > 0 || Boolean(quickFutSnap?.foreignValue);
    if (ok) recordHealth('naver', true, Date.now() - t0);

    const kospiDayMap = new Map(kospiDay.map((r) => [r.bizdate, r]));
    const kosdaqDayMap = new Map(kosdaqDay.map((r) => [r.bizdate, r]));
    const kospiTimeMap = new Map(kospiTime.map((r) => [r.time.slice(0, 4), r]));

    // Build daily series driven by FUT rows (newest first)
    const daily = futDay.map((f) => {
      const k = kospiDayMap.get(f.bizdate);
      const kq = kosdaqDayMap.get(f.bizdate);
      return {
        bizdate: f.bizdate,
        label: formatTrendDateLabel(f.bizdate),
        // Legacy call/put fields kept as null because Naver discontinued sosok=04/05 (HTTP 410)
        callForeign: null, callInst: null, callIndiv: null,
        putForeign: null, putInst: null, putIndiv: null,
        futForeign: f.foreignAmountEok,
        futInst: f.instAmountEok,
        futIndiv: f.indivAmountEok,
        futForeignContracts: f.foreignContracts,
        futForeignBuyContracts: f.foreignBuyContracts,
        futForeignSellContracts: f.foreignSellContracts,
        futInstContracts: f.instContracts,
        futIndivContracts: f.indivContracts,
        futFinInvestContracts: f.finInvestContracts,
        futPensionContracts: f.pensionContracts,
        kospiForeign: k?.foreignAmountEok ?? 0,
        kospiInst: k?.instAmountEok ?? 0,
        kospiIndiv: k?.indivAmountEok ?? 0,
        kosdaqForeign: kq?.foreignAmountEok ?? 0
      };
    });

    // If FUT daily failed but quick snapshot exists, synthesize 1 current-day row
    if (daily.length === 0 && quickFutSnap?.foreignValue) {
      const bd = String(quickFutSnap.bizdate || bizdate);
      const k = kospiDayMap.get(bd);
      const kq = kosdaqDayMap.get(bd);
      daily.push({
        bizdate: bd,
        label: formatTrendDateLabel(bd),
        callForeign: null, callInst: null, callIndiv: null,
        putForeign: null, putInst: null, putIndiv: null,
        futForeign: parseNum(quickFutSnap.foreignValue) ?? 0,
        futInst: parseNum(quickFutSnap.institutionalValue) ?? 0,
        futIndiv: parseNum(quickFutSnap.personalValue) ?? 0,
        futForeignContracts: null,
        futForeignBuyContracts: null,
        futForeignSellContracts: null,
        futInstContracts: null,
        futIndivContracts: null,
        futFinInvestContracts: null,
        futPensionContracts: null,
        kospiForeign: k?.foreignAmountEok ?? 0,
        kospiInst: k?.instAmountEok ?? 0,
        kospiIndiv: k?.indivAmountEok ?? 0,
        kosdaqForeign: kq?.foreignAmountEok ?? 0
      });
    }

    // Build intraday series driven by FUT time rows (newest first; FUT is 20-min delayed)
    const intraday = futTime.map((f) => {
      const hhmm = f.time.slice(0, 4);
      const k = kospiTimeMap.get(hhmm);
      return {
        bizdate: f.bizdate,
        label: formatTrendTimeLabel(f.time),
        callForeign: null, callInst: null, callIndiv: null,
        putForeign: null, putInst: null, putIndiv: null,
        futForeign: f.foreignAmountEok,
        futInst: f.instAmountEok,
        futIndiv: f.indivAmountEok,
        futForeignContracts: f.foreignContracts,
        futForeignBuyContracts: f.foreignBuyContracts,
        futForeignSellContracts: f.foreignSellContracts,
        futInstContracts: f.instContracts,
        futIndivContracts: f.indivContracts,
        kospiForeign: k?.foreignAmountEok ?? null
      };
    });

    const latestKospiIntraday = kospiTime[0]
      ? {
          time: formatTrendTimeLabel(kospiTime[0].time),
          kospiForeign: kospiTime[0].foreignAmountEok,
          kospiInst: kospiTime[0].instAmountEok,
          kospiIndiv: kospiTime[0].indivAmountEok
        }
      : null;

    const payload = {
      ok,
      optionsAvailable: false,
      optionsUnavailableReason: '네이버 증권 개편으로 구형 콜·풋옵션 투자자별 페이지(investorDealTrendDay.nhn)가 종료(HTTP 410)되어, 신형 Npay 증권 KRX 코스피200 선물·현물 투자자별 매매동향 API로 연동됩니다.',
      asOf: new Date().toISOString(),
      unit: '억원',
      source: 'Npay 증권 투자자별 매매동향 API (KRX 코스피200 선물 · 현물)',
      sourceUrl: 'https://stock.naver.com/market/stock/kr/trend/trader',
      latestKospiIntraday,
      daily: daily.slice(0, 20),
      intraday: intraday.slice(0, 36)
    };
    cache.set(cacheKey, { data: payload, expiresAt: now + 20_000 });
    return payload;
  } catch (err) {
    if (hit) return hit.data;
    return {
      ok: false,
      optionsAvailable: false,
      asOf: new Date().toISOString(),
      unit: '억원',
      source: 'Npay 증권 투자자별 매매동향',
      sourceUrl: 'https://stock.naver.com/market/stock/kr/trend/trader',
      latestKospiIntraday: null,
      daily: [],
      intraday: [],
      error: err.message
    };
  }
}

// ---------- 14. KRX Main Portal (한국거래소 공식 포털: www.krx.co.kr/main/main.jsp) ----------
function normalizeKrxUrl(rawUrl, fallback = 'https://www.krx.co.kr/main/main.jsp') {
  if (!rawUrl) return fallback;
  let u = decodeHtmlEntities(String(rawUrl).trim());
  if (u.startsWith('/')) u = `https://www.krx.co.kr${u}`;
  if (/^http:\/\/[a-z0-9.-]*krx\.co\.kr/i.test(u)) {
    u = u.replace(/^http:\/\//i, 'https://');
  }
  return u;
}

function parseKrxMainIndices(html) {
  const indices = [];
  const re = /class="index-name">([^<]+)<\/span>[\s\S]*?class="index-price">([^<]+)<\/span>[\s\S]*?<span\s+class="([^"]*)">([^<]+)<\/span>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    const name = stripHtml(m[1]);
    const priceText = stripHtml(m[2]);
    const cls = String(m[3] || '').toLowerCase();
    const chgText = stripHtml(m[4]);
    const price = parseNum(priceText);
    const nums = chgText.match(/([\d,.]+)\s*\(([\d,.]+)%?\)/);
    let change = nums ? parseNum(nums[1]) : null;
    let changeRate = nums ? parseNum(nums[2]) : null;
    const isDown = cls.includes('down') || chgText.includes('▼') || chgText.includes('-');
    const isUp = cls.includes('up') || chgText.includes('▲') || chgText.includes('+');
    let direction = 'UNCHANGED';
    if (isDown) {
      direction = 'FALLING';
      if (change !== null) change = -Math.abs(change);
      if (changeRate !== null) changeRate = -Math.abs(changeRate);
    } else if (isUp) {
      direction = 'RISING';
      if (change !== null) change = Math.abs(change);
      if (changeRate !== null) changeRate = Math.abs(changeRate);
    }
    indices.push({
      name,
      price,
      priceText,
      change,
      changeRate,
      changeRaw: chgText,
      direction,
      source: '한국거래소 (KRX)',
      sourceUrl: 'https://www.krx.co.kr/main/main.jsp'
    });
  }
  return indices;
}

function parseKrxMarketInvestors(html) {
  const markets = {
    STK: { code: 'STK', name: 'KOSPI (유가증권)', unit: '억원', rows: [] },
    KSQ: { code: 'KSQ', name: 'KOSDAQ (코스닥)', unit: '억원', rows: [] },
    KNX: { code: 'KNX', name: 'KONEX (코넥스)', unit: '억원', rows: [] },
    FU: { code: 'FU', name: '파생상품 (선물)', unit: '억원', rows: [] }
  };
  let baseDate = null;
  const re = /var\s+jsonData\s*=\s*(\{"invest":\[[\s\S]*?\]\})\s*;/g;
  let m;
  while ((m = re.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(m[1]);
      const list = Array.isArray(parsed?.invest) ? parsed.invest : [];
      for (const row of list) {
        const g = String(row.gubun || '').toUpperCase();
        if (row.bzDd && /^\d{8}$/.test(String(row.bzDd))) {
          baseDate = `${String(row.bzDd).slice(0, 4)}-${String(row.bzDd).slice(4, 6)}-${String(row.bzDd).slice(6, 8)}`;
        }
        if (markets[g]) {
          markets[g].rows.push({
            investor: row.typ_nm || '-',
            bid: parseNum(row.bid) ?? 0,
            ask: parseNum(row.ask) ?? 0,
            net: parseNum(row.net) ?? 0
          });
        }
      }
    } catch { /* skip malformed block */ }
  }
  return { baseDate, markets };
}

function parseKrxListingSection(html) {
  const numAfter = (regex) => {
    const m = html.match(regex);
    return m ? parseNum(m[1]) : null;
  };
  const companyCounts = {
    total: numAfter(/class="total-com"[\s\S]*?class="count">\s*([\d,]+)/i),
    kospi: numAfter(/class="com-name-list"[\s\S]*?코스피\s*<span>([\d,]+)<\/span>/i),
    kosdaq: numAfter(/class="com-name-list"[\s\S]*?코스닥\s*<span>([\d,]+)<\/span>/i),
    konex: numAfter(/class="com-name-list"[\s\S]*?코넥스\s*<span>([\d,]+)<\/span>/i)
  };
  const marketCapTrillion = {
    total: numAfter(/class="total-val"[\s\S]*?class="count">\s*([\d,]+)/i),
    kospi: numAfter(/class="val-name-list"[\s\S]*?코스피\s*<span>([\d,]+)<\/span>/i),
    kosdaq: numAfter(/class="val-name-list"[\s\S]*?코스닥\s*<span>([\d,]+)<\/span>/i),
    konex: numAfter(/class="val-name-list"[\s\S]*?코넥스\s*<span>([\d,]+)<\/span>/i)
  };

  let latestListing = null;
  const nlMatch = html.match(/class="new-listing"[\s\S]*?<a\s+href="([^"]+)"[\s\S]*?class="[^"]*list-isu">([^<]+)<\/span>[\s\S]*?class="list-dd">([^<]+)<\/span>/i);
  if (nlMatch) {
    latestListing = {
      title: stripHtml(nlMatch[2]),
      date: stripHtml(nlMatch[3]),
      url: normalizeKrxUrl(nlMatch[1], 'https://listing.krx.co.kr/contents/LST/01/01020000/LST01020000.jsp')
    };
  }

  const disclosures = [];
  const cbBlock = html.match(/class="listing-info-cb"[\s\S]*?<\/ul>/i)?.[0] || '';
  const liRe = /<li>[\s\S]*?<a\s+href="([^"]+)"[^>]*>[\s\S]*?<span[^>]*>([^<]+)<\/span>\s*<span[^>]*>([^<]+)<\/span>/gi;
  let dm;
  while ((dm = liRe.exec(cbBlock)) !== null) {
    disclosures.push({
      company: stripHtml(dm[2]),
      title: stripHtml(dm[3]),
      url: normalizeKrxUrl(dm[1], 'https://kind.krx.co.kr/'),
      source: 'KRX 상장공시'
    });
  }

  return { companyCounts, marketCapTrillion, latestListing, disclosures };
}

export async function fetchKrxMainPortalData() {
  const cacheKey = 'krx:main:portal';
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const t0 = Date.now();
  const postJson = async (url) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...KRX_MAIN_HEADERS, 'X-Requested-With': 'XMLHttpRequest' },
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };
  const getText = async (url) => {
    const res = await fetch(url, {
      headers: KRX_MAIN_HEADERS,
      signal: AbortSignal.timeout(9000)
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.text();
  };

  try {
    const [mainHtml, marketHtml, listingHtml, notiMarket, notiNews, notiReg, briefsJson] = await Promise.all([
      getText('https://www.krx.co.kr/main/main.jsp'),
      getText('https://www.krx.co.kr/main/market.jsp').catch(() => ''),
      getText('https://www.krx.co.kr/main/listing.jsp').catch(() => ''),
      postJson('https://www.krx.co.kr/main/main.jspx?cmd=noti_info&obj=market').catch(() => ({ output: [] })),
      postJson('https://www.krx.co.kr/main/main.jspx?cmd=noti_info&obj=news').catch(() => ({ output: [] })),
      postJson('https://www.krx.co.kr/main/main.jspx?cmd=noti_info&obj=reg').catch(() => ({ output: [] })),
      postJson('https://www.krx.co.kr/main/main.jspx?cmd=market_notice').catch(() => ({ output: [] }))
    ]);

    const indices = parseKrxMainIndices(mainHtml);
    const investorFlow = parseKrxMarketInvestors(marketHtml);
    const listing = parseKrxListingSection(listingHtml);

    const mapNoti = (arr, category, fallbackUrl) => {
      const seen = new Set();
      const out = [];
      for (const item of (Array.isArray(arr) ? arr : [])) {
        const date = stripHtml(item.wrt_dd || '');
        const title = stripHtml(item.title || '');
        const url = normalizeKrxUrl(item.url, fallbackUrl);
        const key = `${date}|${title}`;
        if (!title || seen.has(key)) continue;
        seen.add(key);
        out.push({ date, title, category, url, source: '한국거래소 (KRX)' });
      }
      return out;
    };

    const marketNotices = mapNoti(notiMarket?.output, '시장운영공지', 'https://data.krx.co.kr/contents/MDC/COMS/board/MDCCOMS010_S1.cmd?boardId=MDCINFO004');
    const pressReleases = mapNoti(notiNews?.output, 'KRX 보도자료', 'https://open.krx.co.kr/contents/OPN/05/05000000/OPN05000000.jsp');
    const regulationNotices = mapNoti(notiReg?.output, '규정예고', 'https://rule.krx.co.kr/out/index.do?param1=F');

    const briefs = (Array.isArray(briefsJson?.output) ? briefsJson.output : []).map((b) => ({
      ord: b.ord,
      title: stripHtml(b.title || ''),
      bbsSeq: b.bbsSeq || '',
      bbsId: b.bbsId || '',
      url: 'https://data.krx.co.kr/contents/MDC/MGZN/publication/MDCMGZN001.cmd?menuId=MDCMGZN004',
      source: 'KRX 간행물'
    })).filter((x) => x.title);

    const hasCoreData = indices.length > 0 || marketNotices.length > 0 || pressReleases.length > 0;
    recordHealth('krxMain', hasCoreData, Date.now() - t0, hasCoreData ? null : 'KRX 메인 데이터 파싱 결과 없음');

    const payload = {
      ok: hasCoreData,
      asOf: new Date().toISOString(),
      source: '한국거래소 (KRX)',
      sourceUrl: 'https://www.krx.co.kr/main/main.jsp',
      indices,
      investorFlow,
      listing,
      marketNotices,
      pressReleases,
      regulationNotices,
      briefs
    };

    cache.set(cacheKey, { data: payload, expiresAt: now + 30_000 });
    return payload;
  } catch (err) {
    recordHealth('krxMain', false, Date.now() - t0, err.message);
    if (hit) return hit.data;
    return {
      ok: false,
      asOf: new Date().toISOString(),
      source: '한국거래소 (KRX)',
      sourceUrl: 'https://www.krx.co.kr/main/main.jsp',
      indices: [],
      investorFlow: { baseDate: null, markets: {} },
      listing: { companyCounts: {}, marketCapTrillion: {}, latestListing: null, disclosures: [] },
      marketNotices: [],
      pressReleases: [],
      regulationNotices: [],
      briefs: [],
      error: err.message
    };
  }
}

// ---------- 15. Extended Multi-Day Investor History & Index Daily Candles (Semi / ETF / Index Long-Short) ----------
function normalizeDateIso(raw) {
  if (!raw) return '';
  const digits = String(raw).replace(/\D/g, '');
  if (digits.length >= 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return String(raw).slice(0, 10);
}

export async function fetchStockInvestorHistory(code, targetDays = 75) {
  const cleanCode = String(code || '').replace(/^A/i, '').trim();
  if (!cleanCode) return [];
  const cacheKey = `inv:hist:${cleanCode}:${targetDays}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const pagesNeeded = Math.max(1, Math.min(4, Math.ceil(targetDays / 30)));
  const daumPages = [];
  for (let p = 1; p <= pagesNeeded; p++) {
    daumPages.push(
      fetchJsonCached(
        `daum:inv:${cleanCode}:p${p}`,
        `https://finance.daum.net/api/investor/days?symbolCode=A${cleanCode}&perPage=30&page=${p}`,
        DAUM_HEADERS,
        90_000,
        'daum'
      )
        .then((r) => (Array.isArray(r?.data) ? r.data : []))
        .catch(() => [])
    );
  }

  const naverTrendPromise = fetchJsonCached(
    `naver:trend:${cleanCode}:${targetDays}`,
    `https://m.stock.naver.com/api/stock/${cleanCode}/trend?pageSize=${Math.min(80, targetDays)}&page=1`,
    NAVER_HEADERS,
    60_000,
    'naver'
  )
    .then((r) => (Array.isArray(r) ? r : Array.isArray(r?.dealTrendInfos) ? r.dealTrendInfos : []))
    .catch(() => []);

  const naverIntegPromise = fetchJsonCached(
    `naver:integ:${cleanCode}`,
    `https://m.stock.naver.com/api/stock/${cleanCode}/integration`,
    NAVER_HEADERS,
    60_000,
    'naver'
  )
    .then((r) => (Array.isArray(r?.dealTrendInfos) ? r.dealTrendInfos : []))
    .catch(() => []);

  const [daumChunks, naverTrend, naverInteg] = await Promise.all([
    Promise.all(daumPages),
    naverTrendPromise,
    naverIntegPromise
  ]);

  const byDate = new Map();

  // 1) Load Daum rows first (deep multi-page history)
  for (const row of daumChunks.flat()) {
    const date = normalizeDateIso(row.date);
    if (!date) continue;
    const closePrice = parseNum(row.tradePrice);
    const foreignQty = parseNum(row.foreignStraightPurchaseVolume) ?? 0;
    const instQty = parseNum(row.institutionStraightPurchaseVolume) ?? 0;
    const indivQty = parseNum(row.individualStraightPurchaseVolume);
    const rawRate = parseNum(row.changeRate);
    const changeRate = rawRate !== null ? Number((Math.abs(rawRate) < 1 ? rawRate * 100 : rawRate).toFixed(2)) : null;
    const holdRatio = parseNum(row.foreignOwnSharesRate);
    byDate.set(date, {
      date,
      closePrice,
      changeRate,
      foreignQty,
      instQty,
      indivQty: indivQty ?? -(foreignQty + instQty),
      foreignEok: closePrice ? Number(((foreignQty * closePrice) / 1e8).toFixed(1)) : 0,
      instEok: closePrice ? Number(((instQty * closePrice) / 1e8).toFixed(1)) : 0,
      indivEok: closePrice ? Number((((indivQty ?? -(foreignQty + instQty)) * closePrice) / 1e8).toFixed(1)) : 0,
      foreignHoldRatio: holdRatio !== null ? Number((holdRatio <= 1 ? holdRatio * 100 : holdRatio).toFixed(2)) : null,
      source: 'daum'
    });
  }

  // 2) Overlay / fill from Naver trend + integration (fresher intraday/latest & supports alphanumeric ETF codes)
  const naverRows = [...naverTrend, ...naverInteg];
  for (const d of naverRows) {
    const date = normalizeDateIso(d.bizdate || d.localTradedAt || d.date);
    if (!date) continue;
    const closePrice = parseNum(d.closePrice);
    const foreignQty = parseNum(d.foreignerPureBuyQuant);
    const instQty = parseNum(d.organPureBuyQuant);
    const indivQty = parseNum(d.individualPureBuyQuant);
    if (foreignQty === null && instQty === null) continue;

    const existing = byDate.get(date);
    const effPrice = closePrice ?? existing?.closePrice ?? null;
    const fQ = foreignQty ?? existing?.foreignQty ?? 0;
    const iQ = instQty ?? existing?.instQty ?? 0;
    const pQ = indivQty ?? existing?.indivQty ?? -(fQ + iQ);
    const holdRatio = parseNum(d.foreignerHoldRatio) ?? existing?.foreignHoldRatio ?? null;
    const changeRate = parseNum(d.fluctuationsRatio) ?? existing?.changeRate ?? null;

    byDate.set(date, {
      date,
      closePrice: effPrice,
      changeRate,
      foreignQty: fQ,
      instQty: iQ,
      indivQty: pQ,
      foreignEok: effPrice ? Number(((fQ * effPrice) / 1e8).toFixed(1)) : (existing?.foreignEok ?? 0),
      instEok: effPrice ? Number(((iQ * effPrice) / 1e8).toFixed(1)) : (existing?.instEok ?? 0),
      indivEok: effPrice ? Number(((pQ * effPrice) / 1e8).toFixed(1)) : (existing?.indivEok ?? 0),
      foreignHoldRatio: holdRatio,
      source: existing ? 'daum+naver' : 'naver'
    });
  }

  const sortedAsc = [...byDate.values()]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-targetDays);

  cache.set(cacheKey, { data: sortedAsc, expiresAt: now + 45_000 });
  return sortedAsc;
}

export async function fetchIndexDailyCandles(indexCode = 'KPI200', calendarDays = 160) {
  const cleanCode = String(indexCode || 'KPI200').trim().toUpperCase();
  const today = new Date();
  const start = new Date(today.getTime() - calendarDays * 86400_000);
  const startStr = `${formatYmd(start)}0000`;
  const endStr = `${formatYmd(today)}2359`;
  const raw = await fetchJsonCached(
    `naver:idxchart:${cleanCode}:${calendarDays}`,
    `https://api.stock.naver.com/chart/domestic/index/${cleanCode}/day?startDateTime=${startStr}&endDateTime=${endStr}`,
    NAVER_HEADERS,
    120_000,
    'naver'
  ).catch(() => []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((c) => c && (c.closePrice || c.currentPrice))
    .map((c) => {
      const ld = String(c.localDate || c.localDateTime || '').slice(0, 8);
      return {
        localDate: ld,
        date: ld.length === 8 ? `${ld.slice(0, 4)}-${ld.slice(4, 6)}-${ld.slice(6, 8)}` : ld,
        openPrice: Number(c.openPrice ?? c.closePrice),
        highPrice: Number(c.highPrice ?? c.closePrice),
        lowPrice: Number(c.lowPrice ?? c.closePrice),
        closePrice: Number(c.closePrice ?? c.currentPrice),
        accumulatedTradingVolume: Number(c.accumulatedTradingVolume ?? c.tradingVolume ?? 0)
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function fetchNaverMarketInvestorHistory(days = 65) {
  const cacheKey = `naver:market:invHist:${days}`;
  const now = Date.now();
  const hit = cache.get(cacheKey);
  if (hit && hit.expiresAt > now) return hit.data;

  const bizdate = getKstBizdate();
  const trendHeaders = {
    ...NAVER_HEADERS,
    Referer: 'https://stock.naver.com/market/stock/kr/trend/trader'
  };

  const fetchPages = async (marketType, totalRows) => {
    const pageSize = 35;
    const chunks = [];
    for (let startIdx = 0; startIdx < totalRows; startIdx += pageSize) {
      chunks.push(
        fetch(
          `https://stock.naver.com/api/domestic/market/trend/daily?tradeType=KRX&marketType=${marketType}&bizdate=${bizdate}&startIdx=${startIdx}&pageSize=${pageSize}`,
          { headers: trendHeaders, signal: AbortSignal.timeout(9000) }
        )
          .then((r) => (r.ok ? r.json() : null))
          .then((j) => (Array.isArray(j?.content) ? j.content.map((row) => parseNaverNewTrendRow(row, marketType === 'FUT')) : []))
          .catch(() => [])
      );
    }
    const res = await Promise.all(chunks);
    return res.flat();
  };

  const fetchIntradayLatest = async (marketType) => {
    try {
      const r = await fetch(
        `https://stock.naver.com/api/domestic/market/trend/time?tradeType=KRX&marketType=${marketType}&bizdate=${bizdate}&startIdx=0&pageSize=10`,
        { headers: trendHeaders, signal: AbortSignal.timeout(8000) }
      );
      if (!r.ok) return null;
      const j = await r.json();
      const first = Array.isArray(j?.content) ? j.content[0] : null;
      return first ? parseNaverNewTrendRow(first, marketType === 'FUT') : null;
    } catch {
      return null;
    }
  };

  const [futRows, kospiRows, futIntra, kospiIntra] = await Promise.all([
    fetchPages('FUT', days),
    fetchPages('KOSPI', days),
    fetchIntradayLatest('FUT'),
    fetchIntradayLatest('KOSPI')
  ]);

  const byDate = new Map();
  for (const f of futRows) {
    const date = normalizeDateIso(f.bizdate);
    if (!date) continue;
    byDate.set(date, {
      date,
      bizdate: f.bizdate,
      futForeignEok: f.foreignAmountEok ?? 0,
      futInstEok: f.instAmountEok ?? 0,
      futIndivEok: f.indivAmountEok ?? 0,
      futForeignContracts: f.foreignContracts ?? 0,
      futInstContracts: f.instContracts ?? 0,
      futIndivContracts: f.indivContracts ?? 0,
      kospiForeignEok: 0,
      kospiInstEok: 0,
      kospiIndivEok: 0
    });
  }
  for (const k of kospiRows) {
    const date = normalizeDateIso(k.bizdate);
    if (!date) continue;
    const row = byDate.get(date) || {
      date,
      bizdate: k.bizdate,
      futForeignEok: 0,
      futInstEok: 0,
      futIndivEok: 0,
      futForeignContracts: 0,
      futInstContracts: 0,
      futIndivContracts: 0,
      kospiForeignEok: 0,
      kospiInstEok: 0,
      kospiIndivEok: 0
    };
    row.kospiForeignEok = k.foreignAmountEok ?? 0;
    row.kospiInstEok = k.instAmountEok ?? 0;
    row.kospiIndivEok = k.indivAmountEok ?? 0;
    byDate.set(date, row);
  }

  // Merge live intraday snapshot into today's date if present
  if (futIntra?.bizdate || kospiIntra?.bizdate) {
    const date = normalizeDateIso(futIntra?.bizdate || kospiIntra?.bizdate);
    if (date) {
      const row = byDate.get(date) || {
        date,
        bizdate: futIntra?.bizdate || kospiIntra?.bizdate,
        futForeignEok: 0, futInstEok: 0, futIndivEok: 0,
        futForeignContracts: 0, futInstContracts: 0, futIndivContracts: 0,
        kospiForeignEok: 0, kospiInstEok: 0, kospiIndivEok: 0
      };
      if (futIntra) {
        row.futForeignEok = futIntra.foreignAmountEok ?? row.futForeignEok;
        row.futInstEok = futIntra.instAmountEok ?? row.futInstEok;
        row.futIndivEok = futIntra.indivAmountEok ?? row.futIndivEok;
        row.futForeignContracts = futIntra.foreignContracts ?? row.futForeignContracts;
        row.futInstContracts = futIntra.instContracts ?? row.futInstContracts;
        row.futIndivContracts = futIntra.indivContracts ?? row.futIndivContracts;
        row.intradayFutTime = formatTrendTimeLabel(futIntra.time);
      }
      if (kospiIntra) {
        row.kospiForeignEok = kospiIntra.foreignAmountEok ?? row.kospiForeignEok;
        row.kospiInstEok = kospiIntra.instAmountEok ?? row.kospiInstEok;
        row.kospiIndivEok = kospiIntra.indivAmountEok ?? row.kospiIndivEok;
        row.intradayKospiTime = formatTrendTimeLabel(kospiIntra.time);
      }
      byDate.set(date, row);
    }
  }

  const dailyAsc = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)).slice(-days);
  const payload = {
    ok: dailyAsc.length > 0,
    asOf: new Date().toISOString(),
    dailyAsc,
    latestIntraday: {
      fut: futIntra ? { ...futIntra, timeLabel: formatTrendTimeLabel(futIntra.time) } : null,
      kospi: kospiIntra ? { ...kospiIntra, timeLabel: formatTrendTimeLabel(kospiIntra.time) } : null
    }
  };
  cache.set(cacheKey, { data: payload, expiresAt: now + 25_000 });
  return payload;
}

// ---------- Helpers ----------
function formatYmd(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function formatCompactDatetime(dt) {
  if (!dt) return '';
  const s = String(dt).replace(/\D/g, '');
  if (s.length >= 12) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)} ${s.slice(8, 10)}:${s.slice(10, 12)}`;
  }
  if (s.length === 8) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return String(dt);
}

function stripHtml(s) {
  return decodeHtmlEntities(String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}
