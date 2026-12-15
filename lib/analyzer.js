// K-STOCK MASTER — 3-Engine Institutional Analysis Core
// Strictly separates [확인된 사실] / [분석] / [전망]
// Never fabricates causes, disclosures, prices, or unfounded target returns.

import {
  fetchDomesticIndices,
  fetchGlobalMarkets,
  fetchDomesticRankings,
  fetchNxtMarketStocks,
  fetchThemes,
  fetchMarketNews,
  fetchStockFullData,
  fetchStockNews,
  fetchStockDisclosures,
  fetchStockQuarterlyFinancials,
  fetchKrxKindToday,
  fetchKrxMainPortalData,
  fetchOpenDartRecent,
  getKstMarketSession,
  isEtfOrEtn,
  parseNum,
  resolveOverMarketQuote,
  sourceHealth
} from './fetchers.js';
import { computeTechnicals } from './technicals.js';
import {
  analyzeForeignBuyAndGrowth,
  findExportSectorForStock
} from './macroGrowthAnalyzer.js';

// ---------- Keyword Classifiers (Transparent Rule-Based Verification) ----------
const CATALYST_RULES = [
  { grade: 'A', tag: '대규모 수주/공급계약', regex: /공급계약|단일판매|수주|납품|계약\s?체결|발주|본계약/ },
  { grade: 'A', tag: '실적 서프라이즈/어닝', regex: /영업이익|실적|어닝|매출.*증가|흑자전환|사상\s?최대|잠정실적|분기.*최대/ },
  { grade: 'A', tag: '글로벌 협력/투자 유치', regex: /엔비디아|애플|테슬라|마이크로소프트|구글|오픈AI|아마존|글로벌.*계약|제휴|합작|지분투자|M&A|인수합병|공개매수/ },
  { grade: 'B', tag: '신사업/신기술/임상·특허', regex: /임상|FDA|품목허가|기술이전|특허|신기술|신사업|양산|개발\s?성공|세계\s?최초|출시|상용화/ },
  { grade: 'B', tag: '정부 정책/국책사업', regex: /정부|정책|국책|지원사업|규제\s?완화|예산|법안|국방|방사청|원전\s?수주/ },
  { grade: 'C', tag: '테마/수급 이슈', regex: /테마|관련주|수혜주|급등|상한가|부각|기대감|강세|품절주/ }
];

const RISK_DISCLOSURE_REGEX = /유상증자|전환사채|신주인수권부사채|CB|BW|감자|관리종목|투자경고|투자위험|투자주의|거래정지|상장폐지|불성실공시|횡령|배임|조회공시|단기과열|현저한\s?시황변동/;

const CORE_THEMES_12 = [
  { id: 'ai', name: 'AI · 인공지능', keywords: ['AI', '인공지능', '챗봇', 'LLM', '온디바이스', '소프트웨어'] },
  { id: 'semi', name: '반도체 · HBM', keywords: ['반도체', 'HBM', 'CXL', '유리기판', '시스템반도체', '온디바이스'] },
  { id: 'robot', name: '로봇 · 자동화', keywords: ['로봇', '지능형로봇', '스마트팩토리', '자동화', '협동로봇'] },
  { id: 'power', name: '데이터센터 · 전력기기', keywords: ['전력', '전선', '변압기', '데이터센터', '냉각', '구리'] },
  { id: 'defense', name: '방산 · 우주항공', keywords: ['방위', '방산', '우주', '항공', '드론', '위성'] },
  { id: 'bio', name: '바이오 · 제약', keywords: ['제약', '바이오', '비만', '항암', '신약', '의료기기', '유전자'] },
  { id: 'battery', name: '2차전지 · 리튬', keywords: ['2차전지', '리튬', '전고체', '배터리', '양극재', '음극재'] },
  { id: 'ev', name: '전기차 · 자율주행', keywords: ['전기차', '자율주행', '자동차', '전장', '모빌리티'] },
  { id: 'nuclear', name: '원전 · 에너지', keywords: ['원자력', '원전', 'SMR', '태양광', '풍력', '에너지', '정유', '셰일'] },
  { id: 'ship', name: '조선 · 해운', keywords: ['조선', '조선기자재', '해운', 'LNG', '선박'] },
  { id: 'china_k', name: '중국 소비 · K-콘텐츠', keywords: ['화장품', '면세', '카지노', '엔터', '콘텐츠', '게임', '미디어', '여행'] },
  { id: 'resource', name: '금 · 은 · 자원', keywords: ['금', '비철금속', '자원', '희토류', '구리', '광물'] }
];

// ---------- ENGINE 1: Global Market & Domestic Outlook ----------
function interpretGlobalItem(item) {
  if (item.price === null || item.changeRate === null) {
    return '데이터 조회 불가 — 원문 사이트 직접 확인 필요';
  }
  const r = item.changeRate;
  const dir = r > 0.3 ? '상승' : r < -0.3 ? '하락' : '보합';
  switch (item.id) {
    case 'SOX':
      return r >= 1.5 ? '국내 반도체·HBM·소부장 대형주 강세 우호적'
        : r <= -1.5 ? '국내 반도체·AI 관련주 하방 압력 주의'
        : `반도체 업종 중립적 영향 (${dir})`;
    case 'NASDAQ':
    case 'NQ_F':
      return r >= 1.0 ? '코스닥·AI·성장주 투자심리 개선 우호적'
        : r <= -1.0 ? '기술주·코스닥 시가 하락 출발 압력'
        : `기술주 방향성 탐색 (${dir})`;
    case 'KOSPI200_FUT':
      return r >= 0.5 ? `코스피 갭 상승 개장 가능성 (+${r}%)`
        : r <= -0.5 ? `코스피 갭 하락 개장 경계 (${r}%)`
        : '코스피 보합권 개장 예상';
    case 'US10Y':
      return r >= 1.5 ? '미 10년 국채금리 상승 → 성장주·바이오 밸류에이션 부담, 금융주 우호'
        : r <= -1.5 ? '미 10년 국채금리 하락 → 성장주·2차전지·바이오 투자심리 우호'
        : '미 10년 금리 변동 제한적 (중립)';
    case 'US30Y':
      return r >= 1.5 ? '미 30년 장기금리 상승 → 장기 인플레 경계 및 고밸류 기술주 압박'
        : r <= -1.5 ? '미 30년 장기금리 하락 → 채권 선호 및 장기 성장주 우호'
        : '미 30년 장기금리 안정 흐름';
    case 'US5Y':
    case 'US3M':
      return r >= 1.5 ? '단·중기 미 국채금리 상승 → 연준 금리인하 기대 후퇴 경계'
        : r <= -1.5 ? '단·중기 미 국채금리 하락 → 통화정책 완화 기대감 반영'
        : '단·중기 금리 안정권';
    case 'KR3Y':
    case 'KR10Y':
      return r >= 1.5 ? '한국 국고채 금리 상승 → 은행·보험 우호, 건설·바이오·성장주 부담'
        : r <= -1.5 ? '한국 국고채 금리 하락 → 국내 성장주·바이오·부동산 리츠 우호'
        : '국내 국고채 금리 안정권';
    case 'DXY':
    case 'USDKRW':
      return r >= 0.5 ? '달러 강세/원화 약세 → 외국인 수급 부담, 수출주(자동차·조선) 채산성 우호'
        : r <= -0.5 ? '달러 약세/원화 강세 → 외국인 국내 증시 유입 우호적'
        : '환율 안정권 (수급 중립)';
    case 'WTI':
    case 'BRENT':
      return r >= 2.0 ? '국제유가 급등 → 정유·에너지·조선 강세 요인, 항공·인플레 부담'
        : r <= -2.0 ? '국제유가 하락 → 항공·운송·유틸리티 비용 절감, 정유주 약세 압력'
        : '유가 안정 흐름';
    case 'GOLD':
    case 'SILVER':
      return r >= 1.2 ? '귀금속 강세 → 안전자산 선호 및 금·자원 관련주 주목'
        : r <= -1.2 ? '귀금속 약세 → 위험자산 선호 회복 또는 달러 강세 반영'
        : '귀금속 보합 흐름';
    case 'COPPER':
      return r >= 1.5 ? '구리 강세 → 전력기기·전선·비철금속·글로벌 경기 민감주 우호'
        : r <= -1.5 ? '구리 약세 → 경기 둔화 우려 및 전선·비철금속 부담'
        : '산업금속 보합권';
    case 'SSEC':
      return r >= 1.0 ? '중국 증시 강세 → 화장품·면세·엔터·철강·화학 우호'
        : r <= -1.0 ? '중국 증시 약세 → 대중 소비·소재 업종 경계'
        : '중국 증시 보합권';
    case 'N225':
      return r >= 1.0 ? '일본 증시 강세 → 아시아 위험선호 동조화'
        : r <= -1.0 ? '일본 증시 약세 → 아시아 증시 전반 경계감'
        : '일본 증시 보합권';
    default:
      return `${item.sectors.join('·')} 업종에 ${dir} 영향`;
  }
}

