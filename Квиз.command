#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="$HOME/.local/opt/node22/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [[ ! -f dist/index.html ]]; then npm run build; fi
typeset -a children
children=()
function stop_quiz_servers() {
  for child in "${children[@]}"; do kill -TERM "$child" 2>/dev/null || true; done
}
trap stop_quiz_servers EXIT
if ! curl -fsS --max-time 2 http://127.0.0.1:4278/api/health >/dev/null 2>&1; then
  ip=$(ipconfig getifaddr en0 || true)
  if [[ -n "$ip" ]]; then export NYB_PUBLIC_URL="http://$ip:4278"; fi
  node --import tsx scripts/quiz.ts &
  children+=($!)
fi
if ! curl -fsS --max-time 2 http://127.0.0.1:4277/ >/dev/null 2>&1; then
  node scripts/demo.mjs &
  children+=($!)
fi
for attempt in {1..100}; do
  if curl -fsS --max-time 1 http://127.0.0.1:4278/api/health >/dev/null 2>&1; then break; fi
  sleep 0.2
done
curl -fsS --max-time 2 http://127.0.0.1:4278/api/health | node -e "let h=JSON.parse(require('fs').readFileSync(0));if(h.readyQuestions!==44||h.missingMedia)process.exit(1);console.log('Готовы все 44 задания')"
key=$(cat .local/quiz/launch.key)
open "http://127.0.0.1:4278/$key/host"
open "http://127.0.0.1:4278/$key/tv"
if (( ${#children} )); then
  echo 'Оставьте это окно открытым до конца игры.'
  wait
fi
