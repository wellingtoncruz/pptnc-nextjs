#!/usr/bin/env bash
# Depois de um deploy de release, grava a tag nova no corpo do agendamento do
# rebuild diário (Epic 33, story 33.30).
#
# Uso (no cloudbuild.yaml, só em build de release):
#   bash apps/web/scripts/rebuild/update-rebuild-schedule.sh <tag> <agendamento> <regiao>
#
# - Agendamento inexistente (NOT_FOUND): avisa e sai 0 (o release não depende dele).
# - Qualquer outro erro: sai != 0 e o build fica marcado como falho (o deploy já
#   aconteceu; a falha avisa que o agendamento segue com a tag antiga, e o
#   rebuild seguinte vai parar na conferência de tag).
# Troca só `source.tagName` do corpo; URL, cabeçalhos, conta e substituições
# ficam como o runbook criou.
set -euo pipefail

TAG="${1:?tag obrigatória}"
JOB="${2:?agendamento obrigatório}"
REGION="${3:?região obrigatória}"

ERR_FILE=$(mktemp)
if ! DESC=$(gcloud scheduler jobs describe "$JOB" --location "$REGION" --format=json 2>"$ERR_FILE"); then
  if grep -q "NOT_FOUND" "$ERR_FILE"; then
    echo "[rebuild] agendamento ${JOB} não existe: nada a atualizar"
    exit 0
  fi
  cat "$ERR_FILE" >&2
  exit 1
fi

BODY=$(printf '%s' "$DESC" | python3 -c '
import base64, json, sys
job = json.load(sys.stdin)
body = json.loads(base64.b64decode(job["httpTarget"]["body"]))
if not isinstance(body.get("source"), dict) or "tagName" not in body["source"]:
    sys.exit("[rebuild] ERRO: corpo do agendamento sem source.tagName")
body["source"]["tagName"] = sys.argv[1]
print(json.dumps(body, separators=(",", ":")))
' "$TAG")

gcloud scheduler jobs update http "$JOB" --location "$REGION" --message-body="$BODY" >/dev/null
echo "[rebuild] agendamento ${JOB} aponta para ${TAG}"
