// K-STOCK MASTER — 매수 후보 종목 발굴 엔진 (2단계 필터 + 100점 점수화 + 60분봉 거래량 + 무윗꼬리 분리)
// 1) 거래대금 수급 (20일 평균 대비 150%↑, 장중 시간 보정, 최소 거래대금 하한) + 60분봉 거래량 (20봉 평균 150%↑)
// 2) 3대 기술적 지표 (일목균형표 9·26·52 + 후행스팬 / RSI 9 / MACD 6·13·4)
// 3) 시장 주도 테마 TOP 10 및 테마 내 대장주(1~3위) / 후발주 구분
// 4) 최근 1~7일 호재 뉴스·공시 포착 및 최근 30일 치명적 악재 공시 자동 제외
// 5) 오늘 거래량 상위 종목 중 윗꼬리 없는(무윗꼬리) 종목 자동 분리 정리

import {
  buildStockLinks,
  fetchDomesticRankings,
  fetchKrxKindToday,
  fetchOpenDartRecent,
  fetchStock60MinCandles,
  fetchStockBasic,
  fetchStockChartByTimeframe,
  fetchStockDailyCandles,
  fetchStockDisclosures,
  fetchStockNews,
  fetchThemes,
  fetchThemeStocks,
  fetchVolumeTopRankings,
  getKstMarketSession,
  isEtfOrEtn
} from './fetchers.js';

// ---------- 키워드 규칙 ----------
const POSITIVE_DISCLOSURE_RULES = [
  { tag: '공급계약·수주', regex: /단일판매|공급계약|수주|납품계약|장기공급|본계약|판매ㆍ공급|판매·공급/ },
  { tag: '실적·흑자전환', regex: /영업이익|매출액.*증가|흑자전환|잠정실적|실적.*호조|매출액또는손익구조/ },
  { tag: '신규 시설투자', regex: /신규시설투자|시설투자|공장.*증설|생산설비|증설투자|타법인.*취득/ },
  { tag: '자사주 매입·소각', regex: /자기주식.*취득|자기주식.*소각|자사주.*매입|자사주.*소각|주식소각결정/ },
  { tag: '임상·특허·허가', regex: /임상.*승인|임상.*통과|임상.*결과|품목허가|FDA|특허권.*취득|특허.*취득|기술이전|라이선스/ },
  { tag: '무상증자·배당', regex: /무상증자|현금.*배당|배당.*결정|주식배당/ }
];

const POSITIVE_NEWS_RULES = [
  { tag: '수주·계약', regex: /수주|공급계약|단일판매|납품|본계약|독점.*공급|대규모.*계약/ },
  { tag: '실적 개선', regex: /흑자전환|어닝서프라이즈|영업이익.*급증|실적.*호조|최대.*실적|매출.*급증/ },
  { tag: '신사업·기술', regex: /임상.*통과|FDA|품목허가|특허|세계.*최초|신약|양산|기술이전|개발.*성공|상용화/ },
  { tag: '주주환원·투자', regex: /자사주.*매입|자사주.*소각|시설투자|투자.*유치|지분.*투자|인수합병|M&A|제휴|MOU/ },
  { tag: '정책·테마 수혜', regex: /정부.*정책|국책|지원.*확대|정책.*수혜|예산.*확대|규제.*완화|법안.*통과|수혜.*기대/ }
];

const FATAL_BAD_DISCLOSURE_RULES = [
  { tag: '유상증자', regex: /유상증자(?!.*제3자배정.*완료)|주주배정.*증자|일반공모.*증자/ },
  { tag: 'CB·BW 발행', regex: /전환사채권.*발행|전환사채.*발행|신주인수권부사채.*발행|교환사채.*발행|\bCB\b.*발행|\bBW\b.*발행/ },
  { tag: '불성실 공시', regex: /불성실공시|불성실\s?공시/ },
  { tag: '관리·상폐 우려', regex: /관리종목|상장폐지|감사의견.*거절|감사의견.*한정|자본잠식|회생절차|파산|부도/ },
  { tag: '거래정지·위험', regex: /매매거래정지|주권매매거래정지|투자위험종목|횡령|배임|기소/ },
  { tag: '최대주주 매도·변경', regex: /최대주주.*변경.*수반|최대주주.*지분.*매도|최대주주.*주식.*매도|최대주주.*장내매도/ }
];

const CAUTION_DISCLOSURE_REGEX = /투자경고|투자주의|단기과열|현저한\s?시황변동|조회공시|감자|전환청구권.*행사/;

// ---------- 캐시 및 동시성 헬퍼 ----------
const ENGINE_CACHE = new Map();
let latestBuyCandidatesPayload = null;
let latestStockThemeMap = null;

export function clearBuyCandidateCache() {
  ENGINE_CACHE.clear();
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        results[idx] = await worker(items[idx], idx);
      } catch {
        results[idx] = null;
      }
    }
  });
  await Promise.all(runners);
  return results;
}

