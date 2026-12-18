#!/usr/bin/env bash
set -euo pipefail
export PATH="/Users/ian/.bun/bin:$PATH"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

# Ensure a Nerd Font Mono renders cleanly in iTerm2 without mutating saved profiles.
if [ -t 1 ] && [ "${TERM_PROGRAM:-}" = "iTerm.app" ] && [ "${BATON_SET_FONT:-1}" = "1" ]; then
  printf '\033]50;%s\007' "${BATON_NERD_FONT:-FiraCodeNFM-Reg 14}"
fi

exec bun run --cwd "$REPO_ROOT/packages/cli" src/index.ts --standalone "$@"
