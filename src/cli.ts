import { createInterface } from "node:readline"
import { followUp, latest, namedQuotes, type Venue } from "./collection"
import { sampleVenues, sampleUpdates } from "./samples"
import { checkedValues, localCall, mailbox, modelCall, type Incoming } from "./tools"
import { QuoteStore } from "./store"

const args = process.argv.slice(2)
const ai = args.includes("--ai")
const live = args.includes("--inbox")
const inbox = process.env.AGENTMAIL_INBOX?.trim()
const mailKey = process.env.AGENTMAIL_API_KEY?.trim()
const modelKey = process.env.OPENAI_API_KEY?.trim()
if (args.includes("--help") || args.some(a => !["--ai", "--inbox"].includes(a))) {
  console.log("bun run demo [--inbox] [--ai]\n--inbox   Pick a recent AgentMail email.\n--ai      Use OpenAI to extract fields.")
  process.exit(args.includes("--help") ? 0 : 1)
}
if (live && (!inbox || !mailKey)) {
  console.error("Set AGENTMAIL_INBOX and AGENTMAIL_API_KEY for inbox mode, or run bun run demo for samples.")
  process.exit(1)
}
if (ai && !modelKey) {
  console.error("Set OPENAI_API_KEY or omit --ai for local extraction.")
  process.exit(1)
}

const mail = live ? mailbox(inbox!, mailKey!) : undefined
const store = live ? new QuoteStore(new URL("../collect.sqlite", import.meta.url).pathname, inbox!) : undefined
const venues = sampleVenues()
let selected = 0
const color = process.stdout.isTTY && !process.env.NO_COLOR
const bold = (s: string) => color ? "\x1b[1m" + s + "\x1b[0m" : s
const green = (s: string) => color ? "\x1b[32m" + s + "\x1b[0m" : s
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ")
const fmt = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
const rows = () => store ? [...store.venues().values()] : venues

function display(updated = new Set<string>()) {
  console.log("\n" + bold("    Venue or sender              Fee    Guests   Available"))
  rows().forEach((venue, index) => {
    const fee = latest(venue, "price")?.values.price
    const guests = latest(venue, "capacity")?.values.capacity
    const open = latest(venue, "available")?.values.available
    const name = clean(venue.name).slice(0, 21).padEnd(21)
    const price = (fee === undefined ? "—" : fmt.format(fee)).padStart(9)
    const capacity = String(guests ?? "—").padStart(8)
    const line = `${index === selected ? "›" : " "}${String(index + 1).padStart(2)} ${name} ${price}  ${capacity}   ${open === undefined ? "—" : open ? "Yes" : "No"}`
    console.log(index === selected || venue.replies.some(r => updated.has(r.id)) ? green(line) : line)
  })
  const venue = rows()[selected]
  if (!venue) return console.log("    No imported quotes yet.")
  console.log("\n" + bold(clean(venue.name)) + "  ·  " + (followUp(venue) || "No follow-up needed."))
}

function help() {
  console.log(live ? "mail  list inbox  ·  view 1  preview email  ·  import 1  save quotes" :
    'Type all to update every venue, or paste a reply for the selected row.')
  console.log("1–9  select row  ·  history  see replies  ·  table  show quotes  ·  q  quit")
}

let recent: Awaited<ReturnType<ReturnType<typeof mailbox>["recent"]>> = []
async function listMail() {
  if (!mail) return
  recent = await mail.recent()
  for (const [i, message] of recent.entries()) {
    console.log(`  ${i + 1}  ${message.timestamp.slice(0, 10)} · ${clean(message.subject || "(no subject)")}${store!.has(message.message_id) ? " (imported)" : ""}`)
  }
  if (!recent.length) console.log("No recent incoming mail.")
}

