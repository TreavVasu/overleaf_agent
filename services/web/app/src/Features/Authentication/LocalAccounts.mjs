import { createHash } from 'node:crypto'
import { chmodSync } from 'node:fs'
import { LocalApiKeys } from '../Agent/LocalApiKeys.mjs'
import { LocalContexts } from '../Agent/LocalContexts.mjs'
import { LocalModels } from '../Agent/LocalModels.mjs'

// The editor and sharing code still use email-shaped profile identifiers.
// Map bare usernames at the boundary with the existing profile system.
const suffix = '@local.invalid'
const handlePattern = /^[a-z0-9][a-z0-9._-]{0,63}$/

export function loginEmail(value) {
  if (typeof value !== 'string') return null
  value = value.trim().toLowerCase()
  if (value.includes('@')) return value
  if (!handlePattern.test(value)) return null
  return value + suffix
}

export function loginName(email) {
  const address = email.trim().toLowerCase()
  if (!address.endsWith(suffix)) return address
  const handle = address.slice(0, -suffix.length)
  return handlePattern.test(handle) ? handle : address
}

function accountId(profileId) {
  // Keep account links stable when the username or password changes.
  return createHash('sha256')
    .update('overleaf-local:user:' + profileId)
    .digest('hex')
}

export class LocalAccounts {
  #db
  #byProfile
  #byUsername
  #insertUser
  #writeHash

  constructor(filename, apiKeySecret) {
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    this.#db = new DatabaseSync(filename)
    chmodSync(filename, 0o600)
    this.#db.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL UNIQUE,
        username TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at INTEGER NOT NULL DEFAULT (unixepoch())
      ) STRICT;
      CREATE TABLE IF NOT EXISTS credentials (
        user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        password_hash TEXT NOT NULL,
        updated_at INTEGER NOT NULL DEFAULT (unixepoch())
      ) STRICT;
    `)
    this.apiKeys = apiKeySecret
      ? new LocalApiKeys(this.#db, apiKeySecret)
      : null
    this.contexts = apiKeySecret ? new LocalContexts(this.#db, apiKeySecret) : null
    this.models = apiKeySecret ? new LocalModels(this.#db) : null
    const select = `
      SELECT u.profile_id, u.username, c.password_hash
      FROM users u JOIN credentials c ON c.user_id = u.id
    `
    this.#byProfile = this.#db.prepare(select + ' WHERE u.profile_id = ?')
    this.#byUsername = this.#db.prepare(select + ' WHERE u.username = ?')
    this.#insertUser = this.#db.prepare(`
      INSERT INTO users (id, profile_id, username) VALUES (?, ?, ?)
      ON CONFLICT(profile_id) DO NOTHING
    `)
    this.#writeHash = this.#db.prepare(`
      INSERT INTO credentials (user_id, password_hash) VALUES (?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        password_hash = excluded.password_hash, updated_at = unixepoch()
    `)
  }

  find({ _id, email }) {
    if (_id) return this.#byProfile.get(String(_id))
    if (email) return this.#byUsername.get(loginName(email))
  }

  getUsername(profileId) {
    return this.#db
      .prepare('SELECT username FROM users WHERE profile_id = ?')
      .get(String(profileId))?.username
  }

  hasUsers() {
    return !!this.#db.prepare('SELECT 1 FROM users LIMIT 1').get()
  }

  savePassword({ _id, email }, hash) {
    if (!_id || !email || !/^\$2[ab]\$\d{2}\$[./A-Za-z0-9]{53}$/.test(hash)) {
      throw new Error('Expected a profile and a bcrypt password hash')
    }
    const id = accountId(_id)
    this.#db.exec('BEGIN IMMEDIATE')
    try {
      this.#insertUser.run(id, String(_id), loginName(email))
      this.#writeHash.run(id, hash)
      this.#db.exec('COMMIT')
    } catch (err) {
      this.#db.exec('ROLLBACK')
      throw err
    }
  }

  rename(profileId, email) {
    this.#db
      .prepare('UPDATE users SET username = ? WHERE profile_id = ?')
      .run(loginName(email), String(profileId))
  }

  remove(profileId) {
    this.#db
      .prepare('DELETE FROM users WHERE profile_id = ?')
      .run(String(profileId))
  }

  async migrate(profiles) {
    const existing = profiles.find(
      { hashedPassword: { $exists: true } },
      { projection: { _id: 1, email: 1, hashedPassword: 1 } }
    )
    for await (const profile of existing) {
      const { _id, hashedPassword } = profile
      if (!hashedPassword) continue
      // A restart between the SQLite commit and cleanup must be safe.
      const saved = this.find({ _id })
      if (!saved) {
        this.savePassword(profile, hashedPassword)
      } else if (
        saved.password_hash !== hashedPassword ||
        saved.username !== loginName(profile.email)
      ) {
        throw new Error('Conflicting local credentials for profile ' + _id)
      }
      const result = await profiles.updateOne(
        { _id, hashedPassword },
        { $unset: { hashedPassword: 1, password: 1 } }
      )
      if (result.matchedCount !== 1) {
        throw new Error('Profile changed during local account migration')
      }
    }
  }

  close() {
    this.#db.close()
  }
}

const filename = process.env.OVERLEAF_LOCAL_USERS_DB
export const localAccounts = filename
  ? new LocalAccounts(filename, process.env.OVERLEAF_LOCAL_API_KEY_SECRET)
  : null
