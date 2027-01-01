import { expect, test } from "bun:test"
import { latest, namedQuotes } from "./collection"
import { QuoteStore } from "./store"
import { checkedValues, localCall, mailbox, modelCall } from "./tools"

test("only valid fields can be written and null leaves a prior value untouched", () => {
  expect(checkedValues(localCall("We're fully booked."))).toEqual({ available: false })
  for (const args of [{capacity: -1}, {available: "maybe"}, {price: 5.5}, {thread: "other"}]) {
    const call = { name: "record_quote", arguments: JSON.stringify({ price: null, capacity: null, available: null, ...args }) }
    expect(() => checkedValues(call)).toThrow()
  }
  expect(() => checkedValues({ name: "another_tool", arguments: "{}" })).toThrow()
})

test("process the selected email through the quote function with simulated API responses", async () => {
  const message = {
    message_id: "<a+b@test.invalid>", thread_id: "abc", from: "Venue",
    labels: ["received"], timestamp: "2026-12-31T19:01:00Z",
    extracted_text: "We seat 180 guests.", text: "We seat 180 guests.\n> $5,000?",
  }
  const api = mailbox("demo@test.invalid", "test", (async (url, init) => {
    expect(init?.method ?? "GET").toBe("GET")
    expect(String(url)).toContain("/inboxes/demo%40test.invalid/messages")
    if (String(url).includes("?labels=received")) return Response.json({ messages: [message] })
    expect(String(url)).toEndWith("/%3Ca%2Bb%40test.invalid%3E")
    return Response.json(message)
  }) as typeof fetch)
  const [item] = await api.recent()
  const reply = await api.read(item.message_id)
  const call = await modelCall(reply.text, "test", (async (_, init) => {
    const body = JSON.parse(String(init?.body))
    expect(body.input).toBe(message.extracted_text)
    expect(body.tool_choice.name).toBe("record_quote")
    return Response.json({ output: [{type: "reasoning"}, {type: "function_call", ...localCall(body.input)}] })
  }) as typeof fetch)
  expect(checkedValues(call)).toEqual({capacity: 180})
})

test("replayed and older imports preserve the newest value within a thread", () => {
  const db = new QuoteStore(":memory:", "test")
  try {
    const message = { thread: "a", id: "2", sender: "Venue", timestamp: 2, text: "Updated quote." }
    expect(db.save(message, {price: 5800})).toBe(true)
    expect(db.has(message.id)).toBe(true)
    expect(db.save(message, {price: 6300})).toBe(false)
    db.save({...message, id: "1", timestamp: 1}, {price: 6200, capacity: 180})
    const venue = db.venues().get("a")!
    expect(venue.replies).toHaveLength(2)
    expect(latest(venue, "price")?.values.price).toBe(5800)
    expect(latest(venue, "capacity")?.values.capacity).toBe(180)
  } finally {
    db.close()
  }
})

test("one email saves distinct venues, survives a replay, and supports a named correction", () => {
  const db = new QuoteStore(":memory:", "quotes")
  try {
    const body = [
      "June 12 quotes",
      "Orchard Hall: $5,600 for 160 guests. June 12 is available.",
      "Terrace Club: $6,100 for 200 guests. June 12 is fully booked.",
      "> Old venue: $2,000 for 20 guests.",
    ].join("\n")
    const message = {thread: "group", id: "one", sender: "Coordinator", timestamp: 1, text: body}
    const quotes = namedQuotes(body)
    expect(quotes).toHaveLength(2)
    expect(db.save(message, quotes)).toBe(true)
    expect(db.save(message, quotes)).toBe(false)
    const correction = "Orchard Hall: Our new fee is $5,400."
    const names = [...db.venues("group").values()].map(venue => venue.name)
    db.save({...message, text: correction, id: "two", timestamp: 2}, namedQuotes(correction, names))
    const all = [...db.venues().values()]
    expect(all).toHaveLength(2)
    expect(latest(all[0], "price")?.values.price).toBe(5400)
    expect(latest(all[0], "capacity")?.values.capacity).toBe(160)
    expect(all[1].replies[0].values).toEqual({price: 6100, capacity: 200, available: false})
    expect(all[1].replies[0].text).not.toContain("Orchard Hall")
  } finally {
    db.close()
  }
})

test("a single venue's field labels stay together", () => {
  expect(namedQuotes("Fee: $5,800\nCapacity: 180 guests\nDate: June 12 is available.")).toEqual([])
})
