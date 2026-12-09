// K-STOCK MASTER — Engine 4 (KOSIS·MODS Export & YoY/QoQ Growth) & Engine 5 (Foreign Net-Buy Deep Analysis)
// Strictly separates [확인된 사실] / [분석] / [전망] and never fabricates causes, contracts, or numbers.

import {
  fetchDomesticRankings,
  fetchForeignNetBuyRankings,
  fetchKosisTradeAndMacro,
  fetchModsPortalData,
  fetchStockFullData,
  fetchStockQuarterlyFinancials,
  fetchThemes,
  isEtfOrEtn,
  parseNum
} from './fetchers.js';
import { computeTechnicals } from './technicals.js';

// ---------- Korea 10 Core Export Sectors (Mapped to KOSIS SITC + MODS Industrial Activity + Representative KRX Stocks) ----------
export const EXPORT_SECTORS_10 = [
  {
    id: 'semi',
    name: '반도체 · HBM · AI메모리',
    sitc: 'SITC 776 (반도체·전자집적회로)',
    exportShareHint: '한국 최대 수출 품목 (수출 비중 1위)',
    modsKeywords: ['반도체', '전자부품', '컴퓨터'],
    themeKeywords: ['반도체', 'HBM', 'CXL', '유리기판'],
    wicsKeywords: ['반도체', '전자장비', 'IT'],
    stocks: [
      { code: '005930', name: '삼성전자' },
      { code: '000660', name: 'SK하이닉스' },
      { code: '042700', name: '한미반도체' },
      { code: '058470', name: '리노공업' },
      { code: '007660', name: '이수페타시스' }
    ]
  },
  {
    id: 'power',
    name: '전력기기 · 변압기 · 전선',
    sitc: 'SITC 771·773 (변압기·배전·전력케이블)',
    exportShareHint: '북미 AI 데이터센터·노후 전력망 교체 수출 호조',
    modsKeywords: ['전기장비', '전력', '기계류'],
    themeKeywords: ['전력설비', '전선', '변압기', '전력'],
    wicsKeywords: ['전기장비', '전기제품'],
    stocks: [
      { code: '267260', name: 'HD현대일렉트릭' },
      { code: '298040', name: '효성중공업' },
      { code: '010120', name: 'LS ELECTRIC' },
      { code: '062040', name: '산일전기' },
      { code: '001440', name: '대한전선' }
    ]
  },
  {
    id: 'ship',
    name: '조선 · 해양 · 친환경 선박',
    sitc: 'SITC 793 (선박·해양구조물)',
    exportShareHint: '고선가 LNG·친환경 선박 인도 본격화',
    modsKeywords: ['기타운송장비', '선박', '조선', '운송장비'],
    themeKeywords: ['조선', '조선기자재', 'LNG'],
    wicsKeywords: ['조선'],
    stocks: [
      { code: '009540', name: 'HD한국조선해양' },
      { code: '329180', name: 'HD현대중공업' },
      { code: '042660', name: '한화오션' },
      { code: '010140', name: '삼성중공업' },
      { code: '071970', name: 'HD현대마린엔진' }
    ]
  },
  {
    id: 'defense',
    name: '방산 · 우주항공 · 유도무기',
    sitc: 'SITC 891·792 (방위산업·항공우주)',
    exportShareHint: '유럽·중동 대규모 방산 직수출 및 납품 확대',
    modsKeywords: ['무기', '항공', '우주', '운송장비'],
    themeKeywords: ['방위산업', '방산', '우주항공'],
    wicsKeywords: ['우주항공', '국방'],
    stocks: [
      { code: '012450', name: '한화에어로스페이스' },
      { code: '064350', name: '현대로템' },
      { code: '079550', name: 'LIG넥스원' },
      { code: '047810', name: '한국항공우주' },
      { code: '272210', name: '한화시스템' }
    ]
  },
  {
    id: 'bio',
    name: '바이오헬스 · 의약품 · 의료기기',
    sitc: 'SITC 54·872 (의약품·바이오시밀러·의료기기)',
    exportShareHint: 'CDMO 수주·바이오시밀러·미용의료기기 글로벌 수출',
    modsKeywords: ['의약품', '의료', '바이오'],
    themeKeywords: ['바이오', '제약', '의료기기', '미용기기'],
    wicsKeywords: ['제약', '생물공학', '건강관리장비'],
    stocks: [
      { code: '207940', name: '삼성바이오로직스' },
      { code: '068270', name: '셀트리온' },
      { code: '196170', name: '알테오젠' },
      { code: '000100', name: '유한양행' },
      { code: '214150', name: '클래시스' }
    ]
  },
  {
    id: 'auto',
    name: '자동차 · 하이브리드 · 전장부품',
    sitc: 'SITC 78 (승용차·하이브리드·자동차부품)',
    exportShareHint: '북미·유럽 하이브리드 및 SUV 수출 핵심 축',
    modsKeywords: ['자동차', '승용차', '운송장비'],
    themeKeywords: ['자동차', '자동차부품', '하이브리드'],
    wicsKeywords: ['자동차', '자동차부품'],
    stocks: [
      { code: '005380', name: '현대차' },
      { code: '000270', name: '기아' },
      { code: '012330', name: '현대모비스' },
      { code: '204320', name: 'HL만도' }
    ]
  },
  {
    id: 'beauty',
    name: 'K-뷰티 · 화장품 · 뷰티디바이스',
    sitc: 'SITC 553 (화장품·향료·뷰티제품)',
    exportShareHint: '미국·일본·유럽 K-인디뷰티 수출 급성장',
    modsKeywords: ['화장품', '화학제품'],
    themeKeywords: ['화장품', '미용기기'],
    wicsKeywords: ['화장품'],
    stocks: [
      { code: '278470', name: '에이피알' },
      { code: '257720', name: '실리콘투' },
      { code: '090430', name: '아모레퍼시픽' },
      { code: '192820', name: '코스맥스' },
      { code: '161890', name: '한국콜마' }
    ]
  },
  {
    id: 'food',
    name: 'K-푸드 · 라면 · 가공식품',
    sitc: 'SITC 04·09 (라면·조제식료품)',
    exportShareHint: '북미·유럽·동남아 K-푸드 수출 역대 최고 경신',
    modsKeywords: ['음식료품', '식료품'],
    themeKeywords: ['음식료', '식품', '라면'],
    wicsKeywords: ['식품'],
    stocks: [
      { code: '003230', name: '삼양식품' },
      { code: '004370', name: '농심' },
      { code: '271560', name: '오리온' },
      { code: '097950', name: 'CJ제일제당' }
    ]
  },
  {
    id: 'machinery',
    name: '기계 · 원전 · 로봇 · 산업자동화',
    sitc: 'SITC 71·72·74 (발전·원전·일반기계)',
    exportShareHint: '글로벌 설비투자·원전·가스터빈 수출 확대',
    modsKeywords: ['기계장비', '기계류', '금속가공'],
    themeKeywords: ['원자력발전', '기계', '로봇'],
    wicsKeywords: ['기계'],
    stocks: [
      { code: '034020', name: '두산에너빌리티' },
      { code: '277810', name: '레인보우로보틱스' },
      { code: '241560', name: '두산밥캣' }
    ]
  },
  {
    id: 'battery',
    name: '2차전지 · ESS · 배터리 소재',
    sitc: 'SITC 778 (이차전지·ESS·양극재)',
    exportShareHint: '북미 ESS 수주 및 전기차 업황 바닥 통과 주시',
    modsKeywords: ['축전지', '배터리', '이차전지'],
    themeKeywords: ['2차전지', '전고체', '리튬', 'ESS'],
    wicsKeywords: ['전기제품', '화학'],
    stocks: [
      { code: '373220', name: 'LG에너지솔루션' },
      { code: '006400', name: '삼성SDI' },
      { code: '247540', name: '에코프로비엠' },
      { code: '003670', name: '포스코퓨처엠' }
    ]
  }
];

