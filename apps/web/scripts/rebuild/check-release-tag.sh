#!/usr/bin/env bash
# Conferência de tag do rebuild diário (Epic 33, story 33.30).
#
# Uso (no cloudbuild.yaml, só quando _REBUILD=true):
#   bash apps/web/scripts/rebuild/check-release-tag.sh <tag-pedida> <servico> <regiao>
#
# Lê RELEASE_TAG do serviço do Cloud Run (gravado pelo deploy de release) e
# falha se for vazio ou diferente da tag pedida. O corpo do agendamento guarda
# a tag: sem esta conferência, um agendamento desatualizado publicaria código
# antigo por cima de um release.
set -euo pipefail

REQUESTED_TAG="${1:-}"
SERVICE="${2:?serviço obrigatório}"
REGION="${3:?região obrigatória}"

LIVE_TAG=$(gcloud run services describe "$SERVICE" --region "$REGION" --format=json \
  | python3 -c 'import json,sys; env=json.load(sys.stdin)["spec"]["template"]["spec"]["containers"][0].get("env",[]); print(next((e.get("value","") for e in env if e["name"]=="RELEASE_TAG"),""))')

echo "[rebuild] tag pedida: '${REQUESTED_TAG}' | tag no ar (RELEASE_TAG de ${SERVICE}): '${LIVE_TAG}'"

if [ -z "$REQUESTED_TAG" ] || [ -z "$LIVE_TAG" ] || [ "$LIVE_TAG" != "$REQUESTED_TAG" ]; then
  echo "[rebuild] ERRO: a tag pedida não é a tag no ar. Nada será publicado."
  exit 1
fi

echo "[rebuild] tag conferida"
