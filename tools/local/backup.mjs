// Encrypted backups of the local data directory to Firebase Storage, which is
// a Google Cloud Storage bucket. A backup holds every account, project and
// history file, so a fresh server can restore everything on its first start.
//
// The archive is a gzip stream of named files, encrypted with AES-256-GCM
// under a key derived from OVERLEAF_BACKUP_KEY. It must be encrypted: it
// includes state.sqlite, the secret that decrypts the saved API keys.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomUUID,
  scrypt,
  sign,
} from 'node:crypto'
import { once } from 'node:events'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  stat,
} from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGunzip, createGzip } from 'node:zlib'
import { BSON, MongoClient } from 'mongodb'

const { EJSON } = BSON
const magic = Buffer.from('OLBK1\n')
const headerLength = magic.length + 16 + 12
const tagLength = 16
// Everything else in the data directory is rebuilt or temporary: compiles,
// caches, PDF output, uploads in progress and the document engine's files,
// which are saved as documents.ndjson instead.
const fileFolders = ['history', 'archives', 'templates']
const singleFiles = ['documents.ndjson', 'users.sqlite', 'state.sqlite']
// storage.mjs imports these documents once, on its next start.
export const pendingDocuments = 'restore-documents.ndjson'

export function backupConfig(env = process.env) {
  const bucket = (env.FIREBASE_STORAGE_BUCKET || env.OVERLEAF_BACKUP_BUCKET)
    ?.trim()
    .replace(/^gs:\/\//, '')
    .replace(/\/+$/, '')
  if (!bucket) return null
  if (!/^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(bucket)) {
    throw new Error(`"${bucket}" is not a Cloud Storage bucket name.`)
  }
  const key = env.OVERLEAF_BACKUP_KEY
  if (!key || key.length < 16) {
    throw new Error(
      'Set OVERLEAF_BACKUP_KEY to a random secret of at least 16 characters ' +
        '(for example: openssl rand -base64 32). Backups are encrypted with it.'
    )
  }
  function number(name, fallback) {
    const value = Number(env[name] ?? fallback)
    if (!Number.isFinite(value) || value < 0)
      throw new Error(`${name} must be a number of at least 0.`)
    return value
  }
  const restore = env.OVERLEAF_RESTORE || 'auto'
  if (!['auto', 'never'].includes(restore))
    throw new Error('OVERLEAF_RESTORE must be auto or never.')
  const prefix = (env.OVERLEAF_BACKUP_PREFIX ?? 'overleaf')
    .trim()
    .replace(/^\/+|\/+$/g, '')
  return {
    bucket,
    key,
    folder: (prefix ? prefix + '/' : '') + 'backups/',
    intervalMinutes: number('OVERLEAF_BACKUP_INTERVAL_MINUTES', 15),
    keep: Math.max(1, Math.floor(number('OVERLEAF_BACKUP_KEEP', 48))),
    restore,
  }
}

// ---------------------------------------------------------------- documents

// One JSON line per collection, then one per document, as canonical Extended
// JSON so dates, ObjectIds and binary data survive exactly.
export async function writeDocuments(uri, file) {
  const client = new MongoClient(uri)
  try {
    await client.connect()
    const db = client.db()
    async function* lines() {
      const collections = await db.listCollections().toArray()
      collections.sort((a, b) => a.name.localeCompare(b.name))
      for (const info of collections) {
        if (info.type && info.type !== 'collection') continue
        if (info.name.startsWith('system.')) continue
        const collection = db.collection(info.name)
        yield JSON.stringify({
          collection: info.name,
          options: EJSON.serialize(info.options || {}, { relaxed: false }),
          indexes: EJSON.serialize(await collection.indexes(), {
            relaxed: false,
          }),
        }) + '\n'
        for await (const doc of collection.find({}, { batchSize: 500 })) {
          yield JSON.stringify({
            d: EJSON.serialize(doc, { relaxed: false }),
          }) + '\n'
        }
      }
    }
    await pipeline(
      Readable.from(lines()),
      createWriteStream(file, { mode: 0o600, flags: 'wx' })
    )
  } finally {
    await client.close()
  }
}

// Replaces the database with the saved documents. It can run again after an
// interruption because it starts by dropping what an earlier run left.
export async function loadDocuments(uri, file) {
  const client = new MongoClient(uri)
  try {
    await client.connect()
    const db = client.db()
    await db.dropDatabase()
    let collection,
      indexes,
      batch = []
    let count = 0
    async function flush() {
      if (batch.length) await collection.insertMany(batch, { ordered: true })
      count += batch.length
      batch = []
    }
    async function finish() {
      if (!collection) return
      await flush()
      for (const { key, name, v, ns, ...options } of indexes) {
        if (name === '_id_') continue
        await collection.createIndex(key, { ...options, name })
      }
    }
    const input = createInterface({
      input: createReadStream(file),
      crlfDelay: Infinity,
    })
    for await (const line of input) {
      if (!line) continue
      const row = JSON.parse(line)
      if (row.collection) {
        await finish()
        const options = EJSON.deserialize(row.options, { relaxed: false })
        try {
          await db.createCollection(row.collection, options)
        } catch (err) {
          if (err.codeName !== 'NamespaceExists') throw err
        }
        collection = db.collection(row.collection)
        indexes = EJSON.deserialize(row.indexes, { relaxed: false })
      } else {
        if (!collection) throw new Error('The document file has no collection.')
        batch.push(EJSON.deserialize(row.d, { relaxed: false }))
        if (batch.length >= 500) await flush()
      }
    }
    await finish()
    return count
  } finally {
    await client.close()
  }
}

// ------------------------------------------------------------------ archive

async function* walk(base, folder) {
  let entries
  try {
    entries = await readdir(join(base, folder), { withFileTypes: true })
  } catch (err) {
    if (err.code === 'ENOENT') return
    throw err
  }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const name = folder + '/' + entry.name
    if (entry.isDirectory()) yield* walk(base, name)
    else if (entry.isFile()) yield name
  }
}

