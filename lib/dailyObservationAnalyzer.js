// K-STOCK MASTER — 오늘의 관찰 종목 (주도 테마 내 A등급 최대 20개 · 변화 감지 · 차트/눌림목 분석 · 기록/성적표 · 유튜브 대본)
// 목적: 종목 추천이 아니라 차트 분석 공부와 기록, 유튜브 콘텐츠 제작을 위한 객관적 분석 도구

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildStockLinks,
  fetchStock60MinCandles,
  fetchStockBasic,
  fetchStockChartByTimeframe,
  fetchStockFullData,
  fetchThemeStocks,
  getKstMarketSession,
  isEtfOrEtn,
  parseNum,
  resolveOverMarketQuote
} from './fetchers.js';
import { computeTechnicals } from './technicals.js';
import { runMacroIssuesEngine } from './macroIssuesAnalyzer.js';
import { runBuyCandidateEngine } from './buyCandidateAnalyzer.js';
import { runPreMarketAndThemesEngine } from './analyzer.js';
import { EXPORT_SECTORS_10, runExportGrowthEngine, runForeignBuyEngine } from './macroGrowthAnalyzer.js';
import {
  getRecentRankRows,
  getSnapshotByDate,
  getStorageInfo,
  listAvailableSnapshotDates,
  listSnapshotSummaries,
  saveDailyObservationSnapshot
} from './dailyObservationStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const RECORDS_FILE = path.join(DATA_DIR, 'daily_observation_records.json');

export const DISCLAIMER_TEXT = '종목 추천이 아니며 투자 판단과 책임은 본인에게 있습니다.';

export const SOURCE_MENU_META = {
  buy_candidates: {
    key: 'buy_candidates',
    label: '매수 후보 종목 발굴',
    shortLabel: '매수후보',
    tab: 'buy-candidates'
  },
  premarket: {
    key: 'premarket',
    label: '장전 후보·테마·공시',
    shortLabel: '장전후보',
    tab: 'premarket'
  },
  export_growth: {
    key: 'export_growth',
    label: '수출·성장섹터·YoY/QoQ',
    shortLabel: '수출성장',
    tab: 'export-growth'
  },
  foreign_buy: {
    key: 'foreign_buy',
    label: '외국인 순매수·매수이유',
    shortLabel: '외인수급',
    tab: 'foreign-buy'
  }
};

// 인메모리 캐시 (5분 유지, forceRefresh=true 시 즉시 갱신)
const ENGINE_CACHE = new Map();
const latestObservationByDate = new Map();
let latestObservationPayload = null;
let inFlightBuild = null;

export function clearDailyObservationCache() {
  ENGINE_CACHE.clear();
}

// 최종 관찰 목록(중복 제거 완료)을 기준으로 테마 카드의 A등급 종목 수를 단일 기준(대표 themeName)으로 정확히 재계산
// -> 모든 테마 카드의 aGradeCount 합계 === 최종 관찰 목록(items) 개수 100% 보장
function reconcileThemeCountsWithItems(leadingThemes = [], finalItems = []) {
  const dedupMap = new Map();
  for (const item of finalItems || []) {
    if (item?.code && !dedupMap.has(item.code)) {
      dedupMap.set(item.code, item);
    }
  }
  const uniqueItems = [...dedupMap.values()];
  const countByTheme = new Map();
  for (const item of uniqueItems) {
    const tName = item.themeName;
    if (!tName) continue;
    countByTheme.set(tName, (countByTheme.get(tName) || 0) + 1);
  }
  return (leadingThemes || []).map((th) => ({
    ...th,
    aGradeCount: countByTheme.get(th.name) || 0
  }));
}

// ---------- KST 날짜/시간 헬퍼 ----------
function getKstInfo(now = new Date()) {
  const sv = now.toLocaleString('sv-SE', { timeZone: 'Asia/Seoul' }); // YYYY-MM-DD HH:mm:ss
  const [dateStr, timeStr] = sv.split(' ');
  return {
    dateStr,
    timeStr,
    formattedKst: `${dateStr} ${timeStr.slice(0, 5)} KST`,
    iso: now.toISOString()
  };
}

function round(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

function isSpacOrPreferred(code, name = '') {
  if (!/^\d{6}$/.test(String(code || ''))) return true;
  const n = String(name || '');
  if (/스팩|SPAC|리츠|REIT|인프라|맥쿼리인프라/i.test(n)) return true;
  if (/우$|우B$|우C$|\(전환\)|1우|2우|3우/.test(n)) return true;
  return false;
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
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

// ---------- JSON 파일 안전 입출력 ----------
function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) || fallback;
  } catch {
    return fallback;
  }
}

function writeJsonSafe(filePath, data) {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error(`[DailyObservation Storage Error] ${filePath}:`, err.message);
    return false;
  }
}

function loadRecordsStore() {
  const store = readJsonSafe(RECORDS_FILE, { records: [] });
  if (!Array.isArray(store.records)) store.records = [];
  return store;
}

function saveRecordsStore(store) {
  writeJsonSafe(RECORDS_FILE, store);
}

// ---------- 날짜 레이블 & 종목별 순위 변화 이력 계산 ----------
function formatDateShort(dateStr) {
  if (!dateStr || typeof dateStr !== 'string' || dateStr.length < 10) return dateStr || '-';
  return `${dateStr.slice(5, 7)}/${dateStr.slice(8, 10)}`;
}

function diffCalendarDays(fromDateStr, toDateStr) {
  if (!fromDateStr || !toDateStr) return null;
  const a = Date.parse(`${fromDateStr}T00:00:00+09:00`);
  const b = Date.parse(`${toDateStr}T00:00:00+09:00`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400_000);
}

function formatRelativeDateLabel(dateStr, todayDateStr) {
  if (!dateStr) return '-';
  if (dateStr === todayDateStr) return '오늘';
  const gap = diffCalendarDays(dateStr, todayDateStr);
  if (gap === 1) return '어제';
  return formatDateShort(dateStr);
}

function formatRankDeltaBadge(delta) {
  if (delta === null || delta === undefined || !Number.isFinite(delta)) return null;
  if (delta > 0) return `▲${delta}`;
  if (delta < 0) return `▼${Math.abs(delta)}`;
  return '—';
}

function buildRankComparisonSentence(fromDate, fromRank, toDate, toRank, todayDateStr) {
  const fromLbl = formatRelativeDateLabel(fromDate, todayDateStr);
  const toLbl = formatRelativeDateLabel(toDate, todayDateStr);
  if (fromRank != null && toRank != null) {
    const delta = fromRank - toRank;
    const tag = delta > 0 ? `▲${delta}` : delta < 0 ? `▼${Math.abs(delta)}` : '유지';
    return `${fromLbl} ${fromRank}위 → ${toLbl} ${toRank}위 (${tag})`;
  }
  if (fromRank == null && toRank != null) {
    return `${toLbl} ${toRank}위 신규 진입`;
  }
  if (fromRank != null && toRank == null) {
    return `${fromLbl} ${fromRank}위 → ${toLbl} 이탈`;
  }
  return '-';
}

function buildStockRankHistoryFromRows(code, rowsData, { todayDate, fallbackName = null } = {}) {
  const cleanCode = String(code || '').replace(/^A/i, '').trim();
  const dates = rowsData?.dates || [];
  const entries = rowsData?.byCode?.get(cleanCode) || [];
  const entryByDate = new Map(entries.map((e) => [e.date, e]));

  let resolvedName = fallbackName || cleanCode;
  let resolvedMarket = 'KRX';
  let resolvedTheme = null;
  for (let i = entries.length - 1; i >= 0; i--) {
    if (entries[i]?.name) {
      resolvedName = entries[i].name;
      resolvedMarket = entries[i].market || resolvedMarket;
      resolvedTheme = entries[i].themeName || resolvedTheme;
      break;
    }
  }

  const timeline = dates.map((d) => {
    const e = entryByDate.get(d) || null;
    return {
      date: d,
      shortDate: formatDateShort(d),
      relativeLabel: formatRelativeDateLabel(d, todayDate),
      isToday: d === todayDate,
      inList: Boolean(e),
      rank: e ? e.rank : null,
      grade: e ? e.grade : null,
      price: e ? e.price : null,
      priceText: e ? e.priceText : null,
      changeRate: e ? e.changeRate : null,
      themeName: e ? e.themeName : null,
      isIntersection: e ? Boolean(e.isIntersection) : false,
      sourceCount: e ? (e.sourceCount ?? 0) : 0,
      sources: e ? (e.sources || []) : []
    };
  });

  const appeared = timeline.filter((t) => t.inList);
  const bestRank = appeared.length ? Math.min(...appeared.map((t) => t.rank)) : null;

  // 최신 저장일 기준 연속 등장 일수
  let consecutiveDays = 0;
  for (let i = timeline.length - 1; i >= 0; i--) {
    if (timeline[i].inList) consecutiveDays += 1;
    else break;
  }

  const lastSlot = timeline.length ? timeline[timeline.length - 1] : null;
  const prevSlot = timeline.length >= 2 ? timeline[timeline.length - 2] : null;
  const latestRank = lastSlot?.rank ?? null;
  const prevRank = prevSlot?.rank ?? null;
  const rankDelta = (prevRank != null && latestRank != null) ? (prevRank - latestRank) : null;

  let summaryText = '저장된 순위 이력이 아직 없습니다.';
  if (timeline.length === 1 && lastSlot?.inList) {
    summaryText = `${formatRelativeDateLabel(lastSlot.date, todayDate)} ${lastSlot.rank}위 (첫 기록일)`;
  } else if (lastSlot && prevSlot) {
    if (lastSlot.inList && prevSlot.inList) {
      summaryText = buildRankComparisonSentence(prevSlot.date, prevSlot.rank, lastSlot.date, lastSlot.rank, todayDate);
    } else if (lastSlot.inList && !prevSlot.inList) {
      const earlier = appeared.slice(0, -1).pop() || null;
      if (earlier) {
        summaryText = `재진입 · ${formatRelativeDateLabel(earlier.date, todayDate)} ${earlier.rank}위 → ${formatRelativeDateLabel(lastSlot.date, todayDate)} ${lastSlot.rank}위`;
      } else {
        summaryText = `${formatRelativeDateLabel(lastSlot.date, todayDate)} ${lastSlot.rank}위 신규 진입`;
      }
    } else if (!lastSlot.inList && prevSlot.inList) {
      summaryText = `${formatRelativeDateLabel(prevSlot.date, todayDate)} ${prevSlot.rank}위 → ${formatRelativeDateLabel(lastSlot.date, todayDate)} 이탈`;
    } else if (appeared.length > 0) {
      const lastSeen = appeared[appeared.length - 1];
      summaryText = `최근 포착: ${formatRelativeDateLabel(lastSeen.date, todayDate)} ${lastSeen.rank}위 (이후 목록 밖)`;
    }
  }

  // 최근 최대 4개 포착/연속 흐름 텍스트 (예: 12/16 3위 → 어제 2위 → 오늘 1위)
  const recentSlots = timeline.slice(-4);
  const trailParts = [];
  for (const s of recentSlots) {
    if (s.inList) {
      trailParts.push(`${s.relativeLabel} ${s.rank}위`);
    } else if (trailParts.length > 0) {
      trailParts.push(`${s.relativeLabel} 이탈`);
    }
  }
  const trailText = trailParts.length >= 2 ? trailParts.join(' → ') : summaryText;

  return {
    code: cleanCode,
    name: resolvedName,
    market: resolvedMarket,
    themeName: resolvedTheme,
    totalTrackedDays: timeline.length,
    appearDays: appeared.length,
    consecutiveDays,
    bestRank,
    latestDate: lastSlot?.date || null,
    latestRank,
    prevDate: prevSlot?.date || null,
    prevRank,
    rankDelta,
    rankDeltaBadge: formatRankDeltaBadge(rankDelta),
    summaryText,
    trailText,
    timeline
  };
}

