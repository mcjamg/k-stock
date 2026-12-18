// K-STOCK MASTER — Samsung Electronics & SK Hynix
// Spot · Leverage/Inverse ETF · KOSPI200 Index Long/Short & Timing Analysis Engine
// Strictly data-driven: computes all cycles, leading indicators, and buy/sell timing from real KRX/Naver/Daum series.

import {
  buildStockLinks,
  clearCache,
  fetchDomesticIndices,
  fetchEtfRankings,
  fetchGlobalMarkets,
  fetchIndexDailyCandles,
  fetchNaverMarketInvestorHistory,
  fetchStockBasic,
  fetchStockDailyCandles,
  fetchStockInvestorHistory,
  getKstMarketSession
} from './fetchers.js';
import { computeTechnicals } from './technicals.js';

// Core Stock Definitions
const CORE_STOCKS = [
  {
    key: 'samsung',
    code: '005930',
    name: '삼성전자',
    shortName: '삼성전자',
    singleLevRegex: /삼성전자.*(레버리지|2X)/i,
    singleInvRegex: /삼성전자.*인버스/i,
    fallbackSingleLev: [
      { code: '0193W0', name: 'KODEX 삼성전자단일종목레버리지' },
      { code: '0195R0', name: 'TIGER 삼성전자단일종목레버리지' }
    ],
    fallbackSingleInv: [
      { code: '0186X0', name: 'PLUS 삼성전자선물단일종목인버스2X' }
    ]
  },
  {
    key: 'hynix',
    code: '000660',
    name: 'SK하이닉스',
    shortName: 'SK하이닉스',
    singleLevRegex: /(SK하이닉스|하이닉스).*(레버리지|2X)/i,
    singleInvRegex: /(SK하이닉스|하이닉스).*인버스/i,
    fallbackSingleLev: [
      { code: '0193T0', name: 'KODEX SK하이닉스단일종목레버리지' },
      { code: '0195S0', name: 'TIGER SK하이닉스단일종목레버리지' }
    ],
    fallbackSingleInv: [
      { code: '0197X0', name: 'SOL SK하이닉스선물단일종목인버스2X' }
    ]
  }
];

const FALLBACK_SEMI_ETFS = {
  lev: [
    { code: '494310', name: 'KODEX 반도체레버리지', role: '반도체 2X 레버리지' },
    { code: '488080', name: 'TIGER 반도체TOP10레버리지', role: '반도체TOP10 2X 레버리지' }
  ],
  inv: [
    { code: '700036', name: '하나 인버스 2X 반도체 ETN', role: '반도체 인버스 -2X' }
  ]
};

const INDEX_DERIV_ETFS = [
  { code: '122630', name: 'KODEX 레버리지', side: 'LONG', mult: 2, scope: 'INDEX', role: '코스피200 2X 롱' },
  { code: '252670', name: 'KODEX 200선물인버스2X', side: 'SHORT', mult: -2, scope: 'INDEX', role: '코스피200 곱버스(-2X)' },
  { code: '114800', name: 'KODEX 인버스', side: 'SHORT', mult: -1, scope: 'INDEX', role: '코스피200 인버스(-1X)' }
];

// ---------- Math Helpers ----------
function round(v, d = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function avg(arr) {
  const valid = arr.filter((x) => typeof x === 'number' && Number.isFinite(x));
  if (!valid.length) return null;
  return valid.reduce((a, b) => a + b, 0) / valid.length;
}

function median(arr) {
  const valid = arr.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!valid.length) return null;
  const mid = Math.floor(valid.length / 2);
  return valid.length % 2 === 1 ? valid[mid] : (valid[mid - 1] + valid[mid]) / 2;
}

function sumBy(arr, fn) {
  return arr.reduce((acc, x) => acc + (fn(x) || 0), 0);
}

function kstNowString() {
  return `${new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' })} KST`;
}

// ---------- 장중 가집계 및 장 마감 확정치 스케줄 ----------
export const FOREIGN_PROVISIONAL_SLOTS = ['09:30', '11:20', '13:20', '14:30'];
export const INST_PROVISIONAL_SLOTS = ['10:00', '11:20', '13:20', '14:30'];
export const SEMI_SUPPLY_REFRESH_SLOTS = ['09:30', '10:00', '11:20', '13:20', '14:30', '15:40', '16:10', '18:10'];
const FINAL_CONFIRM_HHMM = 1540;

function slotToHhmm(slot) {
  const [h, m] = String(slot || '00:00').split(':').map(Number);
  return (h || 0) * 100 + (m || 0);
}

function buildSupplyScheduleInfo(latestSpotDate, latestIntraday = null) {
  const session = getKstMarketSession();
  const hhmm = session.hhmm;
  const isTradingDay = !session.isWeekend;
  const todayDate = session.datePart;
  const isFinalConfirmed = !isTradingDay || hhmm >= FINAL_CONFIRM_HHMM;
  const isClosingPending = isTradingDay && hhmm >= 1530 && hhmm < FINAL_CONFIRM_HHMM;
  const isPreProvisional = isTradingDay && hhmm < 930;

  const evalActorSchedule = (slots) => {
    if (isFinalConfirmed) {
      return {
        slots,
        currentSlot: '확정치',
        nextSlot: null,
        isConfirmed: true,
        statusLabel: '장 마감 확정치'
      };
    }
    if (isClosingPending) {
      return {
        slots,
        currentSlot: slots[slots.length - 1],
        nextSlot: '15:40 확정치',
        isConfirmed: false,
        statusLabel: `${slots[slots.length - 1]} 가집계 (확정 대기)`
      };
    }
    let lastPassed = null;
    let nextSlot = null;
    for (const s of slots) {
      if (hhmm >= slotToHhmm(s)) lastPassed = s;
      else if (!nextSlot) nextSlot = s;
    }
    if (!lastPassed) {
      return {
        slots,
        currentSlot: null,
        nextSlot: slots[0],
        isConfirmed: false,
        statusLabel: `${slots[0]} 첫 가집계 대기`
      };
    }
    return {
      slots,
      currentSlot: lastPassed,
      nextSlot: nextSlot || '15:40 확정치',
      isConfirmed: false,
      statusLabel: `${lastPassed} 가집계`
    };
  };

  const foreign = evalActorSchedule(FOREIGN_PROVISIONAL_SLOTS);
  const inst = evalActorSchedule(INST_PROVISIONAL_SLOTS);

  let mode = 'PROVISIONAL';
  let badgeLabel = '장중 가집계';
  let headlineTime = '';
  let subNotice = '';
  let nextRefreshAt = null;

  if (isFinalConfirmed) {
    mode = 'CONFIRMED';
    badgeLabel = '장 마감 확정치';
    const refDate = latestSpotDate || todayDate;
    headlineTime = `${refDate} 장 마감 확정치 기준`;
    subNotice = isTradingDay
      ? '정규장 마감 이후 최종 확정 수급으로 교체되었습니다.'
      : '휴장일 기준 직전 거래일 최종 확정 수급입니다.';
  } else if (isClosingPending) {
    mode = 'CLOSING_PENDING';
    badgeLabel = '마감 확정 집계 중';
    headlineTime = `${todayDate} 14:30 가집계 (마감 확정 대기)`;
    subNotice = '정규장 종료 직후입니다. 15:40 이후 장 마감 확정치로 자동 교체됩니다.';
    nextRefreshAt = '15:40 확정치';
  } else if (isPreProvisional) {
    mode = 'PRE_MARKET';
    badgeLabel = '전일 확정치 (가집계 전)';
    headlineTime = `${latestSpotDate || todayDate} 장 마감 확정치 (09:30 첫 가집계 전)`;
    subNotice = '외국인 09:30 · 기관 10:00 첫 가집계 시각에 자동으로 장중 수급을 갱신합니다.';
    nextRefreshAt = '09:30';
  } else {
    mode = 'PROVISIONAL';
    badgeLabel = '장중 가집계';
    if (foreign.currentSlot && inst.currentSlot && foreign.currentSlot === inst.currentSlot) {
      headlineTime = `${todayDate} ${foreign.currentSlot} 가집계 기준`;
    } else {
      const fTxt = foreign.currentSlot ? `외국인 ${foreign.currentSlot}` : '외국인 대기';
      const iTxt = inst.currentSlot ? `기관 ${inst.currentSlot}` : '기관 10:00 대기';
      headlineTime = `${todayDate} · ${fTxt} / ${iTxt} 가집계 기준`;
    }
    const upcoming = SEMI_SUPPLY_REFRESH_SLOTS.find((s) => slotToHhmm(s) > hhmm) || '15:40';
    nextRefreshAt = upcoming === '15:40' ? '15:40 확정치' : upcoming;
    subNotice = '장중에는 외국인(09:30·11:20·13:20·14:30) / 기관(10:00·11:20·13:20·14:30) 가집계 시각에 맞춰 자동 갱신되며, 장 마감 후 확정치로 교체됩니다.';
  }

  const intradayFutTime = latestIntraday?.fut?.timeLabel || null;
  const intradayKospiTime = latestIntraday?.kospi?.timeLabel || null;
  const spotIsToday = Boolean(latestSpotDate && latestSpotDate === todayDate);

  return {
    mode,
    badgeLabel,
    headlineTime,
    subNotice,
    todayDate,
    checkedAtKst: session.kstFull,
    checkedTimeHm: session.timePart.slice(0, 5),
    isTradingDay,
    isConfirmed: mode === 'CONFIRMED',
    nextRefreshAt,
    latestSpotDate: latestSpotDate || '-',
    spotIsToday,
    intradayFutTime,
    intradayKospiTime,
    foreign,
    inst,
    allRefreshSlots: SEMI_SUPPLY_REFRESH_SLOTS
  };
}

function formatDateFromLocal(raw) {
  const s = String(raw || '').replace(/\D/g, '');
  if (s.length >= 8) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return String(raw || '').slice(0, 10);
}

// ---------- ETF Discovery (Live KRX List + Fallbacks) ----------
export function resolveRelatedEtfs(etfItems = []) {
  const byValue = [...etfItems].sort((a, b) => (b.tradingValueMillion || 0) - (a.tradingValueMillion || 0));
  const byCode = new Map(etfItems.map((x) => [x.code, x]));

  const findBest = (regex, excludeRegex, fallbacks, meta) => {
    const matched = byValue
      .filter((x) => regex.test(x.name) && (!excludeRegex || !excludeRegex.test(x.name)))
      .slice(0, 2)
      .map((x) => ({
        code: x.code,
        name: x.name,
        price: x.price,
        changeRate: x.changeRate,
        tradingValueMillion: x.tradingValueMillion,
        tradingValueText: x.tradingValueText,
        marketCapText: x.marketCapText,
        ...meta
      }));
    if (matched.length > 0) return matched;
    return fallbacks.map((fb) => {
      const live = byCode.get(fb.code);
      return {
        code: fb.code,
        name: live?.name || fb.name,
        price: live?.price ?? null,
        changeRate: live?.changeRate ?? null,
        tradingValueMillion: live?.tradingValueMillion ?? 0,
        tradingValueText: live?.tradingValueText || '-',
        marketCapText: live?.marketCapText || '-',
        ...meta
      };
    });
  };

  const semiLev = findBest(/반도체.*(레버리지|2X)/i, /인버스|미국|필라델피아|글로벌|일본/i, FALLBACK_SEMI_ETFS.lev, {
    side: 'LONG', mult: 2, scope: 'SEMI', role: '국내 반도체 2X 레버리지'
  });
  const semiInv = findBest(/반도체.*인버스/i, /미국|필라델피아/i, FALLBACK_SEMI_ETFS.inv, {
    side: 'SHORT', mult: -2, scope: 'SEMI', role: '국내 반도체 인버스'
  });

  const indexEtfs = INDEX_DERIV_ETFS.map((def) => {
    const live = byCode.get(def.code);
    return {
      ...def,
      name: live?.name || def.name,
      price: live?.price ?? null,
      changeRate: live?.changeRate ?? null,
      tradingValueMillion: live?.tradingValueMillion ?? 0,
      tradingValueText: live?.tradingValueText || '-',
      marketCapText: live?.marketCapText || '-'
    };
  });

  const perStock = {};
  for (const st of CORE_STOCKS) {
    perStock[st.key] = {
      singleLev: findBest(st.singleLevRegex, /인버스|혼합|채권/i, st.fallbackSingleLev, {
        side: 'LONG', mult: 2, scope: 'SINGLE', role: `${st.shortName} 단일 레버리지`
      }).slice(0, 1),
      singleInv: findBest(st.singleInvRegex, /혼합|채권/i, st.fallbackSingleInv, {
        side: 'SHORT', mult: -2, scope: 'SINGLE', role: `${st.shortName} 단일 인버스`
      }).slice(0, 1)
    };
  }

  return { perStock, semiLev: semiLev.slice(0, 2), semiInv: semiInv.slice(0, 1), indexEtfs };
}

// ---------- Direction & Position Matrix Classification ----------
function dirLabel(val, threshold, posText = '매수', negText = '매도', flatText = '중립') {
  if (val === null || val === undefined || !Number.isFinite(val)) {
    return { code: 'NONE', label: '데이터없음', cls: 'flat', pill: 'pill' };
  }
  if (val >= threshold) return { code: 'BUY', label: posText, cls: 'up', pill: 'pill-up' };
  if (val <= -threshold) return { code: 'SELL', label: negText, cls: 'down', pill: 'pill-down' };
  return { code: 'FLAT', label: flatText, cls: 'flat', pill: 'pill' };
}

