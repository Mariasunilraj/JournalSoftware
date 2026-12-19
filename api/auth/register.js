import {
  checkRateLimit,
  getClientIp,
  hashPassword,
  createServerSession,
  serializeSessionCookie,
} from '../_auth.js';
import { createUser } from '../_userStore.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientIp = getClientIp(req);

  // 1. Rate Limiting Check (10 registration attempts per 15 minutes)
  const rateCheck = await checkRateLimit(`register_${clientIp}`, 10, 15 * 60 * 1000);
  if (rateCheck.unavailable) {
    return res.status(503).json({
      error: 'Registration service temporarily unavailable. Please try again shortly.',
      retryAfter: rateCheck.retryAfter,
    });
  }
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Too many registration attempts. Please try again in ${rateCheck.retryAfter} seconds.`,
      retryAfter: rateCheck.retryAfter,
    });
  }

  try {
    let body = {};
    if (typeof req.body === 'string') {
      try {
        body = JSON.parse(req.body);
      } catch (e) {
        body = {};
      }
    } else if (Buffer.isBuffer(req.body)) {
      try {
        body = JSON.parse(req.body.toString('utf-8'));
      } catch (e) {
        body = {};
      }
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }

    const rawUsername = (body.username || '').trim().toLowerCase();
    const rawEmail = (body.email || rawUsername).trim().toLowerCase();
    const rawName = (body.name || '').trim() || rawUsername.split('@')[0] || 'Trader';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!rawUsername || rawUsername.length < 3) {
      return res.status(400).json({ error: 'Username must be at least 3 characters long.' });
    }

    if (!password || password.length < 10) {
      return res.status(400).json({ error: 'Password must be at least 10 characters long.' });
    }
    if (password.length > 128) {
      return res.status(400).json({ error: 'Password must not exceed 128 characters.' });
    }

    // Hash password with bcrypt (12 rounds); uniqueness enforced via DB unique indexes on username & email
    const passwordHash = await hashPassword(password);
    const newId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;

    const newUser = await createUser({
      id: newId,
      username: rawUsername,
      email: rawEmail,
      name: rawName,
      passwordHash,
    });

    // Create revocable DB-backed session & httpOnly SameSite cookie
    const token = await createServerSession(newUser);
    const isSecure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
    res.setHeader('Set-Cookie', serializeSessionCookie(token, isSecure));

    return res.status(201).json({
      success: true,
      user: {
        id: newUser.id,
        username: newUser.username,
        email: newUser.email,
        name: newUser.name,
      },
    });
  } catch (error) {
    if (
      error.code === 'DUPLICATE_USER' ||
      error.message?.includes('already in use') ||
      error.message?.includes('already registered') ||
      error.message?.includes('already taken')
    ) {
      return res.status(409).json({
        error: error.message || 'This username or email is already registered and protected. Please sign in.',
        field: error.field || 'general',
      });
    }

    if (error.code === 'DB_UNAVAILABLE' || error.statusCode === 503) {
      return res.status(503).json({
        error: 'Registration service temporarily unavailable. Please try again shortly.',
      });
    }

    console.error('Server Registration Error:', error);
    return res.status(500).json({
      error: 'An unexpected server error occurred during registration.',
    });
  }
}
