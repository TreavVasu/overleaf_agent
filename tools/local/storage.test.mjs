import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, realpathSync, rmSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { MongoClient, ObjectId } from 'mongodb'
import {
  LocalAccounts,
  loginEmail,
} from '../../services/web/app/src/Features/Authentication/LocalAccounts.mjs'
import { environments } from './environment.mjs'
import { openStorage } from './storage.mjs'

const bcrypt = createRequire(
  new URL('../../services/web/package.json', import.meta.url)
)('bcrypt')

function temporaryDirectory(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'overleaf-test-')))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

async function withStorage(path, run) {
  const storage = await openStorage(path)
  try {
    return await run(storage)
  } finally {
    await storage.close()
  }
}

test('SQLite logins have unique names, stable user IDs and cascading credentials', async t => {
  const file = join(temporaryDirectory(t), 'users.sqlite')
  const accounts = new LocalAccounts(file)
  const db = new DatabaseSync(file, { readOnly: true })
  t.after(() => {
    db.close()
    accounts.close()
  })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const user = { _id: new ObjectId(), email: loginEmail(' Writer_1 ') }
  assert.equal(user.email, 'writer_1@local.invalid')
  assert.equal(loginEmail('bad name'), null)
  assert.equal(loginEmail({}), null)
  assert.equal(loginEmail('USER@example.com'), 'user@example.com')
  const hash = await bcrypt.hash('test-password', 4)
  assert.throws(() => accounts.savePassword(user, 'test-password'), /bcrypt/)
  accounts.savePassword(user, hash)
  const original = db.prepare('SELECT id, username FROM users').get()
  assert.equal(original.username, 'writer_1')
  assert.match(original.id, /^[a-f0-9]{64}$/)
  assert.equal(
    db.prepare('SELECT user_id FROM credentials').get().user_id,
    original.id
  )
  assert.throws(
    () =>
      accounts.savePassword(
        { _id: new ObjectId(), email: user.email.toUpperCase() },
        hash
      ),
    /UNIQUE/
  )
  assert.equal(
    accounts.find({ email: user.email }).profile_id,
    String(user._id)
  )
  accounts.rename(user._id, loginEmail('new-name'))
  assert.equal(accounts.find({ email: user.email }), undefined)
  assert.equal(
    accounts.find({ email: loginEmail('new-name') }).password_hash,
    hash
  )
  assert.equal(db.prepare('SELECT id FROM users').get().id, original.id)
  accounts.remove(user._id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM credentials').get().n, 0)
  assert.equal(accounts.find({ _id: user._id }), undefined)
})

test('API keys are private to each login, encrypted and checked across restarts', async t => {
  const file = join(temporaryDirectory(t), 'users.sqlite')
  const secret = randomBytes(32).toString('base64url')
  const user = { _id: new ObjectId(), email: loginEmail('writer') }
  const other = { _id: new ObjectId(), email: loginEmail('reader') }
  const apiKey = randomUUID()
  const data = { provider: 'Test', sdk: 'OpenAI-compatible', apiKey }
  let accounts = new LocalAccounts(file, secret)
  t.after(() => accounts.close())
  const hash = await bcrypt.hash('example-password', 4)
  accounts.savePassword(user, hash)
  accounts.savePassword(other, hash)
  const id = accounts.apiKeys.add(user._id, data)
  const expired = accounts.apiKeys.add(user._id, {
    ...data,
    validThrough: '2000-01-01',
  })
  accounts.rename(user._id, loginEmail('renamed'))
  accounts.close()
  accounts = new LocalAccounts(file, secret)
  const keys = accounts.apiKeys
  assert.deepEqual(keys.list(other._id), [])
  assert.equal(keys.check(other._id, id), 'missing')
  assert.equal(keys.remove(other._id, id), false)
  assert.equal(keys.check(user._id, id), 'ready')
  assert.equal(keys.check(user._id, expired), 'expired')
  const saved = keys.list(user._id)
  assert.deepEqual(saved[0], {
    id,
    provider: data.provider,
    sdk: data.sdk,
    hint: apiKey.slice(-4),
    validThrough: null,
    expired: false,
  })
  assert.equal(saved[1].expired, true)
  const db = new DatabaseSync(file)
  t.after(() => db.close())
  const rows = db.prepare('SELECT ciphertext, iv FROM api_keys').all()
  assert.notDeepEqual(rows[0].iv, rows[1].iv)
  assert.notDeepEqual(rows[0].ciphertext, rows[1].ciphertext)
  assert.ok(!Buffer.from(rows[0].ciphertext).includes(apiKey))
  db.prepare('UPDATE api_keys SET valid_through = NULL WHERE id = ?').run(
    expired
  )
  assert.equal(keys.check(user._id, expired), 'unavailable')
  assert.equal(keys.remove(user._id, id), true)
  assert.equal(keys.check(user._id, id), 'missing')
  accounts.remove(user._id)
  assert.equal(db.prepare('SELECT count(*) AS n FROM api_keys').get().n, 0)
})

test('existing bcrypt logins migrate once, preserving profiles and newer credentials', async t => {
  const path = temporaryDirectory(t)
  const file = join(path, 'users.sqlite')
  const profile = {
    _id: new ObjectId(),
    email: 'existing@example.com',
    isAdmin: true,
  }
  const hash = await bcrypt.hash('original-secret', 4)
  await withStorage(path, async ({ uri }) => {
    const client = await MongoClient.connect(uri)
    const accounts = new LocalAccounts(file)
    try {
      const users = client.db().collection('users')
      await users.insertOne({ ...profile, hashedPassword: hash })
      await accounts.migrate(users)
      assert.deepEqual(await users.findOne({ _id: profile._id }), profile)
      // Resume an interrupted migration after the SQLite write.
      await users.updateOne(
        { _id: profile._id },
        { $set: { hashedPassword: hash } }
      )
      await accounts.migrate(users)
      await accounts.migrate(users)
      assert.deepEqual(await users.findOne({ _id: profile._id }), profile)
      const row = accounts.find({ email: profile.email })
      assert.equal(row.profile_id, String(profile._id))
      assert.equal(row.password_hash, hash)
      assert.ok(await bcrypt.compare('original-secret', row.password_hash))
      accounts.savePassword(profile, await bcrypt.hash('changed-secret', 4))
      await users.updateOne(
        { _id: profile._id },
        { $set: { hashedPassword: hash } }
      )
      await assert.rejects(
        accounts.migrate(users),
        /Conflicting local credentials/
      )
      assert.equal(
        (await users.findOne({ _id: profile._id })).hashedPassword,
        hash
      )
    } finally {
      await client.close()
      accounts.close()
    }
  })
  const reopened = new LocalAccounts(file)
  try {
    const row = reopened.find({ _id: profile._id })
    assert.ok(await bcrypt.compare('changed-secret', row.password_hash))
    assert.ok(!(await bcrypt.compare('original-secret', row.password_hash)))
  } finally {
    reopened.close()
  }
})

test('document transactions, unique constraints and BSON survive reopening', async t => {
  const path = temporaryDirectory(t)
  const user = {
    _id: new ObjectId(),
    email: 'local@example.com',
    createdAt: new Date(),
  }
  await withStorage(path, async ({ uri }) => {
    const client = await MongoClient.connect(uri)
    try {
      const users = client.db().collection('users')
      await users.insertOne(user)
      await assert.rejects(users.insertOne({ email: user.email }), {
        code: 11000,
      })
      await client.withSession(async session => {
        session.startTransaction()
        await users.deleteOne({ _id: user._id }, { session })
        await session.abortTransaction()
      })
      const chunks = client.db().collection('projectHistoryChunks')
      const chunk = { projectId: new ObjectId(), startVersion: 0 }
      await chunks.insertOne({ ...chunk, state: 'active' })
      await chunks.insertOne({ ...chunk, state: 'deleted' })
      await assert.rejects(chunks.insertOne({ ...chunk, state: 'closed' }), {
        code: 11000,
      })
    } finally {
      await client.close()
    }
  })
  await withStorage(path, async ({ uri }) => {
    const client = await MongoClient.connect(uri)
    try {
      assert.deepEqual(
        await client.db().collection('users').findOne({ _id: user._id }),
        user
      )
    } finally {
      await client.close()
    }
  })
})

test('live messaging and SQLite checkpoints preserve queued edits, expiry and keys', async t => {
  const path = temporaryDirectory(t)
  const binary = Buffer.from([0, 255, 11, 0])
  const deadline = Date.now() + 60000
  const savedSecret = await withStorage(
    path,
    async ({ client, secret, checkpoint }) => {
      const subscriber = client.duplicate()
      try {
        await subscriber.subscribe('edits')
        const message = once(subscriber, 'message', {
          signal: AbortSignal.timeout(5000),
        })
        await client.publish('edits', 'version 1')
        assert.deepEqual(await message, ['edits', 'version 1'])
      } finally {
        subscriber.disconnect()
      }
      await client.eval(
        "return redis.call('RPUSH', KEYS[1], ARGV[1])",
        1,
        'queue',
        binary
      )
      await client.set('session', 'user', 'PXAT', deadline)
      await client.set('deleted', 'value')
      await checkpoint()
      await client.del('deleted')
      await client.rpush('queue', 'next')
      await client.set('short-lived', 'expired', 'PX', 150)
      assert.notEqual(secret('web'), secret('session'))
      return secret('web')
    }
  )
  await delay(180)
  await withStorage(path, async ({ client, secret }) => {
    assert.equal(secret('web'), savedSecret)
    assert.deepEqual(await client.lrangeBuffer('queue', 0, -1), [
      binary,
      Buffer.from('next'),
    ])
    assert.equal(await client.get('session'), 'user')
    assert.equal(await client.call('PEXPIRETIME', 'session'), deadline)
    assert.equal(await client.exists('deleted', 'short-lived'), 0)
  })
})

test('services use private local paths and ignore deployment settings', t => {
  const path = temporaryDirectory(t)
  const storage = {
    uri: 'local-db',
    port: 12345,
    secret: name => 'key-' + name,
  }
  const original = process.env
  process.env = {
    ...original,
    MONGO_CONNECTION_STRING: 'external',
    REDIS_HOST: 'external',
    AWS_SECRET_ACCESS_KEY: 'external',
  }
  try {
    const env = environments(path, storage)
    for (const values of Object.values(env)) {
      assert.equal(values.LISTEN_ADDRESS, '127.0.0.1')
      assert.ok(!Object.values(values).includes('external'))
    }
    assert.equal(env.web.MONGO_CONNECTION_STRING, storage.uri)
    assert.equal(env.web.OVERLEAF_LOCAL_USERS_DB, join(path, 'users.sqlite'))
    assert.equal(
      env.web.OVERLEAF_LOCAL_API_KEY_SECRET,
      storage.secret('local-api-keys')
    )
    for (const [name, values] of Object.entries(env)) {
      if (name !== 'web')
        assert.equal(values.OVERLEAF_LOCAL_API_KEY_SECRET, undefined)
    }
    assert.equal(env.web.EMAIL_CONFIRMATION_DISABLED, 'true')
    assert.equal(env.clsi.OVERLEAF_LOCAL_USERS_DB, undefined)
    assert.equal(env.web.REDIS_PORT, storage.port)
    assert.equal(env['history-v1'].PERSISTOR_BACKEND, 'fs')
    assert.equal(
      JSON.parse(env['history-v1'].NODE_CONFIG).persistor.useSubdirectories,
      true
    )
    assert.equal(
      env['history-v1'].OVERLEAF_EDITOR_PROJECT_BLOBS_BUCKET,
      env.filestore.OVERLEAF_EDITOR_PROJECT_BLOBS_BUCKET
    )
    assert.equal(
      env['history-v1'].OVERLEAF_EDITOR_CHUNKS_BUCKET,
      join(path, 'history/chunks')
    )
    assert.equal(env.web.SESSION_SECRET, env['real-time'].SESSION_SECRET)
    assert.equal(env.clsi.SESSION_SECRET, undefined)
    assert.equal(env.clsi.MONGO_CONNECTION_STRING, undefined)
    assert.equal(env.clsi.CLSI_OUTPUT_PATH, join(path, 'output'))
  } finally {
    process.env = original
  }
})
