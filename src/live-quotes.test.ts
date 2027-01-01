import { expect, test } from "bun:test"
import { Inbox, venueForSubject } from "./live-quotes"
import { mailbox } from "./tools"
import { openAIQuote } from "./ai"

const message = {
  id: "first",
  text: "We can host you.",
  thread: "thread",
  timestamp: 1,
  sender: "demo@example.com",
}
const facts = { venue: "Orchard Hall", price: 6000, capacity: 180, available: true }

test("five separate arrivals update five rows once, while a grouped quote stays separate", async () => {
  const db = new Inbox(":memory:", "example")
  const names = ["Grand Hotel", "Riverside", "Lake House", "Royal Gardens", "Union Hall"]
  const messages = [{ message_id: "old", labels: ["received"], subject: "Five venue quotes for June 12" }]
  let reads = 0,
    calls = 0
  const api = mailbox("demo", "test", (async (url) => {
    if (String(url).includes("?")) return Response.json({ messages })
    const id = String(url).split("/").at(-1)!
    reads++
    return Response.json({
      message_id: id,
      thread_id: "thread" + id,
      labels: ["received"],
      from: "demo@example.com",
      timestamp: "2027-01-01T02:10:0" + (id === "old" ? "0" : id) + "Z",
      extracted_text: id === "old" ? "One: $5,000 for 100 guests.\nTwo: $6,000 for 200 guests." : id,
    })
  }) as typeof fetch)
  const engine = {
    name: "test",
    run: async (_: string, id: string) => {
      calls++
      return { venue: "", price: 5000 + Number(id), capacity: 100, available: id !== "3" }
    },
  }
  try {
    for (const [index, name] of names.entries()) {
      messages.unshift({
        message_id: String(index),
        labels: ["received"],
        subject: name + " | June 12 venue quote",
      })
      await db.sync(api)
      expect(db.snapshot().messages.some((m) => m.state === "queued")).toBe(true)
      await Promise.all([db.process(engine), db.process(engine)])
      const { rows } = db.snapshot()
      expect(rows.filter((row) => row.received)).toHaveLength(index + 1)
      expect(rows.find((row) => row.name === name)).toMatchObject({
        price: 5000 + index,
        capacity: 100,
        available: index !== 3,
      })
    }
    await db.sync(api)
    await db.process(engine)
    expect(reads).toBe(6)
    expect(calls).toBe(5)
    expect(db.snapshot().messages.find((m) => m.id === "old")?.state).toBe("multiple")
    expect(venueForSubject("Re: Union Hall | June 12 venue quote")).toBe("Union Hall")
  } finally {
    db.close()
  }
})

test("a new venue and a price revision keep separate sources, and edits reject stale versions", async () => {
  const db = new Inbox(":memory:", "test")
  try {
    db.add(message, "June 12, Orchard Hall")
    db.add(
      { ...message, id: "second", timestamp: 2, text: "Revised fee $5,500." },
      "Re: June 12, Orchard Hall",
    )
    await db.process({
      name: "test",
      run: async (_, text) =>
        text === message.text ? facts : { venue: "", price: 5500, capacity: null, available: null },
    })
    const row = () => db.snapshot().rows.find((r) => r.name === facts.venue)
    expect(row()).toMatchObject({
      price: 5500,
      capacity: 180,
      available: true,
      source: { price: "second", available: "first", capacity: "first" },
    })
    const version = db.snapshot().messages[0].version
    expect(db.change("second", version, { ...facts, price: 5450, capacity: null, available: false })).toBe(1)
    expect(db.change("second", version, facts)).toBe(0)
    expect(row()).toMatchObject({ price: 5450, capacity: 180, available: false })
    expect(() => db.change("second", version + 1, { ...facts, capacity: -1 })).toThrow()
  } finally {
    db.close()
  }
})

test("failed extraction can be retried and malformed or unrelated messages stay out of the table", async () => {
  const db = new Inbox(":memory:", "test")
  try {
    db.add(message, "Orchard Hall")
    db.add({ ...message, id: "empty", text: "" }, "No text")
    await db.process({
      name: "test",
      run: async () => {
        throw new Error("sensitive body")
      },
    })
    const failed = db.snapshot().messages.find((m) => m.id === message.id)!
    expect(failed.state).toBe("failed")
    expect(failed.error).not.toContain("sensitive")
    expect(db.change(message.id, failed.version)).toBe(1)
    await db.process({ name: "test", run: async () => facts })
    expect(db.snapshot().rows.at(-1)?.price).toBe(6000)
    expect(db.snapshot().messages.find((m) => m.id === "empty")?.state).toBe("review")
  } finally {
    db.close()
  }
})

test("OpenAI uses a single strict tool call and rejects invalid numbers", async () => {
  const request = (async (_, init) => {
    const body = JSON.parse(String(init?.body))
    expect(body.store).toBe(false)
    expect(body.tools[0].strict).toBe(true)
    expect(body.tool_choice.name).toBe("record_quote")
    expect(JSON.parse(body.input)).toEqual({ subject: "Venue", text: message.text })
    return Response.json({
      output: [
        { type: "function_call", name: "record_quote", arguments: JSON.stringify({ ...facts, price: -5 }) },
      ],
    })
  }) as typeof fetch
  await expect(openAIQuote("Venue", message.text, "test", "test", request)).rejects.toThrow("Invalid price")
})
