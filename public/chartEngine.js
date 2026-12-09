// K-STOCK MASTER — Interactive Multi-Timeframe Chart & Customizable Indicator Engine
// Supports: 일봉 · 주봉 · 월봉 · 분봉(1/3/5/15/30/60분)
// Supports editing, toggling, deleting, and adding unlimited Overlays & Sub-Panel Indicators

const STORAGE_KEY = 'kstock_chart_indicators_v2';
const LEGACY_STORAGE_KEY = 'kstock_chart_indicators_v1';
const BG_STORAGE_KEY = 'kstock_chart_bg_v1';

export const CHART_BG_PRESETS = [
  { label: '다크 네이비', color: '#111827' },
  { label: '딥 블랙', color: '#070a10' },
  { label: '슬레이트', color: '#1e293b' },
  { label: '화이트', color: '#ffffff' },
  { label: '아이보리', color: '#f8fafc' }
];

export function loadChartBgColor() {
  try {
    const saved = localStorage.getItem(BG_STORAGE_KEY);
    if (saved && /^#[0-9a-fA-F]{6}$/.test(saved)) return saved;
  } catch { /* ignore */ }
  return '#111827';
}

export function saveChartBgColor(color) {
  try {
    if (color && /^#[0-9a-fA-F]{6}$/.test(color)) {
      localStorage.setItem(BG_STORAGE_KEY, color);
    }
  } catch { /* ignore */ }
}

function isLightColor(hex) {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 145;
}

export const INDICATOR_CATALOG = {
  // Overlays (drawn on price chart)
  SMA: { group: 'overlay', label: '단순이동평균선 (SMA)', defaults: { period: 10, color: '#ec4899' }, fields: [{ key: 'period', label: '기간', min: 2, max: 300, step: 1 }] },
  EMA: { group: 'overlay', label: '지수이동평균선 (EMA)', defaults: { period: 21, color: '#22d3ee' }, fields: [{ key: 'period', label: '기간', min: 2, max: 300, step: 1 }] },
  BB: { group: 'overlay', label: '볼린저밴드 (BB)', defaults: { period: 20, mult: 2, color: '#94a3b8' }, fields: [{ key: 'period', label: '기간', min: 5, max: 100, step: 1 }, { key: 'mult', label: '승수', min: 0.5, max: 5, step: 0.1 }] },
  ENVELOPE: { group: 'overlay', label: '엔벨로프 (Envelope)', defaults: { period: 20, pct: 10, color: '#fb923c' }, fields: [{ key: 'period', label: '기간', min: 5, max: 120, step: 1 }, { key: 'pct', label: '비율(%)', min: 1, max: 40, step: 1 }] },
  ICHIMOKU: { group: 'overlay', label: '일목균형표 (Ichimoku)', defaults: { tenkan: 9, kijun: 26, spanB: 52, color: '#14b8a6' }, fields: [{ key: 'tenkan', label: '전환', min: 3, max: 30, step: 1 }, { key: 'kijun', label: '기준', min: 10, max: 60, step: 1 }, { key: 'spanB', label: '선행2', min: 20, max: 120, step: 1 }] },
  VWAP: { group: 'overlay', label: 'VWAP (거래량가중평균)', defaults: { color: '#eab308' }, fields: [] },
  PSAR: { group: 'overlay', label: '파라볼릭 SAR (PSAR)', defaults: { step: 0.02, max: 0.2, color: '#f472b6' }, fields: [{ key: 'step', label: '가속', min: 0.01, max: 0.1, step: 0.01 }, { key: 'max', label: '최대', min: 0.1, max: 0.5, step: 0.05 }] },

  // Sub-panels (drawn below price chart)
  VOLUME: { group: 'sub', label: '거래량 (Volume + 이평)', defaults: { maPeriod: 20, color: '#38bdf8' }, fields: [{ key: 'maPeriod', label: '거래량이평', min: 2, max: 120, step: 1 }] },
  RSI: { group: 'sub', label: 'RSI (상대강도지수)', defaults: { period: 14, overbought: 70, oversold: 30, color: '#c084fc' }, fields: [{ key: 'period', label: '기간', min: 2, max: 60, step: 1 }, { key: 'overbought', label: '과매수', min: 55, max: 95, step: 1 }, { key: 'oversold', label: '과매도', min: 5, max: 45, step: 1 }] },
  MACD: { group: 'sub', label: 'MACD', defaults: { fast: 12, slow: 26, signal: 9, color: '#38bdf8' }, fields: [{ key: 'fast', label: '단기', min: 2, max: 50, step: 1 }, { key: 'slow', label: '장기', min: 5, max: 100, step: 1 }, { key: 'signal', label: '시그널', min: 2, max: 40, step: 1 }] },
  STOCH: { group: 'sub', label: '스토캐스틱 (Stochastic)', defaults: { kPeriod: 14, smooth: 3, dPeriod: 3, color: '#34d399' }, fields: [{ key: 'kPeriod', label: 'K기간', min: 3, max: 60, step: 1 }, { key: 'smooth', label: '완화', min: 1, max: 15, step: 1 }, { key: 'dPeriod', label: 'D기간', min: 1, max: 15, step: 1 }] },
  CCI: { group: 'sub', label: 'CCI (상품채널지수)', defaults: { period: 20, color: '#fbbf24' }, fields: [{ key: 'period', label: '기간', min: 5, max: 60, step: 1 }] },
  OBV: { group: 'sub', label: 'OBV (누적거래량)', defaults: { signalPeriod: 10, color: '#2dd4bf' }, fields: [{ key: 'signalPeriod', label: '이평기간', min: 2, max: 60, step: 1 }] },
  ATR: { group: 'sub', label: 'ATR (평균진폭 변동성)', defaults: { period: 14, color: '#f97316' }, fields: [{ key: 'period', label: '기간', min: 2, max: 60, step: 1 }] }
};

export function getDefaultIndicatorConfig() {
  return [
    { id: 'ind_sma5', type: 'SMA', enabled: true, period: 5, color: '#f59e0b' },
    { id: 'ind_sma20', type: 'SMA', enabled: true, period: 20, color: '#38bdf8' },
    { id: 'ind_sma60', type: 'SMA', enabled: true, period: 60, color: '#a855f7' },
    { id: 'ind_sma120', type: 'SMA', enabled: true, period: 120, color: '#10b981' },
    { id: 'ind_bb', type: 'BB', enabled: true, period: 20, mult: 2, color: '#94a3b8' },
    { id: 'ind_ichimoku', type: 'ICHIMOKU', enabled: true, tenkan: 9, kijun: 26, spanB: 52, color: '#14b8a6' },
    { id: 'ind_vol', type: 'VOLUME', enabled: true, maPeriod: 20, color: '#38bdf8' },
    { id: 'ind_rsi', type: 'RSI', enabled: true, period: 14, overbought: 70, oversold: 30, color: '#c084fc' }
  ];
}

export function loadIndicatorConfig() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) return parsed;
    }
    // Migrate from v1 if user had custom settings, automatically adding 일목균형표
    const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (legacyRaw) {
      const parsed = JSON.parse(legacyRaw);
      if (Array.isArray(parsed) && parsed.length) {
        if (!parsed.some((x) => x.type === 'ICHIMOKU')) {
          parsed.splice(Math.min(5, parsed.length), 0, {
            id: 'ind_ichimoku',
            type: 'ICHIMOKU',
            enabled: true,
            tenkan: 9,
            kijun: 26,
            spanB: 52,
            color: '#14b8a6'
          });
        }
        saveIndicatorConfig(parsed);
        return parsed;
      }
    }
  } catch { /* ignore */ }
  return getDefaultIndicatorConfig();
}

