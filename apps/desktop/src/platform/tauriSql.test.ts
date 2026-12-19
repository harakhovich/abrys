import type { SqlDriver, SqlValue } from '@abrys/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const execute = vi.fn(async (_sql: string, _params?: SqlValue[]) => ({ rowsAffected: 1, lastInsertId: 7 }));
const select = vi.fn(async <T,>(_sql: string, _params?: SqlValue[]) => [] as T);
const get = vi.fn(() => ({ execute, select }));

vi.mock('@tauri-apps/plugin-sql', () => ({
  default: {
    get: () => get(),
  },
}));

describe('tauriSqlDriver', () => {
  afterEach(() => vi.useRealTimers());
  beforeEach(() => {
    execute.mockReset();
    select.mockReset();
    get.mockClear();
    execute.mockResolvedValue({ rowsAffected: 1, lastInsertId: 7 });
    select.mockResolvedValue([]);
  });

  it('passes sql and parameters through to the plugin', async () => {
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql('sqlite:abrys.db');
    await db.execute('UPDATE settings SET value_json = $2 WHERE key = $1', ['ui.theme', '"dark"']);
    await db.select('SELECT * FROM chats WHERE id = $1', ['chat-1']);
    expect(get).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenCalledWith('UPDATE settings SET value_json = $2 WHERE key = $1', ['ui.theme', '"dark"']);
    expect(select).toHaveBeenCalledWith('SELECT * FROM chats WHERE id = $1', ['chat-1']);
  });

  it('keeps unrelated reads and writes outside a transaction that rolls back', async () => {
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const paused = new Promise<void>((resolve) => { release = resolve; });
    const failure = new Error('thread insert failed');

    const transaction = db.transaction(async (tx) => {
      await tx.execute('INSERT INTO chats VALUES ($1)', ['chat-1']);
      entered();
      await paused;
      await tx.select('SELECT * FROM chats');
      throw failure;
    });
    const rejected = expect(transaction).rejects.toBe(failure);
    await started;
    const read = db.select('SELECT * FROM projects');
    const write = db.execute('UPDATE settings SET value_json = $1', ['true']);
    expect(select).not.toHaveBeenCalled();
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN IMMEDIATE', 'INSERT INTO chats VALUES ($1)']);

    release();
    await rejected;
    await Promise.all([read, write]);
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN IMMEDIATE', 'INSERT INTO chats VALUES ($1)', 'ROLLBACK', 'UPDATE settings SET value_json = $1',
    ]);
    expect(select.mock.calls.map(([sql]) => sql)).toEqual(['SELECT * FROM chats', 'SELECT * FROM projects']);
    expect(select.mock.invocationCallOrder[1]).toBeGreaterThan(execute.mock.invocationCallOrder[2]!);
  });

  it('serializes chat transactions and allows reads and nested work through their callback', async () => {
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    const create = (id: string) => db.transaction(async (tx) => {
      await tx.execute('INSERT INTO chats VALUES ($1)', [id]);
      await tx.transaction(async (nested) => {
        await nested.execute('INSERT INTO threads VALUES ($1)', [id]);
        await nested.select('SELECT * FROM threads WHERE chat_id = $1', [id]);
      });
      return id;
    });
    await expect(Promise.all([create('chat-1'), create('chat-2')])).resolves.toEqual(['chat-1', 'chat-2']);
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN IMMEDIATE', 'INSERT INTO chats VALUES ($1)', 'INSERT INTO threads VALUES ($1)', 'COMMIT',
      'BEGIN IMMEDIATE', 'INSERT INTO chats VALUES ($1)', 'INSERT INTO threads VALUES ($1)', 'COMMIT',
    ]);
    expect(select).toHaveBeenCalledTimes(2);
  });

  it('preserves the original error when rollback also fails and lets the queue recover', async () => {
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    const failure = new Error('connection lost');
    execute.mockImplementation(async (sql) => {
      if (sql === 'ROLLBACK') throw new Error('no transaction is active');
      return { rowsAffected: 1, lastInsertId: 7 };
    });
    await expect(db.transaction(async () => { throw failure; })).rejects.toBe(failure);
    await expect(db.select('SELECT 1')).resolves.toEqual([]);
  });

  it.each(['select', 'execute', 'transaction'] as const)('breaks a reentrant outer-driver %s wait and does not execute it after rollback', async (method) => {
    vi.useFakeTimers();
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    let failure: Error | undefined;
    const transaction = db.transaction(async (tx) => {
      await tx.execute('INSERT INTO chats VALUES ($1)', ['rolled-back']);
      if (method === 'select') await db.select('SELECT forbidden');
      else if (method === 'execute') await db.execute('UPDATE forbidden');
      else await db.transaction(async (nested) => { await nested.execute('INSERT forbidden'); });
    }).catch((error: Error) => { failure = error; });
    await vi.advanceTimersByTimeAsync(30_001);
    expect(failure?.name).toBe('TransactionTimeoutError');
    expect(failure?.message).toContain('tx');
    await transaction;
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN IMMEDIATE', 'INSERT INTO chats VALUES ($1)', 'ROLLBACK']);
    expect(select).not.toHaveBeenCalled();
    await expect(db.select('SELECT recovered')).resolves.toEqual([]);
    expect(select.mock.calls.map(([sql]) => sql)).toEqual(['SELECT recovered']);
    await expect(db.transaction(async (tx) => { await tx.execute('INSERT recovered'); })).resolves.toBeUndefined();
  });

  it('rejects late work through a timed-out transaction handle', async () => {
    vi.useFakeTimers();
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    let resume!: () => void;
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    let lateError: Error | undefined;
    let failure: Error | undefined;
    const transaction = db.transaction(async (tx) => {
      await paused;
      try { await tx.execute('INSERT late'); }
      catch (error) { lateError = error as Error; }
    }).catch((error: Error) => { failure = error; });
    await vi.advanceTimersByTimeAsync(30_001);
    expect(failure?.name).toBe('TransactionTimeoutError');
    await transaction;
    resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(lateError?.name).toBe('TransactionClosedError');
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN IMMEDIATE', 'ROLLBACK']);
    await expect(db.select('SELECT recovered')).resolves.toEqual([]);
  });

  it('expires borrowed handles after commit, including while another transaction is active', async () => {
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    let previous!: SqlDriver;
    await db.transaction(async (tx) => { previous = tx; });
    await db.transaction(async (tx) => {
      await expect(previous.execute('UPDATE late')).rejects.toMatchObject({ name: 'TransactionClosedError' });
      await expect(previous.select('SELECT late')).rejects.toMatchObject({ name: 'TransactionClosedError' });
      await expect(previous.transaction(async () => {})).rejects.toMatchObject({ name: 'TransactionClosedError' });
      await tx.execute('INSERT current');
    });
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN IMMEDIATE', 'COMMIT', 'BEGIN IMMEDIATE', 'INSERT current', 'COMMIT']);
  });

  it('cancels requests queued during an expired callback and resumes fresh work after rollback', async () => {
    vi.useFakeTimers();
    const { openTauriSql } = await import('./tauriSql');
    const db = await openTauriSql();
    let started!: () => void;
    let resume!: () => void;
    const entered = new Promise<void>((resolve) => { started = resolve; });
    const paused = new Promise<void>((resolve) => { resume = resolve; });
    const transaction = db.transaction(async () => { started(); await paused; });
    const failed = expect(transaction).rejects.toMatchObject({ name: 'TransactionTimeoutError' });
    await entered;
    const read = expect(db.select('SELECT abandoned')).rejects.toMatchObject({ name: 'TransactionTimeoutError' });
    const write = expect(db.execute('UPDATE abandoned')).rejects.toMatchObject({ name: 'TransactionTimeoutError' });
    await vi.advanceTimersByTimeAsync(30_001);
    await Promise.all([failed, read, write]);
    resume();
    await vi.advanceTimersByTimeAsync(0);
    expect(execute.mock.calls.map(([sql]) => sql)).toEqual(['BEGIN IMMEDIATE', 'ROLLBACK']);
    expect(select).not.toHaveBeenCalled();
    await expect(db.select('SELECT recovered')).resolves.toEqual([]);
    await expect(db.execute('UPDATE recovered')).resolves.toMatchObject({ rowsAffected: 1 });
  });
});
