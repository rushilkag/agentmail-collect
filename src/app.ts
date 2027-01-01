import { sampleVenues } from "./samples"
import { fields, followUp, latest, missing, record, type Venue, type Field } from "./collection"

const names = { price: "Fee", capacity: "Guests", available: "Available" }
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })
function element<T extends HTMLElement = HTMLElement>(id: string) {
  return document.getElementById(id) as T
}

function add(parent: HTMLElement, tag: string, text: string) {
  const child = document.createElement(tag)
  child.textContent = text
  parent.append(child)
  return child
}

function format(field: Field, value: number | boolean | undefined) {
  if (value === undefined) return "—"
  if (typeof value === "boolean") return value ? "Yes" : "No"
  return field === "price" ? dollars.format(value) : String(value)
}

function suggestion(venue: Venue) {
  if (latest(venue, "available")?.values.available === false) return "Our plans changed. We're available for 170 guests at $6,900."
  const open = missing(venue)
  if (open.length === 0) return "Quick update. Our revised fee is $6,000."
  const samples = { price: "Our fee is $6,500.", capacity: "We can host up to 180 guests.", available: "June 12 is available." }
  return open.map(field => samples[field]).join(" ")
}

const venues = sampleVenues()
let selected = venues[0]
let column: Field = "price"
const body = element<HTMLTextAreaElement>("body")
const inputs = new Map<Venue, string>()

function render() {
  const rows = element("rows")
  rows.replaceChildren()
  const complete = venues.filter(venue => !missing(venue).length).length
  element("progress").textContent = `${complete} of ${venues.length} resolved`
  for (const venue of venues) {
    const row = add(rows, "tr", "")
    if (venue === selected) row.className = "selected"
    for (const key of ["name", ...fields] as const) {
      const td = add(row, "td", "")
      const text = key === "name" ? venue.name : format(key, latest(venue, key)?.values[key])
      const button = add(td, "button", text)
      if (key !== "name") {
        button.setAttribute("aria-label", `${venue.name}, ${names[key]}, ${text}`)
        if (venue === selected && key === column) button.className = "active"
      }
      button.onclick = () => {
        inputs.set(selected, body.value)
        selected = venue
        column = key === "name" ? "price" : key
        element("notice").textContent = ""
        render()
        const next = rows.children[venues.indexOf(venue)].children[key === "name" ? 0 : fields.indexOf(key) + 1]
        next.querySelector("button")?.focus({ preventScroll: true })
      }
    }
  }

  const source = element("source")
  source.replaceChildren()
  add(source, "p", `${selected.name} · ${names[column]} history`).className = "eyebrow"
  const history = selected.replies.filter(reply => reply.values[column] !== undefined).reverse()
  if (!history.length) add(source, "p", "No reply has supplied this value yet.")
  for (const [i, reply] of history.entries()) {
    const entry = add(source, "div", "")
    add(entry, "strong", format(column, reply.values[column]))
    add(entry, "small", i === 0 ? "Current" : "Previous")
    add(entry, "p", reply.text)
  }
  element("venue").textContent = selected.name
  body.value = inputs.get(selected) ?? suggestion(selected)
  const follow = element("follow")
  follow.replaceChildren()
  const draft = followUp(selected)
  add(follow, "p", draft ? "Suggested email" : "Resolved").className = "eyebrow"
  add(follow, "p", draft || "No follow-up needed.")
}

document.querySelector("form")!.onsubmit = event => {
  event.preventDefault()
  const updated = record(selected, String(selected.replies.length), body.value.trim())
  if (!updated) {
    element("notice").textContent = "No clear values found. Try “We can seat 180 guests.”"
    return
  }
  const received = selected.replies.at(-1)!.values
  column = fields.find(field => received[field] !== undefined)!
  inputs.delete(selected)
  render()
  element("notice").textContent = "Updated " + Object.keys(received).map(field => names[field as Field].toLowerCase()).join(", ") + "."
}

element("reset").onclick = () => location.reload()
render()
