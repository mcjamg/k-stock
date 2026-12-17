// K-STOCK MASTER — Market Tools Engine
// 1. Sector / Bio Stock Lookup (강세 예상 업종 클릭 → 종목 보기)
// 2. Stock Market Core Calendar (중요 주식 일정 캘린더)
// 3. Foreigner Options Position + Chart Data + Real-time Change Tracker
// 4. Morning Strong Stocks & Today's Strong Theme Stocks Monitor
// 5. 20+ Day Upper-Limit (상한가) Watchlist & Pullback (눌림목) Detector

import fs from 'node:fs';
import path from 'node:path';

import {
  buildStockLinks,
  fetchDomesticIndices,
  fetchDomesticRankings,
  fetchKrxMainPortalData,
  fetchModsPortalData,
  fetchNaverInvestorOptionsTrend,
  fetchStockBasic,
  fetchStockDailyCandles,
  fetchThemes,
  fetchThemeStocks,
  fetchVolumeTopRankings,
  getKstMarketSession,
  isEtfOrEtn
} from './fetchers.js';
import { computeTechnicals } from './technicals.js';
import { annotateRelatedThemes, getLatestCachedMacroIssues } from './macroIssuesAnalyzer.js';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const OPTIONS_HISTORY_PATH = path.join(DATA_DIR, 'options_history.json');
const UPPER_LIMIT_WATCH_PATH = path.join(DATA_DIR, 'upper_limit_watchlist.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function kstNowParts() {
  const now = new Date();
  const kstStr = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // YYYY-MM-DD HH:mm:ss
  const [datePart, timePart] = kstStr.split(' ');
  const [year, month, day] = datePart.split('-').map(Number);
  return { now, datePart, timePart, year, month, day, kstFull: `${datePart} ${timePart} KST` };
}

// =========================================================================
// 1. SECTOR STOCKS LOOKUP (강세 예상 업종 클릭 → 종목 보기, 바이오 포함)
// =========================================================================
const SECTOR_DIRECTORY = [
  {
    id: 'bio',
    title: '바이오 · 제약 · 신약',
    aliases: ['바이오', '제약', '신약', '헬스케어', '의료기기', '고밸류 성장주'],
    themeKeywords: ['바이오', '제약', '비만', '항암', '신약', '의료기기', '유전자', 'ADC'],
    description: '금리 하락·글로벌 기술이전(L/O)·FDA 승인·CDMO 수주에 민감한 대표 성장 섹터',
    stocks: [
      { code: '207940', name: '삼성바이오로직스', role: 'CDMO 대장주' },
      { code: '068270', name: '셀트리온', role: '바이오시밀러·신약' },
      { code: '196170', name: '알테오젠', role: '코스닥 바이오 대장주 (SC제형)' },
      { code: '000100', name: '유한양행', role: '항암신약 (렉라자)' },
      { code: '028300', name: 'HLB', role: '간암 신약' },
      { code: '141080', name: '리가켐바이오', role: 'ADC 플랫폼' },
      { code: '000250', name: '삼천당제약', role: '아일리아 시밀러·경구용 GLP-1' },
      { code: '298380', name: '에이비엘바이오', role: '이중항체 신약' },
      { code: '326030', name: 'SK바이오팜', role: '뇌전증 신약(세노바메이트)' },
      { code: '128940', name: '한미약품', role: '비만·대사질환 신약' },
      { code: '087010', name: '펩트론', role: '장기지속형 비만치료제' },
      { code: '310210', name: '보로노이', role: '표적항암제' }
    ]
  },
  {
    id: 'semi',
    title: '반도체 · HBM · AI 소부장',
    aliases: ['반도체', 'HBM', '소부장', 'SOX', 'AI 소부장', '반도체 대형주'],
    themeKeywords: ['반도체', 'HBM', 'CXL', '유리기판', '시스템반도체', '온디바이스'],
    description: '필라델피아 반도체(SOX)·엔비디아·AI 서버 수요와 직결되는 국내 최대 주도 업종',
    stocks: [
      { code: '005930', name: '삼성전자', role: '종합반도체·메모리' },
      { code: '000660', name: 'SK하이닉스', role: 'HBM 글로벌 선두' },
      { code: '042700', name: '한미반도체', role: 'HBM TC본더 장비' },
      { code: '058470', name: '리노공업', role: '테스트 소켓' },
      { code: '007660', name: '이수페타시스', role: 'AI 고다층 MLB 기판' },
      { code: '403870', name: 'HPSP', role: '고압수소어닐링 장비' },
      { code: '039030', name: '이오테크닉스', role: '레이저 공정 장비' },
      { code: '084370', name: '유진테크', role: '전공정 증착 장비' },
      { code: '240810', name: '원익IPS', role: '반도체 핵심 장비' },
      { code: '000990', name: 'DB하이텍', role: '파운드리' }
    ]
  },
  {
    id: 'battery',
    title: '2차전지 · 리튬 · 전고체',
    aliases: ['2차전지', '배터리', '리튬', '전고체'],
    themeKeywords: ['2차전지', '리튬', '전고체', '배터리', '양극재'],
    description: '미국 금리 하락·전기차 판매·ESS 수요 확대에 연동되는 성장 섹터',
    stocks: [
      { code: '373220', name: 'LG에너지솔루션', role: '배터리 셀 대장주' },
      { code: '006400', name: '삼성SDI', role: '전고체·각형 배터리' },
      { code: '003670', name: '포스코퓨처엠', role: '양극재·음극재' },
      { code: '247540', name: '에코프로비엠', role: '하이니켈 양극재' },
      { code: '086520', name: '에코프로', role: '2차전지 지주' },
      { code: '066970', name: '엘앤에프', role: '양극재' },
      { code: '051910', name: 'LG화학', role: '소재·양극재' },
      { code: '278280', name: '천보', role: '전해질' }
    ]
  },
  {
    id: 'ai',
    title: 'AI · 소프트웨어 · 코스닥 기술성장주',
    aliases: ['AI', '소프트웨어', 'IT·AI', '코스닥 성장주', '기술·성장주', '코스닥 기술주'],
    themeKeywords: ['AI', '인공지능', '소프트웨어', '챗봇', '로봇', '클라우드'],
    description: '나스닥·나스닥100 선물 강세 시 탄력적으로 반응하는 AI·SW·로봇 성장주',
    stocks: [
      { code: '035420', name: 'NAVER', role: '소버린 AI·플랫폼' },
      { code: '035720', name: '카카오', role: 'AI 에이전트·플랫폼' },
      { code: '018260', name: '삼성에스디에스', role: '기업용 생성형 AI·클라우드' },
      { code: '277810', name: '레인보우로보틱스', role: '휴머노이드·협동로봇' },
      { code: '454910', name: '두산로보틱스', role: '협동로봇' },
      { code: '304100', name: '솔트룩스', role: '생성형 AI LLM' },
      { code: '352820', name: '하이브', role: '엔터 성장주' },
      { code: '053800', name: '안랩', role: 'AI 보안' }
    ]
  },
  {
    id: 'power',
    title: '전력기기 · 전선 · 비철금속',
    aliases: ['전력기기', '전선', '비철금속', '구리'],
    themeKeywords: ['전력설비', '전선', '변압기', '전력', '구리', '비철금속'],
    description: '북미 AI 데이터센터 전력 인프라 교체 및 국제 구리 강세 수혜 섹터',
    stocks: [
      { code: '267260', name: 'HD현대일렉트릭', role: '초고압 변압기 대장주' },
      { code: '298040', name: '효성중공업', role: '초고압 변압기·차단기' },
      { code: '010120', name: 'LS ELECTRIC', role: '배전반·전력기기' },
      { code: '062040', name: '산일전기', role: '특수변압기 수출' },
      { code: '001440', name: '대한전선', role: '초고압 케이블' },
      { code: '006260', name: 'LS', role: '전선·구리 지주' },
      { code: '103140', name: '풍산', role: '동·신동·방산' },
      { code: '010130', name: '고려아연', role: '비철금속 제련' }
    ]
  },
  {
    id: 'defense',
    title: '방산 · 우주항공',
    aliases: ['방산', '우주', '항공우주'],
    themeKeywords: ['방위산업', '방산', '우주항공', '드론'],
    description: '글로벌 국방비 증액·대규모 방산 수출 수주 모멘텀 업종',
    stocks: [
      { code: '012450', name: '한화에어로스페이스', role: '방산·엔진 대장주' },
      { code: '064350', name: '현대로템', role: 'K2 전차 수출' },
      { code: '079550', name: 'LIG넥스원', role: '유도무기·방공망' },
      { code: '047810', name: '한국항공우주', role: 'KF-21·FA-50' },
      { code: '272210', name: '한화시스템', role: '방산 전자·위성' }
    ]
  },
  {
    id: 'ship',
    title: '조선 · 해양플랜트',
    aliases: ['조선', '해운', 'LNG'],
    themeKeywords: ['조선', '조선기자재', '해운'],
    description: '고선가 선박 인도·미 해군 MRO 및 LNG선 슈퍼사이클 수혜',
    stocks: [
      { code: '329180', name: 'HD현대중공업', role: '조선 대장주' },
      { code: '042660', name: '한화오션', role: '특수선·미 해군 MRO' },
      { code: '010140', name: '삼성중공업', role: 'FLNG·LNG선' },
      { code: '009540', name: 'HD한국조선해양', role: '조선 중간지주' },
      { code: '071970', name: 'HD현대마린엔진', role: '선박 엔진' },
      { code: '010620', name: 'HD현대미포', role: '중형선박' }
    ]
  },
  {
    id: 'energy',
    title: '정유 · 에너지 · 원전',
    aliases: ['정유', '에너지', '원전', '유가'],
    themeKeywords: ['정유', '원자력', '에너지', '셰일', '도시가스'],
    description: '국제유가(WTI·브렌트유) 변동 및 글로벌 에너지·SMR 정책 수혜',
    stocks: [
      { code: '010950', name: 'S-Oil', role: '정유 대표주' },
      { code: '096770', name: 'SK이노베이션', role: '정유·에너지' },
      { code: '078930', name: 'GS', role: '정유·발전' },
      { code: '034020', name: '두산에너빌리티', role: '원전·SMR·가스터빈' },
      { code: '015760', name: '한국전력', role: '전력 유틸리티' },
      { code: '052690', name: '한전기술', role: '원전 설계' }
    ]
  },
  {
    id: 'china',
    title: '화장품 · 면세 · 중국소비',
    aliases: ['화장품', '면세', '중국', '소비', '화학'],
    themeKeywords: ['화장품', '면세', '카지노', '여행', '엔터'],
    description: '중국 증시 반등·경기부양 및 K-뷰티 글로벌 수출 수혜 업종',
    stocks: [
      { code: '090430', name: '아모레퍼시픽', role: 'K-뷰티 대표주' },
      { code: '192820', name: '코스맥스', role: '화장품 ODM 1위' },
      { code: '278470', name: '에이피알', role: '뷰티 디바이스' },
      { code: '051900', name: 'LG생활건강', role: '화장품·생활용품' },
      { code: '008770', name: '호텔신라', role: '면세·호텔' },
      { code: '257720', name: '실리콘투', role: 'K-뷰티 글로벌 유통' }
    ]
  },
  {
    id: 'largecap',
    title: '코스피 대형주 · 외국인 선호 · 수출주',
    aliases: ['코스피 대형주', '외국인 선호', '지수 대형주', '자동차', '항공', '금융', '내수', '개별 실적'],
    themeKeywords: ['자동차', '은행', '금융', '항공'],
    description: '코스피200 선물·환율 하락(원화 강세) 시 외국인 자금이 집중되는 핵심 대형주',
    stocks: [
      { code: '005930', name: '삼성전자', role: '코스피 시총 1위' },
      { code: '000660', name: 'SK하이닉스', role: '반도체 대형주' },
      { code: '005380', name: '현대차', role: '자동차 수출 대장' },
      { code: '000270', name: '기아', role: '자동차·밸류업' },
      { code: '105560', name: 'KB금융', role: '금융·밸류업 대장' },
      { code: '055550', name: '신한지주', role: '금융 대형주' },
      { code: '003490', name: '대한항공', role: '항공·환율하락 수혜' },
      { code: '207940', name: '삼성바이오로직스', role: '바이오 대형주' }
    ]
  },
  {
    id: 'gold',
    title: '금 · 은 · 귀금속 · 자원',
    aliases: ['금', '귀금속', '자원'],
    themeKeywords: ['금', '비철금속', '희토류', '자원'],
    description: '국제 금·은 가격 급등 및 안전자산 선호 강화 시 주목받는 자원주',
    stocks: [
      { code: '010130', name: '고려아연', role: '금·은·비철 제련' },
      { code: '000670', name: '영풍', role: '비철금속' },
      { code: '018470', name: '조일알미늄', role: '알루미늄 소재' },
      { code: '008350', name: '남선알미늄', role: '알루미늄' },
      { code: '024850', name: 'HLB이노베이션', role: '소재·바이오' },
      { code: '046970', name: '우리로', role: '자원/소재' }
    ]
  }
];

