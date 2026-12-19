import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDatabase, isHostedRuntime, createDatabaseUnavailableError } from './_db.js';

const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) throw new Error('SESSION_SECRET is not set');
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days

// In-memory rate limiter fallback for local dev when no database is configured
const rateLimits = new Map();

function checkMemoryRateLimit(safeKey, maxAttempts, windowMs, now) {
  const record = rateLimits.get(safeKey);
  if (!record || now >= record.resetAt) {
    rateLimits.set(safeKey, { count: 1, resetAt: now + windowMs });
    return { allowed: true };
  }

  record.count += 1;
  if (record.count > maxAttempts) {
    const retryAfter = Math.max(1, Math.ceil((record.resetAt - now) / 1000));
    return { allowed: false, retryAfter };
  }

  return { allowed: true };
}

/**
 * Checks and atomically increments rate limit for a key in Neon Postgres (with in-memory fallback for local dev)
 * @param {string} key
 * @param {number} maxAttempts default 5
 * @param {number} windowMs default 15 minutes (900,000ms)
 */
export async function checkRateLimit(key, maxAttempts = 5, windowMs = 15 * 60 * 1000) {
  const safeKey = key || 'unknown-client';
  const now = Date.now();

  const sql = getDatabase();
  if (sql) {
    try {
      const rows = await sql`
        INSERT INTO delta_rate_limits (key, count, reset_at)
        VALUES (${safeKey}, 1, ${now + windowMs})
        ON CONFLICT (key) DO UPDATE SET
          count = CASE
            WHEN delta_rate_limits.reset_at <= ${now} THEN 1
            ELSE delta_rate_limits.count + 1
          END,
          reset_at = CASE
            WHEN delta_rate_limits.reset_at <= ${now} THEN ${now + windowMs}
            ELSE delta_rate_limits.reset_at
          END
        RETURNING count, reset_at;
      `;
      if (rows && rows.length > 0) {
        const count = Number(rows[0].count || 0);
        const resetAt = Number(rows[0].reset_at || now + windowMs);
        if (count > maxAttempts) {
          const retryAfter = Math.max(1, Math.ceil((resetAt - now) / 1000));
          return { allowed: false, retryAfter };
        }
        return { allowed: true };
      }
    } catch (err) {
      // Fail closed when database-backed rate limiting errors so attackers
      // cannot downgrade to a bypassable per-instance in-memory counter.
      console.error('Neon rate limit error (failing closed):', err.message);
      return { allowed: false, retryAfter: 60, unavailable: true };
    }
  }

  if (isHostedRuntime()) {
    return { allowed: false, retryAfter: 60, unavailable: true };
  }

  return checkMemoryRateLimit(safeKey, maxAttempts, windowMs, now);
}

export async function resetRateLimit(key) {
  const safeKey = key || 'unknown-client';

  const sql = getDatabase();
  if (sql) {
    try {
      await sql`DELETE FROM delta_rate_limits WHERE key = ${safeKey};`;
    } catch (err) {
      console.warn('Neon rate limit reset notice:', err.message);
    }
    return;
  }

  if (!isHostedRuntime()) {
    rateLimits.delete(safeKey);
  }
}

/**
 * Get client IP address from non-spoofable Vercel proxy headers
 */
export function getClientIp(req) {
  const vercelForwarded = req.headers['x-vercel-forwarded-for'];
  if (vercelForwarded) {
    return String(vercelForwarded).split(',')[0].trim();
  }
  return req.headers['x-real-ip'] || req.socket?.remoteAddress || '127.0.0.1';
}

/**
 * Hash password securely with bcrypt (12 salt rounds)
 */
export async function hashPassword(plainPassword) {
  return await bcrypt.hash(plainPassword, 12);
}

/**
 * Verify password with bcrypt
 */
export async function verifyPassword(plainPassword, hash) {
  if (!plainPassword || !hash) return false;
  return await bcrypt.compare(plainPassword, hash);
}

const LOCAL_SESSIONS_PATH = path.resolve(process.cwd(), '.storage', 'server_sessions.json');

let inMemorySessions = new Map();

function readLocalSessions() {
  try {
    if (fs.existsSync(LOCAL_SESSIONS_PATH)) {
      const data = JSON.parse(fs.readFileSync(LOCAL_SESSIONS_PATH, 'utf-8'));
      if (Array.isArray(data)) {
        const map = new Map();
        for (const s of data) {
          if (s && s.token) map.set(s.token, s);
        }
        inMemorySessions = map;
      }
    }
  } catch (e) {}
  return inMemorySessions;
}

function writeLocalSessions(map) {
  inMemorySessions = map;
  try {
    const dir = path.dirname(LOCAL_SESSIONS_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_SESSIONS_PATH, JSON.stringify(Array.from(map.values()), null, 2), 'utf-8');
  } catch (e) {}
}

/**
 * Creates a cryptographically signed session token (HMAC-SHA256) bound to a session ID
 */
export function createSignedSessionToken(user, sessionId = null) {
  const sid = sessionId || crypto.randomBytes(24).toString('base64url');
  const iat = Date.now();
  const exp = iat + SESSION_MAX_AGE_SEC * 1000;
  const payload = {
    sid,
    uid: user.id,
    u: user.username,
    e: user.email,
    n: user.name || '',
    iat,
    exp,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payloadB64)
    .digest('base64url');

  return `delta_sess_${payloadB64}.${signature}`;
}

