import { getDatabase, ensureTables } from '../_db.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const sql = getDatabase();
  if (!sql) {
    return res.status(200).json({ online: false });
  }

  try {
    await ensureTables(sql);
    await sql`SELECT 1;`;
    return res.status(200).json({ online: true });
  } catch (error) {
    console.error('Sync status check error:', error);
    return res.status(200).json({ online: false });
  }
}