export async function runGlobalEngine() {
  const marketSession = getKstMarketSession();
  const [domesticIndices, globalItems, marketNews, krxPortal, nxtTopMovers] = await Promise.all([
    fetchDomesticIndices(),
    fetchGlobalMarkets(),
    fetchMarketNews().catch(() => []),
    fetchKrxMainPortalData().catch(() => null),
    marketSession.isNxtActive
      ? fetchNxtMarketStocks('up', 'ALL', 20).catch(() => [])
      : Promise.resolve([])
  ]);

  const enrichedGlobal = globalItems.map((item) => ({
    ...item,
    impact: interpretGlobalItem(item)
  }));

  const byId = Object.fromEntries(enrichedGlobal.map((x) => [x.id, x]));

  // Derive factual domestic outlook
  const positives = [];
  const negatives = [];
  const bullishSectors = new Set();
  const cautiousSectors = new Set();

  const check = (id, posCond, negCond, posText, negText, bullSec = [], bearSec = []) => {
    const it = byId[id];
    if (!it || it.changeRate === null) return;
    if (posCond(it.changeRate)) {
      positives.push(`${it.name} ${it.changeRate > 0 ? '+' : ''}${it.changeRate}% (${posText})`);
      bullSec.forEach((s) => bullishSectors.add(s));
    } else if (negCond(it.changeRate)) {
      negatives.push(`${it.name} ${it.changeRate > 0 ? '+' : ''}${it.changeRate}% (${negText})`);
      bearSec.forEach((s) => cautiousSectors.add(s));
    }
  };

  check('SOX', (r) => r >= 0.8, (r) => r <= -0.8, '반도체 투자심리 우호', '반도체 하방 압력', ['반도체 · HBM', 'AI 소부장'], ['반도체 대형주']);
  check('NASDAQ', (r) => r >= 0.6, (r) => r <= -0.6, '미 기술주 강세', '미 기술주 조정', ['AI · 소프트웨어', '코스닥 성장주'], ['기술·성장주']);
  check('NQ_F', (r) => r >= 0.4, (r) => r <= -0.4, '나스닥 선물 강세', '나스닥 선물 약세', ['IT·AI'], ['코스닥 기술주']);
  check('KOSPI200_FUT', (r) => r >= 0.4, (r) => r <= -0.4, '코스피 야간/선물 강세', '코스피 야간/선물 약세', ['코스피 대형주'], ['지수 대형주']);
  check('US10Y', (r) => r <= -1.2, (r) => r >= 1.2, '미 국채금리 하락(성장주 우호)', '미 국채금리 상승(밸류에이션 부담)', ['바이오', '2차전지'], ['고밸류 성장주']);
  check('USDKRW', (r) => r <= -0.4, (r) => r >= 0.4, '원화 강세(외국인 수급 우호)', '원/달러 환율 상승(외국인 수급 부담)', ['외국인 선호 대형주', '항공'], ['내수·외인 수급주']);
  check('WTI', (r) => r >= 2.0, (r) => r <= -2.0, '국제유가 상승', '국제유가 하락', ['정유·에너지', '조선'], ['정유·에너지']);
  check('COPPER', (r) => r >= 1.2, (r) => r <= -1.2, '구리 가격 강세', '구리 가격 약세', ['전력기기·전선', '비철금속'], ['비철금속']);
  check('GOLD', (r) => r >= 1.2, (r) => r <= -1.5, '금 가격 상승(안전자산 선호)', '금 가격 하락', ['금·자원'], ['귀금속']);
  check('SSEC', (r) => r >= 0.8, (r) => r <= -0.8, '중국 증시 강세', '중국 증시 약세', ['화장품·면세·중국소비'], ['중국 소비·화학']);

  // KRX official investor flow & sidecar/alert factual check
  if (krxPortal?.ok) {
    const stkRows = krxPortal.investorFlow?.markets?.STK?.rows || [];
    const stkForeign = stkRows.find((r) => r.investor === '외국인');
    const stkInst = stkRows.find((r) => r.investor === '기관');
    const baseDt = krxPortal.investorFlow?.baseDate ? `${krxPortal.investorFlow.baseDate} 기준` : '직전영업일';
    if (stkForeign && stkInst) {
      if (stkForeign.net > 1000 && stkInst.net > 1000) {
        positives.push(`KRX 공식(${baseDt}) 코스피 외국인 +${stkForeign.net.toLocaleString()}억·기관 +${stkInst.net.toLocaleString()}억 동반 순매수`);
      } else if (stkForeign.net < -2000 && stkInst.net < -2000) {
        negatives.push(`KRX 공식(${baseDt}) 코스피 외국인 ${stkForeign.net.toLocaleString()}억·기관 ${stkInst.net.toLocaleString()}억 동반 순매도`);
      }
    }
    const sidecarNews = (krxPortal.pressReleases || []).find((n) => /사이드카|서킷브레이커/.test(n.title));
    if (sidecarNews) {
      negatives.push(`KRX 공식 알림(${sidecarNews.date}): ${sidecarNews.title}`);
    }
  }

  if (positives.length === 0) positives.push('뚜렷한 해외 강세 촉매 미확인 — 개별 기업 공시 및 장중 수급 중심 대응 필요');
  if (negatives.length === 0) negatives.push('뚜렷한 해외 급락 변수 미확인 — 단기 과열 종목 차익실현 매물 유의');

  const activeNxtMovers = (nxtTopMovers || []).filter((s) => (s.volume ?? 0) > 0 || (s.changeRate ?? 0) !== 0);

  return {
    asOf: new Date().toISOString(),
    marketSession,
    nxtLiveSummary: marketSession.isNxtActive
      ? {
          active: true,
          session: marketSession.session,
          label: marketSession.label,
          activeMoverCount: activeNxtMovers.length,
          topMovers: activeNxtMovers.slice(0, 8)
        }
      : { active: false, session: marketSession.session, label: marketSession.label, activeMoverCount: 0, topMovers: [] },
    domesticIndices,
    globalItems: enrichedGlobal,
    krxPortal,
    outlook: {
      positives,
      negatives,
      bullishSectors: bullishSectors.size ? [...bullishSectors] : ['개별 실적·수주 공시 종목 중심 장세'],
      cautiousSectors: cautiousSectors.size ? [...cautiousSectors] : ['단기 급등 과열 및 거래량 급감 종목'],
      keyNews: marketNews.slice(0, 6)
    }
  };
}

function extractDaumStockStateWarnings(stockState) {
  if (!stockState) return [];
  if (typeof stockState === 'string') {
    const s = stockState.trim();
    if (!s || /^(NORMAL|NONE|정상|TRADING)$/i.test(s)) return [];
    return [`종목 상태 주의: ${s}`];
  }
  if (typeof stockState !== 'object') return [];

  const found = [];
  const isFlagOn = (v) => v === true || v === 'Y' || v === 'true' || v === 1;
  const nonEmptyVal = (v) => (typeof v === 'string' && v.trim() && !/^(NONE|NORMAL|N|NULL|FALSE|정상)$/i.test(v.trim()) ? v.trim() : null);

  if (isFlagOn(stockState.isTradingSuspended) || isFlagOn(stockState.tradingSuspended)) found.push('매매거래정지');
  if (isFlagOn(stockState.manage) || isFlagOn(stockState.isManaged) || isFlagOn(stockState.isAdministrative)) found.push('관리종목 지정');
  if (isFlagOn(stockState.clearingTrade) || isFlagOn(stockState.delisting)) found.push('정리매매/상장폐지 주의');
  if (isFlagOn(stockState.alert) || isFlagOn(stockState.isAlert)) found.push('투자주의환기종목');
  if (isFlagOn(stockState.shortOver) || isFlagOn(stockState.shortTermOverheating)) found.push('단기과열종목');
  if (isFlagOn(stockState.unfaithfulDisclosure) || isFlagOn(stockState.insincereDisclosure)) found.push('불성실공시법인');
  if (isFlagOn(stockState.backdoorListing)) found.push('우회상장');

  const warnVal = nonEmptyVal(stockState.marketWarn) || nonEmptyVal(stockState.marketWarning);
  if (warnVal) {
    const warnMap = {
      CAUTION: '시장경보: 투자주의',
      WARNING: '시장경보: 투자경고',
      RISK: '시장경보: 투자위험',
      DANGER: '시장경보: 투자위험'
    };
    found.push(warnMap[warnVal.toUpperCase()] || `시장경보: ${warnVal}`);
  }

  const nameVal = nonEmptyVal(stockState.name) || nonEmptyVal(stockState.text) || nonEmptyVal(stockState.status);
  if (nameVal && found.length === 0) {
    found.push(nameVal);
  }

  return found.map((item) => `종목 상태 주의: ${item}`);
}