/**
 * Verifies a signed session token using constant-time comparison
 */
export function verifySignedSessionToken(token) {
  if (!token || typeof token !== 'string' || !token.startsWith('delta_sess_')) {
    return null;
  }

  try {
    const raw = token.slice('delta_sess_'.length);
    const parts = raw.split('.');
    if (parts.length !== 2) return null;

    const [payloadB64, signature] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(payloadB64)
      .digest('base64url');

    // Constant-time buffer comparison to prevent timing attacks
    const sigBuf = Buffer.from(signature);
    const expBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    const json = Buffer.from(payloadB64, 'base64url').toString('utf-8');
    const payload = JSON.parse(json);

    if (!payload || !payload.uid || !payload.sid) return null;
    if (payload.exp && Date.now() > payload.exp) return null;

    return {
      sessionId: payload.sid,
      userId: payload.uid,
      username: payload.u,
      email: payload.e,
      name: payload.n,
      exp: payload.exp,
    };
  } catch (err) {
    return null;
  }
}

/**
 * Persists a new session record in delta_sessions (or local fallback) and returns signed cookie token
 */
export async function createServerSession(user) {
  const sid = crypto.randomBytes(24).toString('base64url');
  const now = Date.now();
  const expiresAt = now + SESSION_MAX_AGE_SEC * 1000;

  const sql = getDatabase();
  if (sql) {
    try {
      await sql`
        INSERT INTO delta_sessions (token, user_id, created_at, expires_at)
        VALUES (${sid}, ${user.id}, ${now}, ${expiresAt});
      `;
      return createSignedSessionToken(user, sid);
    } catch (err) {
      console.error('Database createServerSession error (failing closed):', err.message);
      throw createDatabaseUnavailableError('Session service temporarily unavailable.');
    }
  }

  if (isHostedRuntime()) {
    throw createDatabaseUnavailableError('Database is not configured.');
  }

  const map = readLocalSessions();
  map.set(sid, { token: sid, user_id: user.id, created_at: now, expires_at: expiresAt });
  writeLocalSessions(map);

  return createSignedSessionToken(user, sid);
}

/**
 * Checks whether a session ID is active (exists in delta_sessions and not expired)
 */
export async function isSessionActive(sessionId, userId) {
  if (!sessionId || !userId) return false;
  const now = Date.now();

  const sql = getDatabase();
  if (sql) {
    try {
      const rows = await sql`
        SELECT token, user_id, expires_at
        FROM delta_sessions
        WHERE token = ${sessionId}
        LIMIT 1;
      `;
      if (!rows || rows.length === 0) return false;

      const row = rows[0];
      if (row.user_id !== userId) return false;
      if (Number(row.expires_at) > 0 && now > Number(row.expires_at)) {
        await sql`DELETE FROM delta_sessions WHERE token = ${sessionId};`.catch(() => {});
        return false;
      }
      return true;
    } catch (err) {
      console.error('Database isSessionActive error (failing closed):', err.message);
      return false;
    }
  }

  if (isHostedRuntime()) {
    return false;
  }

  const map = readLocalSessions();
  const entry = map.get(sessionId);
  if (!entry || entry.user_id !== userId) return false;
  if (Number(entry.expires_at) > 0 && now > Number(entry.expires_at)) {
    map.delete(sessionId);
    writeLocalSessions(map);
    return false;
  }
  return true;
}

/**
 * Deletes a session record from delta_sessions (revokes token immediately)
 */
export async function revokeServerSession(sessionId) {
  if (!sessionId) return;

  const sql = getDatabase();
  if (sql) {
    try {
      await sql`DELETE FROM delta_sessions WHERE token = ${sessionId};`;
    } catch (err) {
      console.error('Database revokeServerSession error:', err.message);
      throw createDatabaseUnavailableError('Session revocation failed.');
    }
    return;
  }

  if (isHostedRuntime()) {
    return;
  }

  const map = readLocalSessions();
  if (map.delete(sessionId)) {
    writeLocalSessions(map);
  }
}

/**
 * Parse cookies from request header
 */
export function parseCookies(req) {
  const list = {};
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return list;

  cookieHeader.split(';').forEach((cookie) => {
    let [name, ...rest] = cookie.split('=');
    name = name?.trim();
    if (!name) return;
    const value = rest.join('=').trim();
    if (!value) return;
    list[name] = decodeURIComponent(value);
  });
  return list;
}

/**
 * Serialize httpOnly SameSite session cookie
 */
export function serializeSessionCookie(token, isSecure = false) {
  const flags = [
    `delta_session=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (isSecure) flags.push('Secure');
  return flags.join('; ');
}

/**
 * Serialize clearing of session cookie
 */
export function clearSessionCookie() {
  return 'delta_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0;';
}

/**
 * Extract authenticated user strictly from httpOnly session cookie and verify active delta_sessions row
 */
export async function getAuthenticatedUser(req) {
  const cookies = parseCookies(req);
  if (cookies.delta_session) {
    const user = verifySignedSessionToken(cookies.delta_session);
    if (user && user.sessionId) {
      const active = await isSessionActive(user.sessionId, user.userId);
      if (active) return user;
    }
  }

  return null;
}