function buildRankHistoryMatrix({ days = 7, upToDate = null, todayDate = null } = {}) {
  const kstToday = todayDate || getKstInfo().dateStr;
  const rowsData = getRecentRankRows({ days, upToDate });
  const dates = rowsData.dates;
  const dateHeaders = dates.map((d) => ({
    date: d,
    shortDate: formatDateShort(d),
    relativeLabel: formatRelativeDateLabel(d, kstToday),
    isToday: d === kstToday
  }));

  const rows = [];
  for (const code of rowsData.byCode.keys()) {
    const hist = buildStockRankHistoryFromRows(code, rowsData, { todayDate: kstToday });
    const lastSlot = hist.timeline[hist.timeline.length - 1] || null;
    const prevSlot = hist.timeline.length >= 2 ? hist.timeline[hist.timeline.length - 2] : null;
    let status = 'KEEP';
    if (hist.timeline.length <= 1 && lastSlot?.inList) status = 'FIRST';
    else if (lastSlot?.inList && !prevSlot?.inList) status = 'NEW';
    else if (!lastSlot?.inList && prevSlot?.inList) status = 'DROPPED';
    else if (!lastSlot?.inList) status = 'PAST';
    else if (hist.rankDelta > 0) status = 'UP';
    else if (hist.rankDelta < 0) status = 'DOWN';
    else status = 'SAME';

    rows.push({
      code: hist.code,
      name: hist.name,
      market: hist.market,
      themeName: hist.themeName || '-',
      latestRank: hist.latestRank,
      prevRank: hist.prevRank,
      rankDelta: hist.rankDelta,
      rankDeltaBadge: hist.rankDeltaBadge,
      status,
      appearDays: hist.appearDays,
      consecutiveDays: hist.consecutiveDays,
      bestRank: hist.bestRank,
      summaryText: hist.summaryText,
      trailText: hist.trailText,
      cells: hist.timeline.map((t) => ({
        date: t.date,
        shortDate: t.shortDate,
        rank: t.rank,
        price: t.price,
        changeRate: t.changeRate
      }))
    });
  }

  // 기준일(최신일)에 포함된 종목을 순위순으로 먼저, 그다음 직전 이탈 종목, 그다음 과거 포착 종목
  rows.sort((a, b) => {
    const aActive = a.latestRank != null ? 0 : (a.status === 'DROPPED' ? 1 : 2);
    const bActive = b.latestRank != null ? 0 : (b.status === 'DROPPED' ? 1 : 2);
    if (aActive !== bActive) return aActive - bActive;
    if (a.latestRank != null && b.latestRank != null) return a.latestRank - b.latestRank;
    if (a.prevRank != null && b.prevRank != null) return a.prevRank - b.prevRank;
    if (b.appearDays !== a.appearDays) return b.appearDays - a.appearDays;
    return (a.bestRank ?? 99) - (b.bestRank ?? 99);
  });

  return {
    days: dates.length,
    dates: dateHeaders,
    rows
  };
}

function attachRecentRankTrails(items, rowsData, todayDate) {
  return (items || []).map((item) => {
    const hist = buildStockRankHistoryFromRows(item.code, rowsData, {
      todayDate,
      fallbackName: item.name
    });
    return {
      ...item,
      appearDays: hist.appearDays,
      consecutiveDays: hist.consecutiveDays,
      bestRank: hist.bestRank,
      rankTrailText: hist.trailText,
      recentRanks: hist.timeline.slice(-5).map((t) => ({
        date: t.date,
        shortDate: t.shortDate,
        relativeLabel: t.relativeLabel,
        rank: t.rank
      }))
    };
  });
}

function computeComparisonWithToday(selectedItems, selectedDate, todaySnapshot, todayDate, actualTodayDate) {
  if (!todaySnapshot || !todayDate || todayDate === selectedDate) {
    return {
      items: selectedItems,
      vsToday: {
        available: false,
        baseDate: selectedDate,
        todayDate: actualTodayDate,
        isActualToday: true,
        reason: '비교할 오늘 저장 스냅샷이 아직 없습니다.'
      }
    };
  }

  const todayItems = Array.isArray(todaySnapshot.items) ? todaySnapshot.items : [];
  const todayItemMap = new Map(todayItems.map((x) => [x.code, x]));
  const todayGradeMap = todaySnapshot.gradeMap || {};
  const selectedCodeSet = new Set((selectedItems || []).map((x) => x.code));

  const todayLabel = formatRelativeDateLabel(todayDate, actualTodayDate);
  const baseLabel = formatRelativeDateLabel(selectedDate, actualTodayDate);

  let retainedCount = 0;
  let rankUpCount = 0;
  let rankDownCount = 0;
  let rankSameCount = 0;
  const droppedByTodayItems = [];
  const rankMovers = [];

  const enrichedItems = (selectedItems || []).map((item) => {
    const todayMatch = todayItemMap.get(item.code) || null;
    if (todayMatch) {
      retainedCount += 1;
      const rankDelta = item.rank - todayMatch.rank;
      let status = 'SAME';
      let label = `${todayLabel} #${todayMatch.rank} (유지)`;
      if (rankDelta > 0) {
        status = 'UP';
        rankUpCount += 1;
        label = `${todayLabel} #${todayMatch.rank} (▲${rankDelta})`;
      } else if (rankDelta < 0) {
        status = 'DOWN';
        rankDownCount += 1;
        label = `${todayLabel} #${todayMatch.rank} (▼${Math.abs(rankDelta)})`;
      } else {
        rankSameCount += 1;
      }
      const text = buildRankComparisonSentence(selectedDate, item.rank, todayDate, todayMatch.rank, actualTodayDate);
      rankMovers.push({
        code: item.code,
        name: item.name,
        themeName: todayMatch.themeName || item.themeName,
        baseRank: item.rank,
        todayRank: todayMatch.rank,
        rankDelta,
        status,
        label,
        summaryText: text,
        basePrice: item.price ?? null,
        todayPrice: todayMatch.price ?? null,
        todayChangeRate: todayMatch.changeRate ?? null
      });
      return {
        ...item,
        todayCompare: {
          inToday: true,
          status,
          todayRank: todayMatch.rank,
          rankDelta,
          label,
          text,
          todayPrice: todayMatch.price ?? null,
          todayChangeRate: todayMatch.changeRate ?? null
        }
      };
    }

    const curInfo = todayGradeMap[item.code] || null;
    const currentGrade = curInfo?.grade || '미포착';
    let dropReason = '네 메뉴 A등급 조건 이탈';
    if (currentGrade === 'B') dropReason = '등급 하락 (A→B)';
    else if (currentGrade === 'C' || currentGrade === 'D') dropReason = `등급 하락 (A→${currentGrade})`;
    else if (currentGrade === 'A' && !curInfo?.inLeadingTheme) dropReason = `${todayLabel} 주도 테마 밖 이동`;
    else if (currentGrade === 'A') dropReason = 'A등급 상위 20위권 밖';

    const text = `${baseLabel} ${item.rank}위 → ${todayLabel} 이탈`;
    droppedByTodayItems.push({
      code: item.code,
      name: item.name,
      prevThemeName: item.themeName,
      prevRank: item.rank,
      prevPrice: item.price ?? null,
      currentPrice: curInfo?.price ?? null,
      currentChangeRate: curInfo?.changeRate ?? null,
      currentGrade,
      dropReason,
      summaryText: text,
      links: buildStockLinks(item.code)
    });

    return {
      ...item,
      todayCompare: {
        inToday: false,
        status: 'DROPPED',
        todayRank: null,
        rankDelta: null,
        label: `${todayLabel} 이탈`,
        text,
        currentGrade,
        dropReason
      }
    };
  });

  const newInTodayItems = todayItems
    .filter((t) => !selectedCodeSet.has(t.code))
    .map((t) => ({
      code: t.code,
      name: t.name,
      todayRank: t.rank,
      themeName: t.themeName,
      grade: t.grade || 'A',
      price: t.price ?? null,
      priceText: t.priceText || '-',
      changeRate: t.changeRate ?? null,
      isIntersection: Boolean(t.isIntersection),
      sourceCount: t.sourceCount ?? 0,
      sources: t.sources || [],
      summaryText: `${baseLabel} 미포함 → ${todayLabel} ${t.rank}위 신규 진입`,
      links: buildStockLinks(t.code)
    }));

  rankMovers.sort((a, b) => Math.abs(b.rankDelta) - Math.abs(a.rankDelta) || a.todayRank - b.todayRank);

  return {
    items: enrichedItems,
    vsToday: {
      available: true,
      baseDate: selectedDate,
      baseLabel,
      todayDate,
      todayLabel,
      isActualToday: todayDate === actualTodayDate,
      summary: {
        baseCount: selectedItems.length,
        todayCount: todayItems.length,
        retainedCount,
        newInTodayCount: newInTodayItems.length,
        droppedByTodayCount: droppedByTodayItems.length,
        rankUpCount,
        rankDownCount,
        rankSameCount
      },
      newInTodayItems,
      droppedByTodayItems,
      rankMovers
    }
  };
}

export function getDailyObservationHistory({ days = 7, upToDate = null } = {}) {
  const kst = getKstInfo();
  const safeDays = Math.max(2, Math.min(30, Number(days) || 7));
  const matrix = buildRankHistoryMatrix({ days: safeDays, upToDate, todayDate: kst.dateStr });
  return {
    ok: true,
    todayDate: kst.dateStr,
    storageInfo: getStorageInfo(),
    snapshotDates: listSnapshotSummaries(60),
    matrix,
    disclaimer: DISCLAIMER_TEXT
  };
}

export function getDailyObservationStockRankHistory(code, { days = 30 } = {}) {
  const cleanCode = String(code || '').replace(/^A/i, '').trim();
  const kst = getKstInfo();
  const safeDays = Math.max(2, Math.min(60, Number(days) || 30));
  const rowsData = getRecentRankRows({ days: safeDays });
  const history = buildStockRankHistoryFromRows(cleanCode, rowsData, { todayDate: kst.dateStr });
  return {
    ok: true,
    todayDate: kst.dateStr,
    storageInfo: getStorageInfo(),
    history,
    disclaimer: DISCLAIMER_TEXT
  };
}

// ---------- 주도 테마 강도 및 키워드 매칭 ----------
const THEME_KEYWORD_GROUPS = [
  ['반도체', 'HBM', 'AI', '인공지능', 'CXL', '유리기판', '소부장', '온디바이스', '메모리', '시스템반도체', '칩렛', 'PCB', '기판'],
  ['전력', '전력기기', '전력설비', '변압기', '전선', '송전', '배전', '데이터센터', '스마트그리드', '구리'],
  ['조선', '조선기자재', '선박', 'LNG', '해양', '친환경선박', '엔진'],
  ['방산', '방위산업', '우주', '항공', '우주항공', '유도무기', '드론', '위성', 'K-방산'],
  ['바이오', '제약', '신약', '비만', '비만치료제', 'ADC', '의료기기', '미용기기', '헬스케어', 'CDMO', '바이오시밀러'],
  ['자동차', '자동차부품', '하이브리드', '자율주행', '전장', '로보택시', '모빌리티'],
  ['화장품', '뷰티', 'K-뷰티', '미용', '에스테틱'],
  ['음식료', '식품', '라면', 'K-푸드', '가공식품'],
  ['원전', '원자력', '원자력발전', 'SMR', '가스터빈', '에너지', '발전'],
  ['로봇', '휴머노이드', '협동로봇', '자동화', '기계', '스마트팩토리'],
  ['2차전지', '이차전지', '배터리', 'ESS', '전고체', '양극재', '음극재', '리튬', '전해질'],
  ['엔터', '미디어', '콘텐츠', '게임', '웹툰', 'K-팝'],
  ['금융', '은행', '증권', '보험', '밸류업', '지주사', '저PBR'],
  ['해운', '물류', '항공', '정유', '화학', '철강', '비철금속']
];

function extractThemeTokens(text = '') {
  const clean = String(text || '').replace(/[·•()[\],/\\|-]/g, ' ').trim();
  if (!clean) return [];
  const rawTokens = clean.split(/\s+/).filter((t) => t.length >= 2);
  const expanded = new Set(rawTokens);
  for (const group of THEME_KEYWORD_GROUPS) {
    if (group.some((kw) => clean.includes(kw))) {
      for (const kw of group) expanded.add(kw);
    }
  }
  return [...expanded];
}

function calcThemeStrength(theme) {
  const rate = Number(theme.changeRate ?? 0);
  const riseRatio = Number(theme.riseRatioPct ?? 0);
  const issueBonus = (theme.linkedIssueIds?.length || 0) * 6 + (theme.commonIssueLabel ? 8 : 0);
  const rankBonus = Math.max(0, 14 - (Number(theme.rank || 10) - 1) * 1.4);
  const raw = 38 + rate * 6.5 + (riseRatio - 45) * 0.45 + issueBonus + rankBonus;
  const score = Math.max(15, Math.min(100, Math.round(raw)));

  let level = '보통';
  let levelCode = 'NORMAL';
  if (score >= 82) {
    level = '매우 강함';
    levelCode = 'VERY_STRONG';
  } else if (score >= 68) {
    level = '강함';
    levelCode = 'STRONG';
  } else if (score >= 52) {
    level = '관심';
    levelCode = 'MODERATE';
  } else {
    level = '약함';
    levelCode = 'WEAK';
  }

  return { score, level, levelCode };
}