function classifyPositionRegime(spotEok, levEok, invEok, futContracts, futEok) {
  const spotBuy = spotEok >= 80;
  const spotSell = spotEok <= -80;
  const invBuy = invEok >= 15;
  const invSell = invEok <= -15;
  const levBuy = levEok >= 15;
  const levSell = levEok <= -15;
  const futLong = (futContracts ?? 0) >= 350 || (futEok ?? 0) >= 500;
  const futShort = (futContracts ?? 0) <= -350 || (futEok ?? 0) <= -500;

  if (spotSell && (invBuy || futShort)) {
    const both = invBuy && futShort;
    return {
      code: 'SPOT_SELL_SHORT_SYNC',
      label: both ? '본주 매도 + 인버스 매수 + 지수 숏 (강한 하방 베팅)' : futShort ? '본주 매도 + 지수 선물 숏 (하방 압력)' : '본주 매도 + 인버스 매수 (하락 헤지)',
      shortLabel: '본주매도 · 숏동조',
      stance: 'BEARISH',
      pill: 'pill-down',
      plainExplain: '본주를 매도하면서 동시에 인버스(곱버스) 매수 또는 코스피200 선물 숏으로 하방 포지션을 구축 중입니다. 추격 매수를 자제하고 본주 비중 축소·리스크 관리가 필요한 구간입니다.'
    };
  }
  if (spotBuy && (futLong || levBuy || invSell)) {
    const strong = futLong && (levBuy || invSell);
    return {
      code: 'SPOT_BUY_LONG_SYNC',
      label: strong ? '본주 매수 + 레버리지 매수/인버스 청산 + 지수 롱 (강한 상방)' : '본주 매수 + 지수 롱 동조 (상승 우위)',
      shortLabel: '본주매수 · 롱동조',
      stance: 'BULLISH',
      pill: 'pill-up',
      plainExplain: '본주 순매수와 함께 지수 선물 롱·레버리지 유입(또는 인버스 청산)이 동조하고 있습니다. 가장 신뢰도 높은 상승 수급 패턴으로 본주 매수/보유에 우호적입니다.'
    };
  }
  if (spotSell && futLong) {
    return {
      code: 'SPOT_SELL_INDEX_LONG',
      label: '본주 매도 · 지수 선물 롱 (업종 순환매 / 로테이션)',
      shortLabel: '본주매도 · 지수롱',
      stance: 'ROTATION',
      pill: 'pill-forecast',
      plainExplain: '해당 반도체 본주에서는 차익실현 매도가 나오지만 지수 선물은 롱을 유지 중입니다. 시장 급락보다는 타 대형주·업종으로의 자금 순환매(로테이션) 성격이 강합니다.'
    };
  }
  if (spotBuy && (futShort || invBuy)) {
    return {
      code: 'SPOT_BUY_HEDGE_SHORT',
      label: '본주 매수 · 지수 숏/인버스 헤지 (저점 분할 매집)',
      shortLabel: '본주매수 · 숏헤지',
      stance: 'HEDGED_ACCUM',
      pill: 'pill-analysis',
      plainExplain: '지수 하락 위험은 선물 숏·인버스로 방어(헤지)하면서도 본주 현물은 저점에서 분할 매집하는 전형적인 기관·외국인 바닥 탐색 패턴입니다.'
    };
  }
  if (spotSell && levSell) {
    return {
      code: 'SPOT_SELL_DELEVERAGE',
      label: '본주 매도 + 레버리지 축소 (고점 차익실현)',
      shortLabel: '차익실현 · 레버리지축소',
      stance: 'CAUTIOUS',
      pill: 'pill-forecast',
      plainExplain: '본주와 레버리지 포지션을 동시에 축소하는 차익실현 국면입니다. 인버스·선물 숏까지 가세하면 조정 폭이 커질 수 있어 분할 익절로 대응하세요.'
    };
  }
  if (spotBuy) {
    return {
      code: 'SPOT_BUY_ONLY',
      label: '본주 단독 순매수 (지수 중립)',
      shortLabel: '본주 단독매수',
      stance: 'MILD_BULL',
      pill: 'pill-up',
      plainExplain: '지수 선물·파생은 중립권이나 본주 현물에 선택적 매수세가 유입되고 있습니다. 선물 롱이 동반되면 상승 탄력이 강화됩니다.'
    };
  }
  if (spotSell) {
    return {
      code: 'SPOT_SELL_ONLY',
      label: '본주 단독 순매도 (지수 중립)',
      shortLabel: '본주 단독매도',
      stance: 'MILD_BEAR',
      pill: 'pill-down',
      plainExplain: '지수 파생의 강한 숏은 없으나 본주에서 단독 매도 물량이 출회되고 있습니다. 지지선 이탈 여부를 확인하며 관망하세요.'
    };
  }
  return {
    code: 'NEUTRAL_WAIT',
    label: '수급 중립 · 방향성 탐색',
    shortLabel: '방향성 탐색',
    stance: 'NEUTRAL',
    pill: 'pill',
    plainExplain: '본주·레버리지·인버스·지수선물 모두 뚜렷한 한쪽 쏠림 없이 방향성을 탐색 중인 구간입니다.'
  };
}

// ---------- 외국인·기관 동시 포지션 "한마디 분석" (화면 실측 데이터 + 지난 60거래일 익일 등락) ----------
function getActorDirectionBucket(regime) {
  const stance = regime?.stance || 'NEUTRAL';
  if (stance === 'BULLISH' || stance === 'MILD_BULL') return 'BULL';
  if (stance === 'BEARISH' || stance === 'MILD_BEAR' || stance === 'CAUTIOUS') return 'BEAR';
  if (stance === 'HEDGED_ACCUM') return 'HEDGED_BUY';
  if (stance === 'ROTATION') return 'ROTATION';
  return 'NEUTRAL';
}

function describeActorForOneLine(actorData) {
  const regime = actorData?.regime;
  const code = regime?.code || 'NEUTRAL_WAIT';
  const invBuy = actorData?.invState?.code === 'BUY';
  const futShort = actorData?.futState?.code === 'SELL';
  const futLong = actorData?.futState?.code === 'BUY';
  const levBuy = actorData?.levState?.code === 'BUY';

  if (code === 'SPOT_BUY_LONG_SYNC') {
    return (futLong && levBuy) ? '강한 상승 우위' : '상승 우위';
  }
  if (code === 'SPOT_BUY_ONLY') return '상승 우위(본주 매수)';
  if (code === 'SPOT_SELL_SHORT_SYNC') {
    return invBuy && !futShort ? '하방 헤지' : futShort && invBuy ? '강한 하방 베팅' : '하방 헤지';
  }
  if (code === 'SPOT_SELL_DELEVERAGE') return '하방 경계(차익실현)';
  if (code === 'SPOT_SELL_ONLY') return '하방 우위(본주 매도)';
  if (code === 'SPOT_BUY_HEDGE_SHORT') return '본주 매집·하방 헤지';
  if (code === 'SPOT_SELL_INDEX_LONG') return '본주 매도·지수 롱';
  return '중립 탐색';
}

function classifyPairPatternCode(foreignRegime, instRegime) {
  const fDir = getActorDirectionBucket(foreignRegime);
  const iDir = getActorDirectionBucket(instRegime);

  if (fDir === 'BULL' && iDir === 'BULL') return 'BOTH_BULL';
  if (fDir === 'BEAR' && iDir === 'BEAR') return 'BOTH_BEAR';

  const fBullish = fDir === 'BULL' || fDir === 'HEDGED_BUY';
  const iBullish = iDir === 'BULL' || iDir === 'HEDGED_BUY';
  const fBearish = fDir === 'BEAR' || fDir === 'ROTATION';
  const iBearish = iDir === 'BEAR' || iDir === 'ROTATION';

  if ((fBullish && iBearish) || (fBearish && iBullish)) return 'DIVERGENT';
  if (fDir === 'HEDGED_BUY' && iDir === 'HEDGED_BUY') return 'HEDGED_BOTH';
  if (fDir === 'ROTATION' && iDir === 'ROTATION') return 'ROTATION_BOTH';
  if (fDir === 'BULL' || iDir === 'BULL') return 'SINGLE_BULL';
  if (fDir === 'BEAR' || iDir === 'BEAR') return 'SINGLE_BEAR';
  if (fDir !== 'NEUTRAL' && iDir !== 'NEUTRAL' && fDir !== iDir) return 'DIVERGENT';
  return 'NEUTRAL';
}

function computeHistoricalPairPatternStats(alignedDays) {
  const recent60 = (alignedDays || []).slice(-60);
  const buckets = new Map();

  for (let i = 0; i < recent60.length - 1; i++) {
    const d = recent60[i];
    const next = recent60[i + 1];
    if (!d?.close || !next?.close) continue;

    const fReg = classifyPositionRegime(d.spotForeignEok, d.levForeignEok, d.invForeignEok, d.futForeignContracts, d.futForeignEok);
    const iReg = classifyPositionRegime(d.spotInstEok, d.levInstEok, d.invInstEok, d.futInstContracts, d.futInstEok);
    const pairCode = classifyPairPatternCode(fReg, iReg);
    const nextRetPct = ((next.close - d.close) / d.close) * 100;

    if (!buckets.has(pairCode)) buckets.set(pairCode, []);
    buckets.get(pairCode).push(nextRetPct);
  }

  const stats = {};
  for (const [code, arr] of buckets.entries()) {
    const upCnt = arr.filter((r) => r > 0).length;
    stats[code] = {
      sampleDays: arr.length,
      avgNextDayReturnPct: round(avg(arr), 2),
      upRatePct: arr.length ? round((upCnt / arr.length) * 100, 1) : null
    };
  }
  return {
    windowDays: recent60.length,
    byPattern: stats
  };
}

function buildOneLinePositionSummary(foreignActor, instActor, pairStats, oppositeStats) {
  const fReg = foreignActor?.regime;
  const iReg = instActor?.regime;
  const pairCode = classifyPairPatternCode(fReg, iReg);
  const fText = describeActorForOneLine(foreignActor);
  const iText = describeActorForOneLine(instActor);

  let tag = '방향 탐색';
  let tone = 'neutral';
  let headline = '';

  if (pairCode === 'BOTH_BULL') {
    const bothSync = fReg?.code === 'SPOT_BUY_LONG_SYNC' && iReg?.code === 'SPOT_BUY_LONG_SYNC';
    tag = '동반 상승';
    tone = 'bull';
    headline = bothSync
      ? '외국인·기관 동반 상승 포지션 — 가장 신뢰도 높은 패턴'
      : `외국인(${fText})·기관(${iText}) 동반 상승 — 매수 방향 일치`;
  } else if (pairCode === 'BOTH_BEAR') {
    const bothSync = fReg?.code === 'SPOT_SELL_SHORT_SYNC' && iReg?.code === 'SPOT_SELL_SHORT_SYNC';
    tag = '동반 하방';
    tone = 'bear';
    headline = bothSync
      ? '외국인·기관 동반 하방 포지션 — 하방 압력 집중, 비중 관리 구간'
      : `외국인(${fText})·기관(${iText}) 동반 하방 — 하락 경계 구간`;
  } else if (pairCode === 'DIVERGENT') {
    tag = '방향 갈림, 추격 자제';
    tone = 'split';
    headline = `외국인은 ${fText}, 기관은 ${iText} — 방향 갈림, 추격 자제`;
  } else if (pairCode === 'SINGLE_BULL') {
    const bullWho = getActorDirectionBucket(fReg) === 'BULL' ? '외국인' : '기관';
    const otherWho = bullWho === '외국인' ? '기관' : '외국인';
    tag = `${bullWho} 상승 우위`;
    tone = 'bull';
    headline = `${bullWho}은 상승 우위, ${otherWho}은 중립 — 동조 여부 확인 구간`;
  } else if (pairCode === 'SINGLE_BEAR') {
    const bearWho = getActorDirectionBucket(fReg) === 'BEAR' ? '외국인' : '기관';
    const otherWho = bearWho === '외국인' ? '기관' : '외국인';
    tag = `${bearWho} 하방 경계`;
    tone = 'bear';
    headline = `${bearWho}은 ${bearWho === '외국인' ? fText : iText}, ${otherWho}은 중립 — 하방 경계 구간`;
  } else if (pairCode === 'HEDGED_BOTH') {
    tag = '저점 매집·헤지';
    tone = 'split';
    headline = '외국인·기관 모두 본주 매수 + 지수 하방 헤지 — 분할 탐색 구간';
  } else if (pairCode === 'ROTATION_BOTH') {
    tag = '순환매 구간';
    tone = 'split';
    headline = '외국인·기관 본주 매도·지수 선물 롱 — 업종 순환매 구간';
  } else {
    tag = '방향 탐색';
    tone = 'neutral';
    headline = '외국인·기관 모두 중립 탐색 구간 — 방향 확정 대기';
  }

  // 지난 60거래일 실측 익일 평균 등락 (해당 동시 포지션 패턴 우선, 표본 부족 시 외국인 실측 매수/매도 패턴 폴백)
  const matched = pairStats?.byPattern?.[pairCode] || null;
  let empiricalNextDayPct = null;
  let empiricalSampleDays = 0;
  let empiricalBasis = '';
  let empiricalNote = '';

  const fmtPctInline = (v) => `${v > 0 ? '+' : ''}${Number(v).toFixed(2)}%`;

  if (matched && matched.sampleDays >= 3 && matched.avgNextDayReturnPct !== null) {
    empiricalNextDayPct = matched.avgNextDayReturnPct;
    empiricalSampleDays = matched.sampleDays;
    empiricalBasis = '동일 동시 포지션 패턴';
    empiricalNote = `과거 이 패턴 다음날 평균 ${fmtPctInline(empiricalNextDayPct)}`;
  } else {
    const fSpot = foreignActor?.spotEok ?? 0;
    const oppRef = fSpot <= -50
      ? { stat: oppositeStats?.foreign?.whenSellingSpot, label: '외국인 본주 매도 시' }
      : fSpot >= 50
        ? { stat: oppositeStats?.foreign?.whenBuyingSpot, label: '외국인 본주 매수 시' }
        : null;
    if (oppRef?.stat && oppRef.stat.daysCount >= 1 && oppRef.stat.avgNextDayReturnPct !== null) {
      empiricalNextDayPct = oppRef.stat.avgNextDayReturnPct;
      empiricalSampleDays = oppRef.stat.daysCount;
      empiricalBasis = oppRef.label;
      empiricalNote = `과거 ${oppRef.label} 다음날 평균 ${fmtPctInline(empiricalNextDayPct)}`;
    } else if (matched && matched.sampleDays > 0 && matched.avgNextDayReturnPct !== null) {
      empiricalNextDayPct = matched.avgNextDayReturnPct;
      empiricalSampleDays = matched.sampleDays;
      empiricalBasis = '동일 동시 포지션 패턴';
      empiricalNote = `과거 이 패턴 다음날 평균 ${fmtPctInline(empiricalNextDayPct)}`;
    }
  }

  return {
    pairCode,
    tag,
    tone,
    headline,
    empiricalNextDayPct,
    empiricalSampleDays,
    empiricalWindowDays: pairStats?.windowDays || 0,
    empiricalBasis,
    empiricalNote
  };
}