function round(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

function isSpacOrPreferred(item) {
  const name = String(item?.name || '');
  const code = String(item?.code || '');
  if (!/^\d{6}$/.test(code)) return true;
  if (/스팩|SPAC|리츠|REIT|인프라|맥쿼리인프라/i.test(name)) return true;
  if (/우$|우B$|우C$|\(전환\)|1우|2우|3우/.test(name)) return true;
  return false;
}

function parseFlexibleDate(str) {
  if (!str) return null;
  const s = String(str).trim();
  // YYYYMMDD or YYYYMMDDHHmm
  const compact = s.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    return new Date(`${compact[1]}-${compact[2]}-${compact[3]}T09:00:00+09:00`);
  }
  // YYYY-MM-DD or YYYY.MM.DD or YYYY/MM/DD
  const sep = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (sep) {
    const mm = String(sep[2]).padStart(2, '0');
    const dd = String(sep[3]).padStart(2, '0');
    return new Date(`${sep[1]}-${mm}-${dd}T09:00:00+09:00`);
  }
  const dt = new Date(s);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function daysAgoKst(dateStr, nowMs = Date.now()) {
  const dt = parseFlexibleDate(dateStr);
  if (!dt) return 999;
  const diffDays = Math.floor((nowMs - dt.getTime()) / 86400_000);
  return Math.max(0, diffDays);
}

// ---------- 장중 시간 보정 계수 ----------
function computeIntradayAdjustment(kstSession) {
  if (!kstSession?.isRegular) {
    return {
      mode: 'EOD_NEXT_DAY',
      modeLabel: '종가 확정 · 익일 매수 후보 기준',
      isIntradayAdjusted: false,
      elapsedMin: 390,
      progressRatio: 1,
      multiplier: 1,
      note: '정규장 마감(또는 휴장) 상태이므로 확정 종가 거래대금을 기준으로 익일 매수 후보를 산출합니다.'
    };
  }

  const hh = Math.floor(kstSession.hhmm / 100);
  const mm = kstSession.hhmm % 100;
  const rawElapsed = (hh * 60 + mm) - (9 * 60); // 09:00 기준 경과 분
  const elapsedMin = Math.max(10, Math.min(390, rawElapsed));
  const linearRatio = elapsedMin / 390;

  // 장 초반(09:00~10:00) 거래 쏠림에 의한 과대 추정을 완화한 비선형 경과 비율
  const progressRatio = Math.min(1, Math.max(0.14, 0.08 + 0.92 * Math.pow(linearRatio, 0.85)));
  const multiplier = round(1 / progressRatio, 2);

  return {
    mode: 'INTRADAY_LIVE',
    modeLabel: `장중 실시간 (시간보정 ×${multiplier} · 5분 자동 갱신)`,
    isIntradayAdjusted: progressRatio < 0.97,
    elapsedMin,
    progressRatio: round(progressRatio, 3),
    multiplier,
    note: `현재 정규장 경과 ${elapsedMin}분(진행률 ${Math.round(progressRatio * 100)}%) 기준으로 당일 예상 거래대금을 환산해 20일 평균과 비교합니다.`
  };
}

// ---------- 기술적 지표 정밀 계산 (일목균형표 · RSI · MACD · 거래대금) ----------
function calcEmaSeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcRsiSeries(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff > 0) gainSum += diff;
    else lossSum += Math.abs(diff);
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? Math.abs(diff) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function midpointAt(highs, lows, endIdx, len) {
  const start = Math.max(0, endIdx - len + 1);
  let maxH = -Infinity;
  let minL = Infinity;
  for (let i = start; i <= endIdx; i++) {
    if (highs[i] > maxH) maxH = highs[i];
    if (lows[i] < minL) minL = lows[i];
  }
  return (maxH + minL) / 2;
}

export function analyzeBuyIndicators(rawCandles, liveStock, intradayAdj, kstSession) {
  if (!Array.isArray(rawCandles) || rawCandles.length < 30) {
    return null;
  }

  const candles = [...rawCandles]
    .filter((c) => c && Number(c.closePrice) > 0)
    .map((c) => {
      const dateCompact = String(c.localDate || '').slice(0, 8);
      const close = Number(c.closePrice);
      const open = Number(c.openPrice || close);
      const high = Number(c.highPrice || Math.max(open, close));
      const low = Number(c.lowPrice || Math.min(open, close));
      const volume = Number(c.accumulatedTradingVolume || 0);
      // 네이버 일봉에 거래대금이 없으면 (시가+고가+저가+종가)/4 * 거래량으로 근사
      const typicalPrice = (open + high + low + close) / 4;
      const tradingValueWon = Number(c.accumulatedTradingValue || 0) || Math.round(typicalPrice * volume);
      return { dateCompact, open, high, low, close, volume, tradingValueWon };
    })
    .sort((a, b) => a.dateCompact.localeCompare(b.dateCompact));

  if (candles.length < 30) return null;

  // 장중/당일 실시간 시세를 마지막 봉에 반영 (프리마켓 08:00~08:59에는 직전 정규장 종가 거래대금 유지)
  const isPreMarket = Boolean(kstSession?.isPreMarket);
  const livePrice = Number(liveStock?.price || 0);
  const liveValWon = isPreMarket ? 0 : Number(liveStock?.tradingValueMillion || 0) * 1_000_000;
  const liveVol = isPreMarket ? 0 : Number(liveStock?.volume || 0);
  const todayCompact = kstSession?.dateCompact || '';
  const lastCandle = candles[candles.length - 1];

  if (!isPreMarket && livePrice > 0) {
    if (lastCandle.dateCompact === todayCompact) {
      lastCandle.close = livePrice;
      if (livePrice > lastCandle.high) lastCandle.high = livePrice;
      if (livePrice < lastCandle.low) lastCandle.low = livePrice;
      if (liveVol > lastCandle.volume) lastCandle.volume = liveVol;
      if (liveValWon > 0) lastCandle.tradingValueWon = liveValWon;
    } else if (kstSession?.isRegular && liveValWon > 0) {
      candles.push({
        dateCompact: todayCompact,
        open: livePrice,
        high: livePrice,
        low: livePrice,
        close: livePrice,
        volume: liveVol,
        tradingValueWon: liveValWon
      });
    }
  }

  const n = candles.length;
  const last = candles[n - 1];
  const prev = candles[n - 2];
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);

  // 1) 거래대금 수급 분석 (당일 vs 직전 20거래일 평균)
  const prev20Slice = candles.slice(Math.max(0, n - 21), n - 1);
  const avg20TradingValueWon = prev20Slice.length > 0
    ? prev20Slice.reduce((sum, c) => sum + c.tradingValueWon, 0) / prev20Slice.length
    : 0;
  const actualTradingValueWon = liveValWon > 0 ? liveValWon : last.tradingValueWon;
  const projectedTradingValueWon = intradayAdj.isIntradayAdjusted
    ? Math.round(actualTradingValueWon / intradayAdj.progressRatio)
    : actualTradingValueWon;

  const actualTradingValueEok = Math.round(actualTradingValueWon / 1e8);
  const projectedTradingValueEok = Math.round(projectedTradingValueWon / 1e8);
  const avg20TradingValueEok = round(avg20TradingValueWon / 1e8, 1);

  const actualRatioPct = avg20TradingValueWon > 0
    ? Math.round((actualTradingValueWon / avg20TradingValueWon) * 100)
    : 0;
  const projectedRatioPct = avg20TradingValueWon > 0
    ? Math.round((projectedTradingValueWon / avg20TradingValueWon) * 100)
    : 0;

  // 2) 일목균형표 (9 · 26 · 52 + 후행스팬)
  const ichimoku = {
    available: false,
    tenkan: null,
    kijun: null,
    spanA: null,
    spanB: null,
    cloudTop: null,
    cloudBottom: null,
    cloudThicknessPct: null,
    chikouAbovePrice: false,
    tenkanAboveKijun: false,
    tenkanCrossRecent: false,
    cloudBreakoutRecent: false,
    nearCloudBreakout: false,
    aboveCloud: false,
    belowCloud: false,
    thickCloudBelow: false,
    statusCode: 'UNKNOWN',
    label: '데이터 부족',
    signal: 'gray'
  };

  if (n >= 78) {
    ichimoku.available = true;
    const getCloudAt = (idx) => {
      const refIdx = idx - 26;
      const t = midpointAt(highs, lows, refIdx, 9);
      const k = midpointAt(highs, lows, refIdx, 26);
      const spanA = (t + k) / 2;
      const spanB = midpointAt(highs, lows, refIdx, 52);
      return {
        tenkan: midpointAt(highs, lows, idx, 9),
        kijun: midpointAt(highs, lows, idx, 26),
        spanA,
        spanB,
        cloudTop: Math.max(spanA, spanB),
        cloudBottom: Math.min(spanA, spanB)
      };
    };

    const cur = getCloudAt(n - 1);
    const prev1 = getCloudAt(n - 2);
    const prev2 = getCloudAt(n - 3);
    const prev3 = getCloudAt(n - 4);

    ichimoku.tenkan = Math.round(cur.tenkan);
    ichimoku.kijun = Math.round(cur.kijun);
    ichimoku.spanA = Math.round(cur.spanA);
    ichimoku.spanB = Math.round(cur.spanB);
    ichimoku.cloudTop = Math.round(cur.cloudTop);
    ichimoku.cloudBottom = Math.round(cur.cloudBottom);
    ichimoku.cloudThicknessPct = round(((cur.cloudTop - cur.cloudBottom) / last.close) * 100, 1);

    // 후행스팬: 당일 종가가 26거래일 전 종가보다 위에 위치
    ichimoku.chikouAbovePrice = last.close > closes[n - 1 - 26];
    ichimoku.tenkanAboveKijun = cur.tenkan >= cur.kijun;
    ichimoku.tenkanCrossRecent = cur.tenkan > cur.kijun && (
      prev1.tenkan <= prev1.kijun || prev2.tenkan <= prev2.kijun || prev3.tenkan <= prev3.kijun
    );

    ichimoku.aboveCloud = last.close > cur.cloudTop;
    ichimoku.belowCloud = last.close < cur.cloudBottom;
    ichimoku.cloudBreakoutRecent = ichimoku.aboveCloud && (
      closes[n - 2] <= prev1.cloudTop ||
      closes[n - 3] <= prev2.cloudTop ||
      closes[n - 4] <= prev3.cloudTop
    );

    const distToCloudTopPct = ((last.close - cur.cloudTop) / cur.cloudTop) * 100;
    ichimoku.nearCloudBreakout = !ichimoku.aboveCloud && distToCloudTopPct >= -4.0 && ichimoku.tenkanAboveKijun;
    ichimoku.thickCloudBelow = ichimoku.belowCloud && (ichimoku.cloudThicknessPct >= 5.0 || distToCloudTopPct <= -7.0);

    if (ichimoku.cloudBreakoutRecent) {
      ichimoku.statusCode = 'BREAKOUT';
      ichimoku.label = '구름대 상향 돌파';
      ichimoku.signal = 'green';
    } else if (ichimoku.aboveCloud && ichimoku.tenkanAboveKijun && ichimoku.chikouAbovePrice) {
      ichimoku.statusCode = 'ALIGNED_ABOVE';
      ichimoku.label = '구름대 위 정배열';
      ichimoku.signal = 'green';
    } else if (ichimoku.aboveCloud) {
      ichimoku.statusCode = 'ABOVE_CLOUD';
      ichimoku.label = '구름대 위 안착';
      ichimoku.signal = 'green';
    } else if (ichimoku.nearCloudBreakout) {
      ichimoku.statusCode = 'NEAR_BREAKOUT';
      ichimoku.label = '구름대 돌파 임박';
      ichimoku.signal = 'yellow';
    } else if (!ichimoku.belowCloud) {
      ichimoku.statusCode = 'INSIDE_CLOUD';
      ichimoku.label = '구름대 내부 탐색';
      ichimoku.signal = 'yellow';
    } else {
      ichimoku.statusCode = 'BELOW_CLOUD';
      ichimoku.label = ichimoku.thickCloudBelow ? '두꺼운 구름대 하단' : '구름대 하단 저항';
      ichimoku.signal = 'red';
    }
  } else if (n >= 52) {
    // 상장 기간이 52~77일인 경우 간이 일목(전환/기준) 계산
    ichimoku.available = true;
    const t = midpointAt(highs, lows, n - 1, 9);
    const k = midpointAt(highs, lows, n - 1, 26);
    ichimoku.tenkan = Math.round(t);
    ichimoku.kijun = Math.round(k);
    ichimoku.tenkanAboveKijun = t >= k;
    ichimoku.chikouAbovePrice = last.close > closes[Math.max(0, n - 27)];
    ichimoku.statusCode = t >= k ? 'NEAR_BREAKOUT' : 'BELOW_CLOUD';
    ichimoku.label = t >= k ? '전환>기준 강세(구름대 형성중)' : '기준선 하회';
    ichimoku.signal = t >= k ? 'yellow' : 'red';
  }

  // 3) RSI (9일 — 단기 민감도 기준)
  const rsiSeries = calcRsiSeries(closes, 9);
  const rsiVal = round(rsiSeries[n - 1], 1);
  const prevRsi = round(rsiSeries[n - 2], 1);
  const prev2Rsi = round(rsiSeries[n - 3], 1);
  const rsiRising = rsiVal !== null && prevRsi !== null && rsiVal > prevRsi;
  const rsiCrossed50 = rsiVal !== null && prevRsi !== null && rsiVal >= 50 && (prevRsi < 50 || (prev2Rsi !== null && prev2Rsi < 50));

  let rsiStatusCode = 'UNKNOWN';
  let rsiLabel = '데이터 부족';
  let rsiSignal = 'gray';
  if (rsiVal !== null) {
    if (rsiVal >= 75) {
      rsiStatusCode = 'OVERHEATED';
      rsiLabel = `${rsiVal} 단기 과열`;
      rsiSignal = 'warn';
    } else if (rsiVal > 70) {
      rsiStatusCode = 'HIGH_STRONG';
      rsiLabel = `${rsiVal} 강세 주의`;
      rsiSignal = 'yellow';
    } else if (rsiVal >= 50 && rsiCrossed50) {
      rsiStatusCode = 'CROSS_50';
      rsiLabel = `${rsiVal} 50선 돌파`;
      rsiSignal = 'green';
    } else if (rsiVal >= 50 && rsiRising) {
      rsiStatusCode = 'RISING_ZONE';
      rsiLabel = `${rsiVal} 상승`;
      rsiSignal = 'green';
    } else if (rsiVal >= 50) {
      rsiStatusCode = 'HEALTHY_ZONE';
      rsiLabel = `${rsiVal} 양호`;
      rsiSignal = 'green';
    } else if (rsiVal >= 45 && rsiRising) {
      rsiStatusCode = 'REBOUND_NEAR_50';
      rsiLabel = `${rsiVal} 50선 접근`;
      rsiSignal = 'yellow';
    } else {
      rsiStatusCode = 'WEAK';
      rsiLabel = `${rsiVal} 약세`;
      rsiSignal = 'red';
    }
  }

  // 4) MACD (6 · 13 · 4 — 단기 추세 전환 기준)
  const ema6 = calcEmaSeries(closes, 6);
  const ema13 = calcEmaSeries(closes, 13);
  const macdRaw = closes.map((_, i) => (ema6[i] !== null && ema13[i] !== null ? ema6[i] - ema13[i] : null));
  const validMacdIndices = [];
  const validMacdValues = [];
  for (let i = 0; i < n; i++) {
    if (macdRaw[i] !== null) {
      validMacdIndices.push(i);
      validMacdValues.push(macdRaw[i]);
    }
  }
  const sigValues = calcEmaSeries(validMacdValues, 4);
  const mLen = validMacdValues.length;
  const macdNow = mLen >= 1 ? validMacdValues[mLen - 1] : null;
  const sigNow = mLen >= 1 ? sigValues[mLen - 1] : null;
  const histNow = (macdNow !== null && sigNow !== null) ? macdNow - sigNow : null;

  const histAt = (back) => {
    const idx = mLen - 1 - back;
    if (idx < 0 || sigValues[idx] === null) return null;
    return validMacdValues[idx] - sigValues[idx];
  };
  const h1 = histAt(1);
  const h2 = histAt(2);
  const h3 = histAt(3);

  const goldenCrossRecent = histNow !== null && histNow > 0 && (
    (h1 !== null && h1 <= 0) ||
    (h2 !== null && h2 <= 0) ||
    (h3 !== null && h3 <= 0)
  );
  const deadCrossRecent = histNow !== null && histNow < 0 && h1 !== null && h1 >= 0;
  const histExpanding = histNow !== null && h1 !== null && histNow > 0 && histNow > h1;
  const histTurningUp = histNow !== null && h1 !== null && histNow > h1;
  const aboveZero = macdNow !== null && macdNow > 0;
  const zeroCrossRecent = macdNow !== null && macdNow > 0 && mLen >= 4 && (
    validMacdValues[mLen - 2] <= 0 || validMacdValues[mLen - 3] <= 0 || validMacdValues[mLen - 4] <= 0
  );

  let macdStatusCode = 'UNKNOWN';
  let macdLabel = '데이터 부족';
  let macdSignal = 'gray';
  if (histNow !== null) {
    if (goldenCrossRecent) {
      macdStatusCode = 'GOLDEN_CROSS';
      macdLabel = aboveZero ? '골든크로스(0선↑)' : '골든크로스';
      macdSignal = 'green';
    } else if (histExpanding) {
      macdStatusCode = 'EXPANDING';
      macdLabel = aboveZero ? '상승 확대(0선↑)' : '상승 확대';
      macdSignal = 'green';
    } else if (histNow > 0) {
      macdStatusCode = 'POSITIVE';
      macdLabel = '시그널 상회';
      macdSignal = 'yellow';
    } else if (deadCrossRecent) {
      macdStatusCode = 'DEAD_CROSS';
      macdLabel = '데드크로스';
      macdSignal = 'red';
    } else if (histTurningUp) {
      macdStatusCode = 'RECOVERING';
      macdLabel = '음봉 축소 반등';
      macdSignal = 'yellow';
    } else {
      macdStatusCode = 'BEARISH';
      macdLabel = '약세 구간';
      macdSignal = 'red';
    }
  }

  // 5) 이동평균 · 당일 캔들 패턴(양봉·윗꼬리·무윗꼬리·20일 평균 대비 거래량)
  const ma5 = closes.slice(-5).reduce((a, b) => a + b, 0) / Math.min(5, n);
  const ma20 = closes.slice(-20).reduce((a, b) => a + b, 0) / Math.min(20, n);
  const avg20Volume = prev20Slice.length > 0
    ? prev20Slice.reduce((sum, c) => sum + (c.volume || 0), 0) / prev20Slice.length
    : 0;
  const actualVolume = liveVol > 0 ? liveVol : last.volume;
  const projectedVolume = intradayAdj.isIntradayAdjusted
    ? Math.round(actualVolume / intradayAdj.progressRatio)
    : actualVolume;
  const volumeRatio20dPct = avg20Volume > 0 ? Math.round((projectedVolume / avg20Volume) * 100) : 0;

  const isBullishCandle = last.close >= last.open;
  const isPositiveChange = (liveStock?.changeRate ?? 0) > 0 || (prev ? last.close > prev.close : false);
  const isUptrend = last.close >= ma20 || (ma5 > ma20 && last.close >= prev.close);
  const candleRange = Math.max(0, last.high - last.low);
  const bodySize = Math.abs(last.close - last.open);
  const upperShadow = Math.max(0, last.high - Math.max(last.open, last.close));
  const lowerShadow = Math.max(0, Math.min(last.open, last.close) - last.low);
  const upperShadowRatio = candleRange > 0 ? upperShadow / candleRange : 0;
  const lowerShadowRatio = candleRange > 0 ? lowerShadow / candleRange : 0;
  const bodyRatio = candleRange > 0 ? bodySize / candleRange : (isBullishCandle ? 1 : 0);
  const upperShadowPct = round(upperShadowRatio * 100, 1);
  const lowerShadowPct = round(lowerShadowRatio * 100, 1);
  const bodyPct = round(bodyRatio * 100, 1);
  const highToCloseDropPct = last.high > 0 ? ((last.high - last.close) / last.high) * 100 : 0;
  const hasLongUpperShadow = upperShadowRatio >= 0.45 && highToCloseDropPct >= 2.8;

  // 무윗꼬리 판정: 반드시 양봉(종가 >= 시가) + 상승 흐름이면서 윗꼬리가 없거나 극미세(캔들 대비 10%↓)
  const isPerfectNoUpperShadow = isBullishCandle && (isPositiveChange || last.close > last.open) && upperShadow === 0;
  const isNoUpperShadow = isBullishCandle && (isPositiveChange || last.close > last.open) && (
    upperShadow === 0 || (upperShadowPct <= 10 && highToCloseDropPct <= 1.8)
  );
  let upperShadowGrade = 'MEDIUM';
  let upperShadowLabel = `윗꼬리 ${upperShadowPct}%`;
  if (!isBullishCandle) {
    upperShadowGrade = 'BEARISH';
    upperShadowLabel = `음봉 (윗꼬리 ${upperShadowPct}%)`;
  } else if (isPerfectNoUpperShadow) {
    upperShadowGrade = 'PERFECT';
    upperShadowLabel = '완전 무윗꼬리 (종가=고가)';
  } else if (isNoUpperShadow) {
    upperShadowGrade = 'NEAR_ZERO';
    upperShadowLabel = `무윗꼬리급 (${upperShadowPct}%)`;
  } else if (upperShadowPct <= 25) {
    upperShadowGrade = 'SHORT';
    upperShadowLabel = `짧은 윗꼬리 (${upperShadowPct}%)`;
  } else if (hasLongUpperShadow) {
    upperShadowGrade = 'LONG';
    upperShadowLabel = `긴 윗꼬리 (${upperShadowPct}%)`;
  }

  const ret5d = n >= 6 ? round(((last.close - closes[n - 6]) / closes[n - 6]) * 100, 2) : null;
  const ret20d = n >= 21 ? round(((last.close - closes[n - 21]) / closes[n - 21]) * 100, 2) : null;

  return {
    asOfDate: `${last.dateCompact.slice(0, 4)}-${last.dateCompact.slice(4, 6)}-${last.dateCompact.slice(6, 8)}`,
    candleCount: n,
    tradingValue: {
      actualWon: actualTradingValueWon,
      projectedWon: projectedTradingValueWon,
      avg20Won: Math.round(avg20TradingValueWon),
      actualEok: actualTradingValueEok,
      projectedEok: projectedTradingValueEok,
      avg20Eok: avg20TradingValueEok,
      actualRatioPct,
      projectedRatioPct,
      ratioMultiple: round(projectedRatioPct / 100, 2),
      isIntradayAdjusted: intradayAdj.isIntradayAdjusted,
      actualVolume,
      projectedVolume,
      avg20Volume: Math.round(avg20Volume),
      volumeRatio20dPct
    },
    ichimoku,
    rsi: {
      period: 9,
      value: rsiVal,
      prevValue: prevRsi,
      delta: (rsiVal !== null && prevRsi !== null) ? round(rsiVal - prevRsi, 1) : null,
      isRising: rsiRising,
      crossed50: rsiCrossed50,
      statusCode: rsiStatusCode,
      label: rsiLabel,
      signal: rsiSignal
    },
    macd: {
      params: '6·13·4',
      fast: 6,
      slow: 13,
      signalPeriod: 4,
      value: round(macdNow, 1),
      signalValue: round(sigNow, 1),
      histogram: round(histNow, 1),
      goldenCrossRecent,
      deadCrossRecent,
      histExpanding,
      aboveZero,
      zeroCrossRecent,
      statusCode: macdStatusCode,
      label: macdLabel,
      signal: macdSignal
    },
    trend: {
      ma5: Math.round(ma5),
      ma20: Math.round(ma20),
      open: Math.round(last.open),
      high: Math.round(last.high),
      low: Math.round(last.low),
      close: Math.round(last.close),
      isBullishCandle,
      isUptrend,
      hasLongUpperShadow,
      isPerfectNoUpperShadow,
      isNoUpperShadow,
      upperShadow: Math.round(upperShadow),
      lowerShadow: Math.round(lowerShadow),
      upperShadowPct,
      lowerShadowPct,
      bodyPct,
      upperShadowGrade,
      upperShadowLabel,
      highToCloseDropPct: round(highToCloseDropPct, 2),
      ret5d,
      ret20d
    }
  };
}