const STOCK_TO_SECTOR_MAP = new Map();
for (const sec of EXPORT_SECTORS_10) {
  for (const st of sec.stocks) {
    STOCK_TO_SECTOR_MAP.set(st.code, sec);
  }
}

export function findExportSectorForStock(code, name = '', wicsSector = '') {
  if (STOCK_TO_SECTOR_MAP.has(code)) return STOCK_TO_SECTOR_MAP.get(code);
  const combined = `${name} ${wicsSector}`;
  for (const sec of EXPORT_SECTORS_10) {
    if (sec.wicsKeywords.some((kw) => combined.includes(kw))) return sec;
    if (sec.themeKeywords.some((kw) => combined.includes(kw))) return sec;
  }
  return null;
}

// ---------- Keyword Classifiers for Contracts, Upcoming Issues & Risks ----------
const CONTRACT_REGEX = /단일판매|공급계약|수주|납품|본계약|장기공급|물량\s?계약|MOU|업무협약|우선협상|입찰|발주|계약\s?체결|계약\s?연장|LOI/;
const UPCOMING_ISSUE_REGEX = /임상|FDA|품목허가|기술이전|라이선스|신제품|양산|증설|신공장|착공|수출\s?확대|관세|국책|정부\s?정책|밸류업|자사주|소각|배당\s?확대|액면분할|M&A|인수|합병|합작|JV|스핀오프|IPO|상장|잠정실적|어닝|실적\s?개선|턴어라운드|목표가\s?상향|엔비디아|테슬라|애플|오픈AI|구글|아마존|MS|글로벌/;
const RISK_REGEX = /유상증자|전환사채|신주인수권부사채|\bCB\b|\bBW\b|감자\s?결정|관리종목|투자경고|투자위험|투자주의|매매거래정지(?!.*해제)|상장폐지|불성실공시|횡령|배임|단기과열/;
const SEVERE_DISCLOSURE_REGEX = /^\[공시\].*(유상증자|전환사채|신주인수권부사채|투자경고|투자위험|관리종목|상장폐지|불성실공시|횡령|배임)/;

// ---------- Extract Upcoming Contracts, Orders, Schedules & Issues ----------
export function extractUpcomingContractsAndIssues(stockName, disclosures = [], news = [], integration = null, quarterly = null) {
  const contracts = [];
  const upcomingIssues = [];
  const schedules = [];
  const riskWarnings = [];
  const seenTitles = new Set();

  const inspectItem = (item, isDisclosure) => {
    const title = String(item.title || '').trim();
    if (!title || seenTitles.has(title)) return;
    seenTitles.add(title);

    if (RISK_REGEX.test(title)) {
      const m = title.match(RISK_REGEX);
      riskWarnings.push(`${isDisclosure ? '[공시] ' : '[뉴스] '}위험 키워드("${m[0]}"): ${title.slice(0, 52)}`);
    }

    if (CONTRACT_REGEX.test(title)) {
      contracts.push({
        type: isDisclosure ? '공식 공시' : '언론 보도',
        title,
        date: item.datetime || '',
        url: item.url || null
      });
    } else if (UPCOMING_ISSUE_REGEX.test(title)) {
      const m = title.match(UPCOMING_ISSUE_REGEX);
      upcomingIssues.push({
        type: isDisclosure ? '공시 이슈' : '예정/모멘텀 이슈',
        keyword: m ? m[0] : '이슈',
        title,
        date: item.datetime || '',
        url: item.url || null
      });
    }
  };

  for (const d of (disclosures || []).slice(0, 12)) inspectItem(d, true);
  for (const n of (news || []).slice(0, 12)) inspectItem(n, false);

  // Official corporate schedules from Naver integration
  if (Array.isArray(integration?.irScheduleInfo) && integration.irScheduleInfo.length) {
    for (const ir of integration.irScheduleInfo.slice(0, 3)) {
      schedules.push(`IR 일정: ${ir.title || ir.contents || '기업설명회'} (${ir.date || ir.startDate || '일정 확인'})`);
    }
  }
  if (integration?.shareholdersMeetingInfo?.date) {
    schedules.push(`주주총회: ${integration.shareholdersMeetingInfo.date} ${integration.shareholdersMeetingInfo.title || ''}`.trim());
  }

  // Next-quarter consensus forecast
  let consensusNote = null;
  if (quarterly?.consensus) {
    const c = quarterly.consensus;
    const revStr = c.revYoY?.pct !== null ? `매출 YoY ${c.revYoY.pct > 0 ? '+' : ''}${c.revYoY.pct}%` : null;
    const opStr = c.opYoY?.turnaround === 'profit'
      ? '영업이익 흑자전환 전망'
      : c.opYoY?.pct !== null
      ? `영업이익 YoY ${c.opYoY.pct > 0 ? '+' : ''}${c.opYoY.pct}%`
      : null;
    const parts = [revStr, opStr].filter(Boolean);
    if (parts.length) {
      consensusNote = `차기 분기(${c.label} 컨센서스): ${parts.join(', ')} 예상`;
    }
  }

  const hasConfirmedContract = contracts.length > 0;
  const hasUpcomingIssue = upcomingIssues.length > 0 || schedules.length > 0 || Boolean(consensusNote);

  let summary = '확인된 향후 확정 계약·공식 일정 없음 (추가 공시 모니터링 필요)';
  if (hasConfirmedContract) {
    summary = `[수주·계약] ${contracts[0].title.slice(0, 62)}`;
  } else if (upcomingIssues.length > 0) {
    summary = `[${upcomingIssues[0].keyword}] ${upcomingIssues[0].title.slice(0, 62)}`;
  } else if (schedules.length > 0) {
    summary = schedules[0];
  } else if (consensusNote) {
    summary = consensusNote;
  }

  return {
    hasConfirmedContract,
    hasUpcomingIssue,
    contracts: contracts.slice(0, 5),
    upcomingIssues: upcomingIssues.slice(0, 5),
    schedules,
    consensusNote,
    riskWarnings: [...new Set(riskWarnings)].slice(0, 4),
    summary
  };
}

