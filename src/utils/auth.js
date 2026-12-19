// Delta Journal - Server-Side Authentication & Session Manager
// All password hashing (bcrypt 12 rounds), session issuance, and rate limiting run server-side.

const SESSION_KEY = 'delta_active_session_v1';

/**
 * Initialize user store hook (client-side)
 */
export function initAuth() {
  // Legacy cleanup: remove old insecure browser stores and strip any persisted session token
  try {
    if (localStorage.getItem('delta_users_db_v1')) {
      localStorage.removeItem('delta_users_db_v1');
    }
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && 'token' in parsed) {
        const { token: _removed, ...cleanSession } = parsed;
        localStorage.setItem(SESSION_KEY, JSON.stringify(cleanSession));
      }
    }
  } catch (e) {}
}

/**
 * Get registered users stub (passwords are no longer stored client-side)
 */
export function getUsers() {
  return [];
}

/**
 * Get active session from browser storage
 */
export function getActiveSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const session = JSON.parse(raw);
    if (!session || !session.id) return null;
    return session;
  } catch (e) {
    return null;
  }
}

/**
 * Login user via server-side endpoint with rate limiting & timing-safe generic error
 * @param {string} identifier - username or email
 * @param {string} password - plain password
 * @returns {Promise<{ success: boolean, user?: object, error?: string, retryAfter?: number }>}
 */
export async function login(identifier, password) {
  const cleanId = (identifier || '').trim().toLowerCase();
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanId || !cleanPass) {
    return { success: false, error: 'Please enter both username/email and password.' };
  }
  if (cleanPass.length > 128) {
    return { success: false, error: 'Password must not exceed 128 characters.' };
  }

  try {
    const response = await fetch('/api/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include', // sends and receives httpOnly SameSite session cookie
      body: JSON.stringify({
        identifier: cleanId,
        password: cleanPass,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        success: false,
        error: data.error || 'Invalid username/email or password.',
        retryAfter: data.retryAfter,
      };
    }

    const session = {
      id: data.user.id,
      username: data.user.username,
      email: data.user.email,
      name: data.user.name,
      loginTime: new Date().toISOString(),
    };

    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {}

    return { success: true, user: session };
  } catch (err) {
    return {
      success: false,
      error: 'Unable to connect to authentication server. Please check your connection and try again.',
    };
  }
}

/**
 * Register a new individual user account via server-side endpoint with bcrypt 12-round hashing
 * @param {{ username: string, email?: string, name?: string, password: string }} param0
 * @returns {Promise<{ success: boolean, user?: object, error?: string, retryAfter?: number }>}
 */
export async function register({ username, email, name, password }) {
  const cleanUser = (username || '').trim().toLowerCase();
  const cleanEmail = (email || cleanUser).trim().toLowerCase();
  const cleanName = (name || '').trim() || cleanUser.split('@')[0] || 'Trader';
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanUser || cleanUser.length < 3) {
    return { success: false, error: 'Username must be at least 3 characters long.' };
  }
  if (!cleanPass || cleanPass.length < 10) {
    return { success: false, error: 'Password must be at least 10 characters long.' };
  }
  if (cleanPass.length > 128) {
    return { success: false, error: 'Password must not exceed 128 characters.' };
  }

  try {
    const response = await fetch('/api/auth/register', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({
        username: cleanUser,
        email: cleanEmail,
        name: cleanName,
        password: cleanPass,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        success: false,
        error: data.error || 'Registration failed. Please check your details and try again.',
        retryAfter: data.retryAfter,
      };
    }

    const session = {
      id: data.user.id,
      username: data.user.username,
      email: data.user.email,
      name: data.user.name,
      loginTime: new Date().toISOString(),
    };

    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch (e) {}

    return { success: true, user: session };
  } catch (err) {
    return {
      success: false,
      error: 'Unable to connect to authentication server. Please check your connection and try again.',
    };
  }
}

/**
 * Request a password reset OTP for an email/username (server sends OTP to registered email)
 * @param {string} identifier - username or email
 * @returns {Promise<{ success: boolean, error?: string, retryAfter?: number }>}
 */
export async function forgotPassword(identifier) {
  const cleanId = (identifier || '').trim();

  if (!cleanId) {
    return { success: false, error: 'Please enter your email or username.' };
  }

  try {
    const response = await fetch('/api/auth/forgot-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({ identifier: cleanId }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        success: false,
        error: data.error || 'Unable to process reset request. Please try again.',
        retryAfter: data.retryAfter,
      };
    }

    return { success: true, message: data.message };
  } catch (err) {
    return {
      success: false,
      error: 'Unable to connect to authentication server. Please check your connection and try again.',
    };
  }
}

/**
 * Reset password using a verified OTP
 * @param {string} identifier - username or email
 * @param {string} otp - 6-digit reset code
 * @param {string} password - new password
 * @returns {Promise<{ success: boolean, error?: string, retryAfter?: number }>}
 */
export async function resetPassword(identifier, otp, password) {
  const cleanId = (identifier || '').trim();
  const cleanOtp = String(otp || '').trim();
  const cleanPass = typeof password === 'string' ? password : '';

  if (!cleanId) {
    return { success: false, error: 'Please enter your email or username.' };
  }
  if (!cleanOtp || cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
    return { success: false, error: 'Please enter a valid 6-digit reset code.' };
  }
  if (!cleanPass || cleanPass.length < 10) {
    return { success: false, error: 'Password must be at least 10 characters long.' };
  }
  if (cleanPass.length > 128) {
    return { success: false, error: 'Password must not exceed 128 characters.' };
  }

  try {
    const response = await fetch('/api/auth/reset-password', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      body: JSON.stringify({
        identifier: cleanId,
        otp: cleanOtp,
        password: cleanPass,
      }),
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        success: false,
        error: data.error || 'Reset failed. Please check your code and try again.',
        retryAfter: data.retryAfter,
      };
    }

    return { success: true, message: data.message };
  } catch (err) {
    return {
      success: false,
      error: 'Unable to connect to authentication server. Please check your connection and try again.',
    };
  }
}

/**
 * Logout active user and invalidate server-side cookie
 */
export async function logout() {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'include',
    }).catch(() => {});
  } finally {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }
}

/**
 * Verify active session with server
 */
export async function verifySessionWithServer() {
  try {
    const response = await fetch('/api/auth/me', {
      credentials: 'include',
    });

    if (!response.ok) return null;
    const data = await response.json().catch(() => ({}));

    if (!data.authenticated || !data.user) {
      try {
        localStorage.removeItem(SESSION_KEY);
      } catch (e) {}
      return null;
    }

    return data.user;
  } catch (e) {
    // If offline, maintain local session
    return getActiveSession();
  }
}
