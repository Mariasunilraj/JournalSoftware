import {
  checkRateLimit,
  getClientIp,
  verifyPassword,
  createServerSession,
  serializeSessionCookie,
} from '../_auth.js';
import { findUserByIdentifier } from '../_userStore.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientIp = getClientIp(req);

  // 1. Per-IP Rate Limiting Check (10 attempts per 15 minutes; never reset on success)
  const ipRateCheck = await checkRateLimit(`login_${clientIp}`, 10, 15 * 60 * 1000);
  if (ipRateCheck.unavailable) {
    return res.status(503).json({
      error: 'Authentication service temporarily unavailable. Please try again shortly.',
      retryAfter: ipRateCheck.retryAfter,
    });
  }
  if (!ipRateCheck.allowed) {
    return res.status(429).json({
      error: `Too many login attempts. Please try again in ${ipRateCheck.retryAfter} seconds.`,
      retryAfter: ipRateCheck.retryAfter,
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

    const identifier = (body.identifier || body.username || body.email || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';

    if (!identifier || !password) {
      return res.status(400).json({ error: 'Please enter both username/email and password.' });
    }

    if (password.length > 128) {
      return res.status(400).json({ error: 'Password must not exceed 128 characters.' });
    }

    // 2. Per-account rate limiting so distributed IPs cannot brute-force one account
    const normalizedId = identifier.toLowerCase();
    const accountRateCheck = await checkRateLimit(`login_user_${normalizedId}`, 10, 15 * 60 * 1000);
    if (accountRateCheck.unavailable) {
      return res.status(503).json({
        error: 'Authentication service temporarily unavailable. Please try again shortly.',
        retryAfter: accountRateCheck.retryAfter,
      });
    }
    if (!accountRateCheck.allowed) {
      return res.status(429).json({
        error: `Too many login attempts for this account. Please try again in ${accountRateCheck.retryAfter} seconds.`,
        retryAfter: accountRateCheck.retryAfter,
      });
    }

    const user = await findUserByIdentifier(identifier);

    // Also enforce rate limit on canonical username if login was attempted via email (prevents 2x budget)
    if (user?.username && user.username.toLowerCase() !== normalizedId) {
      const canonicalCheck = await checkRateLimit(
        `login_user_${user.username.toLowerCase()}`,
        10,
        15 * 60 * 1000
      );
      if (canonicalCheck.unavailable) {
        return res.status(503).json({
          error: 'Authentication service temporarily unavailable. Please try again shortly.',
          retryAfter: canonicalCheck.retryAfter,
        });
      }
      if (!canonicalCheck.allowed) {
        return res.status(429).json({
          error: `Too many login attempts for this account. Please try again in ${canonicalCheck.retryAfter} seconds.`,
          retryAfter: canonicalCheck.retryAfter,
        });
      }
    }

    // Constant-time execution path: check password even if user is null to prevent timing enumeration
    const DUMMY_HASH = '$2a$12$e80A1h5q89QZz1y8rJ9kueZ5/qfB1x3G7u0M2W4Y6v8X1T3R5P7K9';
    const hashToVerify = user ? (user.password_hash || user.passwordHash) : DUMMY_HASH;
    const isPasswordValid = await verifyPassword(password, hashToVerify);

    // Generic error message: never differentiate between "account not found" vs "wrong password"
    if (!user || !isPasswordValid) {
      return res.status(401).json({ error: 'Invalid username/email or password.' });
    }

    // Create revocable DB-backed session & httpOnly SameSite cookie
    const token = await createServerSession(user);
    const isSecure = req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
    res.setHeader('Set-Cookie', serializeSessionCookie(token, isSecure));

    return res.status(200).json({
      success: true,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        name: user.name,
      },
    });
  } catch (error) {
    if (error.code === 'DB_UNAVAILABLE' || error.statusCode === 503) {
      return res.status(503).json({
        error: 'Authentication service temporarily unavailable. Please try again shortly.',
      });
    }
    console.error('Server Login Error:', error);
    return res.status(500).json({
      error: 'An unexpected server error occurred during login.',
    });
  }
}
