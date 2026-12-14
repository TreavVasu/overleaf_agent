import { createHmac } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { LocalNoSqlDb } from '@lossless.org/nosqldb'
import Redis from 'ioredis'
import { MongoClient } from 'mongodb'
import { ValkeyServer } from 'valkey-wasm'
import { loadDocuments, pendingDocuments } from './backup.mjs'

// Mongoose disables autoIndex. Establish the constraints used by the CE
// account, project and history writers on a fresh local database.
async function initializeCollections(uri) {
  const client = new MongoClient(uri)
  try {
    await client.connect()
    const db = client.db()
    const unique = { unique: true }
    await db.collection('users').createIndex({ email: 1 }, unique)
    await db.collection('users').createIndex(
      { 'emails.email': 1 },
      {
        ...unique,
        partialFilterExpression: { 'emails.email': { $exists: true } },
      }
    )
    for (const field of [
      'overleaf.history.id',
      'tokens.readOnly',
      'tokens.readAndWrite',
      'tokens.readAndWritePrefix',
    ]) {
      await db.collection('projects').createIndex(
        { [field]: 1 },
        {
          ...unique,
          partialFilterExpression: { [field]: { $exists: true } },
        }
      )
    }
    await db.collection('projects').createIndex({ owner_ref: 1 })
    await db.collection('docs').createIndex({ project_id: 1 })
    await db.collection('tags').createIndex({ user_id: 1, name: 1 }, unique)
    await db.collection('tokens').createIndex({ token: 1, use: 1 }, unique)
    await db
      .collection('tokens')
      .createIndex({ createdAt: 1 }, { expireAfterSeconds: 90 * 86400 })
    await db
      .collection('projectHistorySyncState')
      .createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
    await db.collection('projectHistoryChunks').createIndex(
      { projectId: 1, startVersion: 1 },
      {
        ...unique,
        partialFilterExpression: { state: { $in: ['active', 'closed'] } },
      }
    )
  } finally {
    await client.close()
  }
}

// One Lua call gives a consistent view of all keys, including pending edit
// lists and document versions. DUMP preserves binary values and data types.
// This intentionally trades scalability for simplicity on a single laptop.
const snapshot = `
  local rows = {}
  for _, key in ipairs(redis.call('KEYS', '*')) do
    local data = redis.call('DUMP', key)
    if data then
      table.insert(rows, {key, data, redis.call('PEXPIRETIME', key)})
    end
  end
  return rows
`

function openState(directory) {
  const filename = join(directory, 'state.sqlite')
  const db = new DatabaseSync(filename)
  chmodSync(filename, 0o600)
  db.exec(`
    CREATE TABLE IF NOT EXISTS instance (
      id INTEGER PRIMARY KEY CHECK(id = 1), secret BLOB NOT NULL
    );
    INSERT OR IGNORE INTO instance VALUES (1, randomblob(32));
    CREATE TABLE IF NOT EXISTS cache (
      key BLOB PRIMARY KEY, value BLOB NOT NULL, expires INTEGER NOT NULL
    ) WITHOUT ROWID;
  `)
  return db
}

export async function openStorage(directory, onEngineExit) {
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  directory = realpathSync(directory)
  // Keep the socket private and short enough for macOS even in a deep checkout.
  const socketDir = mkdtempSync(join(tmpdir(), 'overleaf-db-'))
  const documents = new LocalNoSqlDb({
    folderPath: join(directory, 'documents'),
    socketPath: join(socketDir, 'db.sock'),
    onEngineExit,
  })
  const cache = new ValkeyServer({ host: '127.0.0.1', port: 0 })
  let db, client
  async function close() {
    client?.disconnect()
    db?.close()
    await cache.stop()
    try {
      await documents.stop()
    } finally {
      rmSync(socketDir, { recursive: true, force: true })
    }
  }
  try {
    const { connectionUri } = await documents.start()
    const uri =
      connectionUri +
      '/sharelatex?directConnection=true&serverSelectionTimeoutMS=5000'
    // A restored backup leaves its documents here to import once.
    const pending = join(directory, pendingDocuments)
    if (existsSync(pending)) {
      const count = await loadDocuments(uri, pending)
      rmSync(pending)
      console.log(`Restored ${count} documents from the backup.`)
    }
    await initializeCollections(uri)
    db = openState(directory)
    const { secret } = db.prepare('SELECT secret FROM instance').get()
    await cache.start()
    client = new Redis(cache.port, cache.host, {
      retryStrategy: () => null,
      commandTimeout: 10000,
    })
    await client.ping()
    for (const { key, value, expires } of db
      .prepare('SELECT * FROM cache')
      .iterate()) {
      if (expires >= 0 && expires <= Date.now()) continue
      await client.restore(
        Buffer.from(key),
        Math.max(0, expires),
        Buffer.from(value),
        'ABSTTL'
      )
    }

    const insert = db.prepare('INSERT INTO cache VALUES (?, ?, ?)')
    let lastChange
    async function checkpoint() {
      const info = await client.info('persistence')
      const change = /rdb_changes_since_last_save:(\d+)/.exec(info)?.[1]
      if (change !== undefined && lastChange === change) return
      const rows = await client.evalBuffer(snapshot, 0)
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('DELETE FROM cache')
        for (const row of rows) insert.run(...row)
        db.exec('COMMIT')
        lastChange = change
      } catch (err) {
        db.exec('ROLLBACK')
        throw err
      }
    }

    return {
      uri,
      client,
      port: cache.port,
      checkpoint,
      // A consistent copy of the instance secret and the saved cache.
      async copyState(filename) {
        await checkpoint()
        db.prepare('VACUUM INTO ?').run(filename)
      },
      secret(name) {
        return createHmac('sha256', secret).update(name).digest('base64url')
      },
      async close() {
        try {
          await checkpoint()
        } finally {
          await close()
        }
      },
    }
  } catch (err) {
    await close()
    throw err
  }
}