async function buildLeadingThemesFromMacro(macroData) {
  const strongRankings = Array.isArray(macroData?.strongThemeRankings) ? macroData.strongThemeRankings : [];
  const issueLinks = Array.isArray(macroData?.issueThemeLinks) ? macroData.issueThemeLinks : [];

  const themeMap = new Map();
  for (const th of strongRankings.slice(0, 10)) {
    if (!th?.name) continue;
    const key = String(th.no || th.name);
    const strength = calcThemeStrength(th);
    themeMap.set(key, {
      rank: th.rank || themeMap.size + 1,
      no: th.no ? String(th.no) : null,
      name: th.name,
      changeRate: round(Number(th.changeRate ?? 0), 2) ?? 0,
      riseCount: th.riseCount ?? 0,
      fallCount: th.fallCount ?? 0,
      totalCount: th.totalCount ?? 0,
      riseRatioPct: th.riseRatioPct ?? 0,
      commonIssueLabel: th.commonIssueLabel || null,
      linkedIssueCount: th.linkedIssueIds?.length || 0,
      strengthScore: strength.score,
      strengthLevel: strength.level,
      strengthLevelCode: strength.levelCode,
      sourceUrl: th.sourceUrl || 'https://m.stock.naver.com/domestic/theme',
      tokens: extractThemeTokens(th.name),
      repStocks: (th.stocks || []).slice(0, 4).map((s) => ({
        code: s.code,
        name: s.name,
        changeRate: s.changeRate ?? null,
        price: s.price ?? null
      }))
    });
  }

  // 이슈-테마 연결에서 누락된 강세 테마 보강 (최대 10개 유지)
  for (const link of issueLinks) {
    if (themeMap.size >= 10) break;
    if (!link?.themeName) continue;
    const key = String(link.themeNo || link.themeName);
    if (themeMap.has(key)) {
      const existing = themeMap.get(key);
      if (!existing.commonIssueLabel && link.issueTitle) {
        existing.commonIssueLabel = link.issueTitle.slice(0, 42);
      }
      continue;
    }
    const riseRatioPct = link.themeTotalCount > 0
      ? Math.round(((link.themeRiseCount || 0) / link.themeTotalCount) * 100)
      : 50;
    const strength = calcThemeStrength({
      rank: themeMap.size + 1,
      changeRate: link.themeAvgChangeRate ?? 0,
      riseRatioPct,
      commonIssueLabel: link.issueTitle,
      linkedIssueIds: [link.issueId]
    });
    themeMap.set(key, {
      rank: themeMap.size + 1,
      no: link.themeNo ? String(link.themeNo) : null,
      name: link.themeName,
      changeRate: round(Number(link.themeAvgChangeRate ?? 0), 2) ?? 0,
      riseCount: link.themeRiseCount ?? 0,
      fallCount: link.themeFallCount ?? 0,
      totalCount: link.themeTotalCount ?? 0,
      riseRatioPct,
      commonIssueLabel: link.commonIssueLabel || (link.issueTitle ? link.issueTitle.slice(0, 44) : null),
      linkedIssueCount: 1,
      strengthScore: strength.score,
      strengthLevel: strength.level,
      strengthLevelCode: strength.levelCode,
      sourceUrl: link.themeSourceUrl || 'https://m.stock.naver.com/domestic/theme',
      tokens: extractThemeTokens(link.themeName),
      repStocks: (link.stocks || []).slice(0, 4).map((s) => ({
        code: s.code,
        name: s.name,
        changeRate: s.changeRate ?? null,
        price: s.price ?? null
      }))
    });
  }

  const leadingThemes = [...themeMap.values()]
    .sort((a, b) => b.strengthScore - a.strengthScore || b.changeRate - a.changeRate)
    .map((t, idx) => ({ ...t, rank: idx + 1 }));

  // 각 주도 테마의 소속 종목 전체를 조회해 정확한 종목↔주도테마 매핑 생성
  const stockToLeadingThemes = new Map();
  const addMapping = (code, themeObj, matchType) => {
    if (!code) return;
    if (!stockToLeadingThemes.has(code)) stockToLeadingThemes.set(code, []);
    const list = stockToLeadingThemes.get(code);
    if (!list.some((x) => x.themeName === themeObj.name)) {
      list.push({
        themeNo: themeObj.no,
        themeName: themeObj.name,
        themeRank: themeObj.rank,
        strengthScore: themeObj.strengthScore,
        strengthLevel: themeObj.strengthLevel,
        themeChangeRate: themeObj.changeRate,
        commonIssueLabel: themeObj.commonIssueLabel,
        matchType
      });
    }
  };

  await mapWithConcurrency(leadingThemes, 5, async (th) => {
    for (const rs of th.repStocks || []) {
      addMapping(rs.code, th, '주도테마 대표주');
    }
    if (!th.no) return;
    const stocks = await fetchThemeStocks(th.no, false).catch(() => []);
    for (const s of stocks) {
      if (s?.code && !isEtfOrEtn(s)) {
        addMapping(s.code, th, '주도테마 직접 소속');
      }
    }
  });

  // 수출 10대 섹터 대표 종목도 주도 테마 키워드와 겹치면 보조 매핑
  for (const sec of EXPORT_SECTORS_10) {
    const secText = `${sec.name} ${(sec.themeKeywords || []).join(' ')}`;
    for (const th of leadingThemes) {
      const hit = (sec.themeKeywords || []).some((kw) => th.name.includes(kw))
        || th.tokens.some((tk) => secText.includes(tk));
      if (hit) {
        for (const st of sec.stocks || []) {
          addMapping(st.code, th, '주도테마·수출섹터 연관');
        }
      }
    }
  }

  // 각 종목의 매핑된 주도 테마를 강도 순으로 정렬
  for (const [, list] of stockToLeadingThemes.entries()) {
    list.sort((a, b) => b.strengthScore - a.strengthScore || a.themeRank - b.themeRank);
  }

  return { leadingThemes, stockToLeadingThemes };
}

function matchStockToLeadingTheme(stock, leadingThemes, stockToLeadingThemes) {
  const direct = stockToLeadingThemes.get(stock.code);
  if (direct && direct.length > 0) {
    return direct;
  }

  // 종목이 보유한 테마명/업종/수출섹터 문자열과 주도 테마 키워드 교차 비교
  const candidateTexts = [
    ...(stock.rawThemeNames || []),
    stock.sectorName || '',
    stock.wicsSector || '',
    stock.exportSectorName || ''
  ].filter(Boolean);
  if (!candidateTexts.length) return [];

  const joined = candidateTexts.join(' ');
  const stockTokens = extractThemeTokens(joined);
  const matched = [];

  for (const th of leadingThemes) {
    const overlap = th.tokens.filter((tk) => stockTokens.includes(tk) || joined.includes(tk));
    if (overlap.length > 0 || joined.includes(th.name)) {
      matched.push({
        themeNo: th.no,
        themeName: th.name,
        themeRank: th.rank,
        strengthScore: th.strengthScore,
        strengthLevel: th.strengthLevel,
        themeChangeRate: th.changeRate,
        commonIssueLabel: th.commonIssueLabel,
        matchType: `업종·테마 연관 (${overlap[0] || th.name})`
      });
    }
  }
  matched.sort((a, b) => b.strengthScore - a.strengthScore || a.themeRank - b.themeRank);
  return matched;
}

// ---------- 네 메뉴 등급 정규화 ----------
const GRADE_ORDER = { A: 4, B: 3, C: 2, D: 1 };

function normalizeBuyCandidateGrade(item) {
  if (!item || item.excludedByBadDisclosure) return 'D';
  const score = Number(item.score ?? 0);
  if (item.gradeCode === 'HIGH' || score >= 76 || (item.passedStage1 && score >= 70)) return 'A';
  if (item.gradeCode === 'GOOD' || score >= 60 || item.passedStage1) return 'B';
  if (score >= 48) return 'C';
  return 'D';
}

function normalizeLetterGrade(g) {
  const up = String(g || '').toUpperCase().trim();
  if (up === 'A' || up === 'B' || up === 'C' || up === 'D') return up;
  return 'C';
}

