#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.bun/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
url=http://127.0.0.1:4381/
ready() {
  curl -fsS --max-time 1 "$url" 2>/dev/null | grep -q '<title>Venue quotes</title>'
}
if ready; then
  open "$url"
  exit 0
fi
(
  for attempt in {1..100}; do
    if ready; then
      open "$url"
      break
    fi
    sleep 0.2
  done
) &
exec bun run live
