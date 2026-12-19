import bcrypt from 'bcryptjs';
import { findUserByIdentifier } from '../_userStore.js';
import { checkRateLimit, getClientIp } from '../_auth.js';

const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 128;

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientIp = getClientIp(req);

  const rateCheck = await checkRateLimit(`reset_${clientIp}`, 5, 15 * 60 * 1000);
  if (rateCheck.unavailable) {
    return res.status(503).json({
      error: 'Password reset service temporarily unavailable. Please try again shortly.',
      retryAfter: rateCheck.retryAfter,
    });
  }
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Too many reset attempts. Please try again in ${rateCheck.retryAfter} seconds.`,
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

    const identifier = (body.identifier || body.email || '').trim();
    const otp = String(body.otp || '').trim();
    const newPassword = typeof body.password === 'string' ? body.password : '';

    if (!identifier) {
      return res.status(400).json({ error: 'Please enter your email or username.' });
    }
    if (!otp || otp.length !== 6 || !/^\d{6}$/.test(otp)) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit reset code.' });
    }
    if (!newPassword || newPassword.length < PASSWORD_MIN_LENGTH) {
      return res.status(400).json({ error: `Password must be at least ${PASSWORD_MIN_LENGTH} characters long.` });
    }
    if (newPassword.length > PASSWORD_MAX_LENGTH) {
      return res.status(400).json({ error: `Password must not exceed ${PASSWORD_MAX_LENGTH} characters.` });
    }

    const user = await findUserByIdentifier(identifier);

    // Generic failure: never reveal whether an account exists or whether the OTP is valid.
    if (!user || !user.email) {
      return res.status(400).json({ error: 'Invalid reset code or account not found.' });
    }

    const sql = await import('../_db.js').then((m) => m.getDatabase());
    if (!sql) {
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }

    try {
      const rows = await sql`
        SELECT id, reset_otp, reset_otp_expires_at
        FROM delta_users
        WHERE id = ${user.id}
        LIMIT 1;
      `;
      if (!rows || rows.length === 0) {
        return res.status(400).json({ error: 'Invalid reset code or account not found.' });
      }

      const row = rows[0];
      const now = Date.now();

      if (!row.reset_otp || row.reset_otp !== otp) {
        return res.status(400).json({ error: 'Invalid or expired reset code.' });
      }

      if (!row.reset_otp_expires_at || now > Number(row.reset_otp_expires_at)) {
        return res.status(400).json({ error: 'Reset code has expired. Request a new one.' });
      }

      const passwordHash = await bcrypt.hash(newPassword, 12);

      await sql`
        UPDATE delta_users
        SET password_hash = ${passwordHash}, reset_otp = NULL, reset_otp_expires_at = 0
        WHERE id = ${user.id};
      `;
    } catch (err) {
      if (err.code === 'DB_UNAVAILABLE' || err.statusCode === 503) {
        throw err;
      }
      console.error('Database reset-password error:', err.message);
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Your password has been reset successfully. You can now sign in with your new password.',
    });
  } catch (error) {
    if (error.code === 'DB_UNAVAILABLE' || error.statusCode === 503) {
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }
    console.error('Server Reset Password Error:', error);
    return res.status(500).json({
      error: 'An unexpected error occurred while resetting your password.',
    });
  }
}