// ---------- 통합 관찰 종목 엔진 (1. 주도테마 -> 2. 네 메뉴 수집 -> 3. A등급 20개 + 변화감지) ----------
export async function runDailyObservationEngine({ date = 'today', forceRefresh = false } = {}) {
  const kst = getKstInfo();
  const kstSession = getKstMarketSession();

  // 과거 저장 날짜 조회 모드
  if (date && date !== 'today' && /^\d{4}-\d{2}-\d{2}$/.test(date) && date !== kst.dateStr) {
    const availableDates = listAvailableSnapshotDates();
    const snapshotDates = listSnapshotSummaries(60);
    const storageInfo = getStorageInfo();
    const snap = getSnapshotByDate(date);
    if (!snap) {
      return {
        ok: false,
        error: `${date} 날짜의 저장된 관찰 기록이 없습니다.`,
        date,
        todayDate: kst.dateStr,
        isHistorical: true,
        availableDates,
        snapshotDates,
        storageInfo,
        disclaimer: DISCLAIMER_TEXT
      };
    }
    const prevDate = availableDates.find((d) => d < date) || null;
    const prevSnap = prevDate ? getSnapshotByDate(prevDate) : null;
    const diff = computeDailyDiff(snap.items || [], snap.gradeMap || {}, prevSnap, prevDate, date, kst.dateStr);

    // 오늘(또는 가장 최신 저장일) 목록과의 직접 비교 (신규 진입 / 이탈 / 순위 변화)
    const todaySnapDate = availableDates.includes(kst.dateStr)
      ? kst.dateStr
      : (availableDates[0] && availableDates[0] > date ? availableDates[0] : null);
    const todaySnap = todaySnapDate ? getSnapshotByDate(todaySnapDate) : null;
    const { items: comparedItems, vsToday } = computeComparisonWithToday(
      diff.items,
      date,
      todaySnap,
      todaySnapDate,
      kst.dateStr
    );

    const recentRows = getRecentRankRows({ days: 7, upToDate: todaySnapDate || kst.dateStr });
    const itemsWithTrail = attachRecentRankTrails(comparedItems, recentRows, kst.dateStr);
    const rankHistoryMatrix = buildRankHistoryMatrix({ days: 7, upToDate: todaySnapDate || kst.dateStr, todayDate: kst.dateStr });
    const reconciledThemes = reconcileThemeCountsWithItems(snap.leadingThemes || [], itemsWithTrail);

    const histPayload = {
      ok: true,
      date,
      todayDate: kst.dateStr,
      isHistorical: true,
      updatedAt: snap.savedAt,
      updatedAtKst: snap.updatedAtKst || `${date} 저장 기록`,
      marketSession: kstSession,
      availableDates,
      snapshotDates,
      storageInfo,
      comparedDate: prevDate,
      vsToday,
      rankHistoryMatrix,
      leadingThemes: reconciledThemes,
      sourceStats: snap.sourceStats || {},
      summary: buildObservationSummary(itemsWithTrail, diff.droppedItems, diff.gradeChanges, reconciledThemes),
      items: itemsWithTrail,
      droppedItems: diff.droppedItems,
      gradeChanges: diff.gradeChanges,
      disclaimer: DISCLAIMER_TEXT
    };
    latestObservationByDate.set(date, histPayload);
    return histPayload;
  }

  const cacheKey = `obs:${kst.dateStr}`;
  if (!forceRefresh) {
    const cached = ENGINE_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.data, fromCache: true };
    }
  }

  if (inFlightBuild && !forceRefresh) {
    return inFlightBuild;
  }

  const job = (async () => {
    const startedAt = Date.now();

    // 1단계 + 2단계: 매크로·이슈·테마 + 네 메뉴를 병렬 실행 (일부 실패해도 나머지 정상 동작)
    const [macroRes, buyRes, preRes, exportRes, foreignRes] = await Promise.allSettled([
      runMacroIssuesEngine({ date: 'today', forceRefresh }),
      runBuyCandidateEngine({ forceRefresh }),
      runPreMarketAndThemesEngine(),
      runExportGrowthEngine(),
      runForeignBuyEngine()
    ]);

    const macroData = macroRes.status === 'fulfilled' ? macroRes.value : null;
    const buyData = buyRes.status === 'fulfilled' ? buyRes.value : null;
    const preData = preRes.status === 'fulfilled' ? preRes.value : null;
    const exportData = exportRes.status === 'fulfilled' ? exportRes.value : null;
    const foreignData = foreignRes.status === 'fulfilled' ? foreignRes.value : null;

    // 1단계 확정: 오늘 주도 테마 & 소속 종목 맵
    const { leadingThemes, stockToLeadingThemes } = await buildLeadingThemesFromMacro(macroData);

    // 2단계 병합: 네 메뉴 종목 수집
    const stockPool = new Map();

    const upsertStock = (code, base, sourceEntry) => {
      if (!code || isSpacOrPreferred(code, base.name)) return;
      if (isEtfOrEtn(base)) return;

      let entry = stockPool.get(code);
      if (!entry) {
        entry = {
          code,
          name: base.name || code,
          market: base.market || 'KRX',
          price: base.price ?? null,
          priceText: base.priceText || (base.price ? Number(base.price).toLocaleString() : '-'),
          changeRate: base.changeRate ?? null,
          tradingValueEok: base.tradingValueEok ?? null,
          wicsSector: base.wicsSector || '',
          sectorName: base.sectorName || '',
          exportSectorName: base.exportSectorName || '',
          rawThemeNames: [],
          sources: [],
          hasSevereRisk: false,
          quickTech: {},
          quickFlow: {}
        };
        stockPool.set(code, entry);
      }

      if (!entry.name || entry.name === code) entry.name = base.name || entry.name;
      if (!entry.price && base.price) {
        entry.price = base.price;
        entry.priceText = base.priceText || Number(base.price).toLocaleString();
      }
      if (entry.changeRate === null && base.changeRate !== null && base.changeRate !== undefined) {
        entry.changeRate = base.changeRate;
      }
      if (!entry.tradingValueEok && base.tradingValueEok) entry.tradingValueEok = base.tradingValueEok;
      if (!entry.wicsSector && base.wicsSector) entry.wicsSector = base.wicsSector;
      if (!entry.sectorName && base.sectorName) entry.sectorName = base.sectorName;
      if (!entry.exportSectorName && base.exportSectorName) entry.exportSectorName = base.exportSectorName;
      if (Array.isArray(base.rawThemeNames)) {
        for (const tn of base.rawThemeNames) {
          if (tn && !entry.rawThemeNames.includes(tn)) entry.rawThemeNames.push(tn);
        }
      }
      if (base.hasSevereRisk) entry.hasSevereRisk = true;
      if (base.quickTech) entry.quickTech = { ...entry.quickTech, ...base.quickTech };
      if (base.quickFlow) entry.quickFlow = { ...entry.quickFlow, ...base.quickFlow };

      // 동일 메뉴 중복 등록 방지 (더 높은 등급/점수 유지)
      const existingSrcIdx = entry.sources.findIndex((s) => s.key === sourceEntry.key);
      if (existingSrcIdx >= 0) {
        if ((GRADE_ORDER[sourceEntry.grade] || 0) > (GRADE_ORDER[entry.sources[existingSrcIdx].grade] || 0)) {
          entry.sources[existingSrcIdx] = sourceEntry;
        }
      } else {
        entry.sources.push(sourceEntry);
      }
    };

    // (1) 매수 후보 종목 발굴
    const buyCandidates = buyData?.candidates || [];
    for (const c of buyCandidates) {
      if (c.excludedByBadDisclosure) continue;
      const g = normalizeBuyCandidateGrade(c);
      upsertStock(
        c.code,
        {
          name: c.name,
          market: c.market,
          price: c.price,
          priceText: c.priceText,
          changeRate: c.changeRate,
          tradingValueEok: c.tradingValue?.actualEok || c.tradingValueEok || null,
          rawThemeNames: (c.themes || []).map((t) => t.themeName).filter(Boolean),
          quickTech: {
            rsi9: c.rsi?.value ?? null,
            volRatioPct: c.tradingValue?.projectedRatioPct ?? null,
            vol60RatioPct: c.vol60m?.effectiveRatioPct ?? null,
            ichimokuLabel: c.ichimoku?.label || null
          }
        },
        {
          key: 'buy_candidates',
          label: SOURCE_MENU_META.buy_candidates.label,
          shortLabel: SOURCE_MENU_META.buy_candidates.shortLabel,
          grade: g,
          score: c.score ?? null,
          reason: c.summaryLines?.[0] || `매수 후보 점수 ${c.score ?? '-'}점 (${c.grade || '-'})`
        }
      );
    }

    // (2) 장전 후보·테마·공시 (등급)
    const preCandidates = preData?.topCandidates || [];
    for (const c of preCandidates) {
      const g = normalizeLetterGrade(c.grade);
      upsertStock(
        c.code,
        {
          name: c.name,
          market: c.market,
          price: c.price,
          priceText: c.priceText,
          changeRate: c.changeRate,
          tradingValueEok: c.tradingValueMillion ? Math.round(c.tradingValueMillion / 100) : null,
          wicsSector: c.sector || '',
          quickTech: {
            rsi14: c.rsi14 ?? null,
            volRatio: c.volRatio ?? null,
            alignment: c.alignment || null,
            supportPrice: c.supportPrice ?? null,
            stopLossPrice: c.stopLossPrice ?? null
          },
          quickFlow: {
            foreign1d: c.flow?.foreign1d ?? null,
            inst1d: c.flow?.inst1d ?? null
          }
        },
        {
          key: 'premarket',
          label: SOURCE_MENU_META.premarket.label,
          shortLabel: SOURCE_MENU_META.premarket.shortLabel,
          grade: g,
          score: c.score ?? null,
          reason: c.keyIssue || c.basis || `장전 후보 ${g}등급`
        }
      );
    }

    // (3) 수출·성장섹터·YoY/QoQ
    const exportStocks = exportData?.yoyQoqDeepStocks || [];
    for (const s of exportStocks) {
      const g = normalizeLetterGrade(s.growthGradeCode);
      upsertStock(
        s.code,
        {
          name: s.name,
          market: s.market,
          price: s.price,
          priceText: s.priceText,
          changeRate: s.changeRate,
          sectorName: s.sectorName || '',
          wicsSector: s.wicsSector || '',
          exportSectorName: s.sectorName || '',
          quickFlow: {
            foreign1d: s.flow?.foreign1d ?? null,
            inst1d: s.flow?.inst1d ?? null,
            foreign5d: s.flow?.foreign5d ?? null,
            inst5d: s.flow?.inst5d ?? null,
            consecutiveForeignBuyDays: s.flow?.consecutiveForeignBuyDays ?? 0
          }
        },
        {
          key: 'export_growth',
          label: SOURCE_MENU_META.export_growth.label,
          shortLabel: SOURCE_MENU_META.export_growth.shortLabel,
          grade: g,
          score: s.growthScore ?? null,
          reason: s.quarterly?.growthLabel
            ? `${s.sectorName || '성장섹터'} · ${s.quarterly.growthLabel} (${s.growthScore}점)`
            : `수출·성장섹터 ${g}등급 (${s.growthScore ?? '-'}점)`
        }
      );
    }

    // (4) 외국인 순매수·매수이유
    const foreignStocks = foreignData?.stocks || [];
    for (const s of foreignStocks) {
      const g = normalizeLetterGrade(s.growthGradeCode);
      upsertStock(
        s.code,
        {
          name: s.name,
          market: s.market,
          price: s.price,
          priceText: s.priceText,
          changeRate: s.changeRate,
          wicsSector: s.wicsSector || '',
          exportSectorName: s.exportSectorName || '',
          quickFlow: {
            foreign1d: s.flow?.foreign1d ?? null,
            inst1d: s.flow?.inst1d ?? null,
            foreign5d: s.flow?.foreign5d ?? null,
            inst5d: s.flow?.inst5d ?? null,
            foreign20d: s.flow?.foreign20d ?? null,
            foreignNetAmountEok: s.foreignNetAmountEok ?? null,
            instNetAmountEok: s.instNetAmountEok ?? null,
            isDualBuy: Boolean(s.isDualBuy),
            consecutiveForeignBuyDays: s.flow?.consecutiveForeignBuyDays ?? 0
          }
        },
        {
          key: 'foreign_buy',
          label: SOURCE_MENU_META.foreign_buy.label,
          shortLabel: SOURCE_MENU_META.foreign_buy.shortLabel,
          grade: g,
          score: s.growthScore ?? null,
          reason: s.primaryForeignReason || `외국인 순매수 ${s.foreignNetAmountEok ?? '-'}억원 (${g}등급)`
        }
      );
    }

    // 3단계: 각 종목의 통합 등급(A/B/C/D) 및 주도 테마 매칭 산출
    const evaluatedAll = [];
    const todayGradeMap = {};

    for (const stock of stockPool.values()) {
      const matchedThemes = matchStockToLeadingTheme(stock, leadingThemes, stockToLeadingThemes);
      const primaryTheme = matchedThemes[0] || null;
      const inLeadingTheme = Boolean(primaryTheme);

      const sourceCount = stock.sources.length;
      const isIntersection = sourceCount >= 2;
      const grades = stock.sources.map((s) => s.grade);
      const bestGrade = grades.sort((a, b) => (GRADE_ORDER[b] || 0) - (GRADE_ORDER[a] || 0))[0] || 'C';
      const numericScores = stock.sources.map((s) => s.score).filter((v) => typeof v === 'number' && Number.isFinite(v));
      const avgMenuScore = numericScores.length
        ? Math.round(numericScores.reduce((a, b) => a + b, 0) / numericScores.length)
        : (bestGrade === 'A' ? 82 : bestGrade === 'B' ? 68 : 52);

      // 통합 등급 산정:
      // - 치명적 악재가 없을 때, 네 메뉴 중 하나라도 A등급이면 A등급
      // - 2개 이상 교집합이면서 B등급 이상 & 평균 점수 68점 이상이면 교집합 시너지로 A등급 승격
      let combinedGrade = bestGrade;
      let promotedByIntersection = false;
      if (stock.hasSevereRisk) {
        combinedGrade = bestGrade === 'A' ? 'B' : 'D';
      } else if (bestGrade === 'A') {
        combinedGrade = 'A';
      } else if (isIntersection && bestGrade === 'B' && avgMenuScore >= 68) {
        combinedGrade = 'A';
        promotedByIntersection = true;
      }

      // 우선순위 점수: 교집합 가산점 최우선 + 메뉴 점수 + 주도 테마 강도
      const intersectionBonus = isIntersection ? (sourceCount - 1) * 18 : 0;
      const themeBonus = primaryTheme ? Math.round(primaryTheme.strengthScore * 0.25) : 0;
      const aCountBonus = stock.sources.filter((s) => s.grade === 'A').length * 6;
      const priorityScore = Math.min(140, avgMenuScore + intersectionBonus + themeBonus + aCountBonus);

      const item = {
        code: stock.code,
        name: stock.name,
        market: stock.market,
        price: stock.price,
        priceText: stock.priceText,
        changeRate: stock.changeRate,
        tradingValueEok: stock.tradingValueEok,
        grade: combinedGrade,
        bestSourceGrade: bestGrade,
        promotedByIntersection,
        priorityScore,
        avgMenuScore,
        inLeadingTheme,
        themeNo: primaryTheme?.themeNo || null,
        themeName: primaryTheme?.themeName || stock.rawThemeNames[0] || stock.exportSectorName || stock.wicsSector || '테마 미분류',
        themeRank: primaryTheme?.themeRank ?? null,
        themeStrengthScore: primaryTheme?.strengthScore ?? 0,
        themeStrengthLevel: primaryTheme?.strengthLevel || '-',
        themeChangeRate: primaryTheme?.themeChangeRate ?? null,
        themeMatchType: primaryTheme?.matchType || null,
        matchedThemes: matchedThemes.slice(0, 3),
        sourceCount,
        isIntersection,
        sourceKeys: stock.sources.map((s) => s.key),
        sources: stock.sources,
        quickTech: stock.quickTech,
        quickFlow: stock.quickFlow,
        links: buildStockLinks(stock.code)
      };

      evaluatedAll.push(item);
      todayGradeMap[stock.code] = {
        code: item.code,
        name: item.name,
        grade: item.grade,
        themeName: item.themeName,
        inLeadingTheme: item.inLeadingTheme,
        price: item.price,
        changeRate: item.changeRate,
        sourceCount: item.sourceCount,
        isIntersection: item.isIntersection
      };
    }

    // 4단계: 관찰 대상 선정 — 주도 테마 안의 A등급 종목 최대 20개 (B등급 전체 제외, 코드 기준 중복 제거 보장!)
    const seenACodes = new Set();
    const aGradeInLeadingThemes = evaluatedAll
      .filter((x) => {
        if (!x.inLeadingTheme || x.grade !== 'A') return false;
        if (seenACodes.has(x.code)) return false;
        seenACodes.add(x.code);
        return true;
      })
      .sort((a, b) => {
        if (a.isIntersection !== b.isIntersection) return a.isIntersection ? -1 : 1;
        if (b.sourceCount !== a.sourceCount) return b.sourceCount - a.sourceCount;
        if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
        if (b.themeStrengthScore !== a.themeStrengthScore) return b.themeStrengthScore - a.themeStrengthScore;
        return (b.changeRate ?? -99) - (a.changeRate ?? -99);
      })
      .slice(0, 20)
      .map((item, idx) => ({ rank: idx + 1, ...item }));

    // 5단계: 이전 저장 날짜(어제/직전 거래일)와 비교하여 변화 감지 (신규/이탈/등급/순위 변화)
    const existingDates = listAvailableSnapshotDates();
    const pastDates = existingDates.filter((d) => d < kst.dateStr);
    const prevDate = pastDates[0] || null;
    const prevSnapshot = prevDate ? getSnapshotByDate(prevDate) : null;

    const diff = computeDailyDiff(aGradeInLeadingThemes, todayGradeMap, prevSnapshot, prevDate, kst.dateStr, kst.dateStr);

    // 최종 관찰 목록(중복 합침·20개 확정 후)을 기준으로 테마 카드별 A등급 종목 수 재계산
    const cleanedLeadingThemes = reconcileThemeCountsWithItems(
      leadingThemes.map(({ tokens, ...rest }) => rest),
      diff.items
    );

    // 날짜별 스냅샷 저장 (오늘 A등급 최대 20개 + 전체 등급 추적용 gradeMap -> 서버 DB)
    const sourceStats = {
      buy_candidates: { ok: buyRes.status === 'fulfilled', count: buyCandidates.length },
      premarket: { ok: preRes.status === 'fulfilled', count: preCandidates.length },
      export_growth: { ok: exportRes.status === 'fulfilled', count: exportStocks.length },
      foreign_buy: { ok: foreignRes.status === 'fulfilled', count: foreignStocks.length }
    };

    const snapshotToSave = {
      date: kst.dateStr,
      savedAt: kst.iso,
      updatedAtKst: kst.formattedKst,
      leadingThemes: cleanedLeadingThemes,
      sourceStats,
      items: diff.items.map((x) => ({
        rank: x.rank,
        code: x.code,
        name: x.name,
        market: x.market,
        price: x.price,
        priceText: x.priceText,
        changeRate: x.changeRate,
        tradingValueEok: x.tradingValueEok,
        grade: x.grade,
        bestSourceGrade: x.bestSourceGrade,
        promotedByIntersection: x.promotedByIntersection,
        priorityScore: x.priorityScore,
        avgMenuScore: x.avgMenuScore,
        inLeadingTheme: x.inLeadingTheme,
        themeNo: x.themeNo,
        themeName: x.themeName,
        themeRank: x.themeRank,
        themeStrengthScore: x.themeStrengthScore,
        themeStrengthLevel: x.themeStrengthLevel,
        themeChangeRate: x.themeChangeRate,
        themeMatchType: x.themeMatchType,
        matchedThemes: x.matchedThemes || [],
        sourceCount: x.sourceCount,
        isIntersection: x.isIntersection,
        sourceKeys: x.sourceKeys,
        sources: x.sources,
        quickTech: x.quickTech,
        quickFlow: x.quickFlow,
        links: x.links
      })),
      gradeMap: todayGradeMap
    };

    const availableDates = saveDailyObservationSnapshot(kst.dateStr, snapshotToSave);
    const snapshotDates = listSnapshotSummaries(60);
    const storageInfo = getStorageInfo();

    // 저장 직후 최근 7일 순위 추이(종목별 며칠간 순위 변화) 첨부
    const recentRows = getRecentRankRows({ days: 7, upToDate: kst.dateStr });
    const itemsWithTrail = attachRecentRankTrails(diff.items, recentRows, kst.dateStr);
    const rankHistoryMatrix = buildRankHistoryMatrix({ days: 7, upToDate: kst.dateStr, todayDate: kst.dateStr });

    const payload = {
      ok: true,
      date: kst.dateStr,
      todayDate: kst.dateStr,
      isHistorical: false,
      updatedAt: kst.iso,
      updatedAtKst: kst.formattedKst,
      elapsedMs: Date.now() - startedAt,
      fromCache: false,
      marketSession: kstSession,
      availableDates,
      snapshotDates,
      storageInfo,
      comparedDate: prevDate,
      vsToday: null,
      rankHistoryMatrix,
      leadingThemes: cleanedLeadingThemes,
      sourceStats,
      summary: buildObservationSummary(itemsWithTrail, diff.droppedItems, diff.gradeChanges, cleanedLeadingThemes),
      items: itemsWithTrail,
      droppedItems: diff.droppedItems,
      gradeChanges: diff.gradeChanges,
      disclaimer: DISCLAIMER_TEXT
    };

    ENGINE_CACHE.set(cacheKey, { data: payload, expiresAt: Date.now() + 5 * 60_000 });
    latestObservationByDate.set(kst.dateStr, payload);
    latestObservationPayload = payload;
    return payload;
  })();

  inFlightBuild = job;
  try {
    return await job;
  } finally {
    inFlightBuild = null;
  }
}