// ---------- Catalyst & Risk Classification Helper ----------
function analyzeCatalystsAndRisks(stockMeta, newsList, disclosuresList, daumQuote, integration) {
  const warnings = [];
  const confirmedDisclosures = [];
  const confirmedNews = [];

  // Check risk flags from Naver & Daum
  if (stockMeta?.tradeStop) warnings.push(`매매거래정지/특이 상태 (${stockMeta.tradeStopText})`);
  warnings.push(...extractDaumStockStateWarnings(daumQuote?.stockState));
  if (daumQuote?.isDelisted) warnings.push('상장폐지 관련 위험');
  if (Array.isArray(integration?.iconInfos)) {
    for (const ic of integration.iconInfos) {
      const txt = ic.text || ic.name || ic.code || '';
      if (/주의|경고|위험|관리|환기|과열|정지/.test(txt)) {
        warnings.push(`시장경보/지정: ${txt}`);
      }
    }
  }

  // Filter recent disclosures (within ~14 days) & detect financing/warning risks
  const nowMs = Date.now();
  const recentCutoff = nowMs - 14 * 86400_000;

  let bestGrade = 'D';
  let bestTag = null;
  let primaryReason = null;
  let primaryTime = null;
  let primarySourceUrl = null;
  const gradeRank = { A: 4, B: 3, C: 2, D: 1 };

  const inspectText = (title, dt, url, isDisclosure) => {
    if (!title) return;
    if (RISK_DISCLOSURE_REGEX.test(title)) {
      const m = title.match(RISK_DISCLOSURE_REGEX);
      warnings.push(`공시/뉴스 위험 키워드 감지: "${m[0]}" (${title.slice(0, 36)})`);
    }
    for (const rule of CATALYST_RULES) {
      if (rule.regex.test(title)) {
        // Disclosure gets priority over news for same grade
        const effectiveGrade = isDisclosure ? rule.grade : (rule.grade === 'A' ? 'B' : rule.grade);
        if (gradeRank[effectiveGrade] > gradeRank[bestGrade] || (!primaryReason && gradeRank[effectiveGrade] >= gradeRank[bestGrade])) {
          bestGrade = effectiveGrade;
          bestTag = rule.tag;
          primaryReason = `${isDisclosure ? '[공시] ' : '[뉴스] '}${title}`;
          primaryTime = dt;
          primarySourceUrl = url;
        }
        break;
      }
    }
  };

  for (const d of (disclosuresList || [])) {
    const tMs = Date.parse((d.datetime || '').replace(' ', 'T'));
    const isRecent = !Number.isNaN(tMs) ? tMs >= recentCutoff : true;
    if (isRecent) {
      confirmedDisclosures.push(d);
      inspectText(d.title, d.datetime, d.url, true);
    }
  }

  for (const n of (newsList || [])) {
    const tMs = Date.parse((n.datetime || '').replace(' ', 'T'));
    const isRecent = !Number.isNaN(tMs) ? tMs >= recentCutoff : true;
    if (isRecent) {
      confirmedNews.push(n);
      inspectText(n.title, n.datetime, n.url, false);
    }
  }

  // If no rule matched, check if there is at least a very recent news headline (within 3 days)
  if (!primaryReason && confirmedNews.length > 0) {
    const latest = confirmedNews[0];
    const tMs = Date.parse((latest.datetime || '').replace(' ', 'T'));
    if (!Number.isNaN(tMs) && (nowMs - tMs) <= 3 * 86400_000) {
      bestGrade = 'C';
      bestTag = '언론 보도 확인 (실적 영향 미검증)';
      primaryReason = `[뉴스] ${latest.title}`;
      primaryTime = latest.datetime;
      primarySourceUrl = latest.url;
    }
  }

  // Strict K-STOCK MASTER rule: never invent a cause if none is verified!
  if (!primaryReason) {
    bestGrade = 'D';
    bestTag = '상승 원인 미확인';
    primaryReason = '상승 원인 미확인 (최근 공시·검증 뉴스에서 직접적 재료 미발견)';
  }

  // Downgrade if serious market warning exists
  const hasSevereWarning = warnings.some((w) => /투자위험|투자경고|관리종목|거래정지|상장폐지|유상증자|전환사채/.test(w));
  if (hasSevereWarning && bestGrade !== 'D') {
    bestGrade = bestGrade === 'A' ? 'B' : 'D';
  }

  const gradeDesc = {
    A: 'A등급 — 공식 공시(실적·수주·대형계약) 기반 강력한 근거 확인',
    B: 'B등급 — 구체적 사업·신기술·정책·글로벌 협력 이슈 확인',
    C: 'C등급 — 테마·언론 보도·수급 중심 (실적 연결성 추가 검증 필요)',
    D: 'D등급 — 상승 원인 미확인 또는 경보/증자 등 고위험 요인 존재'
  }[bestGrade];

  return {
    grade: bestGrade,
    gradeDesc,
    catalystTag: bestTag,
    primaryReason,
    primaryTime: primaryTime || '확인 불가',
    primarySourceUrl,
    warnings: [...new Set(warnings)],
    hasSevereWarning,
    recentDisclosures: confirmedDisclosures.slice(0, 5),
    recentNews: confirmedNews.slice(0, 5)
  };
}

// ---------- ENGINE 2: Surge 20%+ Analysis, Pre-Market Candidates TOP 10 & 12 Core Themes ----------
export async function runSurge20Engine() {
  const rankings = await fetchDomesticRankings();
  // Filter ALL KOSPI + KOSDAQ individual stocks with changeRate >= 20% (ETF/ETN excluded)
  const surged = rankings.rising.filter((s) => s.changeRate !== null && s.changeRate >= 20.0 && !isEtfOrEtn(s));

  // Enrich up to 25 stocks concurrently (in small batches of 5 to be polite to APIs)
  const targetList = surged.slice(0, 25);
  const analyzed = [];
  let lateExcludedEtfEtn = 0;

  for (let i = 0; i < targetList.length; i += 5) {
    const batch = targetList.slice(i, i + 5);
    const results = await Promise.all(batch.map(async (s) => {
      try {
        const [news, disclosures, full] = await Promise.all([
          fetchStockNews(s.code, 6),
          fetchStockDisclosures(s.code, 6),
          fetchStockFullData(s.code).catch(() => null)
        ]);

        if (isEtfOrEtn({ ...s, basic: full?.basic, daumQuote: full?.daumQuote })) {
          lateExcludedEtfEtn += 1;
          return null;
        }

        const dq = full?.daumQuote;
        const integ = full?.integration;
        const inv = full?.daumInvestor || [];
        const latestDeal = integ?.dealTrendInfos?.[0] || null;

        const catalyst = analyzeCatalystsAndRisks(s, news, disclosures, dq, integ);

        // 5D and 20D price flow from Daum
        const ret5d = typeof dq?.signedChangeRate5daysAgo === 'number' ? Number((dq.signedChangeRate5daysAgo * 100).toFixed(2)) : null;
        const ret20d = typeof dq?.signedChangeRate20daysAgo === 'number' ? Number((dq.signedChangeRate20daysAgo * 100).toFixed(2)) : null;

        // Investor flow (latest day + 5d cumulative)
        const f1 = latestDeal ? parseNum(latestDeal.foreignerPureBuyQuant) : (inv[0]?.foreignStraightPurchaseVolume ?? null);
        const i1 = latestDeal ? parseNum(latestDeal.organPureBuyQuant) : (inv[0]?.institutionStraightPurchaseVolume ?? null);
        const p1 = latestDeal ? parseNum(latestDeal.individualPureBuyQuant) : null;

        const f5 = inv.slice(0, 5).reduce((a, b) => a + (b.foreignStraightPurchaseVolume || 0), 0);
        const i5 = inv.slice(0, 5).reduce((a, b) => a + (b.institutionStraightPurchaseVolume || 0), 0);

        const volChangeRate = typeof dq?.prevAccTradeVolumeChangeRate === 'number'
          ? Number((dq.prevAccTradeVolumeChangeRate * 100).toFixed(0))
          : null;

        // Upcoming schedules
        const schedules = [];
        if (integ?.irScheduleInfo?.length) schedules.push(...integ.irScheduleInfo.slice(0, 2).map((x) => `IR: ${x.title || x.date || ''}`));
        if (integ?.shareholdersMeetingInfo?.date) schedules.push(`주주총회: ${integ.shareholdersMeetingInfo.date}`);

        // Additional upside & drop risk factors (strictly evidence-based)
        const upsideFactors = [];
        if (s.isUpperLimit) upsideFactors.push('상한가 마감 (익일 시가 갭 상승 관성 존재, 단 잔량 확인은 HTS 필수)');
        if (catalyst.grade === 'A' || catalyst.grade === 'B') upsideFactors.push(`검증된 재료(${catalyst.catalystTag}) 기반 추가 관심 가능`);
        if (f1 > 0 && i1 > 0) upsideFactors.push('외국인·기관 동반 순매수 유입');
        else if (f1 > 0) upsideFactors.push('외국인 순매수 유입');
        else if (i1 > 0) upsideFactors.push('기관 순매수 유입');
        if ((s.tradingValueMillion || 0) >= 100000) upsideFactors.push(`대규모 거래대금(${s.tradingValueText})으로 시장 주도 유동성 확보`);
        if (upsideFactors.length === 0) upsideFactors.push('뚜렷한 추가 상승 근거 부족 — 장 초반 수급·거래량 확인 필요');

        const dropRisks = [];
        dropRisks.push(`당일 +${s.changeRate}% 급등에 따른 익일 시초가 차익실현 매물 출회 위험`);
        if (catalyst.grade === 'D') dropRisks.push('상승 원인 미확인 또는 경보/증자 위험 — 급락 변동성 매우 높음');
        if (ret5d !== null && ret5d >= 40) dropRisks.push(`최근 5거래일 누적 +${ret5d}% 단기 과열 구간`);
        if ((s.tradingValueMillion || 0) < 10000) dropRisks.push(`거래대금 ${s.tradingValueText} (저유동성 급등락 주의)`);
        if (p1 > 0 && f1 < 0 && i1 < 0) dropRisks.push('외국인·기관 순매도 속 개인 순매수 집중 (수급 취약)');
        if (catalyst.warnings.length) dropRisks.push(...catalyst.warnings);

        return {
          ...s,
          sector: dq?.wicsSectorName || '미분류',
          grade: catalyst.grade,
          gradeDesc: catalyst.gradeDesc,
          catalystTag: catalyst.catalystTag,
          cause: catalyst.primaryReason,
          newsTime: catalyst.primaryTime,
          causeUrl: catalyst.primarySourceUrl,
          recentDisclosures: catalyst.recentDisclosures,
          recentNews: catalyst.recentNews,
          warnings: catalyst.warnings,
          flow: {
            foreign1d: f1,
            inst1d: i1,
            indiv1d: p1,
            foreign5d: inv.length ? f5 : null,
            inst5d: inv.length ? i5 : null,
            asOf: latestDeal?.bizdate || inv[0]?.date?.slice(0, 10) || '데이터 없음'
          },
          priceFlow: {
            ret5d,
            ret20d,
            volVsPrevPct: volChangeRate
          },
          upperLimitNote: s.isUpperLimit ? '상한가 도달 (실시간 상한가 잔량은 증권사 HTS/MTS 확인 필요)' : '상한가 미도달',
          sustainability: catalyst.grade === 'A' ? '높음 (공시 기반 실질 재료)' : catalyst.grade === 'B' ? '중간 (이슈 지속성 추적 필요)' : '낮음 (단기 수급/테마 성격)',
          upsideFactors,
          dropRisks,
          schedules: schedules.length ? schedules : ['확인된 공식 일정 없음']
        };
      } catch {
        return {
          ...s,
          grade: 'D',
          gradeDesc: 'D등급 — 상세 조회 오류',
          catalystTag: '상승 원인 미확인',
          cause: '상승 원인 미확인 (상세 데이터 조회 지연)',
          newsTime: '확인 불가',
          recentDisclosures: [],
          recentNews: [],
          warnings: [],
          flow: { foreign1d: null, inst1d: null, indiv1d: null, foreign5d: null, inst5d: null, asOf: '데이터 없음' },
          priceFlow: { ret5d: null, ret20d: null, volVsPrevPct: null },
          upperLimitNote: s.isUpperLimit ? '상한가 도달' : '상한가 미도달',
          sustainability: '판단 유보',
          upsideFactors: ['데이터 부족 — 판단 유보'],
          dropRisks: ['단기 급등 후 변동성 주의'],
          schedules: ['확인된 공식 일정 없음']
        };
      }
    }));
    analyzed.push(...results.filter(Boolean));
  }

  // Sort by Grade (A -> B -> C -> D) then by trading value
  const order = { A: 1, B: 2, C: 3, D: 4 };
  analyzed.sort((a, b) => (order[a.grade] - order[b.grade]) || ((b.tradingValueMillion || 0) - (a.tradingValueMillion || 0)));

  const summary = {
    totalCount: Math.max(analyzed.length, surged.length - lateExcludedEtfEtn),
    analyzedCount: analyzed.length,
    upperLimitCount: analyzed.filter((x) => x.isUpperLimit).length,
    gradeCounts: {
      A: analyzed.filter((x) => x.grade === 'A').length,
      B: analyzed.filter((x) => x.grade === 'B').length,
      C: analyzed.filter((x) => x.grade === 'C').length,
      D: analyzed.filter((x) => x.grade === 'D').length
    }
  };

  return {
    asOf: new Date().toISOString(),
    marketSession: rankings.marketSession || getKstMarketSession(),
    exchangeSource: rankings.exchangeSource || 'KRX',
    isNxtApplied: Boolean(rankings.isNxtApplied),
    summary,
    stocks: analyzed
  };
}

