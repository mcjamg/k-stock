// K-STOCK MASTER — 15:30 ~ 20:00 After-Market (NXT 애프터마켓) +5% Surge Analyzer
// Scans the full Nextrade (NXT) stock universe across 15:30~20:00 KST,
// separates real liquidity-backed surges from thin 1-share orderbook spikes,
// matches post-close (15:00+) disclosures & news, and produces structured cause analysis.

import fs from 'node:fs';
import path from 'node:path';

import {
  buildStockLinks,
  fetchAllNxtStocks,
  fetchStockDisclosures,
  fetchStockFullData,
  fetchStockMinuteBarsRaw,
  fetchStockNews,
  getKstMarketSession,
  isEtfOrEtn,
  parseNum
} from './fetchers.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const HISTORY_PATH = path.join(DATA_DIR, 'aftermarket_history.json');
fs.mkdirSync(DATA_DIR, { recursive: true });

const memCache = new Map();

// After-market specific catalyst rules (strict fact-based matching)
const AFTER_CATALYST_RULES = [
  {
    grade: 'A',
    tag: '자사주 매입·소각 / 주주환원·밸류업',
    regex: /자기주식|자사주|소각|기업가치\s?제고|밸류업|현금.*배당|특별배당|무상증자/
  },
  {
    grade: 'A',
    tag: '단일판매·공급계약 / 대규모 수주',
    regex: /단일판매|공급계약|수주|납품|계약\s?체결|발주|본계약|주문형\s?반도체.*계약|수출\s?계약/
  },
  {
    grade: 'A',
    tag: '실적 서프라이즈 / 잠정실적·흑자전환',
    regex: /잠정실적|영업이익|어닝|흑자전환|사상\s?최대|실적\s?발표|매출.*급증|호실적/
  },
  {
    grade: 'A',
    tag: 'M&A / 공개매수 / 글로벌 제휴·지분투자',
    regex: /공개매수|인수합병|M&A|지분투자|경영권|제3자배정|엔비디아|애플|테슬라|오픈AI|구글|아마존|마이크로소프트|합작|업무협약|제휴/
  },
  {
    grade: 'B',
    tag: '임상·FDA·품목허가 / 신기술·AI 수혜',
    regex: /임상|FDA|품목허가|기술이전|특허|신기술|신사업|양산|개발\s?성공|상용화|AI\s?가속기|HBM|로봇|반도체\s?개발/
  },
  {
    grade: 'B',
    tag: '정부 정책 / 국책사업 / 업황 모멘텀',
    regex: /정부|정책|국책|지원사업|규제\s?완화|국방|방사청|원전|수출\s?호조/
  },
  {
    grade: 'C',
    tag: '언론 보도 / 테마·수급 이슈',
    regex: /테마|관련주|수혜주|급등|상한가|부각|기대감|강세|시간외|애프터마켓/
  }
];

const RISK_REGEX = /유상증자|전환사채|신주인수권부사채|CB|BW|감자|관리종목|투자경고|투자위험|투자주의|거래정지|상장폐지|불성실공시|횡령|배임|조회공시|단기과열|공매도\s?과열|파생상품거래손실/;

