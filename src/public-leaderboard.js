import express from 'express';
import { rateLimit } from 'express-rate-limit';

export function createPublicLeaderboardRouter({ store, rateLimitMax = 120 } = {}) {
  const router = express.Router();
  router.use(rateLimit({ windowMs: 60 * 1000, limit: rateLimitMax, standardHeaders: 'draft-8', legacyHeaders: false, message: { error: 'Please wait a moment before refreshing the leaderboard again.' } }));
  router.get('/', async (req, res) => {
    const { page = '1', limit = '10' } = req.query;
    if (Object.keys(req.query).some(key => !['page', 'limit'].includes(key)) || typeof page !== 'string' || !/^\d{1,4}$/.test(page) || Number(page) < 1 || Number(page) > 1000 || typeof limit !== 'string' || !/^\d{1,2}$/.test(limit) || Number(limit) < 1 || Number(limit) > 50) return res.status(400).json({ error: 'Choose a valid leaderboard page.' });
    if (!store) return res.status(503).json({ error: 'The leaderboard is not ready yet. Please try again soon.' });
    try {
      const result = await store.publicLeaderboard({ limit: Number(limit), offset: (Number(page) - 1) * Number(limit) });
      // Deliberate public projection: no guest IDs, relations, timestamps, media paths, or tokens.
      res.json({ items: result.items.map(row => ({ name: row.name, files: Number(row.files) })), total: result.total, page: Number(page), pageSize: Number(limit) });
    } catch { res.status(503).json({ error: 'We could not load the leaderboard. Please try again.' }); }
  });
  return router;
}