export async function runPreMarketAndThemesEngine() {
  const [rankings, rawThemes, marketNews, kindDisclosures, dartRes, krxPortal] = await Promise.all([
    fetchDomesticRankings(),
    fetchThemes().catch(() => []),
    fetchMarketNews().catch(() => []),
    fetchKrxKindToday().catch(() => []),
    fetchOpenDartRecent().catch(() => ({ enabled: false, items: [] })),
    fetchKrxMainPortalData().catch(() => null)
  ]);

  // Map 12 Core Themes from live Naver Theme data
  const coreThemes = CORE_THEMES_12.map((ct) => {
    const matched = rawThemes.filter((t) => ct.keywords.some((kw) => t.name.includes(kw)));
    const avgRate = matched.length
      ? Number((matched.reduce((a, b) => a + (b.changeRate || 0), 0) / matched.length).toFixed(2))
      : null;
    const topTheme = matched.sort((a, b) => (b.changeRate || -99) - (a.changeRate || -99))[0] || null;
    return {
      id: ct.id,
      name: ct.name,
      avgChangeRate: avgRate,
      matchedCount: matched.length,
      leadTheme: topTheme,
      subThemes: matched.slice(0, 4)
    };
  }).sort((a, b) => (b.avgChangeRate ?? -999) - (a.avgChangeRate ?? -999));

  // Candidate Pool: combine high trading-value rising stocks & strong movers (ETF/ETN excluded)
  // During 08:00~08:59 NXT Pre-Market, full-day 300억 volume hasn't accumulated yet, so use 10억원 (1000백만원) threshold!
  const isNxtPreMarket = rankings.exchangeSource === 'NXT_PRE_MARKET' || rankings.marketSession?.isPreMarket;
  const minValMillion = isNxtPreMarket ? 1000 : 30000;
  const poolMap = new Map();
  for (const s of [...rankings.tradingValueTop, ...rankings.rising]) {
    if (isEtfOrEtn(s)) continue; // ETF·ETN 종목 선정 제외
    if (s.tradeStop) continue;
    if ((s.tradingValueMillion || 0) < minValMillion) continue;
    if (s.changeRate === null || s.changeRate < 2.0) continue;
    if (!poolMap.has(s.code)) poolMap.set(s.code, s);
  }
  const candidatePool = [...poolMap.values()]
    .sort((a, b) => ((b.tradingValueMillion || 0) * Math.max(1, b.changeRate || 1)) - ((a.tradingValueMillion || 0) * Math.max(1, a.changeRate || 1)))
    .slice(0, 16);

  // Verify each candidate with real news, disclosures, investor flow, and risk flags
  const verifiedCandidates = [];
  for (let i = 0; i < candidatePool.length; i += 5) {
    const batch = candidatePool.slice(i, i + 5);
    const res = await Promise.all(batch.map(async (s) => {
      try {
        const full = await fetchStockFullData(s.code);
        if (isEtfOrEtn({ ...s, basic: full.basic, daumQuote: full.daumQuote })) return null;
        const dq = full.daumQuote;
        const integ = full.integration;
        const catalyst = analyzeCatalystsAndRisks(s, full.news, full.disclosures, dq, integ);
        const tech = computeTechnicals(full.candles);
        const deal0 = integ?.dealTrendInfos?.[0];
        const f1 = deal0 ? parseNum(deal0.foreignerPureBuyQuant) : null;
        const i1 = deal0 ? parseNum(deal0.organPureBuyQuant) : null;
        const afterHours = full.basic?.overMarketPriceInfo || null;

        // Strict K-STOCK MASTER rule: exclude stocks with no verified catalyst AND no strong institutional/foreign flow
        const hasFlowBacking = (f1 > 0 || i1 > 0) && (tech.volume?.ratio >= 1.5);
        const hasCatalyst = catalyst.grade === 'A' || catalyst.grade === 'B' || catalyst.grade === 'C';
        if (!hasCatalyst && !hasFlowBacking) return null;
        if (catalyst.hasSevereWarning) return null; // 관리종목/투자경고/위험/증자 부담 종목 후보 제외

        // Scenario hint based on actual technical resistance / consensus
        const consensusTarget = parseNum(integ?.consensusInfo?.priceTargetMean);
        let scenarioHint = '근거 부족 — 수치 예측 유보 (장 초반 수급 확인)';
        if (tech.available && s.price) {
          const r1Pct = Number((((tech.levels.resistance1 - s.price) / s.price) * 100).toFixed(1));
          const r2Pct = Number((((tech.levels.resistance2 - s.price) / s.price) * 100).toFixed(1));
          if (r1Pct > 0.5) {
            scenarioHint = `1차 저항 ${tech.levels.resistance1.toLocaleString()}원 (+${r1Pct}%) / 2차 ${tech.levels.resistance2.toLocaleString()}원 (+${r2Pct}%)`;
          } else if (consensusTarget && consensusTarget > s.price) {
            const cPct = Number((((consensusTarget - s.price) / s.price) * 100).toFixed(1));
            scenarioHint = `신고가 구간 · 증권사 컨센서스 ${consensusTarget.toLocaleString()}원 (+${cPct}%)`;
          } else {
            scenarioHint = `단기 저항 돌파 구간 · 5일선(${tech.ma.ma5?.toLocaleString() || '-'}원) 지지 여부 주시`;
          }
        }

        const score = (catalyst.grade === 'A' ? 40 : catalyst.grade === 'B' ? 28 : 15)
          + (f1 > 0 ? 12 : 0)
          + (i1 > 0 ? 12 : 0)
          + Math.min(20, (tech.volume?.ratio || 1) * 4)
          + ((s.tradingValueMillion || 0) >= 100000 ? 15 : 6)
          - (s.changeRate >= 22 ? 10 : 0); // 추격매수 과열 감점

        const basisParts = [];
        if (catalyst.grade !== 'D') basisParts.push(`${catalyst.catalystTag} 확인`);
        if (f1 > 0) basisParts.push(`외국인 순매수(+${f1.toLocaleString()}주)`);
        if (i1 > 0) basisParts.push(`기관 순매수(+${i1.toLocaleString()}주)`);
        if (tech.volume?.ratio >= 1.5) basisParts.push(`거래량 20일 평균 대비 ${tech.volume.ratio}배`);
        if (afterHours?.fluctuationsRatio && parseNum(afterHours.fluctuationsRatio) >= 2) {
          basisParts.push(`시간외 ${afterHours.fluctuationsRatio}%`);
        }

        const riskParts = [];
        if (s.changeRate >= 15) riskParts.push(`당일 +${s.changeRate}% 단기 급등 (추격매수 주의)`);
        if (tech.rsi14 >= 70) riskParts.push(`RSI ${tech.rsi14} 과매수 구간`);
        if (catalyst.warnings.length) riskParts.push(...catalyst.warnings);
        if (riskParts.length === 0) riskParts.push(`지지선(${tech.levels?.support1?.toLocaleString() || '-'}원) 이탈 시 단기 조정 위험`);

        return {
          ...s,
          sector: dq?.wicsSectorName || '미분류',
          grade: catalyst.grade,
          catalystTag: catalyst.catalystTag,
          keyIssue: catalyst.primaryReason,
          issueTime: catalyst.primaryTime,
          issueUrl: catalyst.primarySourceUrl,
          basis: basisParts.join(' · '),
          scenarioHint,
          riskSummary: riskParts.join(' / '),
          supportPrice: tech.levels?.support1 || null,
          resistancePrice: tech.levels?.resistance1 || null,
          stopLossPrice: tech.levels?.stopLossRef || null,
          alignment: tech.alignment || '데이터 부족',
          rsi14: tech.rsi14,
          volRatio: tech.volume?.ratio || null,
          flow: { foreign1d: f1, inst1d: i1 },
          afterHours: afterHours ? {
            price: afterHours.overPrice,
            changeRate: afterHours.fluctuationsRatio,
            session: afterHours.tradingSessionType
          } : null,
          score
        };
      } catch {
        return null;
      }
    }));
    verifiedCandidates.push(...res.filter(Boolean));
  }

  verifiedCandidates.sort((a, b) => b.score - a.score);
  const topCandidates = verifiedCandidates.slice(0, 10).map((item, idx) => ({ rank: idx + 1, ...item }));

  return {
    asOf: new Date().toISOString(),
    marketSession: rankings.marketSession || getKstMarketSession(),
    exchangeSource: rankings.exchangeSource || 'KRX',
    isNxtApplied: Boolean(rankings.isNxtApplied),
    candidatesNote: topCandidates.length < 10
      ? `근거 검증 기준(ETF·ETN 제외·${isNxtPreMarket ? 'NXT 프리마켓 거래대금 10억 이상' : '거래대금 300억 이상'}·재료/수급 확인·위험종목 제외)을 충족한 ${topCandidates.length}개 종목만 수록했습니다. (근거 없는 종목 미포함 원칙)`
      : isNxtPreMarket
        ? '🌅 NXT 프리마켓(08:00~08:50) 실시간 시세 반영 · ETF·ETN 제외 · 거래대금·공시/뉴스·수급·위험 필터를 통과한 상위 10개 개별 종목입니다.'
        : 'ETF·ETN 제외 · 거래대금·공시/뉴스·수급·위험 필터를 통과한 상위 10개 개별 종목입니다.',
    topCandidates,
    tradingValueTop: rankings.tradingValueTop.slice(0, 15),
    fallingTop: rankings.falling.slice(0, 10),
    coreThemes,
    rawThemesTop: rawThemes.slice(0, 15),
    marketNews: marketNews.slice(0, 15),
    kindDisclosures: kindDisclosures.slice(0, 20),
    dartDisclosures: dartRes,
    krxPortal: krxPortal ? {
      ok: krxPortal.ok,
      asOf: krxPortal.asOf,
      sourceUrl: krxPortal.sourceUrl,
      marketNotices: (krxPortal.marketNotices || []).slice(0, 10),
      pressReleases: (krxPortal.pressReleases || []).slice(0, 10),
      regulationNotices: (krxPortal.regulationNotices || []).slice(0, 8),
      listingDisclosures: (krxPortal.listing?.disclosures || []).slice(0, 10),
      briefs: (krxPortal.briefs || []).slice(0, 8)
    } : null
  };
}