// ---------- 60분봉 거래량 20봉 평균 150% 이상 정밀 분석 ----------
export function analyze60MinVolume(rawCandles60m, kstSession) {
  if (!Array.isArray(rawCandles60m) || rawCandles60m.length < 6) {
    return {
      available: false,
      barCount: Array.isArray(rawCandles60m) ? rawCandles60m.length : 0,
      avg20Period: 0,
      avg20Vol: 0,
      latestVol: 0,
      latestBarTime: '',
      latestRatioPct: 0,
      latestActualRatioPct: 0,
      todayMaxRatioPct: 0,
      todayMaxBarTime: '',
      effectiveRatioPct: 0,
      pass150: false,
      passLatest150: false,
      passTodayPeak150: false,
      signal: 'gray',
      label: '60분봉 데이터 부족'
    };
  }

  // 정규장(09:00~15:59) 60분봉 우선 사용 (프리·애프터 소량 봉으로 인한 왜곡 방지)
  const regularBars = rawCandles60m.filter((c) => {
    const m = String(c?.time || '').match(/\s(\d{2}):(\d{2})$/);
    if (!m) return false;
    const hh = Number(m[1]);
    return hh >= 9 && hh <= 15 && Number(c.close) > 0;
  });
  const bars = regularBars.length >= 6 ? regularBars : rawCandles60m.filter((c) => c && Number(c.close) > 0);
  const n = bars.length;
  if (n < 6) {
    return {
      available: false,
      barCount: n,
      avg20Period: 0,
      avg20Vol: 0,
      latestVol: 0,
      latestBarTime: '',
      latestRatioPct: 0,
      latestActualRatioPct: 0,
      todayMaxRatioPct: 0,
      todayMaxBarTime: '',
      effectiveRatioPct: 0,
      pass150: false,
      passLatest150: false,
      passTodayPeak150: false,
      signal: 'gray',
      label: '60분봉 데이터 부족'
    };
  }

  const calcPrevAvg20 = (idx) => {
    const start = Math.max(0, idx - 20);
    const slice = bars.slice(start, idx);
    if (!slice.length) return { avg: 0, count: 0 };
    const sum = slice.reduce((acc, b) => acc + Number(b.volume || 0), 0);
    return { avg: sum / slice.length, count: slice.length };
  };

  const latestIdx = n - 1;
  const latestBar = bars[latestIdx];
  const { avg: avg20Vol, count: avg20Period } = calcPrevAvg20(latestIdx);
  const latestVol = Number(latestBar.volume || 0);

  // 최신 60분봉이 장중 미완성 봉이거나 15:00(30분) 봉인 경우 시간 비례 환산값도 함께 산출
  let latestProjectedVol = latestVol;
  let isTimeProjected = false;
  const timeMatch = String(latestBar.time || '').match(/^(\d{2}-\d{2})\s(\d{2}):(\d{2})$/);
  const latestDateMd = timeMatch ? timeMatch[1] : String(latestBar.time || '').slice(0, 5);
  const latestHh = timeMatch ? Number(timeMatch[2]) : null;
  const todayMd = kstSession?.datePart ? kstSession.datePart.slice(5, 10) : '';

  if (kstSession?.isRegular && latestDateMd === todayMd && latestHh !== null) {
    const curHh = Math.floor(kstSession.hhmm / 100);
    const curMm = kstSession.hhmm % 100;
    if (curHh === latestHh) {
      const elapsedMin = Math.max(10, Math.min(60, curMm));
      if (elapsedMin < 55) {
        latestProjectedVol = Math.round(latestVol * (60 / elapsedMin));
        isTimeProjected = true;
      }
    }
  } else if (latestHh === 15) {
    // 15:00~15:30 봉은 30분 단위이므로 60분 환산 비율도 참고 계산
    latestProjectedVol = Math.round(latestVol * 2);
    isTimeProjected = true;
  }

  const latestActualRatioPct = avg20Vol > 0 ? Math.round((latestVol / avg20Vol) * 100) : 0;
  const latestProjectedRatioPct = avg20Vol > 0 ? Math.round((latestProjectedVol / avg20Vol) * 100) : 0;
  const latestRatioPct = isTimeProjected ? Math.max(latestActualRatioPct, latestProjectedRatioPct) : latestActualRatioPct;

  // 직전 완성 60분봉 비율
  let prevCompletedRatioPct = 0;
  if (n >= 3) {
    const prevIdx = n - 2;
    const prevAvg = calcPrevAvg20(prevIdx).avg;
    if (prevAvg > 0) {
      prevCompletedRatioPct = Math.round((Number(bars[prevIdx].volume || 0) / prevAvg) * 100);
    }
  }

  // 당일(최신 거래일) 60분봉 중 직전 20봉 평균 대비 최대 거래량 비율
  let todayMaxRatioPct = latestActualRatioPct;
  let todayMaxBarTime = latestBar.time;
  let todayMaxVol = latestVol;
  for (let i = Math.max(1, n - 8); i < n; i++) {
    const b = bars[i];
    if (String(b.time || '').slice(0, 5) !== latestDateMd) continue;
    const { avg } = calcPrevAvg20(i);
    if (avg <= 0) continue;
    let barVol = Number(b.volume || 0);
    if (i === latestIdx && isTimeProjected) {
      barVol = Math.max(barVol, latestProjectedVol);
    }
    const ratio = Math.round((barVol / avg) * 100);
    if (ratio >= todayMaxRatioPct) {
      todayMaxRatioPct = ratio;
      todayMaxBarTime = b.time;
      todayMaxVol = Number(b.volume || 0);
    }
  }

  // 최신 60분봉 및 직전 완성 60분봉 기준으로 20봉 평균 150% 이상 판정 (09:00 장초반 일시 쏠림 후 식은 종목 필터링)
  const effectiveRatioPct = Math.max(latestRatioPct, prevCompletedRatioPct);
  const passLatest150 = latestRatioPct >= 150;
  const passPrev150 = prevCompletedRatioPct >= 150;
  const passTodayPeak150 = todayMaxRatioPct >= 150;
  const pass150 = effectiveRatioPct >= 150;

  let signal = 'red';
  let label = `60분봉 ${effectiveRatioPct}% (150% 미만)`;
  if (effectiveRatioPct >= 300) {
    signal = 'green';
    label = passLatest150
      ? `최신 60분봉 ${latestRatioPct}% 폭발`
      : `직전 60분봉 ${prevCompletedRatioPct}% 폭발`;
  } else if (effectiveRatioPct >= 150) {
    signal = 'green';
    label = passLatest150
      ? `최신 60분봉 ${latestRatioPct}% 충족`
      : `직전 60분봉 ${prevCompletedRatioPct}% 충족`;
  } else if (effectiveRatioPct >= 115) {
    signal = 'yellow';
    label = `60분봉 ${effectiveRatioPct}% (근접)`;
  }

  return {
    available: true,
    barCount: n,
    avg20Period,
    avg20Vol: Math.round(avg20Vol),
    latestVol: Math.round(latestVol),
    latestBarTime: latestBar.time,
    latestRatioPct,
    latestActualRatioPct,
    prevCompletedRatioPct,
    todayMaxRatioPct,
    todayMaxBarTime,
    todayMaxVol: Math.round(todayMaxVol),
    effectiveRatioPct,
    isTimeProjected,
    pass150,
    passLatest150,
    passPrev150,
    passTodayPeak150,
    signal,
    label
  };
}

