import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomUUID } from 'node:crypto'

const owner = '(SELECT id FROM users WHERE profile_id = ?)'

// Encrypt both the title and the notes. Only a title and revision are needed
// to select a context. Resolve its contents again at send time.
export class LocalContexts {
  #key
  #insert
  #update
  #remove
  #list
  #find

  constructor(db, secret) {
    this.#key = createHmac('sha256', Buffer.from(secret, 'base64url'))
      .update('overleaf-local:contexts')
      .digest()
    db.exec(`
      CREATE TABLE IF NOT EXISTS agent_contexts (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        content BLOB NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS agent_contexts_user ON agent_contexts(user_id);
    `)
    this.#insert = db.prepare(`INSERT INTO agent_contexts (id, user_id, revision, content)
      VALUES (?, ${owner}, 1, ?)`)
    this.#update = db.prepare(`UPDATE agent_contexts SET content = ?, revision = revision + 1
      WHERE user_id = ${owner} AND id = ? AND revision = ?`)
    this.#remove = db.prepare(`DELETE FROM agent_contexts WHERE user_id = ${owner} AND id = ? AND revision = ?`)
    this.#list = db.prepare(`SELECT id, revision, content FROM agent_contexts WHERE user_id = ${owner} ORDER BY rowid DESC`)
    this.#find = db.prepare(`SELECT id, revision, content FROM agent_contexts WHERE user_id = ${owner} AND id = ?`)
  }

  #seal(user, id, revision, { title, text, group }) {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv)
    cipher.setAAD(Buffer.from(`${user}:${id}:${revision}`))
    return Buffer.concat([iv, cipher.update(JSON.stringify(group ? {group, title, text} : {title, text}), 'utf8'), cipher.final(), cipher.getAuthTag()])
  }

  #open(user, { id, revision, content }) {
    const decipher = createDecipheriv('aes-256-gcm', this.#key, content.subarray(0, 12))
    decipher.setAAD(Buffer.from(`${user}:${id}:${revision}`))
    decipher.setAuthTag(content.subarray(-16))
    const json = decipher.update(content.subarray(12, -16), undefined, 'utf8') + decipher.final('utf8')
    return { id, revision, ...JSON.parse(json) }
  }

  // Only the owner can list their contexts, so a short preview is safe here.
  list(user) {
    return this.#list.all(String(user)).map(row => {
      const { title, text, group } = this.#open(user, row)
      const preview = text.replace(/\s+/g, ' ').trim()
      return {
        id: row.id, revision: row.revision, title, group: group || null,
        preview: preview.length > 220 ? preview.slice(0, 220).trimEnd() + '…' : preview,
        length: text.length,
      }
    })
  }

  get(user, id) {
    const row = this.#find.get(String(user), id)
    return row && this.#open(user, row)
  }

  add(user, data) {
    const id = randomUUID()
    this.#insert.run(id, String(user), this.#seal(user, id, 1, data))
    return id
  }

  update(user, id, data) {
    const content = this.#seal(user, id, data.revision + 1, data)
    return this.#update.run(content, String(user), id, data.revision).changes === 1
  }

  remove(user, id, revision) {
    return this.#remove.run(String(user), id, revision).changes === 1
  }
}
