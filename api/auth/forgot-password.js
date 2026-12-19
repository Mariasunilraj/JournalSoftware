import { findUserByIdentifier } from '../_userStore.js';
import { checkRateLimit, getClientIp } from '../_auth.js';

const OTP_TTL_MS = 10 * 60 * 1000; // OTP expires in 10 minutes
const OTP_LENGTH = 6;

function generateOtp() {
  let otp = '';
  for (let i = 0; i < OTP_LENGTH; i += 1) {
    otp += String(Math.floor(Math.random() * 10));
  }
  return otp;
}

let transporter = null;
async function getMailTransport() {
  if (transporter) return transporter;
  const { createTransport } = await import('nodemailer');
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (host && user && pass) {
    transporter = createTransport({ host, port, secure: port === 465, auth: { user, pass } });
  } else {
    // No SMTP configured: dev/test fallback that logs the OTP instead of sending.
    transporter = {
      sendMail: async (mail) => {
        console.log('[DEV MAIL] No SMTP configured. OTP email would be sent to:', mail.to);
        console.log('[DEV MAIL] Subject:', mail.subject);
        console.log('[DEV MAIL] Body:', mail.text);
        return { messageId: 'dev-local' };
      },
    };
  }
  return transporter;
}

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const clientIp = getClientIp(req);

  const rateCheck = await checkRateLimit(`forgot_${clientIp}`, 5, 15 * 60 * 1000);
  if (rateCheck.unavailable) {
    return res.status(503).json({
      error: 'Password reset service temporarily unavailable. Please try again shortly.',
      retryAfter: rateCheck.retryAfter,
    });
  }
  if (!rateCheck.allowed) {
    return res.status(429).json({
      error: `Too many reset requests. Please try again in ${rateCheck.retryAfter} seconds.`,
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
    if (!identifier) {
      return res.status(400).json({ error: 'Please enter your email or username.' });
    }

    const user = await findUserByIdentifier(identifier);

    // Generic success: never reveal whether an email/username is registered.
    if (!user || !user.email) {
      return res.status(200).json({
        success: true,
        message: 'If an account exists with that email, a reset code has been sent.',
      });
    }

    const otp = generateOtp();
    const expiresAt = Date.now() + OTP_TTL_MS;

    const sql = await import('../_db.js').then((m) => m.getDatabase());
    if (!sql) {
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }

    try {
      await sql`
        UPDATE delta_users
        SET reset_otp = ${otp}, reset_otp_expires_at = ${expiresAt}
        WHERE id = ${user.id};
      `;
    } catch (err) {
      console.error('Database forgot-password OTP store error:', err.message);
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }

    try {
      const mail = getMailTransport();
      await mail.sendMail({
        from: process.env.SMTP_FROM || 'Delta Journal <no-reply@deltajournal.app>',
        to: user.email,
        subject: 'Your Delta Journal password reset code',
        text: `Hello ${user.name || user.username},

You requested a password reset for your Delta Journal trading account.

Your one-time reset code is: ${otp}

This code expires in 10 minutes. If you did not request this, you can safely ignore this email.

Stay safe,
The Delta Journal Team`,
        html: `
          <div style="font-family:sans-serif;background:#090909;color:#fff;padding:24px;border-radius:12px">
            <h2 style="color:#10b981">Password Reset Code</h2>
            <p>Hello <b>${user.name || user.username}</b>,</p>
            <p>You requested a password reset for your Delta Journal trading account.</p>
            <p style="font-size:24px;letter-spacing:4px;background:#111;border:1px solid #334155;padding:16px;text-align:center;border-radius:8px;color:#fff">${otp}</p>
            <p>This code expires in <b>10 minutes</b>. If you did not request this, you can safely ignore this email.</p>
            <p style="font-size:12px;color:#9ca3af">Stay safe,<br>The Delta Journal Team</p>
          </div>
        `,
      });
    } catch (mailErr) {
      console.error('Forgot password email send error:', mailErr.message);
      return res.status(503).json({
        error: 'Unable to send reset email. Please try again shortly.',
      });
    }

    return res.status(200).json({
      success: true,
      message: 'If an account exists with that email, a reset code has been sent.',
    });
  } catch (error) {
    if (error.code === 'DB_UNAVAILABLE' || error.statusCode === 503) {
      return res.status(503).json({
        error: 'Password reset service temporarily unavailable. Please try again shortly.',
      });
    }
    console.error('Server Forgot Password Error:', error);
    return res.status(500).json({
      error: 'An unexpected error occurred during password reset request.',
    });
  }
}