async function apply(reply: Incoming) {
  if (store) {
    const existing = store.venues(reply.thread)
    const quotes = namedQuotes(reply.text, [...existing.values()].map(venue => venue.name))
    if (quotes.length) {
      if (ai) {
        for (const quote of quotes) {
          quote.values = checkedValues(await modelCall(quote.text, modelKey!))
          if (!Object.keys(quote.values).length) throw new Error("Review unclear values for " + quote.name)
        }
      }
      if (!store.save(reply, quotes)) return console.log("Already imported.")
      selected = rows().findIndex(venue => venue.replies.some(r => r.id === reply.id))
      console.log(green("Saved " + quotes.length + " venue quotes from one email."))
      display(new Set([reply.id]))
      return
    }
    if (existing.size > 1) throw new Error("Include the venue name before a colon to update this group.")
  }
  console.log("\n" + bold("Reply") + "  " + clean(reply.text))
  const call = ai ? await modelCall(reply.text, modelKey!) : localCall(reply.text)
  const values = checkedValues(call)
  console.log(bold(ai ? "OpenAI tool call" : "Simulated tool call") + "  record_quote(" + JSON.stringify(JSON.parse(call.arguments)) + ")")
  if (!Object.keys(values).length) return console.log("No clear fields found. The table is unchanged.")
  if (store) {
    if (!store.save(reply, values)) return console.log("Already imported.")
    selected = [...store.venues().keys()].indexOf(reply.thread)
  } else {
    venues[selected].replies.push({ ...reply, values })
  }
  console.log(green("Recorded  " + Object.keys(values).join(", ")))
  display()
}

const samples = ["We can host up to 180 guests.", "Quick correction. Our new fee is $5,800.", "Sorry, June 12 is no longer available."]
let sample = 0
async function handle(line: string) {
  if (line === "help") return help()
  if (line === "table") return display()
  if (line === "history") {
    const venue = rows()[selected]
    if (!venue) return console.log("Import an email first.")
    for (const reply of venue.replies) {
      console.log(clean(reply.text))
      console.log("  →", JSON.stringify(reply.values))
    }
    if (!venue.replies.length) console.log("No quotes yet.")
    return
  }
  if (/^\d+$/.test(line)) {
    const index = Number(line) - 1
    if (!rows()[index]) return console.log("Choose a row in the table.")
    selected = index
    return display()
  }
  if (mail) {
    if (line === "mail" || !line) return listMail()
    const action = line.match(/^(view|import) (\d+)$/)
    const index = Number(action?.[2]) - 1
    const item = recent[index]
    if (!item) return console.log("Type mail, then import followed by an email number.")
    if (action?.[1] === "view") {
      const message = await mail.read(item.message_id)
      for (const part of message.text.split(/\r?\n/)) {
        if (part.trim()) console.log(clean(part))
      }
      return
    }
    if (store!.has(item.message_id)) return console.log("Already imported. No duplicate rows.")
    return apply(await mail.read(item.message_id))
  }
  if (line === "all") {
    if (ai) return console.log("Use the offline demo for all sample venues, or enter one reply at a time.")
    const ids = new Set<string>()
    for (const [index, venue] of venues.entries()) {
      const text = sampleUpdates[index]
      const id = crypto.randomUUID()
      const values = checkedValues(localCall(text))
      venue.replies.push({id, text, values})
      ids.add(id)
    }
    console.log(green("Updated all " + ids.size + " sample venues."))
    return display(ids)
  }
  const text = line || samples[sample++ % samples.length]
  return apply({ id: crypto.randomUUID(), sender: venues[selected].name, thread: String(selected), text, timestamp: Date.now() })
}

console.log("\n" + bold("COLLECT   /   Venue quotes   /   June 12"))
console.log((live ? "AgentMail · " + clean(inbox!) + " · local SQLite" : "Sample inbox · resets on exit") + "  ·  " + (ai ? "OpenAI extraction" : "Local rules"))
if (ai) console.log("Selected reply text goes to OpenAI when you " + (live ? "import an email." : "enter a reply."))
display()
help()
const input = createInterface({ input: process.stdin, output: process.stdout, prompt: "\ncollect › " })
input.prompt()
try {
  for await (const line of input) {
    if (["q", "quit", "exit"].includes(line.trim())) break
    try {
      await handle(line.trim())
    } catch (error) {
      console.error(clean(error instanceof Error ? error.message : "Could not process the reply."))
    }
    input.prompt()
  }
} finally {
  input.close()
  store?.close()
}