export function saveIndicatorConfig(cfg) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch { /* ignore */ }
}

// ---------- Technical Math ----------
function calcSMA(arr, period) {
  const p = Math.max(1, Math.round(period || 5));
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  let valid = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (v !== null && Number.isFinite(v)) { sum += v; valid++; }
    if (i >= p) {
      const old = arr[i - p];
      if (old !== null && Number.isFinite(old)) { sum -= old; valid--; }
    }
    if (i >= p - 1 && valid === p) out[i] = sum / p;
  }
  return out;
}

function calcEMA(arr, period) {
  const p = Math.max(1, Math.round(period || 12));
  const out = new Array(arr.length).fill(null);
  const k = 2 / (p + 1);
  let firstIdx = -1;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < arr.length; i++) {
    if (arr[i] === null || !Number.isFinite(arr[i])) continue;
    sum += arr[i];
    count++;
    if (count === p) {
      firstIdx = i;
      out[i] = sum / p;
      break;
    }
  }
  if (firstIdx < 0) return out;
  let prev = out[firstIdx];
  for (let i = firstIdx + 1; i < arr.length; i++) {
    if (arr[i] === null || !Number.isFinite(arr[i])) continue;
    prev = arr[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

function calcBB(closes, period = 20, mult = 2) {
  const p = Math.max(2, Math.round(period));
  const mid = calcSMA(closes, p);
  const upper = new Array(closes.length).fill(null);
  const lower = new Array(closes.length).fill(null);
  for (let i = p - 1; i < closes.length; i++) {
    const m = mid[i];
    if (m === null) continue;
    let varSum = 0;
    for (let j = i - p + 1; j <= i; j++) varSum += (closes[j] - m) ** 2;
    const sd = Math.sqrt(varSum / p);
    upper[i] = m + mult * sd;
    lower[i] = m - mult * sd;
  }
  return { mid, upper, lower };
}

function calcEnvelope(closes, period = 20, pct = 10) {
  const mid = calcSMA(closes, period);
  const f = (pct || 10) / 100;
  return {
    mid,
    upper: mid.map((v) => (v !== null ? v * (1 + f) : null)),
    lower: mid.map((v) => (v !== null ? v * (1 - f) : null))
  };
}

function calcIchimoku(highs, lows, closes, tP = 9, kP = 26, bP = 52) {
  const n = highs.length;
  const midHL = (idx, len) => {
    if (idx < len - 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let j = idx - len + 1; j <= idx; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    return (hi + lo) / 2;
  };
  const tenkan = new Array(n).fill(null);
  const kijun = new Array(n).fill(null);
  const spanA = new Array(n).fill(null);
  const spanB = new Array(n).fill(null);
  const chikou = new Array(n).fill(null);
  const shift = Math.max(1, Math.round(kP || 26));
  for (let i = 0; i < n; i++) {
    tenkan[i] = midHL(i, tP);
    kijun[i] = midHL(i, kP);
    const ref = i - shift;
    if (ref >= 0 && tenkan[ref] !== null && kijun[ref] !== null) {
      spanA[i] = (tenkan[ref] + kijun[ref]) / 2;
    }
    if (ref >= 0) {
      spanB[i] = midHL(ref, bP);
    }
    if (i + shift < n) {
      chikou[i] = closes[i + shift];
    }
  }
  return { tenkan, kijun, spanA, spanB, chikou };
}

function calcVWAP(candles) {
  let cumPV = 0, cumV = 0;
  return candles.map((c) => {
    const tp = ((c.high || c.close) + (c.low || c.close) + c.close) / 3;
    const v = c.volume || 0;
    cumPV += tp * v;
    cumV += v;
    return cumV > 0 ? cumPV / cumV : tp;
  });
}

function calcPSAR(highs, lows, step = 0.02, maxAf = 0.2) {
  const n = highs.length;
  const out = new Array(n).fill(null);
  if (n < 3) return out;
  let bull = true;
  let af = step;
  let ep = highs[0];
  let sar = lows[0];
  out[0] = sar;
  for (let i = 1; i < n; i++) {
    sar = sar + af * (ep - sar);
    if (bull) {
      sar = Math.min(sar, lows[i - 1], i >= 2 ? lows[i - 2] : lows[i - 1]);
      if (lows[i] < sar) {
        bull = false;
        sar = ep;
        ep = lows[i];
        af = step;
      } else if (highs[i] > ep) {
        ep = highs[i];
        af = Math.min(maxAf, af + step);
      }
    } else {
      sar = Math.max(sar, highs[i - 1], i >= 2 ? highs[i - 2] : highs[i - 1]);
      if (highs[i] > sar) {
        bull = true;
        sar = ep;
        ep = highs[i];
        af = step;
      } else if (lows[i] < ep) {
        ep = lows[i];
        af = Math.min(maxAf, af + step);
      }
    }
    out[i] = sar;
  }
  return out;
}

function calcRSI(closes, period = 14) {
  const p = Math.max(2, Math.round(period));
  const out = new Array(closes.length).fill(null);
  if (closes.length <= p) return out;
  let gainSum = 0, lossSum = 0;
  for (let i = 1; i <= p; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gainSum += d;
    else lossSum += Math.abs(d);
  }
  let avgG = gainSum / p;
  let avgL = lossSum / p;
  out[p] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  for (let i = p + 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    avgG = (avgG * (p - 1) + (d > 0 ? d : 0)) / p;
    avgL = (avgL * (p - 1) + (d < 0 ? Math.abs(d) : 0)) / p;
    out[i] = avgL === 0 ? 100 : 100 - 100 / (1 + avgG / avgL);
  }
  return out;
}

function calcMACD(closes, fast = 12, slow = 26, sig = 9) {
  const eFast = calcEMA(closes, fast);
  const eSlow = calcEMA(closes, slow);
  const line = closes.map((_, i) => (eFast[i] !== null && eSlow[i] !== null ? eFast[i] - eSlow[i] : null));
  const signal = calcEMA(line, sig);
  const hist = line.map((v, i) => (v !== null && signal[i] !== null ? v - signal[i] : null));
  return { line, signal, hist };
}

function calcStoch(highs, lows, closes, kPeriod = 14, smooth = 3, dPeriod = 3) {
  const rawK = closes.map((c, i) => {
    if (i < kPeriod - 1) return null;
    let hi = -Infinity, lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    return hi !== lo ? ((c - lo) / (hi - lo)) * 100 : 50;
  });
  const k = smooth > 1 ? calcSMA(rawK, smooth) : rawK;
  const d = calcSMA(k, dPeriod);
  return { k, d };
}

function calcCCI(highs, lows, closes, period = 20) {
  const p = Math.max(2, Math.round(period));
  const tps = closes.map((c, i) => (highs[i] + lows[i] + c) / 3);
  const smaTp = calcSMA(tps, p);
  return tps.map((tp, i) => {
    if (smaTp[i] === null) return null;
    let md = 0;
    for (let j = i - p + 1; j <= i; j++) md += Math.abs(tps[j] - smaTp[i]);
    md /= p;
    return md ? (tp - smaTp[i]) / (0.015 * md) : 0;
  });
}

function calcOBV(closes, vols, signalPeriod = 10) {
  const obv = [0];
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) obv.push(obv[i - 1] + vols[i]);
    else if (closes[i] < closes[i - 1]) obv.push(obv[i - 1] - vols[i]);
    else obv.push(obv[i - 1]);
  }
  const sig = calcSMA(obv, signalPeriod);
  return { obv, sig };
}

function calcATR(highs, lows, closes, period = 14) {
  const p = Math.max(2, Math.round(period));
  const tr = closes.map((c, i) => {
    if (i === 0) return highs[i] - lows[i];
    return Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1]));
  });
  return calcSMA(tr, p);
}

