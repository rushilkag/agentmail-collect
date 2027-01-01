import { Database } from "bun:sqlite"
import { fields, namedQuotes } from "./collection"
import { venueNames } from "./samples"
import { type Facts, validateFacts } from "./ai"
import type { mailbox, Incoming } from "./tools"

type State = "queued" | "reading" | "ready" | "review" | "failed" | "multiple" | "edited"
type Mail = Incoming & {
  subject: string
  state: State
  result: string | null
  engine: string
  error: string | null
  version: number
}
export type Extractor = { name: string; run: (subject: string, text: string) => Promise<Facts> }

export function venueForSubject(subject = "") {
  const title = subject
    .replace(/^(?:re:\s*)+/i, "")
    .trim()
    .toLowerCase()
  return venueNames.find((name) => title === name.toLowerCase() + " | june 12 venue quote")
}

export class Inbox {
  private db: Database
  private account: string
  private busy = false
  constructor(path: string, account: string) {
    this.account = account
    this.db = new Database(path)
    this.db.run(`CREATE TABLE IF NOT EXISTS incoming (
      account TEXT NOT NULL, id TEXT NOT NULL, thread TEXT NOT NULL, timestamp INTEGER NOT NULL,
      sender TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, state TEXT NOT NULL,
      engine TEXT NOT NULL DEFAULT '', result TEXT, error TEXT, version INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(account,id))`)
    this.db.run("UPDATE incoming SET state='queued' WHERE account=? AND state='reading'", [account])
  }

  has(id: string) {
    return !!this.db.query("SELECT 1 FROM incoming WHERE account=? AND id=?").get(this.account, id)
  }

  add(message: Incoming, subject: string) {
    let state: State = "queued"
    let error: string | null = null
    try {
      if (namedQuotes(message.text).length > 1) state = "multiple"
    } catch {
      state = "review"
      error = "Several offers appear in this message."
    }
    if (!message.text || message.text.length > 8000) {
      state = "review"
      error = "Review this message manually. It is empty or too long."
    }
    this.db.run(
      `INSERT OR IGNORE INTO incoming
      (account,id,thread,timestamp,sender,subject,text,state,error) VALUES (?,?,?,?,?,?,?,?,?)`,
      [
        this.account,
        message.id,
        message.thread,
        message.timestamp,
        message.sender,
        subject,
        message.text,
        state,
        error,
      ],
    )
  }

  async sync(client: ReturnType<typeof mailbox>) {
    let token: string | undefined
    let missed = false
    const seen = new Set<string>()
    do {
      const page = await client.page(token)
      const fresh = page.messages.filter((m) => m.labels.includes("received") && !this.has(m.message_id))
      for (const item of fresh) {
        try {
          const message = await client.read(item.message_id, true)
          this.add(message, item.subject || "(no subject)")
        } catch {
          missed = true
        }
      }
      token = page.next_page_token
      if (!fresh.length || !token || seen.has(token)) break
      seen.add(token)
    } while (token)
    if (missed) throw new Error("Could not read every message.")
  }

  async process(engine: Extractor) {
    if (this.busy) return
    this.busy = true
    try {
      for (;;) {
        const mail = this.db
          .query("SELECT * FROM incoming WHERE account=? AND state='queued' ORDER BY timestamp LIMIT 1")
          .get(this.account) as Mail | null
        if (!mail) return
        this.db.run("UPDATE incoming SET state='reading',engine=?,error=NULL WHERE account=? AND id=?", [
          engine.name,
          this.account,
          mail.id,
        ])
        let result: Facts | null = null
        let error: string | null = null
        let state: State = "ready"
        try {
          result = validateFacts(await engine.run(mail.subject, mail.text))
          const matched = venueForSubject(mail.subject)
          if (matched) result.venue = matched
          if (!result.venue && fields.some((field) => result![field] !== null)) {
            const prior = this.db
              .query(
                `SELECT DISTINCT json_extract(result,'$.venue') AS venue FROM incoming
              WHERE account=? AND thread=? AND sender=? AND timestamp<? AND state IN ('ready','edited')`,
              )
              .all(this.account, mail.thread, mail.sender, mail.timestamp) as { venue: string }[]
            if (prior.length === 1) result.venue = prior[0].venue
          }
          if (!result.venue || !fields.some((field) => result![field] !== null)) state = "review"
        } catch (err) {
          state = "failed"
          error =
            err instanceof Error && /^(OpenAI|Apple Intelligence|The on-device)/.test(err.message)
              ? err.message
              : "Extraction failed. Retry or enter the details manually."
        }
        this.db.run(
          `UPDATE incoming SET state=?, result=COALESCE(?,result), error=?, version=version+1
          WHERE account=? AND id=? AND state='reading' AND version=?`,
          [state, result ? JSON.stringify(result) : null, error, this.account, mail.id, mail.version],
        )
      }
    } finally {
      this.busy = false
    }
  }

  change(id: string, version: number, edit?: Facts) {
    if (edit) {
      const facts = validateFacts(edit)
      if (!facts.venue || !fields.some((field) => facts[field] !== null))
        throw new Error("A venue and one fact are required.")
      return this.db.run(
        `UPDATE incoming SET state='edited', engine='Manual', result=?, error=NULL, version=version+1
        WHERE account=? AND id=? AND version=?`,
        [JSON.stringify(facts), this.account, id, version],
      ).changes
    }
    return this.db.run(
      `UPDATE incoming SET state='queued',error=NULL,version=version+1
      WHERE account=? AND id=? AND version=? AND state NOT IN ('queued','reading','multiple')`,
      [this.account, id, version],
    ).changes
  }

  snapshot() {
    const records = this.db
      .query("SELECT * FROM incoming WHERE account=? ORDER BY timestamp, rowid")
      .all(this.account) as Mail[]
    const messages = records.map((m) => ({
      id: m.id,
      timestamp: m.timestamp,
      sender: m.sender,
      subject: m.subject,
      text: m.text,
      state: m.state,
      engine: m.engine,
      error: m.error,
      version: m.version,
      facts: m.result ? (JSON.parse(m.result) as Facts) : null,
    }))
    const empty = (name: string) => ({
      name,
      price: null,
      capacity: null,
      available: null,
      received: null,
      messageId: "",
      source: {} as Record<string, string>,
    })
    type Row = Omit<ReturnType<typeof empty>, "price" | "capacity" | "available" | "received"> &
      Omit<Facts, "venue"> & { received: number | null }
    const rows = new Map<string, Row>(venueNames.map((name) => [name.toLowerCase(), empty(name)]))
    for (const message of messages) {
      const facts = message.facts
      if (!facts?.venue || !fields.some((field) => facts[field] !== null)) continue
      const key = facts.venue.toLowerCase()
      const row: Row = rows.get(key) ?? empty(facts.venue)
      for (const field of fields) {
        if (facts[field] == null) continue
        Object.assign(row, { [field]: facts[field] })
        row.source[field] = message.id
      }
      row.messageId = message.id
      row.received = message.timestamp
      rows.set(key, row)
    }
    return { messages: messages.reverse(), rows: [...rows.values()] }
  }
  close() {
    this.db.close()
  }
}
