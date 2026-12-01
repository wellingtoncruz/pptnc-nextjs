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

# Sem python3 (a imagem cloud-sdk:latest não traz mais): env achatado em CSV.
ENV_CSV=$(gcloud run services describe "$SERVICE" --region "$REGION" \
  --flatten='spec.template.spec.containers[0].env' \
  --format='csv[no-heading](spec.template.spec.containers[0].env.name,spec.template.spec.containers[0].env.value)')
LIVE_TAG=$(printf '%s\n' "$ENV_CSV" | awk -F, '$1=="RELEASE_TAG"{print $2}')

echo "[rebuild] tag pedida: '${REQUESTED_TAG}' | tag no ar (RELEASE_TAG de ${SERVICE}): '${LIVE_TAG}'"

if [ -z "$REQUESTED_TAG" ] || [ -z "$LIVE_TAG" ] || [ "$LIVE_TAG" != "$REQUESTED_TAG" ]; then
  echo "[rebuild] ERRO: a tag pedida não é a tag no ar. Nada será publicado."
  exit 1
fi

echo "[rebuild] tag conferida"