function computeDailyDiff(todayItems, todayGradeMap, prevSnapshot, prevDate, currentDateStr = null, actualTodayDate = null) {
  const prevItems = prevSnapshot?.items || [];
  const prevItemMap = new Map(prevItems.map((x) => [x.code, x]));
  const prevGradeMap = prevSnapshot?.gradeMap || {};
  const hasPrev = Boolean(prevSnapshot && prevDate);
  const resolvedToday = actualTodayDate || getKstInfo().dateStr;
  const resolvedCurDate = currentDateStr || resolvedToday;

  // 오늘(또는 기준일) A등급 20개 각각에 신규/등급변화/유지 + 순위 변화 태그 부여
  const items = todayItems.map((item) => {
    const prevItem = prevItemMap.get(item.code) || null;
    const wasInList = Boolean(prevItem);
    const prevRank = prevItem?.rank ?? null;
    const rankDelta = (hasPrev && prevRank != null && item.rank != null) ? (prevRank - item.rank) : null;
    const prevGradeInfo = prevGradeMap[item.code] || null;
    const prevGrade = prevGradeInfo?.grade || (wasInList ? 'A' : null);

    let isNew = false;
    let gradeChange = null;
    let changeStatus = '유지';
    let rankChangeType = 'FIRST';
    let rankChangeLabel = '첫 기록';
    let rankComparisonText = `${formatRelativeDateLabel(resolvedCurDate, resolvedToday)} ${item.rank}위 (첫 기록일)`;

    if (hasPrev) {
      if (!wasInList) {
        isNew = true;
        rankChangeType = 'NEW';
        rankChangeLabel = '신규';
        rankComparisonText = buildRankComparisonSentence(prevDate, null, resolvedCurDate, item.rank, resolvedToday);
        if (prevGrade === 'B') {
          gradeChange = 'B→A';
          changeStatus = '신규 (B→A 승격)';
        } else if (prevGrade === 'C' || prevGrade === 'D') {
          gradeChange = `${prevGrade}→A`;
          changeStatus = `신규 (${prevGrade}→A)`;
        } else {
          changeStatus = '신규 진입';
        }
      } else {
        if (rankDelta > 0) {
          rankChangeType = 'UP';
          rankChangeLabel = `▲${rankDelta}`;
        } else if (rankDelta < 0) {
          rankChangeType = 'DOWN';
          rankChangeLabel = `▼${Math.abs(rankDelta)}`;
        } else {
          rankChangeType = 'SAME';
          rankChangeLabel = '—';
        }
        rankComparisonText = buildRankComparisonSentence(prevDate, prevRank, resolvedCurDate, item.rank, resolvedToday);
        if (prevGrade === 'B') {
          isNew = true;
          gradeChange = 'B→A';
          changeStatus = '신규 (B→A 승격)';
        } else {
          changeStatus = '연속 관찰';
        }
      }
    } else {
      changeStatus = '첫 기록일';
    }

    return {
      ...item,
      isNew,
      prevGrade,
      gradeChange,
      changeStatus,
      prevRank,
      rankDelta,
      rankChangeType,
      rankChangeLabel,
      rankComparisonText
    };
  });

  // 이탈 종목: 직전 A등급 20개에는 있었으나 오늘 A등급 20개에서 빠진 종목
  const todayCodeSet = new Set(items.map((x) => x.code));
  const droppedItems = [];
  if (hasPrev) {
    for (const prev of prevItems) {
      if (todayCodeSet.has(prev.code)) continue;
      const curInfo = todayGradeMap[prev.code] || null;
      const currentGrade = curInfo?.grade || '미포착';
      let dropReason = '네 메뉴 A등급 조건 이탈';
      let gradeChange = null;
      if (currentGrade === 'B') {
        gradeChange = 'A→B';
        dropReason = '등급 하락 (A→B)';
      } else if (currentGrade === 'C' || currentGrade === 'D') {
        gradeChange = `A→${currentGrade}`;
        dropReason = `등급 하락 (A→${currentGrade})`;
      } else if (currentGrade === 'A' && !curInfo?.inLeadingTheme) {
        dropReason = '오늘 주도 테마 밖 이동';
      } else if (currentGrade === 'A') {
        dropReason = 'A등급 상위 20위권 밖';
      }

      droppedItems.push({
        code: prev.code,
        name: prev.name,
        prevThemeName: prev.themeName,
        prevRank: prev.rank,
        prevPrice: prev.price,
        currentPrice: curInfo?.price ?? null,
        currentChangeRate: curInfo?.changeRate ?? null,
        currentGrade,
        gradeChange,
        dropReason,
        rankComparisonText: buildRankComparisonSentence(prevDate, prev.rank, resolvedCurDate, null, resolvedToday),
        links: buildStockLinks(prev.code)
      });
    }
  }

  // 등급 변화 종목 따로 정리 (B→A, A→B)
  const upgradedBtoA = [];
  const downgradedAtoB = [];

  if (hasPrev) {
    // 1) B→A: 어제 B등급 -> 오늘 A등급 (관찰 대상 신규 진입 포함)
    for (const item of items) {
      if (item.prevGrade === 'B') {
        upgradedBtoA.push({
          code: item.code,
          name: item.name,
          themeName: item.themeName,
          price: item.price,
          changeRate: item.changeRate,
          fromGrade: 'B',
          toGrade: 'A',
          inWatchlist: true,
          isIntersection: item.isIntersection,
          sourceCount: item.sourceCount
        });
      }
    }
    // 2) A→B: 어제 A등급 -> 오늘 B등급
    for (const [code, prevInfo] of Object.entries(prevGradeMap)) {
      if (prevInfo?.grade !== 'A') continue;
      const curInfo = todayGradeMap[code];
      if (curInfo && curInfo.grade === 'B') {
        downgradedAtoB.push({
          code,
          name: curInfo.name || prevInfo.name,
          themeName: curInfo.themeName || prevInfo.themeName,
          price: curInfo.price ?? prevInfo.price ?? null,
          changeRate: curInfo.changeRate ?? null,
          fromGrade: 'A',
          toGrade: 'B',
          wasInWatchlist: prevItemMap.has(code)
        });
      }
    }
  }

  return {
    items,
    droppedItems,
    gradeChanges: {
      upgradedBtoA,
      downgradedAtoB,
      totalCount: upgradedBtoA.length + downgradedAtoB.length
    }
  };
}

function buildObservationSummary(items, droppedItems, gradeChanges, leadingThemes) {
  return {
    leadingThemeCount: leadingThemes.length,
    topThemeName: leadingThemes[0]?.name || '-',
    topThemeStrength: leadingThemes[0]?.strengthScore ?? 0,
    totalCount: items.length,
    maxLimit: 20,
    newCount: items.filter((x) => x.isNew).length,
    intersectionCount: items.filter((x) => x.isIntersection).length,
    droppedCount: droppedItems.length,
    upgradedBtoACount: gradeChanges.upgradedBtoA.length,
    downgradedAtoBCount: gradeChanges.downgradedAtoB.length,
    rankUpCount: items.filter((x) => x.rankChangeType === 'UP').length,
    rankDownCount: items.filter((x) => x.rankChangeType === 'DOWN').length,
    rankSameCount: items.filter((x) => x.rankChangeType === 'SAME').length
  };
}