function frame(head) {
  const json = Buffer.from(JSON.stringify(head))
  const length = Buffer.alloc(4)
  length.writeUInt32BE(json.length)
  return Buffer.concat([length, json])
}

// parts: [{ name, file }] in archive order.
async function* archive(parts) {
  let count = 0
  for (const { name, file } of parts) {
    const { size } = await stat(file)
    yield frame({ name, size })
    let read = 0
    if (size > 0) {
      for await (const chunk of createReadStream(file, { end: size - 1 })) {
        read += chunk.length
        yield chunk
      }
    }
    if (read !== size) throw new Error(`${name} changed while it was saved.`)
    count++
  }
  yield frame({ end: true, count })
}

function deriveKey(secret, salt) {
  return new Promise((resolve, reject) =>
    scrypt(
      secret,
      salt,
      32,
      { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, key) => (err ? reject(err) : resolve(key))
    )
  )
}

// Writes the encrypted archive. Returns the SHA-256 of its plain contents,
// which shows whether anything changed since the last backup.
export async function pack(parts, secret, file) {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const header = Buffer.concat([magic, salt, iv])
  const cipher = createCipheriv(
    'aes-256-gcm',
    await deriveKey(secret, salt),
    iv
  )
  cipher.setAAD(header)
  const hash = createHash('sha256')
  const out = createWriteStream(file, { mode: 0o600, flags: 'wx' })
  out.write(header)
  await pipeline(
    archive(parts),
    async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk)
        yield chunk
      }
    },
    createGzip({ level: 6 }),
    cipher,
    out
  )
  await appendFile(file, cipher.getAuthTag())
  return hash.digest('hex')
}

function safeName(name) {
  if (typeof name !== 'string') throw new Error('The backup is damaged.')
  if (singleFiles.includes(name)) return name
  const parts = name.split('/')
  if (
    parts[0] !== 'files' ||
    !fileFolders.includes(parts[1]) ||
    parts.length < 3 ||
    parts.some(part => !part || part === '.' || part === '..') ||
    /[\\\0]/.test(name)
  ) {
    throw new Error(`The backup has an unexpected file: ${name}`)
  }
  return name
}

function byteReader(source) {
  const iterator = source[Symbol.asyncIterator]()
  let buffer = Buffer.alloc(0)
  let ended = false
  async function fill() {
    const { value, done } = await iterator.next()
    if (done) ended = true
    else buffer = buffer.length ? Buffer.concat([buffer, value]) : value
    return !done
  }
  return {
    async exact(n) {
      while (buffer.length < n) {
        if (!(await fill())) throw new Error('The backup is incomplete.')
      }
      const out = buffer.subarray(0, n)
      buffer = buffer.subarray(n)
      return out
    },
    async copy(n, out) {
      while (n > 0) {
        if (!buffer.length && !(await fill()))
          throw new Error('The backup is incomplete.')
        const chunk = buffer.subarray(0, n)
        buffer = buffer.subarray(chunk.length)
        n -= chunk.length
        if (!out.write(chunk)) await once(out, 'drain')
      }
      out.end()
      await once(out, 'finish')
    },
    // Reading to the end lets the decipher check the authentication tag.
    async finished() {
      while (!buffer.length && !ended) await fill()
      return !buffer.length && ended
    },
  }
}