// ---------- ENGINE 3: Single-Stock Deep Analyzer (Fact / Analysis / Forecast + 3 Scenarios + YoY/QoQ + Foreign/Contracts) ----------
export async function runDeepStockEngine(code) {
  const [full, quarterly] = await Promise.all([
    fetchStockFullData(code),
    fetchStockQuarterlyFinancials(code).catch(() => ({ available: false, reason: '분기 실적 조회 실패' }))
  ]);
  const { basic, integration, candles, daumQuote, daumInvestor, news, disclosures, links } = full;

  if (!basic || !basic.itemCode) {
    throw new Error(`종목코드 ${code} 정보를 찾을 수 없습니다.`);
  }

  const resolvedQuote = resolveOverMarketQuote(basic);
  const price = resolvedQuote.price;
  const change = resolvedQuote.change;
  const changeRate = resolvedQuote.changeRate;
  const tech = computeTechnicals(candles);

  // Extract totalInfos map from Naver integration
  const infoMap = {};
  for (const row of (integration?.totalInfos || [])) {
    infoMap[row.code] = row.value;
  }

  const stockMeta = {
    code: basic.itemCode,
    name: basic.stockName,
    market: basic.stockExchangeName || (basic.sosok === '0' ? 'KOSPI' : 'KOSDAQ'),
    price,
    priceText: resolvedQuote.priceText,
    change,
    changeRate,
    regularPrice: resolvedQuote.regularPrice,
    regularPriceText: resolvedQuote.regularPriceText,
    regularChange: resolvedQuote.regularChange,
    regularChangeRate: resolvedQuote.regularChangeRate,
    isOverMarketApplied: resolvedQuote.isOverMarketApplied,
    overMarketSession: resolvedQuote.overMarketSession,
    overMarketLabel: resolvedQuote.overMarketLabel,
    direction: resolvedQuote.direction,
    marketStatus: resolvedQuote.isOverMarketApplied ? `NXT_${resolvedQuote.overMarketSession || 'OPEN'}` : basic.marketStatus,
    delayTimeName: resolvedQuote.isOverMarketApplied
      ? `${resolvedQuote.overMarketLabel} 실시간`
      : (basic.delayTimeName || (basic.delayTime === 0 ? '실시간 (증권사 시세 기준)' : `${basic.delayTime}분 지연`)),
    timestamp: resolvedQuote.isOverMarketApplied ? (resolvedQuote.overMarketTime || basic.localTradedAt) : basic.localTradedAt,
    tradeStop: basic.tradeStopType?.name !== 'TRADING',
    tradeStopText: basic.tradeStopType?.text || '',
    overMarket: basic.overMarketPriceInfo || null,
    sector: daumQuote?.wicsSectorName || '미분류',
    companySummary: daumQuote?.companySummary || integration?.description || '기업 개요 데이터 없음',
    marketCap: daumQuote?.marketCap || null,
    marketCapText: infoMap.marketValue || (daumQuote?.marketCap ? `${Math.round(daumQuote.marketCap / 1e8).toLocaleString()}억원` : '데이터 없음'),
    volumeText: infoMap.accumulatedTradingVolume || daumQuote?.accTradeVolume?.toLocaleString() || '데이터 없음',
    tradingValueText: infoMap.accumulatedTradingValue || (daumQuote?.accTradePrice ? `${Math.round(daumQuote.accTradePrice / 1e8).toLocaleString()}억원` : '데이터 없음'),
    high52w: daumQuote?.high52wPrice || null,
    high52wDate: daumQuote?.high52wDate || null,
    low52w: daumQuote?.low52wPrice || null,
    low52wDate: daumQuote?.low52wDate || null,
    financials: {
      sales: daumQuote?.sales || null,
      operatingProfit: daumQuote?.operatingProfit || null,
      netIncome: daumQuote?.netIncome || null,
      debtRatio: daumQuote?.debtRatio || null,
      per: daumQuote?.per || parseNum(infoMap.per),
      pbr: daumQuote?.pbr || parseNum(infoMap.pbr),
      eps: daumQuote?.eps || parseNum(infoMap.eps),
      foreignRatio: daumQuote?.foreignRatio ? Number((daumQuote.foreignRatio * 100).toFixed(2)) : parseNum(infoMap.foreignRate)
    },
    consensus: integration?.consensusInfo ? {
      targetPrice: parseNum(integration.consensusInfo.priceTargetMean),
      recommMean: parseNum(integration.consensusInfo.recommMean),
      date: integration.consensusInfo.createDate
    } : null,
    peers: (integration?.industryCompareInfo || []).slice(0, 5).map((p) => ({
      code: p.itemCode,
      name: p.stockName,
      price: p.closePrice,
      changeRate: parseNum(p.fluctuationsRatio),
      marketCap: p.marketValue
    })),
    researches: (integration?.researches || []).slice(0, 5).map((r) => ({
      title: r.tit,
      broker: r.bnm,
      date: r.wdt,
      id: r.id
    })),
    links
  };

  // Investor Supply/Demand (5D & 20D cumulative + daily breakdown)
  const naverDeals = (integration?.dealTrendInfos || []).slice(0, 10).map((d) => ({
    date: d.bizdate ? `${d.bizdate.slice(0, 4)}-${d.bizdate.slice(4, 6)}-${d.bizdate.slice(6, 8)}` : '',
    closePrice: parseNum(d.closePrice),
    foreign: parseNum(d.foreignerPureBuyQuant) || 0,
    institution: parseNum(d.organPureBuyQuant) || 0,
    individual: parseNum(d.individualPureBuyQuant) || 0,
    foreignRatio: d.foreignerHoldRatio
  }));

  const daum20 = (daumInvestor || []).slice(0, 20);
  const sum = (arr, fn) => arr.reduce((a, b) => a + (fn(b) || 0), 0);
  const flowSummary = {
    asOf: naverDeals[0]?.date || daum20[0]?.date?.slice(0, 10) || '데이터 없음',
    method: '일별 순매수 수량(주) 집계 — 네이버 증권·다음 금융(KRX) 교차 확인',
    latest: naverDeals[0] || (daum20[0] ? {
      date: daum20[0].date?.slice(0, 10),
      foreign: daum20[0].foreignStraightPurchaseVolume,
      institution: daum20[0].institutionStraightPurchaseVolume,
      individual: null
    } : null),
    cum5d: {
      foreign: daum20.length ? sum(daum20.slice(0, 5), (x) => x.foreignStraightPurchaseVolume) : sum(naverDeals.slice(0, 5), (x) => x.foreign),
      institution: daum20.length ? sum(daum20.slice(0, 5), (x) => x.institutionStraightPurchaseVolume) : sum(naverDeals.slice(0, 5), (x) => x.institution),
      individual: naverDeals.length ? sum(naverDeals.slice(0, 5), (x) => x.individual) : null
    },
    cum20d: {
      foreign: daum20.length ? sum(daum20, (x) => x.foreignStraightPurchaseVolume) : null,
      institution: daum20.length ? sum(daum20, (x) => x.institutionStraightPurchaseVolume) : null,
      individual: null
    },
    daily: naverDeals.length ? naverDeals : daum20.slice(0, 10).map((d) => ({
      date: d.date?.slice(0, 10),
      closePrice: d.tradePrice,
      foreign: d.foreignStraightPurchaseVolume || 0,
      institution: d.institutionStraightPurchaseVolume || 0,
      individual: null
    }))
  };

  // Catalyst & Risk Assessment
  const catalyst = analyzeCatalystsAndRisks(stockMeta, news, disclosures, daumQuote, integration);

  // Export Sector Linkage + Foreign Buying Reason + Growth Potential + Upcoming Contracts/Issues
  const exportSector = findExportSectorForStock(stockMeta.code, stockMeta.name, stockMeta.sector);
  const deepGrowth = analyzeForeignBuyAndGrowth({
    code: stockMeta.code,
    name: stockMeta.name,
    price,
    changeRate,
    full,
    quarterly,
    exportSector
  });

  // Upside Potential 3 Scenarios (STRICT: only numeric targets when backed by actual technical/consensus/range data!)
  const scenarios = buildGroundedScenarios(stockMeta, tech, catalyst, flowSummary);

  // Strictly separated [확인된 사실] / [분석] / [전망]
  const facts = [
    stockMeta.isOverMarketApplied
      ? `[${stockMeta.overMarketLabel} 실시간] 현재가 ${stockMeta.priceText}원 (전일 대비 ${change > 0 ? '+' : ''}${change?.toLocaleString() || 0}원, ${changeRate > 0 ? '+' : ''}${changeRate ?? 0}%) · KRX 기준가 ${stockMeta.regularPriceText}원 — 기준 시각: ${stockMeta.timestamp || '확인 불가'}`
      : `현재가 ${stockMeta.priceText}원 (전일 대비 ${change > 0 ? '+' : ''}${change?.toLocaleString() || 0}원, ${changeRate > 0 ? '+' : ''}${changeRate ?? 0}%) — 기준 시각: ${stockMeta.timestamp || '확인 불가'} (${stockMeta.delayTimeName})`,
    `시장/업종: ${stockMeta.market} · ${stockMeta.sector} · 시가총액 ${stockMeta.marketCapText} · 거래대금 ${stockMeta.tradingValueText}`,
    stockMeta.high52w ? `52주 최고가 ${stockMeta.high52w.toLocaleString()}원 (${stockMeta.high52wDate || '-'}) / 52주 최저가 ${stockMeta.low52w?.toLocaleString() || '-'}원 (${stockMeta.low52wDate || '-'})` : '52주 고저 데이터 없음',
    stockMeta.financials.sales
      ? `재무 현황(다음 금융 기준): 매출액 ${formatKrwAmount(stockMeta.financials.sales)}, 영업이익 ${formatKrwAmount(stockMeta.financials.operatingProfit)}, PER ${stockMeta.financials.per ?? '-'}배, PBR ${stockMeta.financials.pbr ?? '-'}배, 외국인 지분율 ${stockMeta.financials.foreignRatio ?? '-'}%`
      : `밸류에이션: PER ${stockMeta.financials.per ?? '데이터 없음'}배, PBR ${stockMeta.financials.pbr ?? '데이터 없음'}배, 외국인 지분율 ${stockMeta.financials.foreignRatio ?? '데이터 없음'}%`,
    catalyst.recentDisclosures.length
      ? `최근 공시(${catalyst.recentDisclosures[0].datetime}): ${catalyst.recentDisclosures[0].title}`
      : '최근 14일 이내 주요 공시 없음',
    flowSummary.latest
      ? `최근 거래일(${flowSummary.asOf}) 수급: 외국인 ${formatSigned(flowSummary.latest.foreign)}주, 기관 ${formatSigned(flowSummary.latest.institution)}주${flowSummary.latest.individual !== null ? `, 개인 ${formatSigned(flowSummary.latest.individual)}주` : ''}`
      : '투자자별 수급 데이터 없음'
  ];

  const analysis = [];
  analysis.push(`재료 검증 등급: ${catalyst.gradeDesc}`);
  if (tech.available) {
    analysis.push(`이동평균선 배열: ${tech.alignment} (5일 ${tech.ma.ma5?.toLocaleString() || '-'} / 20일 ${tech.ma.ma20?.toLocaleString() || '-'} / 60일 ${tech.ma.ma60?.toLocaleString() || '-'}원)`);
    analysis.push(`거래량 성격: ${tech.volume.quality} (최근 20일 평균 ${tech.volume.avg20?.toLocaleString() || '-'}주)`);
    analysis.push(`보조지표 종합: RSI(14) ${tech.rsi14 ?? '-'} (${tech.rsiState}), MACD ${tech.macd.state}, 볼린저밴드 ${tech.bb.state}, 일목균형표 ${tech.ichimoku.position}`);
    if (tech.heavyZones.length) {
      const z = tech.heavyZones[0];
      analysis.push(`최근 60일 최대 매물대: ${z.low.toLocaleString()}원 ~ ${z.high.toLocaleString()}원 (거래 비중 ${z.sharePct}%)`);
    }
  } else {
    analysis.push('일봉 데이터 부족으로 기술적 분석 유보');
  }
  if (flowSummary.cum5d.foreign !== null || flowSummary.cum5d.institution !== null) {
    const f5 = flowSummary.cum5d.foreign || 0;
    const i5 = flowSummary.cum5d.institution || 0;
    const flowVerdict = (f5 > 0 && i5 > 0) ? '외국인·기관 5일 동반 매집 (수급 양호)'
      : (f5 < 0 && i5 < 0) ? '외국인·기관 5일 동반 순매도 (수급 약세 주의)'
      : '외국인·기관 수급 엇갈림 (혼조)';
    analysis.push(`5거래일 누적 수급: 외국인 ${formatSigned(f5)}주, 기관 ${formatSigned(i5)}주 → ${flowVerdict}`);
  }
  if (stockMeta.peers.length) {
    const upPeers = stockMeta.peers.filter((p) => (p.changeRate || 0) > 0).length;
    analysis.push(`동일 업종 유사 기업 ${stockMeta.peers.length}개 중 ${upPeers}개 상승 — 업종 동반성 참고`);
  }
  if (catalyst.warnings.length) {
    analysis.push(`위험 경고: ${catalyst.warnings.join(' | ')}`);
  }

  const forecast = [];
  if (scenarios.supported) {
    forecast.push(`[보수적 시나리오] ${scenarios.conservative.rangeText} (${scenarios.conservative.pctText}) — 조건: ${scenarios.conservative.condition}`);
    forecast.push(`[중립적 시나리오] ${scenarios.neutral.rangeText} (${scenarios.neutral.pctText}) — 조건: ${scenarios.neutral.condition}`);
    forecast.push(`[긍정적 시나리오] ${scenarios.bullish.rangeText} (${scenarios.bullish.pctText}) — 조건: ${scenarios.bullish.condition}`);
    forecast.push(`핵심 가격 관리: 1차 지지 ${tech.levels.support1.toLocaleString()}원 / 1차 저항 ${tech.levels.resistance1.toLocaleString()}원 / 손절·위험관리 참고선 ${tech.levels.stopLossRef.toLocaleString()}원`);
  } else {
    forecast.push('데이터 또는 검증 근거 부족으로 목표가/상승률 수치 전망을 유보합니다. (확인된 사실 기반 추가 모니터링 필요)');
  }
  if (changeRate !== null && changeRate >= 15) {
    forecast.push('주의: 당일 급등으로 재료 선반영 및 익일 차익실현 변동성이 크므로 추격매수 위험을 반드시 고려해야 합니다.');
  }

  return {
    asOf: new Date().toISOString(),
    meta: stockMeta,
    catalyst,
    technicals: tech,
    flow: flowSummary,
    scenarios,
    quarterly,
    exportSector: exportSector ? { id: exportSector.id, name: exportSector.name, sitc: exportSector.sitc, exportShareHint: exportSector.exportShareHint } : null,
    deepGrowth,
    sections: {
      facts,
      analysis,
      forecast
    },
    news,
    disclosures
  };
}