// ---------- Evidence-Based Foreign Buying Reason & Growth Potential Analyzer ----------
export function analyzeForeignBuyAndGrowth({
  code,
  name,
  price,
  changeRate,
  full,
  quarterly,
  exportSector = null,
  modsMentionedSectorIds = new Set(),
  kosisExportsYoY = null,
  foreignNetAmountEok = null,
  isDualBuy = false,
  instNetAmountEok = null
}) {
  const dq = full?.daumQuote;
  const integ = full?.integration;
  const tech = computeTechnicals(full?.candles || []);
  const upcoming = extractUpcomingContractsAndIssues(name, full?.disclosures || [], full?.news || [], integ, quarterly);

  const infoMap = {};
  for (const row of (integ?.totalInfos || [])) infoMap[row.code] = row.value;

  const deal0 = integ?.dealTrendInfos?.[0] || null;
  const inv = full?.daumInvestor || [];
  const sum = (arr, fn) => arr.reduce((a, b) => a + (fn(b) || 0), 0);

  const f1 = deal0 ? parseNum(deal0.foreignerPureBuyQuant) : (inv[0]?.foreignStraightPurchaseVolume ?? null);
  const i1 = deal0 ? parseNum(deal0.organPureBuyQuant) : (inv[0]?.institutionStraightPurchaseVolume ?? null);
  const f5 = inv.length ? sum(inv.slice(0, 5), (x) => x.foreignStraightPurchaseVolume) : sum((integ?.dealTrendInfos || []).slice(0, 5), (x) => parseNum(x.foreignerPureBuyQuant));
  const i5 = inv.length ? sum(inv.slice(0, 5), (x) => x.institutionStraightPurchaseVolume) : sum((integ?.dealTrendInfos || []).slice(0, 5), (x) => parseNum(x.organPureBuyQuant));
  const f20 = inv.length ? sum(inv.slice(0, 20), (x) => x.foreignStraightPurchaseVolume) : null;

  // Count consecutive foreign buy days in recent 10 trading days
  let consecutiveForeignBuyDays = 0;
  const dailyFlow = inv.length ? inv.map((x) => x.foreignStraightPurchaseVolume || 0) : (integ?.dealTrendInfos || []).map((x) => parseNum(x.foreignerPureBuyQuant) || 0);
  for (const v of dailyFlow) {
    if (v > 0) consecutiveForeignBuyDays += 1;
    else break;
  }

  const per = dq?.per || parseNum(infoMap.per);
  const pbr = dq?.pbr || parseNum(infoMap.pbr);
  const foreignRatio = dq?.foreignRatio ? Number((dq.foreignRatio * 100).toFixed(2)) : parseNum(infoMap.foreignRate);
  const consensusTarget = parseNum(integ?.consensusInfo?.priceTargetMean);
  const consensusUpsidePct = (consensusTarget && price && price > 0)
    ? Number((((consensusTarget - price) / price) * 100).toFixed(1))
    : null;

  // 1. Evidence-based reasons WHY foreigners are buying
  const foreignBuyReasons = [];

  if (upcoming.contracts.length > 0) {
    foreignBuyReasons.push({
      category: '수주·공급계약',
      evidence: `${upcoming.contracts[0].type}: ${upcoming.contracts[0].title.slice(0, 68)}`
    });
  }

  if (quarterly?.available) {
    const ry = quarterly.yoy.revenue.pct;
    const oy = quarterly.yoy.operatingProfit.pct;
    const rq = quarterly.qoq.revenue.pct;
    const oq = quarterly.qoq.operatingProfit.pct;
    if (quarterly.flags.isDoubleGrowth) {
      foreignBuyReasons.push({
        category: 'YoY·QoQ 실적 동반성장',
        evidence: `${quarterly.latestPeriod} 매출 YoY ${fmtPctSigned(ry)} / QoQ ${fmtPctSigned(rq)}, 영업이익 YoY ${fmtOpGrowth(quarterly.yoy.operatingProfit)} / QoQ ${fmtOpGrowth(quarterly.qoq.operatingProfit)}`
      });
    } else if (quarterly.flags.isTurnaround) {
      foreignBuyReasons.push({
        category: '실적 턴어라운드(흑자전환)',
        evidence: `${quarterly.latestPeriod} 영업이익 ${quarterly.latest?.operatingProfit?.toLocaleString() || '-'}억원 흑자전환 달성`
      });
    } else if (quarterly.flags.isYoYGrowth) {
      foreignBuyReasons.push({
        category: '전년동기(YoY) 실적 성장',
        evidence: `${quarterly.latestPeriod} 매출 YoY ${fmtPctSigned(ry)}, 영업이익 YoY ${fmtOpGrowth(quarterly.yoy.operatingProfit)}`
      });
    } else if (quarterly.consensus && ((quarterly.consensus.opYoY?.pct ?? 0) >= 15 || quarterly.consensus.opYoY?.turnaround === 'profit')) {
      foreignBuyReasons.push({
        category: '차기 분기 실적 개선 기대',
        evidence: upcoming.consensusNote
      });
    }
  }

  if (exportSector) {
    const modsTag = modsMentionedSectorIds.has(exportSector.id) ? ' · 국가데이터처(MODS) 산업활동동향 증가 업종 확인' : '';
    const expTag = kosisExportsYoY !== null ? ` · KOSIS 월 수출 YoY ${kosisExportsYoY > 0 ? '+' : ''}${kosisExportsYoY}%` : '';
    foreignBuyReasons.push({
      category: '수출 성장 섹터 수혜',
      evidence: `${exportSector.name} (${exportSector.sitc})${modsTag}${expTag}`
    });
  }

  if (isDualBuy || (f5 > 0 && i5 > 0)) {
    const streak = consecutiveForeignBuyDays >= 3 ? ` · 외국인 ${consecutiveForeignBuyDays}거래일 연속 순매수` : '';
    const instTxt = instNetAmountEok ? ` (기관 +${instNetAmountEok}억원 동반 순매수)` : '';
    foreignBuyReasons.push({
      category: '외인·기관 쌍끌이 매집',
      evidence: `외국인·기관 동반 순매수 유입${instTxt}${streak}${f20 > 0 ? ` · 20일 누적 외인 +${f20.toLocaleString()}주` : ''}`
    });
  } else if (consecutiveForeignBuyDays >= 3 || (f5 > 0 && f20 > 0)) {
    foreignBuyReasons.push({
      category: '외국인 연속·추세 매집',
      evidence: `${consecutiveForeignBuyDays >= 2 ? `최근 ${consecutiveForeignBuyDays}거래일 연속 순매수 · ` : ''}5일 누적 ${fmtSigned(f5)}주 / 20일 누적 ${fmtSigned(f20)}주`
    });
  }

  if (consensusUpsidePct !== null && consensusUpsidePct >= 15) {
    foreignBuyReasons.push({
      category: '컨센서스 저평가 괴리',
      evidence: `증권사 평균 목표가 ${consensusTarget.toLocaleString()}원 대비 상승 여력 +${consensusUpsidePct}%${per && per > 0 && per <= 12 ? ` · PER ${per}배` : ''}${pbr && pbr > 0 && pbr <= 1.1 ? ` · 저PBR ${pbr}배` : ''}`
    });
  } else if (pbr && pbr > 0 && pbr <= 0.9 && per && per > 0 && per <= 12) {
    foreignBuyReasons.push({
      category: '저밸류에이션(밸류업) 매력',
      evidence: `PER ${per}배 · PBR ${pbr}배 저평가 구간${foreignRatio ? ` (외국인 지분율 ${foreignRatio}%)` : ''}`
    });
  }

  if (upcoming.upcomingIssues.length > 0) {
    foreignBuyReasons.push({
      category: `핵심 이슈 (${upcoming.upcomingIssues[0].keyword})`,
      evidence: upcoming.upcomingIssues[0].title.slice(0, 68)
    });
  }

  if (foreignBuyReasons.length === 0) {
    foreignBuyReasons.push({
      category: '원인 미확인 (수급·패시브 추정)',
      evidence: '최근 공시·실적·뉴스에서 뚜렷한 개별 호재 미확인 — 업종 순환매, 패시브(MSCI/KOSPI200) 리밸런싱 또는 낙폭과대 저가 매수 성격 가능성'
    });
  }

  // 2. Growth & Upside Potential Evaluation (Transparent Scoring Model)
  let score = 45;
  const growthDrivers = [];
  const riskFactors = [...upcoming.riskWarnings];

  if (quarterly?.available) {
    const oy = quarterly.yoy.operatingProfit;
    const oq = quarterly.qoq.operatingProfit;
    const ry = quarterly.yoy.revenue;
    const rq = quarterly.qoq.revenue;

    if (quarterly.flags.isDoubleGrowth) {
      score += 22;
      growthDrivers.push(`YoY·QoQ 매출·영업이익 동반 성장 (매출 YoY ${fmtPctSigned(ry.pct)}, 영업이익 YoY ${fmtOpGrowth(oy)} / QoQ ${fmtOpGrowth(oq)})`);
    } else if (quarterly.flags.isTurnaround) {
      score += 16;
      growthDrivers.push(`분기 영업이익 흑자전환 턴어라운드 확인 (${quarterly.latestPeriod})`);
    } else if (quarterly.flags.isYoYGrowth) {
      score += 12;
      growthDrivers.push(`전년동기 대비 실적 성장 (매출 ${fmtPctSigned(ry.pct)}, 영업이익 ${fmtOpGrowth(oy)})`);
    } else if ((oy.pct !== null && oy.pct < -20) || oy.turnaround === 'loss') {
      score -= 14;
      riskFactors.push(`최근 분기(${quarterly.latestPeriod}) 영업이익 YoY 부진 (${fmtOpGrowth(oy)})`);
    }

    if ((oy.pct ?? 0) >= 30) score += 6;
    if ((oq.pct ?? 0) >= 20) score += 5;
    if (quarterly.latest?.opm !== null && quarterly.latest.opm >= 15) {
      score += 4;
      growthDrivers.push(`고수익성 구조 (분기 영업이익률 ${quarterly.latest.opm}%)`);
    }
    if (quarterly.latest?.debtRatio !== null && quarterly.latest.debtRatio >= 250) {
      score -= 6;
      riskFactors.push(`높은 부채비율 (${quarterly.latest.debtRatio}%) — 재무 건전성 주의`);
    }
    if (quarterly.consensus && ((quarterly.consensus.opYoY?.pct ?? 0) >= 15 || quarterly.consensus.opYoY?.turnaround === 'profit')) {
      score += 7;
      growthDrivers.push(upcoming.consensusNote);
    }
  } else {
    riskFactors.push('분기 재무제표 미제공 또는 실적 비교 데이터 부족');
  }

  if (exportSector) {
    score += modsMentionedSectorIds.has(exportSector.id) ? 10 : 6;
    growthDrivers.push(`수출 주도 섹터(${exportSector.name}) 소속 — ${exportSector.exportShareHint}`);
  }

  if (upcoming.hasConfirmedContract) {
    score += 10;
    growthDrivers.push(`최근 수주·공급계약 확인 (${upcoming.contracts[0].title.slice(0, 48)})`);
  } else if (upcoming.upcomingIssues.length > 0) {
    score += 5;
    growthDrivers.push(`향후 모멘텀 이슈 확인 (${upcoming.upcomingIssues[0].keyword}: ${upcoming.upcomingIssues[0].title.slice(0, 42)})`);
  }

  if (isDualBuy || (f5 > 0 && i5 > 0)) {
    score += 8;
    growthDrivers.push('외국인·기관 동반 매집 수급 확보');
  } else if (f5 > 0) {
    score += 4;
  }

  if (consensusUpsidePct !== null) {
    if (consensusUpsidePct >= 20) {
      score += 8;
      growthDrivers.push(`컨센서스 목표가(${consensusTarget.toLocaleString()}원) 대비 +${consensusUpsidePct}% 여력`);
    } else if (consensusUpsidePct < -5) {
      score -= 6;
      riskFactors.push(`현재가가 증권사 평균 목표가(${consensusTarget.toLocaleString()}원)를 상회 (밸류 부담)`);
    }
  }

  if (tech.available) {
    if (tech.alignment.includes('정배열')) {
      score += 5;
      growthDrivers.push(`기술적 ${tech.alignment} · OBV ${tech.obv.trend}`);
    } else if (tech.alignment.includes('역배열')) {
      score -= 5;
      riskFactors.push(`이동평균선 ${tech.alignment} 구간 (추세 전환 확인 필요)`);
    }
    if (tech.rsi14 !== null && tech.rsi14 >= 72) {
      score -= 7;
      riskFactors.push(`RSI(14) ${tech.rsi14} 단기 과매수 구간 — 눌림목 대응 권장`);
    }
  }

  if (changeRate !== null && changeRate >= 15) {
    score -= 8;
    riskFactors.push(`당일 +${changeRate}% 단기 급등 — 추격매수 및 차익매물 주의`);
  }

  const hasSevereRisk = upcoming.riskWarnings.some((w) => SEVERE_DISCLOSURE_REGEX.test(w))
    || Boolean(full?.basic?.tradeStopType && full.basic.tradeStopType.name !== 'TRADING')
    || Boolean(dq?.isDelisted);
  const hasCriticalWarning = upcoming.riskWarnings.some((w) => /^\[공시\].*(투자위험|관리종목|상장폐지|불성실공시|횡령|배임)/.test(w))
    || Boolean(full?.basic?.tradeStopType && full.basic.tradeStopType.name !== 'TRADING')
    || Boolean(dq?.isDelisted);

  if (hasCriticalWarning) score = Math.min(44, score - 30);
  else if (hasSevereRisk) score = Math.min(72, score - 18);

  score = Math.max(10, Math.min(98, Math.round(score)));

  let growthGrade = '중립·관찰';
  let growthGradeCode = 'C';
  let verdict = '실적·수주 근거와 수급 추세를 추가 확인하며 분할 관찰 권장';
  if (score >= 78 && !hasSevereRisk) {
    growthGrade = '최상 (강력 성장)';
    growthGradeCode = 'A';
    verdict = '수출·실적 성장(YoY/QoQ)과 외국인 수급·모멘텀이 동시 확인되는 유망 성장 후보';
  } else if (score >= 64 && !hasCriticalWarning) {
    growthGrade = hasSevereRisk ? '양호 (공시 유의)' : '양호 (성장 유망)';
    growthGradeCode = 'B';
    verdict = hasSevereRisk
      ? '실적·수급은 양호하나 최근 자본조달·경보성 공시 내용을 원문에서 반드시 확인 필요'
      : '실적 또는 수출/계약 모멘텀과 외국인 매수가 맞물려 중기 상승 여력 관찰 유효';
  } else if (score < 48 || hasCriticalWarning) {
    growthGrade = '주의 (근거 약함/위험)';
    growthGradeCode = 'D';
    verdict = '실적 뒷받침 부족 또는 경보·거래정지·과열 리스크 존재 — 보수적 접근 필요';
  }

  if (growthDrivers.length === 0) {
    growthDrivers.push('뚜렷한 실적/계약 성장 근거 미확인 — 외국인 수급 지속성 추가 관찰 필요');
  }
  if (riskFactors.length === 0) {
    riskFactors.push(tech.available ? `1차 지지선(${tech.levels.support1.toLocaleString()}원) 이탈 시 단기 변동성 확대 유의` : '시장 변동성 및 외국인 수급 이탈 위험 상시 점검');
  }

  return {
    growthScore: score,
    growthGrade,
    growthGradeCode,
    verdict,
    primaryForeignReason: `${foreignBuyReasons[0].category}: ${foreignBuyReasons[0].evidence}`,
    foreignBuyReasons,
    growthDrivers,
    riskFactors: [...new Set(riskFactors)],
    upcoming,
    valuation: {
      per,
      pbr,
      foreignRatio,
      consensusTarget,
      consensusUpsidePct
    },
    flow: {
      foreign1d: f1,
      inst1d: i1,
      foreign5d: f5,
      inst5d: i5,
      foreign20d: f20,
      consecutiveForeignBuyDays,
      foreignNetAmountEok,
      isDualBuy,
      instNetAmountEok
    },
    technicalsSummary: tech.available ? {
      alignment: tech.alignment,
      rsi14: tech.rsi14,
      volRatio: tech.volume?.ratio ?? null,
      support1: tech.levels.support1,
      resistance1: tech.levels.resistance1,
      stopLossRef: tech.levels.stopLossRef,
      ret5d: tech.returns.d5,
      ret20d: tech.returns.d20
    } : null
  };
}