// ---------- 주도 테마 TOP 10 수집 및 종목↔테마 매핑 ----------
const CORE_THEME_KEYWORDS_REGEX = /반도체|HBM|AI|인공지능|전력|전선|변압기|데이터센터|로봇|방위|방산|우주|항공|조선|원자력|원전|바이오|제약|비만|2차전지|전고체|자율주행|화장품|엔터|게임|스테이블|화폐|구리|유리기판|CXL|온디바이스|드론/;

async function buildLeadingThemesMap() {
  const allThemes = await fetchThemes().catch(() => []);
  if (!allThemes.length) {
    return { topThemes: [], stockThemeMap: new Map(), validThemes: [] };
  }

  // 장중/장마감에는 totalCount >= 3 & 상승률 상위 테마 우선;
  // 장전(08:00~09:00)에는 네이버 테마 API의 totalCount/changeRate가 0으로 초기화되므로 핵심 주도 테마 풀을 직접 조회해 실시간 집계
  const hasActiveMeta = allThemes.some((t) => (t.totalCount ?? 0) >= 3 && Math.abs(t.changeRate ?? 0) > 0.01);
  let candidateThemes;
  if (hasActiveMeta) {
    candidateThemes = [...allThemes]
      .filter((t) => (t.totalCount ?? 0) >= 3)
      .sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999))
      .slice(0, 18);
  } else {
    const keywordMatched = allThemes.filter((t) => CORE_THEME_KEYWORDS_REGEX.test(t.name || ''));
    const rest = allThemes.filter((t) => !CORE_THEME_KEYWORDS_REGEX.test(t.name || ''));
    candidateThemes = [...keywordMatched.slice(0, 18), ...rest.slice(0, 6)].slice(0, 22);
  }

  const themeBundles = await mapWithConcurrency(candidateThemes, 6, async (theme) => {
    const stocks = await fetchThemeStocks(theme.no, false).catch(() => []);
    if (!stocks.length) return null;
    const totalValueEok = Math.round(
      stocks.reduce((sum, s) => sum + ((s.tradingValueMillion ?? 0) / 100), 0)
    );
    const riseCount = stocks.filter((s) => (s.changeRate ?? 0) > 0).length;
    const fallCount = stocks.filter((s) => (s.changeRate ?? 0) < 0).length;
    const avgRate = round(
      stocks.reduce((sum, s) => sum + (s.changeRate ?? 0), 0) / stocks.length,
      2
    );
    const effectiveChangeRate = (theme.changeRate && Math.abs(theme.changeRate) > 0.001)
      ? theme.changeRate
      : avgRate;
    const risingRatio = Math.round((riseCount / stocks.length) * 100);
    // 주도력 점수: 테마 평균 등락률 + 거래대금 규모(로그 스케일) + 상승종목 비율
    const leadScore = (effectiveChangeRate ?? 0) * 6 + Math.log10(Math.max(10, totalValueEok)) * 12 + risingRatio * 0.15;
    return {
      ...theme,
      totalCount: theme.totalCount || stocks.length,
      riseCount: theme.riseCount || riseCount,
      fallCount: theme.fallCount || fallCount,
      changeRate: effectiveChangeRate,
      totalValueEok,
      risingRatio,
      leadScore: round(leadScore, 1),
      stocks
    };
  });

  const validThemes = themeBundles
    .filter((b) => b && b.stocks?.length > 0)
    .sort((a, b) => b.leadScore - a.leadScore);

  const topThemes = validThemes.slice(0, 12).map((t, idx) => ({
    rank: idx + 1,
    isTop10: idx < 10,
    no: t.no,
    name: t.name,
    changeRate: t.changeRate,
    totalCount: t.totalCount,
    riseCount: t.riseCount,
    fallCount: t.fallCount,
    totalValueEok: t.totalValueEok,
    risingRatio: t.risingRatio,
    sourceUrl: t.sourceUrl,
    leaders: t.stocks.slice(0, 3).map((s) => ({
      code: s.code,
      name: s.name,
      price: s.price,
      changeRate: s.changeRate,
      tradingValueEok: Math.round((s.tradingValueMillion ?? 0) / 100),
      leaderBadge: s.leaderBadge
    }))
  }));

  const stockThemeMap = new Map();
  validThemes.forEach((t, themeIdx) => {
    const themeRank = themeIdx + 1;
    const isTop10 = themeRank <= 10;
    // 테마 내 순위: 상승률과 거래대금 복합으로 대장주(1~3위) 판정
    const rankedStocks = [...t.stocks].sort((a, b) => {
      const scoreA = (a.changeRate ?? 0) * 1.6 + Math.log10(Math.max(1, (a.tradingValueMillion ?? 0) / 100)) * 4;
      const scoreB = (b.changeRate ?? 0) * 1.6 + Math.log10(Math.max(1, (b.tradingValueMillion ?? 0) / 100)) * 4;
      return scoreB - scoreA;
    });

    const peersSummary = rankedStocks.slice(0, 8).map((s, pIdx) => ({
      rank: pIdx + 1,
      code: s.code,
      name: s.name,
      price: s.price,
      changeRate: s.changeRate,
      tradingValueEok: Math.round((s.tradingValueMillion ?? 0) / 100),
      role: pIdx < 3 ? '대장주' : '후발주',
      leaderBadge: s.leaderBadge || ''
    }));

    rankedStocks.forEach((s, sIdx) => {
      const stockRankInTheme = sIdx + 1;
      const isLeader = stockRankInTheme <= 3 && (s.changeRate ?? 0) > 0;
      const entry = {
        themeNo: t.no,
        themeName: t.name,
        themeRank,
        isTop10,
        themeChangeRate: t.changeRate,
        themeTotalValueEok: t.totalValueEok,
        stockRankInTheme,
        isLeader,
        role: isLeader ? '대장주' : (stockRankInTheme <= 6 ? '준주도주' : '후발주'),
        sourceUrl: t.sourceUrl,
        peers: peersSummary
      };
      if (!stockThemeMap.has(s.code)) {
        stockThemeMap.set(s.code, []);
      }
      stockThemeMap.get(s.code).push(entry);
    });
  });

  // 종목별 테마는 Top10 우선 + 대장주 우선 정렬
  for (const [, list] of stockThemeMap.entries()) {
    list.sort((a, b) => {
      if (a.isTop10 !== b.isTop10) return a.isTop10 ? -1 : 1;
      if (a.isLeader !== b.isLeader) return a.isLeader ? -1 : 1;
      return a.themeRank - b.themeRank;
    });
  }

  return { topThemes, stockThemeMap, validThemes };
}