function buildGroundedScenarios(meta, tech, catalyst, flow) {
  if (!tech.available || !meta.price) {
    return {
      supported: false,
      reason: '일봉/가격 데이터 부족으로 상승 여력 수치 산출 유보'
    };
  }
  const p = meta.price;
  const pct = (target) => {
    const v = Number((((target - p) / p) * 100).toFixed(1));
    return `${v >= 0 ? '+' : ''}${v}%`;
  };

  // Grounded anchor prices from actual market data: Support1, Resistance1, Resistance2, 60D High, 52W High, Consensus Target
  const s1 = tech.levels.support1;
  const r1 = tech.levels.resistance1;
  const r2 = tech.levels.resistance2;
  const high52 = meta.high52w && meta.high52w > p ? meta.high52w : null;
  const cons = meta.consensus?.targetPrice && meta.consensus.targetPrice > p ? meta.consensus.targetPrice : null;

  // Conservative: pullback/consolidation between Support1 and Current/R1 midpoint
  const consLow = s1;
  const consHigh = Math.round((p + r1) / 2);

  // Neutral: R1 ~ R2 (or Consensus if between R1 and R2)
  const neutLow = r1;
  const neutHigh = Math.max(r2, Math.round(r1 * 1.04));

  // Bullish: only anchored to actual 52W High, Consensus, or R2 + 1.5*ATR
  const bullAnchor = [high52, cons, Math.round(r2 + (tech.atr14 || p * 0.04) * 1.5)]
    .filter((v) => v && v > neutHigh)
    .sort((a, b) => a - b)[0] || Math.round(neutHigh * 1.08);

  const bullBasis = bullAnchor === cons ? '증권사 컨센서스 목표가 기준'
    : bullAnchor === high52 ? '52주 최고가(전고점) 기준'
    : '2차 저항선 + 14일 변동성(ATR 1.5배) 기준';

  // If severe warning or D grade, explicitly caution that upside projection is speculative
  const cautionNote = catalyst.grade === 'D'
    ? '주의: 확인된 공식 상승 재료가 없거나 고위험 경고 종목이므로 아래 기술적 가격대는 참고용이며 매수 근거로 사용할 수 없습니다.'
    : `계산 근거: 실제 일봉 매물대·이동평균선·전고점·ATR(14)${cons ? ` 및 증권사 컨센서스(${cons.toLocaleString()}원)` : ''} 기반 산출`;

  return {
    supported: true,
    currentPrice: p,
    basisNote: cautionNote,
    conservative: {
      title: '보수적 시나리오',
      subtitle: '지지선 방어 · 숨고르기',
      basisLabel: '1차 지지 ~ 단기 중간값',
      low: consLow,
      high: consHigh,
      rangeText: `${consLow.toLocaleString()}원 ~ ${consHigh.toLocaleString()}원`,
      pctText: `${pct(consLow)} ~ ${pct(consHigh)}`,
      condition: `단기 차익실현 출회 시 1차 지지선(${s1.toLocaleString()}원) 방어 및 거래량 유지 조건`,
      checkpoints: [
        `1차 지지선 ${s1.toLocaleString()}원 (${pct(s1)}) 종가 방어 여부`,
        '조정 구간에서 투매 없이 거래량 안정 유지'
      ],
      action: `손절 참고선(${tech.levels.stopLossRef.toLocaleString()}원) 이탈 시 비중 축소 · 지지 확인 후 분할 접근`
    },
    neutral: {
      title: '중립적 시나리오',
      subtitle: '1차 저항 돌파 · 추세 이어가기',
      basisLabel: '1차 저항 ~ 2차 저항 구간',
      low: neutLow,
      high: neutHigh,
      rangeText: `${neutLow.toLocaleString()}원 ~ ${neutHigh.toLocaleString()}원`,
      pctText: `${pct(neutLow)} ~ ${pct(neutHigh)}`,
      condition: `20일 평균 대비 1.5배 이상 거래량 동반 + 1차 저항선(${r1.toLocaleString()}원) 안착 조건`,
      checkpoints: [
        `1차 저항선 ${r1.toLocaleString()}원 (${pct(r1)}) 돌파 및 안착`,
        '20일 평균 대비 1.5배 이상 거래량 유입 동반'
      ],
      action: `1차 저항 안착 확인 후 추세 대응 · 2차 저항(${r2.toLocaleString()}원) 부근 일부 분할 대응`
    },
    bullish: {
      title: '긍정적 시나리오',
      subtitle: '수급 확산 · 상단 목표 확장',
      basisLabel: bullBasis,
      low: neutHigh,
      high: bullAnchor,
      rangeText: `${neutHigh.toLocaleString()}원 ~ ${bullAnchor.toLocaleString()}원`,
      pctText: `${pct(neutHigh)} ~ ${pct(bullAnchor)}`,
      condition: `${bullBasis} — 외국인·기관 순매수 지속 및 추가 실적/수주 확인 조건`,
      checkpoints: [
        `2차 저항선 ${r2.toLocaleString()}원 (${pct(r2)}) 상향 돌파`,
        '외국인·기관 동반 순매수 지속 및 실적/수주 모멘텀 확인'
      ],
      action: `상단 목표(${bullAnchor.toLocaleString()}원) 접근 또는 RSI 과매수 구간 분할 차익 실현`
    },
    riskLevels: {
      currentPrice: p,
      support1: s1,
      support1Pct: pct(s1),
      support2: tech.levels.support2,
      support2Pct: pct(tech.levels.support2),
      resistance1: r1,
      resistance1Pct: pct(r1),
      resistance2: r2,
      resistance2Pct: pct(r2),
      stopLossRef: tech.levels.stopLossRef,
      stopLossPct: pct(tech.levels.stopLossRef)
    }
  };
}