// Extracts an archive into dest, which must be empty. Nothing is trusted
// before the stream ends: callers only move files out of dest afterwards.
export async function unpack(file, secret, dest) {
  const handle = await open(file)
  let header, tag, size
  try {
    size = (await handle.stat()).size
    if (size < headerLength + tagLength + 1)
      throw new Error('The backup is incomplete.')
    header = Buffer.alloc(headerLength)
    tag = Buffer.alloc(tagLength)
    await handle.read(header, 0, headerLength, 0)
    await handle.read(tag, 0, tagLength, size - tagLength)
  } finally {
    await handle.close()
  }
  if (!header.subarray(0, magic.length).equals(magic))
    throw new Error('This file is not an Overleaf backup.')
  const salt = header.subarray(magic.length, magic.length + 16)
  const iv = header.subarray(magic.length + 16)
  const decipher = createDecipheriv(
    'aes-256-gcm',
    await deriveKey(secret, salt),
    iv
  )
  decipher.setAAD(header)
  decipher.setAuthTag(tag)
  const names = []
  try {
    await pipeline(
      createReadStream(file, {
        start: headerLength,
        end: size - tagLength - 1,
      }),
      decipher,
      createGunzip(),
      async source => {
        const reader = byteReader(source)
        for (;;) {
          const length = (await reader.exact(4)).readUInt32BE(0)
          if (length > 65536) throw new Error('The backup is damaged.')
          const head = JSON.parse(await reader.exact(length))
          if (head.end) {
            if (head.count !== names.length || !(await reader.finished()))
              throw new Error('The backup is damaged.')
            return
          }
          const name = safeName(head.name)
          if (!Number.isSafeInteger(head.size) || head.size < 0)
            throw new Error('The backup is damaged.')
          const target = join(dest, name)
          await mkdir(dirname(target), { recursive: true, mode: 0o700 })
          await reader.copy(
            head.size,
            createWriteStream(target, { mode: 0o600, flags: 'wx' })
          )
          names.push(name)
        }
      }
    )
  } catch (err) {
    if (/unable to authenticate/i.test(err.message))
      throw new Error(
        'The backup could not be decrypted. Check OVERLEAF_BACKUP_KEY.'
      )
    throw err
  }
  return names
}

// ------------------------------------------------------------ cloud storage

const storageScope = 'https://www.googleapis.com/auth/devstorage.read_write'

async function serviceAccountToken(path, fetchFn) {
  const account = JSON.parse(await readFile(path, 'utf8'))
  if (!account.client_email || !account.private_key)
    throw new Error(`${path} is not a service account key.`)
  const audience = account.token_uri || 'https://oauth2.googleapis.com/token'
  if (!audience.startsWith('https://'))
    throw new Error('The service account token_uri must use HTTPS.')
  const now = Math.floor(Date.now() / 1000)
  const part = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const unsigned =
    part({ alg: 'RS256', typ: 'JWT' }) +
    '.' +
    part({
      iss: account.client_email,
      scope: storageScope,
      aud: audience,
      iat: now,
      exp: now + 3600,
    })
  const signature = sign(
    'sha256',
    Buffer.from(unsigned),
    account.private_key
  ).toString('base64url')
  const response = await fetchFn(audience, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: unsigned + '.' + signature,
    }),
    signal: AbortSignal.timeout(30000),
  })
  if (!response.ok)
    throw new Error(`Google sign-in returned ${response.status}.`)
  return response.json()
}

// On Compute Engine and Cloud Run the attached service account signs in.
async function metadataToken(host, fetchFn) {
  const response = await fetchFn(
    `http://${host}/computeMetadata/v1/instance/service-accounts/default/token`,
    {
      headers: { 'metadata-flavor': 'Google' },
      signal: AbortSignal.timeout(10000),
    }
  )
  if (!response.ok)
    throw new Error(`The metadata server returned ${response.status}.`)
  return response.json()
}