function matchSectorDefinition(sectorName) {
  const q = String(sectorName || '').trim().toLowerCase();
  if (!q) return SECTOR_DIRECTORY[0];
  for (const sec of SECTOR_DIRECTORY) {
    if (sec.id === q || sec.title.toLowerCase().includes(q)) return sec;
    if (sec.aliases.some((a) => q.includes(a.toLowerCase()) || a.toLowerCase().includes(q))) {
      return sec;
    }
  }
  return {
    id: 'custom',
    title: sectorName,
    aliases: [sectorName],
    themeKeywords: sectorName.split(/[·,\s/]+/).filter((w) => w.length >= 2),
    description: `${sectorName} 관련 실시간 테마 및 대표 상장 종목`,
    stocks: []
  };
}

export async function getSectorStocks(sectorName) {
  const def = matchSectorDefinition(sectorName);

  // 1) Fetch matching live Naver themes + stocks
  let matchedThemes = [];
  let themeStocks = [];
  try {
    const allThemes = await fetchThemes();
    matchedThemes = allThemes
      .filter((t) => def.themeKeywords.some((kw) => t.name.includes(kw)))
      .sort((a, b) => (b.changeRate ?? -99) - (a.changeRate ?? -99))
      .slice(0, 4);

    if (matchedThemes.length > 0) {
      const lists = await Promise.all(
        matchedThemes.slice(0, 2).map((t) => fetchThemeStocks(t.no).catch(() => []))
      );
      themeStocks = lists.flat();
    }
  } catch { /* non-fatal */ }

  // 2) Fetch live quotes for curated sector leaders in parallel
  const curatedLive = await Promise.all(
    (def.stocks || []).map(async (st) => {
      try {
        const live = await fetchStockBasic(st.code);
        return { ...live, role: st.role, isCoreLeader: true };
      } catch {
        return {
          code: st.code,
          name: st.name,
          market: 'KRX',
          price: null,
          priceText: '-',
          change: null,
          changeRate: null,
          tradingValueMillion: null,
          tradingValueText: '-',
          role: st.role,
          isCoreLeader: true,
          links: buildStockLinks(st.code)
        };
      }
    })
  );

  // 3) Merge & deduplicate (curated leaders first, then live theme stocks)
  const mergedMap = new Map();
  for (const s of curatedLive) {
    if (!isEtfOrEtn(s)) mergedMap.set(s.code, s);
  }
  for (const s of themeStocks) {
    if (isEtfOrEtn(s)) continue;
    if (mergedMap.has(s.code)) {
      const existing = mergedMap.get(s.code);
      if (!existing.tradingValueMillion && s.tradingValueMillion) {
        existing.tradingValueMillion = s.tradingValueMillion;
        existing.tradingValueText = s.tradingValueText;
      }
    } else {
      mergedMap.set(s.code, { ...s, role: '실시간 테마 관련주', isCoreLeader: false });
    }
  }

  const stocks = [...mergedMap.values()]
    .sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999))
    .slice(0, 20);

  const risingCount = stocks.filter((s) => (s.changeRate ?? 0) > 0).length;
  const validRates = stocks.map((s) => s.changeRate).filter((r) => typeof r === 'number');
  const avgChangeRate = validRates.length
    ? Number((validRates.reduce((a, b) => a + b, 0) / validRates.length).toFixed(2))
    : null;

  return {
    asOf: new Date().toISOString(),
    queryName: sectorName,
    sectorId: def.id,
    title: def.title,
    description: def.description,
    summary: {
      totalCount: stocks.length,
      risingCount,
      fallingCount: stocks.filter((s) => (s.changeRate ?? 0) < 0).length,
      avgChangeRate
    },
    matchedThemes,
    stocks
  };
}

// =========================================================================
// 2. STOCK MARKET CORE CALENDAR (중요 주식 일정만 엄선 정리)
// =========================================================================
function nthWeekdayOfMonth(year, month, weekday, n) {
  // month: 1..12, weekday: 0=Sun..6=Sat
  const firstDay = new Date(year, month - 1, 1).getDay();
  const offset = (weekday - firstDay + 7) % 7;
  return 1 + offset + (n - 1) * 7;
}

function firstBusinessDayOfMonth(year, month) {
  const d = new Date(year, month - 1, 1).getDay();
  if (d === 6) return 3;
  if (d === 0) return 2;
  return 1;
}

function lastFridayOfMonth(year, month) {
  const lastDate = new Date(year, month, 0).getDate();
  const lastDay = new Date(year, month - 1, lastDate).getDay();
  const diff = (lastDay - 5 + 7) % 7;
  return lastDate - diff;
}

function fmtDate(y, m, d) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Major Central Bank & Fixed High-Impact Schedule Database (2025~2027)
const FIXED_KEY_EVENTS = [
  // --- 2026 FOMC (KST 새벽 발표일 기준) ---
  { date: '2026-01-29', time: '04:00 KST', title: '미국 FOMC 기준금리 결정 & 파월 기자회견', category: 'central_bank', importance: 'CRITICAL', impact: '글로벌 금리·달러·성장주 방향성 직결 (점도표·성명서 문구 핵심)', sectors: ['반도체', '바이오', '금융', '2차전지'] },
  { date: '2026-03-19', time: '03:00 KST', title: '미국 FOMC 기준금리 결정 & 점도표(SEP) 공개', category: 'central_bank', importance: 'CRITICAL', impact: '연간 금리 경로(점도표) 발표 — 미 10년물 국채금리 변동성 극대화', sectors: ['전 업종', '성장주', '바이오'] },
  { date: '2026-04-30', time: '03:00 KST', title: '미국 FOMC 기준금리 결정', category: 'central_bank', importance: 'CRITICAL', impact: '연준 통화정책 스탠스 및 양적긴축(QT) 속도 점검', sectors: ['기술주', '금융', '환율민감주'] },
  { date: '2026-06-18', time: '03:00 KST', title: '미국 FOMC 기준금리 결정 & 점도표(SEP) 공개', category: 'central_bank', importance: 'CRITICAL', impact: '하반기 금리 인하/동결 횟수 수정 여부 핵심 변수', sectors: ['반도체', '바이오', '2차전지'] },
  { date: '2026-07-30', time: '03:00 KST', title: '미국 FOMC 기준금리 결정', category: 'central_bank', importance: 'CRITICAL', impact: '하반기 경기·인플레 평가 및 9월 정책 시그널 확인', sectors: ['전 업종'] },
  { date: '2026-09-17', time: '03:00 KST', title: '미국 FOMC 기준금리 결정 & 점도표(SEP) 공개', category: 'central_bank', importance: 'CRITICAL', impact: '연말 통화정책 방향 및 차년도 경제전망 공개', sectors: ['반도체', '바이오', '금융'] },
  { date: '2026-10-29', time: '03:00 KST', title: '미국 FOMC 기준금리 결정', category: 'central_bank', importance: 'CRITICAL', impact: '4분기 유동성 환경 및 연말 랠리 여부 분수령', sectors: ['전 업종', '성장주'] },
  { date: '2026-12-10', time: '04:00 KST', title: '미국 FOMC 기준금리 결정 & 점도표(SEP) 공개', category: 'central_bank', importance: 'CRITICAL', impact: '2026년 마지막 FOMC — 2027년 금리 경로 점도표 공개로 연말·연초 장세 좌우', sectors: ['반도체', '바이오', '2차전지', '금융'] },
  // --- 2027 FOMC ---
  { date: '2027-01-28', time: '04:00 KST', title: '미국 FOMC 기준금리 결정', category: 'central_bank', importance: 'CRITICAL', impact: '새해 첫 연준 통화정책 회의 — 연초 유동성 방향성 결정', sectors: ['전 업종'] },
  { date: '2027-03-18', time: '03:00 KST', title: '미국 FOMC 기준금리 결정 & 점도표(SEP)', category: 'central_bank', importance: 'CRITICAL', impact: '분기 경제전망·점도표 발표', sectors: ['전 업종'] },

  // --- 2026 한국은행 금융통화위원회 (기준금리 결정) ---
  { date: '2026-01-15', time: '10:00 KST', title: '한국은행 금융통화위원회 (기준금리 결정)', category: 'central_bank', importance: 'CRITICAL', impact: '국내 기준금리·원/달러 환율·은행/건설/바이오 수급 직결', sectors: ['금융', '건설', '바이오'] },
  { date: '2026-02-26', time: '10:00 KST', title: '한국은행 금통위 & 수정 경제전망 발표', category: 'central_bank', importance: 'CRITICAL', impact: '한국 GDP 성장률·물가 전망치 수정 및 금리 방향 제시', sectors: ['전 업종', '내수', '금융'] },
  { date: '2026-04-16', time: '10:00 KST', title: '한국은행 금융통화위원회 (기준금리 결정)', category: 'central_bank', importance: 'HIGH', impact: '가계부채·환율 고려한 한은 통화정책 스탠스 확인', sectors: ['금융', '건설', '리츠'] },
  { date: '2026-05-28', time: '10:00 KST', title: '한국은행 금통위 & 수정 경제전망 발표', category: 'central_bank', importance: 'CRITICAL', impact: '하반기 국내 성장률 전망 및 기준금리 방향성 확인', sectors: ['전 업종'] },
  { date: '2026-07-16', time: '10:00 KST', title: '한국은행 금융통화위원회 (기준금리 결정)', category: 'central_bank', importance: 'HIGH', impact: '국내 국고채 3년/10년물 금리 변동성 요인', sectors: ['금융', '바이오', '건설'] },
  { date: '2026-08-27', time: '10:00 KST', title: '한국은행 금통위 & 수정 경제전망 발표', category: 'central_bank', importance: 'CRITICAL', impact: '수정 경제전망 및 연말 금리 시그널', sectors: ['전 업종'] },
  { date: '2026-10-22', time: '10:00 KST', title: '한국은행 금융통화위원회 (기준금리 결정)', category: 'central_bank', importance: 'HIGH', impact: '환율 및 연말 자금시장 유동성 점검', sectors: ['금융', '건설', '바이오'] },
  { date: '2026-11-26', time: '10:00 KST', title: '한국은행 금통위 (올해 마지막) & 수정 경제전망', category: 'central_bank', importance: 'CRITICAL', impact: '2026년 마지막 기준금리 결정 + 2027년 한국 성장률·물가 공식 전망 발표', sectors: ['금융', '바이오', '건설', '내수'] },

  // --- 주요 글로벌 빅테크·증시 핵심 이벤트 (2026 Q4 ~ 2027 Q1) ---
  { date: '2026-11-25', time: '장마감 후', title: '엔비디아(NVIDIA) 분기 실적 발표 (예상 창구)', category: 'earnings', importance: 'CRITICAL', impact: 'AI 서버·HBM 수요 가이던스 — 국내 반도체·전력기기·AI 업종 최대 분수령', sectors: ['반도체·HBM', '전력기기', 'AI'] },
  { date: '2026-11-26', time: '종일', title: '미국 증시 휴장 (추수감사절 · Thanksgiving)', category: 'market', importance: 'HIGH', impact: '미국 휴장 및 익일 조기 폐장(블랙프라이데이) — 외국인 거래량 감소 유의', sectors: ['외국인 수급', '글로벌 소비'] },
  { date: '2026-11-30', time: '장마감', title: 'MSCI 분기 리밸런싱 종가 반영일', category: 'market', importance: 'CRITICAL', impact: '장 마감 동시호가 패시브 외국인 대규모 수급 이동 (편입·편출 종목 변동성)', sectors: ['MSCI 편입/편출주', '대형주'] },
  { date: '2026-12-18', time: '12:00 KST', title: '일본은행(BOJ) 금융정책결정회의', category: 'central_bank', importance: 'HIGH', impact: '엔화 강세/약세 및 엔캐리 트레이드 청산 우려 점검', sectors: ['외국인 수급', '수출주'] },
  { date: '2026-12-25', time: '종일', title: '국내·미국 증시 휴장 (성탄절)', category: 'market', importance: 'HIGH', impact: '연말 배당락 직전 휴장 — 배당주 매수 마감일 확인 필수', sectors: ['배당주', '금융'] },
  { date: '2026-12-28', time: '장중', title: '12월 결산법인 배당기준일 매수 마감 (예상)', category: 'market', importance: 'HIGH', impact: '고배당 금융·통신·지주사 배당 수급 집중 및 익일 배당락 변동성', sectors: ['금융', '통신', '고배당주'] },
  { date: '2026-12-30', time: '15:30 KST', title: '2026년 대한민국 증시 폐장일 (연말 최종 거래일)', category: 'market', importance: 'CRITICAL', impact: '대주주 양도세 회피 매물 소화 후 연초 효과(1월 효과) 준비 구간', sectors: ['코스닥 성장주', '전 업종'] }
];