// ---------- 눌림목 판정 알고리즘 ----------
function evaluatePullback(candles, tech) {
  if (!Array.isArray(candles) || candles.length < 20 || !tech?.available) {
    return {
      isPullback: false,
      status: '판단 유보 (데이터 부족)',
      statusCode: 'UNKNOWN',
      score: 0,
      pullbackFromHighPct: null,
      reasons: ['일봉 데이터가 20거래일 미만이어서 눌림목 여부를 판정할 수 없습니다.']
    };
  }

  const sorted = [...candles]
    .filter((c) => Number(c.closePrice) > 0)
    .sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)));
  const n = sorted.length;
  const last = sorted[n - 1];
  const close = last.closePrice;

  const recent20 = sorted.slice(-20);
  let high20 = -Infinity;
  let high20Idx = 0;
  recent20.forEach((c, idx) => {
    const h = c.highPrice || c.closePrice;
    if (h >= high20) {
      high20 = h;
      high20Idx = idx;
    }
  });
  const daysSinceHigh = recent20.length - 1 - high20Idx;
  const fromHigh20Pct = round(((close - high20) / high20) * 100, 2);

  // 20일선 기울기 (현재 vs 5거래일 전)
  const closes = sorted.map((c) => c.closePrice);
  const calcSmaAt = (endIdx, period) => {
    if (endIdx < period - 1) return null;
    let sum = 0;
    for (let i = endIdx - period + 1; i <= endIdx; i++) sum += closes[i];
    return sum / period;
  };
  const ma20Now = tech.ma?.ma20;
  const ma20FiveAgo = calcSmaAt(n - 6, 20);
  const ma20Rising = Boolean(ma20Now && ma20FiveAgo && ma20Now > ma20FiveAgo);

  const ma5 = tech.ma?.ma5;
  const ma10 = tech.ma?.ma10;
  const ma60 = tech.ma?.ma60;
  const rsi14 = tech.rsi14;

  // 조정 구간 거래량 감소 여부 (고점 이후 평균 거래량 vs 고점 부근 거래량)
  const highBarVol = recent20[high20Idx]?.accumulatedTradingVolume || 0;
  const afterHighSlice = recent20.slice(high20Idx + 1);
  const afterHighAvgVol = afterHighSlice.length > 0
    ? afterHighSlice.reduce((a, b) => a + (b.accumulatedTradingVolume || 0), 0) / afterHighSlice.length
    : null;
  const volCooledAfterHigh = Boolean(highBarVol > 0 && afterHighAvgVol !== null && afterHighAvgVol < highBarVol * 0.85);

  const distToMa = (maVal) => (maVal ? round(((close - maVal) / maVal) * 100, 2) : null);
  const distMa5 = distToMa(ma5);
  const distMa10 = distToMa(ma10);
  const distMa20 = distToMa(ma20Now);

  const nearKeyMa =
    (distMa5 !== null && distMa5 >= -2.5 && distMa5 <= 3.5) ||
    (distMa10 !== null && distMa10 >= -3.0 && distMa10 <= 3.5) ||
    (distMa20 !== null && distMa20 >= -3.0 && distMa20 <= 4.0);

  let score = 0;
  const reasons = [];

  // 1) 상승 추세 유지 여부
  if (tech.alignment?.includes('정배열')) {
    score += 25;
    reasons.push(`이동평균선 ${tech.alignment} 상태로 상승 추세가 유지되고 있습니다.`);
  } else if (ma20Now && close >= ma20Now * 0.98 && ma20Rising) {
    score += 18;
    reasons.push(`20일선(${ma20Now.toLocaleString()}원)이 우상향하며 주가가 20일선 부근을 지키고 있습니다.`);
  } else if (ma20Now && close < ma20Now * 0.95) {
    score -= 20;
    reasons.push(`현재가가 20일선(${ma20Now.toLocaleString()}원) 대비 ${distMa20}% 하회해 단기 추세 약화가 관찰됩니다.`);
  } else {
    reasons.push(`이동평균선은 '${tech.alignment}' 구간으로 방향성 확인이 필요합니다.`);
  }

  // 2) 고점 대비 건전한 조정 폭
  if (fromHigh20Pct !== null && fromHigh20Pct <= -2.5 && fromHigh20Pct >= -14.0 && daysSinceHigh >= 1) {
    score += 25;
    reasons.push(`최근 20일 고점(${high20.toLocaleString()}원) 대비 ${fromHigh20Pct}% 조정 구간(${daysSinceHigh}거래일 경과)으로 과열을 식히는 흐름입니다.`);
  } else if (fromHigh20Pct !== null && fromHigh20Pct > -2.5) {
    score -= 10;
    reasons.push(`최근 20일 고점(${high20.toLocaleString()}원)과 이격이 ${fromHigh20Pct}%로 고점 돌파/추격 구간에 가깝습니다.`);
  } else if (fromHigh20Pct !== null && fromHigh20Pct < -14.0) {
    score -= 10;
    reasons.push(`최근 20일 고점 대비 ${fromHigh20Pct}%로 조정 폭이 깊어 지지선 안착 확인이 우선입니다.`);
  }

  // 3) 핵심 이평선 지지 근접
  if (nearKeyMa) {
    score += 20;
    const nearLabels = [];
    if (distMa5 !== null && Math.abs(distMa5) <= 3.5) nearLabels.push(`5일선(${distMa5 > 0 ? '+' : ''}${distMa5}%)`);
    if (distMa10 !== null && Math.abs(distMa10) <= 3.5) nearLabels.push(`10일선(${distMa10 > 0 ? '+' : ''}${distMa10}%)`);
    if (distMa20 !== null && Math.abs(distMa20) <= 4.0) nearLabels.push(`20일선(${distMa20 > 0 ? '+' : ''}${distMa20}%)`);
    reasons.push(`${nearLabels.join(' · ')} 부근에서 지지 여부를 테스트하는 위치입니다.`);
  }

  // 4) RSI 적정 구간
  if (rsi14 !== null) {
    if (rsi14 >= 45 && rsi14 <= 65) {
      score += 15;
      reasons.push(`RSI(14)가 ${rsi14}로 과매수 부담 없이 재상승 에너지를 모으는 중립·강세 구간입니다.`);
    } else if (rsi14 >= 70) {
      score -= 15;
      reasons.push(`RSI(14)가 ${rsi14}로 단기 과매수 구간에 있어 눌림목보다는 과열 주의 구간으로 보입니다.`);
    } else if (rsi14 < 40) {
      reasons.push(`RSI(14)가 ${rsi14}로 단기 매도 압력이 남아있어 반등 신호 확인이 필요합니다.`);
    }
  }

  // 5) 고점 이후 거래량 진정
  if (volCooledAfterHigh) {
    score += 15;
    reasons.push('고점 형성 이후 조정 과정에서 거래량이 줄어들며 매물 소화 흐름이 관찰됩니다.');
  } else if (tech.volume?.ratio >= 1.5 && fromHigh20Pct !== null && fromHigh20Pct <= -2.0) {
    score += 10;
    reasons.push(`조정 이후 최근 거래량이 20일 평균 대비 ${tech.volume.ratio}배로 다시 붙는 움직임이 보입니다.`);
  }

  let isPullback = false;
  let status = '중립·방향 탐색';
  let statusCode = 'NEUTRAL';

  if (score >= 60 && fromHigh20Pct !== null && fromHigh20Pct <= -2.0 && (!ma20Now || close >= ma20Now * 0.96)) {
    isPullback = true;
    status = '눌림목 구간으로 보임';
    statusCode = 'PULLBACK';
  } else if (score >= 42 && (!ma20Now || close >= ma20Now * 0.96) && (rsi14 === null || rsi14 < 70)) {
    isPullback = true;
    status = '눌림목 근접 (관찰 구간)';
    statusCode = 'NEAR_PULLBACK';
  } else if ((fromHigh20Pct !== null && fromHigh20Pct > -2.5) || (rsi14 !== null && rsi14 >= 70)) {
    isPullback = false;
    status = '고점 돌파·추격 구간 (눌림목 아님)';
    statusCode = 'EXTENDED';
  } else if (ma20Now && close < ma20Now * 0.95) {
    isPullback = false;
    status = '추세 이탈 주의 구간';
    statusCode = 'BROKEN';
  }

  return {
    isPullback,
    status,
    statusCode,
    score: Math.max(0, Math.min(100, score)),
    high20: Math.round(high20),
    pullbackFromHighPct: fromHigh20Pct,
    daysSinceHigh,
    ma20Rising,
    distMa5,
    distMa10,
    distMa20,
    ma60: ma60 || null,
    reasons
  };
}

// ---------- 거래량 유입 여부 판정 ----------
function evaluateVolumeFlow(candles, tech, vol60m = null) {
  const ratio = tech?.volume?.ratio ?? null;
  const ratioPct = ratio !== null ? Math.round(ratio * 100) : null;
  const lastVol = tech?.volume?.last ?? 0;
  const avg20 = tech?.volume?.avg20 ?? 0;

  let vol5vsPrev15Pct = null;
  if (Array.isArray(candles) && candles.length >= 20) {
    const sorted = [...candles].sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)));
    const recent5 = sorted.slice(-5).reduce((a, b) => a + (b.accumulatedTradingVolume || 0), 0) / 5;
    const prev15 = sorted.slice(-20, -5).reduce((a, b) => a + (b.accumulatedTradingVolume || 0), 0) / 15;
    if (prev15 > 0) vol5vsPrev15Pct = Math.round((recent5 / prev15) * 100);
  }

  const vol60RatioPct = vol60m?.ratioPct ?? null;

  let isComingIn = false;
  let status = '보통 (관찰 필요)';
  let statusCode = 'NORMAL';

  if ((ratio !== null && ratio >= 2.0) || (vol60RatioPct !== null && vol60RatioPct >= 200)) {
    isComingIn = true;
    status = '강한 거래량 유입 중';
    statusCode = 'STRONG_INFLOW';
  } else if ((ratio !== null && ratio >= 1.3) || (vol5vsPrev15Pct !== null && vol5vsPrev15Pct >= 130) || (vol60RatioPct !== null && vol60RatioPct >= 150)) {
    isComingIn = true;
    status = '거래량 점진적 유입';
    statusCode = 'INFLOW';
  } else if (ratio !== null && ratio < 0.7) {
    isComingIn = false;
    status = '거래량 위축 구간';
    statusCode = 'LOW';
  }

  const details = [];
  if (ratio !== null) {
    details.push(`최근 거래량 ${lastVol.toLocaleString()}주 (20일 평균 ${avg20.toLocaleString()}주 대비 ${ratio}배 / ${ratioPct}%)`);
  }
  if (vol5vsPrev15Pct !== null) {
    details.push(`최근 5일 평균 거래량이 직전 15일 평균 대비 ${vol5vsPrev15Pct}% 수준입니다.`);
  }
  if (vol60RatioPct !== null) {
    details.push(`최근 60분봉 거래량이 20봉 평균 대비 ${vol60RatioPct}% 수준입니다.`);
  }
  if (tech?.obv?.trend) {
    details.push(`OBV(누적거래량) 흐름: ${tech.obv.trend}`);
  }

  return {
    isComingIn,
    status,
    statusCode,
    lastVolume: lastVol,
    avg20Volume: avg20,
    ratio,
    ratioPct,
    vol5vsPrev15Pct,
    vol60RatioPct,
    obvTrend: tech?.obv?.trend || '데이터 없음',
    details
  };
}

// ---------- 하락할 수 있는 지점 (지지선 · 손절 참고 가격) ----------
function evaluateDownsideLevels(price, tech) {
  if (!tech?.available || !price) {
    return {
      available: false,
      support1: null,
      support1Pct: null,
      support1Basis: '데이터 부족',
      support2: null,
      support2Pct: null,
      support2Basis: '데이터 부족',
      stopLossRef: null,
      stopLossPct: null,
      resistance1: null,
      resistance2: null,
      cautionText: '차트 데이터가 부족해 지지선과 손절 참고 가격을 계산할 수 없습니다.'
    };
  }

  const pctFromPrice = (lvl) => (lvl && price > 0 ? round(((lvl - price) / price) * 100, 2) : null);

  const labelBasis = (lvl) => {
    if (!lvl) return '단기 변동성 기준';
    const near = (ref) => ref && Math.abs(lvl - ref) / ref <= 0.015;
    if (near(tech.ma?.ma5)) return '5일 이동평균선 부근';
    if (near(tech.ma?.ma10)) return '10일 이동평균선 부근';
    if (near(tech.ma?.ma20)) return '20일 이동평균선(생명선) 부근';
    if (near(tech.ma?.ma60)) return '60일 이동평균선(중기 지지) 부근';
    if (near(tech.bb?.lower)) return '볼린저밴드 하단 부근';
    if (near(tech.range60d?.low)) return '최근 60일 저점 부근';
    return '주요 매물대 하단 지지 구간';
  };

  const s1 = tech.levels.support1;
  const s2 = tech.levels.support2;
  const stopRef = tech.levels.stopLossRef;

  const s1Pct = pctFromPrice(s1);
  const s2Pct = pctFromPrice(s2);
  const stopPct = pctFromPrice(stopRef);

  return {
    available: true,
    support1: s1,
    support1Pct: s1Pct,
    support1Basis: labelBasis(s1),
    support2: s2,
    support2Pct: s2Pct,
    support2Basis: labelBasis(s2),
    stopLossRef: stopRef,
    stopLossPct: stopPct,
    resistance1: tech.levels.resistance1,
    resistance1Pct: pctFromPrice(tech.levels.resistance1),
    resistance2: tech.levels.resistance2,
    resistance2Pct: pctFromPrice(tech.levels.resistance2),
    cautionText: `1차 지지선 ${s1.toLocaleString()}원(${s1Pct}%)이 무너지면 단기 매물이 나올 수 있으며, 손절 참고 가격 ${stopRef.toLocaleString()}원(${stopPct}%)을 종가 기준으로 이탈하면 하락 추세로 전환될 수 있습니다.`
  };
}

// ---------- 유튜브 콘텐츠 변환 (금지어 차단 + 객관적 분석 표현 전용) ----------
const FORBIDDEN_RECOMMEND_PATTERNS = [
  /사라/g,
  /사세요/g,
  /매수하세요/g,
  /지금\s*매수/g,
  /강력\s*매수/g,
  /추천합니다/g,
  /종목\s*추천(?!이\s*아니)/g,
  /무조건\s*오른/g,
  /확정\s*상승/g,
  /대박\s*종목/g,
  /꼭\s*담아/g,
  /풀매수/g
];

export function sanitizeAnalysisCopy(text) {
  let out = String(text || '');
  for (const regex of FORBIDDEN_RECOMMEND_PATTERNS) {
    out = out.replace(regex, '관찰해 볼 수 있다');
  }
  return out;
}