export function storageClient(
  bucket,
  { env = process.env, fetch = globalThis.fetch } = {}
) {
  // STORAGE_EMULATOR_HOST points at a local emulator that needs no sign-in.
  const emulator = env.STORAGE_EMULATOR_HOST?.replace(/\/+$/, '')
  const base = emulator
    ? /^https?:\/\//.test(emulator)
      ? emulator
      : 'http://' + emulator
    : 'https://storage.googleapis.com'
  const b = encodeURIComponent(bucket)
  let cached
  async function token() {
    if (emulator) return null
    if (cached && cached.expires > Date.now() + 60000) return cached.token
    const result = env.GOOGLE_APPLICATION_CREDENTIALS
      ? await serviceAccountToken(env.GOOGLE_APPLICATION_CREDENTIALS, fetch)
      : await metadataToken(
          env.GCE_METADATA_HOST || 'metadata.google.internal',
          fetch
        )
    cached = {
      token: result.access_token,
      expires: Date.now() + (result.expires_in || 300) * 1000,
    }
    return cached.token
  }
  async function call(url, init = {}, ok = [200]) {
    const access = await token()
    const response = await fetch(url, {
      ...init,
      headers: {
        ...init.headers,
        ...(access && { authorization: 'Bearer ' + access }),
      },
      redirect: 'error',
    })
    if (!ok.includes(response.status)) {
      const text = await response.text().catch(() => '')
      throw new Error(
        `Cloud Storage returned ${response.status} for ${init.method || 'GET'} ${bucket}: ${text.slice(0, 300)}`
      )
    }
    return response
  }
  return {
    async upload(name, file) {
      const { size } = await stat(file)
      const response = await call(
        `${base}/upload/storage/v1/b/${b}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(name)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/octet-stream',
            'content-length': String(size),
          },
          body: Readable.toWeb(createReadStream(file)),
          duplex: 'half',
          signal: AbortSignal.timeout(30 * 60000),
        }
      )
      await response.body?.cancel()
    },
    async list(prefix) {
      const items = []
      let pageToken
      do {
        const query = new URLSearchParams({
          prefix,
          fields: 'items(name,size,updated),nextPageToken',
        })
        if (pageToken) query.set('pageToken', pageToken)
        const response = await call(`${base}/storage/v1/b/${b}/o?${query}`, {
          signal: AbortSignal.timeout(30000),
        })
        const page = await response.json()
        items.push(...(page.items || []))
        pageToken = page.nextPageToken
      } while (pageToken)
      return items
    },
    async download(name, file) {
      const response = await call(
        `${base}/storage/v1/b/${b}/o/${encodeURIComponent(name)}?alt=media`,
        { signal: AbortSignal.timeout(30 * 60000) }
      )
      await pipeline(
        Readable.fromWeb(response.body),
        createWriteStream(file, { mode: 0o600, flags: 'wx' })
      )
    },
    async remove(name) {
      const response = await call(
        `${base}/storage/v1/b/${b}/o/${encodeURIComponent(name)}`,
        { method: 'DELETE', signal: AbortSignal.timeout(30000) },
        [200, 204, 404]
      )
      await response.body?.cancel()
    },
  }
}

// ---------------------------------------------------------- backup, restore

async function workFolder(directory) {
  const path = join(directory, '.backup', randomUUID())
  await mkdir(path, { recursive: true, mode: 0o700 })
  return path
}

export async function listBackups(config, client) {
  const items = await client.list(config.folder)
  return items
    .filter(item => item.name.endsWith('.olbk'))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// Saves a backup while the server runs or after it stopped. Unchanged data
// is not uploaded again. storage is the object openStorage returned.
export async function backupNow({
  directory,
  storage,
  config,
  client = storageClient(config.bucket),
  lastDigest,
}) {
  const work = await workFolder(directory)
  try {
    const parts = []
    const documents = join(work, 'documents.ndjson')
    await writeDocuments(storage.uri, documents)
    parts.push({ name: 'documents.ndjson', file: documents })
    const users = join(directory, 'users.sqlite')
    if (existsSync(users)) {
      const copy = join(work, 'users.sqlite')
      const db = new DatabaseSync(users, { readOnly: true, timeout: 10000 })
      try {
        db.prepare('VACUUM INTO ?').run(copy)
      } finally {
        db.close()
      }
      parts.push({ name: 'users.sqlite', file: copy })
    }
    const state = join(work, 'state.sqlite')
    await storage.copyState(state)
    parts.push({ name: 'state.sqlite', file: state })
    for (const folder of fileFolders) {
      for await (const name of walk(directory, folder)) {
        parts.push({ name: 'files/' + name, file: join(directory, name) })
      }
    }

    const file = join(work, 'backup.olbk')
    const digest = await pack(parts, config.key, file)
    if (digest === lastDigest) return { digest, skipped: true }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const name = `${config.folder}${stamp}.olbk`
    await client.upload(name, file)
    const { size } = await stat(file)

    const old = await listBackups(config, client)
    for (const item of old.slice(0, Math.max(0, old.length - config.keep))) {
      await client.remove(item.name)
    }
    return { name, digest, size, skipped: false }
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

// Restores a backup into a data directory that has not been used yet. The
// documents are imported by openStorage when the server starts.
export async function restoreBackup({
  directory,
  config,
  client = storageClient(config.bucket),
  name,
}) {
  directory = resolve(directory)
  if (existsSync(join(directory, 'state.sqlite')))
    throw new Error(
      `${directory} already has data. Restore into an empty folder.`
    )
  if (!name) {
    const backups = await listBackups(config, client)
    if (!backups.length) return null
    name = backups.at(-1).name
  } else if (!name.startsWith(config.folder)) {
    name = config.folder + name
  }
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const work = await workFolder(directory)
  try {
    const file = join(work, 'backup.olbk')
    await client.download(name, file)
    const staging = join(work, 'files')
    await mkdir(staging, { mode: 0o700 })
    const names = await unpack(file, config.key, staging)
    if (!names.includes('state.sqlite') || !names.includes('documents.ndjson'))
      throw new Error('The backup is incomplete.')
    // state.sqlite goes last: its presence marks the directory as in use.
    const order = [
      ...names.filter(n => n.startsWith('files/')),
      'documents.ndjson',
      ...names.filter(n => n === 'users.sqlite'),
      'state.sqlite',
    ]
    for (const entry of order) {
      const target =
        entry === 'documents.ndjson'
          ? join(directory, pendingDocuments)
          : join(directory, entry.replace(/^files\//, ''))
      await mkdir(dirname(target), { recursive: true, mode: 0o700 })
      await rename(join(staging, entry), target)
    }
    return name
  } finally {
    await rm(work, { recursive: true, force: true })
  }
}

// ---------------------------------------------------------------------- CLI

async function main([command, argument]) {
  const { root } = await import('./environment.mjs')
  const directory = resolve(
    process.env.OVERLEAF_LOCAL_DATA || join(root, '.overleaf-local/data')
  )
  const config = backupConfig()
  if (!config)
    throw new Error(
      'Set FIREBASE_STORAGE_BUCKET to your Firebase Storage bucket.'
    )
  const client = storageClient(config.bucket)
  if (command === 'list') {
    for (const item of await listBackups(config, client)) {
      const mb = (Number(item.size) / 1048576).toFixed(1)
      console.log(`${item.name}  ${mb} MB  ${item.updated}`)
    }
  } else if (command === 'backup') {
    // The running server backs itself up; this is for a stopped server.
    const { openStorage } = await import('./storage.mjs')
    const storage = await openStorage(directory)
    try {
      const result = await backupNow({ directory, storage, config, client })
      console.log(`Saved ${result.name}`)
    } finally {
      await storage.close()
    }
  } else if (command === 'restore') {
    const replace = argument === '--replace'
    const name = replace ? undefined : argument
    if (replace && existsSync(join(directory, 'state.sqlite'))) {
      const aside = `${directory}.before-restore-${Date.now()}`
      await rename(directory, aside)
      console.log(`Moved the current data to ${aside}`)
    }
    const restored = await restoreBackup({ directory, config, client, name })
    console.log(restored ? `Restored ${restored}` : 'There are no backups yet.')
  } else {
    console.log(`Usage:
  npm run local:backup -- list
  npm run local:backup -- backup              (while Overleaf is stopped)
  npm run local:backup -- restore [name]      (into an empty data folder)
  npm run local:backup -- restore --replace   (moves the current data aside)`)
    process.exitCode = command ? 1 : 0
  }
}

if (import.meta.main) {
  try {
    await main(process.argv.slice(2))
  } catch (err) {
    console.error(err.message)
    process.exitCode = 1
  }
}
