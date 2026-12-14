import { randomUUID } from 'node:crypto'

const owner = '(SELECT id FROM users WHERE profile_id = ?)'
export const modelKinds = ['chat', 'embedding']
const perKind = 20

// Model IDs saved per API key, for the model pickers. They are not secret, so
// they are stored in plain text. Removing a key removes its models.
export class LocalModels {
  #list
  #add
  #remove
  #trim

  constructor(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS api_key_models (
        id TEXT PRIMARY KEY,
        key_id TEXT NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
        kind TEXT NOT NULL CHECK (kind IN ('chat', 'embedding')),
        model TEXT NOT NULL,
        last_used INTEGER NOT NULL DEFAULT (unixepoch()),
        UNIQUE (key_id, kind, model)
      ) STRICT;
    `)
    this.#list = db.prepare(`
      SELECT m.id, m.key_id AS keyId, m.kind, m.model FROM api_key_models m
      JOIN api_keys k ON k.id = m.key_id
      WHERE k.user_id = ${owner}
      ORDER BY m.last_used DESC, m.rowid DESC
    `)
    // Insert only for a key the user owns; using a saved model again moves it
    // to the top of its list.
    this.#add = db.prepare(`
      INSERT INTO api_key_models (id, key_id, kind, model)
      SELECT ?, id, ?, ? FROM api_keys WHERE id = ? AND user_id = ${owner}
      ON CONFLICT (key_id, kind, model) DO UPDATE SET last_used = unixepoch()
      RETURNING id
    `)
    this.#remove = db.prepare(`
      DELETE FROM api_key_models WHERE id = ? AND key_id = ? AND key_id IN
        (SELECT id FROM api_keys WHERE user_id = ${owner})
    `)
    this.#trim = db.prepare(`
      DELETE FROM api_key_models WHERE key_id = ? AND kind = ? AND id NOT IN
        (SELECT id FROM api_key_models WHERE key_id = ? AND kind = ?
         ORDER BY last_used DESC, rowid DESC LIMIT ${perKind})
    `)
  }

  // Returns { [keyId]: [{ id, kind, model }] }, most recently used first.
  byKey(profileId) {
    const result = {}
    for (const { keyId, ...model } of this.#list.all(String(profileId))) {
      ;(result[keyId] ??= []).push(model)
    }
    return result
  }

  add(profileId, keyId, kind, model) {
    const row = this.#add.get(randomUUID(), kind, model, keyId, String(profileId))
    if (row) this.#trim.run(keyId, kind, keyId, kind)
    return row?.id ?? null
  }

  remove(profileId, keyId, id) {
    return this.#remove.run(id, keyId, String(profileId)).changes === 1
  }
}