// ---------- Historical Opposite-Situation Cross-Tabulation ----------
function computeOppositeSituationStats(alignedDays) {
  const analyzeActor = (actorKey) => {
    const spotKey = actorKey === 'foreign' ? 'spotForeignEok' : 'spotInstEok';
    const levKey = actorKey === 'foreign' ? 'levForeignEok' : 'levInstEok';
    const invKey = actorKey === 'foreign' ? 'invForeignEok' : 'invInstEok';
    const futConKey = actorKey === 'foreign' ? 'futForeignContracts' : 'futInstContracts';
    const futEokKey = actorKey === 'foreign' ? 'futForeignEok' : 'futInstEok';
    const peerSpotKey = actorKey === 'foreign' ? 'spotInstEok' : 'spotForeignEok';

    const sellDays = alignedDays.filter((d) => d[spotKey] <= -50);
    const buyDays = alignedDays.filter((d) => d[spotKey] >= 50);

    const summarize = (days) => {
      const n = days.length;
      if (!n) {
        return {
          daysCount: 0,
          avgSpotEok: 0,
          invBuyRatePct: null,
          invSellRatePct: null,
          avgInvEok: null,
          levBuyRatePct: null,
          levSellRatePct: null,
          avgLevEok: null,
          futLongRatePct: null,
          futShortRatePct: null,
          avgFutContracts: null,
          avgFutEok: null,
          peerSameDirRatePct: null,
          avgNextDayReturnPct: null
        };
      }
      const invValid = days.filter((d) => d.hasDerivEtf);
      const futValid = days.filter((d) => d.hasFut);
      const nextRet = [];
      for (const d of days) {
        const idx = alignedDays.indexOf(d);
        if (idx >= 0 && idx + 1 < alignedDays.length && d.close && alignedDays[idx + 1].close) {
          nextRet.push(((alignedDays[idx + 1].close - d.close) / d.close) * 100);
        }
      }
      const isSellGroup = avg(days.map((d) => d[spotKey])) < 0;
      const peerSame = days.filter((d) => (isSellGroup ? d[peerSpotKey] < 0 : d[peerSpotKey] > 0)).length;

      return {
        daysCount: n,
        avgSpotEok: round(avg(days.map((d) => d[spotKey])), 0),
        invBuyRatePct: invValid.length ? round((invValid.filter((d) => d[invKey] > 0).length / invValid.length) * 100, 1) : null,
        invSellRatePct: invValid.length ? round((invValid.filter((d) => d[invKey] < 0).length / invValid.length) * 100, 1) : null,
        avgInvEok: invValid.length ? round(avg(invValid.map((d) => d[invKey])), 1) : null,
        levBuyRatePct: invValid.length ? round((invValid.filter((d) => d[levKey] > 0).length / invValid.length) * 100, 1) : null,
        levSellRatePct: invValid.length ? round((invValid.filter((d) => d[levKey] < 0).length / invValid.length) * 100, 1) : null,
        avgLevEok: invValid.length ? round(avg(invValid.map((d) => d[levKey])), 1) : null,
        futLongRatePct: futValid.length ? round((futValid.filter((d) => d[futConKey] > 0 || d[futEokKey] > 0).length / futValid.length) * 100, 1) : null,
        futShortRatePct: futValid.length ? round((futValid.filter((d) => d[futConKey] < 0 || d[futEokKey] < 0).length / futValid.length) * 100, 1) : null,
        avgFutContracts: futValid.length ? Math.round(avg(futValid.map((d) => d[futConKey])) || 0) : null,
        avgFutEok: futValid.length ? round(avg(futValid.map((d) => d[futEokKey])), 0) : null,
        peerSameDirRatePct: round((peerSame / n) * 100, 1),
        avgNextDayReturnPct: round(avg(nextRet), 2)
      };
    };

    return {
      whenSellingSpot: summarize(sellDays),
      whenBuyingSpot: summarize(buyDays)
    };
  };

  return {
    totalAnalyzedDays: alignedDays.length,
    foreign: analyzeActor('foreign'),
    inst: analyzeActor('inst')
  };
}