// ---------- 뉴스·공시 호재/악재 분류 ----------
function classifyNewsAndDisclosures(stockName, code, rawNews, rawDisclosures, kindToday, dartRecent) {
  const nowMs = Date.now();

  // 공시 병합 (네이버/다음 + KRX KIND + OpenDART)
  const mergedDisc = [];
  const seenDisc = new Set();

  const pushDisc = (d) => {
    const title = String(d.title || '').trim();
    if (!title) return;
    const key = `${String(d.datetime || '').slice(0, 10)}_${title.slice(0, 30)}`;
    if (seenDisc.has(key)) return;
    seenDisc.add(key);

    const daysAgo = daysAgoKst(d.datetime, nowMs);
    const fatalMatch = FATAL_BAD_DISCLOSURE_RULES.find((r) => r.regex.test(title));
    const posMatch = POSITIVE_DISCLOSURE_RULES.find((r) => r.regex.test(title));
    const cautionMatch = !fatalMatch && CAUTION_DISCLOSURE_REGEX.test(title);

    let sentiment = 'neutral';
    let tag = '일반 공시';
    if (fatalMatch) {
      sentiment = 'fatal_bad';
      tag = fatalMatch.tag;
    } else if (posMatch) {
      sentiment = 'positive';
      tag = posMatch.tag;
    } else if (cautionMatch) {
      sentiment = 'caution';
      tag = '유의 공시';
    }

    mergedDisc.push({
      title,
      datetime: d.datetime || '',
      daysAgo,
      source: d.source || 'KRX/공시',
      url: d.url || `https://m.stock.naver.com/domestic/stock/${code}/disclosure`,
      sentiment,
      tag
    });
  };

  for (const d of (rawDisclosures || [])) pushDisc(d);

  for (const k of (kindToday || [])) {
    if (k.company === stockName) {
      pushDisc({
        title: k.title,
        datetime: k.time,
        source: 'KRX KIND',
        url: k.url
      });
    }
  }

  if (dartRecent?.enabled && Array.isArray(dartRecent.items)) {
    for (const d of dartRecent.items) {
      if (d.stockCode === code || d.corpName === stockName) {
        pushDisc({
          title: d.title,
          datetime: d.date,
          source: 'OpenDART',
          url: d.url
        });
      }
    }
  }

  mergedDisc.sort((a, b) => a.daysAgo - b.daysAgo);

  // 최근 30일 내 치명적 악재 공시
  const fatalBadDisclosures = mergedDisc.filter((d) => d.sentiment === 'fatal_bad' && d.daysAgo <= 30);
  const cautionDisclosures = mergedDisc.filter((d) => d.sentiment === 'caution' && d.daysAgo <= 14);
  const positiveDisclosures3d = mergedDisc.filter((d) => d.sentiment === 'positive' && d.daysAgo <= 3);
  const positiveDisclosures7d = mergedDisc.filter((d) => d.sentiment === 'positive' && d.daysAgo <= 7);
  const recentDisclosures7d = mergedDisc.filter((d) => d.daysAgo <= 7);

  // 뉴스 분류
  const classifiedNews = (rawNews || []).map((n) => {
    const title = String(n.title || '').trim();
    const daysAgo = daysAgoKst(n.rawDatetime || n.datetime, nowMs);
    const posMatch = POSITIVE_NEWS_RULES.find((r) => r.regex.test(title));
    const badMatch = FATAL_BAD_DISCLOSURE_RULES.find((r) => r.regex.test(title));
    return {
      title,
      office: n.office || '언론사',
      datetime: n.datetime || '',
      daysAgo,
      url: n.url || `https://m.stock.naver.com/domestic/stock/${code}/news`,
      sentiment: badMatch ? 'caution' : (posMatch ? 'positive' : 'neutral'),
      tag: badMatch ? badMatch.tag : (posMatch ? posMatch.tag : '일반 뉴스')
    };
  });

  const recentNews3d = classifiedNews.filter((n) => n.daysAgo <= 3);
  const recentNews7d = classifiedNews.filter((n) => n.daysAgo <= 7);
  const positiveNews7d = recentNews7d.filter((n) => n.sentiment === 'positive');

  const latestDiscDaysAgo = recentDisclosures7d.length > 0
    ? recentDisclosures7d[0].daysAgo
    : (mergedDisc.length > 0 ? mergedDisc[0].daysAgo : 999);

  return {
    disclosures: mergedDisc.slice(0, 12),
    recentDisclosures7d: recentDisclosures7d.slice(0, 8),
    positiveDisclosures3d,
    positiveDisclosures7d,
    fatalBadDisclosures,
    cautionDisclosures,
    hasFatalBadDisclosure: fatalBadDisclosures.length > 0,
    news: classifiedNews.slice(0, 10),
    recentNews3d,
    recentNews7d: recentNews7d.slice(0, 8),
    positiveNews7d,
    latestDisclosure: positiveDisclosures7d[0] || recentDisclosures7d[0] || mergedDisc[0] || null,
    latestNews: positiveNews7d[0] || recentNews7d[0] || classifiedNews[0] || null,
    latestDiscDaysAgo
  };
}

// ---------- 2단계 종합 점수화 (100점 만점: RSI 9 · MACD 6·13·4 · 60분봉 150%↑ 반영) ----------
function scoreBuyCandidate(stock, tech, themes, materials, vol60m = null) {
  const breakdown = {
    tradingValue: { score: 0, max: 25, reason: '' },
    technicals: { score: 0, max: 35, ichimoku: 0, macd: 0, rsi: 0, reason: '' },
    theme: { score: 0, max: 20, reason: '' },
    materials: { score: 0, max: 20, reason: '' }
  };

  // ① 거래대금 + 60분봉 거래량 수급 강도 (25점)
  const ratio = tech.tradingValue.projectedRatioPct;
  const vol60Ratio = vol60m?.available ? vol60m.effectiveRatioPct : null;
  let tvScore = 0;
  let tvReason = '';
  if (ratio >= 400) {
    tvScore = 25;
    tvReason = `일봉 20일 평균 대비 ${ratio}% (400%↑ 폭발)`;
  } else if (ratio >= 250) {
    tvScore = 18;
    tvReason = `일봉 20일 평균 대비 ${ratio}% (250%↑ 강세)`;
  } else if (ratio >= 150) {
    tvScore = 12;
    tvReason = `일봉 20일 평균 대비 ${ratio}% (150%↑ 충족)`;
  } else if (ratio >= 110) {
    tvScore = 5;
    tvReason = `일봉 20일 평균 대비 ${ratio}% (수급 초입)`;
  } else {
    tvScore = 0;
    tvReason = `일봉 20일 평균 대비 ${ratio}% (150% 미만)`;
  }

  if (vol60Ratio !== null) {
    if (vol60Ratio >= 250) {
      tvScore = Math.min(25, tvScore + 5);
      tvReason += ` + 60분봉 ${vol60Ratio}% 폭발`;
    } else if (vol60Ratio >= 150) {
      tvScore = Math.min(25, tvScore + 3);
      tvReason += ` + 60분봉 ${vol60Ratio}% 충족`;
    } else {
      tvReason += ` · 60분봉 ${vol60Ratio}% (150% 미만)`;
    }
  }
  breakdown.tradingValue.score = tvScore;
  breakdown.tradingValue.reason = tvReason;

  // ② 기술적 지표 일치도 (35점 = 일목 15 + MACD(6·13·4) 10 + RSI(9) 10)
  // 일목균형표 (+15점)
  if (tech.ichimoku.statusCode === 'BREAKOUT' || tech.ichimoku.statusCode === 'ALIGNED_ABOVE') {
    breakdown.technicals.ichimoku = 15;
  } else if (tech.ichimoku.statusCode === 'ABOVE_CLOUD') {
    breakdown.technicals.ichimoku = 12;
  } else if (tech.ichimoku.statusCode === 'NEAR_BREAKOUT') {
    breakdown.technicals.ichimoku = 8;
  } else if (tech.ichimoku.statusCode === 'INSIDE_CLOUD') {
    breakdown.technicals.ichimoku = 4;
  } else {
    breakdown.technicals.ichimoku = 0;
  }

  // MACD (6 · 13 · 4) (+10점)
  if (tech.macd.statusCode === 'GOLDEN_CROSS') {
    breakdown.technicals.macd = 10;
  } else if (tech.macd.statusCode === 'EXPANDING') {
    breakdown.technicals.macd = tech.macd.aboveZero ? 10 : 8;
  } else if (tech.macd.statusCode === 'POSITIVE') {
    breakdown.technicals.macd = 6;
  } else if (tech.macd.statusCode === 'RECOVERING') {
    breakdown.technicals.macd = 4;
  } else {
    breakdown.technicals.macd = 0;
  }

  // RSI (9) (+10점, 75 이상 과열 시 감점 -5점)
  if (tech.rsi.statusCode === 'CROSS_50' || tech.rsi.statusCode === 'RISING_ZONE') {
    breakdown.technicals.rsi = 10;
  } else if (tech.rsi.statusCode === 'HEALTHY_ZONE') {
    breakdown.technicals.rsi = 8;
  } else if (tech.rsi.statusCode === 'REBOUND_NEAR_50') {
    breakdown.technicals.rsi = 5;
  } else if (tech.rsi.statusCode === 'HIGH_STRONG') {
    breakdown.technicals.rsi = 4;
  } else if (tech.rsi.statusCode === 'OVERHEATED') {
    breakdown.technicals.rsi = -5; // 단기 과열 감점
  } else {
    breakdown.technicals.rsi = 0;
  }

  breakdown.technicals.score = Math.max(
    0,
    Math.min(35, breakdown.technicals.ichimoku + breakdown.technicals.macd + breakdown.technicals.rsi)
  );
  breakdown.technicals.reason = `일목(${breakdown.technicals.ichimoku}/15) · MACD 6·13·4(${breakdown.technicals.macd}/10) · RSI 9(${breakdown.technicals.rsi}/10)`;

  // ③ 테마·이슈 집중도 (20점)
  const primaryTheme = themes[0] || null;
  if (primaryTheme) {
    let tScore = 0;
    const parts = [];
    if (primaryTheme.isTop10) {
      tScore += 10;
      parts.push(`주도 테마 TOP 10 (#${primaryTheme.themeName})`);
    } else {
      tScore += 5;
      parts.push(`강세 테마 소속 (#${primaryTheme.themeName})`);
    }
    if (primaryTheme.isLeader) {
      tScore += 10;
      parts.push(`테마 내 ${primaryTheme.stockRankInTheme}위 대장주`);
    } else if (primaryTheme.stockRankInTheme <= 6) {
      tScore += 5;
      parts.push(`테마 내 ${primaryTheme.stockRankInTheme}위 준주도주`);
    } else {
      parts.push(`테마 내 후발주`);
    }
    breakdown.theme.score = tScore;
    breakdown.theme.reason = parts.join(' + ');
  } else {
    breakdown.theme.score = 0;
    breakdown.theme.reason = '당일 상위 주도 테마 미소속 (개별 종목 장세)';
  }

  // ④ 뉴스·공시 재료 (20점)
  let mScore = 0;
  const mParts = [];
  if (materials.positiveDisclosures3d.length > 0) {
    mScore += 12;
    mParts.push(`최근 3일 호재 공시(${materials.positiveDisclosures3d[0].tag})`);
  } else if (materials.positiveDisclosures7d.length > 0) {
    mScore += 8;
    mParts.push(`최근 7일 호재 공시(${materials.positiveDisclosures7d[0].tag})`);
  } else if (materials.recentDisclosures7d.length > 0) {
    mScore += 3;
    mParts.push('최근 7일 일반 공시 존재');
  }

  if (materials.positiveNews7d.length > 0 && materials.recentNews3d.length >= 2) {
    mScore += 8;
    mParts.push(`호재 뉴스·기사 증가(${materials.recentNews3d.length}건)`);
  } else if (materials.positiveNews7d.length > 0 || materials.recentNews3d.length >= 3) {
    mScore += 6;
    mParts.push(`관련 뉴스 활성화(${materials.recentNews3d.length}건)`);
  } else if (materials.recentNews7d.length > 0) {
    mScore += 3;
    mParts.push(`최근 7일 뉴스 ${materials.recentNews7d.length}건`);
  }

  breakdown.materials.score = Math.min(20, mScore);
  breakdown.materials.reason = mParts.length ? mParts.join(' + ') : '최근 7일 특이 호재 공시·뉴스 미확인';

  const totalScore = Math.max(
    0,
    Math.min(
      100,
      breakdown.tradingValue.score +
        breakdown.technicals.score +
        breakdown.theme.score +
        breakdown.materials.score
    )
  );

  let grade = '관심 관찰';
  let gradeCode = 'WATCH';
  if (totalScore >= 80) {
    grade = '매수 관심 높음';
    gradeCode = 'HIGH';
  } else if (totalScore >= 65) {
    grade = '상승 초입 유망';
    gradeCode = 'GOOD';
  } else if (totalScore >= 50) {
    grade = '관심 관찰';
    gradeCode = 'WATCH';
  } else {
    grade = '조건 일부 미달';
    gradeCode = 'LOW';
  }

  return { totalScore, grade, gradeCode, breakdown };
}

