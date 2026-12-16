// Vercel Serverless Function: GET /api/macro-issues?date=today|yesterday(&refresh=1)
// Reuses the shared K-STOCK MASTER macro·issues·themes analyzer engine.

import { runMacroIssuesEngine } from '../lib/macroIssuesAnalyzer.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const query = req.query || {};
    const dateParam = query.date === 'yesterday' ? 'yesterday' : 'today';
    const forceRefresh = query.refresh === '1';

    const data = await runMacroIssuesEngine({ date: dateParam, forceRefresh });

    if (forceRefresh) {
      res.setHeader('Cache-Control', 'no-store');
    } else {
      // Edge cache aligned with intraday updates; slot boundaries (08:30 / 15:45 / 20:00 KST)
      // are also enforced inside runMacroIssuesEngine.
      res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=60');
    }
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.status(200).json(data);
  } catch (err) {
    console.error('[API /api/macro-issues Error]', err);
    return res.status(500).json({ error: err?.message || '매크로·이슈 데이터 조회 중 오류가 발생했습니다.' });
  }
}
