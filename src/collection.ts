export const fields = ["price", "capacity", "available"] as const
export type Field = typeof fields[number]
export type Values = { price: number; capacity: number; available: boolean }
export type Reply = { id: string; timestamp?: number; text: string; values: Partial<Values> }
export type Venue = { name: string; replies: Reply[] }

export function latest(venue: Venue, field: Field) {
  return venue.replies.findLast(reply => reply.values[field] !== undefined)
}

export function missing(venue: Venue) {
  if (latest(venue, "available")?.values.available === false) return []
  return fields.filter(field => !latest(venue, field))
}

export function followUp(venue: Venue) {
  const questions = {
    price: "What is the total venue fee?",
    capacity: "How many guests can you accommodate?",
    available: "Is June 12 available?",
  }
  const open = missing(venue)
  if (!open.length) return ""
  const greeting = venue.replies.length ? "Thanks for the details!" : "We're planning a June 12 event."
  return [greeting, ...open.map(field => questions[field])].join(" ")
}

// Deliberately narrow demo parser. Conflicting values stay out of the table.
function oneNumber(matches: Iterable<RegExpExecArray>) {
  const numbers = new Set(Array.from(matches, match => Number(match[1].replaceAll(",", ""))))
  if (numbers.size !== 1) return
  const [value] = numbers
  if (Number.isSafeInteger(value) && value >= 0) return value
}

export function extract(text: string): Partial<Values> {
  const values: Partial<Values> = {}
  const body = text.split(/^On .+ wrote:|^-----Original Message-----/im)[0]
    .replace(/^\s*>.*$/gm, "")
    .replaceAll("’", "'")
  const price = oneNumber(body.matchAll(/\$\s*(\d{1,3}(?:,\d{3})+|\d+)\b(?![.,]\d)/g))
  const capacity = oneNumber(body.matchAll(/\b(\d{1,3}(?:,\d{3})+|\d+)\s*(?:guests|people|seats)\b/gi))
  if (price !== undefined && !/per (?:person|guest)|deposit|\$\s*[\d,]+\s*[-–]/i.test(body)) values.price = price
  if (capacity && !/\d\s*(?:-|–|to)\s*\d+\s*(?:guests|people|seats)/i.test(body)) values.capacity = capacity
  const negative = /\b(?:not available|no longer available|unavailable|fully booked|already booked|aren't available|isn't available)\b/gi
  const no = negative.test(body)
  const yes = /\b(?:we're|we are|is|we'll be|still) available\b|^available\b/im.test(body.replace(negative, ""))
  if (no !== yes && !/\b(?:maybe|might|possibly|tentative|unsure)\b|\?/i.test(body)) values.available = yes
  return values
}

export function record(venue: Venue, id: string, text: string) {
  if (venue.replies.some(reply => reply.id === id)) return false
  const values = extract(text)
  if (!Object.keys(values).length) return false
  venue.replies.push({ id, text, values })
  return true
}

// A coordinator can send a list of quotes in a single email. Keep each
// venue's source line attached to its values and ignore quoted replies.
export type NamedQuote = { name: string; text: string; values: Partial<Values> }

export function namedQuotes(text: string, knownNames: string[] = []): NamedQuote[] {
  const lines = text.split(/^On .+ wrote:|^-----Original Message-----/im)[0].split(/\r?\n/)
  const quotes: NamedQuote[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const match = line.trim().match(/^(?:[-*•]\s+)?([\p{L}\d][\p{L}\d .&'’-]{0,64}):\s+(.+)$/u)
    if (!match) continue
    const name = match[1].trim()
    if (/^(?:price|fee|total|capacity|guests|availability|date|subject|from|to|sent|cc|cost|quote|venue|time|note|update)$/i.test(name)) continue
    const values = extract(match[2])
    if (!Object.keys(values).length) continue
    const key = name.toLowerCase()
    if (seen.has(key)) throw new Error("Multiple quotes for " + name + ". Review the email before importing.")
    seen.add(key)
    quotes.push({name, text: line.trim(), values})
  }
  if (quotes.length >= 2 || (quotes.length === 1 && knownNames.some(n => n.toLowerCase() === quotes[0].name.toLowerCase()))) {
    return quotes
  }
  return []
}
