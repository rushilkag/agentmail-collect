import { fileURLToPath } from "node:url"
import { mailbox } from "./tools"
import { Inbox, type Extractor } from "./live-quotes"
import { prepareModel, extractMail, openAIQuote, type Facts } from "./ai"

const inbox = process.env.AGENTMAIL_INBOX
const key = process.env.AGENTMAIL_API_KEY
if (!inbox || !key) throw new Error("Set AGENTMAIL_INBOX and AGENTMAIL_API_KEY in .env.")
const agentmail = mailbox(inbox, key)
const apiKey = process.env.OPENAI_API_KEY
const model = process.env.OPENAI_MODEL || "gpt-5.4-mini"
if (!apiKey) await prepareModel()
const engine: Extractor = apiKey
  ? { name: "OpenAI · " + model, run: (subject, text) => openAIQuote(subject, text, apiKey, model) }
  : { name: "Apple Intelligence", run: extractMail }

process.umask(0o077)
const db = new Inbox(fileURLToPath(new URL("../live.sqlite", import.meta.url)), inbox)
const page = Bun.file(new URL("live.html", import.meta.url))
let nextCheck = 0
let syncing = false
let offline = false
let lastSync = 0

async function sync() {
  syncing = true
  try {
    await db.sync(agentmail)
    lastSync = Date.now()
    offline = false
  } catch {
    offline = true
  } finally {
    nextCheck = Date.now() + (offline ? 8000 : 1600)
    syncing = false
    void db.process(engine)
  }
}

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
}
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 4381,
  maxRequestBodySize: 8192,
  async fetch(request) {
    const url = new URL(request.url)
    if (
      !["127.0.0.1", "localhost"].includes(url.hostname) ||
      request.headers.get("sec-fetch-site") === "cross-site"
    )
      return new Response(null, { status: 403 })
    if (request.method === "GET" && url.pathname === "/") return new Response(page, { headers })
    if (request.method === "GET" && url.pathname === "/quotes") {
      if (!syncing && Date.now() >= nextCheck) void sync()
      return Response.json(
        { ...db.snapshot(), inbox, engine: engine.name, offline, lastSync, syncing },
        { headers },
      )
    }
    if (request.method === "POST" && url.pathname === "/review") {
      if (
        request.headers.get("origin") !== url.origin ||
        request.headers.get("content-type") !== "application/json"
      )
        return new Response(null, { status: 403 })
      try {
        const { id, version, edit } = (await request.json()) as { id: string; version: number; edit?: Facts }
        if (typeof id !== "string" || !Number.isSafeInteger(version) || edit === null)
          return new Response(null, { status: 400 })
        if (!db.change(id, version, edit)) return new Response(null, { status: 409 })
        if (!edit) void db.process(engine)
        return new Response(null, { status: 204 })
      } catch {
        return new Response(null, { status: 400 })
      }
    }
    return new Response(null, { status: 404 })
  },
})
console.log("Live venue quotes on", server.url.href)