// Compute all enabled indicators on full candles, then slice to visible window
function computeAllIndicators(candles, configs) {
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const vols = candles.map((c) => c.volume || 0);

  const overlays = [];
  const subs = [];

  for (const cfg of configs) {
    if (!cfg.enabled) continue;
    switch (cfg.type) {
      case 'SMA':
        overlays.push({ cfg, label: `SMA(${cfg.period})`, series: calcSMA(closes, cfg.period) });
        break;
      case 'EMA':
        overlays.push({ cfg, label: `EMA(${cfg.period})`, series: calcEMA(closes, cfg.period) });
        break;
      case 'BB':
        overlays.push({ cfg, label: `BB(${cfg.period},${cfg.mult})`, data: calcBB(closes, cfg.period, cfg.mult) });
        break;
      case 'ENVELOPE':
        overlays.push({ cfg, label: `ENV(${cfg.period},${cfg.pct}%)`, data: calcEnvelope(closes, cfg.period, cfg.pct) });
        break;
      case 'ICHIMOKU':
        overlays.push({ cfg, label: `일목균형표(${cfg.tenkan},${cfg.kijun},${cfg.spanB})`, data: calcIchimoku(highs, lows, closes, cfg.tenkan, cfg.kijun, cfg.spanB) });
        break;
      case 'VWAP':
        overlays.push({ cfg, label: 'VWAP', series: calcVWAP(candles) });
        break;
      case 'PSAR':
        overlays.push({ cfg, label: `PSAR(${cfg.step},${cfg.max})`, series: calcPSAR(highs, lows, cfg.step, cfg.max) });
        break;
      case 'VOLUME':
        subs.push({ cfg, label: `거래량 (MA${cfg.maPeriod})`, vols, ma: calcSMA(vols, cfg.maPeriod) });
        break;
      case 'RSI':
        subs.push({ cfg, label: `RSI(${cfg.period})`, series: calcRSI(closes, cfg.period) });
        break;
      case 'MACD':
        subs.push({ cfg, label: `MACD(${cfg.fast},${cfg.slow},${cfg.signal})`, data: calcMACD(closes, cfg.fast, cfg.slow, cfg.signal) });
        break;
      case 'STOCH':
        subs.push({ cfg, label: `Stoch(${cfg.kPeriod},${cfg.smooth},${cfg.dPeriod})`, data: calcStoch(highs, lows, closes, cfg.kPeriod, cfg.smooth, cfg.dPeriod) });
        break;
      case 'CCI':
        subs.push({ cfg, label: `CCI(${cfg.period})`, series: calcCCI(highs, lows, closes, cfg.period) });
        break;
      case 'OBV':
        subs.push({ cfg, label: `OBV(${cfg.signalPeriod})`, data: calcOBV(closes, vols, cfg.signalPeriod) });
        break;
      case 'ATR':
        subs.push({ cfg, label: `ATR(${cfg.period})`, series: calcATR(highs, lows, closes, cfg.period) });
        break;
    }
  }
  return { overlays, subs };
}

