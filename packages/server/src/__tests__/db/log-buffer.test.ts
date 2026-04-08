import Database from 'better-sqlite3';
import { LogBuffer } from '../../db/log-buffer';
import type { ExecutionLogEntry } from '@job-scheduler/core';

function makeDb(): Database.Database {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE execution_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      execution_id TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      data TEXT
    )
  `);
  return db;
}

function makeEntry(overrides: Partial<ExecutionLogEntry> = {}): ExecutionLogEntry {
  return {
    executionId: 'exec-1',
    level: 'info',
    message: 'test message',
    timestamp: new Date().toISOString(),
    ...overrides,
  };
}

function countLogs(db: Database.Database): number {
  return (db.prepare('SELECT COUNT(*) as c FROM execution_logs').get() as { c: number }).c;
}

describe('LogBuffer', () => {
  let db: Database.Database;
  let buffer: LogBuffer;

  beforeEach(() => {
    db = makeDb();
    // Use large interval so timer doesn't auto-flush during tests
    buffer = new LogBuffer(db, 100_000, 50);
    buffer.start();
  });

  afterEach(() => {
    buffer.stop();
    db.close();
  });

  it('appends entries to the buffer without writing to db immediately', () => {
    buffer.append(makeEntry());
    buffer.append(makeEntry({ message: 'second' }));
    expect(buffer.pendingCount).toBe(2);
    expect(countLogs(db)).toBe(0);
  });

  it('flush writes buffered entries to the database', () => {
    buffer.append(makeEntry({ message: 'a' }));
    buffer.append(makeEntry({ message: 'b' }));
    buffer.flush();
    expect(countLogs(db)).toBe(2);
    expect(buffer.pendingCount).toBe(0);
  });

  it('auto-flushes when maxBatchSize is reached', () => {
    const smallBuffer = new LogBuffer(db, 100_000, 3);
    smallBuffer.start();

    smallBuffer.append(makeEntry({ message: '1' }));
    smallBuffer.append(makeEntry({ message: '2' }));
    expect(countLogs(db)).toBe(0);

    smallBuffer.append(makeEntry({ message: '3' })); // triggers auto-flush
    expect(countLogs(db)).toBe(3);
    expect(smallBuffer.pendingCount).toBe(0);

    smallBuffer.stop();
  });

  it('stop flushes remaining entries', () => {
    buffer.append(makeEntry({ message: 'remaining' }));
    expect(countLogs(db)).toBe(0);
    buffer.stop();
    expect(countLogs(db)).toBe(1);
  });

  it('buffer cap: pendingCount grows correctly', () => {
    for (let i = 0; i < 10; i++) {
      buffer.append(makeEntry({ message: `msg-${i}` }));
    }
    expect(buffer.pendingCount).toBe(10);
  });

  it('stores data as JSON string when entry has data field', () => {
    buffer.append(makeEntry({ data: { key: 'value' } }));
    buffer.flush();
    const row = db.prepare('SELECT data FROM execution_logs LIMIT 1').get() as { data: string };
    expect(JSON.parse(row.data)).toEqual({ key: 'value' });
  });

  it('stores null for data when entry has no data field', () => {
    buffer.append(makeEntry());
    buffer.flush();
    const row = db.prepare('SELECT data FROM execution_logs LIMIT 1').get() as { data: string | null };
    expect(row.data).toBeNull();
  });
});
