import { expect, test } from "bun:test"
import { extract, followUp, latest, record, type Venue } from "./collection"

test("a correction replaces only the fee and preserves both sources", () => {
  const venue: Venue = { name: "Lake House", replies: [] }
  record(venue, "a", "We're available at $6,200 for 180 guests.")
  record(venue, "b", "New fee $5,800.\n> We're available at $6,200 for 180 guests.")
  expect(latest(venue, "price")?.values.price).toBe(5800)
  expect(latest(venue, "capacity")?.id).toBe("a")
  expect(venue.replies[0].values.price).toBe(6200)
  expect(record(venue, "a", "We're available at $6,200 for 180 guests.")).toBe(false)
  expect(venue.replies).toHaveLength(2)
})

test("request missing details only until a venue declines", () => {
  const venue: Venue = { name: "Lake House", replies: [] }
  record(venue, "1", "June 12 is available. The price is $6,200.")
  expect(followUp(venue)).toBe("Thanks for the details! How many guests can you accommodate?")
  record(venue, "2", "Sorry, we're no longer available.")
  expect(followUp(venue)).toBe("")
  expect(latest(venue, "available")?.values.available).toBe(false)
})

test("conflicting quotes, deposit amounts and uncertain availability stay unresolved", () => {
  expect(extract("Two packages, $4,000 or $6,000.")).toEqual({})
  expect(extract("The deposit is $500.")).toEqual({})
  expect(extract("We might be available.")).toEqual({})
  expect(extract("The room fits 100 to 200 guests.")).toEqual({})
})