// ---------- ENGINE 4: KOSIS·MODS Export Data, Growing Sectors & YoY/QoQ Deep Growth Stocks ----------
export async function runExportGrowthEngine() {
  const [kosis, mods, rawThemes, rankings] = await Promise.all([
    fetchKosisTradeAndMacro(),
    fetchModsPortalData(),
    fetchThemes().catch(() => []),
    fetchDomesticRankings().catch(() => ({ tradingValueTop: [], rising: [] }))
  ]);

  const modsMentionedSectorIds = new Set(
    (mods.latestIndustrialReport?.mentionedGrowingSectors || []).map((x) => x.sectorId)
  );
  const kosisExportsYoY = kosis.indicators.exports?.yoyPct ?? null;

  // Build unique stock universe: all 10 export sector stocks + top 8 trading value non-ETF stocks
  const universeMap = new Map();
  for (const sec of EXPORT_SECTORS_10) {
    for (const st of sec.stocks) {
      if (!universeMap.has(st.code)) {
        universeMap.set(st.code, { code: st.code, name: st.name, exportSector: sec });
      }
    }
  }
  for (const tv of (rankings.tradingValueTop || []).slice(0, 10)) {
    if (!tv.code || isEtfOrEtn(tv) || universeMap.has(tv.code)) continue;
    universeMap.set(tv.code, {
      code: tv.code,
      name: tv.name,
      exportSector: findExportSectorForStock(tv.code, tv.name, '')
    });
  }

  const universe = [...universeMap.values()];
  const analyzedStocks = [];

  // Fetch live full data + quarterly YoY/QoQ financials in polite batches of 6
  for (let i = 0; i < universe.length; i += 6) {
    const batch = universe.slice(i, i + 6);
    const res = await Promise.all(batch.map(async (item) => {
      try {
        const [full, quarterly] = await Promise.all([
          fetchStockFullData(item.code),
          fetchStockQuarterlyFinancials(item.code)
        ]);
        if (!full?.basic?.itemCode) return null;
        if (isEtfOrEtn({ name: full.basic.stockName, basic: full.basic, daumQuote: full.daumQuote })) return null;

        const price = parseNum(full.basic.closePrice);
        const changeRate = parseNum(full.basic.fluctuationsRatio);
        const market = full.basic.stockExchangeName || (full.basic.sosok === '0' ? 'KOSPI' : 'KOSDAQ');
        const infoMap = {};
        for (const r of (full.integration?.totalInfos || [])) infoMap[r.code] = r.value;

        const exportSector = item.exportSector || findExportSectorForStock(item.code, full.basic.stockName, full.daumQuote?.wicsSectorName || '');
        const deep = analyzeForeignBuyAndGrowth({
          code: item.code,
          name: full.basic.stockName || item.name,
          price,
          changeRate,
          full,
          quarterly,
          exportSector,
          modsMentionedSectorIds,
          kosisExportsYoY
        });

        return {
          code: item.code,
          name: full.basic.stockName || item.name,
          market,
          sectorId: exportSector?.id || 'other',
          sectorName: exportSector?.name || full.daumQuote?.wicsSectorName || '시장 주도주',
          wicsSector: full.daumQuote?.wicsSectorName || '미분류',
          price,
          priceText: full.basic.closePrice || '-',
          changeRate,
          marketCapText: infoMap.marketValue || '-',
          tradingValueText: infoMap.accumulatedTradingValue || '-',
          quarterly,
          ...deep,
          links: full.links
        };
      } catch {
        return null;
      }
    }));
    analyzedStocks.push(...res.filter(Boolean));
  }

  // Score & rank the 10 Export Sectors using live quarterly YoY/QoQ growth + MODS mention + live theme momentum
  const growingSectors = EXPORT_SECTORS_10.map((sec) => {
    const secStocks = analyzedStocks
      .filter((s) => s.sectorId === sec.id)
      .sort((a, b) => b.growthScore - a.growthScore);

    const revYoYs = secStocks.map((s) => s.quarterly?.yoy?.revenue?.pct).filter((v) => typeof v === 'number');
    const opYoYs = secStocks.map((s) => s.quarterly?.yoy?.operatingProfit?.pct).filter((v) => typeof v === 'number' && Math.abs(v) < 2000);
    const revQoQs = secStocks.map((s) => s.quarterly?.qoq?.revenue?.pct).filter((v) => typeof v === 'number');
    const opQoQs = secStocks.map((s) => s.quarterly?.qoq?.operatingProfit?.pct).filter((v) => typeof v === 'number' && Math.abs(v) < 2000);

    const avg = (arr) => arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;
    const avgRevYoY = avg(revYoYs);
    const avgOpYoY = avg(opYoYs);
    const avgRevQoQ = avg(revQoQs);
    const avgOpQoQ = avg(opQoQs);
    const doubleGrowthCount = secStocks.filter((s) => s.quarterly?.flags?.isDoubleGrowth || s.quarterly?.flags?.isOpDoubleGrowth).length;

    const matchedThemes = rawThemes.filter((t) => sec.themeKeywords.some((kw) => t.name.includes(kw)));
    const avgThemeRate = matchedThemes.length
      ? Number((matchedThemes.reduce((a, b) => a + (tRate(b)), 0) / matchedThemes.length).toFixed(2))
      : null;

    const modsMentioned = modsMentionedSectorIds.has(sec.id);
    const avgStockScore = secStocks.length ? Math.round(secStocks.reduce((a, b) => a + b.growthScore, 0) / secStocks.length) : 50;

    // Sector growth score anchored to real earnings YoY/QoQ + MODS + double-growth breadth (normalized 0~100)
    const sectorMomentumScore = Math.max(10, Math.min(100, Math.round(
      avgStockScore * 0.50
      + Math.max(-15, Math.min(20, (avgRevYoY ?? 0) * 0.35))
      + Math.max(-10, Math.min(15, (avgOpYoY ?? 0) * 0.15))
      + Math.min(12, doubleGrowthCount * 3)
      + (modsMentioned ? 7 : 0)
      + Math.max(-5, Math.min(6, (avgThemeRate ?? 0) * 1.2))
    )));

    let sectorStatus = '중립·선별 대응';
    if (sectorMomentumScore >= 62 || (avgRevYoY >= 15 && doubleGrowthCount >= 2)) sectorStatus = '핵심 성장 섹터 (수출·실적 주도)';
    else if (sectorMomentumScore >= 50 || (avgRevYoY >= 5)) sectorStatus = '성장 확산 섹터';
    else sectorStatus = '업황 바닥 탐색·선별 접근';

    return {
      id: sec.id,
      name: sec.name,
      sitc: sec.sitc,
      exportShareHint: sec.exportShareHint,
      modsMentioned,
      avgThemeRate,
      avgRevYoY,
      avgOpYoY,
      avgRevQoQ,
      avgOpQoQ,
      doubleGrowthCount,
      stockCount: secStocks.length,
      sectorMomentumScore,
      sectorStatus,
      topStocks: secStocks.slice(0, 5).map((s) => ({
        code: s.code,
        name: s.name,
        priceText: s.priceText,
        changeRate: s.changeRate,
        growthGradeCode: s.growthGradeCode,
        growthScore: s.growthScore,
        growthLabel: s.quarterly?.growthLabel || '데이터 없음',
        revYoY: s.quarterly?.yoy?.revenue?.pct ?? null,
        opYoY: s.quarterly?.yoy?.operatingProfit ?? null,
        revQoQ: s.quarterly?.qoq?.revenue?.pct ?? null,
        opQoQ: s.quarterly?.qoq?.operatingProfit ?? null
      }))
    };
  }).sort((a, b) => b.sectorMomentumScore - a.sectorMomentumScore);

  // Build YoY / QoQ Deep Growth list: sorted by double growth + growth score + OP YoY
  const yoyQoqDeepStocks = [...analyzedStocks]
    .filter((s) => s.quarterly?.available)
    .sort((a, b) => {
      const aDouble = a.quarterly.flags.isDoubleGrowth ? 3 : a.quarterly.flags.isOpDoubleGrowth ? 2 : a.quarterly.flags.isYoYGrowth ? 1 : 0;
      const bDouble = b.quarterly.flags.isDoubleGrowth ? 3 : b.quarterly.flags.isOpDoubleGrowth ? 2 : b.quarterly.flags.isYoYGrowth ? 1 : 0;
      if (bDouble !== aDouble) return bDouble - aDouble;
      return b.growthScore - a.growthScore;
    });

  // Build factual Korea export & industrial macro verdict
  const exp = kosis.indicators.exports;
  const tb = kosis.indicators.tradeBalance;
  const mfg = kosis.indicators.mfgProd;
  const invIdx = kosis.indicators.facilityInvest;

  const macroFacts = [];
  if (exp?.latest) {
    const expBillion = (exp.latest.value / 1_000_000).toFixed(2);
    macroFacts.push(`[KOSIS 수출액] ${exp.latest.period} 기준 ${expBillion}십억달러(${exp.latest.valueText} 천달러) · 전년동월비(YoY) ${fmtPctSigned(exp.yoyPct)} · 전월비(MoM) ${fmtPctSigned(exp.momPct)}${exp.yoy3mPct !== null ? ` · 최근 3개월 누적 YoY ${fmtPctSigned(exp.yoy3mPct)}` : ''}`);
  }
  if (tb?.latest) {
    const tbBillion = (tb.latest.value / 1_000_000).toFixed(2);
    macroFacts.push(`[KOSIS 무역수지] ${tb.latest.period} 기준 ${tb.latest.value >= 0 ? '흑자 +' : '적자 '}${tbBillion}십억달러 (${tb.latest.valueText} 천달러)`);
  }
  if (mfg?.latest) {
    macroFacts.push(`[KOSIS 제조업생산지수] ${mfg.latest.period} 기준 ${mfg.latest.valueText} (2020=100) · YoY ${fmtPctSigned(mfg.yoyPct)} · MoM ${fmtPctSigned(mfg.momPct)}`);
  }
  if (invIdx?.latest) {
    macroFacts.push(`[KOSIS 설비투자지수] ${invIdx.latest.period} 기준 ${invIdx.latest.valueText} (2020=100) · YoY ${fmtPctSigned(invIdx.yoyPct)} · MoM ${fmtPctSigned(invIdx.momPct)}`);
  }
  if (mods.latestIndustrialReport?.bullets?.length) {
    macroFacts.push(`[국가데이터처(MODS) ${mods.latestIndustrialReport.title}] ${mods.latestIndustrialReport.bullets[0].topic}: ${mods.latestIndustrialReport.bullets[0].summary}`);
  }

  let exportCyclePhase = '수출·제조업 데이터 확인 중';
  if (exp?.yoyPct !== null) {
    if (exp.yoyPct >= 10 && (tb?.latest?.value ?? 0) > 0) exportCyclePhase = '강한 수출 확장 국면 (무역흑자 + 두 자릿수 수출 성장)';
    else if (exp.yoyPct > 0 && (tb?.latest?.value ?? 0) > 0) exportCyclePhase = '완만한 수출 성장 국면 (무역수지 흑자 지속)';
    else if (exp.yoyPct > 0) exportCyclePhase = '수출 회복 초기 국면';
    else exportCyclePhase = '수출 둔화·조정 국면 (고성장 개별 섹터 선별 필수)';
  }

  return {
    asOf: new Date().toISOString(),
    kosis,
    mods,
    macroVerdict: {
      exportCyclePhase,
      facts: macroFacts,
      topGrowingSectorNames: growingSectors.slice(0, 4).map((s) => s.name)
    },
    summary: {
      analyzedStockCount: analyzedStocks.length,
      doubleGrowthCount: yoyQoqDeepStocks.filter((s) => s.quarterly?.flags?.isDoubleGrowth).length,
      yoyGrowthCount: yoyQoqDeepStocks.filter((s) => s.quarterly?.flags?.isYoYGrowth).length,
      turnaroundCount: yoyQoqDeepStocks.filter((s) => s.quarterly?.flags?.isTurnaround).length,
      topSectorName: growingSectors[0]?.name || '-'
    },
    growingSectors,
    yoyQoqDeepStocks
  };
}

