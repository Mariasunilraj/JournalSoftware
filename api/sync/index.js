import { getDatabase, ensureTables } from '../_db.js';
import { getAuthenticatedUser } from '../_auth.js';

const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4MB payload cap (below Vercel 4.5MB body cap)
const MAX_TRADES = 50000;
const MAX_DIARY_ENTRIES = 10000;
const MAX_CAPITAL_LOGS = 5000;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  // 1. Authenticate request & derive userId from signed session (cookie or token)
  const sessionUser = await getAuthenticatedUser(req);
  if (!sessionUser || !sessionUser.userId) {
    return res.status(401).json({ error: 'Authentication required. Valid session required for sync.' });
  }

  const userId = sessionUser.userId;

  // 2. Validate request payload size
  const contentLength = parseInt(req.headers['content-length'] || '0', 10);
  if (contentLength > MAX_PAYLOAD_BYTES) {
    return res.status(413).json({ error: 'Payload too large. Maximum sync payload size is 4 MB.' });
  }

  const sql = getDatabase();
  if (!sql) {
    return res.status(503).json({
      error: 'Neon Postgres database is not connected. Please add DATABASE_URL or POSTGRES_URL in Vercel.',
      offline: true,
    });
  }

  try {
    await ensureTables(sql);

    // GET /api/sync - fetch authenticated user's records strictly isolated to their userId
    if (req.method === 'GET') {
      const rows = await sql`
        SELECT trades, diary, capital_logs, settings, updated_at
        FROM delta_sync_records
        WHERE user_id = ${userId}
        LIMIT 1;
      `;

      if (rows && rows.length > 0) {
        const row = rows[0];
        return res.status(200).json({
          trades: row.trades || [],
          diary: row.diary || [],
          capitalLogs: row.capital_logs || [],
          settings: row.settings || null,
          updatedAt: Number(row.updated_at || 0),
        });
      }

      // New or unsynced user gets 0 initial trades (100% private and empty)
      return res.status(200).json({
        trades: [],
        diary: [],
        capitalLogs: [],
        settings: null,
        updatedAt: 0,
      });
    }

    // POST /api/sync - push authenticated user's records strictly isolated to their userId
    if (req.method === 'POST') {
      let body;
      try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
      } catch (err) {
        return res.status(400).json({ error: 'Malformed JSON payload.' });
      }

      // Validate payload shape
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ error: 'Invalid payload shape: root must be a JSON object.' });
      }

      if (body.trades !== undefined && !Array.isArray(body.trades)) {
        return res.status(400).json({ error: 'Invalid payload shape: trades must be an array.' });
      }
      if (Array.isArray(body.trades) && body.trades.length > MAX_TRADES) {
        return res.status(400).json({ error: `Trades array exceeds maximum limit of ${MAX_TRADES} items.` });
      }

      if (body.diary !== undefined && !Array.isArray(body.diary)) {
        return res.status(400).json({ error: 'Invalid payload shape: diary must be an array.' });
      }
      if (Array.isArray(body.diary) && body.diary.length > MAX_DIARY_ENTRIES) {
        return res.status(400).json({ error: `Diary array exceeds maximum limit of ${MAX_DIARY_ENTRIES} items.` });
      }

      if (body.capitalLogs !== undefined && !Array.isArray(body.capitalLogs)) {
        return res.status(400).json({ error: 'Invalid payload shape: capitalLogs must be an array.' });
      }
      if (Array.isArray(body.capitalLogs) && body.capitalLogs.length > MAX_CAPITAL_LOGS) {
        return res.status(400).json({ error: `Capital logs array exceeds maximum limit of ${MAX_CAPITAL_LOGS} items.` });
      }

      if (body.settings !== undefined && body.settings !== null && (typeof body.settings !== 'object' || Array.isArray(body.settings))) {
        return res.status(400).json({ error: 'Invalid payload shape: settings must be an object or null.' });
      }

      if (body.updatedAt !== undefined && (typeof body.updatedAt !== 'number' || isNaN(body.updatedAt))) {
        return res.status(400).json({ error: 'Invalid payload shape: updatedAt must be a numeric timestamp.' });
      }

      if (body.baseUpdatedAt !== undefined && (typeof body.baseUpdatedAt !== 'number' || isNaN(body.baseUpdatedAt))) {
        return res.status(400).json({ error: 'Invalid payload shape: baseUpdatedAt must be a numeric timestamp.' });
      }

      const existingRows = await sql`
        SELECT trades, diary, capital_logs, settings, updated_at
        FROM delta_sync_records
        WHERE user_id = ${userId}
        LIMIT 1;
      `;
      const existingRow = existingRows && existingRows.length > 0 ? existingRows[0] : null;
      const existingUpdatedAt = existingRow ? Number(existingRow.updated_at || 0) : 0;

      const isConfirmedFullReset =
        body.isFullReset === true && body.confirmFullReset === 'RESET_ALL_DATA';

      if (body.isFullReset === true && !isConfirmedFullReset) {
        return res.status(400).json({
          error: 'Full reset requires explicit user confirmation (confirmFullReset).',
        });
      }

      const isStaleUpdatedAt = body.updatedAt !== undefined && Number(body.updatedAt) < existingUpdatedAt;
      const isStaleBase = body.baseUpdatedAt !== undefined && Number(body.baseUpdatedAt) < existingUpdatedAt;

      if (existingRow && !isConfirmedFullReset && (isStaleUpdatedAt || isStaleBase)) {
        return res.status(409).json({
          conflict: true,
          error: 'Sync conflict: server has newer changes.',
          serverData: {
            trades: existingRow.trades || [],
            diary: existingRow.diary || [],
            capitalLogs: existingRow.capital_logs || [],
            settings: existingRow.settings || null,
            updatedAt: existingUpdatedAt,
          },
        });
      }

      const deletedIds = Array.isArray(body.deletedTradeIds) ? body.deletedTradeIds : [];
      const deletedSet = new Set(deletedIds);
      const rawTrades = Array.isArray(body.trades) ? body.trades : [];
      const incomingTrades = rawTrades.filter((t) => t && t.id && !deletedSet.has(t.id));
      const incomingDiary = Array.isArray(body.diary) ? body.diary : [];
      const incomingCapital = Array.isArray(body.capitalLogs) ? body.capitalLogs : [];
      const incomingSettings = body.settings || null;

      let mergedTrades = incomingTrades;
      let mergedDiary = incomingDiary;
      let mergedCapital = incomingCapital;
      let mergedSettings = incomingSettings;

      if (existingRow && !isConfirmedFullReset) {
        // Per-record updatedAt merge for trades (respecting deletedSet tombstones)
        const tradeMap = new Map();
        (Array.isArray(existingRow.trades) ? existingRow.trades : []).forEach((t) => {
          if (t && t.id && !deletedSet.has(t.id)) {
            tradeMap.set(t.id, t);
          }
        });
        incomingTrades.forEach((t) => {
          const prev = tradeMap.get(t.id);
          if (!prev || Number(t.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
            tradeMap.set(t.id, t);
          }
        });
        mergedTrades = Array.from(tradeMap.values());

        // Per-record updatedAt merge for diary entries
        const diaryMap = new Map();
        (Array.isArray(existingRow.diary) ? existingRow.diary : []).forEach((d) => {
          const key = d?.id || d?.date;
          if (key) diaryMap.set(key, d);
        });
        incomingDiary.forEach((d) => {
          const key = d?.id || d?.date;
          if (!key) return;
          const prev = diaryMap.get(key);
          if (!prev || Number(d.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
            diaryMap.set(key, d);
          }
        });
        mergedDiary = Array.from(diaryMap.values());

        // Per-record updatedAt merge for capital logs
        const capMap = new Map();
        (Array.isArray(existingRow.capital_logs) ? existingRow.capital_logs : []).forEach((c) => {
          if (c && c.id) capMap.set(c.id, c);
        });
        incomingCapital.forEach((c) => {
          if (!c || !c.id) return;
          const prev = capMap.get(c.id);
          if (!prev || Number(c.updatedAt || 0) >= Number(prev.updatedAt || 0)) {
            capMap.set(c.id, c);
          }
        });
        mergedCapital = Array.from(capMap.values());

        // Settings merge by its own updatedAt
        const existingSettings = existingRow.settings || null;
        if (existingSettings && incomingSettings) {
          mergedSettings =
            Number(incomingSettings.updatedAt || 0) >= Number(existingSettings.updatedAt || 0)
              ? incomingSettings
              : existingSettings;
        } else {
          mergedSettings = incomingSettings || existingSettings;
        }
      }

      // Authoritative server clock timestamp
      const serverUpdatedAt = Math.max(Date.now(), existingUpdatedAt + 1);

      // Keep previous version backup before any destructive sync (full reset or trade count reduction)
      const prevTradesCount = Array.isArray(existingRow?.trades) ? existingRow.trades.length : 0;
      const isDestructive = isConfirmedFullReset || (existingRow && mergedTrades.length < prevTradesCount);
      if (existingRow && isDestructive) {
        const reason = isConfirmedFullReset ? 'full_reset' : 'trade_deletion';
        console.warn('[SYNC AUDIT] Destructive sync detected, saving backup:', {
          userId,
          reason,
          previousTradesCount: prevTradesCount,
          newTradesCount: mergedTrades.length,
          backedUpAt: serverUpdatedAt,
        });
        await sql`
          INSERT INTO delta_sync_backups (user_id, trades, diary, capital_logs, settings, updated_at, backed_up_at, reason)
          VALUES (
            ${userId},
            ${JSON.stringify(existingRow.trades || [])}::jsonb,
            ${JSON.stringify(existingRow.diary || [])}::jsonb,
            ${JSON.stringify(existingRow.capital_logs || [])}::jsonb,
            ${JSON.stringify(existingRow.settings || null)}::jsonb,
            ${existingUpdatedAt},
            ${serverUpdatedAt},
            ${reason}
          )
          ON CONFLICT (user_id) DO UPDATE SET
            trades = EXCLUDED.trades,
            diary = EXCLUDED.diary,
            capital_logs = EXCLUDED.capital_logs,
            settings = EXCLUDED.settings,
            updated_at = EXCLUDED.updated_at,
            backed_up_at = EXCLUDED.backed_up_at,
            reason = EXCLUDED.reason;
        `;
      }

      const trades = JSON.stringify(mergedTrades);
      const diary = JSON.stringify(mergedDiary);
      const capitalLogs = JSON.stringify(mergedCapital);
      const settings = JSON.stringify(mergedSettings);

      await sql`
        INSERT INTO delta_sync_records (user_id, trades, diary, capital_logs, settings, updated_at)
        VALUES (${userId}, ${trades}::jsonb, ${diary}::jsonb, ${capitalLogs}::jsonb, ${settings}::jsonb, ${serverUpdatedAt})
        ON CONFLICT (user_id)
        DO UPDATE SET
          trades = EXCLUDED.trades,
          diary = EXCLUDED.diary,
          capital_logs = EXCLUDED.capital_logs,
          settings = EXCLUDED.settings,
          updated_at = EXCLUDED.updated_at;
      `;

      return res.status(200).json({
        success: true,
        updatedAt: serverUpdatedAt,
        trades: mergedTrades,
        diary: mergedDiary,
        capitalLogs: mergedCapital,
        settings: mergedSettings,
      });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error) {
    console.error('Neon Sync Error:', error);
    return res.status(500).json({ error: 'Internal server error while syncing data.' });
  }
}
