import { Database } from "bun:sqlite"
import { type Venue, type Values, type NamedQuote } from "./collection"
import type { Incoming } from "./tools"

export class QuoteStore {
  private db: Database
  private inbox: string

  constructor(path: string, inbox: string) {
    this.db = new Database(path)
    this.inbox = inbox
    this.db.run(`CREATE TABLE IF NOT EXISTS replies (
      inbox TEXT NOT NULL, message TEXT NOT NULL, thread TEXT NOT NULL,
      sender TEXT NOT NULL, body TEXT NOT NULL, received INTEGER NOT NULL,
      facts TEXT NOT NULL, PRIMARY KEY(inbox, message)
    )`)
  }

  has(id: string) {
    return Boolean(this.db.query("SELECT 1 FROM replies WHERE inbox = ? AND message = ?").get(this.inbox, id))
  }

  save(reply: Incoming, values: Partial<Values> | NamedQuote[]) {
    const result = this.db.run(
      `INSERT INTO replies (inbox, message, thread, sender, body, received, facts)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(inbox, message) DO NOTHING`,
      [this.inbox, reply.id, reply.thread, reply.sender, reply.text, reply.timestamp, JSON.stringify(values)],
    )
    return result.changes === 1
  }

  venues(thread?: string) {
    const rows = this.db.query(`SELECT * FROM replies WHERE inbox = ? ORDER BY received, rowid`).all(this.inbox) as
      Array<{ message: string; thread: string; body: string; sender: string; facts: string; received: number }>
    const venues = new Map<string, Venue>()
    for (const row of rows) {
      if (thread !== undefined && row.thread !== thread) continue
      // Existing single-venue records use a plain object in the facts column.
      const facts: Partial<Values> | NamedQuote[] = JSON.parse(row.facts)
      const entries = Array.isArray(facts) ? facts : [{ name: row.sender, text: row.body, values: facts }]
      for (const entry of entries) {
        const key = Array.isArray(facts) ? JSON.stringify([row.thread, entry.name.toLowerCase()]) : row.thread
        const venue: Venue = venues.get(key) ?? { name: entry.name, replies: [] }
        venue.replies.push({ id: row.message, timestamp: row.received, text: entry.text, values: entry.values })
        venues.set(key, venue)
      }
    }
    return venues
  }

  close() {
    this.db.close()
  }
}
