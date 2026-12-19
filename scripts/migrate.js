/**
 * Explicit database schema migration runner.
 * Run with a privileged migration role (e.g. MIGRATION_DATABASE_URL / DIRECT_URL)
 * before deploy, leaving runtime DATABASE_URL with least-privilege DML permissions.
 */
import { getDatabase, runMigrations } from '../api/_db.js';

const migrationUrl =
  process.env.MIGRATION_DATABASE_URL ||
  process.env.DIRECT_URL ||
  null;

const sql = getDatabase(migrationUrl);

if (!sql) {
  console.error('Migration failed: set MIGRATION_DATABASE_URL, DIRECT_URL, or DATABASE_URL.');
  process.exit(1);
}

try {
  await runMigrations(sql);
  console.log('Database migrations completed successfully.');
} catch (err) {
  console.error('Database migration failed:', err);
  process.exit(1);
}
