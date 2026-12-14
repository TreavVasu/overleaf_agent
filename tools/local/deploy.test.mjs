import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { once } from 'node:events'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { Binary, MongoClient, ObjectId } from 'mongodb'
import {
  backupConfig,
  backupNow,
  listBackups,
  pack,
  restoreBackup,
  storageClient,
  unpack,
} from './backup.mjs'
import { createFrontServer, findAsset } from './front.mjs'
import { openStorage } from './storage.mjs'

function temporaryDirectory(t) {
  const path = realpathSync(mkdtempSync(join(tmpdir(), 'overleaf-deploy-')))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

const key = 'a-test-backup-key-0123456789'

// An in-memory bucket that speaks the parts of the Cloud Storage JSON API
// the backup client uses.
function fakeBucket() {
  const objects = new Map()
  const calls = []
  async function fetch(url, init = {}) {
    const { pathname, searchParams } = new URL(url)
    const method = init.method || 'GET'
    calls.push({ method, pathname, headers: init.headers || {} })
    if (method === 'POST' && pathname === '/upload/storage/v1/b/bucket/o') {
      const name = searchParams.get('name')
      if (objects.has(name)) return new Response('exists', { status: 412 })
      const body = Buffer.from(await new Response(init.body).arrayBuffer())
      assert.equal(String(body.length), init.headers['content-length'])
      objects.set(name, body)
      return Response.json({ name })
    }
    if (method === 'GET' && pathname === '/storage/v1/b/bucket/o') {
      const prefix = searchParams.get('prefix')
      return Response.json({
        items: [...objects]
          .filter(([name]) => name.startsWith(prefix))
          .map(([name, body]) => ({
            name,
            size: String(body.length),
            updated: 'now',
          })),
      })
    }
    const match = /^\/storage\/v1\/b\/bucket\/o\/(.+)$/.exec(pathname)
    if (match) {
      const name = decodeURIComponent(match[1])
      if (method === 'DELETE') {
        objects.delete(name)
        return new Response(null, { status: 204 })
      }
      if (!objects.has(name)) return new Response('missing', { status: 404 })
      return new Response(objects.get(name))
    }
    return new Response('unexpected', { status: 400 })
  }
  return { objects, calls, fetch }
}

test('backup settings need a bucket and a strong key', () => {
  assert.equal(backupConfig({}), null)
  assert.throws(
    () =>
      backupConfig({ FIREBASE_STORAGE_BUCKET: 'my-app.firebasestorage.app' }),
    /OVERLEAF_BACKUP_KEY/
  )
  assert.throws(
    () =>
      backupConfig({
        FIREBASE_STORAGE_BUCKET: 'Bad Bucket',
        OVERLEAF_BACKUP_KEY: key,
      }),
    /bucket name/
  )
  const config = backupConfig({
    FIREBASE_STORAGE_BUCKET: 'gs://my-app.firebasestorage.app/',
    OVERLEAF_BACKUP_KEY: key,
    OVERLEAF_BACKUP_PREFIX: '/team/',
    OVERLEAF_BACKUP_KEEP: '3',
  })
  assert.equal(config.bucket, 'my-app.firebasestorage.app')
  assert.equal(config.folder, 'team/backups/')
  assert.equal(config.keep, 3)
  assert.equal(config.intervalMinutes, 15)
  assert.equal(config.restore, 'auto')
})

test('archives are encrypted, authenticated and only extract known paths', async t => {
  const dir = temporaryDirectory(t)
  const source = join(dir, 'source.txt')
  writeFileSync(source, 'secret resume text '.repeat(100))
  const empty = join(dir, 'empty')
  writeFileSync(empty, '')
  const file = join(dir, 'a.olbk')
  const digest = await pack(
    [
      { name: 'state.sqlite', file: source },
      { name: 'files/history/chunks/1', file: empty },
    ],
    key,
    file
  )
  assert.match(digest, /^[a-f0-9]{64}$/)
  assert.ok(!readFileSync(file).includes('secret resume'))

  const out = join(dir, 'out')
  mkdirSync(out)
  assert.deepEqual(await unpack(file, key, out), [
    'state.sqlite',
    'files/history/chunks/1',
  ])
  assert.equal(
    readFileSync(join(out, 'state.sqlite'), 'utf8'),
    readFileSync(source, 'utf8')
  )

  const wrong = join(dir, 'wrong')
  mkdirSync(wrong)
  await assert.rejects(
    unpack(file, 'another-key-0123456789', wrong),
    /decrypted/
  )

  const tampered = join(dir, 'tampered.olbk')
  const bytes = readFileSync(file)
  bytes[bytes.length - 20] ^= 1
  writeFileSync(tampered, bytes)
  const tamperOut = join(dir, 'tamper-out')
  mkdirSync(tamperOut)
  await assert.rejects(unpack(tampered, key, tamperOut))

  const evil = join(dir, 'evil.olbk')
  await pack([{ name: 'files/history/../../escape', file: source }], key, evil)
  const evilOut = join(dir, 'evil-out')
  mkdirSync(evilOut)
  await assert.rejects(unpack(evil, key, evilOut), /unexpected file/)
  assert.ok(!existsSync(join(dir, 'escape')))
})

test('a backup restores accounts, documents, history and the instance secret', async t => {
  const first = temporaryDirectory(t)
  const second = temporaryDirectory(t)
  const bucket = fakeBucket()
  const env = { STORAGE_EMULATOR_HOST: 'http://storage.test' }
  const client = storageClient('bucket', { env, fetch: bucket.fetch })
  const config = backupConfig({
    FIREBASE_STORAGE_BUCKET: 'bucket',
    OVERLEAF_BACKUP_KEY: key,
    OVERLEAF_BACKUP_KEEP: '1',
  })
  const projectId = new ObjectId()
  const when = new Date('2026-01-02T03:04:05.678Z')

  const storage = await openStorage(first)
  let secret, result
  try {
    secret = storage.secret('sessions')
    const mongo = new MongoClient(storage.uri)
    await mongo.connect()
    try {
      const docs = mongo.db().collection('docs')
      await docs.insertMany(
        Array.from({ length: 1200 }, (_, i) => ({
          project_id: projectId,
          lines: [`line ${i}`],
          when,
          data: new Binary(Buffer.from([0, 1, 2])),
        }))
      )
      await mongo
        .db()
        .collection('extra')
        .createIndex({ slug: 1 }, { unique: true })
    } finally {
      await mongo.close()
    }
    const users = new DatabaseSync(join(first, 'users.sqlite'))
    users.exec(
      "CREATE TABLE users (name TEXT); INSERT INTO users VALUES ('writer')"
    )
    users.close()
    mkdirSync(join(first, 'history/chunks/ab'), { recursive: true })
    writeFileSync(join(first, 'history/chunks/ab/cd'), 'chunk')
    mkdirSync(join(first, 'compiles/x'), { recursive: true })
    writeFileSync(join(first, 'compiles/x/output.log'), 'not backed up')

    result = await backupNow({ directory: first, storage, config, client })
    assert.equal(result.skipped, false)
    assert.ok(result.name.startsWith('overleaf/backups/'))
    const again = await backupNow({
      directory: first,
      storage,
      config,
      client,
      lastDigest: result.digest,
    })
    assert.equal(again.skipped, true)
    assert.equal(bucket.objects.size, 1)
    assert.deepEqual(readdirSync(join(first, '.backup')), [])
  } finally {
    await storage.close()
  }

  await assert.rejects(
    restoreBackup({ directory: first, config, client }),
    /already has data/
  )
  assert.equal(
    await restoreBackup({ directory: second, config, client }),
    result.name
  )
  assert.ok(!existsSync(join(second, 'compiles')))
  assert.equal(
    readFileSync(join(second, 'history/chunks/ab/cd'), 'utf8'),
    'chunk'
  )
  const users = new DatabaseSync(join(second, 'users.sqlite'), {
    readOnly: true,
  })
  assert.equal(users.prepare('SELECT name FROM users').get().name, 'writer')
  users.close()

  const restored = await openStorage(second)
  try {
    assert.equal(restored.secret('sessions'), secret)
    const mongo = new MongoClient(restored.uri)
    await mongo.connect()
    try {
      const docs = mongo.db().collection('docs')
      assert.equal(await docs.countDocuments({ project_id: projectId }), 1200)
      const doc = await docs.findOne({ lines: ['line 7'] })
      assert.equal(doc.when.toISOString(), when.toISOString())
      assert.deepEqual([...doc.data.buffer], [0, 1, 2])
      const indexes = await mongo.db().collection('extra').indexes()
      assert.ok(indexes.some(index => index.key.slug === 1 && index.unique))
      // The users collection still gets its unique email index.
      const userIndexes = await mongo.db().collection('users').indexes()
      assert.ok(userIndexes.some(index => index.key.email === 1))
    } finally {
      await mongo.close()
    }

    // A changed instance uploads a new backup and keeps only the newest.
    await new Promise(resolve => setTimeout(resolve, 5))
    writeFileSync(join(second, 'history/chunks/ab/ef'), 'more')
    const next = await backupNow({
      directory: second,
      storage: restored,
      config,
      client,
    })
    assert.equal(next.skipped, false)
    assert.deepEqual(
      (await listBackups(config, client)).map(item => item.name),
      [next.name]
    )
  } finally {
    await restored.close()
  }
})

test('a service account key signs in to Cloud Storage', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  })
  const dir = mkdtempSync(join(tmpdir(), 'overleaf-sa-'))
  try {
    const path = join(dir, 'key.json')
    writeFileSync(
      path,
      JSON.stringify({
        client_email: 'backup@example.iam.gserviceaccount.com',
        private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
        token_uri: 'https://oauth2.test/token',
      })
    )
    let tokenRequests = 0
    const authorizations = []
    async function fetch(url, init = {}) {
      if (url === 'https://oauth2.test/token') {
        tokenRequests++
        const assertion = new URLSearchParams(String(init.body)).get(
          'assertion'
        )
        const [head, claims, signature] = assertion.split('.')
        assert.ok(
          verify(
            'sha256',
            Buffer.from(head + '.' + claims),
            publicKey,
            Buffer.from(signature, 'base64url')
          )
        )
        const body = JSON.parse(Buffer.from(claims, 'base64url'))
        assert.equal(
          body.scope,
          'https://www.googleapis.com/auth/devstorage.read_write'
        )
        return Response.json({ access_token: 'token-1', expires_in: 3600 })
      }
      authorizations.push(init.headers.authorization)
      return Response.json({ items: [] })
    }
    const client = storageClient('bucket', {
      env: { GOOGLE_APPLICATION_CREDENTIALS: path },
      fetch,
    })
    await client.list('x/')
    await client.list('x/')
    assert.equal(tokenRequests, 1)
    assert.deepEqual(authorizations, ['Bearer token-1', 'Bearer token-1'])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

async function listen(server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server.address().port
}

test('the front server serves built files and proxies the rest', async t => {
  const publicDir = temporaryDirectory(t)
  mkdirSync(join(publicDir, 'js'))
  writeFileSync(join(publicDir, 'js/main.js'), 'console.log(1)')
  writeFileSync(join(publicDir, 'js/main.js.gz'), gzipSync('console.log(1)'))
  writeFileSync(join(publicDir, 'manifest.json'), '{"entrypoints":{}}')
  writeFileSync(join(publicDir, '.secret'), 'hidden')

  const seen = []
  const web = createServer((req, res) => {
    seen.push(['web', req.method, req.url, req.headers['x-forwarded-proto']])
    req.resume()
    res.end('from web')
  })
  const realTime = createServer((req, res) => {
    seen.push(['real-time', req.method, req.url])
    res.end('from real-time')
  })
  realTime.on('upgrade', (req, socket) => {
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'
    )
    socket.on('data', data => socket.write('echo:' + data))
    socket.on('end', () => socket.destroy())
  })
  const front = createFrontServer({
    publicDir,
    webPort: await listen(web),
    realTimePort: await listen(realTime),
  })
  const port = await listen(front)
  t.after(() => {
    for (const server of [front, web, realTime]) {
      server.closeAllConnections()
      server.close()
    }
  })
  const base = `http://127.0.0.1:${port}`

  const js = await fetch(base + '/js/main.js')
  assert.equal(js.headers.get('content-encoding'), 'gzip')
  assert.equal(js.headers.get('content-type'), 'text/javascript; charset=utf-8')
  assert.equal(await js.text(), 'console.log(1)')
  const cached = await fetch(base + '/js/main.js', {
    headers: { 'if-none-match': js.headers.get('etag') },
  })
  assert.equal(cached.status, 304)
  assert.deepEqual(await (await fetch(base + '/manifest.json')).json(), {
    entrypoints: {},
  })

  assert.equal(await (await fetch(base + '/.secret')).text(), 'from web')
  assert.equal(
    await (await fetch(base + '/js/%2e%2e/%2e%2e/etc/passwd')).text(),
    'from web'
  )
  assert.equal(
    await (
      await fetch(base + '/project', {
        method: 'POST',
        body: 'x',
        headers: { 'x-forwarded-proto': 'https' },
      })
    ).text(),
    'from web'
  )
  assert.equal(
    await (await fetch(base + '/socket.io/1/?t=1')).text(),
    'from real-time'
  )
  assert.deepEqual(seen.at(-2), ['web', 'POST', '/project', 'https'])

  const socket = connect(port, '127.0.0.1')
  await once(socket, 'connect')
  socket.write(
    'GET /socket.io/1/websocket HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'
  )
  let received = ''
  socket.on('data', data => {
    received += data
    if (received.includes('\r\n\r\n') && !received.includes('echo'))
      socket.write('ping')
  })
  while (!received.includes('echo:ping')) await once(socket, 'data')
  assert.match(received, /^HTTP\/1.1 101/)
  socket.destroy()

  assert.equal(await findAsset(publicDir, '/'), null)
  assert.equal(await findAsset(publicDir, '/%E0%A4%A'), null)
})
