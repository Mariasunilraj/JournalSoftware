import { getAuthenticatedUser } from '../_auth.js';

export default async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    const user = await getAuthenticatedUser(req);
    if (!user) {
      return res.status(200).json({ authenticated: false, user: null });
    }

    return res.status(200).json({
      authenticated: true,
      user: {
        id: user.userId,
        username: user.username,
        email: user.email,
        name: user.name,
      },
    });
  } catch (error) {
    console.error('Auth verification error:', error);
    return res.status(500).json({ authenticated: false, user: null, error: 'Failed to verify session.' });
  }
}