function buildMonthlyRecurringEvents(year, month) {
  const events = [];

  // 1) 매월 1일: 산업통상자원부 월간 수출입 동향 (핵심!)
  events.push({
    date: fmtDate(year, month, 1),
    time: '09:00 KST',
    title: `대한민국 ${month === 1 ? 12 : month - 1}월 수출입 동향 발표 (산업부)`,
    category: 'macro',
    importance: 'CRITICAL',
    impact: '반도체·자동차·조선·전력기기·화장품 등 한국 수출 주력 업종 실적 선행지표',
    sectors: ['반도체', '자동차', '조선', '전력기기', '화장품']
  });

  // 2) 매월 첫 영업일: 미국 ISM 제조업 PMI
  const ismDay = firstBusinessDayOfMonth(year, month);
  events.push({
    date: fmtDate(year, month, ismDay),
    time: '23:00 KST',
    title: '미국 ISM 제조업 구매관리자지수(PMI)',
    category: 'macro',
    importance: 'HIGH',
    impact: '기준선 50 상회/하회 여부에 따라 경기침체 우려 및 한국 수출주 방향 결정',
    sectors: ['수출 대형주', '구리·원자재', '산업재']
  });

  // 3) 매월 첫째 금요일: 미국 비농업 고용보고서 (NFP) & 실업률
  const nfpDay = nthWeekdayOfMonth(year, month, 5, 1);
  events.push({
    date: fmtDate(year, month, nfpDay),
    time: '21:30 / 22:30 KST',
    title: '미국 비농업 고용보고서(NFP) · 실업률 · 시간당 임금',
    category: 'macro',
    importance: 'CRITICAL',
    impact: '연준 금리 정책의 양대 핵심 축 — 미 국채금리·달러·나스닥 급변동 유발',
    sectors: ['전 업종', '반도체', '바이오', '금융']
  });

  // 4) 매월 11일: 관세청 1~10일 수출입 잠정치
  events.push({
    date: fmtDate(year, month, 11),
    time: '09:00 KST',
    title: `관세청 ${month}월 1~10일 수출입 잠정치`,
    category: 'macro',
    importance: 'HIGH',
    impact: '월초 반도체·선박·승용차 일평균 수출 증감률 조기 확인 (외국인 수급 참고)',
    sectors: ['반도체', '조선', '자동차']
  });

  // 5) 매월 둘째 주 목요일: 코스피200 옵션 만기일 (3·6·9·12월 = 네 마녀의 날!)
  const krExpDay = nthWeekdayOfMonth(year, month, 4, 2);
  const isQuad = [3, 6, 9, 12].includes(month);
  events.push({
    date: fmtDate(year, month, krExpDay),
    time: '15:20~15:30 KST',
    title: isQuad ? '🔥 한국 네 마녀의 날 (선물·옵션 동시 만기일)' : '코스피200 옵션 만기일',
    category: 'derivatives',
    importance: isQuad ? 'CRITICAL' : 'HIGH',
    impact: isQuad
      ? '지수선물·지수옵션·개별주식선물·옵션 동시 만기 — 외국인 포지션 청산 및 장 마감 대량 프로그램 변동성 극대화'
      : '외국인 콜/풋 옵션 만기 결제일 — 장중 행사가 핀리스크 및 종가 프로그램 매매 주의',
    sectors: ['코스피200 대형주', '외국인 옵션 포지션']
  });

  // 6) 매월 중순 (12~14일 평일): 미국 소비자물가지수(CPI) 발표 창구
  let cpiDay = 12;
  const cpiDow = new Date(year, month - 1, cpiDay).getDay();
  if (cpiDow === 6) cpiDay = 14;
  else if (cpiDow === 0) cpiDay = 13;
  events.push({
    date: fmtDate(year, month, cpiDay),
    time: '21:30 / 22:30 KST',
    title: '미국 소비자물가지수(CPI · 근원 CPI) 발표 (예상일)',
    category: 'macro',
    importance: 'CRITICAL',
    impact: '인플레이션 둔화/재반등 여부 확인 — 예상치 상회 시 국채금리 급등·성장주 충격',
    sectors: ['바이오', '2차전지', 'AI·기술주', '국채금리']
  });

  // 7) 매월 셋째 주 금요일: 미국 옵션 만기일 (3·6·9·12월 = 미국 네 마녀의 날)
  const usExpDay = nthWeekdayOfMonth(year, month, 5, 3);
  events.push({
    date: fmtDate(year, month, usExpDay),
    time: '미국 장마감',
    title: isQuad ? '🇺🇸 미국 네 마녀의 날 (선물·옵션 동시 만기)' : '미국 월간 옵션 만기일 (OpEx)',
    category: 'derivatives',
    importance: isQuad ? 'CRITICAL' : 'HIGH',
    impact: '미국 증시 대형 기술주 감마 변동성 확대 → 익영업일 국내 장전 갭 영향',
    sectors: ['미국 기술주', '국내 반도체·AI']
  });

  // 8) 매월 21일: 관세청 1~20일 수출입 잠정치
  events.push({
    date: fmtDate(year, month, 21),
    time: '09:00 KST',
    title: `관세청 ${month}월 1~20일 수출입 잠정치`,
    category: 'macro',
    importance: 'HIGH',
    impact: '월간 수출 확정치의 90% 이상 선반영 — 수출 성장주 단기 방향성 촉매',
    sectors: ['반도체', '전력기기', '조선', '방산']
  });

  // 9) 매월 마지막 금요일: 미국 개인소비지출(PCE) 물가지수 & 국내 산업활동동향
  const pceDay = lastFridayOfMonth(year, month);
  events.push({
    date: fmtDate(year, month, pceDay),
    time: '21:30 / 22:30 KST',
    title: '미국 근원 PCE 물가지수 발표 (연준 최우선 물가지표)',
    category: 'macro',
    importance: 'CRITICAL',
    impact: '연준이 가장 중시하는 인플레이션 지표 — FOMC 금리 결정의 직접 근거',
    sectors: ['국채금리', '성장주', '바이오', '반도체']
  });

  // 10) 분기 실적 핵심 창구 (1/4/7/10월: 삼성전자 잠정실적)
  if ([1, 4, 7, 10].includes(month)) {
    let ssDay = 7;
    const dow = new Date(year, month - 1, ssDay).getDay();
    if (dow === 6) ssDay = 9;
    else if (dow === 0) ssDay = 8;
    events.push({
      date: fmtDate(year, month, ssDay),
      time: '08:40 KST',
      title: '삼성전자 분기 잠정실적 발표 (어닝시즌 개막)',
      category: 'earnings',
      importance: 'CRITICAL',
      impact: '국내 어닝시즌 개막 — 반도체 업황·영업이익 컨센서스 대비 서프라이즈 여부 핵심',
      sectors: ['반도체·HBM', '코스피 대형주']
    });
  }

  return events;
}

