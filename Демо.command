#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/opt/node22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -f dist/index.html ]]; then npm run build; fi
if ! curl --silent --fail --max-time 2 http://127.0.0.1:4277/ >/dev/null; then
  node scripts/demo.mjs &
  server=$!
  trap 'kill "$server" 2>/dev/null || true' EXIT
  for attempt in {1..50}; do
    if curl --silent --fail --max-time 1 http://127.0.0.1:4277/ >/dev/null; then break; fi
    sleep 0.2
  done
fi
key=$(cat .local/demo.key)
url="http://127.0.0.1:4277/$key"
if [[ "$(curl --silent --max-time 2 --output /dev/null --write-out '%{http_code}' "$url")" != 302 ]]; then
  echo 'Демо не запустилось. Проверьте, свободен ли порт 4277.'
  exit 1
fi
open "$url"
if [[ -n "${server:-}" ]]; then
  echo 'Оставьте это окно открытым до конца показа.'
  wait "$server"
fi
