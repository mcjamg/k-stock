// K-STOCK MASTER — 오늘의 관찰 종목 날짜별 순위 스냅샷 서버 데이터베이스 저장소
// Node.js 22.5+ 내장 SQLite(node:sqlite)를 우선 사용하고, 미지원 환경(Node 20 등)에서는 JSON 파일로 자동 폴백한다.
// 어느 기기에서 접속해도 같은 서버의 지난 순위 기록을 공유해 조회할 수 있다.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'daily_observation.db');
const LEGACY_HISTORY_FILE = path.join(DATA_DIR, 'daily_observation_history.json');
const MAX_KEEP_DAYS = 180;

let sqliteModule = null;
let sqliteLoadError = null;
try {
  sqliteModule = await import('node:sqlite');
} catch (err) {
  sqliteLoadError = err?.message || 'node:sqlite unavailable';
}

let dbInstance = null;
let storageMode = 'json';
let initError = sqliteLoadError;

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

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
    ensureDataDir();
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf-8');
    return true;
  } catch (err) {
    console.error(`[DailyObservationStore JSON Error] ${filePath}:`, err.message);
    return false;
  }
}

function normalizeSnapshotItem(item, fallbackRank) {
  const rank = Number.isFinite(Number(item?.rank)) ? Number(item.rank) : fallbackRank;
  const sources = Array.isArray(item?.sources) ? item.sources : [];
  const sourceKeys = Array.isArray(item?.sourceKeys) && item.sourceKeys.length
    ? item.sourceKeys
    : sources.map((s) => s?.key).filter(Boolean);
  const sourceCount = Number.isFinite(Number(item?.sourceCount)) ? Number(item.sourceCount) : sources.length;
  const isIntersection = typeof item?.isIntersection === 'boolean' ? item.isIntersection : sourceCount >= 2;

  return {
    ...item,
    rank,
    code: String(item?.code || '').trim(),
    name: String(item?.name || item?.code || '').trim(),
    market: item?.market || 'KRX',
    themeName: item?.themeName || '테마 미분류',
    themeStrengthScore: item?.themeStrengthScore ?? 0,
    themeStrengthLevel: item?.themeStrengthLevel || '-',
    grade: String(item?.grade || 'A'),
    price: item?.price ?? null,
    priceText: item?.priceText || (item?.price ? Number(item.price).toLocaleString() : '-'),
    changeRate: item?.changeRate ?? null,
    isIntersection,
    sourceCount,
    sourceKeys,
    sources
  };
}

function initDatabase() {
  if (dbInstance) return dbInstance;
  if (!sqliteModule?.DatabaseSync) {
    storageMode = 'json';
    return null;
  }

  try {
    ensureDataDir();
    const db = new sqliteModule.DatabaseSync(DB_FILE);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(`
      CREATE TABLE IF NOT EXISTS observation_snapshots (
        date TEXT PRIMARY KEY,
        saved_at TEXT NOT NULL,
        updated_at_kst TEXT,
        leading_themes_json TEXT NOT NULL DEFAULT '[]',
        source_stats_json TEXT NOT NULL DEFAULT '{}',
        grade_map_json TEXT NOT NULL DEFAULT '{}',
        item_count INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS observation_rank_items (
        date TEXT NOT NULL,
        rank INTEGER NOT NULL,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        market TEXT,
        theme_name TEXT,
        theme_strength_score INTEGER,
        theme_strength_level TEXT,
        grade TEXT NOT NULL DEFAULT 'A',
        price REAL,
        price_text TEXT,
        change_rate REAL,
        is_intersection INTEGER NOT NULL DEFAULT 0,
        source_count INTEGER NOT NULL DEFAULT 0,
        source_keys_json TEXT NOT NULL DEFAULT '[]',
        sources_json TEXT NOT NULL DEFAULT '[]',
        item_json TEXT NOT NULL,
        PRIMARY KEY (date, code),
        FOREIGN KEY (date) REFERENCES observation_snapshots(date) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_obs_rank_items_date_rank
        ON observation_rank_items(date, rank);
      CREATE INDEX IF NOT EXISTS idx_obs_rank_items_code_date
        ON observation_rank_items(code, date);
    `);

    dbInstance = db;
    storageMode = 'sqlite';
    initError = null;

    // 기존 JSON 파일에 이미 저장된 과거 날짜 기록이 있으면 SQLite DB로 자동 이관
    migrateLegacyJsonToSqlite(db);
    return dbInstance;
  } catch (err) {
    console.error('[DailyObservationStore SQLite Init Error]', err.message);
    storageMode = 'json';
    initError = err.message;
    dbInstance = null;
    return null;
  }
}

