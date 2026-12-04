import {
  clearSessionCookie,
  parseCookies,
  verifySignedSessionToken,
  revokeServerSession,
} from '../_auth.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    const cookies = parseCookies(req);
    if (cookies.delta_session) {
      const session = verifySignedSessionToken(cookies.delta_session);
      if (session?.sessionId) {
        await revokeServerSession(session.sessionId);
      }
    }
  } catch (err) {
    console.warn('Session revocation notice during logout:', err.message);
  }

  res.setHeader('Set-Cookie', clearSessionCookie());
  return res.status(200).json({ success: true, message: 'Logged out successfully.' });
}