// ---------- FULL DAILY REPORT GENERATOR (Section 11 Format [1] ~ [7]) ----------
export async function generateDailyReport(slotLabel = '수동 실행') {
  const [globalData, surge20Data, preMarketData] = await Promise.all([
    runGlobalEngine(),
    runSurge20Engine(),
    runPreMarketAndThemesEngine()
  ]);

  // Select up to 5 final watchlist stocks (strictly individual stocks, ETF/ETN excluded, A/B grade or top verified candidates without severe warnings)
  const finalWatchlist = preMarketData.topCandidates
    .filter((c) => !isEtfOrEtn(c) && (c.grade === 'A' || c.grade === 'B' || (c.grade === 'C' && c.flow.foreign1d > 0 && c.flow.inst1d > 0)))
    .slice(0, 5)
    .map((c) => ({
      code: c.code,
      name: c.name,
      market: c.market,
      sector: c.sector,
      price: c.price,
      priceText: c.priceText,
      changeRate: c.changeRate,
      grade: c.grade,
      reason: c.basis,
      material: c.keyIssue,
      materialUrl: c.issueUrl,
      technicalPosition: `${c.alignment} · RSI ${c.rsi14 ?? '-'} · 거래량 ${c.volRatio ?? '-'}배`,
      scenario: c.scenarioHint,
      supportPrice: c.supportPrice,
      resistancePrice: c.resistancePrice,
      stopLossPrice: c.stopLossPrice,
      judgment: c.changeRate >= 15
        ? '추격매수 자제 — 눌림목 지지 확인 후 대응'
        : c.grade === 'A'
        ? '근거 양호 — 장 초반 거래량·지지선 확인 후 관심'
        : '재료 지속성 및 외국인·기관 수급 추가 확인 필요',
      links: c.links
    }));

  // [7] Up to 5 Must-Check Items Today
  const topTheme = preMarketData.coreThemes[0];
  const topValStock = preMarketData.tradingValueTop[0];
  const mustCheck = [
    topTheme ? `시장 주도 테마: ${topTheme.name} (평균 ${topTheme.avgChangeRate > 0 ? '+' : ''}${topTheme.avgChangeRate ?? 0}%) 중심 수혜주와 단순 테마주 구분` : '장 초반 주도 업종 거래대금 집중 여부 확인',
    topValStock ? `거래대금 최상위 종목: ${topValStock.name}(${topValStock.tradingValueText}, ${topValStock.changeRate > 0 ? '+' : ''}${topValStock.changeRate}%) 수급 지속성 점검` : '코스피·코스닥 거래대금 상위 수급 점검',
    `20% 이상 급등주 ${surge20Data.summary.totalCount}건 중 D등급(원인 미확인/고위험) ${surge20Data.summary.gradeCounts.D}건 — 추격매수 및 익일 갭락 주의`,
    `해외 핵심 변수: ${globalData.outlook.positives[0]} / 리스크: ${globalData.outlook.negatives[0]}`,
    `실시간 시세 안내: 정확한 호가·상한가 잔량 및 체결은 증권사 HTS/MTS 및 DART·KIND 원문으로 최종 검증`
  ];

  const generatedAt = new Date().toISOString();
  const report = {
    id: `report_${Date.now()}`,
    slotLabel,
    generatedAt,
    generatedAtKst: new Date(generatedAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' }),
    sources: Object.values(sourceHealth),
    section1_global: globalData.globalItems,
    domesticIndices: globalData.domesticIndices,
    krxPortal: globalData.krxPortal || null,
    section2_outlook: globalData.outlook,
    section3_preMarketTop10: preMarketData.topCandidates,
    section3_note: preMarketData.candidatesNote,
    section4_surge20: surge20Data,
    section5_coreIssues: {
      themes: preMarketData.coreThemes.slice(0, 6),
      news: preMarketData.marketNews.slice(0, 8),
      kindDisclosures: preMarketData.kindDisclosures.slice(0, 10),
      krxMarketNotices: (globalData.krxPortal?.marketNotices || []).slice(0, 6),
      krxPressReleases: (globalData.krxPortal?.pressReleases || []).slice(0, 6)
    },
    section6_finalWatchlist: finalWatchlist,
    section7_mustCheck: mustCheck
  };

  report.markdown = formatReportMarkdown(report);
  return report;
}

function formatReportMarkdown(r) {
  const lines = [];
  lines.push(`# K-STOCK MASTER DAILY REPORT (${r.slotLabel})`);
  lines.push(`- 작성 기준 시각(KST): ${r.generatedAtKst}`);
  lines.push(`- 원칙 안내: 본 보고서는 [확인된 사실]과 [분석]/[전망]을 구분한 객관적 투자 참고자료입니다. **특정 종목 추천이 아니며, 모든 투자 판단과 책임은 본인에게 있습니다.**\n`);

  lines.push(`## [1] 오늘의 글로벌 시장`);
  for (const g of r.section1_global) {
    const val = g.price !== null ? `${g.price.toLocaleString()} ${g.unit}` : '데이터 없음';
    const chg = g.changeRate !== null ? `${g.changeRate > 0 ? '+' : ''}${g.changeRate}%` : '-';
    lines.push(`- **${g.name}**: ${val} (${chg}) | ${g.impact} ([출처](${g.sourceUrl}))`);
  }

  lines.push(`\n## [2] 오늘 국내 증시 전망`);
  lines.push(`- **긍정 요인**: ${r.section2_outlook.positives.join(' / ')}`);
  lines.push(`- **부정 요인**: ${r.section2_outlook.negatives.join(' / ')}`);
  lines.push(`- **강세 예상 업종**: ${r.section2_outlook.bullishSectors.join(', ')}`);
  lines.push(`- **약세 주의 업종**: ${r.section2_outlook.cautiousSectors.join(', ')}`);

  lines.push(`\n## [3] 장전·장중 급등 후보 (근거 검증)`);
  lines.push(`> ${r.section3_note}`);
  if (r.section3_preMarketTop10.length === 0) {
    lines.push(`- 현재 엄격한 근거 기준을 충족하는 후보 종목이 없습니다.`);
  } else {
    lines.push(`| 순위 | 종목명 | 현재가 | 등락률 | 거래대금 | 핵심 이슈 | 상승 근거 | 예상 시나리오 | 위험요인 | 등급 |`);
    lines.push(`|---|---|---|---|---|---|---|---|---|---|`);
    for (const c of r.section3_preMarketTop10) {
      lines.push(`| ${c.rank} | ${c.name}(${c.code}) | ${c.priceText}원 | ${c.changeRate}% | ${c.tradingValueText} | ${c.keyIssue.replace(/\|/g, '/').slice(0, 42)} | ${c.basis.replace(/\|/g, '/')} | ${c.scenarioHint} | ${c.riskSummary.replace(/\|/g, '/').slice(0, 40)} | ${c.grade} |`);
    }
  }

  lines.push(`\n## [4] 전일/당일 20% 이상 급등 종목 분석 (총 ${r.section4_surge20.summary.totalCount}종목)`);
  if (r.section4_surge20.stocks.length === 0) {
    lines.push(`- 20% 이상 급등 종목 없음`);
  } else {
    lines.push(`| 종목명 | 등락률 | 거래대금 | 등급 | 상승 원인 | 위험요인 |`);
    lines.push(`|---|---|---|---|---|---|`);
    for (const s of r.section4_surge20.stocks) {
      lines.push(`| ${s.name}(${s.code}) | +${s.changeRate}% | ${s.tradingValueText} | ${s.grade} | ${s.cause.replace(/\|/g, '/').slice(0, 50)} | ${(s.dropRisks[0] || '').replace(/\|/g, '/')} |`);
    }
  }

  lines.push(`\n## [5] 오늘의 핵심 이슈 및 주요 테마`);
  for (const t of r.section5_coreIssues.themes) {
    lines.push(`- **${t.name}**: 평균 ${t.avgChangeRate !== null ? `${t.avgChangeRate > 0 ? '+' : ''}${t.avgChangeRate}%` : '데이터 없음'}${t.leadTheme ? ` (주도: ${t.leadTheme.name} ${t.leadTheme.changeRate}%)` : ''}`);
  }
  if (r.krxPortal?.ok) {
    lines.push(`\n### 한국거래소(KRX) 공식 현황 ([원문](${r.krxPortal.sourceUrl}))`);
    if (r.krxPortal.indices?.length) {
      lines.push(`- **KRX 공식 지수**: ${r.krxPortal.indices.map((idx) => `${idx.name} ${idx.priceText}(${idx.changeRate !== null ? `${idx.changeRate > 0 ? '+' : ''}${idx.changeRate}%` : '-'})`).join(' · ')}`);
    }
    const cc = r.krxPortal.listing?.companyCounts;
    const mc = r.krxPortal.listing?.marketCapTrillion;
    if (cc?.total || mc?.total) {
      lines.push(`- **상장 현황**: 총 ${cc?.total?.toLocaleString() || '-'}사 (코스피 ${cc?.kospi || '-'} · 코스닥 ${cc?.kosdaq || '-'} · 코넥스 ${cc?.konex || '-'}) / 총 시가총액 ${mc?.total?.toLocaleString() || '-'}조원`);
    }
    const stkRows = r.krxPortal.investorFlow?.markets?.STK?.rows || [];
    if (stkRows.length) {
      const dt = r.krxPortal.investorFlow?.baseDate ? `${r.krxPortal.investorFlow.baseDate} 기준` : '직전영업일';
      lines.push(`- **코스피 투자자별 순매수 (${dt}, 억원)**: ${stkRows.map((x) => `${x.investor} ${x.net > 0 ? '+' : ''}${x.net.toLocaleString()}`).join(' · ')}`);
    }
    for (const n of (r.section5_coreIssues.krxPressReleases || []).slice(0, 3)) {
      lines.push(`- [KRX 보도자료] (${n.date}) [${n.title}](${n.url})`);
    }
  }

  lines.push(`\n## [6] 오늘의 최종 관심 종목 (최대 5종목)`);
  if (r.section6_finalWatchlist.length === 0) {
    lines.push(`- 근거와 수급 기준을 동시 충족하는 최종 관심 종목이 없습니다. (좋은 종목이 없으면 없다고 보고 원칙)`);
  } else {
    for (const w of r.section6_finalWatchlist) {
      lines.push(`### ${w.name} (${w.code} · ${w.market} · ${w.grade}등급)`);
      lines.push(`- 현재 주가: ${w.priceText}원 (${w.changeRate > 0 ? '+' : ''}${w.changeRate}%)`);
      lines.push(`- 선정 이유: ${w.reason}`);
      lines.push(`- 주요 재료: ${w.material}`);
      lines.push(`- 기술적 위치: ${w.technicalPosition}`);
      lines.push(`- 상승 시나리오: ${w.scenario}`);
      lines.push(`- 핵심 가격: 지지 ${w.supportPrice?.toLocaleString() || '-'}원 / 저항 ${w.resistancePrice?.toLocaleString() || '-'}원 / 손절·위험관리 ${w.stopLossPrice?.toLocaleString() || '-'}원`);
      lines.push(`- 투자 판단: ${w.judgment}`);
      lines.push(`- 원문 확인: [네이버 증권](${w.links.naver}) · [다음 금융](${w.links.daum})`);
    }
  }

  lines.push(`\n## [7] 오늘 반드시 확인해야 할 사항`);
  r.section7_mustCheck.forEach((m, idx) => lines.push(`${idx + 1}. ${m}`));

  return lines.join('\n');
}

function formatKrwAmount(won) {
  if (!won || !Number.isFinite(won)) return '데이터 없음';
  const abs = Math.abs(won);
  const sign = won < 0 ? '-' : '';
  if (abs >= 1e12) return `${sign}${(abs / 1e12).toFixed(2)}조원`;
  if (abs >= 1e8) return `${sign}${Math.round(abs / 1e8).toLocaleString()}억원`;
  return `${sign}${won.toLocaleString()}원`;
}

function formatSigned(n) {
  if (n === null || n === undefined) return '데이터 없음';
  return `${n > 0 ? '+' : ''}${Number(n).toLocaleString()}`;
}