// ---------- ENGINE 5: Foreign Net-Buy Top Stocks — Why Foreigners Buy, Growth Potential & Upcoming Contracts/Issues ----------
export async function runForeignBuyEngine() {
  const [foreignRankings, kosis, mods] = await Promise.all([
    fetchForeignNetBuyRankings(),
    fetchKosisTradeAndMacro().catch(() => ({ indicators: {} })),
    fetchModsPortalData().catch(() => ({ latestIndustrialReport: null }))
  ]);

  const modsMentionedSectorIds = new Set(
    (mods.latestIndustrialReport?.mentionedGrowingSectors || []).map((x) => x.sectorId)
  );
  const kosisExportsYoY = kosis.indicators?.exports?.yoyPct ?? null;

  // Select top 12 KOSPI + top 8 KOSDAQ individual stocks (guaranteed representation of both markets, ETF/ETN already excluded)
  const selectedMap = new Map();
  for (const row of foreignRankings.kospiBuy.slice(0, 12)) selectedMap.set(row.code, row);
  for (const row of foreignRankings.kosdaqBuy.slice(0, 8)) {
    if (!selectedMap.has(row.code)) selectedMap.set(row.code, row);
  }
  const targets = [...selectedMap.values()].sort((a, b) => (b.foreignNetAmountWon || 0) - (a.foreignNetAmountWon || 0));

  const analyzed = [];
  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    const res = await Promise.all(batch.map(async (row) => {
      try {
        const [full, quarterly] = await Promise.all([
          fetchStockFullData(row.code),
          fetchStockQuarterlyFinancials(row.code)
        ]);
        if (!full?.basic?.itemCode) return null;
        if (isEtfOrEtn({ ...row, basic: full.basic, daumQuote: full.daumQuote })) return null;

        const wicsSector = full.daumQuote?.wicsSectorName || '미분류';
        const exportSector = findExportSectorForStock(row.code, full.basic.stockName || row.name, wicsSector);
        const livePrice = parseNum(full.basic.closePrice) ?? row.price;
        const liveChangeRate = parseNum(full.basic.fluctuationsRatio) ?? row.changeRate;
        const infoMap = {};
        for (const r of (full.integration?.totalInfos || [])) infoMap[r.code] = r.value;

        const deep = analyzeForeignBuyAndGrowth({
          code: row.code,
          name: full.basic.stockName || row.name,
          price: livePrice,
          changeRate: liveChangeRate,
          full,
          quarterly,
          exportSector,
          modsMentionedSectorIds,
          kosisExportsYoY,
          foreignNetAmountEok: row.foreignNetAmountEok,
          isDualBuy: row.isDualBuy,
          instNetAmountEok: row.instNetAmountEok
        });

        return {
          code: row.code,
          name: full.basic.stockName || row.name,
          market: row.market,
          marketRank: row.marketRank,
          wicsSector,
          exportSectorName: exportSector?.name || null,
          exportSectorId: exportSector?.id || null,
          price: livePrice,
          priceText: full.basic.closePrice || row.priceText,
          changeRate: liveChangeRate,
          marketCapText: infoMap.marketValue || '-',
          tradingValueText: infoMap.accumulatedTradingValue || '-',
          foreignNetVolume: row.foreignNetVolume,
          foreignNetAmountEok: row.foreignNetAmountEok,
          baseDate: row.baseDate,
          isDualBuy: row.isDualBuy,
          instNetAmountEok: row.instNetAmountEok,
          quarterly,
          ...deep,
          recentDisclosures: (full.disclosures || []).slice(0, 5),
          recentNews: (full.news || []).slice(0, 5),
          links: full.links
        };
      } catch {
        return null;
      }
    }));
    analyzed.push(...res.filter(Boolean));
  }

  analyzed.sort((a, b) => (b.foreignNetAmountEok || 0) - (a.foreignNetAmountEok || 0));
  const ranked = analyzed.map((item, idx) => ({ overallRank: idx + 1, ...item }));

  return {
    asOf: new Date().toISOString(),
    baseDate: foreignRankings.baseDate,
    summary: {
      totalCount: ranked.length,
      kospiCount: ranked.filter((x) => x.market === 'KOSPI').length,
      kosdaqCount: ranked.filter((x) => x.market === 'KOSDAQ').length,
      dualBuyCount: ranked.filter((x) => x.isDualBuy).length,
      doubleGrowthCount: ranked.filter((x) => x.quarterly?.flags?.isDoubleGrowth || x.quarterly?.flags?.isOpDoubleGrowth).length,
      contractConfirmedCount: ranked.filter((x) => x.upcoming?.hasConfirmedContract).length,
      exportSectorCount: ranked.filter((x) => Boolean(x.exportSectorId)).length,
      totalForeignNetEok: Number(ranked.reduce((a, b) => a + (b.foreignNetAmountEok || 0), 0).toFixed(1))
    },
    stocks: ranked,
    topSell: foreignRankings.topSell
  };
}

// ---------- Helpers ----------
function tRate(theme) {
  return typeof theme?.changeRate === 'number' ? theme.changeRate : 0;
}

function fmtPctSigned(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return '-';
  return `${v > 0 ? '+' : ''}${v}%`;
}

function fmtOpGrowth(metric) {
  if (!metric) return '-';
  if (metric.turnaround === 'profit') return '흑자전환';
  if (metric.turnaround === 'loss') return '적자전환';
  if (metric.pct !== null && metric.pct !== undefined) return `${metric.pct > 0 ? '+' : ''}${metric.pct}%`;
  return metric.status || '-';
}

function fmtSigned(n) {
  if (n === null || n === undefined) return '-';
  return `${n > 0 ? '+' : ''}${Number(n).toLocaleString()}`;
}
