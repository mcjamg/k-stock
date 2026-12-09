// K-STOCK MASTER — Institutional Technical Analysis Engine
// Computes: MA(5/10/20/60/120), Alignment, OBV, RSI(14), MACD(12,26,9),
// DMI(+DI/-DI/ADX), CCI(20), Bollinger Bands(20,2), Ichimoku Cloud,
// High/Low, Volume Ratio, ATR(14), Volume Profile (매물대), Support/Resistance

function sma(values, period) {
  const out = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function ema(values, period) {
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

function round(v, d = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return null;
  const p = 10 ** d;
  return Math.round(v * p) / p;
}

export function computeTechnicals(rawCandles) {
  if (!Array.isArray(rawCandles) || rawCandles.length < 5) {
    return { available: false, reason: '일봉 데이터 부족 (5거래일 미만)' };
  }

  // Sort ascending by date
  const candles = [...rawCandles]
    .filter((c) => typeof c.closePrice === 'number' && c.closePrice > 0)
    .sort((a, b) => String(a.localDate).localeCompare(String(b.localDate)));

  const n = candles.length;
  const closes = candles.map((c) => c.closePrice);
  const highs = candles.map((c) => c.highPrice || c.closePrice);
  const lows = candles.map((c) => c.lowPrice || c.closePrice);
  const vols = candles.map((c) => c.accumulatedTradingVolume || 0);
  const last = candles[n - 1];
  const lastClose = closes[n - 1];

  // 1. Moving Averages: 5, 10, 20, 60, 120
  const ma5Arr = sma(closes, 5);
  const ma10Arr = sma(closes, 10);
  const ma20Arr = sma(closes, 20);
  const ma60Arr = sma(closes, 60);
  const ma120Arr = sma(closes, 120);

  const ma = {
    ma5: round(ma5Arr[n - 1], 0),
    ma10: round(ma10Arr[n - 1], 0),
    ma20: round(ma20Arr[n - 1], 0),
    ma60: round(ma60Arr[n - 1], 0),
    ma120: round(ma120Arr[n - 1], 0)
  };

  let alignment = '혼조 배열';
  if (ma.ma5 && ma.ma10 && ma.ma20) {
    if (ma.ma5 > ma.ma10 && ma.ma10 > ma.ma20 && (!ma.ma60 || ma.ma20 > ma.ma60)) {
      alignment = ma.ma120 && ma.ma60 > ma.ma120 ? '완전 정배열 (상승 추세)' : '단기·중기 정배열';
    } else if (ma.ma5 < ma.ma10 && ma.ma10 < ma.ma20 && (!ma.ma60 || ma.ma20 < ma.ma60)) {
      alignment = ma.ma120 && ma.ma60 < ma.ma120 ? '완전 역배열 (하락 추세)' : '단기·중기 역배열';
    } else if (ma.ma5 > ma.ma20) {
      alignment = '단기 반등 (5일선 > 20일선)';
    } else {
      alignment = '조정/횡보 혼조';
    }
  }

  // 2. RSI (14)
  let rsi14 = null;
  if (n >= 15) {
    let gainSum = 0;
    let lossSum = 0;
    for (let i = 1; i <= 14; i++) {
      const diff = closes[i] - closes[i - 1];
      if (diff > 0) gainSum += diff;
      else lossSum += Math.abs(diff);
    }
    let avgGain = gainSum / 14;
    let avgLoss = lossSum / 14;
    for (let i = 15; i < n; i++) {
      const diff = closes[i] - closes[i - 1];
      const gain = diff > 0 ? diff : 0;
      const loss = diff < 0 ? Math.abs(diff) : 0;
      avgGain = (avgGain * 13 + gain) / 14;
      avgLoss = (avgLoss * 13 + loss) / 14;
    }
    rsi14 = avgLoss === 0 ? 100 : round(100 - 100 / (1 + avgGain / avgLoss), 2);
  }

  // 3. MACD (12, 26, 9)
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const macdSeries = closes.map((_, i) => (ema12[i] !== null && ema26[i] !== null ? ema12[i] - ema26[i] : null));
  const validMacd = macdSeries.filter((v) => v !== null);
  const sigRaw = ema(validMacd, 9);
  const macdVal = validMacd.length ? validMacd[validMacd.length - 1] : null;
  const macdSignal = sigRaw.length ? sigRaw[sigRaw.length - 1] : null;
  const macdHist = (macdVal !== null && macdSignal !== null) ? macdVal - macdSignal : null;
  const prevHist = (validMacd.length >= 2 && sigRaw.length >= 2 && sigRaw[sigRaw.length - 2] !== null)
    ? validMacd[validMacd.length - 2] - sigRaw[sigRaw.length - 2]
    : null;

  let macdState = '데이터 부족';
  if (macdHist !== null) {
    if (prevHist !== null && prevHist <= 0 && macdHist > 0) macdState = '골든크로스 (상승 전환)';
    else if (prevHist !== null && prevHist >= 0 && macdHist < 0) macdState = '데드크로스 (하락 전환)';
    else if (macdHist > 0) macdState = '상승 모멘텀 (Signal 상회)';
    else macdState = '약세 모멘텀 (Signal 하회)';
  }

  // 4. OBV (On-Balance Volume)
  const obvSeries = [0];
  for (let i = 1; i < n; i++) {
    if (closes[i] > closes[i - 1]) obvSeries.push(obvSeries[i - 1] + vols[i]);
    else if (closes[i] < closes[i - 1]) obvSeries.push(obvSeries[i - 1] - vols[i]);
    else obvSeries.push(obvSeries[i - 1]);
  }
  const obvNow = obvSeries[n - 1];
  const obv5Ago = n >= 6 ? obvSeries[n - 6] : obvSeries[0];
  const obvTrend = obvNow > obv5Ago ? '매집 유입 (5일 상승)' : obvNow < obv5Ago ? '분산 유출 (5일 하락)' : '보합';

  // 5. Bollinger Bands (20, 2)
  const bbUpperArr = new Array(n).fill(null);
  const bbLowerArr = new Array(n).fill(null);
  let bb = { upper: null, middle: ma.ma20, lower: null, percentB: null, bandwidth: null, state: '데이터 부족' };
  if (n >= 20) {
    for (let i = 19; i < n; i++) {
      const mean = ma20Arr[i];
      let variance = 0;
      for (let j = i - 19; j <= i; j++) variance += (closes[j] - mean) ** 2;
      const sd = Math.sqrt(variance / 20);
      bbUpperArr[i] = mean + 2 * sd;
      bbLowerArr[i] = mean - 2 * sd;
    }
    const upper = bbUpperArr[n - 1];
    const lower = bbLowerArr[n - 1];
    const middle = ma20Arr[n - 1];
    const pctB = upper !== lower ? ((lastClose - lower) / (upper - lower)) * 100 : 50;
    const bw = middle ? ((upper - lower) / middle) * 100 : null;
    let state = '밴드 중단 구간';
    if (lastClose >= upper) state = '상단 돌파 (단기 과열/강세)';
    else if (pctB >= 80) state = '상단 밴드 근접';
    else if (lastClose <= lower) state = '하단 이탈 (과매도 구간)';
    else if (pctB <= 20) state = '하단 밴드 근접';
    bb = {
      upper: round(upper, 0),
      middle: round(middle, 0),
      lower: round(lower, 0),
      percentB: round(pctB, 1),
      bandwidth: round(bw, 2),
      state
    };
  }

  // 6. DMI (+DI, -DI, ADX 14) & ATR(14)
  let dmi = { pdi: null, mdi: null, adx: null, state: '데이터 부족' };
  let atr14 = null;
  if (n >= 28) {
    const tr = [];
    const pdm = [];
    const mdm = [];
    for (let i = 1; i < n; i++) {
      const hDiff = highs[i] - highs[i - 1];
      const lDiff = lows[i - 1] - lows[i];
      pdm.push(hDiff > lDiff && hDiff > 0 ? hDiff : 0);
      mdm.push(lDiff > hDiff && lDiff > 0 ? lDiff : 0);
      tr.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
    }
    let tr14 = tr.slice(0, 14).reduce((a, b) => a + b, 0);
    let p14 = pdm.slice(0, 14).reduce((a, b) => a + b, 0);
    let m14 = mdm.slice(0, 14).reduce((a, b) => a + b, 0);
    const dxList = [];
    let pdi = 0, mdi = 0;
    for (let i = 14; i < tr.length; i++) {
      tr14 = tr14 - tr14 / 14 + tr[i];
      p14 = p14 - p14 / 14 + pdm[i];
      m14 = m14 - m14 / 14 + mdm[i];
      pdi = tr14 ? (p14 / tr14) * 100 : 0;
      mdi = tr14 ? (m14 / tr14) * 100 : 0;
      const dx = (pdi + mdi) ? (Math.abs(pdi - mdi) / (pdi + mdi)) * 100 : 0;
      dxList.push(dx);
    }
    atr14 = round(tr14 / 14, 0);
    const adx = dxList.length >= 14
      ? dxList.slice(-14).reduce((a, b) => a + b, 0) / 14
      : dxList[dxList.length - 1];
    dmi = {
      pdi: round(pdi, 1),
      mdi: round(mdi, 1),
      adx: round(adx, 1),
      state: pdi > mdi ? (adx >= 25 ? '강한 상승 추세' : '약한 매수 우위') : (adx >= 25 ? '강한 하락 추세' : '약한 매도 우위')
    };
  }

  // 7. CCI (20)
  let cci20 = null;
  if (n >= 20) {
    const tps = [];
    for (let i = n - 20; i < n; i++) tps.push((highs[i] + lows[i] + closes[i]) / 3);
    const meanTp = tps.reduce((a, b) => a + b, 0) / 20;
    const meanDev = tps.reduce((a, b) => a + Math.abs(b - meanTp), 0) / 20;
    cci20 = meanDev ? round((tps[tps.length - 1] - meanTp) / (0.015 * meanDev), 1) : 0;
  }

  // 8. Ichimoku Cloud (일목균형표: 전환9, 기준26, 선행스팬2=52)
  let ichimoku = { tenkan: null, kijun: null, spanA: null, spanB: null, position: '데이터 부족' };
  const midpoint = (arrH, arrL, endIdx, len) => {
    const sliceH = arrH.slice(Math.max(0, endIdx - len + 1), endIdx + 1);
    const sliceL = arrL.slice(Math.max(0, endIdx - len + 1), endIdx + 1);
    return (Math.max(...sliceH) + Math.min(...sliceL)) / 2;
  };
  if (n >= 52) {
    const tenkan = midpoint(highs, lows, n - 1, 9);
    const kijun = midpoint(highs, lows, n - 1, 26);
    // Current cloud comes from 26 periods ago
    const refIdx = n - 26;
    const refTenkan = midpoint(highs, lows, refIdx, 9);
    const refKijun = midpoint(highs, lows, refIdx, 26);
    const spanA = (refTenkan + refKijun) / 2;
    const spanB = midpoint(highs, lows, refIdx, 52);
    const cloudTop = Math.max(spanA, spanB);
    const cloudBot = Math.min(spanA, spanB);
    let pos = '구름대 내부 (방향성 탐색)';
    if (lastClose > cloudTop) pos = '구름대 상단 돌파 (양운/강세 영역)';
    else if (lastClose < cloudBot) pos = '구름대 하단 위치 (저항 구간)';
    ichimoku = {
      tenkan: round(tenkan, 0),
      kijun: round(kijun, 0),
      spanA: round(spanA, 0),
      spanB: round(spanB, 0),
      position: pos
    };
  }

  // 9. Volume Analysis & 5D / 20D Returns
  const vol20Avg = n >= 20
    ? vols.slice(n - 20, n - 1).reduce((a, b) => a + b, 0) / 19
    : vols.reduce((a, b) => a + b, 0) / n;
  const volRatio = vol20Avg > 0 ? round(vols[n - 1] / vol20Avg, 2) : null;
  const ret5d = n >= 6 ? round(((lastClose - closes[n - 6]) / closes[n - 6]) * 100, 2) : null;
  const ret20d = n >= 21 ? round(((lastClose - closes[n - 21]) / closes[n - 21]) * 100, 2) : null;

  // 10. Recent High/Low & Volume Profile (매물대 Top 3 zones over last 60 days)
  const lookback = candles.slice(-60);
  const high60 = Math.max(...lookback.map((c) => c.highPrice || c.closePrice));
  const low60 = Math.min(...lookback.map((c) => c.lowPrice || c.closePrice));
  const bins = 8;
  const step = (high60 - low60) / bins || 1;
  const profile = Array.from({ length: bins }, (_, i) => ({
    low: Math.round(low60 + i * step),
    high: Math.round(low60 + (i + 1) * step),
    mid: Math.round(low60 + (i + 0.5) * step),
    volume: 0
  }));
  for (const c of lookback) {
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(((c.closePrice - low60) / step))));
    profile[idx].volume += (c.accumulatedTradingVolume || 0);
  }
  const totalProfVol = profile.reduce((a, b) => a + b.volume, 0) || 1;
  const volumeProfile = profile.map((p) => ({
    ...p,
    sharePct: round((p.volume / totalProfVol) * 100, 1)
  }));
  const heavyZones = [...volumeProfile].sort((a, b) => b.volume - a.volume).slice(0, 3);

  // Support & Resistance derived from actual MAs, 60D High/Low, Bollinger, and heavy volume zones
  const supportCandidates = [ma.ma5, ma.ma10, ma.ma20, ma.ma60, bb.lower, low60, ...heavyZones.map((z) => z.low)]
    .filter((v) => v && v < lastClose)
    .sort((a, b) => b - a);
  const resistCandidates = [ma.ma20, ma.ma60, ma.ma120, bb.upper, high60, ...heavyZones.map((z) => z.high)]
    .filter((v) => v && v > lastClose)
    .sort((a, b) => a - b);

  const support1 = supportCandidates[0] || round(lastClose * 0.95, 0);
  const support2 = supportCandidates.find((v) => v < support1 * 0.98) || round(support1 * 0.95, 0);
  const resistance1 = resistCandidates[0] || round(lastClose * 1.07, 0);
  const resistance2 = resistCandidates.find((v) => v > resistance1 * 1.03) || round(high60 > resistance1 ? high60 : resistance1 * 1.08, 0);

  // Chart series (last 90 candles)
  const sliceStart = Math.max(0, n - 90);
  const chartSeries = candles.slice(sliceStart).map((c, idx) => {
    const gi = sliceStart + idx;
    return {
      date: `${String(c.localDate).slice(0, 4)}-${String(c.localDate).slice(4, 6)}-${String(c.localDate).slice(6, 8)}`,
      open: c.openPrice,
      high: c.highPrice,
      low: c.lowPrice,
      close: c.closePrice,
      volume: c.accumulatedTradingVolume || 0,
      ma5: round(ma5Arr[gi], 0),
      ma10: round(ma10Arr[gi], 0),
      ma20: round(ma20Arr[gi], 0),
      ma60: round(ma60Arr[gi], 0),
      ma120: round(ma120Arr[gi], 0),
      bbUpper: round(bbUpperArr[gi], 0),
      bbLower: round(bbLowerArr[gi], 0)
    };
  });

  // Volume-backed rally distinction (Section 7 rule)
  let volumeQuality = '보통 거래량';
  if (volRatio !== null) {
    if (volRatio >= 3.0) volumeQuality = `거래량 폭발 (${volRatio}배 — 강한 수급 동반)`;
    else if (volRatio >= 1.5) volumeQuality = `거래량 증가 (${volRatio}배 — 관심 유입)`;
    else if (volRatio < 0.7) volumeQuality = `거래량 위축 (${volRatio}배 — 거래량 없는 움직임 주의)`;
  }

  return {
    available: true,
    asOfDate: `${String(last.localDate).slice(0, 4)}-${String(last.localDate).slice(4, 6)}-${String(last.localDate).slice(6, 8)}`,
    candleCount: n,
    lastClose,
    ma,
    alignment,
    rsi14,
    rsiState: rsi14 === null ? '데이터 없음' : rsi14 >= 70 ? '과매수 (단기 과열 주의)' : rsi14 <= 30 ? '과매도 (반등 주시)' : '중립 구간',
    macd: {
      value: round(macdVal, 1),
      signal: round(macdSignal, 1),
      histogram: round(macdHist, 1),
      state: macdState
    },
    obv: {
      value: obvNow,
      trend: obvTrend
    },
    bb,
    dmi,
    cci20,
    cciState: cci20 === null ? '데이터 없음' : cci20 >= 100 ? '강세 과열 (+100 상회)' : cci20 <= -100 ? '약세 과매도 (-100 하회)' : '중립',
    ichimoku,
    atr14,
    volume: {
      last: vols[n - 1],
      avg20: Math.round(vol20Avg),
      ratio: volRatio,
      quality: volumeQuality
    },
    returns: {
      d5: ret5d,
      d20: ret20d
    },
    range60d: {
      high: high60,
      low: low60,
      fromHighPct: round(((lastClose - high60) / high60) * 100, 2)
    },
    volumeProfile,
    heavyZones,
    levels: {
      support1,
      support2,
      resistance1,
      resistance2,
      stopLossRef: Math.max(support2, round(lastClose - (atr14 ? atr14 * 1.5 : lastClose * 0.05), 0))
    },
    chartSeries
  };
}
