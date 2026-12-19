import fs from 'node:fs';
import path from 'node:path';
import { getDatabase, isHostedRuntime, createDatabaseUnavailableError } from './_db.js';

const LOCAL_VAULT_PATH = path.resolve(process.cwd(), '.storage', 'server_users_vault.json');

let inMemoryVault = [];

function getLocalVault() {
  try {
    if (fs.existsSync(LOCAL_VAULT_PATH)) {
      const data = JSON.parse(fs.readFileSync(LOCAL_VAULT_PATH, 'utf-8'));
      if (Array.isArray(data) && data.length > 0) {
        const map = new Map();
        for (const u of data) map.set(u.id, u);
        for (const u of inMemoryVault) map.set(u.id, u);
        inMemoryVault = Array.from(map.values());
        return inMemoryVault;
      }
    }
  } catch (e) {}
  return inMemoryVault;
}

function saveLocalVault(users) {
  try {
    inMemoryVault = users;
    const dir = path.dirname(LOCAL_VAULT_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(LOCAL_VAULT_PATH, JSON.stringify(users, null, 2), 'utf-8');
  } catch (e) {
    console.warn('saveLocalVault filesystem notice:', e.message);
  }
}

/**
 * Finds user by exact case-insensitive username or email match.
 * Fails closed with 503 if the database is configured and fails (or missing in production).
 */
export async function findUserByIdentifier(identifier) {
  if (!identifier) return null;
  const clean = String(identifier).trim().toLowerCase();

  const sql = getDatabase();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, username, email, name, password_hash, created_at
        FROM delta_users
        WHERE LOWER(username) = ${clean}
           OR LOWER(email) = ${clean}
        LIMIT 1;
      `;
      return rows && rows.length > 0 ? rows[0] : null;
    } catch (err) {
      console.error('Database findUserByIdentifier error (failing closed):', err.message);
      throw createDatabaseUnavailableError('Authentication service temporarily unavailable.');
    }
  }

  if (isHostedRuntime()) {
    throw createDatabaseUnavailableError('Database is not configured.');
  }

  // Non-production local dev fallback (.storage only, never /tmp)
  const vault = getLocalVault();
  return (
    vault.find(
      (u) =>
        (u.username && u.username.toLowerCase() === clean) ||
        (u.email && u.email.toLowerCase() === clean)
    ) || null
  );
}

export async function findUserById(userId) {
  if (!userId) return null;
  const cleanId = String(userId).trim();

  const sql = getDatabase();
  if (sql) {
    try {
      const rows = await sql`
        SELECT id, username, email, name, created_at
        FROM delta_users
        WHERE id = ${cleanId}
        LIMIT 1;
      `;
      return rows && rows.length > 0 ? rows[0] : null;
    } catch (err) {
      console.error('Database findUserById error (failing closed):', err.message);
      throw createDatabaseUnavailableError('Authentication service temporarily unavailable.');
    }
  }

  if (isHostedRuntime()) {
    throw createDatabaseUnavailableError('Database is not configured.');
  }

  const vault = getLocalVault();
  const u = vault.find((v) => v.id === cleanId);
  if (!u) return null;
  return { id: u.id, username: u.username, email: u.email, name: u.name, created_at: u.created_at };
}

/**
 * Creates a new user record enforced by database unique indexes on LOWER(username) and LOWER(email).
 * Fails closed with 503 if the database is configured and fails (never writes ephemeral /tmp accounts).
 */
export async function createUser({ id, username, email, name, passwordHash }) {
  const cleanUsername = username.trim().toLowerCase();
  const cleanEmail = email.trim().toLowerCase();

  const userRecord = {
    id: id || `usr_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`,
    username: cleanUsername,
    email: cleanEmail,
    name: name.trim(),
    password_hash: passwordHash,
    created_at: Date.now(),
  };

  const sql = getDatabase();
  if (sql) {
    try {
      await sql`
        INSERT INTO delta_users (id, username, email, name, password_hash, created_at)
        VALUES (${userRecord.id}, ${userRecord.username}, ${userRecord.email}, ${userRecord.name}, ${userRecord.password_hash}, ${userRecord.created_at});
      `;
      return userRecord;
    } catch (err) {
      if (err.code === '23505' || err.message?.includes('duplicate key') || err.message?.includes('unique constraint')) {
        const constraint = String(err.constraint || err.message || '').toLowerCase();
        const isEmailConflict = constraint.includes('email');
        const dupErr = new Error(
          isEmailConflict
            ? `The email "${cleanEmail}" is already registered to an existing account. Please sign in.`
            : `The username "${cleanUsername}" is already taken. Please choose a different username or sign in.`
        );
        dupErr.code = 'DUPLICATE_USER';
        dupErr.field = isEmailConflict ? 'email' : 'username';
        throw dupErr;
      }
      console.error('Database createUser error (failing closed):', err.message);
      throw createDatabaseUnavailableError('Registration service temporarily unavailable. Please try again shortly.');
    }
  }

  if (isHostedRuntime()) {
    throw createDatabaseUnavailableError('Database is not configured.');
  }

  // Non-production local dev fallback (.storage only, never /tmp)
  const vault = getLocalVault();
  const duplicateUsername = vault.find((u) => u.username && u.username.toLowerCase() === cleanUsername);
  if (duplicateUsername) {
    const dupErr = new Error(`The username "${cleanUsername}" is already taken. Please choose a different username or sign in.`);
    dupErr.code = 'DUPLICATE_USER';
    dupErr.field = 'username';
    throw dupErr;
  }

  const duplicateEmail = vault.find((u) => u.email && u.email.toLowerCase() === cleanEmail);
  if (duplicateEmail) {
    const dupErr = new Error(`The email "${cleanEmail}" is already registered to an existing account. Please sign in.`);
    dupErr.code = 'DUPLICATE_USER';
    dupErr.field = 'email';
    throw dupErr;
  }

  vault.push(userRecord);
  saveLocalVault(vault);
  return userRecord;
}