export function generateYoutubeContent(detail) {
  const name = detail.name || detail.code;
  const theme = detail.themeName || '주도 테마';
  const priceText = detail.price ? `${Number(detail.price).toLocaleString()}원` : '-';
  const rateText = detail.changeRate !== null && detail.changeRate !== undefined
    ? `${detail.changeRate > 0 ? '+' : ''}${Number(detail.changeRate).toFixed(2)}%`
    : '보합';
  const isNew = Boolean(detail.observation?.isNew);
  const gradeChange = detail.observation?.gradeChange || null;
  const isIntersection = Boolean(detail.observation?.isIntersection);
  const sourceLabels = (detail.observation?.sources || []).map((s) => s.shortLabel || s.label);
  const sourceCount = sourceLabels.length;

  const pb = detail.pullbackAnalysis || {};
  const ds = detail.downsideLevels || {};
  const vf = detail.volumeAnalysis || {};
  const flow = detail.investorFlow || {};
  const rsi14 = detail.technicals?.rsi14;
  const alignment = detail.technicals?.alignment || '혼조 배열';

  const s1Text = ds.support1 ? `${ds.support1.toLocaleString()}원` : '단기 지지선';
  const stopText = ds.stopLossRef ? `${ds.stopLossRef.toLocaleString()}원` : '손절 참고 가격';
  const volRatioText = vf.ratio ? `20일 평균 대비 ${vf.ratio}배` : '평소 수준';

  const pullbackPhrase = pb.isPullback
    ? '눌림목 구간으로 보인다'
    : pb.statusCode === 'EXTENDED'
      ? '단기 고점 부근으로 과열 여부를 함께 봐야 하는 자리로 보인다'
      : '지지선 안착 여부를 먼저 확인해야 하는 자리로 보인다';

  const foreignPhrase = (flow.cum5d?.foreign ?? 0) > 0 && (flow.cum5d?.institution ?? 0) > 0
    ? `최근 5일 기준 외국인과 기관의 동반 순매수 흐름이 관찰된다`
    : (flow.cum5d?.foreign ?? 0) > 0
      ? `최근 5일 기준 외국인 순매수 유입이 이어지는 모습이다`
      : (flow.cum5d?.institution ?? 0) > 0
        ? `최근 5일 기준 기관 중심의 수급 유입이 확인된다`
        : `외국인·기관 수급은 혼조세로 추가 확인이 필요한 구간이다`;

  const entryTag = gradeChange === 'B→A'
    ? 'B등급에서 A등급으로 신규 진입한'
    : isNew
      ? '오늘 A등급 관찰 목록에 새로 들어온'
      : '주도 테마 A등급 목록에서 관찰 중인';

  const rawTitles = [
    `[차트 분석 공부] 오늘 주도 테마 '${theme}' ${entryTag} ${name}, 지금 자리 정리`,
    `${name} 차트 체크 | ${pb.isPullback ? '눌림목으로 보이는 근거' : '이평선·RSI 흐름'}와 ${s1Text} 지지선 분석`,
    isIntersection
      ? `${sourceCount}개 지표 교집합 포착! ${theme} 테마 ${name}, 거래량과 하락 분기점(${stopText}) 점검`
      : `${theme} 강세 속 ${name} A등급 관찰 기록 — 이 지점(${stopText})을 깨면 하락할 수 있다`,
    `${name} 거래량 ${volRatioText} · 수급 변화 분석 (차트 공부 노트)`,
    `[오늘의 관찰 종목] ${name} (${detail.code}) — 눌림목·수급·리스크 가격 한눈에 복기`
  ];

  const titles = rawTitles.map((t) => sanitizeAnalysisCopy(t));

  const longFormOutline = sanitizeAnalysisCopy([
    `[유튜브 롱폼 차트 분석 대본 개요 — ${name} (${detail.code})]`,
    ``,
    `※ 시작 고지 (필수)`,
    `"안녕하세요. 오늘 영상은 ${DISCLAIMER_TEXT} 차트 분석 공부와 관찰 기록 정리 목적입니다."`,
    ``,
    `1. 오늘의 주도 테마와 선정 배경 (0:00 ~ 1:30)`,
    `- 오늘 시장 주도 테마: [${theme}] (강도 ${detail.observation?.themeStrengthScore || '-'}점 / ${detail.observation?.themeStrengthLevel || '-'})`,
    `- ${name}은(는) ${entryTag} 종목으로, 현재가 ${priceText} (${rateText}) 흐름을 보이고 있다.`,
    sourceCount > 0
      ? `- 포착 출처: ${sourceLabels.join(', ')}${isIntersection ? ` (총 ${sourceCount}개 메뉴 교집합)` : ''}`
      : `- 포착 출처: 주도 테마 A등급 관찰 목록`,
    ``,
    `2. 캔들·이동평균선·RSI 및 눌림목 분석 (1:30 ~ 4:00)`,
    `- 이동평균선 배열: ${alignment} / RSI(14): ${rsi14 ?? '-'}`,
    `- 눌림목 판정: ${pb.status || '-'} → 현재 차트는 ${pullbackPhrase}.`,
    ...(pb.reasons || []).slice(0, 3).map((r) => `  · 근거: ${r}`),
    ``,
    `3. 거래량 유입 여부와 외국인·기관 수급 (4:00 ~ 6:00)`,
    `- 거래량 상태: ${vf.status || '-'} (${volRatioText}, OBV: ${vf.obvTrend || '-'})`,
    `- 수급 흐름: ${foreignPhrase}.`,
    `  · 최근 5일 누적 — 외국인 ${flow.cum5d?.foreign != null ? `${flow.cum5d.foreign > 0 ? '+' : ''}${flow.cum5d.foreign.toLocaleString()}주` : '-'} / 기관 ${flow.cum5d?.institution != null ? `${flow.cum5d.institution > 0 ? '+' : ''}${flow.cum5d.institution.toLocaleString()}주` : '-'}`,
    ``,
    `4. 하락할 수 있는 지점과 리스크 체크 (6:00 ~ 7:30)`,
    `- 1차 지지선: ${s1Text} (${ds.support1Basis || '-'}, 현재가 대비 ${ds.support1Pct ?? '-'}%)`,
    `- 2차 지지선: ${ds.support2 ? `${ds.support2.toLocaleString()}원` : '-'} (${ds.support2Basis || '-'}, 현재가 대비 ${ds.support2Pct ?? '-'}%)`,
    `- 손절 참고 가격: ${stopText} (현재가 대비 ${ds.stopLossPct ?? '-'}%)`,
    `- 핵심 리스크 문장: "이 지점(${stopText})을 종가 기준으로 깨면 단기 추세가 꺾이며 추가 하락할 수 있다."`,
    ``,
    `5. 마무리 및 기록 복기 예고 (7:30 ~ 8:00)`,
    `- 오늘 기록한 관찰 가격(${priceText}) 대비 이후 실제 등락은 다음 복기 영상에서 맞았든 틀렸든 그대로 점검할 예정이다.`,
    `- 마무리 고지: "다시 한번 말씀드리지만, ${DISCLAIMER_TEXT}"`
  ].join('\n'));

  const shorts45s = sanitizeAnalysisCopy([
    `[45초 쇼츠 대본 — ${name} (${detail.code}) 차트 공부]`,
    ``,
    `[0~5초 | 훅]`,
    `"오늘 주도 테마 '${theme}' 안에서 ${isNew ? '새로 A등급에 들어온' : '관찰 중인'} ${name}, 차트 자리 45초 만에 정리해 봅니다."`,
    ``,
    `[5~15초 | 선정 배경]`,
    `"현재가는 ${priceText}(${rateText}). ${isIntersection ? `${sourceLabels.join('과 ')} 등 ${sourceCount}개 조건에 교집합으로 포착됐습니다.` : `${sourceLabels[0] || '관찰 필터'} 기준 A등급에 올라온 흐름입니다.`}"`,
    ``,
    `[15~30초 | 차트·눌림목·거래량·수급]`,
    `"차트를 보면 ${alignment}, RSI는 ${rsi14 ?? '-'} 구간으로 ${pullbackPhrase}. 거래량은 ${volRatioText}로 ${vf.isComingIn ? '유입되는 흐름이 관찰되며' : '추이를 지켜봐야 하며'}, ${foreignPhrase}."`,
    ``,
    `[30~40초 | 하락 가능 지점]`,
    `"다만 중요한 건 리스크 자리입니다. 1차 지지선은 ${s1Text}, 손절 참고 가격은 ${stopText}으로 보이며, 이 지점을 깨면 하락할 수 있다는 점을 꼭 체크해야 합니다."`,
    ``,
    `[40~45초 | 면책 마무리]`,
    `"오늘 기록은 나중에 결과까지 그대로 복기합니다. ${DISCLAIMER_TEXT}"`
  ].join('\n'));

  const safetyVerified = !FORBIDDEN_RECOMMEND_PATTERNS.some(
    (re) => re.test(titles.join(' ')) || re.test(longFormOutline) || re.test(shorts45s)
  );

  return {
    titles,
    longFormOutline,
    shorts45s,
    safetyVerified,
    disclaimer: DISCLAIMER_TEXT
  };
}

// ---------- 종목 분석 카드 상세 조회 (목록 항목의 테마·등급·선정메뉴·교집합 단일 원본 유지) ----------
function normalizeIncomingObsItem(raw, cleanCode) {
  if (!raw || typeof raw !== 'object') return null;
  const rawCode = String(raw.code || '').replace(/^A/i, '').trim();
  if (rawCode && rawCode !== cleanCode) return null;
  const sources = Array.isArray(raw.sources)
    ? raw.sources.map((s) => ({
      key: String(s.key || ''),
      label: String(s.label || SOURCE_MENU_META[s.key]?.label || s.key || ''),
      shortLabel: String(s.shortLabel || SOURCE_MENU_META[s.key]?.shortLabel || s.key || ''),
      grade: String(s.grade || 'A'),
      score: typeof s.score === 'number' ? s.score : null,
      reason: String(s.reason || '')
    })).filter((s) => s.key)
    : [];
  const sourceCount = typeof raw.sourceCount === 'number' ? raw.sourceCount : sources.length;
  return {
    ...raw,
    code: cleanCode,
    grade: raw.grade || 'A',
    themeName: raw.themeName || null,
    themeStrengthScore: raw.themeStrengthScore ?? null,
    themeStrengthLevel: raw.themeStrengthLevel || '-',
    sources,
    sourceKeys: Array.isArray(raw.sourceKeys) && raw.sourceKeys.length ? raw.sourceKeys : sources.map((s) => s.key),
    sourceCount,
    isIntersection: typeof raw.isIntersection === 'boolean' ? raw.isIntersection : sourceCount >= 2
  };
}

export async function getDailyObservationDetail(code, tf = 'day', opts = {}) {
  const cleanCode = String(code || '').replace(/^A/i, '').trim();
  const validTf = ['day', 'week', 'min60'].includes(tf) ? tf : 'day';
  const kst = getKstInfo();
  const requestedDate = opts?.date && /^\d{4}-\d{2}-\d{2}$/.test(opts.date) ? opts.date : kst.dateStr;

  // 1순위: 프론트엔드 목록에서 그대로 전달받은 항목(단일 원본 — 덮어쓰기 절대 금지)
  let obsItem = normalizeIncomingObsItem(opts?.listItem, cleanCode);

  // 2순위: 인메모리 캐시 / 최근 생성된 관찰 목록(TTL 무관)에서 조회
  if (!obsItem) {
    const cachedObs = ENGINE_CACHE.get(`obs:${requestedDate}`)?.data
      || latestObservationByDate.get(requestedDate)
      || latestObservationPayload
      || null;
    obsItem = cachedObs?.items?.find((x) => x.code === cleanCode) || null;
  }

  // 3순위: 서버 DB 스냅샷(요청 날짜 -> 최신 저장일 순)에서 조회
  if (!obsItem) {
    const latestDate = listAvailableSnapshotDates()[0] || null;
    const targetSnap = getSnapshotByDate(requestedDate) || (latestDate ? getSnapshotByDate(latestDate) : null);
    obsItem = targetSnap?.items?.find((x) => x.code === cleanCode) || null;
  }

  const [full, tfChart, res60m] = await Promise.all([
    fetchStockFullData(cleanCode),
    validTf === 'day'
      ? Promise.resolve(null)
      : fetchStockChartByTimeframe(cleanCode, validTf).catch(() => ({ candles: [] })),
    fetchStock60MinCandles(cleanCode).catch(() => ({ candles: [] }))
  ]);

  if (!full?.basic?.itemCode) {
    throw new Error(`종목코드 ${cleanCode} 정보를 찾을 수 없습니다.`);
  }

  const resolvedQuote = resolveOverMarketQuote(full.basic);
  const price = resolvedQuote.price ?? obsItem?.price ?? null;
  const change = resolvedQuote.change ?? null;
  const changeRate = resolvedQuote.changeRate ?? obsItem?.changeRate ?? null;

  const tech = computeTechnicals(full.candles || []);

  // 차트 표준 캔들 포맷 (chartEngine.js용: time, open, high, low, close, volume)
  const dayCandles = [...(full.candles || [])]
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

  const chartCandles = validTf === 'day' ? dayCandles : (tfChart?.candles || dayCandles);

  // 60분봉 최근 거래량 비율 계산
  let vol60Summary = null;
  const bars60 = (res60m?.candles || []).filter((b) => b && Number(b.close) > 0);
  if (bars60.length >= 10) {
    const latest = bars60[bars60.length - 1];
    const prevBars = bars60.slice(Math.max(0, bars60.length - 21), bars60.length - 1);
    const avg20 = prevBars.length ? prevBars.reduce((a, b) => a + (Number(b.volume) || 0), 0) / prevBars.length : 0;
    if (avg20 > 0) {
      vol60Summary = {
        latestTime: latest.time,
        latestVol: Number(latest.volume || 0),
        avg20Vol: Math.round(avg20),
        ratioPct: Math.round((Number(latest.volume || 0) / avg20) * 100)
      };
    }
  }

  // 눌림목 / 하락 가능 지점 / 거래량 유입 분석
  const pullbackAnalysis = evaluatePullback(full.candles || [], tech);
  const downsideLevels = evaluateDownsideLevels(price || tech.lastClose, tech);
  const volumeAnalysis = evaluateVolumeFlow(full.candles || [], tech, vol60Summary);

  // 외국인·기관 수급 정리
  const infoMap = {};
  for (const row of (full.integration?.totalInfos || [])) infoMap[row.code] = row.value;

  const naverDeals = (full.integration?.dealTrendInfos || []).slice(0, 10).map((d) => ({
    date: d.bizdate ? `${d.bizdate.slice(0, 4)}-${d.bizdate.slice(4, 6)}-${d.bizdate.slice(6, 8)}` : '',
    closePrice: parseNum(d.closePrice),
    foreign: parseNum(d.foreignerPureBuyQuant) || 0,
    institution: parseNum(d.organPureBuyQuant) || 0,
    individual: parseNum(d.individualPureBuyQuant) || 0,
    foreignRatio: d.foreignerHoldRatio || null
  }));

  const daum20 = (full.daumInvestor || []).slice(0, 20);
  const sum = (arr, fn) => arr.reduce((a, b) => a + (fn(b) || 0), 0);
  const cum5dForeign = daum20.length
    ? sum(daum20.slice(0, 5), (x) => x.foreignStraightPurchaseVolume)
    : sum(naverDeals.slice(0, 5), (x) => x.foreign);
  const cum5dInst = daum20.length
    ? sum(daum20.slice(0, 5), (x) => x.institutionStraightPurchaseVolume)
    : sum(naverDeals.slice(0, 5), (x) => x.institution);
  const cum20dForeign = daum20.length ? sum(daum20, (x) => x.foreignStraightPurchaseVolume) : null;
  const cum20dInst = daum20.length ? sum(daum20, (x) => x.institutionStraightPurchaseVolume) : null;

  const dailyFlowArr = naverDeals.length
    ? naverDeals
    : daum20.slice(0, 10).map((d) => ({
      date: d.date?.slice(0, 10) || '',
      closePrice: d.tradePrice ?? null,
      foreign: d.foreignStraightPurchaseVolume || 0,
      institution: d.institutionStraightPurchaseVolume || 0,
      individual: null
    }));

  let foreignStreak = 0;
  for (const row of dailyFlowArr) {
    if ((row.foreign || 0) > 0) foreignStreak += 1;
    else break;
  }
  let instStreak = 0;
  for (const row of dailyFlowArr) {
    if ((row.institution || 0) > 0) instStreak += 1;
    else break;
  }

  let flowStatus = '혼조·관찰';
  if (cum5dForeign > 0 && cum5dInst > 0) flowStatus = '외인·기관 동반 순매수 (쌍끌이)';
  else if (cum5dForeign > 0) flowStatus = '외국인 순매수 우위';
  else if (cum5dInst > 0) flowStatus = '기관 순매수 우위';
  else if (cum5dForeign < 0 && cum5dInst < 0) flowStatus = '외인·기관 동반 순매도 주의';

  const investorFlow = {
    asOf: dailyFlowArr[0]?.date || '데이터 없음',
    status: flowStatus,
    foreignRatio: full.daumQuote?.foreignRatio
      ? Number((full.daumQuote.foreignRatio * 100).toFixed(2))
      : parseNum(infoMap.foreignRate),
    foreignStreak,
    instStreak,
    latest: dailyFlowArr[0] || null,
    cum5d: { foreign: cum5dForeign, institution: cum5dInst },
    cum20d: { foreign: cum20dForeign, institution: cum20dInst },
    daily: dailyFlowArr.slice(0, 5)
  };

  // 해당 종목의 기존 기록 및 최근 14일 순위 변화 이력 조회
  const recStore = loadRecordsStore();
  const stockRecords = recStore.records.filter((r) => r.code === cleanCode);
  const rankRows = getRecentRankRows({ days: 14 });
  const rankHistory = buildStockRankHistoryFromRows(cleanCode, rankRows, {
    todayDate: kst.dateStr,
    fallbackName: full.basic.stockName || obsItem?.name || cleanCode
  });

  const detail = {
    ok: true,
    code: cleanCode,
    name: full.basic.stockName || obsItem?.name || cleanCode,
    market: full.basic.stockExchangeName || obsItem?.market || 'KRX',
    themeName: obsItem?.themeName || full.daumQuote?.wicsSectorName || '미분류',
    grade: obsItem?.grade || 'A',
    price,
    priceText: resolvedQuote.priceText || (price ? Number(price).toLocaleString() : '-'),
    change,
    changeRate,
    marketCapText: infoMap.marketValue || '-',
    tradingValueText: infoMap.accumulatedTradingValue || '-',
    wicsSector: full.daumQuote?.wicsSectorName || '미분류',
    tf: validTf,
    observation: obsItem || {
      grade: 'A',
      isNew: false,
      gradeChange: null,
      changeStatus: '직접 조회',
      isIntersection: false,
      sourceCount: 0,
      sources: [],
      themeName: full.daumQuote?.wicsSectorName || '미분류',
      themeStrengthScore: null,
      themeStrengthLevel: '-'
    },
    rankHistory,
    technicals: tech,
    candles: chartCandles,
    chartLevels: validTf === 'min60' ? null : (downsideLevels.available ? {
      support1: downsideLevels.support1,
      resistance1: downsideLevels.resistance1,
      stopLossRef: downsideLevels.stopLossRef
    } : null),
    pullbackAnalysis,
    downsideLevels,
    volumeAnalysis,
    investorFlow,
    existingRecords: stockRecords,
    links: full.links || buildStockLinks(cleanCode),
    disclaimer: DISCLAIMER_TEXT
  };

  detail.youtubePack = generateYoutubeContent(detail);
  return detail;
}