// ---------- Cycle & Timing Engine (Accumulation -> Sell Turn & Sell Exhaustion -> Re-Buy) ----------
export function analyzeForeignCyclesAndTiming(alignedDays, technicals, globalSnapshot) {
  const n = alignedDays.length;
  if (n < 10) {
    return {
      available: false,
      reason: '외국인 누적 수급 시계열 데이터 부족 (최소 10거래일 필요)'
    };
  }

  // 1) Build cumulative foreign net-buy curve (억원) & smoothed 3-day curve
  const cumF = [];
  let acc = 0;
  for (let i = 0; i < n; i++) {
    acc += alignedDays[i].spotForeignEok || 0;
    cumF.push(round(acc, 1));
  }
  const smoothCumF = cumF.map((_, i) => {
    const slice = cumF.slice(Math.max(0, i - 1), Math.min(n, i + 2));
    return avg(slice);
  });

  // Adaptive minimum swing threshold based on stock's actual daily foreign flow scale
  const absDaily = alignedDays.map((d) => Math.abs(d.spotForeignEok || 0)).filter((v) => v > 0);
  const medDaily = median(absDaily) || 400;
  const totalRange = Math.max(...cumF) - Math.min(...cumF);
  const minSwingEok = Math.max(300, Math.min(totalRange * 0.22, medDaily * 2.1));

  // 2) ZigZag Pivot Detection on Foreign Cumulative Flow
  const pivots = []; // { index, type: 'TROUGH' | 'PEAK', cumVal }
  let dir = 0; // 1 = rising, -1 = falling
  let extIdx = 0;
  let extVal = smoothCumF[0];

  for (let i = 1; i < n; i++) {
    const v = smoothCumF[i];
    if (dir === 0) {
      if (v - extVal >= minSwingEok) {
        pivots.push({ index: extIdx, type: 'TROUGH', cumVal: cumF[extIdx] });
        dir = 1;
        extIdx = i;
        extVal = v;
      } else if (extVal - v >= minSwingEok) {
        pivots.push({ index: extIdx, type: 'PEAK', cumVal: cumF[extIdx] });
        dir = -1;
        extIdx = i;
        extVal = v;
      } else if (v < extVal) {
        // track lowest initial point before first move
        if (Math.abs(v - smoothCumF[0]) > Math.abs(extVal - smoothCumF[0])) {
          extIdx = i;
          extVal = v;
        }
      }
    } else if (dir === 1) {
      if (v >= extVal) {
        extIdx = i;
        extVal = v;
      } else if (extVal - v >= minSwingEok) {
        // Confirm peak on raw cumF near extIdx (±2 days)
        let bestP = extIdx;
        for (let k = Math.max(0, extIdx - 2); k <= Math.min(n - 1, extIdx + 2); k++) {
          if (cumF[k] > cumF[bestP]) bestP = k;
        }
        pivots.push({ index: bestP, type: 'PEAK', cumVal: cumF[bestP] });
        dir = -1;
        extIdx = i;
        extVal = v;
      }
    } else if (dir === -1) {
      if (v <= extVal) {
        extIdx = i;
        extVal = v;
      } else if (v - extVal >= minSwingEok) {
        let bestT = extIdx;
        for (let k = Math.max(0, extIdx - 2); k <= Math.min(n - 1, extIdx + 2); k++) {
          if (cumF[k] < cumF[bestT]) bestT = k;
        }
        pivots.push({ index: bestT, type: 'TROUGH', cumVal: cumF[bestT] });
        dir = 1;
        extIdx = i;
        extVal = v;
      }
    }
  }

  // Fallback if trend was monotonic across the entire window: use global min and global max
  if (pivots.length < 2) {
    let minIdx = 0;
    let maxIdx = 0;
    for (let i = 1; i < n; i++) {
      if (cumF[i] < cumF[minIdx]) minIdx = i;
      if (cumF[i] > cumF[maxIdx]) maxIdx = i;
    }
    pivots.length = 0;
    if (minIdx < maxIdx) {
      pivots.push({ index: minIdx, type: 'TROUGH', cumVal: cumF[minIdx] });
      pivots.push({ index: maxIdx, type: 'PEAK', cumVal: cumF[maxIdx] });
    } else if (maxIdx < minIdx) {
      pivots.push({ index: maxIdx, type: 'PEAK', cumVal: cumF[maxIdx] });
      pivots.push({ index: minIdx, type: 'TROUGH', cumVal: cumF[minIdx] });
    }
  }

  // Deduplicate adjacent identical types just in case
  const cleanPivots = [];
  for (const p of pivots) {
    if (!cleanPivots.length || cleanPivots[cleanPivots.length - 1].type !== p.type) {
      cleanPivots.push(p);
    }
  }

  // Helper: find actual price extreme within ±3 trading days around pivot
  const findLocalPriceExtreme = (centerIdx, mode) => {
    const lo = Math.max(0, centerIdx - 3);
    const hi = Math.min(n - 1, centerIdx + 3);
    let best = centerIdx;
    for (let k = lo; k <= hi; k++) {
      const val = mode === 'LOW' ? (alignedDays[k].low || alignedDays[k].close) : (alignedDays[k].high || alignedDays[k].close);
      const bestVal = mode === 'LOW' ? (alignedDays[best].low || alignedDays[best].close) : (alignedDays[best].high || alignedDays[best].close);
      if (mode === 'LOW' ? val < bestVal : val > bestVal) best = k;
    }
    return {
      idx: best,
      date: alignedDays[best].date,
      price: mode === 'LOW' ? (alignedDays[best].low || alignedDays[best].close) : (alignedDays[best].high || alignedDays[best].close)
    };
  };

  // 3) Extract Completed BUY Cycles (TROUGH -> PEAK) & SELL Cycles (PEAK -> TROUGH)
  const buyCycles = [];
  const sellCycles = [];

  for (let p = 0; p < cleanPivots.length - 1; p++) {
    const a = cleanPivots[p];
    const b = cleanPivots[p + 1];
    if (b.index <= a.index) continue;
    const legDays = alignedDays.slice(a.index + 1, b.index + 1);
    const leadStart = Math.max(0, b.index - 4);
    const leadWindow = alignedDays.slice(leadStart, b.index + 1); // D-4..D0 (5 trading days before turn)

    if (a.type === 'TROUGH' && b.type === 'PEAK') {
      const lowRef = findLocalPriceExtreme(a.index, 'LOW');
      const highRef = findLocalPriceExtreme(b.index, 'HIGH');
      const netBuyEok = round(cumF[b.index] - cumF[a.index], 1);
      const netBuyManJu = round(sumBy(legDays, (d) => d.spotForeignQty) / 10_000, 1);
      const risePct = lowRef.price > 0 ? round(((highRef.price - lowRef.price) / lowRef.price) * 100, 2) : null;

      // Check how many days before peak did Futures or Inverse turn bearish
      let leadBearDays = 0;
      for (let k = b.index; k >= leadStart; k--) {
        const d = alignedDays[k];
        if (d.futForeignContracts < 0 || d.invForeignEok > 0) leadBearDays++;
      }

      buyCycles.push({
        type: 'BUY_TO_SELL',
        startDate: alignedDays[a.index].date,
        endDate: alignedDays[b.index].date,
        startIdx: a.index,
        endIdx: b.index,
        tradingDays: b.index - a.index,
        troughPrice: lowRef.price,
        peakPrice: highRef.price,
        riseFromBottomPct: risePct,
        foreignNetBuyEok: netBuyEok,
        foreignNetBuyManJu: netBuyManJu,
        instNetEok: round(sumBy(legDays, (d) => d.spotInstEok), 1),
        // Pre-sell (매도 전환 직전 5일) derivative positions
        preSellInvForeignEok: round(sumBy(leadWindow, (d) => d.invForeignEok), 1),
        preSellInvInstEok: round(sumBy(leadWindow, (d) => d.invInstEok), 1),
        preSellLevForeignEok: round(sumBy(leadWindow, (d) => d.levForeignEok), 1),
        preSellLevInstEok: round(sumBy(leadWindow, (d) => d.levInstEok), 1),
        preSellFutForeignContracts: Math.round(sumBy(leadWindow, (d) => d.futForeignContracts)),
        preSellFutForeignEok: round(sumBy(leadWindow, (d) => d.futForeignEok), 1),
        preSellBearSignalDays: leadBearDays
      });
    } else if (a.type === 'PEAK' && b.type === 'TROUGH') {
      const highRef = findLocalPriceExtreme(a.index, 'HIGH');
      const lowRef = findLocalPriceExtreme(b.index, 'LOW');
      const netSellEok = round(Math.abs(cumF[b.index] - cumF[a.index]), 1);
      const netSellManJu = round(Math.abs(sumBy(legDays, (d) => d.spotForeignQty)) / 10_000, 1);
      const drawdownPct = highRef.price > 0 ? round(((lowRef.price - highRef.price) / highRef.price) * 100, 2) : null;

      let leadBullDays = 0;
      for (let k = b.index; k >= leadStart; k--) {
        const d = alignedDays[k];
        if (d.futForeignContracts > 0 || d.invForeignEok < 0 || d.levForeignEok > 0) leadBullDays++;
      }

      sellCycles.push({
        type: 'SELL_TO_BUY',
        startDate: alignedDays[a.index].date,
        endDate: alignedDays[b.index].date,
        startIdx: a.index,
        endIdx: b.index,
        tradingDays: b.index - a.index,
        peakPrice: highRef.price,
        troughPrice: lowRef.price,
        drawdownFromPeakPct: drawdownPct,
        foreignNetSellEok: netSellEok,
        foreignNetSellManJu: netSellManJu,
        instNetEok: round(sumBy(legDays, (d) => d.spotInstEok), 1),
        // Pre-buy (매수 전환 직전 5일) derivative positions
        preBuyInvForeignEok: round(sumBy(leadWindow, (d) => d.invForeignEok), 1),
        preBuyLevForeignEok: round(sumBy(leadWindow, (d) => d.levForeignEok), 1),
        preBuyFutForeignContracts: Math.round(sumBy(leadWindow, (d) => d.futForeignContracts)),
        preBuyFutForeignEok: round(sumBy(leadWindow, (d) => d.futForeignEok), 1),
        preBuyBullSignalDays: leadBullDays
      });
    }
  }

  // 4) Empirical Benchmarks (from actual detected cycles, with rolling 20-day fallback if only 1 direction occurred)
  const rolling20PeakRise = (() => {
    const slice = alignedDays.slice(-40);
    const lo = Math.min(...slice.map((d) => d.low || d.close));
    const hi = Math.max(...slice.map((d) => d.high || d.close));
    return lo > 0 ? round(((hi - lo) / lo) * 100, 1) : 12.0;
  })();

  const avgForeignBuyBeforeSellEok = buyCycles.length
    ? round(avg(buyCycles.map((c) => c.foreignNetBuyEok)), 0)
    : round(medDaily * 6.5, 0);
  const avgForeignBuyBeforeSellManJu = buyCycles.length
    ? round(avg(buyCycles.map((c) => c.foreignNetBuyManJu)), 1)
    : null;
  const avgRiseFromBottomBeforeSellPct = buyCycles.length
    ? round(avg(buyCycles.map((c) => c.riseFromBottomPct)), 2)
    : round(Math.max(6, Math.min(25, rolling20PeakRise * 0.75)), 2);
  const avgBuyCycleDays = buyCycles.length ? round(avg(buyCycles.map((c) => c.tradingDays)), 1) : 10;

  const avgPreSellInvForeignEok = buyCycles.length ? round(avg(buyCycles.map((c) => c.preSellInvForeignEok)), 1) : null;
  const avgPreSellInvInstEok = buyCycles.length ? round(avg(buyCycles.map((c) => c.preSellInvInstEok)), 1) : null;
  const avgPreSellLevForeignEok = buyCycles.length ? round(avg(buyCycles.map((c) => c.preSellLevForeignEok)), 1) : null;
  const avgPreSellFutContracts = buyCycles.length ? Math.round(avg(buyCycles.map((c) => c.preSellFutForeignContracts)) || 0) : null;
  const avgPreSellFutEok = buyCycles.length ? round(avg(buyCycles.map((c) => c.preSellFutForeignEok)), 0) : null;

  const avgForeignSellBeforeBuyEok = sellCycles.length
    ? round(avg(sellCycles.map((c) => c.foreignNetSellEok)), 0)
    : round(medDaily * 6.0, 0);
  const avgForeignSellBeforeBuyManJu = sellCycles.length
    ? round(avg(sellCycles.map((c) => c.foreignNetSellManJu)), 1)
    : null;
  const avgDrawdownBeforeBuyPct = sellCycles.length
    ? round(avg(sellCycles.map((c) => c.drawdownFromPeakPct)), 2)
    : round(-Math.max(5, Math.min(18, rolling20PeakRise * 0.55)), 2);
  const avgSellCycleDays = sellCycles.length ? round(avg(sellCycles.map((c) => c.tradingDays)), 1) : 9;

  const avgPreBuyInvForeignEok = sellCycles.length ? round(avg(sellCycles.map((c) => c.preBuyInvForeignEok)), 1) : null;
  const avgPreBuyLevForeignEok = sellCycles.length ? round(avg(sellCycles.map((c) => c.preBuyLevForeignEok)), 1) : null;
  const avgPreBuyFutContracts = sellCycles.length ? Math.round(avg(sellCycles.map((c) => c.preBuyFutForeignContracts)) || 0) : null;
  const avgPreBuyFutEok = sellCycles.length ? round(avg(sellCycles.map((c) => c.preBuyFutForeignEok)), 0) : null;

  // 5) Current Active Wave Tracking (from last confirmed pivot to latest trading day)
  const lastPivot = cleanPivots[cleanPivots.length - 1] || { index: Math.max(0, n - 10), type: 'TROUGH', cumVal: cumF[Math.max(0, n - 10)] };
  const latestDay = alignedDays[n - 1];
  const latestClose = latestDay.close;

  // Also compute recent 20-day / 40-day actual price trough & peak for clean reference
  const win30 = alignedDays.slice(-30);
  const recentLowObj = win30.reduce((best, d) => ((d.low || d.close) < (best.low || best.close) ? d : best), win30[0]);
  const recentHighObj = win30.reduce((best, d) => ((d.high || d.close) > (best.high || best.close) ? d : best), win30[0]);

  const activeLegDays = alignedDays.slice(lastPivot.index + 1);
  const activeDaysCount = activeLegDays.length;
  const activeCumDeltaEok = round(cumF[n - 1] - cumF[lastPivot.index], 1);
  const activeCumDeltaManJu = round(sumBy(activeLegDays, (d) => d.spotForeignQty) / 10_000, 1);

  // Determine whether currently in an Accumulation(BUY) leg or Distribution(SELL) leg
  const currentPhase = activeCumDeltaEok >= 0 ? 'ACCUMULATION_RALLY' : 'DISTRIBUTION_CORRECTION';
  const refBottomPrice = currentPhase === 'ACCUMULATION_RALLY'
    ? Math.min(findLocalPriceExtreme(lastPivot.index, 'LOW').price, recentLowObj.low || recentLowObj.close)
    : (recentLowObj.low || recentLowObj.close);
  const refPeakPrice = currentPhase === 'DISTRIBUTION_CORRECTION'
    ? Math.max(findLocalPriceExtreme(lastPivot.index, 'HIGH').price, recentHighObj.high || recentHighObj.close)
    : (recentHighObj.high || recentHighObj.close);

  const riseFromBottomPct = refBottomPrice > 0 ? round(((latestClose - refBottomPrice) / refBottomPrice) * 100, 2) : 0;
  const drawdownFromPeakPct = refPeakPrice > 0 ? round(((latestClose - refPeakPrice) / refPeakPrice) * 100, 2) : 0;

  // Progress gauges (0 ~ 140%)
  const buyPhaseRiseProgressPct = avgRiseFromBottomBeforeSellPct > 0
    ? round(clamp((riseFromBottomPct / avgRiseFromBottomBeforeSellPct) * 100, 0, 150), 1)
    : 0;
  const buyPhaseForeignProgressPct = avgForeignBuyBeforeSellEok > 0
    ? round(clamp((Math.max(0, activeCumDeltaEok) / avgForeignBuyBeforeSellEok) * 100, 0, 150), 1)
    : 0;
  const sellExhaustionForeignPct = avgForeignSellBeforeBuyEok > 0
    ? round(clamp((Math.max(0, -activeCumDeltaEok) / avgForeignSellBeforeBuyEok) * 100, 0, 150), 1)
    : 0;
  const sellExhaustionDrawdownPct = avgDrawdownBeforeBuyPct < 0
    ? round(clamp((Math.abs(Math.min(0, drawdownFromPeakPct)) / Math.abs(avgDrawdownBeforeBuyPct)) * 100, 0, 150), 1)
    : 0;

  // Recent 3D & 5D signals
  const last3 = alignedDays.slice(-3);
  const last5 = alignedDays.slice(-5);
  const prev5 = alignedDays.slice(-10, -5);
  const spotF1 = latestDay.spotForeignEok || 0;
  const spotF3 = round(sumBy(last3, (d) => d.spotForeignEok), 1);
  const spotF5 = round(sumBy(last5, (d) => d.spotForeignEok), 1);
  const spotFPrev5 = round(sumBy(prev5, (d) => d.spotForeignEok), 1);
  const spotI3 = round(sumBy(last3, (d) => d.spotInstEok), 1);
  const spotI5 = round(sumBy(last5, (d) => d.spotInstEok), 1);

  const invF5 = round(sumBy(last5, (d) => d.invForeignEok), 1);
  const invI5 = round(sumBy(last5, (d) => d.invInstEok), 1);
  const levF5 = round(sumBy(last5, (d) => d.levForeignEok), 1);
  const levI5 = round(sumBy(last5, (d) => d.levInstEok), 1);
  const futF5Con = Math.round(sumBy(last5, (d) => d.futForeignContracts));
  const futF5Eok = round(sumBy(last5, (d) => d.futForeignEok), 1);
  const futF1Con = Math.round(latestDay.futForeignContracts || 0);

  // Technical references
  const rsi14 = technicals?.available ? technicals.rsi14 : null;
  const ma20 = technicals?.available ? technicals.ma?.ma20 : null;
  const ma60 = technicals?.available ? technicals.ma?.ma60 : null;
  const ma20DispPct = ma20 ? round(((latestClose - ma20) / ma20) * 100, 2) : 0;
  const bbPosPct = technicals?.available && technicals.bollinger
    ? round(((latestClose - technicals.bollinger.lower) / Math.max(1, technicals.bollinger.upper - technicals.bollinger.lower)) * 100, 1)
    : 50;

  // Global macro check (SOX + USDKRW)
  const soxRate = globalSnapshot?.SOX?.changeRate ?? null;
  const fxRate = globalSnapshot?.USDKRW?.changeRate ?? null;
  const macroBullish = (soxRate !== null && soxRate >= 0.5) || (fxRate !== null && fxRate <= -0.3);
  const macroBearish = (soxRate !== null && soxRate <= -1.0) || (fxRate !== null && fxRate >= 0.45);

  // 6) BUY TIMING 5-POINT CHECKLIST & SCORE (0 ~ 100)
  const buyChecks = [];
  let buyScore = 0;

  // B1: Sell exhaustion or fresh turnaround after sell-off (25 pts)
  const b1Pass = sellExhaustionForeignPct >= 75 || (spotFPrev5 < -300 && spotF3 > 0);
  const b1Warn = !b1Pass && (sellExhaustionForeignPct >= 45 || (spotFPrev5 < 0 && spotF1 > 0));
  const b1Pts = b1Pass ? 25 : b1Warn ? 14 : (currentPhase === 'ACCUMULATION_RALLY' && buyPhaseRiseProgressPct < 45 ? 12 : 4);
  buyScore += b1Pts;
  buyChecks.push({
    id: 'sell_exhaustion',
    label: '외국인 본주 매도 물량 소진 구간',
    status: b1Pass ? 'PASS' : b1Warn ? 'WARN' : 'FAIL',
    points: b1Pts,
    maxPoints: 25,
    detail: currentPhase === 'DISTRIBUTION_CORRECTION'
      ? `현재 누적 매도 ${Math.abs(activeCumDeltaEok).toLocaleString()}억 / 과거 평균 매도 소진(${avgForeignSellBeforeBuyEok.toLocaleString()}억) 대비 ${sellExhaustionForeignPct}%`
      : `직전 저점 이후 외국인 +${activeCumDeltaEok.toLocaleString()}억 매집 중 (과거 평균 매집량 대비 ${buyPhaseForeignProgressPct}%)`
  });

  // B2: Price zone & technical support (22 pts)
  const b2Pass = (rsi14 !== null && rsi14 <= 42) || bbPosPct <= 25 || sellExhaustionDrawdownPct >= 75 || (ma20DispPct <= -2.5 && ma20DispPct >= -12);
  const b2Warn = !b2Pass && ((rsi14 !== null && rsi14 <= 54) || bbPosPct <= 48 || riseFromBottomPct <= (avgRiseFromBottomBeforeSellPct * 0.45));
  const b2Pts = b2Pass ? 22 : b2Warn ? 13 : 4;
  buyScore += b2Pts;
  buyChecks.push({
    id: 'price_support',
    label: '바닥권 가격 위치 · 기술적 지지',
    status: b2Pass ? 'PASS' : b2Warn ? 'WARN' : 'FAIL',
    points: b2Pts,
    maxPoints: 22,
    detail: `바닥 대비 +${riseFromBottomPct}% · 고점 대비 ${drawdownFromPeakPct}% · RSI(14) ${rsi14 ?? '-'} · 20일 이격 ${ma20DispPct >= 0 ? '+' : ''}${ma20DispPct}%`
  });

  // B3: Leading derivative signal (Futures Long / Short-covering + Inverse Unwind / Leverage Inflow) (23 pts)
  const futTurningLong = futF1Con >= 300 || futF5Con >= 800;
  const derivTurningLong = invF5 < -10 || levF5 > 10;
  const b3Pass = futTurningLong && (derivTurningLong || futF5Con >= 1500);
  const b3Warn = !b3Pass && (futTurningLong || derivTurningLong || futF1Con > 0);
  const b3Pts = b3Pass ? 23 : b3Warn ? 13 : 3;
  buyScore += b3Pts;
  buyChecks.push({
    id: 'deriv_lead_buy',
    label: '선행 파생 신호 (지수선물 롱 · 인버스 청산 · 레버리지 유입)',
    status: b3Pass ? 'PASS' : b3Warn ? 'WARN' : 'FAIL',
    points: b3Pts,
    maxPoints: 23,
    detail: `외국인 선물 당일 ${futF1Con >= 0 ? '+' : ''}${futF1Con.toLocaleString()}계약 (5일 ${futF5Con >= 0 ? '+' : ''}${futF5Con.toLocaleString()}계약) · 5일 인버스 ${invF5 >= 0 ? '+' : ''}${invF5}억 · 레버리지 ${levF5 >= 0 ? '+' : ''}${levF5}억`
  });

  // B4: Spot turnaround confirmation (Foreign + Inst) (20 pts)
  const b4Pass = spotF1 > 80 && (spotF3 > 0 || spotI3 > 0);
  const b4Warn = !b4Pass && (spotF1 > 0 || (spotF5 < 0 && spotF1 > spotF5 / 5 * 0.4) || spotI5 > 150);
  const b4Pts = b4Pass ? 20 : b4Warn ? 11 : 3;
  buyScore += b4Pts;
  buyChecks.push({
    id: 'spot_turn_buy',
    label: '외국인·기관 본주 매도 둔화 → 순매수 전환',
    status: b4Pass ? 'PASS' : b4Warn ? 'WARN' : 'FAIL',
    points: b4Pts,
    maxPoints: 20,
    detail: `외국인 당일 ${spotF1 >= 0 ? '+' : ''}${spotF1}억 (3일 ${spotF3 >= 0 ? '+' : ''}${spotF3}억) · 기관 3일 ${spotI3 >= 0 ? '+' : ''}${spotI3}억`
  });

  // B5: Semiconductor / FX Macro Filter (10 pts)
  const b5Pts = macroBullish ? 10 : !macroBearish ? 6 : 2;
  buyScore += b5Pts;
  buyChecks.push({
    id: 'macro_buy',
    label: '글로벌 반도체(SOX) · 환율 우호 필터',
    status: macroBullish ? 'PASS' : !macroBearish ? 'WARN' : 'FAIL',
    points: b5Pts,
    maxPoints: 10,
    detail: `SOX ${soxRate !== null ? `${soxRate > 0 ? '+' : ''}${soxRate}%` : '미확인'} · 원/달러 환율 ${fxRate !== null ? `${fxRate > 0 ? '+' : ''}${fxRate}%` : '미확인'}`
  });

  // 7) SELL TIMING 5-POINT CHECKLIST & SCORE (0 ~ 100)
  const sellChecks = [];
  let sellScore = 0;

  // S1: Rise from bottom reaching historical average sell-turn zone (24 pts)
  const s1Pass = buyPhaseRiseProgressPct >= 85;
  const s1Warn = !s1Pass && buyPhaseRiseProgressPct >= 55;
  const s1Pts = s1Pass ? 24 : s1Warn ? 14 : 4;
  sellScore += s1Pts;
  sellChecks.push({
    id: 'rise_saturation',
    label: '바닥 대비 상승폭 매도 전환권 도달',
    status: s1Pass ? 'PASS' : s1Warn ? 'WARN' : 'FAIL',
    points: s1Pts,
    maxPoints: 24,
    detail: `현재 바닥 대비 +${riseFromBottomPct}% / 과거 평균 매도 전환 상승폭(+${avgRiseFromBottomBeforeSellPct}%) 대비 ${buyPhaseRiseProgressPct}% 도달`
  });

  // S2: Foreign cumulative buy saturation (20 pts)
  const s2Pass = buyPhaseForeignProgressPct >= 85;
  const s2Warn = !s2Pass && buyPhaseForeignProgressPct >= 55;
  const s2Pts = s2Pass ? 20 : s2Warn ? 12 : 4;
  sellScore += s2Pts;
  sellChecks.push({
    id: 'foreign_buy_sat',
    label: '외국인 본주 누적 매집 규모 포화',
    status: s2Pass ? 'PASS' : s2Warn ? 'WARN' : 'FAIL',
    points: s2Pts,
    maxPoints: 20,
    detail: currentPhase === 'ACCUMULATION_RALLY'
      ? `현재 누적 매수 +${activeCumDeltaEok.toLocaleString()}억 / 과거 평균 매도전 매집(${avgForeignBuyBeforeSellEok.toLocaleString()}억) 대비 ${buyPhaseForeignProgressPct}%`
      : `이미 매도 전환 진행 중 (최근 고점 이후 ${activeCumDeltaEok.toLocaleString()}억)`
  });

  // S3: Pre-sell leading warning (Inverse buy / Leverage sell / Futures short) (24 pts)
  const futTurningShort = futF1Con <= -300 || futF5Con <= -800;
  const derivTurningShort = invF5 >= 15 || levF5 <= -15;
  const s3Pass = futTurningShort && (derivTurningShort || futF5Con <= -1500);
  const s3Warn = !s3Pass && (futTurningShort || derivTurningShort || invF5 > 5);
  const s3Pts = s3Pass ? 24 : s3Warn ? 14 : 3;
  sellScore += s3Pts;
  sellChecks.push({
    id: 'deriv_lead_sell',
    label: '선행 하방 경보 (인버스 선취매 · 레버리지 축소 · 선물 숏)',
    status: s3Pass ? 'PASS' : s3Warn ? 'WARN' : 'FAIL',
    points: s3Pts,
    maxPoints: 24,
    detail: `5일 인버스 ${invF5 >= 0 ? '+' : ''}${invF5}억 · 레버리지 ${levF5 >= 0 ? '+' : ''}${levF5}억 · 선물 ${futF5Con >= 0 ? '+' : ''}${futF5Con.toLocaleString()}계약 (과거 매도직전 평균 선물 ${avgPreSellFutContracts !== null ? `${avgPreSellFutContracts >= 0 ? '+' : ''}${avgPreSellFutContracts.toLocaleString()}계약` : '표본수집중'})`
  });

  // S4: Spot selling started (Foreign + Inst) (20 pts)
  const s4Pass = spotF1 <= -100 && (spotF3 <= -150 || spotI3 <= -100);
  const s4Warn = !s4Pass && (spotF1 < -50 || spotF3 < 0 || (spotFPrev5 > 400 && spotF5 < spotFPrev5 * 0.25));
  const s4Pts = s4Pass ? 20 : s4Warn ? 12 : 3;
  sellScore += s4Pts;
  sellChecks.push({
    id: 'spot_turn_sell',
    label: '외국인·기관 본주 매도 전환 포착',
    status: s4Pass ? 'PASS' : s4Warn ? 'WARN' : 'FAIL',
    points: s4Pts,
    maxPoints: 20,
    detail: `외국인 당일 ${spotF1 >= 0 ? '+' : ''}${spotF1}억 · 3일 ${spotF3 >= 0 ? '+' : ''}${spotF3}억 · 기관 3일 ${spotI3 >= 0 ? '+' : ''}${spotI3}억`
  });

  // S5: Technical Overbought (12 pts)
  const s5Pass = (rsi14 !== null && rsi14 >= 68) || bbPosPct >= 85 || ma20DispPct >= 7.5;
  const s5Warn = !s5Pass && ((rsi14 !== null && rsi14 >= 60) || bbPosPct >= 70 || ma20DispPct >= 4.0);
  const s5Pts = s5Pass ? 12 : s5Warn ? 7 : 2;
  sellScore += s5Pts;
  sellChecks.push({
    id: 'tech_overbought',
    label: '기술적 과열 (RSI · 볼린저 상단 · 이격도)',
    status: s5Pass ? 'PASS' : s5Warn ? 'WARN' : 'FAIL',
    points: s5Pts,
    maxPoints: 12,
    detail: `RSI(14) ${rsi14 ?? '-'} · 볼린저 위치 ${bbPosPct}% · 20일 이격 ${ma20DispPct >= 0 ? '+' : ''}${ma20DispPct}%`
  });

  // Pre-sell Warning Gauge (0~100): measures how close derivatives + rise are to sell trigger
  const preSellAlertPct = Math.round(clamp(
    (s3Pts / 24) * 45 + (Math.min(100, buyPhaseRiseProgressPct) / 100) * 30 + (s4Pts / 20) * 25,
    0,
    100
  ));

  // 8) Final Actionable Timing Verdict
  let timingVerdict;
  if (sellScore >= 70 && sellScore >= buyScore + 12) {
    timingVerdict = {
      code: 'STRONG_SELL',
      label: '🔴 본주 매도 / 리스크 관리 시점',
      shortLabel: '매도 시점',
      pill: 'pill-down',
      action: '고점 차익실현 및 분할 매도 우선. 선행 인버스·선물 숏 경보 동반 시 현금 비중 확대 및 지수 숏 헤지 검토.'
    };
  } else if (sellScore >= 55 && sellScore > buyScore + 6) {
    timingVerdict = {
      code: 'TAKE_PROFIT_PREP',
      label: '🟠 분할 매도 준비 · 고점 경계 구간',
      shortLabel: '분할매도 경계',
      pill: 'pill-forecast',
      action: '바닥 대비 상승폭·외국인 매집 진행률이 성숙 구간입니다. 추격 매수를 피하고 보유 물량 일부 분할 익절 및 선물 숏 전환 여부 감시.'
    };
  } else if (buyScore >= 70 && buyScore >= sellScore + 12) {
    timingVerdict = {
      code: 'STRONG_BUY',
      label: '🟢 본주 적극 매수 타이밍',
      shortLabel: '적극 매수 시점',
      pill: 'pill-up',
      action: '외국인 매도 물량 소진 + 선행 지수 선물 롱/인버스 청산 + 본주 수급 반전이 겹친 핵심 매수 구간입니다.'
    };
  } else if (buyScore >= 54 && buyScore > sellScore + 5) {
    timingVerdict = {
      code: 'ACCUMULATE_BUY',
      label: '🟢 본주 분할 매수 구간 (바닥 형성)',
      shortLabel: '분할 매수 구간',
      pill: 'pill-fact',
      action: '매도 압력 둔화 및 저점 지지 확인 구간입니다. 지지선 부근 2~3회 분할 매수로 대응하고 외국인 선물 롱 확정 시 비중 확대.'
    };
  } else if (currentPhase === 'ACCUMULATION_RALLY' && spotF5 > 0 && sellScore < 55) {
    timingVerdict = {
      code: 'HOLD_BULL',
      label: '🔵 본주 보유 · 상승 추세 추종',
      shortLabel: '보유 · 추세추종',
      pill: 'pill-analysis',
      action: '외국인 매집 랠리 진행 중이며 아직 매도 전환 임계치에 도달하지 않았습니다. 5일/20일선 이탈 전까지 보유 유지.'
    };
  } else {
    timingVerdict = {
      code: 'WAIT_NEUTRAL',
      label: '⚪ 관망 · 수급 변곡점 확인 대기',
      shortLabel: '관망 · 탐색',
      pill: 'pill',
      action: '매수·매도 조건이 혼재된 중립 구간입니다. 외국인 본주 순매수 전환 또는 선물 롱/숏 방향 확정 후 진입하세요.'
    };
  }

  // 9) Grounded Price Levels (from real candles, MA, and empirical cycle averages)
  const stepUnit = latestClose >= 100_000 ? 500 : 100;
  const roundTick = (p) => Math.max(stepUnit, Math.round(p / stepUnit) * stepUnit);

  const cycleExpectedTargetFromBottom = refBottomPrice * (1 + (avgRiseFromBottomBeforeSellPct || 10) / 100);
  const cycleExpectedFloorFromPeak = refPeakPrice * (1 + (avgDrawdownBeforeBuyPct || -8) / 100);

  const buyZoneHigh = roundTick(Math.min(latestClose, Math.max(ma20 || latestClose * 0.98, refBottomPrice * 1.03)));
  const buyZoneLow = roundTick(Math.min(buyZoneHigh * 0.97, Math.max(refBottomPrice * 0.99, cycleExpectedFloorFromPeak)));
  const sellZoneLow = roundTick(Math.max(latestClose * 1.03, Math.min(refPeakPrice * 1.01, cycleExpectedTargetFromBottom * 0.97)));
  const sellZoneHigh = roundTick(Math.max(sellZoneLow * 1.03, cycleExpectedTargetFromBottom));
  const stopLossPrice = roundTick(Math.min(buyZoneLow * 0.96, refBottomPrice * 0.965));

  // Build chart markers for the price+flow canvas
  const markers = cleanPivots.map((p) => ({
    index: p.index,
    date: alignedDays[p.index].date,
    price: alignedDays[p.index].close,
    type: p.type === 'TROUGH' ? 'BUY_TURN' : 'SELL_TURN',
    label: p.type === 'TROUGH' ? '매수전환' : '매도전환',
    cumForeignEok: cumF[p.index]
  }));

  return {
    available: true,
    analyzedDays: n,
    minSwingThresholdEok: Math.round(minSwingEok),
    benchmarks: {
      buyCycleCount: buyCycles.length,
      sellCycleCount: sellCycles.length,
      avgForeignBuyBeforeSellEok,
      avgForeignBuyBeforeSellManJu,
      avgRiseFromBottomBeforeSellPct,
      avgBuyCycleDays,
      avgPreSellInvForeignEok,
      avgPreSellInvInstEok,
      avgPreSellLevForeignEok,
      avgPreSellFutContracts,
      avgPreSellFutEok,
      avgForeignSellBeforeBuyEok,
      avgForeignSellBeforeBuyManJu,
      avgDrawdownBeforeBuyPct,
      avgSellCycleDays,
      avgPreBuyInvForeignEok,
      avgPreBuyLevForeignEok,
      avgPreBuyFutContracts,
      avgPreBuyFutEok
    },
    currentWave: {
      phase: currentPhase,
      phaseLabel: currentPhase === 'ACCUMULATION_RALLY' ? '외국인 매집 · 상승 국면' : '외국인 매도 · 조정 국면',
      sincePivotDate: alignedDays[lastPivot.index]?.date || '-',
      activeDaysCount,
      activeCumForeignEok: activeCumDeltaEok,
      activeCumForeignManJu: activeCumDeltaManJu,
      refBottomPrice,
      refPeakPrice,
      latestClose,
      riseFromBottomPct,
      drawdownFromPeakPct,
      buyPhaseRiseProgressPct,
      buyPhaseForeignProgressPct,
      sellExhaustionForeignPct,
      sellExhaustionDrawdownPct,
      preSellAlertPct,
      recent5d: {
        spotForeignEok: spotF5,
        spotInstEok: spotI5,
        invForeignEok: invF5,
        invInstEok: invI5,
        levForeignEok: levF5,
        levInstEok: levI5,
        futForeignContracts: futF5Con,
        futForeignEok: futF5Eok
      }
    },
    timing: {
      buyScore: Math.round(clamp(buyScore, 0, 100)),
      sellScore: Math.round(clamp(sellScore, 0, 100)),
      verdict: timingVerdict,
      buyChecks,
      sellChecks,
      priceGuide: {
        buyZoneLow,
        buyZoneHigh,
        sellZoneLow,
        sellZoneHigh,
        stopLossPrice,
        ma20,
        ma60,
        rsi14
      }
    },
    cycles: [...buyCycles, ...sellCycles].sort((a, b) => b.endDate.localeCompare(a.endDate)).slice(0, 8),
    markers,
    cumForeignSeries: cumF
  };
}