// ---------- 리스크 알림 & 선정 사유 3줄 요약 생성 ----------
function buildRiskAlerts(stock, tech, materials, vol60m = null) {
  const alerts = [];
  if (materials.hasFatalBadDisclosure) {
    alerts.push({
      level: 'danger',
      label: `악재 공시 제외 (${materials.fatalBadDisclosures[0].tag})`
    });
  }
  if (materials.cautionDisclosures.length > 0) {
    alerts.push({
      level: 'warn',
      label: `유의 공시 (${materials.cautionDisclosures[0].title.slice(0, 14)})`
    });
  }
  if (vol60m?.available && !vol60m.pass150) {
    alerts.push({ level: 'info', label: `60분봉 거래량 ${vol60m.effectiveRatioPct}% (150% 미만)` });
  }
  if (tech.rsi.value !== null && tech.rsi.value >= 75) {
    alerts.push({ level: 'warn', label: `RSI(9) 과열 주의 (${tech.rsi.value})` });
  }
  if ((stock.changeRate ?? 0) >= 18) {
    alerts.push({ level: 'warn', label: `급등 추격 주의 (+${stock.changeRate}%)` });
  }
  if (tech.trend.hasLongUpperShadow) {
    alerts.push({ level: 'warn', label: `윗꼬리 길음 (고점대비 -${tech.trend.highToCloseDropPct}%)` });
  }
  if (tech.ichimoku.thickCloudBelow) {
    alerts.push({ level: 'warn', label: '두꺼운 구름대 하단 저항' });
  }
  if (tech.macd.deadCrossRecent) {
    alerts.push({ level: 'warn', label: 'MACD(6·13·4) 데드크로스 주의' });
  }
  if (!tech.trend.isBullishCandle && (stock.changeRate ?? 0) < 0) {
    alerts.push({ level: 'info', label: '당일 음봉·하락 흐름' });
  }
  return alerts;
}

function buildThreeLineSummary(stock, tech, themes, materials, vol60m = null) {
  const tv = tech.tradingValue;
  const ratioMult = tv.ratioMultiple ? `${tv.ratioMultiple}배` : '-';
  const modeTag = tv.isIntradayAdjusted
    ? `예상 ${tv.projectedEok.toLocaleString()}억 원(현재 ${tv.actualEok.toLocaleString()}억 원)`
    : `당일 ${tv.actualEok.toLocaleString()}억 원`;
  const vol60Part = vol60m?.available
    ? ` · 60분봉 20봉 평균 대비 ${vol60m.effectiveRatioPct}%(${vol60m.pass150 ? '150%↑ 충족' : '미달'})`
    : '';

  const line1 = `20일 평균(${tv.avg20Eok ?? '-'}억 원) 대비 거래대금 ${ratioMult}(${tv.projectedRatioPct}%) · ${modeTag}${vol60Part}`;

  const rsiDesc = tech.rsi.value !== null
    ? `RSI(9) ${tech.rsi.value}(${tech.rsi.delta > 0 ? `+${tech.rsi.delta} 상승` : tech.rsi.delta < 0 ? `${tech.rsi.delta}` : '보합'})`
    : 'RSI(9) 데이터 부족';
  const line2 = `일목균형표 [${tech.ichimoku.label}] · ${rsiDesc} · MACD(6·13·4) [${tech.macd.label}]`;

  const primaryTheme = themes[0];
  const themePart = primaryTheme
    ? `주도 테마 #${primaryTheme.themeName}(테마 내 ${primaryTheme.stockRankInTheme}위 ${primaryTheme.role})`
    : '개별 종목 수급 장세';

  let matPart = '최근 7일 특이 호재 공시 미확인(수급·지표 중심)';
  if (materials.positiveDisclosures7d.length > 0) {
    matPart = `호재 공시 [${materials.positiveDisclosures7d[0].tag}] "${materials.positiveDisclosures7d[0].title.slice(0, 32)}" 확인`;
  } else if (materials.positiveNews7d.length > 0) {
    matPart = `호재 뉴스 [${materials.positiveNews7d[0].tag}] "${materials.positiveNews7d[0].title.slice(0, 32)}" 포착`;
  } else if (materials.recentNews3d.length > 0) {
    matPart = `최근 3일 관련 기사 ${materials.recentNews3d.length}건 보도`;
  }

  const line3 = `${themePart} · ${matPart}`;
  return [line1, line2, line3];
}

