import { getDatabase, isHostedRuntime } from '../_db.js';
import { getAuthenticatedUser } from '../_auth.js';

const STATUS_CACHE_TTL_MS = 15_000;
let cachedDbOnline = null;
let cachedAt = 0;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // Require an authenticated session so unauthenticated callers cannot probe or hammer the database
  const sessionUser = await getAuthenticatedUser(req);
  if (!sessionUser || !sessionUser.userId) {
    return res.status(401).json({ online: false, error: 'Authentication required.' });
  }

  const sql = getDatabase();
  if (!sql) {
    if (isHostedRuntime()) {
      return res.status(503).json({ online: false });
    }
    return res.status(200).json({ online: false });
  }

  const now = Date.now();
  if (cachedDbOnline !== null && now - cachedAt < STATUS_CACHE_TTL_MS) {
    return res.status(cachedDbOnline ? 200 : 503).json({ online: cachedDbOnline });
  }

  try {
    await sql`SELECT 1;`;
    cachedDbOnline = true;
    cachedAt = now;
    return res.status(200).json({ online: true });
  } catch (error) {
    console.error('Sync status check error:', error);
    cachedDbOnline = false;
    cachedAt = now;
    return res.status(503).json({ online: false });
  }
}