// ---------- KOSPI Index Long / Short Composite Indicator (-100 ~ +100) ----------
export function buildIndexLongShortIndicator({
  marketDaily,
  kpi200Candles,
  kpi200Tech,
  samsungAligned,
  hynixAligned,
  indexEtfFlows,
  globalById
}) {
  const latestMarket = marketDaily[marketDaily.length - 1] || {};
  const last5Market = marketDaily.slice(-5);

  // 1) Foreign KOSPI200 Futures Momentum (Weight 28%)
  const fut1Con = latestMarket.futForeignContracts || 0;
  const fut5Con = sumBy(last5Market, (d) => d.futForeignContracts);
  const fut1Eok = latestMarket.futForeignEok || 0;
  const fut5Eok = sumBy(last5Market, (d) => d.futForeignEok);
  const f1Score = clamp((fut1Con / 3500) * 60 + (fut5Con / 9000) * 40, -100, 100);

  // 2) KOSPI Spot Foreign + Inst Sync (Weight 20%)
  const spot1F = latestMarket.kospiForeignEok || 0;
  const spot5F = sumBy(last5Market, (d) => d.kospiForeignEok);
  const spot1I = latestMarket.kospiInstEok || 0;
  const spot5I = sumBy(last5Market, (d) => d.kospiInstEok);
  const f2Score = clamp(((spot1F + spot1I * 0.6) / 4500) * 55 + ((spot5F + spot5I * 0.5) / 14000) * 45, -100, 100);

  // 3) Samsung + SK Hynix Twin-Top Foreign Spot Flow (Weight 20%)
  const sam5F = sumBy(samsungAligned.slice(-5), (d) => d.spotForeignEok);
  const hyn5F = sumBy(hynixAligned.slice(-5), (d) => d.spotForeignEok);
  const sam1F = samsungAligned[samsungAligned.length - 1]?.spotForeignEok || 0;
  const hyn1F = hynixAligned[hynixAligned.length - 1]?.spotForeignEok || 0;
  const twin1 = sam1F + hyn1F;
  const twin5 = sam5F + hyn5F;
  const f3Score = clamp((twin1 / 3500) * 55 + (twin5 / 11000) * 45, -100, 100);

  // 4) Index Leverage (122630) vs Inverse (252670+114800) Smart-Money Flow Balance (Weight 14%)
  const levFlow5 = indexEtfFlows.levForeign5dEok + indexEtfFlows.levInst5dEok * 0.35;
  const invFlow5 = indexEtfFlows.invForeign5dEok + indexEtfFlows.invInst5dEok * 0.35;
  const netDerivBull5 = levFlow5 - invFlow5;
  // Also factor retail inverse contrarian (heavy retail gobus buying often aligns with index resilience, mild weight)
  const f4Score = clamp((netDerivBull5 / 600) * 100, -100, 100);

  // 5) KOSPI200 Technical Trend (Weight 10%)
  let f5Score = 0;
  let techExplain = '기술적 데이터 수집 중';
  if (kpi200Tech?.available) {
    const c = kpi200Candles[kpi200Candles.length - 1]?.closePrice || 0;
    const m5 = kpi200Tech.ma?.ma5 || c;
    const m20 = kpi200Tech.ma?.ma20 || c;
    const m60 = kpi200Tech.ma?.ma60 || c;
    let pts = 0;
    if (c > m5) pts += 25; else pts -= 25;
    if (c > m20) pts += 30; else pts -= 30;
    if (m20 > m60) pts += 20; else pts -= 20;
    if (kpi200Tech.macd?.histogram > 0) pts += 15; else pts -= 15;
    if (kpi200Tech.rsi14 !== null) {
      if (kpi200Tech.rsi14 >= 75) pts -= 15; // overbought caution
      else if (kpi200Tech.rsi14 <= 28) pts += 15; // oversold bounce
    }
    f5Score = clamp(pts, -100, 100);
    techExplain = `${kpi200Tech.alignment} · RSI ${kpi200Tech.rsi14 ?? '-'} · 20일선 ${c >= m20 ? '상회' : '하회'}`;
  }

  // 6) Global Macro & Night Futures Filter (Weight 8%)
  const sox = globalById?.SOX?.changeRate ?? 0;
  const nqf = globalById?.NQ_F?.changeRate ?? 0;
  const fx = globalById?.USDKRW?.changeRate ?? 0;
  const kf = globalById?.KOSPI200_FUT?.changeRate ?? 0;
  const f6Score = clamp(sox * 16 + nqf * 18 + kf * 25 - fx * 35, -100, 100);

  const factors = [
    {
      id: 'futures',
      name: '외국인 코스피200 선물 롱/숏',
      weight: 28,
      score: Math.round(f1Score),
      signal: f1Score >= 20 ? 'LONG' : f1Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: `당일 ${fut1Con >= 0 ? '+' : ''}${Math.round(fut1Con).toLocaleString()}계약 (${fut1Eok >= 0 ? '+' : ''}${round(fut1Eok, 0)}억) · 5일 ${fut5Con >= 0 ? '+' : ''}${Math.round(fut5Con).toLocaleString()}계약`
    },
    {
      id: 'kospi_spot',
      name: '코스피 현물 외인·기관 수급 동조',
      weight: 20,
      score: Math.round(f2Score),
      signal: f2Score >= 20 ? 'LONG' : f2Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: `당일 외인 ${spot1F >= 0 ? '+' : ''}${round(spot1F, 0)}억 · 기관 ${spot1I >= 0 ? '+' : ''}${round(spot1I, 0)}억 (5일 외인 ${spot5F >= 0 ? '+' : ''}${round(spot5F, 0)}억)`
    },
    {
      id: 'twin_semi',
      name: '삼성전자+SK하이닉스 투톱 외인 수급',
      weight: 20,
      score: Math.round(f3Score),
      signal: f3Score >= 20 ? 'LONG' : f3Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: `투톱 당일 ${twin1 >= 0 ? '+' : ''}${round(twin1, 0)}억 (삼성 ${round(sam1F, 0)} / 하이닉스 ${round(hyn1F, 0)}) · 5일 합산 ${twin5 >= 0 ? '+' : ''}${round(twin5, 0)}억`
    },
    {
      id: 'etf_balance',
      name: '지수 레버리지 vs 곱버스 ETF 수급',
      weight: 14,
      score: Math.round(f4Score),
      signal: f4Score >= 20 ? 'LONG' : f4Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: `5일 외인 레버리지 ${indexEtfFlows.levForeign5dEok >= 0 ? '+' : ''}${indexEtfFlows.levForeign5dEok}억 vs 인버스 ${indexEtfFlows.invForeign5dEok >= 0 ? '+' : ''}${indexEtfFlows.invForeign5dEok}억`
    },
    {
      id: 'kpi200_tech',
      name: '코스피200 기술적 추세 · 모멘텀',
      weight: 10,
      score: Math.round(f5Score),
      signal: f5Score >= 20 ? 'LONG' : f5Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: techExplain
    },
    {
      id: 'global_macro',
      name: '글로벌 반도체(SOX) · 나스닥 · 환율',
      weight: 8,
      score: Math.round(f6Score),
      signal: f6Score >= 20 ? 'LONG' : f6Score <= -20 ? 'SHORT' : 'NEUTRAL',
      metricText: `SOX ${sox >= 0 ? '+' : ''}${round(sox, 2)}% · 나스닥선물 ${nqf >= 0 ? '+' : ''}${round(nqf, 2)}% · 환율 ${fx >= 0 ? '+' : ''}${round(fx, 2)}%`
    }
  ];

  const compositeScore = Math.round(
    factors.reduce((acc, f) => acc + f.score * (f.weight / 100), 0)
  );

  // 5-Zone Long/Short Action Band
  let band;
  if (compositeScore >= 55) {
    band = {
      code: 'STRONG_LONG',
      label: '🔥 강력 지수 롱 (STRONG LONG)',
      shortLabel: '강력 롱',
      pill: 'pill-up',
      stance: 'LONG',
      allocation: '본주·지수 롱 70~90% / 인버스·숏 0%',
      etfAction: 'KODEX 레버리지(122630) · 삼성/하이닉스 본주 추세 추종. 인버스/곱버스 역추세 숏 진입 금지.',
      riskTrigger: '외국인 선물 5일 누적 순매도 전환 또는 삼성·하이닉스 동반 대량 매도 출회 시 롱 비중 절반 축소.'
    };
  } else if (compositeScore >= 20) {
    band = {
      code: 'MILD_LONG',
      label: '🟢 완만 지수 롱 우위 (MILD LONG)',
      shortLabel: '완만 롱',
      pill: 'pill-fact',
      stance: 'LONG',
      allocation: '본주·지수 롱 50~70% / 현금 30~50%',
      etfAction: '눌림목 시 지수 롱 또는 본주 분할 매수 유효. 급등 추격보다는 5일선·장중 지지 확인 진입.',
      riskTrigger: '코스피200 20일선 이탈 및 외국인 선물 -1,500계약 이상 매도 전환 시 중립 전환.'
    };
  } else if (compositeScore > -20) {
    band = {
      code: 'NEUTRAL',
      label: '⚪ 지수 중립 · 박스권 탐색 (NEUTRAL)',
      shortLabel: '중립 · 관망',
      pill: 'pill',
      stance: 'NEUTRAL',
      allocation: '본주 핵심 30~40% / 현금 60~70% (레버리지·곱버스 대기)',
      etfAction: '방향성 부재 구간 — 레버리지·곱버스 변동성 녹음(음의 복리) 주의. ±20점 돌파 시 추세 합류.',
      riskTrigger: '지표 +20 돌파 시 롱 전환 / -20 하회 시 숏·헤지 대응 개시.'
    };
  } else if (compositeScore > -55) {
    band = {
      code: 'MILD_SHORT',
      label: '🟠 지수 숏 경계 · 헤지 구간 (MILD SHORT)',
      shortLabel: '숏 경계 · 헤지',
      pill: 'pill-forecast',
      stance: 'SHORT',
      allocation: '본주 20~30% / 현금 50% / 인버스(-1X) 헤지 15~20%',
      etfAction: '본주 추격 매수 금지 및 고점 분할 익절. 보유 현물 방어 목적의 KODEX 인버스(114800) 부분 헤지 유효.',
      riskTrigger: '외국인 선물 숏커버(+1,500계약↑) 및 삼성·하이닉스 순매수 전환 시 즉시 인버스 청산.'
    };
  } else {
    band = {
      code: 'STRONG_SHORT',
      label: '🔵 강력 지수 숏 · 하락 방어 (STRONG SHORT)',
      shortLabel: '강력 숏',
      pill: 'pill-down',
      stance: 'SHORT',
      allocation: '현금 60~70% / 단기 숏·인버스 20~30% / 본주 최소',
      etfAction: '외국인 선물 숏 + 삼성·하이닉스 본주 매도 동조 구간. 현금화 최우선, 단기 트레이딩은 곱버스(252670)/인버스(114800) 분할 대응.',
      riskTrigger: '코스피200 RSI 30 이하 과매도 + 외국인 매도 소진율 80%↑ 도달 시 숏 전량 익절 후 본주 저점 매수 준비.'
    };
  }

  // Build 25-day historical series of Composite Long/Short score aligned with KOSPI200 close
  const kpiMap = new Map(kpi200Candles.map((c) => [c.date, c.closePrice]));
  const samMap = new Map(samsungAligned.map((d) => [d.date, d]));
  const hynMap = new Map(hynixAligned.map((d) => [d.date, d]));

  const recentMkt = marketDaily.slice(-28);
  const historySeries = recentMkt.map((m, i) => {
    const win5 = recentMkt.slice(Math.max(0, i - 4), i + 1);
    const fCon1 = m.futForeignContracts || 0;
    const fCon5 = sumBy(win5, (x) => x.futForeignContracts);
    const sFut = clamp((fCon1 / 3500) * 60 + (fCon5 / 9000) * 40, -100, 100);

    const kF1 = m.kospiForeignEok || 0;
    const kI1 = m.kospiInstEok || 0;
    const kF5 = sumBy(win5, (x) => x.kospiForeignEok);
    const sSpot = clamp(((kF1 + kI1 * 0.6) / 4500) * 55 + (kF5 / 14000) * 45, -100, 100);

    const sRow = samMap.get(m.date);
    const hRow = hynMap.get(m.date);
    const t1 = (sRow?.spotForeignEok || 0) + (hRow?.spotForeignEok || 0);
    const t5 = sumBy(win5, (x) => (samMap.get(x.date)?.spotForeignEok || 0) + (hynMap.get(x.date)?.spotForeignEok || 0));
    const sTwin = clamp((t1 / 3500) * 55 + (t5 / 11000) * 45, -100, 100);

    const etfDay = indexEtfFlows.byDate.get(m.date);
    const sEtf = etfDay ? clamp(((etfDay.levForeignEok - etfDay.invForeignEok) / 180) * 100, -100, 100) : 0;

    const score = Math.round(clamp(sFut * 0.34 + sSpot * 0.24 + sTwin * 0.26 + sEtf * 0.16, -100, 100));
    return {
      date: m.date,
      label: m.date.slice(5),
      score,
      kpi200Close: kpiMap.get(m.date) ?? null,
      futForeignContracts: Math.round(fCon1),
      futForeignEok: round(m.futForeignEok, 0),
      kospiForeignEok: round(kF1, 0),
      twinSemiForeignEok: round(t1, 0)
    };
  });

  // Override last point with full 6-factor score for consistency
  if (historySeries.length) {
    historySeries[historySeries.length - 1].score = compositeScore;
  }

  return {
    compositeScore,
    band,
    factors,
    kpi200Latest: kpi200Candles[kpi200Candles.length - 1] || null,
    historySeries,
    playbook: [
      { range: '+55 ~ +100', zone: '강력 롱', cls: 'up', action: '본주(삼성·하이닉스) 적극 보유 + 지수 레버리지(122630) 추세 추종 · 숏 금지' },
      { range: '+20 ~ +54', zone: '완만 롱', cls: 'up', action: '지지선 눌림목 분할 매수 · 본주 비중 50~70% 유지' },
      { range: '-19 ~ +19', zone: '중립 박스권', cls: 'flat', action: '레버리지·곱버스 추격 금지 · ±20점 돌파 방향 확인 후 진입' },
      { range: '-54 ~ -20', zone: '숏 경계/헤지', cls: 'down', action: '본주 분할 익절 · KODEX 인버스(114800) 부분 헤지 · 현금 확보' },
      { range: '-100 ~ -55', zone: '강력 숏/방어', cls: 'down', action: '현금화 최우선 · 단기 곱버스(252670) 헤지 · 외인 매도 소진 시점 대기' }
    ]
  };
}