// ---------- 메인 엔진: 매수 후보 종목 발굴 실행 ----------
export async function runBuyCandidateEngine({ forceRefresh = false } = {}) {
  const kstSession = getKstMarketSession();
  const cacheTtlMs = kstSession.isRegular ? 180_000 : 600_000; // 장중 3분 / 장마감 10분
  const cacheKey = 'buy-candidates:latest';

  if (!forceRefresh) {
    const hit = ENGINE_CACHE.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) {
      return { ...hit.data, fromCache: true };
    }
  }

  const startedAt = Date.now();
  const intradayAdj = computeIntradayAdjustment(kstSession);

  // 1) 후보 유니버스 수집 (국내 상승/거래대금 상위 + 거래량 상위 + 주도 테마 TOP 10 종목 + 오늘 공시)
  const [rankings, volTop, themeData, kindToday, dartRecent] = await Promise.all([
    fetchDomesticRankings(),
    fetchVolumeTopRankings().catch(() => []),
    buildLeadingThemesMap(),
    fetchKrxKindToday().catch(() => []),
    fetchOpenDartRecent('').catch(() => ({ enabled: false, items: [] }))
  ]);

  const { topThemes, stockThemeMap, validThemes } = themeData;

  // 유니버스 병합 (ETF/ETN/스팩/우선주 제외)
  const poolMap = new Map();
  const addStock = (row, sourceWeight = 1) => {
    if (!row?.code || isEtfOrEtn(row) || isSpacOrPreferred(row)) return;
    const prev = poolMap.get(row.code);
    const valEok = (row.tradingValueMillion ?? 0) / 100;
    if (!prev) {
      poolMap.set(row.code, {
        code: row.code,
        name: row.name,
        market: row.market || '',
        price: row.price ?? 0,
        priceText: row.priceText || (row.price ? Number(row.price).toLocaleString('ko-KR') : '-'),
        change: row.change ?? 0,
        changeRate: row.changeRate ?? 0,
        volume: row.volume ?? 0,
        tradingValueMillion: row.tradingValueMillion ?? 0,
        tradingValueEok: Math.round(valEok),
        isUpperLimit: Boolean(row.isUpperLimit),
        exchangeBadge: row.exchangeBadge || '',
        _priority: sourceWeight
      });
    } else {
      prev._priority += sourceWeight;
      if ((row.volume ?? 0) > prev.volume) prev.volume = row.volume;
      if ((row.tradingValueMillion ?? 0) > prev.tradingValueMillion) {
        prev.tradingValueMillion = row.tradingValueMillion;
        prev.tradingValueEok = Math.round(valEok);
      }
      if (!prev.market && row.market) prev.market = row.market;
    }
  };

  for (const s of (rankings.tradingValueTop || [])) addStock(s, 3);
  for (const s of (rankings.rising || []).slice(0, 90)) addStock(s, 2.5);
  for (const s of (volTop || []).slice(0, 80)) addStock(s, 2);
  for (const t of (validThemes || []).slice(0, 10)) {
    for (const s of (t.stocks || []).slice(0, 8)) {
      if ((s.changeRate ?? 0) > 0) addStock(s, 2);
    }
  }

  // 오늘 거래량 상위 전용 풀 (코스피+코스닥 거래량 상위 + 거래대금 상위 병합, 동전주 제외)
  const volTopMap = new Map();
  for (const row of [...(volTop || []), ...(rankings.tradingValueTop || []).slice(0, 40)]) {
    if (!row?.code || isEtfOrEtn(row) || isSpacOrPreferred(row)) continue;
    if ((row.price ?? 0) < 1000) continue;
    const prev = volTopMap.get(row.code);
    const valEok = Math.round((row.tradingValueMillion ?? 0) / 100);
    if (!prev || (row.volume ?? 0) > prev.volume) {
      volTopMap.set(row.code, {
        code: row.code,
        name: row.name,
        market: row.market || '',
        price: row.price ?? 0,
        priceText: row.priceText || (row.price ? Number(row.price).toLocaleString('ko-KR') : '-'),
        change: row.change ?? 0,
        changeRate: row.changeRate ?? 0,
        volume: row.volume ?? 0,
        tradingValueMillion: row.tradingValueMillion ?? 0,
        tradingValueEok: valEok,
        isUpperLimit: Boolean(row.isUpperLimit),
        exchangeBadge: row.exchangeBadge || ''
      });
    }
  }
  const volumeTopList = [...volTopMap.values()]
    .filter((s) => (s.volume ?? 0) > 0)
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    .slice(0, 50)
    .map((s, idx) => ({ ...s, volumeRank: idx + 1 }));

  // 사전 정렬: 양의 상승 흐름 + 거래대금 + 테마 소속 우선으로 최대 64개 종목 정밀 스캔
  const minPreValEok = intradayAdj.isIntradayAdjusted ? Math.max(10, Math.round(35 * intradayAdj.progressRatio)) : 35;
  const preFiltered = [...poolMap.values()]
    .filter((s) => (s.price ?? 0) >= 1000) // 동전주 제외
    .filter((s) => (s.changeRate ?? -99) > -1.0) // 하락 급락주 제외
    .filter((s) => s.tradingValueEok >= minPreValEok || stockThemeMap.has(s.code))
    .sort((a, b) => {
      const aSweetSpot = (a.changeRate >= 1 && a.changeRate <= 18) ? 15 : 0;
      const bSweetSpot = (b.changeRate >= 1 && b.changeRate <= 18) ? 15 : 0;
      const aTheme = stockThemeMap.has(a.code) ? 10 : 0;
      const bTheme = stockThemeMap.has(b.code) ? 10 : 0;
      const scoreA = a._priority * 4 + aSweetSpot + aTheme + Math.log10(Math.max(1, a.tradingValueEok)) * 12;
      const scoreB = b._priority * 4 + bSweetSpot + bTheme + Math.log10(Math.max(1, b.tradingValueEok)) * 12;
      return scoreB - scoreA;
    })
    .slice(0, 64);

  // 일봉 조회 대상 통합 (발굴 후보 64종목 + 오늘 거래량 상위 50종목 중복 제거)
  const dailyTargetMap = new Map();
  for (const s of preFiltered) dailyTargetMap.set(s.code, s);
  for (const s of volumeTopList) {
    if (!dailyTargetMap.has(s.code)) dailyTargetMap.set(s.code, s);
  }
  const dailyTargets = [...dailyTargetMap.values()];

  // 2) 일봉 데이터 병렬 수집 및 RSI(9) · MACD(6·13·4) · 일목 · 20일 거래대금 · 당일 윗꼬리 계산
  const techEvaluated = await mapWithConcurrency(dailyTargets, 12, async (stock) => {
    const rawCandles = await fetchStockDailyCandles(stock.code, 165).catch(() => []);
    const tech = analyzeBuyIndicators(rawCandles, stock, intradayAdj, kstSession);
    if (!tech) return null;
    return { stock, tech };
  });

  const techByCode = new Map();
  for (const row of techEvaluated) {
    if (row) techByCode.set(row.stock.code, row);
  }

  const preFilteredCodes = new Set(preFiltered.map((s) => s.code));
  const validTechList = [...techByCode.values()].filter((r) => preFilteredCodes.has(r.stock.code));

  // 거래대금 비율 150%↑ & RSI(9)·MACD(6·13·4) 긍정 신호 우선으로 상위 44개 종목 정밀 분석(60분봉 + 공시 + 뉴스)
  validTechList.sort((a, b) => {
    const aPassTv = a.tech.tradingValue.projectedRatioPct >= 150 ? 1 : 0;
    const bPassTv = b.tech.tradingValue.projectedRatioPct >= 150 ? 1 : 0;
    if (aPassTv !== bPassTv) return bPassTv - aPassTv;
    const aInd = (a.tech.rsi.statusCode !== 'WEAK' && ['GOLDEN_CROSS', 'EXPANDING', 'POSITIVE', 'RECOVERING'].includes(a.tech.macd.statusCode)) ? 1 : 0;
    const bInd = (b.tech.rsi.statusCode !== 'WEAK' && ['GOLDEN_CROSS', 'EXPANDING', 'POSITIVE', 'RECOVERING'].includes(b.tech.macd.statusCode)) ? 1 : 0;
    if (aInd !== bInd) return bInd - aInd;
    return b.tech.tradingValue.projectedRatioPct - a.tech.tradingValue.projectedRatioPct;
  });

  const materialTargets = validTechList.slice(0, 44);
  const fullEvaluated = await mapWithConcurrency(materialTargets, 8, async ({ stock, tech }) => {
    const [rawNews, rawDisclosures, res60m] = await Promise.all([
      fetchStockNews(stock.code, 8).catch(() => []),
      fetchStockDisclosures(stock.code, 10).catch(() => []),
      fetchStock60MinCandles(stock.code).catch(() => ({ candles: [], source: '' }))
    ]);

    const vol60m = analyze60MinVolume(res60m?.candles || [], kstSession);
    const themes = stockThemeMap.get(stock.code) || [];
    const materials = classifyNewsAndDisclosures(
      stock.name,
      stock.code,
      rawNews,
      rawDisclosures,
      kindToday,
      dartRecent
    );

    const scoring = scoreBuyCandidate(stock, tech, themes, materials, vol60m);
    const riskAlerts = buildRiskAlerts(stock, tech, materials, vol60m);
    const summaryLines = buildThreeLineSummary(stock, tech, themes, materials, vol60m);

    // 1단계 필수 통과 조건 판정
    // 기존 기준: 20일 평균 거래대금 150%↑ + 최소 거래대금 100억↑ + 악재 공시 없음 + 상승/양봉 흐름
    const passTradingRatio = tech.tradingValue.projectedRatioPct >= 150;
    const passMinValue100 = tech.tradingValue.projectedEok >= 100;
    const passNoFatalBad = !materials.hasFatalBadDisclosure;
    const passPositiveTrend = (stock.changeRate ?? 0) > 0 || tech.trend.isBullishCandle || tech.trend.isUptrend;
    const passLegacyStage1 = passTradingRatio && passMinValue100 && passNoFatalBad && passPositiveTrend;

    // 신규 기준: RSI(9) 긍정 구간 + MACD(6·13·4) 상승/반등 + 60분봉 거래량 20봉 평균 150%↑
    const passRsi9 = tech.rsi.value !== null && tech.rsi.statusCode !== 'WEAK' && tech.rsi.statusCode !== 'UNKNOWN';
    const passMacd6134 = ['GOLDEN_CROSS', 'EXPANDING', 'POSITIVE', 'RECOVERING'].includes(tech.macd.statusCode);
    const pass60mVol150 = Boolean(vol60m.available && vol60m.pass150);

    const passedStage1 = passLegacyStage1 && passRsi9 && passMacd6134 && pass60mVol150;
    const inSweetSpotRate = (stock.changeRate ?? 0) >= 2 && (stock.changeRate ?? 0) <= 15;

    return {
      code: stock.code,
      name: stock.name,
      market: stock.market || 'KRX',
      price: stock.price,
      priceText: stock.priceText,
      change: stock.change,
      changeRate: stock.changeRate,
      volume: stock.volume ?? tech.tradingValue.actualVolume ?? 0,
      isUpperLimit: stock.isUpperLimit,
      exchangeBadge: stock.exchangeBadge,
      links: buildStockLinks(stock.code),
      passedStage1,
      stage1Checks: {
        passTradingRatio,
        passMinValue100,
        passNoFatalBad,
        passPositiveTrend,
        passLegacyStage1,
        passRsi9,
        passMacd6134,
        pass60mVol150,
        inSweetSpotRate
      },
      excludedByBadDisclosure: materials.hasFatalBadDisclosure,
      fatalBadDisclosures: materials.fatalBadDisclosures,
      score: scoring.totalScore,
      grade: scoring.grade,
      gradeCode: scoring.gradeCode,
      scoreBreakdown: scoring.breakdown,
      tradingValue: tech.tradingValue,
      vol60m,
      ichimoku: tech.ichimoku,
      rsi: tech.rsi,
      macd: tech.macd,
      trend: tech.trend,
      themes: themes.slice(0, 3).map((t) => ({
        themeNo: t.themeNo,
        themeName: t.themeName,
        themeRank: t.themeRank,
        isTop10: t.isTop10,
        themeChangeRate: t.themeChangeRate,
        stockRankInTheme: t.stockRankInTheme,
        isLeader: t.isLeader,
        role: t.role,
        sourceUrl: t.sourceUrl
      })),
      themePeers: themes[0]?.peers || [],
      latestDisclosure: materials.latestDisclosure,
      latestNews: materials.latestNews,
      recentDisclosures7d: materials.recentDisclosures7d,
      recentNews7d: materials.recentNews7d,
      positiveDisclosureCount: materials.positiveDisclosures7d.length,
      positiveNewsCount: materials.positiveNews7d.length,
      latestDiscDaysAgo: materials.latestDiscDaysAgo,
      riskAlerts,
      summaryLines,
      asOfDate: tech.asOfDate
    };
  });

  const validFull = fullEvaluated.filter(Boolean);
  const fullByCode = new Map(validFull.map((x) => [x.code, x]));

  const excludedStocks = validFull
    .filter((x) => x.excludedByBadDisclosure)
    .map((x) => ({
      code: x.code,
      name: x.name,
      price: x.price,
      changeRate: x.changeRate,
      tradingValueRatioPct: x.tradingValue.projectedRatioPct,
      tradingValueEok: x.tradingValue.projectedEok,
      reasons: x.fatalBadDisclosures.map((d) => ({
        tag: d.tag,
        title: d.title,
        datetime: d.datetime,
        url: d.url
      }))
    }));

  // 악재 자동 제외 종목은 메인 후보군에서 제거하고 점수순 정렬
  const candidates = validFull
    .filter((x) => !x.excludedByBadDisclosure)
    .sort((a, b) => {
      if (a.passedStage1 !== b.passedStage1) return a.passedStage1 ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return b.tradingValue.projectedRatioPct - a.tradingValue.projectedRatioPct;
    });

  // 3) 오늘 거래량이 많이 나온 종목(거래량 상위 50 + 거래대금 100억↑ & 거래량 급증 종목) 중 '윗꼬리 없는(무윗꼬리)' 종목 분리 정리
  const highVolumeMap = new Map();
  for (const volItem of volumeTopList) {
    highVolumeMap.set(volItem.code, volItem);
  }
  for (const [code, entry] of techByCode.entries()) {
    if (highVolumeMap.has(code)) continue;
    const { stock, tech } = entry;
    const isHighActivity =
      (tech.tradingValue.projectedEok >= 100 && tech.tradingValue.volumeRatio20dPct >= 150) ||
      tech.tradingValue.actualEok >= 250 ||
      (stock.volume ?? 0) >= 500_000;
    if (isHighActivity && (stock.volume ?? 0) > 0) {
      highVolumeMap.set(code, { ...stock, volumeRank: 999 });
    }
  }
  const highVolumeOrdered = [...highVolumeMap.values()]
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0))
    .map((s, idx) => ({ ...s, volumeRank: idx + 1 }));

  let scannedVolumeTopCount = 0;
  let perfectNoUpperShadowCount = 0;
  let nearZeroUpperShadowCount = 0;
  let withUpperShadowCount = 0;
  let bearishOrFlatCount = 0;

  const noUpperRaw = [];
  for (const volItem of highVolumeOrdered) {
    const entry = techByCode.get(volItem.code);
    if (!entry) continue;
    scannedVolumeTopCount++;
    const { tech } = entry;
    const t = tech.trend;
    if (t.isNoUpperShadow) {
      if (t.isPerfectNoUpperShadow) perfectNoUpperShadowCount++;
      else nearZeroUpperShadowCount++;
      noUpperRaw.push({ volItem, tech });
    } else if (t.isBullishCandle && (volItem.changeRate ?? 0) > 0) {
      withUpperShadowCount++;
    } else {
      bearishOrFlatCount++;
    }
  }

  // 무윗꼬리 분리 종목 중 아직 60분봉 분석이 없는 종목도 보강 조회
  const noUpperShadowVolumeStocks = await mapWithConcurrency(noUpperRaw, 8, async ({ volItem, tech }) => {
    const full = fullByCode.get(volItem.code) || null;
    let vol60m = full?.vol60m || null;
    if (!vol60m) {
      const res60m = await fetchStock60MinCandles(volItem.code).catch(() => ({ candles: [], source: '' }));
      vol60m = analyze60MinVolume(res60m?.candles || [], kstSession);
    }
    const themes = full?.themes || (stockThemeMap.get(volItem.code) || []).slice(0, 2).map((th) => ({
      themeNo: th.themeNo,
      themeName: th.themeName,
      themeRank: th.themeRank,
      isTop10: th.isTop10,
      themeChangeRate: th.themeChangeRate,
      stockRankInTheme: th.stockRankInTheme,
      isLeader: th.isLeader,
      role: th.role,
      sourceUrl: th.sourceUrl
    }));

    return {
      volumeRank: volItem.volumeRank,
      code: volItem.code,
      name: volItem.name,
      market: volItem.market || 'KRX',
      price: volItem.price,
      priceText: volItem.priceText,
      change: volItem.change,
      changeRate: volItem.changeRate,
      isUpperLimit: volItem.isUpperLimit,
      volume: volItem.volume || tech.tradingValue.actualVolume || 0,
      tradingValueEok: volItem.tradingValueEok || tech.tradingValue.actualEok || 0,
      tradingValue: tech.tradingValue,
      vol60m,
      trend: tech.trend,
      rsi: tech.rsi,
      macd: tech.macd,
      ichimoku: tech.ichimoku,
      passedStage1: Boolean(full?.passedStage1),
      score: full?.score ?? null,
      grade: full?.grade ?? null,
      gradeCode: full?.gradeCode ?? null,
      excludedByBadDisclosure: Boolean(full?.excludedByBadDisclosure),
      themes,
      links: buildStockLinks(volItem.code),
      asOfDate: tech.asOfDate
    };
  });

  const cleanNoUpperStocks = noUpperShadowVolumeStocks
    .filter(Boolean)
    .sort((a, b) => (b.volume ?? 0) - (a.volume ?? 0));

  const stage1Passed = candidates.filter((x) => x.passedStage1);
  const legacyStage1Passed = candidates.filter((x) => x.stage1Checks?.passLegacyStage1);
  const vol60mPassed = candidates.filter((x) => x.stage1Checks?.pass60mVol150);
  const sweetSpotPassed = stage1Passed.filter((x) => x.stage1Checks.inSweetSpotRate);
  const highScoreCount = candidates.filter((x) => x.score >= 80).length;

  const payload = {
    generatedAt: new Date().toISOString(),
    generatedAtKst: kstSession.kstFull,
    elapsedMs: Date.now() - startedAt,
    fromCache: false,
    indicatorParams: {
      rsiPeriod: 9,
      macd: { fast: 6, slow: 13, signal: 4, label: '6·13·4' },
      vol60m: { maPeriod: 20, minRatioPct: 150 }
    },
    marketSession: kstSession,
    intradayAdjustment: intradayAdj,
    dartEnabled: Boolean(dartRecent?.enabled),
    summary: {
      universeCount: poolMap.size,
      scannedCount: validTechList.length,
      evaluatedCount: validFull.length,
      candidateCount: candidates.length,
      stage1PassedCount: stage1Passed.length,
      legacyStage1PassedCount: legacyStage1Passed.length,
      vol60mPassedCount: vol60mPassed.length,
      sweetSpotCount: sweetSpotPassed.length,
      highScore80Count: highScoreCount,
      excludedBadCount: excludedStocks.length,
      noUpperShadowCount: cleanNoUpperStocks.length,
      perfectNoUpperShadowCount,
      recommendedTargetRange: '하루 5~20종목 적정'
    },
    volumeShadowSummary: {
      scannedVolumeTopCount,
      noUpperShadowCount: cleanNoUpperStocks.length,
      perfectNoUpperShadowCount,
      nearZeroUpperShadowCount,
      withUpperShadowCount,
      bearishOrFlatCount
    },
    topThemes,
    candidates,
    noUpperShadowVolumeStocks: cleanNoUpperStocks,
    excludedStocks
  };

  ENGINE_CACHE.set(cacheKey, { data: payload, expiresAt: Date.now() + cacheTtlMs });
  latestBuyCandidatesPayload = payload;
  latestStockThemeMap = stockThemeMap;
  return payload;
}

