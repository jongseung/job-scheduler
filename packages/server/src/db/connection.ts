import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';

let db: Database.Database | null = null;

export function getDatabase(dbPath?: string): Database.Database {
  if (db) return db;

  const resolvedPath = dbPath || path.join(process.cwd(), 'data', 'scheduler.sqlite');
  const dir = path.dirname(resolvedPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  db = new Database(resolvedPath);

  // Enable WAL mode for better concurrent read performance
  db.pragma('journal_mode = WAL');
  // Synchronous NORMAL for better write performance with WAL
  db.pragma('synchronous = NORMAL');
  // Enable foreign keys
  db.pragma('foreign_keys = ON');

  return db;
}

export function runMigrations(database: Database.Database): void {
  const migrationsDir = path.join(__dirname, '..', '..', 'migrations');
  if (!fs.existsSync(migrationsDir)) return;

  // Create migrations tracking table
  database.exec(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  const applied = new Set(
    database.prepare('SELECT name FROM _migrations').all().map((r) => (r as { name: string }).name),
  );

  const files = fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) continue;

    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf-8');
    database.exec(sql);
    database.prepare('INSERT INTO _migrations (name) VALUES (?)').run(file);
  }
}

export function checkIntegrity(database: Database.Database): boolean {
  const result = database.pragma('integrity_check') as Array<{ integrity_check: string }>;
  return result.length === 1 && result[0].integrity_check === 'ok';
}

export function walCheckpoint(database: Database.Database): void {
  database.pragma('wal_checkpoint(TRUNCATE)');
}

export function closeDatabase(): void {
  if (db) {
    walCheckpoint(db);
    db.close();
    db = null;
  }
}
