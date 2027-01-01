#!/bin/zsh
cd "${0:A:h}" || exit 1
export PATH="$HOME/.bun/bin:$PATH"
exec bun run demo --inbox