// ---------- 상세 팝업 전용 단건 조회 (일봉·주봉·60분봉 차트 + 7일 공시/뉴스 + 테마 비교) ----------
export async function getBuyCandidateDetail(code, tf = 'day', opts = {}) {
  const cleanCode = String(code || '').replace(/^A/i, '').trim();
  const validTf = ['day', 'week', 'min60'].includes(tf) ? tf : 'day';
  const kstSession = getKstMarketSession();
  const intradayAdj = computeIntradayAdjustment(kstSession);

  // 1순위: 프론트엔드 목록에서 그대로 전달받은 항목(점수·테마·등급 단일 원본 보존)
  const incoming = opts?.listItem && typeof opts.listItem === 'object' && String(opts.listItem.code || '').replace(/^A/i, '').trim() === cleanCode && opts.listItem.scoreBreakdown
    ? opts.listItem
    : null;

  // 2순위: 인메모리 캐시 또는 직전 전체 스캔 결과에서 조회
  const cached = ENGINE_CACHE.get('buy-candidates:latest')?.data || latestBuyCandidatesPayload || null;
  let candidate = incoming
    || cached?.candidates?.find((c) => c.code === cleanCode)
    || cached?.excludedStocks?.find((c) => c.code === cleanCode)
    || null;

  const [rawCandles, res60m, basic, rawNews, rawDisclosures] = await Promise.all([
    fetchStockDailyCandles(cleanCode, 210).catch(() => []),
    (validTf === 'min60' || !candidate?.vol60m)
      ? fetchStockChartByTimeframe(cleanCode, 'min60').catch(() => ({ candles: [] }))
      : Promise.resolve(null),
    candidate ? Promise.resolve(null) : fetchStockBasic(cleanCode).catch(() => null),
    candidate ? Promise.resolve(null) : fetchStockNews(cleanCode, 10).catch(() => []),
    candidate ? Promise.resolve(null) : fetchStockDisclosures(cleanCode, 12).catch(() => [])
  ]);

  // 차트용 표준 캔들 변환 (일봉 / 주봉 / 60분봉)
  const dayCandles = [...rawCandles]
    .filter((c) => c && Number(c.closePrice) > 0)
    .sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)))
    .map((c) => {
      const raw = String(c.localDate || '');
      const time = raw.length >= 8 ? `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}` : raw;
      const close = Number(c.closePrice);
      const open = Number(c.openPrice || close);
      const high = Number(c.highPrice || Math.max(open, close));
      const low = Number(c.lowPrice || Math.min(open, close));
      const volume = Number(c.accumulatedTradingVolume || 0);
      return { time, open, high, low, close, volume };
    });

  let candles = dayCandles;
  if (validTf === 'min60') {
    candles = res60m?.candles || [];
  } else if (validTf === 'week' && dayCandles.length > 0) {
    const groups = new Map();
    for (const c of dayCandles) {
      const dt = new Date(`${c.time}T00:00:00Z`);
      const day = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() - day + 1);
      const key = dt.toISOString().slice(0, 10);
      if (!groups.has(key)) {
        groups.set(key, { ...c, time: key });
      } else {
        const g = groups.get(key);
        g.high = Math.max(g.high, c.high);
        g.low = Math.min(g.low, c.low);
        g.close = c.close;
        g.volume += c.volume;
      }
    }
    candles = [...groups.values()];
  }

  // 캐시에 없을 경우 즉석 분석 생성
  if (!candidate) {
    const liveStock = {
      code: cleanCode,
      name: basic?.name || basic?.stockName || cleanCode,
      market: basic?.market || basic?.stockExchangeName || 'KRX',
      price: typeof basic?.price === 'number' ? basic.price : Number(String(basic?.closePrice || '0').replace(/,/g, '')),
      priceText: basic?.priceText || basic?.closePrice || '-',
      change: typeof basic?.change === 'number' ? basic.change : Number(String(basic?.compareToPreviousClosePrice || '0').replace(/,/g, '')),
      changeRate: typeof basic?.changeRate === 'number' ? basic.changeRate : Number(basic?.fluctuationsRatio || 0),
      volume: typeof basic?.volume === 'number' ? basic.volume : Number(String(basic?.accumulatedTradingVolume || '0').replace(/,/g, '')),
      tradingValueMillion: typeof basic?.tradingValueMillion === 'number' ? basic.tradingValueMillion : Number(String(basic?.accumulatedTradingValue || '0').replace(/,/g, ''))
    };
    const tech = analyzeBuyIndicators(rawCandles, liveStock, intradayAdj, kstSession);
    const vol60m = analyze60MinVolume(res60m?.candles || [], kstSession);
    const materials = classifyNewsAndDisclosures(liveStock.name, cleanCode, rawNews, rawDisclosures, [], { enabled: false, items: [] });

    // 캐시 미스 단건 조회에서도 주도 테마 맵을 반드시 조회해 테마 점수(20점)와 테마 비교표를 일치시킴
    let themeMapForLookup = latestStockThemeMap;
    if (!themeMapForLookup) {
      const rebuiltThemes = await buildLeadingThemesMap().catch(() => null);
      if (rebuiltThemes?.stockThemeMap) {
        themeMapForLookup = rebuiltThemes.stockThemeMap;
        latestStockThemeMap = rebuiltThemes.stockThemeMap;
      }
    }
    const rawMatchedThemes = themeMapForLookup?.get(cleanCode) || [];
    const matchedThemes = rawMatchedThemes.slice(0, 2).map((th) => ({
      themeNo: th.themeNo,
      themeName: th.themeName,
      themeRank: th.themeRank,
      isTop10: th.isTop10,
      themeChangeRate: th.themeChangeRate,
      stockRankInTheme: th.stockRankInTheme,
      isLeader: th.isLeader,
      role: th.role,
      sourceUrl: th.sourceUrl
    }));
    const themePeers = rawMatchedThemes[0]?.peers || [];

    if (tech) {
      const scoring = scoreBuyCandidate(liveStock, tech, matchedThemes, materials, vol60m);
      const passTradingRatio = tech.tradingValue.projectedRatioPct >= 150;
      const passMinValue100 = tech.tradingValue.projectedEok >= 100;
      const passNoFatalBad = !materials.hasFatalBadDisclosure;
      const passPositiveTrend = (liveStock.changeRate ?? 0) > 0 || tech.trend.isBullishCandle || tech.trend.isUptrend;
      const passLegacyStage1 = passTradingRatio && passMinValue100 && passNoFatalBad && passPositiveTrend;
      const passRsi9 = tech.rsi.value !== null && tech.rsi.statusCode !== 'WEAK' && tech.rsi.statusCode !== 'UNKNOWN';
      const passMacd6134 = ['GOLDEN_CROSS', 'EXPANDING', 'POSITIVE', 'RECOVERING'].includes(tech.macd.statusCode);
      const pass60mVol150 = Boolean(vol60m.available && vol60m.pass150);

      candidate = {
        ...liveStock,
        links: buildStockLinks(cleanCode),
        passedStage1: passLegacyStage1 && passRsi9 && passMacd6134 && pass60mVol150,
        stage1Checks: {
          passTradingRatio,
          passMinValue100,
          passNoFatalBad,
          passPositiveTrend,
          passLegacyStage1,
          passRsi9,
          passMacd6134,
          pass60mVol150
        },
        score: scoring.totalScore,
        grade: scoring.grade,
        gradeCode: scoring.gradeCode,
        scoreBreakdown: scoring.breakdown,
        tradingValue: tech.tradingValue,
        vol60m,
        ichimoku: tech.ichimoku,
        rsi: tech.rsi,
        macd: tech.macd,
        trend: tech.trend,
        themes: matchedThemes,
        themePeers,
        recentDisclosures7d: materials.recentDisclosures7d,
        recentNews7d: materials.recentNews7d,
        riskAlerts: buildRiskAlerts(liveStock, tech, materials, vol60m),
        summaryLines: buildThreeLineSummary(liveStock, tech, matchedThemes, materials, vol60m)
      };
    }
  }

  // 지지/저항 참고선 계산 (일봉/주봉에서만 표시, 60분봉은 최근 20봉 고저 기준)
  const lastClose = dayCandles.length ? dayCandles[dayCandles.length - 1].close : 0;
  const levels = validTf === 'min60'
    ? null
    : (candidate?.ichimoku?.cloudTop
      ? {
        support1: Math.min(candidate.ichimoku.kijun || lastClose, candidate.ichimoku.cloudTop),
        resistance1: Math.max(...dayCandles.slice(-20).map((c) => c.high)),
        stopLossRef: candidate.ichimoku.cloudBottom || Math.round(lastClose * 0.94)
      }
      : null);

  return {
    code: cleanCode,
    tf: validTf,
    candidate,
    candles,
    levels
  };
}