// ---------- Build Aligned Daily Timeline for One Core Stock ----------
function buildAlignedStockTimeline({
  candles,
  spotInvestor,
  marketDailyMap,
  singleLevHistList,
  singleInvHistList,
  semiLevHistList,
  semiInvHistList,
  indexLevHist,
  indexInvHistList
}) {
  const candleMap = new Map();
  for (const c of candles || []) {
    const dt = formatDateFromLocal(c.localDate || c.date);
    if (!dt) continue;
    candleMap.set(dt, {
      open: Number(c.openPrice ?? c.closePrice),
      high: Number(c.highPrice ?? c.closePrice),
      low: Number(c.lowPrice ?? c.closePrice),
      close: Number(c.closePrice),
      volume: Number(c.accumulatedTradingVolume ?? 0)
    });
  }

  // Sum helper for a list of ETF investor histories keyed by date
  const aggregateFlowMaps = (histLists) => {
    const map = new Map();
    for (const hist of histLists) {
      for (const r of hist || []) {
        const cur = map.get(r.date) || { foreignEok: 0, instEok: 0, indivEok: 0, count: 0 };
        cur.foreignEok += r.foreignEok || 0;
        cur.instEok += r.instEok || 0;
        cur.indivEok += r.indivEok || 0;
        cur.count += 1;
        map.set(r.date, cur);
      }
    }
    return map;
  };

  const singleLevMap = aggregateFlowMaps(singleLevHistList);
  const singleInvMap = aggregateFlowMaps(singleInvHistList);
  const semiLevMap = aggregateFlowMaps(semiLevHistList);
  const semiInvMap = aggregateFlowMaps(semiInvHistList);
  const idxLevMap = aggregateFlowMaps([indexLevHist]);
  const idxInvMap = aggregateFlowMaps(indexInvHistList);

  const aligned = [];
  for (const inv of spotInvestor || []) {
    const dt = inv.date;
    const c = candleMap.get(dt);
    const close = c?.close || inv.closePrice;
    if (!close) continue;

    const mkt = marketDailyMap.get(dt);
    const sLev = singleLevMap.get(dt);
    const sInv = singleInvMap.get(dt);
    const smLev = semiLevMap.get(dt);
    const smInv = semiInvMap.get(dt);
    const iLev = idxLevMap.get(dt);
    const iInv = idxInvMap.get(dt);

    // Combine single-stock + semiconductor + index leverage/inverse (weighted so single/semi + index are both represented)
    const levForeignEok = round((sLev?.foreignEok || 0) + (smLev?.foreignEok || 0) + (iLev?.foreignEok || 0), 1);
    const levInstEok = round((sLev?.instEok || 0) + (smLev?.instEok || 0) + (iLev?.instEok || 0), 1);
    const invForeignEok = round((sInv?.foreignEok || 0) + (smInv?.foreignEok || 0) + (iInv?.foreignEok || 0), 1);
    const invInstEok = round((sInv?.instEok || 0) + (smInv?.instEok || 0) + (iInv?.instEok || 0), 1);

    const hasDerivEtf = Boolean(sLev || sInv || smLev || smInv || iLev || iInv);
    const hasFut = Boolean(mkt);

    const spotForeignEok = inv.foreignEok || round(((inv.foreignQty || 0) * close) / 1e8, 1);
    const spotInstEok = inv.instEok || round(((inv.instQty || 0) * close) / 1e8, 1);
    const spotIndivEok = inv.indivEok || round(((inv.indivQty || 0) * close) / 1e8, 1);

    aligned.push({
      date: dt,
      open: c?.open || close,
      high: c?.high || close,
      low: c?.low || close,
      close,
      changeRate: inv.changeRate,
      volume: c?.volume || 0,
      spotForeignQty: inv.foreignQty || 0,
      spotInstQty: inv.instQty || 0,
      spotForeignEok,
      spotInstEok,
      spotIndivEok,
      foreignHoldRatio: inv.foreignHoldRatio,
      // Single/Semi specific ETFs
      singleSemiLevForeignEok: round((sLev?.foreignEok || 0) + (smLev?.foreignEok || 0), 1),
      singleSemiInvForeignEok: round((sInv?.foreignEok || 0) + (smInv?.foreignEok || 0), 1),
      // Index ETFs
      idxLevForeignEok: round(iLev?.foreignEok || 0, 1),
      idxInvForeignEok: round(iInv?.foreignEok || 0, 1),
      // Combined Leverage / Inverse
      levForeignEok,
      levInstEok,
      invForeignEok,
      invInstEok,
      hasDerivEtf,
      // Index Futures & Market Spot
      futForeignContracts: mkt?.futForeignContracts ?? 0,
      futForeignEok: mkt?.futForeignEok ?? 0,
      futInstContracts: mkt?.futInstContracts ?? 0,
      futInstEok: mkt?.futInstEok ?? 0,
      kospiForeignEok: mkt?.kospiForeignEok ?? 0,
      kospiInstEok: mkt?.kospiInstEok ?? 0,
      hasFut
    });
  }

  return aligned.sort((a, b) => a.date.localeCompare(b.date));
}

