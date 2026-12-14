import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  randomBytes,
  randomUUID,
} from 'node:crypto'

const owner = '(SELECT id FROM users WHERE profile_id = ?)'
const metadata = `
  id, provider, sdk, hint, valid_through AS validThrough,
  coalesce(valid_through < date('now', 'localtime'), 0) AS expired
`

// Bind each secret to its owner and settings so ciphertext cannot be swapped.
function associatedData(profileId, { id, provider, sdk, validThrough }) {
  return Buffer.from(
    JSON.stringify([String(profileId), id, provider, sdk, validThrough])
  )
}

export class LocalApiKeys {
  #key
  #insert
  #list
  #find
  #remove

  constructor(db, secret) {
    this.#key = createSecretKey(Buffer.from(secret, 'base64url'))
    if (this.#key.symmetricKeySize !== 32)
      throw new Error('Invalid API key encryption secret')
    db.exec(`
      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        provider TEXT NOT NULL,
        sdk TEXT NOT NULL,
        hint TEXT NOT NULL,
        valid_through TEXT,
        iv BLOB NOT NULL,
        ciphertext BLOB NOT NULL,
        tag BLOB NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS api_keys_user ON api_keys(user_id);
    `)
    this.#insert = db.prepare(`
      INSERT INTO api_keys (user_id, id, provider, sdk, hint, valid_through, iv, ciphertext, tag)
      VALUES (${owner}, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.#list = db.prepare(`
      SELECT ${metadata} FROM api_keys
      WHERE user_id = ${owner} ORDER BY provider COLLATE NOCASE, rowid
    `)
    this.#find = db.prepare(`
      SELECT ${metadata}, iv, ciphertext, tag FROM api_keys WHERE user_id = ${owner} AND id = ?
    `)
    this.#remove = db.prepare(
      `DELETE FROM api_keys WHERE user_id = ${owner} AND id = ?`
    )
  }

  add(profileId, { provider, sdk, apiKey, validThrough = null }) {
    const id = randomUUID()
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv)
    cipher.setAAD(
      associatedData(profileId, { id, provider, sdk, validThrough })
    )
    const ciphertext = Buffer.concat([
      cipher.update(apiKey, 'utf8'),
      cipher.final(),
    ])
    const hint = apiKey.length >= 12 ? apiKey.slice(-4) : ''
    this.#insert.run(
      String(profileId),
      id,
      provider,
      sdk,
      hint,
      validThrough,
      iv,
      ciphertext,
      cipher.getAuthTag()
    )
    return id
  }

  list(profileId) {
    return this.#list
      .all(String(profileId))
      .map(row => ({ ...row, expired: Boolean(row.expired) }))
  }

  check(profileId, id) {
    const { status, secret } = this.open(profileId, id)
    secret?.fill(0)
    return status
  }

  // For server-side provider requests only. Never serialize this result.
  open(profileId, id) {
    const row = this.#find.get(String(profileId), id)
    if (!row) return { status: 'missing' }
    if (row.expired) return { status: 'expired' }

    let secret
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.#key, row.iv)
      decipher.setAAD(associatedData(profileId, row))
      decipher.setAuthTag(row.tag)
      secret = decipher.update(row.ciphertext)
      decipher.final()
      return { status: 'ready', secret, provider: row.provider, sdk: row.sdk }
    } catch {
      secret?.fill(0)
      return { status: 'unavailable' }
    }
  }

  remove(profileId, id) {
    return this.#remove.run(String(profileId), id).changes === 1
  }
}