// ---------- Interactive HiDPI Canvas Chart Renderer ----------
export function renderInteractiveStockChart({ canvas, legendEl, hoverEl, candles, configs, levels, visibleCount = 100, bgColor = '#111827' }) {
  if (!canvas) return;
  const wrap = canvas.parentElement;
  const bg = bgColor || '#111827';
  const light = isLightColor(bg);
  wrap.style.background = bg;

  const themeColors = light
    ? {
      grid: 'rgba(15, 23, 42, 0.10)',
      divider: 'rgba(15, 23, 42, 0.22)',
      axisText: '#334155',
      dateText: '#475569',
      subTitle: '#334155',
      zeroLine: 'rgba(15, 23, 42, 0.35)',
      crosshair: 'rgba(15, 23, 42, 0.45)'
    }
    : {
      grid: 'rgba(148, 163, 184, 0.12)',
      divider: 'rgba(148, 163, 184, 0.22)',
      axisText: '#94a3b8',
      dateText: '#64748b',
      subTitle: '#94a3b8',
      zeroLine: 'rgba(148, 163, 184, 0.35)',
      crosshair: 'rgba(226, 232, 240, 0.45)'
    };

  if (!candles || !candles.length) {
    wrap.style.height = '320px';
    const dpr = window.devicePixelRatio || 1;
    const W = Math.max(320, wrap.getBoundingClientRect().width);
    const H = 320;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = themeColors.axisText;
    ctx.font = '13px Noto Sans KR, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('선택한 주기의 차트 데이터가 없습니다 (장 마감·휴장일 분봉은 직전 거래일 기준 조회)', W / 2, H / 2);
    return;
  }

  const computed = computeAllIndicators(candles, configs);
  const subCount = computed.subs.length;
  const mainH = 290;
  const subH = 92;
  const padT = 16;
  const padB = 26;
  const subGap = 12;
  const totalH = padT + mainH + subCount * (subH + subGap) + padB;
  wrap.style.height = `${totalH}px`;

  const nTotal = candles.length;
  const visCount = visibleCount === 0 ? nTotal : Math.min(nTotal, Math.max(20, visibleCount));
  const startIdx = nTotal - visCount;
  const visCandles = candles.slice(startIdx);

  // Render active indicator legend pills
  if (legendEl) {
    const items = [
      ...computed.overlays.map((o) => `<span><span class="legend-dot" style="background:${o.cfg.color};"></span>${o.label}</span>`),
      ...computed.subs.map((s) => `<span><span class="legend-dot" style="background:${s.cfg.color}; height:6px;"></span>${s.label}</span>`)
    ];
    legendEl.innerHTML = items.join('');
  }

  const draw = (hoverIdx = -1) => {
    const dpr = window.devicePixelRatio || 1;
    const rect = wrap.getBoundingClientRect();
    const W = Math.max(320, rect.width);
    const H = totalH;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // Fill custom chart background color
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const padL = 14;
    const padR = 74;
    const plotW = W - padL - padR;

    // Price scale (include candles + overlays in visible range)
    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = 0; i < visCandles.length; i++) {
      const c = visCandles[i];
      minP = Math.min(minP, c.low || c.close);
      maxP = Math.max(maxP, c.high || c.close);
      const gi = startIdx + i;
      for (const ov of computed.overlays) {
        if (ov.series && ov.series[gi] !== null && ov.series[gi] !== undefined) {
          minP = Math.min(minP, ov.series[gi]);
          maxP = Math.max(maxP, ov.series[gi]);
        } else if (ov.data) {
          for (const key of ['upper', 'lower', 'spanA', 'spanB']) {
            const v = ov.data[key]?.[gi];
            if (v !== null && v !== undefined) {
              minP = Math.min(minP, v);
              maxP = Math.max(maxP, v);
            }
          }
        }
      }
    }
    const margin = (maxP - minP) * 0.06 || maxP * 0.03 || 1;
    minP -= margin;
    maxP += margin;

    const xOf = (i) => padL + ((i + 0.5) / visCandles.length) * plotW;
    const yPrice = (p) => padT + ((maxP - p) / (maxP - minP)) * mainH;
    const barW = Math.max(2, Math.min(12, (plotW / visCandles.length) * 0.65));

    // Main price grid & Y-axis
    ctx.strokeStyle = themeColors.grid;
    ctx.fillStyle = themeColors.axisText;
    ctx.font = '10.5px JetBrains Mono, monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i <= 4; i++) {
      const p = minP + ((maxP - minP) * i) / 4;
      const y = yPrice(p);
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(W - padR, y);
      ctx.stroke();
      ctx.fillText(Math.round(p).toLocaleString(), W - padR + 6, y + 4);
    }

    // Helper: draw line on main price panel
    const drawOverlayLine = (arr, color, width = 1.4, dashed = false) => {
      ctx.save();
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      let on = false;
      for (let i = 0; i < visCandles.length; i++) {
        const v = arr[startIdx + i];
        if (v === null || v === undefined) continue;
        if (!on) { ctx.moveTo(xOf(i), yPrice(v)); on = true; }
        else ctx.lineTo(xOf(i), yPrice(v));
      }
      ctx.stroke();
      ctx.restore();
    };

    // Draw Band/Cloud Overlays first (behind candles)
    for (const ov of computed.overlays) {
      if (ov.cfg.type === 'BB' || ov.cfg.type === 'ENVELOPE') {
        const { upper, lower, mid } = ov.data;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < visCandles.length; i++) {
          const v = upper[startIdx + i];
          if (v !== null) {
            if (!started) { ctx.moveTo(xOf(i), yPrice(v)); started = true; }
            else ctx.lineTo(xOf(i), yPrice(v));
          }
        }
        for (let i = visCandles.length - 1; i >= 0; i--) {
          const v = lower[startIdx + i];
          if (v !== null) ctx.lineTo(xOf(i), yPrice(v));
        }
        ctx.closePath();
        ctx.fillStyle = ov.cfg.type === 'BB' ? 'rgba(148,163,184,0.08)' : 'rgba(251,146,60,0.07)';
        ctx.fill();
        drawOverlayLine(upper, ov.cfg.color, 1.1, true);
        drawOverlayLine(lower, ov.cfg.color, 1.1, true);
        drawOverlayLine(mid, ov.cfg.color, 1.0, false);
      } else if (ov.cfg.type === 'ICHIMOKU') {
        const { tenkan, kijun, spanA, spanB, chikou } = ov.data;
        // 양운 (선행스팬1 >= 선행스팬2): 붉은/주황 구름, 음운 (선행스팬1 < 선행스팬2): 파란 구름 (국내 HTS 표준)
        for (let i = 0; i < visCandles.length - 1; i++) {
          const g1 = startIdx + i, g2 = startIdx + i + 1;
          if (spanA[g1] === null || spanB[g1] === null || spanA[g2] === null || spanB[g2] === null) continue;
          ctx.beginPath();
          ctx.moveTo(xOf(i), yPrice(spanA[g1]));
          ctx.lineTo(xOf(i + 1), yPrice(spanA[g2]));
          ctx.lineTo(xOf(i + 1), yPrice(spanB[g2]));
          ctx.lineTo(xOf(i), yPrice(spanB[g1]));
          ctx.closePath();
          ctx.fillStyle = spanA[g1] >= spanB[g1]
            ? (light ? 'rgba(240, 68, 82, 0.14)' : 'rgba(240, 68, 82, 0.16)')
            : (light ? 'rgba(49, 130, 246, 0.14)' : 'rgba(49, 130, 246, 0.16)');
          ctx.fill();
        }
        drawOverlayLine(spanA, 'rgba(240, 68, 82, 0.65)', 1.0, false);
        drawOverlayLine(spanB, 'rgba(49, 130, 246, 0.65)', 1.0, false);
        drawOverlayLine(tenkan, '#f97316', 1.35, false); // 전환선
        drawOverlayLine(kijun, ov.cfg.color || '#14b8a6', 1.35, false); // 기준선
        drawOverlayLine(chikou, 'rgba(168, 85, 247, 0.72)', 1.15, true); // 후행스팬
      }
    }

    // Support / Resistance reference lines (only if within visible range)
    if (levels) {
      const drawLvl = (price, color, label) => {
        if (!price || price < minP || price > maxP) return;
        const y = yPrice(price);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(W - padR, y);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillText(label, padL + 4, y - 4);
        ctx.restore();
      };
      drawLvl(levels.resistance1, 'rgba(240,68,82,0.5)', `저항1 ${levels.resistance1.toLocaleString()}`);
      drawLvl(levels.support1, 'rgba(49,130,246,0.58)', `지지1 ${levels.support1.toLocaleString()}`);
    }

    // Candlesticks
    for (let i = 0; i < visCandles.length; i++) {
      const c = visCandles[i];
      const x = xOf(i);
      const isUp = c.close >= c.open;
      const color = isUp ? '#f04452' : '#3182f6';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yPrice(c.high));
      ctx.lineTo(x, yPrice(c.low));
      ctx.stroke();
      const yO = yPrice(c.open), yC = yPrice(c.close);
      ctx.fillStyle = color;
      ctx.fillRect(x - barW / 2, Math.min(yO, yC), barW, Math.max(1.5, Math.abs(yC - yO)));
    }

    // Draw Line/Dot Overlays on top of candles
    for (const ov of computed.overlays) {
      if (ov.cfg.type === 'SMA' || ov.cfg.type === 'EMA' || ov.cfg.type === 'VWAP') {
        drawOverlayLine(ov.series, ov.cfg.color, 1.5, ov.cfg.type === 'EMA');
      } else if (ov.cfg.type === 'PSAR') {
        ctx.fillStyle = ov.cfg.color;
        for (let i = 0; i < visCandles.length; i++) {
          const v = ov.series[startIdx + i];
          if (v === null) continue;
          ctx.beginPath();
          ctx.arc(xOf(i), yPrice(v), 2.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // ---------- Sub-Panels ----------
    let curTop = padT + mainH + subGap;
    for (const sub of computed.subs) {
      const top = curTop;
      const h = subH;
      // Panel divider + title
      ctx.strokeStyle = themeColors.divider;
      ctx.beginPath();
      ctx.moveTo(padL, top);
      ctx.lineTo(W - padR, top);
      ctx.stroke();

      ctx.fillStyle = themeColors.subTitle;
      ctx.font = '10.5px Noto Sans KR, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(sub.label, padL + 4, top + 12);

      const innerTop = top + 16;
      const innerH = h - 20;

      if (sub.cfg.type === 'VOLUME') {
        let maxV = 1;
        for (let i = 0; i < visCandles.length; i++) maxV = Math.max(maxV, visCandles[i].volume || 0);
        for (let i = 0; i < visCandles.length; i++) {
          const c = visCandles[i];
          const vh = ((c.volume || 0) / maxV) * innerH;
          ctx.fillStyle = c.close >= c.open ? 'rgba(240,68,82,0.48)' : 'rgba(49,130,246,0.48)';
          ctx.fillRect(xOf(i) - barW / 2, innerTop + innerH - vh, barW, vh);
        }
        // Volume MA line
        ctx.beginPath();
        ctx.strokeStyle = sub.cfg.color || '#38bdf8';
        ctx.lineWidth = 1.3;
        let on = false;
        for (let i = 0; i < visCandles.length; i++) {
          const v = sub.ma[startIdx + i];
          if (v === null) continue;
          const y = innerTop + innerH - (v / maxV) * innerH;
          if (!on) { ctx.moveTo(xOf(i), y); on = true; }
          else ctx.lineTo(xOf(i), y);
        }
        ctx.stroke();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillText(maxV >= 1e6 ? `${(maxV / 1e6).toFixed(1)}M` : maxV >= 1e3 ? `${Math.round(maxV / 1e3)}K` : String(maxV), W - padR + 6, innerTop + 8);
      } else if (sub.cfg.type === 'RSI' || sub.cfg.type === 'STOCH') {
        const yS = (v) => innerTop + ((100 - v) / 100) * innerH;
        const ob = sub.cfg.overbought ?? 80;
        const os = sub.cfg.oversold ?? 20;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = 'rgba(240,68,82,0.4)';
        ctx.beginPath(); ctx.moveTo(padL, yS(ob)); ctx.lineTo(W - padR, yS(ob)); ctx.stroke();
        ctx.strokeStyle = 'rgba(49,130,246,0.45)';
        ctx.beginPath(); ctx.moveTo(padL, yS(os)); ctx.lineTo(W - padR, yS(os)); ctx.stroke();
        ctx.restore();
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillText(String(ob), W - padR + 6, yS(ob) + 3);
        ctx.fillText(String(os), W - padR + 6, yS(os) + 3);

        const plotSubLine = (arr, color) => {
          ctx.beginPath();
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          let on = false;
          for (let i = 0; i < visCandles.length; i++) {
            const v = arr[startIdx + i];
            if (v === null) continue;
            if (!on) { ctx.moveTo(xOf(i), yS(v)); on = true; }
            else ctx.lineTo(xOf(i), yS(v));
          }
          ctx.stroke();
        };
        if (sub.cfg.type === 'RSI') plotSubLine(sub.series, sub.cfg.color);
        else {
          plotSubLine(sub.data.k, sub.cfg.color);
          plotSubLine(sub.data.d, '#f59e0b');
        }
      } else if (sub.cfg.type === 'MACD') {
        const { line, signal, hist } = sub.data;
        let maxAbs = 1;
        for (let i = 0; i < visCandles.length; i++) {
          const gi = startIdx + i;
          maxAbs = Math.max(maxAbs, Math.abs(line[gi] || 0), Math.abs(signal[gi] || 0), Math.abs(hist[gi] || 0));
        }
        const yM = (v) => innerTop + innerH / 2 - (v / (maxAbs * 1.15)) * (innerH / 2);
        const y0 = yM(0);
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.beginPath(); ctx.moveTo(padL, y0); ctx.lineTo(W - padR, y0); ctx.stroke();
        for (let i = 0; i < visCandles.length; i++) {
          const v = hist[startIdx + i];
          if (v === null) continue;
          ctx.fillStyle = v >= 0 ? 'rgba(240,68,82,0.55)' : 'rgba(49,130,246,0.55)';
          const y = yM(v);
          ctx.fillRect(xOf(i) - barW / 2, Math.min(y0, y), barW, Math.max(1, Math.abs(y - y0)));
        }
        const plotLine = (arr, color) => {
          ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 1.4;
          let on = false;
          for (let i = 0; i < visCandles.length; i++) {
            const v = arr[startIdx + i];
            if (v === null) continue;
            if (!on) { ctx.moveTo(xOf(i), yM(v)); on = true; }
            else ctx.lineTo(xOf(i), yM(v));
          }
          ctx.stroke();
        };
        plotLine(line, sub.cfg.color || '#38bdf8');
        plotLine(signal, '#f59e0b');
      } else {
        // CCI / OBV / ATR generic auto-scaled line(s)
        const arr1 = sub.series || sub.data.obv;
        const arr2 = sub.data?.sig || null;
        let minV = Infinity, maxV = -Infinity;
        for (let i = 0; i < visCandles.length; i++) {
          const v1 = arr1[startIdx + i];
          if (v1 !== null) { minV = Math.min(minV, v1); maxV = Math.max(maxV, v1); }
          if (arr2 && arr2[startIdx + i] !== null) { minV = Math.min(minV, arr2[startIdx + i]); maxV = Math.max(maxV, arr2[startIdx + i]); }
        }
        if (minV === Infinity) { minV = 0; maxV = 1; }
        const span = (maxV - minV) || 1;
        const yG = (v) => innerTop + ((maxV - v) / span) * innerH;
        const plotArr = (arr, color) => {
          ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = 1.5;
          let on = false;
          for (let i = 0; i < visCandles.length; i++) {
            const v = arr[startIdx + i];
            if (v === null) continue;
            if (!on) { ctx.moveTo(xOf(i), yG(v)); on = true; }
            else ctx.lineTo(xOf(i), yG(v));
          }
          ctx.stroke();
        };
        plotArr(arr1, sub.cfg.color);
        if (arr2) plotArr(arr2, '#f59e0b');
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px JetBrains Mono, monospace';
        ctx.fillText(Math.round(maxV).toLocaleString(), W - padR + 6, innerTop + 8);
        ctx.fillText(Math.round(minV).toLocaleString(), W - padR + 6, innerTop + innerH);
      }

      curTop += h + subGap;
    }

    // X-axis Dates / Times
    ctx.fillStyle = themeColors.dateText;
    ctx.font = '10.5px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    const xStep = Math.max(1, Math.floor(visCandles.length / 7));
    for (let i = 0; i < visCandles.length; i += xStep) {
      const lbl = visCandles[i].time.length > 10 ? visCandles[i].time : visCandles[i].time.slice(2);
      ctx.fillText(lbl, xOf(i), H - 8);
    }

    // Crosshair on hover
    if (hoverIdx >= 0 && hoverIdx < visCandles.length) {
      const hx = xOf(hoverIdx);
      const hc = visCandles[hoverIdx];
      const hy = yPrice(hc.close);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = themeColors.crosshair;
      ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, H - padB); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(padL, hy); ctx.lineTo(W - padR, hy); ctx.stroke();
      ctx.restore();

      if (hoverEl) {
        const gi = startIdx + hoverIdx;
        const ovSummary = computed.overlays.slice(0, 5).map((o) => {
          if (o.cfg.type === 'ICHIMOKU' && o.data) {
            const tk = o.data.tenkan?.[gi], kj = o.data.kijun?.[gi];
            if (tk != null || kj != null) {
              return `<span style="color:${o.cfg.color};">일목 전환:${tk != null ? Math.round(tk).toLocaleString() : '-'} 기준:${kj != null ? Math.round(kj).toLocaleString() : '-'}</span>`;
            }
            return '';
          }
          const val = o.series ? o.series[gi] : o.data?.mid?.[gi];
          return val !== null && val !== undefined ? `<span style="color:${o.cfg.color};">${o.label}: ${Math.round(val).toLocaleString()}</span>` : '';
        }).filter(Boolean).join(' · ');
        const chg = hoverIdx > 0 ? ((hc.close - visCandles[hoverIdx - 1].close) / visCandles[hoverIdx - 1].close) * 100 : 0;
        hoverEl.innerHTML = `
          <span class="mono" style="color:var(--text); font-weight:700;">${hc.time}</span>
          <span>시 <strong>${Math.round(hc.open).toLocaleString()}</strong></span>
          <span>고 <strong class="up">${Math.round(hc.high).toLocaleString()}</strong></span>
          <span>저 <strong class="down">${Math.round(hc.low).toLocaleString()}</strong></span>
          <span>종 <strong class="${hc.close >= hc.open ? 'up' : 'down'}">${Math.round(hc.close).toLocaleString()}</strong> (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)</span>
          <span>거래량 <strong>${Math.round(hc.volume || 0).toLocaleString()}</strong></span>
          ${ovSummary ? `<span style="margin-left:6px;">${ovSummary}</span>` : ''}
        `;
      }
    }
  };

  draw(-1);

  // Interactive mousemove crosshair
  canvas.onmousemove = (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const plotW = rect.width - 14 - 74;
    const idx = Math.floor(((mx - 14) / plotW) * visCandles.length);
    if (idx >= 0 && idx < visCandles.length) draw(idx);
  };
  canvas.onmouseleave = () => {
    draw(-1);
    if (hoverEl) hoverEl.textContent = '차트 위에 마우스를 올리면 봉별 시가·고가·저가·종가·거래량 및 지표 수치가 표시됩니다.';
  };
}

// ---------- Indicator Editor Panel Renderer (지표 수정 및 추가 UI) ----------
export function renderIndicatorEditorPanel(container, configs, onUpdate) {
  if (!container) return;
  const overlayTypes = Object.entries(INDICATOR_CATALOG).filter(([, v]) => v.group === 'overlay');
  const subTypes = Object.entries(INDICATOR_CATALOG).filter(([, v]) => v.group === 'sub');

  const renderRow = (cfg) => {
    const meta = INDICATOR_CATALOG[cfg.type];
    if (!meta) return '';
    return `
      <div class="ind-edit-row" data-ind-id="${cfg.id}">
        <label class="checkbox-label" style="min-width:165px;">
          <input type="checkbox" class="ind-toggle" ${cfg.enabled ? 'checked' : ''} />
          <span style="font-weight:600; color:var(--text);">${meta.label}</span>
        </label>
        <div class="ind-fields">
          ${meta.fields.map((f) => `
            <label class="ind-field-label">
              <span>${f.label}</span>
              <input type="number" class="ind-param" data-key="${f.key}" value="${cfg[f.key] ?? meta.defaults[f.key]}" min="${f.min}" max="${f.max}" step="${f.step}" />
            </label>
          `).join('')}
          <label class="ind-field-label">
            <span>색상</span>
            <input type="color" class="ind-color" value="${cfg.color || meta.defaults.color || '#38bdf8'}" />
          </label>
        </div>
        <button type="button" class="btn btn-ghost btn-sm ind-delete" title="지표 삭제" style="color:var(--up); padding:4px 8px;">✕</button>
      </div>
    `;
  };

  const overlays = configs.filter((c) => INDICATOR_CATALOG[c.type]?.group === 'overlay');
  const subs = configs.filter((c) => INDICATOR_CATALOG[c.type]?.group === 'sub');

  container.innerHTML = `
    <div class="ind-editor-box">
      <div class="ind-editor-header">
        <div>
          <strong>⚙ 차트 지표 수정 &amp; 추가</strong>
          <span class="small muted" style="margin-left:8px;">수치를 바꾸면 차트에 즉시 반영되며 브라우저에 자동 저장됩니다.</span>
        </div>
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <select id="addIndicatorTypeSelect" class="etf-select">
            <optgroup label="── 메인 차트 겹침 지표 (오버레이) ──">
              ${overlayTypes.map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
            </optgroup>
            <optgroup label="── 하단 보조지표 패널 ──">
              ${subTypes.map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}
            </optgroup>
          </select>
          <button type="button" id="addIndicatorBtn" class="btn btn-primary btn-sm">+ 지표 추가</button>
          <button type="button" id="resetIndicatorBtn" class="btn btn-outline btn-sm">기본값 복원</button>
        </div>
      </div>

      <div class="grid-2" style="gap:12px; margin-top:10px;">
        <div>
          <div class="sidebar-section-title">메인 차트 지표 (이동평균 · 밴드 · 일목 · VWAP · SAR)</div>
          <div class="stack-sm" style="gap:6px;">
            ${overlays.map(renderRow).join('') || '<div class="small muted">활성 오버레이 지표 없음</div>'}
          </div>
        </div>
        <div>
          <div class="sidebar-section-title">하단 보조지표 (거래량 · RSI · MACD · 스토캐스틱 · CCI · OBV · ATR)</div>
          <div class="stack-sm" style="gap:6px;">
            ${subs.map(renderRow).join('') || '<div class="small muted">활성 하단 보조지표 없음</div>'}
          </div>
        </div>
      </div>
    </div>
  `;

  // Bind live edits
  container.querySelectorAll('.ind-edit-row').forEach((row) => {
    const id = row.dataset.indId;
    const item = configs.find((c) => c.id === id);
    if (!item) return;

    row.querySelector('.ind-toggle')?.addEventListener('change', (e) => {
      item.enabled = e.target.checked;
      saveIndicatorConfig(configs);
      onUpdate(configs, false);
    });

    row.querySelectorAll('.ind-param').forEach((inp) => {
      inp.addEventListener('change', () => {
        const val = Number(inp.value);
        if (Number.isFinite(val) && val > 0) {
          item[inp.dataset.key] = val;
          saveIndicatorConfig(configs);
          onUpdate(configs, false);
        }
      });
    });

    row.querySelector('.ind-color')?.addEventListener('input', (e) => {
      item.color = e.target.value;
      saveIndicatorConfig(configs);
      onUpdate(configs, false);
    });

    row.querySelector('.ind-delete')?.addEventListener('click', () => {
      const next = configs.filter((c) => c.id !== id);
      saveIndicatorConfig(next);
      onUpdate(next, true);
    });
  });

  container.querySelector('#addIndicatorBtn')?.addEventListener('click', () => {
    const type = container.querySelector('#addIndicatorTypeSelect')?.value;
    const meta = INDICATOR_CATALOG[type];
    if (!meta) return;
    const palette = ['#f43f5e', '#22d3ee', '#a3e635', '#fb923c', '#e879f9', '#60a5fa', '#facc15'];
    const randomColor = palette[configs.length % palette.length];
    const next = [
      ...configs,
      {
        id: `ind_${type.toLowerCase()}_${Date.now()}`,
        type,
        enabled: true,
        ...meta.defaults,
        color: meta.defaults.color || randomColor
      }
    ];
    saveIndicatorConfig(next);
    onUpdate(next, true);
  });

  container.querySelector('#resetIndicatorBtn')?.addEventListener('click', () => {
    const def = getDefaultIndicatorConfig();
    saveIndicatorConfig(def);
    onUpdate(def, true);
  });
}