function upsertSnapshotSqlite(db, dateStr, snapshot) {
  const items = (Array.isArray(snapshot?.items) ? snapshot.items : [])
    .map((item, idx) => normalizeSnapshotItem(item, idx + 1))
    .filter((item) => item.code);

  const savedAt = snapshot?.savedAt || new Date().toISOString();
  const updatedAtKst = snapshot?.updatedAtKst || `${dateStr} 저장 기록`;
  const leadingThemesJson = JSON.stringify(snapshot?.leadingThemes || []);
  const sourceStatsJson = JSON.stringify(snapshot?.sourceStats || {});
  const gradeMapJson = JSON.stringify(snapshot?.gradeMap || {});

  const upsertSnap = db.prepare(`
    INSERT INTO observation_snapshots (
      date, saved_at, updated_at_kst, leading_themes_json, source_stats_json, grade_map_json, item_count
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(date) DO UPDATE SET
      saved_at = excluded.saved_at,
      updated_at_kst = excluded.updated_at_kst,
      leading_themes_json = excluded.leading_themes_json,
      source_stats_json = excluded.source_stats_json,
      grade_map_json = excluded.grade_map_json,
      item_count = excluded.item_count
  `);

  const deleteItems = db.prepare('DELETE FROM observation_rank_items WHERE date = ?');
  const insertItem = db.prepare(`
    INSERT INTO observation_rank_items (
      date, rank, code, name, market, theme_name, theme_strength_score, theme_strength_level,
      grade, price, price_text, change_rate, is_intersection, source_count,
      source_keys_json, sources_json, item_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  db.exec('BEGIN');
  try {
    upsertSnap.run(
      dateStr,
      savedAt,
      updatedAtKst,
      leadingThemesJson,
      sourceStatsJson,
      gradeMapJson,
      items.length
    );
    deleteItems.run(dateStr);
    for (const item of items) {
      insertItem.run(
        dateStr,
        item.rank,
        item.code,
        item.name,
        item.market || 'KRX',
        item.themeName || '테마 미분류',
        Number.isFinite(Number(item.themeStrengthScore)) ? Number(item.themeStrengthScore) : 0,
        item.themeStrengthLevel || '-',
        item.grade || 'A',
        item.price ?? null,
        item.priceText || '-',
        item.changeRate ?? null,
        item.isIntersection ? 1 : 0,
        item.sourceCount || 0,
        JSON.stringify(item.sourceKeys || []),
        JSON.stringify(item.sources || []),
        JSON.stringify(item)
      );
    }

    // 최근 MAX_KEEP_DAYS일만 유지
    const dateRows = db.prepare('SELECT date FROM observation_snapshots ORDER BY date DESC').all();
    if (dateRows.length > MAX_KEEP_DAYS) {
      const delSnap = db.prepare('DELETE FROM observation_snapshots WHERE date = ?');
      for (const row of dateRows.slice(MAX_KEEP_DAYS)) {
        delSnap.run(row.date);
      }
    }

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

function migrateLegacyJsonToSqlite(db) {
  const legacy = readJsonSafe(LEGACY_HISTORY_FILE, null);
  const snapshots = legacy?.snapshots;
  if (!snapshots || typeof snapshots !== 'object') return;

  const existingRows = db.prepare('SELECT date FROM observation_snapshots').all();
  const existingSet = new Set(existingRows.map((r) => r.date));

  let migrated = 0;
  for (const [dateStr, snap] of Object.entries(snapshots)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) continue;
    if (existingSet.has(dateStr)) continue;
    if (!snap || typeof snap !== 'object') continue;
    try {
      upsertSnapshotSqlite(db, dateStr, snap);
      migrated += 1;
    } catch (err) {
      console.error(`[DailyObservationStore Migration Error] ${dateStr}:`, err.message);
    }
  }
  if (migrated > 0) {
    console.log(`[DailyObservationStore] 기존 JSON 스냅샷 ${migrated}일치를 SQLite DB로 이관했습니다.`);
  }
}

function loadLegacyStore() {
  const store = readJsonSafe(LEGACY_HISTORY_FILE, { snapshots: {} });
  if (!store.snapshots || typeof store.snapshots !== 'object') {
    store.snapshots = {};
  }
  return store;
}

function saveLegacyJsonMirror(dateStr, snapshot) {
  const store = loadLegacyStore();
  store.snapshots[dateStr] = snapshot;
  const sortedDates = Object.keys(store.snapshots).sort();
  while (sortedDates.length > MAX_KEEP_DAYS) {
    const oldest = sortedDates.shift();
    delete store.snapshots[oldest];
  }
  writeJsonSafe(LEGACY_HISTORY_FILE, store);
  return store;
}

function parseJsonSafe(str, fallback) {
  try {
    return str ? JSON.parse(str) : fallback;
  } catch {
    return fallback;
  }
}

// 초기 실행 시 DB 준비
initDatabase();

export function saveDailyObservationSnapshot(dateStr, snapshot) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) {
    throw new Error(`유효하지 않은 스냅샷 날짜 형식입니다: ${dateStr}`);
  }
  const db = initDatabase();
  if (db) {
    try {
      upsertSnapshotSqlite(db, dateStr, snapshot);
    } catch (err) {
      console.error('[DailyObservationStore SQLite Save Error]', err.message);
    }
  }
  // 호환 백업 및 폴백을 위해 JSON 파일에도 함께 저장
  saveLegacyJsonMirror(dateStr, snapshot);
  return listAvailableSnapshotDates();
}

export function listAvailableSnapshotDates() {
  const db = initDatabase();
  if (db) {
    try {
      const rows = db.prepare('SELECT date FROM observation_snapshots ORDER BY date DESC').all();
      return rows.map((r) => r.date);
    } catch (err) {
      console.error('[DailyObservationStore listDates Error]', err.message);
    }
  }
  const legacy = loadLegacyStore();
  return Object.keys(legacy.snapshots).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse();
}

export function getSnapshotByDate(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || ''))) return null;

  const db = initDatabase();
  if (db) {
    try {
      const snapRow = db.prepare(`
        SELECT date, saved_at, updated_at_kst, leading_themes_json, source_stats_json, grade_map_json, item_count
        FROM observation_snapshots
        WHERE date = ?
      `).get(dateStr);
      if (!snapRow) return null;

      const itemRows = db.prepare(`
        SELECT rank, code, name, market, theme_name, theme_strength_score, theme_strength_level,
               grade, price, price_text, change_rate, is_intersection, source_count,
               source_keys_json, sources_json, item_json
        FROM observation_rank_items
        WHERE date = ?
        ORDER BY rank ASC
      `).all(dateStr);

      const items = itemRows.map((row) => {
        const parsed = parseJsonSafe(row.item_json, {});
        return {
          ...parsed,
          rank: row.rank,
          code: row.code,
          name: row.name,
          market: row.market || parsed.market || 'KRX',
          themeName: row.theme_name || parsed.themeName || '테마 미분류',
          themeStrengthScore: row.theme_strength_score ?? parsed.themeStrengthScore ?? 0,
          themeStrengthLevel: row.theme_strength_level || parsed.themeStrengthLevel || '-',
          grade: row.grade || parsed.grade || 'A',
          price: row.price ?? parsed.price ?? null,
          priceText: row.price_text || parsed.priceText || '-',
          changeRate: row.change_rate ?? parsed.changeRate ?? null,
          isIntersection: Boolean(row.is_intersection),
          sourceCount: row.source_count ?? parsed.sourceCount ?? 0,
          sourceKeys: parseJsonSafe(row.source_keys_json, parsed.sourceKeys || []),
          sources: parseJsonSafe(row.sources_json, parsed.sources || [])
        };
      });

      return {
        date: snapRow.date,
        savedAt: snapRow.saved_at,
        updatedAtKst: snapRow.updated_at_kst,
        leadingThemes: parseJsonSafe(snapRow.leading_themes_json, []),
        sourceStats: parseJsonSafe(snapRow.source_stats_json, {}),
        gradeMap: parseJsonSafe(snapRow.grade_map_json, {}),
        items
      };
    } catch (err) {
      console.error('[DailyObservationStore getSnapshotByDate Error]', err.message);
    }
  }

  const legacy = loadLegacyStore();
  return legacy.snapshots[dateStr] || null;
}

export function listSnapshotSummaries(limit = 60) {
  const maxRows = Math.max(1, Math.min(180, Number(limit) || 60));
  const db = initDatabase();

  if (db) {
    try {
      const snaps = db.prepare(`
        SELECT date, saved_at, updated_at_kst, leading_themes_json, item_count
        FROM observation_snapshots
        ORDER BY date DESC
        LIMIT ?
      `).all(maxRows);

      const topStmt = db.prepare(`
        SELECT code, name, theme_name, change_rate
        FROM observation_rank_items
        WHERE date = ?
        ORDER BY rank ASC
        LIMIT 1
      `);
      const interStmt = db.prepare(`
        SELECT COUNT(*) AS cnt
        FROM observation_rank_items
        WHERE date = ? AND is_intersection = 1
      `);

      return snaps.map((s) => {
        const themes = parseJsonSafe(s.leading_themes_json, []);
        const topItem = topStmt.get(s.date) || null;
        const interRow = interStmt.get(s.date) || { cnt: 0 };
        return {
          date: s.date,
          savedAt: s.saved_at,
          updatedAtKst: s.updated_at_kst || `${s.date} 저장 기록`,
          itemCount: s.item_count ?? 0,
          intersectionCount: Number(interRow.cnt || 0),
          topStockCode: topItem?.code || null,
          topStockName: topItem?.name || null,
          topThemeName: themes[0]?.name || topItem?.theme_name || null
        };
      });
    } catch (err) {
      console.error('[DailyObservationStore listSnapshotSummaries Error]', err.message);
    }
  }

  const legacy = loadLegacyStore();
  return Object.keys(legacy.snapshots)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort()
    .reverse()
    .slice(0, maxRows)
    .map((date) => {
      const snap = legacy.snapshots[date] || {};
      const items = Array.isArray(snap.items) ? snap.items : [];
      const topItem = items[0] || null;
      return {
        date,
        savedAt: snap.savedAt || null,
        updatedAtKst: snap.updatedAtKst || `${date} 저장 기록`,
        itemCount: items.length,
        intersectionCount: items.filter((x) => x.isIntersection).length,
        topStockCode: topItem?.code || null,
        topStockName: topItem?.name || null,
        topThemeName: snap.leadingThemes?.[0]?.name || topItem?.themeName || null
      };
    });
}

export function getRecentRankRows({ days = 14, upToDate = null } = {}) {
  const limitDays = Math.max(1, Math.min(60, Number(days) || 14));
  const allDatesDesc = listAvailableSnapshotDates();
  const filteredDesc = upToDate && /^\d{4}-\d{2}-\d{2}$/.test(upToDate)
    ? allDatesDesc.filter((d) => d <= upToDate)
    : allDatesDesc;
  const targetDatesDesc = filteredDesc.slice(0, limitDays);
  const targetDatesAsc = [...targetDatesDesc].reverse();

  if (!targetDatesAsc.length) {
    return { dates: [], byDate: new Map(), byCode: new Map() };
  }

  const byDate = new Map();
  const byCode = new Map();
  for (const d of targetDatesAsc) byDate.set(d, []);

  const db = initDatabase();
  if (db) {
    try {
      const placeholders = targetDatesAsc.map(() => '?').join(', ');
      const rows = db.prepare(`
        SELECT date, rank, code, name, market, theme_name, theme_strength_score,
               grade, price, price_text, change_rate, is_intersection, source_count, sources_json
        FROM observation_rank_items
        WHERE date IN (${placeholders})
        ORDER BY date ASC, rank ASC
      `).all(...targetDatesAsc);

      for (const r of rows) {
        const entry = {
          date: r.date,
          rank: r.rank,
          code: r.code,
          name: r.name,
          market: r.market || 'KRX',
          themeName: r.theme_name || '테마 미분류',
          themeStrengthScore: r.theme_strength_score ?? 0,
          grade: r.grade || 'A',
          price: r.price ?? null,
          priceText: r.price_text || '-',
          changeRate: r.change_rate ?? null,
          isIntersection: Boolean(r.is_intersection),
          sourceCount: r.source_count ?? 0,
          sources: parseJsonSafe(r.sources_json, [])
        };
        if (byDate.has(r.date)) byDate.get(r.date).push(entry);
        if (!byCode.has(r.code)) byCode.set(r.code, []);
        byCode.get(r.code).push(entry);
      }

      return { dates: targetDatesAsc, byDate, byCode };
    } catch (err) {
      console.error('[DailyObservationStore getRecentRankRows Error]', err.message);
    }
  }

  // JSON 폴백
  const legacy = loadLegacyStore();
  for (const d of targetDatesAsc) {
    const snap = legacy.snapshots[d];
    const items = Array.isArray(snap?.items) ? snap.items : [];
    for (let idx = 0; idx < items.length; idx++) {
      const x = normalizeSnapshotItem(items[idx], idx + 1);
      const entry = {
        date: d,
        rank: x.rank,
        code: x.code,
        name: x.name,
        market: x.market,
        themeName: x.themeName,
        themeStrengthScore: x.themeStrengthScore,
        grade: x.grade,
        price: x.price,
        priceText: x.priceText,
        changeRate: x.changeRate,
        isIntersection: x.isIntersection,
        sourceCount: x.sourceCount,
        sources: x.sources
      };
      byDate.get(d).push(entry);
      if (!byCode.has(x.code)) byCode.set(x.code, []);
      byCode.get(x.code).push(entry);
    }
  }

  return { dates: targetDatesAsc, byDate, byCode };
}

export function getStorageInfo() {
  initDatabase();
  const dates = listAvailableSnapshotDates();
  return {
    mode: storageMode,
    label: storageMode === 'sqlite' ? '서버 SQLite 데이터베이스' : '서버 JSON 저장소',
    sharedAcrossDevices: true,
    maxKeepDays: MAX_KEEP_DAYS,
    totalDates: dates.length,
    latestDate: dates[0] || null,
    oldestDate: dates[dates.length - 1] || null,
    fallbackReason: storageMode === 'sqlite' ? null : initError
  };
}