// ---------- 기록 저장 / 수정 / 삭제 & 실시간 등락 자동 추적 성적표 ----------
export function saveObservationRecord(input) {
  const kst = getKstInfo();
  const code = String(input?.code || '').replace(/^A/i, '').trim();
  if (!/^\d{6}$/.test(code)) {
    throw new Error('유효한 6자리 종목코드가 필요합니다.');
  }
  const allowedDecisions = ['매수', '관망', '제외'];
  const decision = allowedDecisions.includes(input?.decision) ? input.decision : '관망';
  const recordedPrice = Number(input?.recordedPrice || 0);
  if (!Number.isFinite(recordedPrice) || recordedPrice <= 0) {
    throw new Error('기록 기준 현재가 정보가 올바르지 않습니다.');
  }

  const store = loadRecordsStore();
  const recordId = input?.id && typeof input.id === 'string'
    ? input.id
    : `obs_${kst.dateStr.replace(/-/g, '')}_${code}_${Date.now().toString(36)}`;

  const existingIdx = store.records.findIndex((r) => r.id === recordId);
  const existing = existingIdx >= 0 ? store.records[existingIdx] : null;

  const youtubeUploaded = Boolean(input?.youtubeUploaded);
  const record = {
    id: recordId,
    date: existing?.date || input?.date || kst.dateStr,
    createdAt: existing?.createdAt || kst.iso,
    updatedAt: kst.iso,
    code,
    name: String(input?.name || existing?.name || code).trim(),
    themeName: String(input?.themeName || existing?.themeName || '미분류').trim(),
    gradeAtRecord: String(input?.gradeAtRecord || existing?.gradeAtRecord || 'A').trim(),
    decision,
    reason: String(input?.reason || '').trim().slice(0, 600),
    recordedPrice: Math.round(recordedPrice),
    supportPrice: input?.supportPrice ? Math.round(Number(input.supportPrice)) : (existing?.supportPrice || null),
    stopLossRef: input?.stopLossRef ? Math.round(Number(input.stopLossRef)) : (existing?.stopLossRef || null),
    pullbackStatus: String(input?.pullbackStatus || existing?.pullbackStatus || '').trim(),
    sourceMenus: Array.isArray(input?.sourceMenus) ? input.sourceMenus : (existing?.sourceMenus || []),
    isIntersection: Boolean(input?.isIntersection ?? existing?.isIntersection),
    youtubeUploaded,
    youtubeTitle: String(input?.youtubeTitle ?? existing?.youtubeTitle ?? '').trim().slice(0, 140),
    youtubeUploadedAt: youtubeUploaded ? (existing?.youtubeUploadedAt || kst.dateStr) : null
  };

  if (existingIdx >= 0) {
    store.records[existingIdx] = record;
  } else {
    store.records.unshift(record);
  }
  saveRecordsStore(store);
  return record;
}

export function deleteObservationRecord(id) {
  const store = loadRecordsStore();
  const before = store.records.length;
  store.records = store.records.filter((r) => r.id !== id);
  saveRecordsStore(store);
  return { deleted: before !== store.records.length, remaining: store.records.length };
}

export async function getObservationRecordsWithTracking() {
  const store = loadRecordsStore();
  const records = store.records || [];
  const kst = getKstInfo();

  // 기록된 고유 종목들의 현재가를 병렬 조회 (실시간 등락 추적)
  const uniqueCodes = [...new Set(records.map((r) => r.code).filter(Boolean))];
  const livePriceMap = new Map();

  await mapWithConcurrency(uniqueCodes, 6, async (code) => {
    try {
      const basic = await fetchStockBasic(code);
      if (!basic) return;
      const livePrice = typeof basic.price === 'number' && basic.price > 0
        ? basic.price
        : parseNum(basic.closePrice);
      const liveChangeRate = typeof basic.changeRate === 'number'
        ? basic.changeRate
        : parseNum(basic.fluctuationsRatio);
      if (livePrice) {
        livePriceMap.set(code, {
          price: livePrice,
          changeRate: liveChangeRate,
          name: basic.name || basic.stockName || null
        });
      }
    } catch {
      // 개별 시세 조회 실패 시 직전 기록가로 폴백
    }
  });

  const todayMs = Date.parse(`${kst.dateStr}T00:00:00+09:00`);

  const tracked = records.map((rec) => {
    const live = livePriceMap.get(rec.code) || null;
    const currentPrice = live?.price ?? rec.recordedPrice;
    const priceDiff = currentPrice - rec.recordedPrice;
    const returnPct = rec.recordedPrice > 0
      ? round(((currentPrice - rec.recordedPrice) / rec.recordedPrice) * 100, 2)
      : 0;

    const recMs = Date.parse(`${rec.date}T00:00:00+09:00`);
    const daysElapsed = !Number.isNaN(recMs) && !Number.isNaN(todayMs)
      ? Math.max(0, Math.round((todayMs - recMs) / 86400_000))
      : 0;

    const stopLossBroken = Boolean(rec.stopLossRef && currentPrice <= rec.stopLossRef);

    // 숨김 없이 있는 그대로 맞음/틀림/진행중 판정
    let outcome = '진행중(보합)';
    let outcomeCode = 'PENDING';
    if (rec.decision === '매수') {
      if (returnPct >= 2.0) {
        outcome = '맞음 (상승)';
        outcomeCode = 'HIT';
      } else if (returnPct <= -2.0) {
        outcome = '틀림 (하락)';
        outcomeCode = 'MISS';
      } else {
        outcome = '진행중 (보합권)';
        outcomeCode = 'PENDING';
      }
    } else if (rec.decision === '제외') {
      if (returnPct <= -2.0) {
        outcome = '맞음 (하락 회피)';
        outcomeCode = 'HIT';
      } else if (returnPct >= 2.0) {
        outcome = '틀림 (상승 놓침)';
        outcomeCode = 'MISS';
      } else {
        outcome = '보합권';
        outcomeCode = 'PENDING';
      }
    } else {
      // 관망
      if (returnPct >= 2.0) {
        outcome = '관망 후 상승';
        outcomeCode = 'WATCH_UP';
      } else if (returnPct <= -2.0) {
        outcome = '관망 후 하락';
        outcomeCode = 'WATCH_DOWN';
      } else {
        outcome = '관망 보합';
        outcomeCode = 'PENDING';
      }
    }

    return {
      ...rec,
      currentPrice,
      todayChangeRate: live?.changeRate ?? null,
      priceDiff,
      returnPct,
      daysElapsed,
      stopLossBroken,
      outcome,
      outcomeCode,
      priceLiveAvailable: Boolean(live)
    };
  });

  // 투명 성적표 통계 산출 (맞음/틀림 숨기지 않고 모두 집계)
  const buyList = tracked.filter((r) => r.decision === '매수');
  const watchList = tracked.filter((r) => r.decision === '관망');
  const excludeList = tracked.filter((r) => r.decision === '제외');

  const buyHits = buyList.filter((r) => r.outcomeCode === 'HIT').length;
  const buyMisses = buyList.filter((r) => r.outcomeCode === 'MISS').length;
  const buyJudged = buyHits + buyMisses;
  const buyHitRatePct = buyJudged > 0 ? round((buyHits / buyJudged) * 100, 1) : null;
  const buyAvgReturnPct = buyList.length > 0
    ? round(buyList.reduce((a, b) => a + (b.returnPct || 0), 0) / buyList.length, 2)
    : null;

  const excludeHits = excludeList.filter((r) => r.outcomeCode === 'HIT').length;
  const excludeMisses = excludeList.filter((r) => r.outcomeCode === 'MISS').length;
  const excludeJudged = excludeHits + excludeMisses;
  const excludeHitRatePct = excludeJudged > 0 ? round((excludeHits / excludeJudged) * 100, 1) : null;
  const excludeAvgReturnPct = excludeList.length > 0
    ? round(excludeList.reduce((a, b) => a + (b.returnPct || 0), 0) / excludeList.length, 2)
    : null;

  const overallHits = buyHits + excludeHits;
  const overallMisses = buyMisses + excludeMisses;
  const overallJudged = overallHits + overallMisses;
  const overallHitRatePct = overallJudged > 0 ? round((overallHits / overallJudged) * 100, 1) : null;
  const allAvgReturnPct = tracked.length > 0
    ? round(tracked.reduce((a, b) => a + (b.returnPct || 0), 0) / tracked.length, 2)
    : null;

  return {
    ok: true,
    updatedAt: kst.iso,
    updatedAtKst: kst.formattedKst,
    scorecard: {
      totalCount: tracked.length,
      buyCount: buyList.length,
      watchCount: watchList.length,
      excludeCount: excludeList.length,
      youtubeCount: tracked.filter((r) => r.youtubeUploaded).length,
      buyHits,
      buyMisses,
      buyHitRatePct,
      buyAvgReturnPct,
      excludeHits,
      excludeMisses,
      excludeHitRatePct,
      excludeAvgReturnPct,
      overallHits,
      overallMisses,
      overallHitRatePct,
      allAvgReturnPct
    },
    records: tracked,
    disclaimer: DISCLAIMER_TEXT
  };
}
