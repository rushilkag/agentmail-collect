import { record, type Venue } from "./collection"

const fixtures = [
  ["Lake House", "June 12 is available. Our rental is $6,200 for the day."],
  ["Grand Hotel", "We're available on June 12. The fee is $8,500 and we can seat 250 guests."],
  ["Royal Gardens", "Unfortunately, we're fully booked that weekend."],
  ["Union Hall", "Our fee is $5,900. The hall fits 150 guests.", "We revised the quote to $5,400."],
  ["Riverside", ""],
]

export const venueNames = fixtures.map(([name]) => name)

export function sampleVenues(): Venue[] {
  return fixtures.map(([name, ...texts]) => {
    const venue: Venue = { name, replies: [] }
    texts.forEach((text, index) => record(venue, String(index), text))
    return venue
  })
}

export const sampleUpdates = [
  "We can host 180 guests for $5,800.",
  "Our revised fee is $8,150 and the ballroom fits 260 guests.",
  "We are fully booked. The fee is $7,450 for 225 guests.",
  "June 12 is available. We can seat 165 guests for $5,250.",
  "We're available for $6,400 with space for 210 guests.",
]