function formatDateIsoFromCompact(ymd) {
  const s = String(ymd || '').replace(/\D/g, '');
  if (s.length !== 8) return s;
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

function formatHhmm(dtStr) {
  const s = String(dtStr || '');
  if (s.length < 12) return '';
  return `${s.slice(8, 10)}:${s.slice(10, 12)}`;
}

function normalizeEventDateTime(dt) {
  const digits = String(dt || '').replace(/\D/g, '');
  if (digits.length >= 12) {
    return {
      ymd: digits.slice(0, 8),
      hhmm: Number(digits.slice(8, 12)),
      label: `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)} ${digits.slice(8, 10)}:${digits.slice(10, 12)}`
    };
  }
  if (digits.length >= 8) {
    return {
      ymd: digits.slice(0, 8),
      hhmm: 0,
      label: `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
    };
  }
  return { ymd: '', hhmm: 0, label: String(dt || '') };
}

function loadDiskHistory() {
  try {
    if (fs.existsSync(HISTORY_PATH)) {
      return JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
    }
  } catch { /* ignore */ }
  return { sessions: {} };
}

function saveDiskHistory(store) {
  try {
    // Keep last 15 trading dates
    const keys = Object.keys(store.sessions || {}).sort().reverse().slice(0, 15);
    const trimmed = { sessions: {} };
    for (const k of keys) trimmed.sessions[k] = store.sessions[k];
    fs.writeFileSync(HISTORY_PATH, JSON.stringify(trimmed, null, 2), 'utf-8');
  } catch (e) {
    console.error('[AfterMarket History Save Error]', e.message);
  }
}

async function resolveAfterMarketTargetDate(requestedDate = null) {
  const kst = getKstMarketSession();

  if (requestedDate) {
    const clean = String(requestedDate).replace(/\D/g, '').slice(0, 8);
    if (clean.length === 8) {
      const isLive = clean === kst.dateCompact && kst.isAfterMarket;
      return { targetDate: clean, isLive, kst };
    }
  }

  // Probe backwards from today (if >= 15:35 weekday) or yesterday up to 10 calendar days
  const baseDate = new Date(`${kst.datePart}T12:00:00+09:00`);
  const startOffset = (!kst.isWeekend && kst.hhmm >= 1535) ? 0 : 1;

  for (let offset = startOffset; offset <= 10; offset++) {
    const dt = new Date(baseDate.getTime() - offset * 86400_000);
    const kstStr = dt.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }).slice(0, 10);
    const ymd = kstStr.replace(/-/g, '');
    try {
      const probe = await fetchStockMinuteBarsRaw('005930', `${ymd}1525`, `${ymd}2000`, offset === 0 ? 15_000 : 300_000);
      const afterBars = probe.filter((b) => Number(String(b.localDateTime || '').slice(8, 12)) > 1530);
      if (afterBars.length > 0) {
        const isLive = offset === 0 && kst.isAfterMarket;
        return { targetDate: ymd, isLive, kst };
      }
    } catch { /* try previous day */ }
  }

  return { targetDate: kst.dateCompact, isLive: kst.isAfterMarket, kst };
}

function analyzeAfterMarketCatalyst(targetDate, stockRow, newsList, disclosuresList, daumQuote, integration) {
  const warnings = [];
  const gradeRank = { A: 4, B: 3, C: 2, D: 1 };

  const targetMs = Date.parse(`${formatDateIsoFromCompact(targetDate)}T23:59:59+09:00`);
  const cutoff3dMs = targetMs - 3 * 86400_000;
  const cutoff10dMs = targetMs - 10 * 86400_000;

  // Classify every disclosure & news item by timing relative to targetDate 15:00
  const postCloseDisclosures = [];
  const sameDayDisclosures = [];
  const recentDisclosures = [];
  const postCloseNews = [];
  const sameDayNews = [];
  const recentNews = [];

  for (const d of (disclosuresList || [])) {
    const parsed = normalizeEventDateTime(d.datetime);
    const item = { ...d, _ymd: parsed.ymd, _hhmm: parsed.hhmm, _label: parsed.label };
    const tMs = parsed.ymd ? Date.parse(`${formatDateIsoFromCompact(parsed.ymd)}T12:00:00+09:00`) : NaN;
    if (parsed.ymd === targetDate && parsed.hhmm >= 1500) {
      postCloseDisclosures.push(item);
    } else if (parsed.ymd === targetDate) {
      sameDayDisclosures.push(item);
    }
    if (!Number.isNaN(tMs) && tMs >= cutoff10dMs && tMs <= targetMs + 86400_000) {
      recentDisclosures.push(item);
    }
  }

  for (const n of (newsList || [])) {
    const parsed = normalizeEventDateTime(n.rawDatetime || n.datetime);
    const item = { ...n, _ymd: parsed.ymd, _hhmm: parsed.hhmm, _label: parsed.label };
    const tMs = parsed.ymd ? Date.parse(`${formatDateIsoFromCompact(parsed.ymd)}T12:00:00+09:00`) : NaN;
    if (parsed.ymd === targetDate && parsed.hhmm >= 1500) {
      postCloseNews.push(item);
    } else if (parsed.ymd === targetDate) {
      sameDayNews.push(item);
    }
    if (!Number.isNaN(tMs) && tMs >= cutoff10dMs && tMs <= targetMs + 86400_000) {
      recentNews.push(item);
    }
  }

  // Risk checks
  if (stockRow.isThinLiquiditySpike) {
    warnings.push(`초저유동성 단발 체결 스파이크 주의 (고점 분봉 체결 ${stockRow.highBarVolume}주 · 애프터 총 거래대금 ${stockRow.afterTradingValueEok}억원)`);
  }
  if (stockRow.afterTradingValueEok < 1.0 && !stockRow.isThinLiquiditySpike) {
    warnings.push(`애프터마켓 거래대금 소규모 (${stockRow.afterTradingValueEok}억원) — 소량 주문에도 호가 급변 가능`);
  }
  if (Array.isArray(integration?.iconInfos)) {
    for (const ic of integration.iconInfos) {
      const txt = ic.text || ic.name || ic.code || '';
      if (/주의|경고|위험|관리|환기|과열|정지/.test(txt)) {
        warnings.push(`시장경보/지정: ${txt}`);
      }
    }
  }

  const checkRiskKeywords = (items) => {
    for (const it of items) {
      if (it.title && RISK_REGEX.test(it.title)) {
        const m = it.title.match(RISK_REGEX);
        warnings.push(`위험 키워드 확인: "${m[0]}" (${it.title.slice(0, 38)})`);
      }
    }
  };
  checkRiskKeywords([...postCloseDisclosures, ...sameDayDisclosures, ...recentDisclosures.slice(0, 3)]);

  // Helper to evaluate a candidate pool (priority: post-close -> same-day -> recent 3d)
  const matchPool = (items, isDisclosure, timingLabel) => {
    let best = null;
    for (const it of items) {
      if (!it.title) continue;
      for (const rule of AFTER_CATALYST_RULES) {
        if (rule.regex.test(it.title)) {
          const effGrade = isDisclosure ? rule.grade : (rule.grade === 'A' ? 'B' : rule.grade);
          if (!best || gradeRank[effGrade] > gradeRank[best.grade]) {
            best = {
              grade: effGrade,
              tag: rule.tag,
              title: it.title,
              prefix: isDisclosure ? '[장후 공시]' : '[장후 뉴스]',
              timingLabel,
              time: it._label || it.datetime || '',
              hhmm: it._hhmm || 0,
              url: it.url || null,
              isDisclosure,
              isPostClose: timingLabel === 'POST_CLOSE'
            };
          }
          break;
        }
      }
    }
    // Even if regex didn't match, a direct post-close disclosure or post-close news on that exact evening is factual evidence
    if (!best && items.length > 0 && timingLabel === 'POST_CLOSE') {
      const first = items[0];
      best = {
        grade: isDisclosure ? 'B' : 'C',
        tag: isDisclosure ? '장마감 후 공시 발표' : '장마감 후 언론 보도',
        title: first.title,
        prefix: isDisclosure ? '[장후 공시]' : '[장후 뉴스]',
        timingLabel,
        time: first._label || first.datetime || '',
        hhmm: first._hhmm || 0,
        url: first.url || null,
        isDisclosure,
        isPostClose: true
      };
    }
    return best;
  };

  // Evaluate in strict chronological priority
  const postCloseDiscMatch = matchPool(postCloseDisclosures, true, 'POST_CLOSE');
  const postCloseNewsMatch = matchPool(postCloseNews, false, 'POST_CLOSE');
  const sameDayDiscMatch = matchPool(sameDayDisclosures, true, 'SAME_DAY');
  const sameDayNewsMatch = matchPool(sameDayNews, false, 'SAME_DAY');

  // Prefer post-close disclosure/news first! If both exist, pick higher grade (or disclosure on tie)
  let primary = null;
  if (postCloseDiscMatch && postCloseNewsMatch) {
    primary = gradeRank[postCloseDiscMatch.grade] >= gradeRank[postCloseNewsMatch.grade]
      ? postCloseDiscMatch
      : postCloseNewsMatch;
  } else {
    primary = postCloseDiscMatch || postCloseNewsMatch || sameDayDiscMatch || sameDayNewsMatch;
  }

  // If still nothing on targetDate, check recent 3-day news/disclosures (mark clearly as reference only!)
  let fallbackRef = null;
  if (!primary) {
    const recent3dDisc = recentDisclosures.filter((d) => {
      const tMs = d._ymd ? Date.parse(`${formatDateIsoFromCompact(d._ymd)}T12:00:00+09:00`) : NaN;
      return !Number.isNaN(tMs) && tMs >= cutoff3dMs;
    });
    const recent3dNews = recentNews.filter((n) => {
      const tMs = n._ymd ? Date.parse(`${formatDateIsoFromCompact(n._ymd)}T12:00:00+09:00`) : NaN;
      return !Number.isNaN(tMs) && tMs >= cutoff3dMs;
    });
    const rDisc = matchPool(recent3dDisc, true, 'RECENT_3D');
    const rNews = matchPool(recent3dNews, false, 'RECENT_3D');
    fallbackRef = rDisc || rNews || (recent3dNews[0] ? {
      grade: 'C',
      tag: '최근 3일 내 보도 참고 (당일 장후 공시 미확인)',
      title: recent3dNews[0].title,
      prefix: '[최근 뉴스]',
      timingLabel: 'RECENT_3D',
      time: recent3dNews[0]._label || recent3dNews[0].datetime || '',
      url: recent3dNews[0].url || null,
      isDisclosure: false,
      isPostClose: false
    } : null);
  }

  let grade = 'D';
  let catalystTag = '장후 상승 원인 미확인';
  let primaryReason = '당일 장마감 후(15:00~20:00) 직접적 공시·검증 뉴스 미발견 (수급 또는 저유동성 호가 변동 추정)';
  let reasonTime = '확인 불가';
  let reasonUrl = null;
  let isPostCloseCatalyst = false;

  if (primary) {
    grade = primary.grade;
    catalystTag = primary.tag;
    const prefixTag = primary.timingLabel === 'POST_CLOSE'
      ? (primary.isDisclosure ? '[장후 공시]' : '[장후 뉴스]')
      : (primary.isDisclosure ? '[당일 공시]' : '[당일 뉴스]');
    primaryReason = `${prefixTag} ${primary.title}`;
    reasonTime = primary.time || '당일';
    reasonUrl = primary.url;
    isPostCloseCatalyst = primary.isPostClose;
  } else if (fallbackRef && !stockRow.isThinLiquiditySpike) {
    grade = 'C';
    catalystTag = fallbackRef.tag;
    primaryReason = `당일 장후 신규 공시 미확인 · 참고: ${fallbackRef.prefix} ${fallbackRef.title}`;
    reasonTime = fallbackRef.time || '최근 3일';
    reasonUrl = fallbackRef.url;
  } else if (stockRow.isThinLiquiditySpike) {
    grade = 'D';
    catalystTag = '초저유동성 단발 호가 스파이크';
    primaryReason = `당일 장후 신규 공시·뉴스 미확인 — ${stockRow.afterHighTime} 단 ${stockRow.highBarVolume}주 체결로 순간 +${stockRow.afterHighRate}% 급등 후 ${stockRow.afterCloseRate >= 0 ? '+' : ''}${stockRow.afterCloseRate}%로 즉시 복귀한 호가 공백 현상`;
    reasonTime = `${formatDateIsoFromCompact(targetDate)} ${stockRow.afterHighTime}`;
  }

  // Downgrade grade if thin-liquidity spike despite some unrelated news
  if (stockRow.isThinLiquiditySpike && !isPostCloseCatalyst) {
    grade = 'D';
  }

  // Build supporting evidence bullet list (post-close disclosures + news)
  const supportingFacts = [];
  for (const d of postCloseDisclosures.slice(0, 3)) {
    supportingFacts.push(`[공시 ${d._label.slice(11) || ''}] ${d.title}`);
  }
  for (const n of postCloseNews.slice(0, 3)) {
    supportingFacts.push(`[뉴스 ${n._label.slice(11) || ''}] ${n.title}`);
  }
  if (!supportingFacts.length) {
    for (const d of sameDayDisclosures.slice(0, 2)) {
      supportingFacts.push(`[당일 공시] ${d.title}`);
    }
    for (const n of sameDayNews.slice(0, 2)) {
      supportingFacts.push(`[당일 뉴스] ${n.title}`);
    }
  }

  return {
    grade,
    catalystTag,
    primaryReason,
    reasonTime,
    reasonUrl,
    isPostCloseCatalyst,
    supportingFacts,
    postCloseDisclosures: postCloseDisclosures.slice(0, 5),
    postCloseNews: postCloseNews.slice(0, 5),
    recentDisclosures: recentDisclosures.slice(0, 5),
    recentNews: recentNews.slice(0, 5),
    warnings: [...new Set(warnings)]
  };
}

function buildStockNarrative(row, catalyst, nextLive, flow) {
  const parts = [];
  if (row.status === 'CLOSED_SURGE') {
    parts.push(
      `15:30 정규장 종가 ${row.regClose.toLocaleString()}원에서 애프터마켓 고가 ${row.afterHigh.toLocaleString()}원(+${row.afterHighRate}%, ${row.afterHighTime})까지 상승 후 ${row.afterLastTime} 기준 ${row.afterClose.toLocaleString()}원(+${row.afterCloseRate}%)으로 강세 마감했습니다.`
    );
  } else {
    parts.push(
      `15:30 정규장 종가 ${row.regClose.toLocaleString()}원 대비 ${row.afterHighTime} 장중 고가 ${row.afterHigh.toLocaleString()}원(+${row.afterHighRate}%)을 터치했으나, ${row.afterLastTime} ${row.afterClose.toLocaleString()}원(${row.afterCloseRate >= 0 ? '+' : ''}${row.afterCloseRate}%)으로 상승폭을 반납했습니다.`
    );
  }

  if (catalyst.isPostCloseCatalyst) {
    parts.push(`핵심 트리거는 장마감 후 확인된 "${catalyst.catalystTag}" 재료(${catalyst.reasonTime})로, 애프터마켓 시세 급등과 직접적인 인과성이 확인됩니다.`);
  } else if (row.isThinLiquiditySpike) {
    parts.push(`장마감 후 신규 공시·뉴스가 확인되지 않았으며, 고점 분봉 거래량이 ${row.highBarVolume}주(총 거래대금 ${row.afterTradingValueEok}억원)에 불과해 얇은 호가창에서 발생한 단발성 체결 스파이크로 판단됩니다.`);
  } else {
    parts.push(`당일 장마감 후(15:00~20:00) 직접적인 신규 공시나 검증 뉴스는 확인되지 않아, 시간외 수급·선반영 기대감 또는 저유동성 호가 변동 성격으로 해석해야 합니다.`);
  }

  if (nextLive && nextLive.price) {
    const gapFromReg = Number((((nextLive.price - row.regClose) / row.regClose) * 100).toFixed(2));
    const gapFromAfter = Number((((nextLive.price - row.afterClose) / row.afterClose) * 100).toFixed(2));
    parts.push(
      `현재(${nextLive.sessionLabel}) 주가는 ${nextLive.price.toLocaleString()}원으로 직전 정규장 종가 대비 ${gapFromReg >= 0 ? '+' : ''}${gapFromReg}%, 애프터마켓 종가 대비 ${gapFromAfter >= 0 ? '+' : ''}${gapFromAfter}% 흐름을 보이고 있습니다.`
    );
  }

  // Upside & Risk bullets
  const upsideFactors = [];
  if (catalyst.isPostCloseCatalyst && (catalyst.grade === 'A' || catalyst.grade === 'B')) {
    upsideFactors.push(`장후 확정 재료(${catalyst.catalystTag})가 익일 시초가 갭상승·수급 유입 촉매로 작용 가능`);
  }
  if (row.status === 'CLOSED_SURGE' && row.afterTradingValueEok >= 5.0) {
    upsideFactors.push(`애프터마켓 거래대금 ${row.afterTradingValueEok}억원 동반 및 20:00 마감까지 +${row.afterCloseRate}% 고점권 유지`);
  }
  if (row.afterTradingValueEok >= 10.0) {
    upsideFactors.push(`시간외 기준 대규모 유동성(${row.afterTradingValueEok}억원 · ${row.afterVolume.toLocaleString()}주) 유입 확인`);
  }
  if (flow?.foreign1d > 0 && flow?.inst1d > 0) {
    upsideFactors.push(`직전 정규장 외국인·기관 동반 순매수 기반 수급 양호`);
  } else if (flow?.foreign1d > 0) {
    upsideFactors.push(`직전 정규장 외국인 순매수(+${flow.foreign1d.toLocaleString()}주) 유입`);
  }
  if (!upsideFactors.length) {
    upsideFactors.push('뚜렷한 추가 상승 근거 부족 — 익일 정규장 개장 후 거래대금·호가 잔량 확인 필수');
  }

  const riskFactors = [];
  if (row.isThinLiquiditySpike) {
    riskFactors.push(`단 ${row.highBarVolume}주 체결 스파이크 — 실제 시장가 추격 매수 시 큰 슬리피지·손실 위험`);
  }
  if (!catalyst.isPostCloseCatalyst) {
    riskFactors.push('당일 장후 확인된 공식 재료 부재 — 익일 개장 시 시간외 상승분 반납(되돌림) 위험 높음');
  }
  if (row.status === 'INTRADAY_TOUCH' && !row.isThinLiquiditySpike) {
    riskFactors.push(`장중 +${row.afterHighRate}% 고점 대비 20:00 마감(${row.afterCloseRate >= 0 ? '+' : ''}${row.afterCloseRate}%)으로 윗꼬리 매물 출회 확인`);
  }
  if (row.afterTradingValueEok < 3.0 && !row.isThinLiquiditySpike) {
    riskFactors.push(`애프터 거래대금 ${row.afterTradingValueEok}억원으로 정규장 대비 얇은 호가 변동성 주의`);
  }
  if (row.status === 'CLOSED_SURGE') {
    riskFactors.push(`시간외 +${row.afterCloseRate}% 급등 선반영에 따른 익일 시초가 차익실현 매물 경계`);
  }
  for (const w of catalyst.warnings) {
    if (!riskFactors.some((r) => r.includes(w.slice(0, 15)))) riskFactors.push(w);
  }

  return {
    analysisSummary: parts.join(' '),
    upsideFactors,
    riskFactors
  };
}

export async function runAfterMarketSurgeEngine(options = {}) {
  const minRate = Math.max(1, Math.min(25, Number(options.minRate) || 5.0));
  const forceRefresh = Boolean(options.forceRefresh);
  const { targetDate, isLive, kst } = await resolveAfterMarketTargetDate(options.date || null);
  const targetDateIso = formatDateIsoFromCompact(targetDate);
  const cacheKey = `${targetDate}_${minRate}`;

  // Fast memory cache (25s if live 15:30~20:00, 5 min if completed session)
  const memHit = memCache.get(cacheKey);
  if (!forceRefresh && memHit && memHit.expiresAt > Date.now()) {
    return memHit.data;
  }

  // Always fetch live NXT snapshot (fast ~350ms) so we get universe + live next-session prices!
  const nxtUniverse = await fetchAllNxtStocks();
  const nxtMap = new Map(nxtUniverse.map((s) => [s.code, s]));

  // For completed sessions (not live), reuse saved disk scan if available & fresh (< 12h),
  // while overlaying fresh current live NXT prices for next-day carry-over tracking!
  if (!isLive && !forceRefresh) {
    const disk = loadDiskHistory();
    const saved = disk.sessions?.[cacheKey];
    if (saved && saved.scannedAt && (Date.now() - Date.parse(saved.scannedAt)) < 12 * 3600_000) {
      const refreshedStocks = (saved.stocks || []).map((st) => {
        const live = nxtMap.get(st.code);
        const nextSession = live && live.price
          ? {
              price: live.price,
              priceText: live.priceText,
              changeRateFromPrev: live.changeRate,
              gapFromAfterClosePct: st.afterClose ? Number((((live.price - st.afterClose) / st.afterClose) * 100).toFixed(2)) : null,
              sessionType: live.tradingSessionType,
              sessionLabel: live.exchangeBadge || kst.shortLabel,
              volume: live.volume
            }
          : st.nextSession || null;
        return { ...st, nextSession };
      });
      const updated = {
        ...saved,
        asOf: new Date().toISOString(),
        asOfKst: kst.kstFull,
        marketSession: kst,
        stocks: refreshedStocks,
        fromCache: true
      };
      memCache.set(cacheKey, { data: updated, expiresAt: Date.now() + 180_000 });
      return updated;
    }
  }

  // Scan ALL NXT stocks across targetDate 15:25 ~ 20:00 in parallel batches of 30 (~1.5s)
  const tScan0 = Date.now();
  const rawSurged = [];
  const nearMiss = [];
  let scannedOk = 0;
  let activeAfterMarketStocks = 0;

  const CONC = 30;
  const barTtl = isLive ? 15_000 : 600_000;

  for (let i = 0; i < nxtUniverse.length; i += CONC) {
    const batch = nxtUniverse.slice(i, i + CONC);
    await Promise.all(batch.map(async (st) => {
      if (isEtfOrEtn(st)) return;
      try {
        const bars = await fetchStockMinuteBarsRaw(st.code, `${targetDate}1525`, `${targetDate}2000`, barTtl);
        if (!bars.length) return;
        scannedOk++;

        const regBars = bars.filter((b) => Number(String(b.localDateTime || '').slice(8, 12)) <= 1530);
        const afterBars = bars.filter((b) => Number(String(b.localDateTime || '').slice(8, 12)) > 1530);
        if (!regBars.length || !afterBars.length) return;

        const regClose = Number(regBars[regBars.length - 1].currentPrice || 0);
        if (!regClose || regClose <= 0) return;

        activeAfterMarketStocks++;
        const lastAfter = afterBars[afterBars.length - 1];
        const afterClose = Number(lastAfter.currentPrice || 0);
        if (!afterClose) return;

        let afterHigh = 0;
        let afterHighTime = '';
        let highBarVolume = 0;
        let afterLow = Infinity;
        let afterVolume = 0;
        let afterValueWon = 0;
        let surgeBarsCount = 0;
        let firstSurgeTime = null;

        const compactBars = [];
        for (const b of afterBars) {
          const p = Number(b.currentPrice || 0);
          const hp = Number(b.highPrice || p);
          const lp = Number(b.lowPrice || p);
          const bv = Number(b.accumulatedTradingVolume || 0);
          const hhmmStr = formatHhmm(b.localDateTime);
          afterVolume += bv;
          afterValueWon += bv * p;
          if (hp > afterHigh) {
            afterHigh = hp;
            afterHighTime = hhmmStr;
            highBarVolume = bv;
          }
          if (lp > 0 && lp < afterLow) afterLow = lp;
          const barHighPct = ((hp - regClose) / regClose) * 100;
          if (barHighPct >= minRate) {
            surgeBarsCount++;
            if (!firstSurgeTime) firstSurgeTime = hhmmStr;
          }
          compactBars.push({ t: hhmmStr, p, h: hp, l: lp, v: bv });
        }

        const afterCloseRate = Number((((afterClose - regClose) / regClose) * 100).toFixed(2));
        const afterHighRate = Number((((afterHigh - regClose) / regClose) * 100).toFixed(2));
        const afterTradingValueEok = Number((afterValueWon / 1e8).toFixed(2));
        const afterLastTime = formatHhmm(lastAfter.localDateTime);

        // Downsample compactBars to <= 60 points while preserving first, peak, and last bars
        let chartSeries = compactBars;
        if (compactBars.length > 60) {
          const step = Math.ceil(compactBars.length / 56);
          const sampled = [];
          for (let k = 0; k < compactBars.length; k += step) sampled.push(compactBars[k]);
          const peakBar = compactBars.find((x) => x.t === afterHighTime);
          if (peakBar && !sampled.includes(peakBar)) sampled.push(peakBar);
          if (sampled[sampled.length - 1] !== compactBars[compactBars.length - 1]) {
            sampled.push(compactBars[compactBars.length - 1]);
          }
          sampled.sort((a, b) => a.t.localeCompare(b.t));
          chartSeries = sampled;
        }

        const isClosedSurge = afterCloseRate >= minRate;
        const isIntradayTouch = !isClosedSurge && afterHighRate >= minRate;

        // Detect 1-share / thin-orderbook spike
        const isThinLiquiditySpike = Boolean(
          isIntradayTouch &&
          (
            highBarVolume <= 10 ||
            (highBarVolume <= 25 && afterCloseRate < 1.0) ||
            afterTradingValueEok < 0.5 ||
            (surgeBarsCount <= 2 && afterCloseRate < 1.5 && afterTradingValueEok < 3.5)
          )
        );

        let liquidityTier = 'MODERATE';
        let liquidityBadge = '📊 일반 유동성';
        if (isThinLiquiditySpike) {
          liquidityTier = 'SPIKE';
          liquidityBadge = `⚠ 초저유동성 스파이크 (${highBarVolume}주 체결)`;
        } else if (afterTradingValueEok >= 5.0 || (isClosedSurge && afterTradingValueEok >= 2.0)) {
          liquidityTier = 'HIGH';
          liquidityBadge = `💰 실질 유동성 (${afterTradingValueEok}억)`;
        } else if (afterTradingValueEok < 1.0) {
          liquidityTier = 'LOW';
          liquidityBadge = `💧 소규모 거래 (${afterTradingValueEok}억)`;
        }

        const row = {
          code: st.code,
          name: st.name,
          market: st.market,
          regClose,
          regCloseText: regClose.toLocaleString('ko-KR'),
          afterClose,
          afterCloseText: afterClose.toLocaleString('ko-KR'),
          afterHigh,
          afterHighText: afterHigh.toLocaleString('ko-KR'),
          afterLow: Number.isFinite(afterLow) ? afterLow : afterClose,
          afterCloseRate,
          afterHighRate,
          afterHighTime,
          firstSurgeTime: firstSurgeTime || afterHighTime,
          afterLastTime,
          highBarVolume,
          surgeBarsCount,
          afterVolume,
          afterVolumeText: afterVolume.toLocaleString('ko-KR'),
          afterTradingValueEok,
          afterTradingValueText: afterTradingValueEok >= 1
            ? `${afterTradingValueEok.toFixed(1)}억원`
            : `${Math.round(afterValueWon / 1e6).toLocaleString()}백만원`,
          afterBarsCount: afterBars.length,
          status: isClosedSurge ? 'CLOSED_SURGE' : 'INTRADAY_TOUCH',
          statusLabel: isClosedSurge ? `종가 +${minRate}%↑ 유지` : `장중 +${minRate}%↑ 터치`,
          isThinLiquiditySpike,
          liquidityTier,
          liquidityBadge,
          chartSeries,
          links: buildStockLinks(st.code)
        };

        if (isClosedSurge || isIntradayTouch) {
          rawSurged.push(row);
        } else if (afterCloseRate >= 2.0 && afterTradingValueEok >= 1.0) {
          nearMiss.push({
            code: st.code,
            name: st.name,
            market: st.market,
            regClose,
            afterClose,
            afterCloseRate,
            afterHighRate,
            afterVolume,
            afterTradingValueEok,
            afterTradingValueText: row.afterTradingValueText,
            links: row.links
          });
        }
      } catch { /* non-fatal per stock */ }
    }));
  }

  // Sort rawSurged: real closed surges first, then real intraday touches (by value/rate), then thin spikes last
  rawSurged.sort((a, b) => {
    const rankA = a.status === 'CLOSED_SURGE' ? 0 : (a.isThinLiquiditySpike ? 2 : 1);
    const rankB = b.status === 'CLOSED_SURGE' ? 0 : (b.isThinLiquiditySpike ? 2 : 1);
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 0) return b.afterCloseRate - a.afterCloseRate || b.afterTradingValueEok - a.afterTradingValueEok;
    return b.afterTradingValueEok - a.afterTradingValueEok || b.afterHighRate - a.afterHighRate;
  });

  // Enrich up to 30 surged stocks with deep disclosure + news + flow + next-session check!
  const targetEnrich = rawSurged.slice(0, 30);
  const analyzedStocks = [];

  for (let i = 0; i < targetEnrich.length; i += 5) {
    const batch = targetEnrich.slice(i, i + 5);
    const results = await Promise.all(batch.map(async (row) => {
      try {
        const [news, disclosures, full] = await Promise.all([
          fetchStockNews(row.code, 10),
          fetchStockDisclosures(row.code, 10),
          fetchStockFullData(row.code).catch(() => null)
        ]);

        const dq = full?.daumQuote || null;
        const integ = full?.integration || null;
        const deal0 = integ?.dealTrendInfos?.[0] || null;
        const flow = {
          foreign1d: deal0 ? parseNum(deal0.foreignerPureBuyQuant) : (full?.daumInvestor?.[0]?.foreignStraightPurchaseVolume ?? null),
          inst1d: deal0 ? parseNum(deal0.organPureBuyQuant) : (full?.daumInvestor?.[0]?.institutionStraightPurchaseVolume ?? null),
          indiv1d: deal0 ? parseNum(deal0.individualPureBuyQuant) : null,
          asOf: deal0?.bizdate || full?.daumInvestor?.[0]?.date?.slice(0, 10) || null
        };

        const catalyst = analyzeAfterMarketCatalyst(targetDate, row, news, disclosures, dq, integ);

        const live = nxtMap.get(row.code);
        const nextSession = live && live.price
          ? {
              price: live.price,
              priceText: live.priceText,
              changeRateFromPrev: live.changeRate,
              gapFromAfterClosePct: row.afterClose ? Number((((live.price - row.afterClose) / row.afterClose) * 100).toFixed(2)) : null,
              sessionType: live.tradingSessionType,
              sessionLabel: live.exchangeBadge || kst.shortLabel,
              volume: live.volume
            }
          : null;

        const narrative = buildStockNarrative(row, catalyst, nextSession, flow);

        return {
          ...row,
          sector: dq?.wicsSectorName || '미분류',
          marketCapText: full?.basic?.marketValueHangeul || nxtMap.get(row.code)?.marketCapText || '-',
          grade: catalyst.grade,
          catalystTag: catalyst.catalystTag,
          primaryReason: catalyst.primaryReason,
          reasonTime: catalyst.reasonTime,
          reasonUrl: catalyst.reasonUrl,
          isPostCloseCatalyst: catalyst.isPostCloseCatalyst,
          supportingFacts: catalyst.supportingFacts,
          postCloseDisclosures: catalyst.postCloseDisclosures,
          postCloseNews: catalyst.postCloseNews,
          recentDisclosures: catalyst.recentDisclosures,
          recentNews: catalyst.recentNews,
          warnings: catalyst.warnings,
          flow,
          nextSession,
          analysisSummary: narrative.analysisSummary,
          upsideFactors: narrative.upsideFactors,
          riskFactors: narrative.riskFactors
        };
      } catch {
        return {
          ...row,
          sector: '미분류',
          marketCapText: '-',
          grade: 'D',
          catalystTag: '데이터 조회 지연',
          primaryReason: '상세 공시·뉴스 조회 일시 지연',
          reasonTime: '확인 불가',
          reasonUrl: null,
          isPostCloseCatalyst: false,
          supportingFacts: [],
          postCloseDisclosures: [],
          postCloseNews: [],
          recentDisclosures: [],
          recentNews: [],
          warnings: [],
          flow: { foreign1d: null, inst1d: null, indiv1d: null, asOf: null },
          nextSession: null,
          analysisSummary: '상세 데이터 조회 지연으로 기본 가격 데이터만 표시합니다.',
          upsideFactors: [],
          riskFactors: []
        };
      }
    }));
    analyzedStocks.push(...results);
  }

  // Final sort: post-close verified & closed surges at top, thin spikes at bottom
  const gradeOrder = { A: 1, B: 2, C: 3, D: 4 };
  analyzedStocks.sort((a, b) => {
    const spikeDiff = (a.isThinLiquiditySpike ? 1 : 0) - (b.isThinLiquiditySpike ? 1 : 0);
    if (spikeDiff !== 0) return spikeDiff;
    const closedDiff = (a.status === 'CLOSED_SURGE' ? 0 : 1) - (b.status === 'CLOSED_SURGE' ? 0 : 1);
    if (closedDiff !== 0) return closedDiff;
    const gDiff = (gradeOrder[a.grade] || 4) - (gradeOrder[b.grade] || 4);
    if (gDiff !== 0) return gDiff;
    return b.afterCloseRate - a.afterCloseRate || b.afterTradingValueEok - a.afterTradingValueEok;
  });

  nearMiss.sort((a, b) => b.afterCloseRate - a.afterCloseRate || b.afterTradingValueEok - a.afterTradingValueEok);

  const realMovers = analyzedStocks.filter((s) => !s.isThinLiquiditySpike);
  const closedSurgeCount = analyzedStocks.filter((s) => s.status === 'CLOSED_SURGE').length;
  const intradayTouchCount = analyzedStocks.filter((s) => s.status === 'INTRADAY_TOUCH').length;
  const confirmedCauseCount = analyzedStocks.filter((s) => s.isPostCloseCatalyst || s.grade === 'A' || s.grade === 'B').length;
  const spikeCount = analyzedStocks.filter((s) => s.isThinLiquiditySpike).length;

  // Overall executive summary of the 15:30~20:00 session
  const sessionInsights = [];
  if (realMovers.length === 0) {
    sessionInsights.push(`${targetDateIso} 애프터마켓(15:30~20:00)에서는 실질 유동성을 동반한 +${minRate}% 이상 급등 종목이 포착되지 않았습니다.`);
  } else {
    const topReal = realMovers.slice(0, 3).map((s) => `${s.name}(종가 ${s.afterCloseRate >= 0 ? '+' : ''}${s.afterCloseRate}% / 고가 +${s.afterHighRate}%)`).join(', ');
    sessionInsights.push(`${targetDateIso} 15:30~20:00 애프터마켓(NXT ${activeAfterMarketStocks}개 거래종목 전수 스캔)에서 실질 급등 ${realMovers.length}종목 포함 총 ${analyzedStocks.length}종목이 +${minRate}% 이상 급등 구간에 진입했습니다. 주요 종목: ${topReal}.`);
  }
  const postCloseLeaders = analyzedStocks.filter((s) => s.isPostCloseCatalyst);
  if (postCloseLeaders.length > 0) {
    sessionInsights.push(
      `장마감 후 공시·뉴스 직접 트리거 확인(${postCloseLeaders.length}종목): ` +
      postCloseLeaders.map((s) => `${s.name} [${s.catalystTag}]`).join(' · ')
    );
  }
  if (spikeCount > 0) {
    sessionInsights.push(`초저유동성 단발 체결 스파이크 ${spikeCount}종목은 1~10주 소량 체결에 따른 일시적 호가 급등으로 자동 분리 표기했습니다.`);
  }

  const payload = {
    ok: true,
    asOf: new Date().toISOString(),
    asOfKst: kst.kstFull,
    scannedAt: new Date().toISOString(),
    scanDurationMs: Date.now() - tScan0,
    targetDate,
    targetDateIso,
    minRate,
    isLive,
    sessionWindowLabel: isLive
      ? `🌙 ${targetDateIso} 애프터마켓 실시간 집계 중 (15:30~20:00 KST)`
      : `🌙 ${targetDateIso} 애프터마켓 마감 전수 분석 (15:30~20:00 KST)`,
    marketSession: kst,
    summary: {
      nxtUniverseCount: nxtUniverse.length,
      scannedOkCount: scannedOk,
      activeAfterMarketCount: activeAfterMarketStocks,
      totalSurgeCount: analyzedStocks.length,
      realMoverCount: realMovers.length,
      closedSurgeCount,
      intradayTouchCount,
      confirmedCauseCount,
      spikeCount,
      gradeCounts: {
        A: analyzedStocks.filter((s) => s.grade === 'A').length,
        B: analyzedStocks.filter((s) => s.grade === 'B').length,
        C: analyzedStocks.filter((s) => s.grade === 'C').length,
        D: analyzedStocks.filter((s) => s.grade === 'D').length
      }
    },
    sessionInsights,
    stocks: analyzedStocks,
    nearMissTop: nearMiss.slice(0, 6),
    fromCache: false
  };

  memCache.set(cacheKey, { data: payload, expiresAt: Date.now() + (isLive ? 25_000 : 300_000) });

  // Persist completed session to disk for instant reload & history
  if (!isLive && analyzedStocks.length >= 0 && scannedOk > 100) {
    const disk = loadDiskHistory();
    disk.sessions[cacheKey] = payload;
    saveDiskHistory(disk);
  }

  return payload;
}