export async function getStockCalendar(yearParam, monthParam) {
  const kst = kstNowParts();
  const year = Number(yearParam) || kst.year;
  const month = Number(monthParam) || kst.month;

  // Combine current month + next month for upcoming highlights
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
  const recurringThis = buildMonthlyRecurringEvents(year, month);
  const recurringNext = buildMonthlyRecurringEvents(nextYear, nextMonth);

  const allPool = [
    ...FIXED_KEY_EVENTS,
    ...recurringThis,
    ...recurringNext
  ];

  // Try to enrich with live MODS release schedule note if available
  let modsNote = null;
  try {
    const mods = await fetchModsPortalData();
    if (mods?.releaseSchedule) modsNote = mods.releaseSchedule;
  } catch { /* non-fatal */ }

  // Deduplicate by date + title prefix
  const seen = new Set();
  const uniqueAll = [];
  for (const ev of allPool) {
    const key = `${ev.date}_${ev.title.slice(0, 14)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const diffDays = Math.round((Date.parse(`${ev.date}T00:00:00+09:00`) - Date.parse(`${kst.datePart}T00:00:00+09:00`)) / 86400_000);
    uniqueAll.push({
      ...ev,
      dDay: diffDays,
      dDayLabel: diffDays === 0 ? 'D-DAY (오늘)' : diffDays > 0 ? `D-${diffDays}` : `D+${Math.abs(diffDays)}`
    });
  }

  uniqueAll.sort((a, b) => a.date.localeCompare(b.date) || (a.importance === 'CRITICAL' ? -1 : 1));

  const monthEvents = uniqueAll.filter((e) => e.date.startsWith(monthPrefix));
  const upcomingTop = uniqueAll
    .filter((e) => e.dDay >= 0 && e.dDay <= 35)
    .sort((a, b) => a.dDay - b.dDay || (a.importance === 'CRITICAL' ? -1 : 1))
    .slice(0, 8);

  return {
    asOf: new Date().toISOString(),
    todayKst: kst.datePart,
    year,
    month,
    daysInMonth: new Date(year, month, 0).getDate(),
    firstWeekday: new Date(year, month - 1, 1).getDay(),
    summary: {
      totalCount: monthEvents.length,
      criticalCount: monthEvents.filter((e) => e.importance === 'CRITICAL').length,
      highCount: monthEvents.filter((e) => e.importance === 'HIGH').length,
      derivativesDay: monthEvents.find((e) => e.category === 'derivatives' && (e.title.includes('코스피200') || e.title.includes('한국 네 마녀')))?.date || null
    },
    modsScheduleNote: modsNote,
    upcomingTop,
    events: monthEvents
  };
}

// =========================================================================
// 3. FOREIGNER OPTIONS POSITION + CHARTS + REAL-TIME CHANGE DETECTION
// =========================================================================
function loadOptionsHistory() {
  try {
    if (fs.existsSync(OPTIONS_HISTORY_PATH)) {
      return JSON.parse(fs.readFileSync(OPTIONS_HISTORY_PATH, 'utf-8'));
    }
  } catch { /* ignore */ }
  return { lastSnapshot: null, changeLog: [] };
}

function saveOptionsHistory(hist) {
  try {
    fs.writeFileSync(OPTIONS_HISTORY_PATH, JSON.stringify(hist, null, 2), 'utf-8');
  } catch (e) {
    console.error('[Options History Save Error]', e.message);
  }
}

function classifyOptionsStrategy(callNet, putNet, futNet) {
  // Foreigner option directional bias:
  // Call Buy (+), Put Sell (-) => Bullish (상방)
  // Call Sell (-), Put Buy (+) => Bearish (하방)
  // Call Sell (-), Put Sell (-) => Short Strangle / Range-bound (양매도 박스권)
  // Call Buy (+), Put Buy (+) => Long Volatility (양매수 변동성 확대)
  const syntheticDeltaScore = (callNet - putNet) + futNet * 0.15;

  let code = 'NEUTRAL';
  let label = '중립 · 방향성 탐색';
  let badge = 'pill';
  let plainExplain = '콜옵션과 풋옵션 포지션 규모가 크지 않아 뚜렷한 방향성 쏠림이 관찰되지 않습니다.';

  const callPos = callNet > 5;
  const callNeg = callNet < -5;
  const putPos = putNet > 5;
  const putNeg = putNet < -5;

  if (callPos && putNeg) {
    code = 'STRONG_BULL';
    label = '강한 상방 베팅 (콜 매수 + 풋 매도)';
    badge = 'pill-up';
    plainExplain = '외국인이 상승 시 수익이 나는 콜옵션을 매수하고, 하락 방어용 풋옵션을 매도하여 지수 상승(상방)에 강하게 베팅 중입니다.';
  } else if (callNeg && putPos) {
    code = 'STRONG_BEAR';
    label = '강한 하방 베팅 / 하락 헤지 (콜 매도 + 풋 매수)';
    badge = 'pill-down';
    plainExplain = '외국인이 상단을 막는 콜옵션을 매도하고 하락 시 수익이 나는 풋옵션을 매수하여 지수 하락 방어 또는 하방 베팅 중입니다.';
  } else if (callNeg && putNeg) {
    code = 'SHORT_VOL';
    label = '양매도 박스권 전략 (콜 매도 + 풋 매도)';
    badge = 'pill-forecast';
    plainExplain = '콜·풋을 동시에 매도하여 지수가 큰 폭으로 오르거나 내리지 않고 일정 박스권에 갇히길 기대하는 프리미엄 수취 전략입니다.';
  } else if (callPos && putPos) {
    code = 'LONG_VOL';
    label = '양매수 변동성 확대 대비 (콜 매수 + 풋 매수)';
    badge = 'pill-analysis';
    plainExplain = '콜·풋을 모두 매수하여 어느 방향이든 큰 변동성(급등 또는 급락)이 나올 것에 대비하는 변동성 매수 포지션입니다.';
  } else if (syntheticDeltaScore > 15) {
    code = 'MILD_BULL';
    label = '완만한 상방 우위';
    badge = 'pill-up';
    plainExplain = '콜옵션·선물 합산 방향성이 상방(+) 우위를 보이고 있습니다.';
  } else if (syntheticDeltaScore < -15) {
    code = 'MILD_BEAR';
    label = '완만한 하방 경계';
    badge = 'pill-down';
    plainExplain = '풋옵션 매수 또는 선물·콜 매도 우위로 단기 하방 경계감이 형성되어 있습니다.';
  }

  return {
    code,
    label,
    badge,
    plainExplain,
    syntheticDeltaScore: Number(syntheticDeltaScore.toFixed(1))
  };
}

function buildOptionPayoffProfile(kpi200Price, cumCall, cumPut, cumFut) {
  // Generates an intuitive estimated expiration payoff curve around current KOSPI200 index
  // based on directional Call/Put/Futures net exposure (normalized for clear visual understanding)
  const center = kpi200Price || 340;
  const step = Math.max(2.5, Math.round((center * 0.01) * 2) / 2); // ~2.5pt steps
  const callStrike = Math.round((center * 1.015) / 2.5) * 2.5;
  const putStrike = Math.round((center * 0.985) / 2.5) * 2.5;

  // Weight coefficients (億円 scale -> normalized payoff index)
  const wCall = cumCall / 50; // positive = long call, negative = short call
  const wPut = cumPut / 50;   // positive = long put, negative = short put
  const wFut = cumFut / 2500; // futures delta contribution

  const points = [];
  for (let i = -8; i <= 8; i++) {
    const idx = Number((center + i * step).toFixed(1));
    const callIntrinsic = Math.max(0, idx - callStrike) - step * 0.55;
    const putIntrinsic = Math.max(0, putStrike - idx) - step * 0.55;
    const futPnl = (idx - center) * 0.55;
    const totalPayoff = Number(((wCall * callIntrinsic) + (wPut * putIntrinsic) + (wFut * futPnl)).toFixed(2));
    points.push({
      index: idx,
      payoff: totalPayoff,
      isCurrent: i === 0
    });
  }

  // Estimate sweet spot (max payoff zone)
  const bestPt = [...points].sort((a, b) => b.payoff - a.payoff)[0];
  return {
    currentIndex: center,
    callRefStrike: callStrike,
    putRefStrike: putStrike,
    favorableIndex: bestPt?.index ?? center,
    points
  };
}

function classifyFuturesStrategy(futContracts, futEok, kospiEok) {
  const c = futContracts ?? 0;
  const e = futEok ?? 0;
  const k = kospiEok ?? 0;

  let code = 'NEUTRAL';
  let label = '중립 · 방향성 탐색';
  let badge = 'pill';
  let plainExplain = '외국인 코스피200 선물 순매수·순매도 규모가 크지 않아 뚜렷한 방향성 쏠림이 관찰되지 않습니다.';

  const strongBull = c >= 1000 || e >= 1500;
  const mildBull = c >= 100 || e >= 150;
  const strongBear = c <= -1000 || e <= -1500;
  const mildBear = c <= -100 || e <= -150;

  if (strongBull && k >= 300) {
    code = 'STRONG_BULL';
    label = '강한 상방 베팅 (선물·현물 동반 매수)';
    badge = 'pill-up';
    plainExplain = '외국인이 코스피200 선물과 코스피 현물을 동시에 강하게 순매수하고 있어 지수 상승 및 대형주 수급에 매우 우호적인 구간입니다.';
  } else if (strongBull) {
    code = 'STRONG_BULL';
    label = '강한 상방 베팅 (선물 대량 순매수)';
    badge = 'pill-up';
    plainExplain = '외국인이 코스피200 선물을 대규모 순매수 중입니다. 프로그램 차익 매수 유입을 통해 코스피200 대형주 상방 압력으로 이어질 가능성이 높습니다.';
  } else if (strongBear && k <= -300) {
    code = 'STRONG_BEAR';
    label = '강한 하방 베팅 (선물·현물 동반 매도)';
    badge = 'pill-down';
    plainExplain = '외국인이 코스피200 선물과 코스피 현물을 동시에 대량 순매도하고 있어 지수 하방 압력 및 프로그램 매도 출회에 유의해야 합니다.';
  } else if (strongBear) {
    code = 'STRONG_BEAR';
    label = '강한 하방 경계 / 헤지 (선물 대량 순매도)';
    badge = 'pill-down';
    plainExplain = '외국인이 코스피200 선물을 대규모 순매도하며 하락 베팅 또는 현물 보유분 헤지에 나서고 있습니다. 단기 변동성 확대에 유의하세요.';
  } else if (mildBull && k <= -500) {
    code = 'HEDGE_MIXED';
    label = '현·선물 엇갈림 (선물 매수 · 현물 매도)';
    badge = 'pill-forecast';
    plainExplain = '외국인이 선물은 순매수하고 있으나 코스피 현물은 매도 우위입니다. 차익거래·리밸런싱 성격일 수 있어 방향성 확정 여부를 추가 관찰하세요.';
  } else if (mildBear && k >= 500) {
    code = 'HEDGE_MIXED';
    label = '현·선물 엇갈림 (현물 매수 · 선물 헤지)';
    badge = 'pill-forecast';
    plainExplain = '외국인이 코스피 현물을 매수하면서 선물은 매도로 헤지(위험 분산)하는 흐름입니다. 종목별 차별화 장세 가능성이 높습니다.';
  } else if (mildBull) {
    code = 'MILD_BULL';
    label = '완만한 상방 우위 (선물 순매수)';
    badge = 'pill-up';
    plainExplain = '외국인이 코스피200 선물에서 순매수 우위를 유지하며 완만한 상방 흐름을 형성하고 있습니다.';
  } else if (mildBear) {
    code = 'MILD_BEAR';
    label = '완만한 하방 경계 (선물 순매도)';
    badge = 'pill-down';
    plainExplain = '외국인이 코스피200 선물에서 순매도 우위를 보이고 있어 단기 상단 저항 및 눌림 가능성을 점검해야 합니다.';
  }

  return {
    code,
    label,
    badge,
    plainExplain,
    syntheticDeltaScore: Number((e / 100).toFixed(1))
  };
}

function classifySpotFuturesSync(futEok, kospiEok) {
  const f = futEok ?? 0;
  const k = kospiEok ?? 0;
  if (f >= 100 && k >= 200) return { code: 'BOTH_BUY', label: '현·선물 동반 순매수', badge: 'pill-up' };
  if (f <= -100 && k <= -200) return { code: 'BOTH_SELL', label: '현·선물 동반 순매도', badge: 'pill-down' };
  if (f >= 100 && k <= -200) return { code: 'FUT_BUY_SPOT_SELL', label: '선물 매수 · 현물 매도', badge: 'pill-forecast' };
  if (f <= -100 && k >= 200) return { code: 'SPOT_BUY_FUT_SELL', label: '현물 매수 · 선물 헤지', badge: 'pill-analysis' };
  return { code: 'NEUTRAL', label: '현·선물 혼조 / 탐색', badge: 'pill' };
}

function buildFuturesPayoffProfile(centerIndex, netContracts, netEok) {
  // KOSPI200 Futures multiplier = 250,000 KRW per 1pt = 0.0025 억원 per contract per 1pt
  const center = centerIndex || 350;
  const step = Math.max(2.5, Math.round((center * 0.008) * 2) / 2);
  // If contracts not provided, derive approx contracts from netEok / (center * 0.0025)
  const effectiveContracts = (typeof netContracts === 'number' && netContracts !== 0)
    ? netContracts
    : (center > 0 ? Math.round((netEok || 0) / (center * 0.0025)) : 0);

  const points = [];
  for (let i = -8; i <= 8; i++) {
    const idx = Number((center + i * step).toFixed(1));
    const pnlEok = Number(((idx - center) * effectiveContracts * 0.0025).toFixed(1));
    points.push({
      index: idx,
      payoff: pnlEok,
      isCurrent: i === 0
    });
  }
  const bestPt = [...points].sort((a, b) => b.payoff - a.payoff)[0];
  return {
    mode: 'futures',
    unit: '억원',
    currentIndex: center,
    netContracts: effectiveContracts,
    pnlPer10PtEok: Number((10 * effectiveContracts * 0.0025).toFixed(1)),
    favorableIndex: bestPt?.index ?? center,
    points
  };
}

export async function getForeignOptionsPosition() {
  const [indices, trend, krxPortal] = await Promise.all([
    fetchDomesticIndices().catch(() => []),
    fetchNaverInvestorOptionsTrend(),
    fetchKrxMainPortalData().catch(() => null)
  ]);

  const kpi200 = indices.find((x) => x.code === 'KPI200') || null;
  const futIdx = indices.find((x) => x.code === 'FUT') || null;
  const optionsAvailable = Boolean(trend.optionsAvailable);

  const dailyAsc = [...(trend.daily || [])].reverse(); // oldest -> newest
  const intradayAsc = [...(trend.intraday || [])].reverse();

  // Compute cumulative series (recent 20 trading days)
  let accCall = 0;
  let accPut = 0;
  let accFut = 0;
  let accFutContracts = 0;
  let accKospi = 0;
  const dailySeries = dailyAsc.map((row) => {
    const cVal = row.callForeign ?? 0;
    const pVal = row.putForeign ?? 0;
    const fVal = row.futForeign ?? 0;
    const fCon = row.futForeignContracts ?? 0;
    const kVal = row.kospiForeign ?? 0;
    accCall += cVal;
    accPut += pVal;
    accFut += fVal;
    accFutContracts += fCon;
    accKospi += kVal;
    return {
      date: row.label,
      bizdate: row.bizdate || null,
      callForeign: optionsAvailable ? cVal : null,
      putForeign: optionsAvailable ? pVal : null,
      futForeign: Number(fVal.toFixed(1)),
      futForeignContracts: row.futForeignContracts ?? null,
      futForeignBuyContracts: row.futForeignBuyContracts ?? null,
      futForeignSellContracts: row.futForeignSellContracts ?? null,
      futInst: Number((row.futInst ?? 0).toFixed(1)),
      futInstContracts: row.futInstContracts ?? null,
      futIndiv: Number((row.futIndiv ?? 0).toFixed(1)),
      futIndivContracts: row.futIndivContracts ?? null,
      futFinInvestContracts: row.futFinInvestContracts ?? null,
      futPensionContracts: row.futPensionContracts ?? null,
      callInst: optionsAvailable ? (row.callInst || 0) : null,
      putInst: optionsAvailable ? (row.putInst || 0) : null,
      callIndiv: optionsAvailable ? (row.callIndiv || 0) : null,
      putIndiv: optionsAvailable ? (row.putIndiv || 0) : null,
      kospiForeign: Number(kVal.toFixed(1)),
      kosdaqForeign: Number((row.kosdaqForeign ?? 0).toFixed(1)),
      cumCall: optionsAvailable ? Number(accCall.toFixed(1)) : null,
      cumPut: optionsAvailable ? Number(accPut.toFixed(1)) : null,
      cumFut: Number(accFut.toFixed(1)),
      cumFutContracts: accFutContracts,
      cumKospi: Number(accKospi.toFixed(1)),
      netDirection: optionsAvailable ? Number((cVal - pVal).toFixed(1)) : Number(fVal.toFixed(1))
    };
  });

  const intradaySeries = intradayAsc.map((row) => ({
    time: row.label,
    callForeign: optionsAvailable ? (row.callForeign || 0) : null,
    putForeign: optionsAvailable ? (row.putForeign || 0) : null,
    futForeign: Number((row.futForeign ?? 0).toFixed(1)),
    futForeignContracts: row.futForeignContracts ?? null,
    futForeignBuyContracts: row.futForeignBuyContracts ?? null,
    futForeignSellContracts: row.futForeignSellContracts ?? null,
    futInst: Number((row.futInst ?? 0).toFixed(1)),
    futInstContracts: row.futInstContracts ?? null,
    futIndiv: Number((row.futIndiv ?? 0).toFixed(1)),
    futIndivContracts: row.futIndivContracts ?? null,
    kospiForeign: row.kospiForeign !== null && row.kospiForeign !== undefined ? Number(row.kospiForeign.toFixed(1)) : null,
    netDirection: optionsAvailable ? Number(((row.callForeign || 0) - (row.putForeign || 0)).toFixed(1)) : Number((row.futForeign ?? 0).toFixed(1))
  }));

  // Latest values: prefer intraday latest if present, otherwise daily latest
  const latestDay = dailySeries[dailySeries.length - 1] || null;
  const latestIntra = intradaySeries[intradaySeries.length - 1] || null;

  const todayCall = optionsAvailable ? (latestIntra ? latestIntra.callForeign : (latestDay?.callForeign ?? 0)) : null;
  const todayPut = optionsAvailable ? (latestIntra ? latestIntra.putForeign : (latestDay?.putForeign ?? 0)) : null;
  const todayFut = latestIntra ? latestIntra.futForeign : (latestDay?.futForeign ?? 0);
  const todayFutContracts = latestIntra ? latestIntra.futForeignContracts : (latestDay?.futForeignContracts ?? null);
  const todayFutBuyContracts = latestIntra ? latestIntra.futForeignBuyContracts : (latestDay?.futForeignBuyContracts ?? null);
  const todayFutSellContracts = latestIntra ? latestIntra.futForeignSellContracts : (latestDay?.futForeignSellContracts ?? null);
  const todayFutInst = latestIntra ? latestIntra.futInst : (latestDay?.futInst ?? 0);
  const todayFutInstContracts = latestIntra ? latestIntra.futInstContracts : (latestDay?.futInstContracts ?? null);
  const todayFutIndiv = latestIntra ? latestIntra.futIndiv : (latestDay?.futIndiv ?? 0);
  const todayFutIndivContracts = latestIntra ? latestIntra.futIndivContracts : (latestDay?.futIndivContracts ?? null);

  const todayKospiForeign = trend.latestKospiIntraday
    ? trend.latestKospiIntraday.kospiForeign
    : (latestDay?.kospiForeign ?? 0);
  const todayKospiTimeLabel = trend.latestKospiIntraday
    ? `장중 ${trend.latestKospiIntraday.time}`
    : (latestDay?.date || '-');
  const todayKosdaqForeign = latestDay?.kosdaqForeign ?? 0;

  const latestTimeLabel = latestIntra
    ? `장중 ${latestIntra.time} (선물 20분 지연)`
    : (latestDay?.date || '데이터 없음');

  const last5 = dailySeries.slice(-5);
  const cum5dCall = optionsAvailable ? Number(last5.reduce((a, b) => a + (b.callForeign || 0), 0).toFixed(1)) : null;
  const cum5dPut = optionsAvailable ? Number(last5.reduce((a, b) => a + (b.putForeign || 0), 0).toFixed(1)) : null;
  const cum5dFut = Number(last5.reduce((a, b) => a + (b.futForeign || 0), 0).toFixed(1));
  const cum5dFutContracts = last5.some((b) => b.futForeignContracts !== null)
    ? last5.reduce((a, b) => a + (b.futForeignContracts || 0), 0)
    : null;
  const cum5dKospiForeign = Number(last5.reduce((a, b) => a + (b.kospiForeign || 0), 0).toFixed(1));

  const cum20dCall = optionsAvailable ? Number(accCall.toFixed(1)) : null;
  const cum20dPut = optionsAvailable ? Number(accPut.toFixed(1)) : null;
  const cum20dFut = Number(accFut.toFixed(1));
  const cum20dFutContracts = dailySeries.some((b) => b.futForeignContracts !== null) ? accFutContracts : null;
  const cum20dKospiForeign = Number(accKospi.toFixed(1));

  const todayStrategy = optionsAvailable
    ? classifyOptionsStrategy(todayCall, todayPut, todayFut)
    : classifyFuturesStrategy(todayFutContracts, todayFut, todayKospiForeign);
  const cumStrategy = optionsAvailable
    ? classifyOptionsStrategy(cum5dCall, cum5dPut, cum5dFut)
    : classifyFuturesStrategy(cum5dFutContracts, cum5dFut, cum5dKospiForeign);

  const spotFuturesSync = classifySpotFuturesSync(todayFut, todayKospiForeign);

  const payoff = optionsAvailable
    ? buildOptionPayoffProfile(kpi200?.price || 350, cum5dCall || todayCall, cum5dPut || todayPut, cum5dFut || todayFut)
    : buildFuturesPayoffProfile(futIdx?.price || kpi200?.price || 350, cum5dFutContracts ?? todayFutContracts ?? 0, cum5dFut || todayFut);

  // KRX Official Portal Futures cross-check
  const krxFuMarket = krxPortal?.investorFlow?.markets?.FU || null;
  const krxFutures = krxFuMarket?.rows?.length
    ? {
        baseDate: krxPortal?.investorFlow?.baseDate || null,
        unit: krxFuMarket.unit || '억원',
        rows: krxFuMarket.rows
      }
    : null;

  // ---------- Change Detection & Persistent History ----------
  const hist = loadOptionsHistory();
  const prev = hist.lastSnapshot;
  const kst = kstNowParts();

  const currentSnap = {
    capturedAt: new Date().toISOString(),
    capturedAtKst: kst.kstFull,
    timeLabel: latestTimeLabel,
    optionsAvailable,
    todayCall,
    todayPut,
    todayFut,
    todayFutContracts,
    todayKospiForeign,
    strategyCode: todayStrategy.code,
    strategyLabel: todayStrategy.label,
    kpi200Price: kpi200?.price ?? null,
    futPrice: futIdx?.price ?? null
  };

  let latestChange = null;
  if (trend.ok) {
    const futConText = todayFutContracts !== null ? `${todayFutContracts >= 0 ? '+' : ''}${todayFutContracts.toLocaleString()}계약 (` : '';
    const futConEnd = todayFutContracts !== null ? ')' : '';
    if (!prev) {
      latestChange = {
        id: `opt_${Date.now()}`,
        detectedAt: currentSnap.capturedAt,
        detectedAtKst: currentSnap.capturedAtKst,
        severity: 'INFO',
        type: 'INIT',
        summary: optionsAvailable
          ? `초기 외국인 파생 포지션 감시 시작 — ${todayStrategy.label} (콜 ${todayCall >= 0 ? '+' : ''}${todayCall}억 / 풋 ${todayPut >= 0 ? '+' : ''}${todayPut}억 / 선물 ${todayFut >= 0 ? '+' : ''}${todayFut}억)`
          : `외국인 선물 포지션 감시 시작 — ${todayStrategy.label} (선물 ${futConText}${todayFut >= 0 ? '+' : ''}${todayFut}억${futConEnd} · 코스피 현물 ${todayKospiForeign >= 0 ? '+' : ''}${todayKospiForeign}억)`,
        deltas: { call: 0, put: 0, fut: 0, futContracts: 0, kospi: 0 },
        prevStrategy: null,
        newStrategy: todayStrategy.label
      };
      hist.changeLog.unshift(latestChange);
      hist.lastSnapshot = currentSnap;
      saveOptionsHistory(hist);
    } else {
      const dCall = optionsAvailable ? Number(((todayCall ?? 0) - (prev.todayCall ?? 0)).toFixed(1)) : 0;
      const dPut = optionsAvailable ? Number(((todayPut ?? 0) - (prev.todayPut ?? 0)).toFixed(1)) : 0;
      const dFut = Number((todayFut - (prev.todayFut ?? 0)).toFixed(1));
      const dFutCon = (todayFutContracts !== null && prev.todayFutContracts !== null && prev.todayFutContracts !== undefined)
        ? (todayFutContracts - prev.todayFutContracts)
        : 0;
      const dKospi = Number((todayKospiForeign - (prev.todayKospiForeign ?? 0)).toFixed(1));

      const strategyChanged = prev.strategyCode !== todayStrategy.code;
      const numericChanged = optionsAvailable
        ? (Math.abs(dCall) >= 1 || Math.abs(dPut) >= 1 || Math.abs(dFut) >= 50)
        : (Math.abs(dFutCon) >= 80 || Math.abs(dFut) >= 100 || Math.abs(dKospi) >= 250);

      if (strategyChanged || numericChanged) {
        const parts = [];
        if (strategyChanged) parts.push(`포지션 전환: [${prev.strategyLabel}] → [${todayStrategy.label}]`);
        if (optionsAvailable && Math.abs(dCall) >= 1) parts.push(`콜옵션 ${dCall > 0 ? '+' : ''}${dCall}억 변화 (현재 ${todayCall >= 0 ? '+' : ''}${todayCall}억)`);
        if (optionsAvailable && Math.abs(dPut) >= 1) parts.push(`풋옵션 ${dPut > 0 ? '+' : ''}${dPut}억 변화 (현재 ${todayPut >= 0 ? '+' : ''}${todayPut}억)`);
        if (Math.abs(dFutCon) >= 80 || Math.abs(dFut) >= 100) {
          parts.push(`외국인 선물 ${dFutCon ? `${dFutCon > 0 ? '+' : ''}${dFutCon.toLocaleString()}계약 / ` : ''}${dFut > 0 ? '+' : ''}${dFut}억 변화 (현재 ${futConText}${todayFut >= 0 ? '+' : ''}${todayFut}억${futConEnd})`);
        }
        if (Math.abs(dKospi) >= 250) {
          parts.push(`코스피 현물 ${dKospi > 0 ? '+' : ''}${dKospi}억 변화 (현재 ${todayKospiForeign >= 0 ? '+' : ''}${todayKospiForeign}억)`);
        }

        latestChange = {
          id: `opt_${Date.now()}`,
          detectedAt: currentSnap.capturedAt,
          detectedAtKst: currentSnap.capturedAtKst,
          severity: strategyChanged || Math.abs(dFutCon) >= 500 || Math.abs(dFut) >= 800 ? 'ALERT' : 'UPDATE',
          type: strategyChanged ? 'STRATEGY_SHIFT' : 'POSITION_CHANGE',
          summary: parts.join(' · '),
          deltas: { call: dCall, put: dPut, fut: dFut, futContracts: dFutCon, kospi: dKospi },
          prevStrategy: prev.strategyLabel,
          newStrategy: todayStrategy.label
        };
        hist.changeLog.unshift(latestChange);
        hist.changeLog = hist.changeLog.slice(0, 40);
        hist.lastSnapshot = currentSnap;
        saveOptionsHistory(hist);
      }
    }
  }

  return {
    ok: trend.ok,
    optionsAvailable,
    optionsUnavailableReason: trend.optionsUnavailableReason || null,
    asOf: new Date().toISOString(),
    asOfKst: kst.kstFull,
    unit: '억원',
    source: trend.source,
    sourceUrl: trend.sourceUrl,
    error: trend.error || null,
    indices: {
      kpi200: kpi200 ? { price: kpi200.price, priceText: kpi200.priceText, changeRate: kpi200.changeRate } : null,
      futures: futIdx ? { price: futIdx.price, priceText: futIdx.priceText, changeRate: futIdx.changeRate, delayTimeName: futIdx.delayTimeName || null } : null
    },
    krxFutures,
    current: {
      timeLabel: latestTimeLabel,
      todayCall,
      todayPut,
      todayFut,
      todayFutContracts,
      todayFutBuyContracts,
      todayFutSellContracts,
      todayFutInst,
      todayFutInstContracts,
      todayFutIndiv,
      todayFutIndivContracts,
      todayKospiForeign,
      todayKospiTimeLabel,
      todayKosdaqForeign,
      cum5dCall,
      cum5dPut,
      cum5dFut,
      cum5dFutContracts,
      cum5dKospiForeign,
      cum20dCall,
      cum20dPut,
      cum20dFut,
      cum20dFutContracts,
      cum20dKospiForeign,
      todayStrategy,
      cumStrategy,
      spotFuturesSync,
      callPutSpread: optionsAvailable ? Number(((todayCall ?? 0) - (todayPut ?? 0)).toFixed(1)) : null,
      deltasFromPrev: latestChange?.deltas || { call: 0, put: 0, fut: 0, futContracts: 0, kospi: 0 }
    },
    dailySeries,
    intradaySeries,
    payoff,
    latestChangeId: hist.changeLog[0]?.id || null,
    hasNewChange: Boolean(latestChange && latestChange.type !== 'INIT'),
    latestChange: latestChange || hist.changeLog[0] || null,
    changeLog: hist.changeLog.slice(0, 25)
  };
}

// =========================================================================
// 4. MORNING STRONG STOCKS & TODAY'S STRONG THEME STOCKS MONITOR
// =========================================================================
let prevMorningSnapshot = new Map(); // code -> { rank, changeRate, price, tradingValueMillion }

export async function getMorningWatch() {
  const kst = kstNowParts();
  const [rankings, volTop, rawThemes] = await Promise.all([
    fetchDomesticRankings().catch(() => ({ rising: [], falling: [], tradingValueTop: [], daumRising: [] })),
    fetchVolumeTopRankings().catch(() => []),
    fetchThemes().catch(() => [])
  ]);

  // 1) Morning Strong Movers: combine rising + high trading value + high volume
  const merged = new Map();
  for (const s of [...rankings.rising, ...rankings.tradingValueTop, ...volTop]) {
    if (isEtfOrEtn(s)) continue;
    if (s.tradeStop) continue;
    if ((s.changeRate ?? 0) < 3.0) continue; // 최소 +3% 이상 강세 종목만 감시
    if (!merged.has(s.code)) merged.set(s.code, s);
  }

  const scored = [...merged.values()].map((s) => {
    const rate = s.changeRate ?? 0;
    const valEok = (s.tradingValueMillion ?? 0) / 100; // 억원
    // Morning momentum strength score (0 ~ 100)
    const rateScore = Math.min(48, rate * 1.6);
    const valScore = Math.min(35, Math.log10(Math.max(1, valEok) + 1) * 11);
    const upperBonus = s.isUpperLimit ? 15 : rate >= 15 ? 8 : 0;
    const strengthScore = Math.min(100, Math.round(rateScore + valScore + upperBonus));

    let strengthTag = '강세 상승';
    if (s.isUpperLimit) strengthTag = '🔥 상한가 도달';
    else if (rate >= 18) strengthTag = '⚡ 초강세 급등';
    else if (rate >= 10 && valEok >= 300) strengthTag = '🚀 주도주 급등';
    else if (valEok >= 1000) strengthTag = '💰 대형 자금유입';

    return {
      ...s,
      tradingValueEok: Math.round(valEok),
      strengthScore,
      strengthTag
    };
  });

  scored.sort((a, b) => b.strengthScore - a.strengthScore || (b.changeRate ?? 0) - (a.changeRate ?? 0));
  const strongStocks = scored.slice(0, 35).map((s, idx) => {
    const rank = idx + 1;
    const prev = prevMorningSnapshot.get(s.code);
    const isNewEntry = prevMorningSnapshot.size > 0 && !prev;
    const rankDelta = prev ? prev.rank - rank : 0; // positive = moved up
    const rateDelta = prev && prev.changeRate !== null && s.changeRate !== null
      ? Number((s.changeRate - prev.changeRate).toFixed(2))
      : 0;
    return {
      ...s,
      rank,
      isNewEntry,
      rankDelta,
      rateDelta
    };
  });

  // Update snapshot for next poll delta tracking
  const nextSnap = new Map();
  for (const s of strongStocks) {
    nextSnap.set(s.code, { rank: s.rank, changeRate: s.changeRate, price: s.price, tradingValueMillion: s.tradingValueMillion });
  }
  prevMorningSnapshot = nextSnap;

  // 2) Today's Strong Theme Rankings (TOP 20 ranked themes + TOP 12 embedded with 대장주 & 강세 종목!)
  const rankedThemesAll = [...rawThemes]
    .filter((t) => t.changeRate !== null && t.changeRate !== undefined)
    .sort((a, b) => (b.changeRate ?? -999) - (a.changeRate ?? -999));

  const top20Themes = rankedThemesAll.slice(0, 20);
  const top12Detailed = [];

  for (let i = 0; i < Math.min(12, top20Themes.length); i += 6) {
    const batch = top20Themes.slice(i, i + 6);
    const res = await Promise.all(
      batch.map(async (theme, bIdx) => {
        const rank = i + bIdx + 1;
        const riseRatioPct = theme.totalCount ? Math.round(((theme.riseCount || 0) / theme.totalCount) * 100) : 0;
        try {
          const allStocks = await fetchThemeStocks(theme.no, false);
          const strongOnly = allStocks.filter((st) => st.isStrongMover);
          return {
            rank,
            ...theme,
            riseRatioPct,
            strongCount: strongOnly.length,
            leaderStock: allStocks[0] || null,
            stocks: allStocks.slice(0, 5)
          };
        } catch {
          return {
            rank,
            ...theme,
            riseRatioPct,
            strongCount: 0,
            leaderStock: null,
            stocks: []
          };
        }
      })
    );
    top12Detailed.push(...res);
  }

  const extraRankThemes = top20Themes.slice(12).map((theme, idx) => ({
    rank: 13 + idx,
    ...theme,
    riseRatioPct: theme.totalCount ? Math.round(((theme.riseCount || 0) / theme.totalCount) * 100) : 0,
    strongCount: null,
    leaderStock: null,
    stocks: []
  }));

  const cachedMacro = getLatestCachedMacroIssues('today');
  const cachedIssues = cachedMacro
    ? [...(cachedMacro.domesticTop5 || []), ...(cachedMacro.globalTop5 || [])]
    : [];
  const annotatedTop12 = annotateRelatedThemes(top12Detailed, cachedIssues);
  const strongThemeCards = [...annotatedTop12, ...extraRankThemes];

  // Market phase helper (KRX + Nextrade NXT 08:00~20:00 full coverage)
  const marketSession = rankings.marketSession || getKstMarketSession();
  const hhmm = marketSession.hhmm;
  let sessionNote = '정규장 마감 후 (최근 거래일 강세 종목 기준)';
  if (!marketSession.isWeekend) {
    if (hhmm >= 800 && hhmm < 850) {
      sessionNote = rankings.isNxtApplied
        ? '🌅 NXT 프리마켓 실시간 개장 (08:00~08:50) — 넥스트레이드 실시간 시세 자동 반영 중'
        : '🌅 NXT 프리마켓 구간 (08:00~08:50) — 데이터 연동 대기 중';
    } else if (hhmm >= 850 && hhmm < 900) {
      sessionNote = '🌅 NXT 프리마켓 마감 · KRX 장전 동시호가 모니터링 구간 (08:50~09:00)';
    } else if (hhmm >= 900 && hhmm <= 1030) {
      sessionNote = '🔥 장 초반 아침 강세 주도주 집중 포착 구간 (09:00~10:30)';
    } else if (hhmm > 1030 && hhmm < 1530) {
      sessionNote = '📈 정규장 실시간 강세 종목·테마 감시 중 (09:00~15:30)';
    } else if (hhmm >= 1530 && hhmm <= 2000) {
      sessionNote = '🌙 NXT 애프터마켓 실시간 개장 (15:30~20:00) — 장후 거래 시세 자동 반영 중';
    }
  }

  return {
    asOf: new Date().toISOString(),
    asOfKst: kst.kstFull,
    marketSession,
    exchangeSource: rankings.exchangeSource || 'KRX',
    isNxtApplied: Boolean(rankings.isNxtApplied),
    sessionNote,
    summary: {
      strongCount: strongStocks.length,
      upperLimitCount: strongStocks.filter((s) => s.isUpperLimit).length,
      surge10Count: strongStocks.filter((s) => (s.changeRate ?? 0) >= 10).length,
      highValCount: strongStocks.filter((s) => s.tradingValueEok >= 300).length,
      newEntryCount: strongStocks.filter((s) => s.isNewEntry).length,
      risingThemeCount: rankedThemesAll.filter((t) => (t.changeRate ?? 0) > 0).length,
      topThemes3: strongThemeCards.slice(0, 3).map((t) => ({ rank: t.rank, no: t.no, name: t.name, changeRate: t.changeRate })),
      topThemeName: strongThemeCards[0]?.name || '-',
      topThemeRate: strongThemeCards[0]?.changeRate ?? null
    },
    strongStocks,
    strongThemeCards
  };
}

// =========================================================================
// 5. 20+ DAY UPPER-LIMIT (상한가) WATCHLIST & PULLBACK (눌림목) DETECTOR
// =========================================================================
function loadUpperLimitWatchlist() {
  try {
    if (fs.existsSync(UPPER_LIMIT_WATCH_PATH)) {
      return JSON.parse(fs.readFileSync(UPPER_LIMIT_WATCH_PATH, 'utf-8'));
    }
  } catch { /* ignore */ }
  return { customCodes: [], recordedStocks: {} };
}

function saveUpperLimitWatchlist(store) {
  try {
    fs.writeFileSync(UPPER_LIMIT_WATCH_PATH, JSON.stringify(store, null, 2), 'utf-8');
  } catch (e) {
    console.error('[UpperLimit Store Save Error]', e.message);
  }
}

export async function addPullbackWatchStock(codeInput) {
  const cleanCode = String(codeInput || '').replace(/^A/i, '').trim();
  if (!/^[A-Za-z0-9]{5,8}$/.test(cleanCode)) {
    throw new Error('유효한 6자리 종목코드를 입력해주세요.');
  }
  const store = loadUpperLimitWatchlist();
  if (!store.customCodes.includes(cleanCode)) {
    store.customCodes.unshift(cleanCode);
    store.customCodes = store.customCodes.slice(0, 50);
  }
  try {
    const basic = await fetchStockBasic(cleanCode);
    store.recordedStocks[cleanCode] = {
      code: cleanCode,
      name: basic.name,
      market: basic.market,
      addedAt: new Date().toISOString(),
      manual: true
    };
  } catch {
    store.recordedStocks[cleanCode] = {
      code: cleanCode,
      name: cleanCode,
      market: 'KRX',
      addedAt: new Date().toISOString(),
      manual: true
    };
  }
  saveUpperLimitWatchlist(store);
  return store.recordedStocks[cleanCode];
}

export function removePullbackWatchStock(codeInput) {
  const cleanCode = String(codeInput || '').replace(/^A/i, '').trim();
  const store = loadUpperLimitWatchlist();
  store.customCodes = store.customCodes.filter((c) => c !== cleanCode);
  delete store.recordedStocks[cleanCode];
  saveUpperLimitWatchlist(store);
  return { ok: true, code: cleanCode };
}

function analyzeUpperLimitAndPullback(code, name, market, rawCandles, isManual = false) {
  if (!Array.isArray(rawCandles) || rawCandles.length < 15) return null;

  const candles = [...rawCandles]
    .filter((c) => typeof c.closePrice === 'number' && c.closePrice > 0)
    .sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)));

  const n = candles.length;
  const lookbackStart = Math.max(1, n - 65); // scan up to 65 trading days (~3 months)

  // Detect all upper-limit (상한가) or near-upper-limit (>=28.5% close or >=29.5% intraday high with >=20% close) events
  const limitEvents = [];
  for (let i = lookbackStart; i < n; i++) {
    const prevClose = candles[i - 1].closePrice;
    const c = candles[i];
    if (!prevClose) continue;
    const closeRet = ((c.closePrice - prevClose) / prevClose) * 100;
    const highRet = (((c.highPrice || c.closePrice) - prevClose) / prevClose) * 100;
    const isFullLimit = closeRet >= 28.5;
    const isTouchLimit = !isFullLimit && highRet >= 29.0 && closeRet >= 18.0;
    if (isFullLimit || isTouchLimit) {
      limitEvents.push({
        idx: i,
        date: `${String(c.localDate).slice(0, 4)}-${String(c.localDate).slice(4, 6)}-${String(c.localDate).slice(6, 8)}`,
        daysAgo: n - 1 - i,
        closeRet: Number(closeRet.toFixed(2)),
        highRet: Number(highRet.toFixed(2)),
        open: c.openPrice || c.closePrice,
        high: c.highPrice || c.closePrice,
        low: c.lowPrice || c.closePrice,
        close: c.closePrice,
        volume: c.accumulatedTradingVolume || 0,
        type: isFullLimit ? '상한가 마감' : '상한가 터치(20%↑)'
      });
    }
  }

  if (limitEvents.length === 0 && !isManual) return null;

  const tech = computeTechnicals(candles);
  const last = candles[n - 1];
  const prevDay = candles[n - 2];
  const lastClose = last.closePrice;
  const todayChangeRate = prevDay?.closePrice
    ? Number((((lastClose - prevDay.closePrice) / prevDay.closePrice) * 100).toFixed(2))
    : 0;

  // Use the most recent upper-limit event as reference (or highest surge day if manually added without limit-up)
  let refEvent = limitEvents[limitEvents.length - 1] || null;
  if (!refEvent && isManual) {
    // Pick strongest positive candle in last 60 days as reference for manual watch
    let bestIdx = n - 1;
    let bestRet = -999;
    for (let i = lookbackStart; i < n; i++) {
      const r = ((candles[i].closePrice - candles[i - 1].closePrice) / candles[i - 1].closePrice) * 100;
      if (r > bestRet) { bestRet = r; bestIdx = i; }
    }
    const c = candles[bestIdx];
    refEvent = {
      idx: bestIdx,
      date: `${String(c.localDate).slice(0, 4)}-${String(c.localDate).slice(4, 6)}-${String(c.localDate).slice(6, 8)}`,
      daysAgo: n - 1 - bestIdx,
      closeRet: Number(bestRet.toFixed(2)),
      highRet: Number(bestRet.toFixed(2)),
      open: c.openPrice || c.closePrice,
      high: c.highPrice || c.closePrice,
      low: c.lowPrice || c.closePrice,
      close: c.closePrice,
      volume: c.accumulatedTradingVolume || 0,
      type: '수동감시 기준봉'
    };
  }

  const afterCandles = candles.slice(refEvent.idx);
  const peakHigh = Math.max(...afterCandles.map((c) => c.highPrice || c.closePrice));
  const pullbackFromPeakPct = Number((((lastClose - peakHigh) / peakHigh) * 100).toFixed(2)); // negative number e.g. -14.2
  const refMidpoint = Math.round((refEvent.open + refEvent.close) / 2);
  const refBase = refEvent.open;

  // Recent 2-day avg volume vs upper-limit day volume
  const recentVolAvg = n >= 3
    ? (candles[n - 1].accumulatedTradingVolume + candles[n - 2].accumulatedTradingVolume) / 2
    : candles[n - 1].accumulatedTradingVolume;
  const volVsLimitPct = refEvent.volume > 0 ? Number(((recentVolAvg / refEvent.volume) * 100).toFixed(1)) : null;

  // Moving average proximity
  const ma5 = tech.ma?.ma5;
  const ma10 = tech.ma?.ma10;
  const ma20 = tech.ma?.ma20;
  const distPct = (maVal) => (maVal ? Number((((lastClose - maVal) / maVal) * 100).toFixed(2)) : null);
  const distMa5 = distPct(ma5);
  const distMa10 = distPct(ma10);
  const distMa20 = distPct(ma20);

  let supportZoneTag = '이평선 이격';
  if (distMa5 !== null && distMa5 >= -2.5 && distMa5 <= 3.5) supportZoneTag = '5일선 눌림 지지';
  else if (distMa10 !== null && distMa10 >= -3.0 && distMa10 <= 3.5) supportZoneTag = '10일선 눌림 지지';
  else if (distMa20 !== null && distMa20 >= -3.5 && distMa20 <= 4.5) supportZoneTag = '20일선 핵심 지지';
  else if (distMa20 !== null && distMa20 < -3.5) supportZoneTag = '20일선 하회 (주의)';
  else if (distMa5 !== null && distMa5 > 6) supportZoneTag = '단기 고점 이격 (과열)';

  // ---------- Pullback (눌림목) Scoring (0 ~ 100) ----------
  let score = 0;
  const signals = [];
  const risks = [];

  // 1) Healthy Retracement Depth (-6% ~ -26% from post-limit peak)
  if (pullbackFromPeakPct <= -7 && pullbackFromPeakPct >= -24) {
    score += 30;
    signals.push(`고점 대비 ${pullbackFromPeakPct}% 건전한 가격 조정 구간`);
  } else if (pullbackFromPeakPct < -24 && pullbackFromPeakPct >= -33) {
    score += 18;
    signals.push(`고점 대비 ${pullbackFromPeakPct}% 깊은 눌림 (반등 지지 확인 필요)`);
  } else if (pullbackFromPeakPct > -7) {
    score += 5;
    risks.push(`고점 대비 ${pullbackFromPeakPct}% — 아직 충분한 눌림 미형성 (단기 고점권)`);
  } else {
    risks.push(`고점 대비 ${pullbackFromPeakPct}% 급락 — 추세 훼손 가능성 주의`);
  }

  // 2) Moving Average Support (MA5 / MA10 / MA20)
  const nearMa20 = distMa20 !== null && distMa20 >= -3.0 && distMa20 <= 4.5;
  const nearMa10 = distMa10 !== null && distMa10 >= -2.5 && distMa10 <= 3.5;
  const nearMa5 = distMa5 !== null && distMa5 >= -2.0 && distMa5 <= 3.0;
  if (nearMa20) {
    score += 26;
    signals.push(`20일선(${ma20?.toLocaleString()}원, 이격 ${distMa20 > 0 ? '+' : ''}${distMa20}%) 핵심 지지대 근접`);
  } else if (nearMa10) {
    score += 24;
    signals.push(`10일선(${ma10?.toLocaleString()}원, 이격 ${distMa10 > 0 ? '+' : ''}${distMa10}%) 단기 눌림 지지`);
  } else if (nearMa5) {
    score += 18;
    signals.push(`5일선(${ma5?.toLocaleString()}원, 이격 ${distMa5 > 0 ? '+' : ''}${distMa5}%) 초단기 눌림`);
  } else if (distMa20 !== null && distMa20 < -3.5) {
    risks.push(`20일선(${ma20?.toLocaleString()}원) 이탈 (${distMa20}%)`);
  }

  // 3) Volume Contraction (거래량 급감 = 세력 이탈 없는 건전한 조정)
  if (volVsLimitPct !== null && refEvent.daysAgo >= 2) {
    if (volVsLimitPct <= 35) {
      score += 22;
      signals.push(`최근 거래량이 상한가 당일 대비 ${volVsLimitPct}%로 급감 (매물 소화 양호)`);
    } else if (volVsLimitPct <= 55) {
      score += 14;
      signals.push(`거래량 감소 중 (상한가 대비 ${volVsLimitPct}%)`);
    } else if (volVsLimitPct >= 90) {
      risks.push(`조정 구간 거래량 과다 (상한가 대비 ${volVsLimitPct}%) — 차익실현 출회 경계`);
    }
  }

  // 4) Upper-limit candle base/midpoint defense
  if (lastClose >= refMidpoint) {
    score += 14;
    signals.push(`상한가 기준봉 중심가(${refMidpoint.toLocaleString()}원) 이상 방어 중`);
  } else if (lastClose >= refBase) {
    score += 8;
    signals.push(`상한가 기준봉 시가(${refBase.toLocaleString()}원) 지지 유지`);
  } else {
    risks.push(`상한가 기준봉 시가(${refBase.toLocaleString()}원) 하회 — 기준봉 훼손 주의`);
  }

  // 5) RSI cooling
  if (tech.rsi14 !== null) {
    if (tech.rsi14 >= 40 && tech.rsi14 <= 64) {
      score += 8;
      signals.push(`RSI(14) ${tech.rsi14} — 과열 해소 후 재상승 여력 구간`);
    } else if (tech.rsi14 >= 75) {
      risks.push(`RSI(14) ${tech.rsi14} 과매수 과열`);
    }
  }

  let status = 'WATCH';
  let statusLabel = '눌림 관찰';
  let statusPill = 'pill-forecast';
  if (refEvent.daysAgo === 0 || (pullbackFromPeakPct > -5 && (tech.rsi14 ?? 50) >= 68)) {
    status = 'OVERHEATED';
    statusLabel = '고점/과열권 (눌림 대기)';
    statusPill = 'pill-up';
  } else if (score >= 68 && lastClose >= refBase) {
    status = 'PULLBACK_STRONG';
    statusLabel = '강력 눌림목 포착';
    statusPill = 'pill-fact';
  } else if (score >= 48) {
    status = 'PULLBACK_WATCH';
    statusLabel = '눌림목 진행중';
    statusPill = 'pill-analysis';
  } else {
    status = 'BROKEN';
    statusLabel = '추세 이탈/주의';
    statusPill = 'pill-down';
  }

  // Mini chart series (last 35 candles with limit-up date marker)
  const limitDatesSet = new Set(limitEvents.map((e) => e.date));
  const miniSeries = (tech.chartSeries || []).slice(-35).map((pt) => ({
    ...pt,
    isLimitUp: limitDatesSet.has(pt.date)
  }));

  return {
    code,
    name,
    market,
    isManual,
    price: lastClose,
    priceText: lastClose.toLocaleString('ko-KR'),
    todayChangeRate,
    limitCount: limitEvents.length,
    latestLimit: refEvent,
    allLimitDates: limitEvents.map((e) => ({ date: e.date, daysAgo: e.daysAgo, closeRet: e.closeRet, type: e.type })),
    peakHigh,
    pullbackFromPeakPct,
    volVsLimitPct,
    supportZoneTag,
    ma: { ma5, ma10, ma20, distMa5, distMa10, distMa20 },
    refMidpoint,
    refBase,
    rsi14: tech.rsi14,
    pullbackScore: Math.min(100, score),
    status,
    statusLabel,
    statusPill,
    signals,
    risks,
    miniSeries,
    links: buildStockLinks(code)
  };
}

export async function getUpperLimitPullbackMonitor() {
  const store = loadUpperLimitWatchlist();
  const [rankings, volTop] = await Promise.all([
    fetchDomesticRankings().catch(() => ({ rising: [], falling: [], tradingValueTop: [] })),
    fetchVolumeTopRankings().catch(() => [])
  ]);

  // Auto-record any stock hitting upper limit today into persistent watchlist
  let storeUpdated = false;
  for (const s of rankings.rising) {
    if (!isEtfOrEtn(s) && (s.isUpperLimit || (s.changeRate ?? 0) >= 28.5)) {
      if (!store.recordedStocks[s.code]) {
        store.recordedStocks[s.code] = {
          code: s.code,
          name: s.name,
          market: s.market,
          addedAt: new Date().toISOString(),
          manual: false
        };
        storeUpdated = true;
      }
    }
  }
  if (storeUpdated) saveUpperLimitWatchlist(store);

  // Build scan candidate pool: persistent watchlist + custom user codes + today's high-volume/active/rising/falling movers
  const candidateMap = new Map();
  for (const [code, info] of Object.entries(store.recordedStocks || {})) {
    candidateMap.set(code, { code, name: info.name, market: info.market || 'KRX', isManual: Boolean(info.manual) });
  }
  const marketScanPool = [
    ...rankings.rising.slice(0, 28),
    ...volTop.slice(0, 24),
    ...rankings.tradingValueTop.slice(0, 18),
    ...rankings.falling.slice(0, 14) // pullback candidates often appear in today's dip/falling list!
  ];
  for (const s of marketScanPool) {
    if (isEtfOrEtn(s) || s.tradeStop) continue;
    if (!candidateMap.has(s.code)) {
      candidateMap.set(s.code, { code: s.code, name: s.name, market: s.market, isManual: false });
    }
  }

  const candidates = [...candidateMap.values()].slice(0, 60);
  const detected = [];

  for (let i = 0; i < candidates.length; i += 8) {
    const batch = candidates.slice(i, i + 8);
    const results = await Promise.all(
      batch.map(async (c) => {
        try {
          const candles = await fetchStockDailyCandles(c.code, 105);
          return analyzeUpperLimitAndPullback(c.code, c.name, c.market, candles, c.isManual);
        } catch {
          return null;
        }
      })
    );
    for (const item of results) {
      if (item) {
        detected.push(item);
        // Persist newly discovered upper-limit stocks automatically so they remain monitored for 20~60+ days!
        if (item.limitCount > 0 && !store.recordedStocks[item.code]) {
          store.recordedStocks[item.code] = {
            code: item.code,
            name: item.name,
            market: item.market,
            addedAt: new Date().toISOString(),
            manual: false
          };
          storeUpdated = true;
        }
      }
    }
  }

  if (storeUpdated) {
    // Cap recordedStocks to 80 most recent
    const entries = Object.entries(store.recordedStocks)
      .sort((a, b) => (b[1].addedAt || '').localeCompare(a[1].addedAt || ''))
      .slice(0, 80);
    store.recordedStocks = Object.fromEntries(entries);
    saveUpperLimitWatchlist(store);
  }

  // Sort: PULLBACK_STRONG first, then PULLBACK_WATCH, then by pullbackScore desc
  const statusOrder = { PULLBACK_STRONG: 1, PULLBACK_WATCH: 2, OVERHEATED: 3, BROKEN: 4 };
  detected.sort((a, b) => (statusOrder[a.status] - statusOrder[b.status]) || (b.pullbackScore - a.pullbackScore));

  return {
    asOf: new Date().toISOString(),
    asOfKst: kstNowParts().kstFull,
    scannedCount: candidates.length,
    summary: {
      totalMonitored: detected.length,
      strongPullbackCount: detected.filter((x) => x.status === 'PULLBACK_STRONG').length,
      watchPullbackCount: detected.filter((x) => x.status === 'PULLBACK_WATCH').length,
      overheatedCount: detected.filter((x) => x.status === 'OVERHEATED').length,
      over20DaysCount: detected.filter((x) => (x.latestLimit?.daysAgo ?? 0) >= 20).length,
      within20DaysCount: detected.filter((x) => (x.latestLimit?.daysAgo ?? 999) < 20).length
    },
    stocks: detected
  };
}
