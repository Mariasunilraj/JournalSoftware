import { neon } from '@neondatabase/serverless';

let sqlClient = null;

export function isHostedRuntime() {
  return Boolean(
    process.env.VERCEL ||
    process.env.AWS_LAMBDA_FUNCTION_NAME ||
    process.env.NODE_ENV === 'production'
  );
}

export function createDatabaseUnavailableError(message = 'Database service temporarily unavailable.') {
  const err = new Error(message);
  err.code = 'DB_UNAVAILABLE';
  err.statusCode = 503;
  return err;
}

export function getDatabase(overrideUrl = null) {
  let connectionString =
    overrideUrl ||
    process.env.STORAGE_URL ||
    process.env.POSTGRES_URL ||
    process.env.DATABASE_URL ||
    process.env.STORAGE_DATABASE_URL ||
    process.env.NEON_DATABASE_URL;

  if (!connectionString) {
    const matchingKey = Object.keys(process.env).find(
      (k) =>
        (k.endsWith('_URL') || k.includes('POSTGRES') || k.includes('DATABASE')) &&
        typeof process.env[k] === 'string' &&
        process.env[k].startsWith('postgres')
    );
    if (matchingKey) {
      connectionString = process.env[matchingKey];
    }
  }

  if (!connectionString) {
    return null;
  }
  if (overrideUrl) {
    return neon(overrideUrl);
  }
  if (!sqlClient) {
    sqlClient = neon(connectionString);
  }
  return sqlClient;
}

/**
 * Schema migration helper. Run explicitly via `npm run db:migrate` (scripts/migrate.js)
 * using a privileged migration role — never invoked automatically during runtime web requests.
 */
export async function runMigrations(sql) {
  if (!sql) {
    throw new Error('Cannot run migrations: no Postgres connection string found.');
  }

  // 1. Sync records table
  await sql`
    CREATE TABLE IF NOT EXISTS delta_sync_records (
      user_id TEXT PRIMARY KEY,
      trades JSONB DEFAULT '[]'::jsonb,
      diary JSONB DEFAULT '[]'::jsonb,
      capital_logs JSONB DEFAULT '[]'::jsonb,
      settings JSONB DEFAULT '{}'::jsonb,
      updated_at BIGINT DEFAULT 0
    );
  `;

  // 2. Base users table
  await sql`
    CREATE TABLE IF NOT EXISTS delta_users (
      id TEXT PRIMARY KEY,
      username TEXT,
      email TEXT,
      name TEXT,
      password_hash TEXT,
      created_at BIGINT DEFAULT 0
    );
  `;

  // 3. Schema migration for delta_users
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS username TEXT;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS email TEXT;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS name TEXT;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS password_hash TEXT;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS created_at BIGINT DEFAULT 0;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS reset_otp TEXT;`;
  await sql`ALTER TABLE delta_users ADD COLUMN IF NOT EXISTS reset_otp_expires_at BIGINT DEFAULT 0;`;

  // 4. Strict uniqueness enforcement
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS delta_users_unique_username ON delta_users (LOWER(username)) WHERE username IS NOT NULL;`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS delta_users_unique_email ON delta_users (LOWER(email)) WHERE email IS NOT NULL;`;

  // 5. Sessions table
  await sql`
    CREATE TABLE IF NOT EXISTS delta_sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      created_at BIGINT DEFAULT 0,
      expires_at BIGINT DEFAULT 0
    );
  `;

  // 6. Persistent rate-limiting table
  await sql`
    CREATE TABLE IF NOT EXISTS delta_rate_limits (
      key TEXT PRIMARY KEY,
      count INT DEFAULT 0,
      reset_at BIGINT DEFAULT 0
    );
  `;

  // 7. Previous-version sync backup table for destructive sync recovery
  await sql`
    CREATE TABLE IF NOT EXISTS delta_sync_backups (
      user_id TEXT PRIMARY KEY,
      trades JSONB DEFAULT '[]'::jsonb,
      diary JSONB DEFAULT '[]'::jsonb,
      capital_logs JSONB DEFAULT '[]'::jsonb,
      settings JSONB DEFAULT '{}'::jsonb,
      updated_at BIGINT DEFAULT 0,
      backed_up_at BIGINT DEFAULT 0,
      reason TEXT DEFAULT ''
    );
  `;
}