// ---------- Main Engine Orchestrator ----------
export async function runSemiLongShortEngine(options = {}) {
  const targetDays = Math.max(30, Math.min(90, Number(options.days) || 65));
  if (options.forceRefresh) {
    clearCache();
  }

  // Step 1: Fetch ETF catalog, domestic indices, global markets, KOSPI200 candles, market futures/spot history
  const [etfData, domesticIndices, globalItems, kpi200Candles, marketHist] = await Promise.all([
    fetchEtfRankings().catch(() => ({ items: [] })),
    fetchDomesticIndices().catch(() => []),
    fetchGlobalMarkets().catch(() => []),
    fetchIndexDailyCandles('KPI200', 170).catch(() => []),
    fetchNaverMarketInvestorHistory(targetDays).catch(() => ({ ok: false, dailyAsc: [], latestIntraday: {} }))
  ]);

  const resolvedEtfs = resolveRelatedEtfs(etfData?.items || []);
  const globalById = Object.fromEntries((globalItems || []).map((g) => [g.id, g]));

  // Collect all unique ETF codes we need investor histories for
  const allEtfMeta = [
    ...resolvedEtfs.indexEtfs,
    ...resolvedEtfs.semiLev,
    ...resolvedEtfs.semiInv,
    ...resolvedEtfs.perStock.samsung.singleLev,
    ...resolvedEtfs.perStock.samsung.singleInv,
    ...resolvedEtfs.perStock.hynix.singleLev,
    ...resolvedEtfs.perStock.hynix.singleInv
  ];
  const uniqueEtfCodes = [...new Set(allEtfMeta.map((e) => e.code))];

  // Step 2: Fetch core stocks (basic, candles, investor history) + all matched ETFs investor history in parallel
  const [
    samBasic, samCandles, samInv,
    hynBasic, hynCandles, hynInv,
    etfHistEntries
  ] = await Promise.all([
    fetchStockBasic('005930').catch(() => null),
    fetchStockDailyCandles('005930', 170).catch(() => []),
    fetchStockInvestorHistory('005930', targetDays).catch(() => []),
    fetchStockBasic('000660').catch(() => null),
    fetchStockDailyCandles('000660', 170).catch(() => []),
    fetchStockInvestorHistory('000660', targetDays).catch(() => []),
    Promise.all(
      uniqueEtfCodes.map(async (code) => {
        const [hist, basic] = await Promise.all([
          fetchStockInvestorHistory(code, targetDays).catch(() => []),
          fetchStockBasic(code).catch(() => null)
        ]);
        return [code, { hist, basic }];
      })
    )
  ]);

  const etfDataMap = new Map(etfHistEntries);
  const marketDailyMap = new Map((marketHist.dailyAsc || []).map((r) => [r.date, r]));

  // Prepare Index ETF aggregated flows
  const idxLevHist = etfDataMap.get('122630')?.hist || [];
  const idxInv2xHist = etfDataMap.get('252670')?.hist || [];
  const idxInv1xHist = etfDataMap.get('114800')?.hist || [];

  const indexEtfByDate = new Map();
  for (const r of idxLevHist) {
    const cur = indexEtfByDate.get(r.date) || { levForeignEok: 0, levInstEok: 0, invForeignEok: 0, invInstEok: 0 };
    cur.levForeignEok += r.foreignEok || 0;
    cur.levInstEok += r.instEok || 0;
    indexEtfByDate.set(r.date, cur);
  }
  for (const r of [...idxInv2xHist, ...idxInv1xHist]) {
    const cur = indexEtfByDate.get(r.date) || { levForeignEok: 0, levInstEok: 0, invForeignEok: 0, invInstEok: 0 };
    cur.invForeignEok += r.foreignEok || 0;
    cur.invInstEok += r.instEok || 0;
    indexEtfByDate.set(r.date, cur);
  }

  const indexEtfDatesAsc = [...indexEtfByDate.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const last5IdxEtf = indexEtfDatesAsc.slice(-5).map(([, v]) => v);
  const indexEtfFlows = {
    byDate: indexEtfByDate,
    levForeign5dEok: round(sumBy(last5IdxEtf, (v) => v.levForeignEok), 1),
    levInst5dEok: round(sumBy(last5IdxEtf, (v) => v.levInstEok), 1),
    invForeign5dEok: round(sumBy(last5IdxEtf, (v) => v.invForeignEok), 1),
    invInst5dEok: round(sumBy(last5IdxEtf, (v) => v.invInstEok), 1)
  };

  // Step 3: Analyze Samsung Electronics & SK Hynix
  const buildStockAnalysis = (def, basic, candles, spotInv) => {
    const stockEtfs = resolvedEtfs.perStock[def.key];
    const singleLevHistList = stockEtfs.singleLev.map((e) => etfDataMap.get(e.code)?.hist || []);
    const singleInvHistList = stockEtfs.singleInv.map((e) => etfDataMap.get(e.code)?.hist || []);
    const semiLevHistList = resolvedEtfs.semiLev.map((e) => etfDataMap.get(e.code)?.hist || []);
    const semiInvHistList = resolvedEtfs.semiInv.map((e) => etfDataMap.get(e.code)?.hist || []);

    const aligned = buildAlignedStockTimeline({
      candles,
      spotInvestor: spotInv,
      marketDailyMap,
      singleLevHistList,
      singleInvHistList,
      semiLevHistList,
      semiInvHistList,
      indexLevHist: idxLevHist,
      indexInvHistList: [idxInv2xHist, idxInv1xHist]
    });

    const tech = computeTechnicals(candles);
    const cycleAnalysis = analyzeForeignCyclesAndTiming(aligned, tech, globalById);
    const oppositeStats = computeOppositeSituationStats(aligned);
    const pairPatternStats = computeHistoricalPairPatternStats(aligned);

    const latest = aligned[aligned.length - 1] || {};
    const last3 = aligned.slice(-3);
    const last5 = aligned.slice(-5);
    const last20 = aligned.slice(-20);

    const buildWindowSummary = (arr) => ({
      spotForeignEok: round(sumBy(arr, (d) => d.spotForeignEok), 1),
      spotForeignQty: Math.round(sumBy(arr, (d) => d.spotForeignQty)),
      spotInstEok: round(sumBy(arr, (d) => d.spotInstEok), 1),
      spotInstQty: Math.round(sumBy(arr, (d) => d.spotInstQty)),
      levForeignEok: round(sumBy(arr, (d) => d.levForeignEok), 1),
      levInstEok: round(sumBy(arr, (d) => d.levInstEok), 1),
      invForeignEok: round(sumBy(arr, (d) => d.invForeignEok), 1),
      invInstEok: round(sumBy(arr, (d) => d.invInstEok), 1),
      futForeignContracts: Math.round(sumBy(arr, (d) => d.futForeignContracts)),
      futForeignEok: round(sumBy(arr, (d) => d.futForeignEok), 1),
      futInstContracts: Math.round(sumBy(arr, (d) => d.futInstContracts)),
      futInstEok: round(sumBy(arr, (d) => d.futInstEok), 1)
    });

    const w1 = buildWindowSummary(aligned.slice(-1));
    const w3 = buildWindowSummary(last3);
    const w5 = buildWindowSummary(last5);
    const w20 = buildWindowSummary(last20);

    // Current Position Matrix (Foreigner vs Institution, 1-day & 5-day)
    const buildActorMatrix = (win, actor) => {
      const spot = actor === 'foreign' ? win.spotForeignEok : win.spotInstEok;
      const lev = actor === 'foreign' ? win.levForeignEok : win.levInstEok;
      const inv = actor === 'foreign' ? win.invForeignEok : win.invInstEok;
      const futC = actor === 'foreign' ? win.futForeignContracts : win.futInstContracts;
      const futE = actor === 'foreign' ? win.futForeignEok : win.futInstEok;

      return {
        spotEok: spot,
        spotState: dirLabel(spot, 50, '본주 매수', '본주 매도', '본주 중립'),
        levEok: lev,
        levState: dirLabel(lev, 10, '레버리지 매수', '레버리지 매도', '중립'),
        invEok: inv,
        invState: dirLabel(inv, 10, '인버스 매수', '인버스 매도', '중립'),
        futContracts: futC,
        futEok: futE,
        futState: dirLabel(futC || futE, futC ? 250 : 350, '지수 롱(매수)', '지수 숏(매도)', '지수 중립'),
        regime: classifyPositionRegime(spot, lev, inv, futC, futE)
      };
    };

    const m1Foreign = buildActorMatrix(w1, 'foreign');
    const m1Inst = buildActorMatrix(w1, 'inst');
    const matrix1d = {
      date: latest.date || '-',
      foreign: m1Foreign,
      inst: m1Inst,
      oneLineSummary: buildOneLinePositionSummary(m1Foreign, m1Inst, pairPatternStats, oppositeStats)
    };

    const m5Foreign = buildActorMatrix(w5, 'foreign');
    const m5Inst = buildActorMatrix(w5, 'inst');
    const matrix5d = {
      foreign: m5Foreign,
      inst: m5Inst,
      oneLineSummary: buildOneLinePositionSummary(m5Foreign, m5Inst, pairPatternStats, oppositeStats)
    };

    // Enrich daily log (last 20 days, newest first) with regime badges
    const recentLog = aligned.slice(-25).map((d, idx, arr) => {
      const cumIdx = aligned.length - arr.length + idx;
      return {
        ...d,
        cumForeignEok: cycleAnalysis.available ? cycleAnalysis.cumForeignSeries[cumIdx] : null,
        foreignRegime: classifyPositionRegime(d.spotForeignEok, d.levForeignEok, d.invForeignEok, d.futForeignContracts, d.futForeignEok).shortLabel,
        instRegime: classifyPositionRegime(d.spotInstEok, d.levInstEok, d.invInstEok, d.futInstContracts, d.futInstEok).shortLabel
      };
    });

    return {
      key: def.key,
      code: def.code,
      name: basic?.name || def.name,
      price: basic?.price ?? latest.close ?? null,
      priceText: basic?.priceText || (latest.close ? latest.close.toLocaleString('ko-KR') : '-'),
      change: basic?.change ?? null,
      changeRate: basic?.changeRate ?? latest.changeRate ?? null,
      tradingValueText: basic?.tradingValueText || '-',
      marketCapText: basic?.marketCapText || '-',
      foreignHoldRatio: latest.foreignHoldRatio ?? null,
      links: buildStockLinks(def.code),
      windows: { d1: w1, d3: w3, d5: w5, d20: w20 },
      matrix1d,
      matrix5d,
      oppositeStats,
      cycleAnalysis,
      chartSeries: aligned.map((d, i) => ({
        date: d.date,
        label: d.date.slice(5),
        close: d.close,
        spotForeignEok: d.spotForeignEok,
        spotInstEok: d.spotInstEok,
        cumForeignEok: cycleAnalysis.available ? cycleAnalysis.cumForeignSeries[i] : 0,
        levForeignEok: d.levForeignEok,
        invForeignEok: d.invForeignEok,
        futForeignContracts: d.futForeignContracts,
        futForeignEok: d.futForeignEok
      })),
      recentLogDesc: [...recentLog].reverse()
    };
  };

  const samsung = buildStockAnalysis(CORE_STOCKS[0], samBasic, samCandles, samInv);
  const hynix = buildStockAnalysis(CORE_STOCKS[1], hynBasic, hynCandles, hynInv);

  // Step 4: Build KOSPI Index Long/Short Composite Indicator
  const kpi200Tech = computeTechnicals(kpi200Candles);
  const indexLongShort = buildIndexLongShortIndicator({
    marketDaily: marketHist.dailyAsc || [],
    kpi200Candles,
    kpi200Tech,
    samsungAligned: samsung.chartSeries,
    hynixAligned: hynix.chartSeries,
    indexEtfFlows,
    globalById
  });

  // Step 5: Build Live Related Leveraged/Inverse ETF Summary Table
  const etfTable = uniqueEtfCodes.map((code) => {
    const meta = allEtfMeta.find((x) => x.code === code);
    const entry = etfDataMap.get(code) || { hist: [], basic: null };
    const hist = entry.hist || [];
    const latest = hist[hist.length - 1] || null;
    const h5 = hist.slice(-5);
    const h20 = hist.slice(-20);
    return {
      code,
      name: entry.basic?.name || meta?.name || code,
      side: meta?.side || 'LONG',
      scope: meta?.scope || 'INDEX',
      role: meta?.role || '',
      price: entry.basic?.price ?? meta?.price ?? latest?.closePrice ?? null,
      priceText: entry.basic?.priceText || (meta?.price ? meta.price.toLocaleString('ko-KR') : '-'),
      changeRate: entry.basic?.changeRate ?? meta?.changeRate ?? latest?.changeRate ?? null,
      tradingValueText: entry.basic?.tradingValueText || meta?.tradingValueText || '-',
      asOfDate: latest?.date || '-',
      foreign1dEok: latest ? round(latest.foreignEok, 1) : null,
      inst1dEok: latest ? round(latest.instEok, 1) : null,
      indiv1dEok: latest ? round(latest.indivEok, 1) : null,
      foreign5dEok: hist.length ? round(sumBy(h5, (r) => r.foreignEok), 1) : null,
      inst5dEok: hist.length ? round(sumBy(h5, (r) => r.instEok), 1) : null,
      indiv5dEok: hist.length ? round(sumBy(h5, (r) => r.indivEok), 1) : null,
      foreign20dEok: hist.length ? round(sumBy(h20, (r) => r.foreignEok), 1) : null,
      historyDays: hist.length,
      links: buildStockLinks(code)
    };
  });

  const kpi200Idx = domesticIndices.find((x) => x.code === 'KPI200') || null;
  const kospiIdx = domesticIndices.find((x) => x.code === 'KOSPI') || null;
  const futIdx = domesticIndices.find((x) => x.code === 'FUT') || null;
  const latestSpotDate = [samsung?.matrix1d?.date, hynix?.matrix1d?.date]
    .filter((d) => d && /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .pop() || null;
  const supplySchedule = buildSupplyScheduleInfo(latestSpotDate, marketHist.latestIntraday || null);

  return {
    ok: true,
    asOf: new Date().toISOString(),
    asOfKst: kstNowString(),
    analyzedDays: targetDays,
    supplySchedule,
    dataNotes: [
      '본주(삼성전자·SK하이닉스) 및 레버리지·인버스 ETF 일별 수급은 다음 금융·네이버 증권 KRX 투자자별 매매동향 실측 데이터 기반입니다.',
      '국내 ETF 시장 특성상 기관 수급에는 유동성공급자(LP·금융투자) 헤지 물량이 포함될 수 있으므로, 외국인 수급과 코스피200 지수 선물(FUT)을 함께 교차 판독합니다.',
      '과거 매수→매도 / 매도→매수 전환 사이클과 선행 포지션 평균은 최근 60~65거래일 실측 데이터에서 자동 산출됩니다.',
      '장중 외국인(09:30·11:20·13:20·14:30) 및 기관(10:00·11:20·13:20·14:30) 가집계 시각에 맞춰 수급을 갱신하고, 장 마감 후 최종 확정치로 교체합니다.'
    ],
    indices: {
      kospi: kospiIdx,
      kpi200: kpi200Idx,
      futures: futIdx,
      latestIntraday: marketHist.latestIntraday || null
    },
    stocks: {
      samsung,
      hynix
    },
    indexLongShort,
    etfTable
  };
}
