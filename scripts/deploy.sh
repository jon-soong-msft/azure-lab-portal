#!/usr/bin/env bash
# Deploys the full lab: Entra lab users (+TAP), network, Foundry, lab VMs, portal image and Container App.
# Idempotent: re-run to add seats, re-issue TAPs, or ship a new portal/lab version.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RG="${RG:-rg-lab-portal}"
SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-}"
LOCATION="${LOCATION:-eastus2}"
PREFIX="${PREFIX:-lab}"
STUDENT_COUNT="${STUDENT_COUNT:-2}"
VM_SIZE="${VM_SIZE:-Standard_D2s_v5}"
OS_FLAVOR="${OS_FLAVOR:-win11}"
TIME_ZONE="${TIME_ZONE:-UTC}"
AUTO_SHUTDOWN="${AUTO_SHUTDOWN:-1900}"
CREATE_ENTRA_USERS="${CREATE_ENTRA_USERS:-true}"
EXISTING_USER_UPN="${EXISTING_USER_UPN:-}"
TAP_LIFETIME_MINUTES="${TAP_LIFETIME_MINUTES:-480}"
UPN_DOMAIN="${UPN_DOMAIN:-}"
LAB_ENDS_AT="${LAB_ENDS_AT:-}"
ROTATE_ACCESS_CODES="${ROTATE_ACCESS_CODES:-false}"
# false: reuse lab accounts, TAPs and access codes from the saved seat state (no Entra changes).
REFRESH_IDENTITIES="${REFRESH_IDENTITIES:-true}"

STATE="$ROOT/.lab-state/$RG"
mkdir -p "$STATE"
chmod 700 "$ROOT/.lab-state" "$STATE"
umask 077

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
need() { command -v "$1" >/dev/null || { echo "Missing required tool: $1" >&2; exit 1; }; }
need az; need jq; need openssl

# Azure CLI on Windows needs native file paths and emits CRLF output.
AZ_ROOT="$ROOT"
AZ_STATE="$STATE"
AZ_COMMAND="$(command -v az)"
AZ_ARGS=()
[[ -z "$SUBSCRIPTION_ID" ]] || AZ_ARGS=(--subscription "$SUBSCRIPTION_ID")
if command -v cygpath >/dev/null; then
  AZ_ROOT="$(cygpath -w "$ROOT")"
  AZ_STATE="$(cygpath -w "$STATE")"
fi
az() {
  case "$1" in
    ad|rest) "$AZ_COMMAND" "$@" | tr -d '\r' ;;
    *) "$AZ_COMMAND" "$@" "${AZ_ARGS[@]}" | tr -d '\r' ;;
  esac
}

randpw() { echo "Lb$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 18)!7a"; }
randcode() { openssl rand -hex 6 | sed -E 's/(....)(....)(....)/\1-\2-\3/'; }

az account show >/dev/null || { echo "Run 'az login' first." >&2; exit 1; }
if [[ -n "$EXISTING_USER_UPN" && "$STUDENT_COUNT" != "1" ]]; then
  echo "EXISTING_USER_UPN is supported only for a one-seat test." >&2
  exit 1
fi

# ---------- Secrets (generated once, kept locally) ----------
if [[ ! -f "$STATE/secrets.env" ]]; then
  cat >"$STATE/secrets.env" <<EOF
VM_ADMIN_PASSWORD='$(randpw)'
SESSION_SECRET='$(openssl rand -hex 32)'
GUAC_TOKEN_KEY='$(openssl rand -hex 16)'
EOF
fi
# shellcheck disable=SC1091
source "$STATE/secrets.env"

# ---------- Entra lab users + Temporary Access Pass ----------
SEATS="$STATE/seats.json"
[[ -f "$SEATS" ]] || echo '[]' >"$SEATS"

if [[ "$CREATE_ENTRA_USERS" == "true" && "$REFRESH_IDENTITIES" != "false" && -z "$EXISTING_USER_UPN" && -z "$UPN_DOMAIN" ]]; then
  UPN_DOMAIN=$(az rest --url https://graph.microsoft.com/v1.0/domains --query "value[?isDefault].id | [0]" -o tsv)
fi

# Azure CLI's Graph token usually lacks UserAuthenticationMethod.ReadWrite.All.
# Set GRAPH_ACCESS_TOKEN to a delegated token that has it to issue TAPs.
tap_api() {
  local method="$1" url="$2" body="${3:-}"
  if [[ -n "${GRAPH_ACCESS_TOKEN:-}" ]]; then
    curl -sS --fail -X "$method" -H "Authorization: Bearer $GRAPH_ACCESS_TOKEN" \
      -H 'Content-Type: application/json' ${body:+--data "$body"} "$url"
  else
    az rest --method "$method" --url "$url" ${body:+--body "$body"} -o json
  fi
}

issue_tap() {
  local oid="$1" url existing
  url="https://graph.microsoft.com/v1.0/users/$oid/authentication/temporaryAccessPassMethods"
  existing=$(tap_api GET "$url" 2>/dev/null | jq -r '.value[]?.id' || true)
  for id in $existing; do
    tap_api DELETE "$url/$id" >/dev/null
  done
  # Newly created users can take a minute to replicate to the authentication methods API.
  local attempt tap
  for attempt in 1 2 3 4 5 6; do
    tap=$(tap_api POST "$url" "{\"lifetimeInMinutes\": $TAP_LIFETIME_MINUTES, \"isUsableOnce\": false}" 2>/dev/null \
      | jq -r '.temporaryAccessPass // empty' || true)
    [[ -n "$tap" ]] && { echo "$tap"; return 0; }
    sleep 10
  done
  return 1
}

log "Preparing $STUDENT_COUNT lab seats"
for i in $(seq 1 "$STUDENT_COUNT"); do
  seat=$(printf 'student%02d' "$i")
  entry=$(jq --arg s "$seat" '.[] | select(.name == $s)' "$SEATS")
  [[ -n "$entry" ]] || entry='{}'
  if [[ "$REFRESH_IDENTITIES" == "false" ]]; then
    [[ "$entry" != "{}" ]] || { echo "No saved state for $seat; run once with REFRESH_IDENTITIES=true." >&2; exit 1; }
    echo "  reusing saved identity for $seat"
    continue
  fi
  code=$(jq -r '.accessCode // empty' <<<"$entry")
  [[ -n "$code" && "$ROTATE_ACCESS_CODES" != "true" ]] || code=$(randcode)
  upn="" oid="" pw="" secret="" secretType=""

  if [[ -n "$EXISTING_USER_UPN" ]]; then
    upn="$EXISTING_USER_UPN"
    oid=$(az ad user show --id "$upn" --query id -o tsv)
    echo "  using existing user $upn (normal sign-in, no credential changes)"
  elif [[ "$CREATE_ENTRA_USERS" == "true" ]]; then
    upn="${PREFIX}-${seat}@${UPN_DOMAIN}"
    oid=$(az ad user show --id "$upn" --query id -o tsv 2>/dev/null || true)
    pw=$(jq -r '.password // empty' <<<"$entry")
    if [[ -z "$oid" ]]; then
      pw=$(randpw)
      oid=$(az ad user create --display-name "Lab ${seat}" --user-principal-name "$upn" \
        --password "$pw" --force-change-password-next-sign-in false --query id -o tsv)
      echo "  created $upn"
    fi
    if secret=$(issue_tap "$oid") && [[ -n "$secret" ]]; then
      secretType="Temporary Access Pass"
    else
      echo "  WARNING: could not issue a TAP for $upn (needs TAP policy enabled + Authentication Administrator). Falling back to password." >&2
      if [[ -z "$pw" ]]; then
        pw=$(randpw)
        az ad user update --id "$oid" --password "$pw" --force-change-password-next-sign-in false
      fi
      secret="$pw"; secretType="Password"
    fi
  fi

  jq --arg s "$seat" --arg c "$code" --arg u "$upn" --arg o "$oid" --arg p "$pw" --arg t "$secret" --arg tt "$secretType" --arg existing "$EXISTING_USER_UPN" \
    '[.[] | select(.name != $s)] + [{name:$s, accessCode:$c, upn:$u, principalId:$o, password:$p, signInSecret:$t, signInSecretType:$tt, managedUser:($u != "" and $existing == "")}] | sort_by(.name)' \
    "$SEATS" >"$SEATS.tmp" && mv "$SEATS.tmp" "$SEATS"
done
jq "[.[] | select((.name | ltrimstr(\"student\") | tonumber) <= $STUDENT_COUNT) | {name, principalId}]" "$SEATS" >"$STATE/students.param.json"

# ---------- Phase 1: infrastructure ----------
log "Creating resource group $RG in $LOCATION"
az group create -n "$RG" -l "$LOCATION" -o none

common_params() {
  jq -n \
    --arg prefix "$PREFIX" --arg vmSize "$VM_SIZE" --arg os "$OS_FLAVOR" --arg tz "$TIME_ZONE" \
    --arg shut "$AUTO_SHUTDOWN" --arg pw "$VM_ADMIN_PASSWORD" --slurpfile st "$STATE/students.param.json" \
    '{prefix:{value:$prefix}, vmSize:{value:$vmSize}, osFlavor:{value:$os}, timeZoneId:{value:$tz},
      autoShutdownTime:{value:$shut}, vmAdminPassword:{value:$pw}, students:{value:$st[0]}}'
}

log "Phase 1: network, Foundry, lab VMs (10-20 minutes)"
common_params | jq '{"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion:"1.0.0.0", parameters:(. + {deployPortal:{value:false}})}' >"$STATE/phase1.params.json"
az deployment group create -g "$RG" -n lab-infra -f "$AZ_ROOT/infra/main.bicep" \
  -p @"$AZ_STATE/phase1.params.json" --query properties.outputs -o json >"$STATE/outputs.json"

ACR=$(jq -r .acrName.value "$STATE/outputs.json")
ACR_SERVER=$(jq -r .acrLoginServer.value "$STATE/outputs.json")
MODEL=$(jq -r .modelName.value "$STATE/outputs.json")

# ---------- Portal image ----------
TAG="$(date -u +%Y%m%d%H%M%S)"
log "Building portal image $ACR_SERVER/lab-portal:$TAG"
az acr build -r "$ACR" -t "lab-portal:$TAG" "$AZ_ROOT/app" -o none

# ---------- Phase 2: portal ----------
STUDENTS_JSON=$(jq -c --argjson out "$(jq .seats.value "$STATE/outputs.json")" --arg model "$MODEL" '
  [ .[] as $s | ($out[] | select(.name == $s.name)) as $o |
    { id: $s.name, displayName: $s.name, accessCode: $s.accessCode,
      vm: { host: $o.vmIp, resourceId: $o.vmId },
      entra: { upn: $s.upn, signInSecret: $s.signInSecret, signInSecretType: $s.signInSecretType },
      foundry: { project: $o.project, model: $model } } ]' "$SEATS" | base64 -w0)

log "Phase 2: Container Apps portal"
common_params | jq --arg img "$ACR_SERVER/lab-portal:$TAG" --arg ss "$SESSION_SECRET" --arg gk "$GUAC_TOKEN_KEY" --arg sj "$STUDENTS_JSON" --arg end "$LAB_ENDS_AT" \
  '{"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion:"1.0.0.0",
    parameters:(. + {deployPortal:{value:true}, portalImage:{value:$img}, sessionSecret:{value:$ss}, guacTokenKey:{value:$gk}, studentsJson:{value:$sj}, labEndsAt:{value:$end}})}' \
  >"$STATE/phase2.params.json"
az deployment group create -g "$RG" -n lab-portal -f "$AZ_ROOT/infra/main.bicep" \
  -p @"$AZ_STATE/phase2.params.json" --query properties.outputs -o json >"$STATE/outputs.json"
rm -f "$STATE/phase1.params.json" "$STATE/phase2.params.json"

URL=$(jq -r .portalUrl.value "$STATE/outputs.json")
jq -r --argjson n "$STUDENT_COUNT" '["seat","accessCode","labUser"], (.[] | select((.name | ltrimstr("student") | tonumber) <= $n) | [.name, .accessCode, .upn]) | @csv' "$SEATS" >"$STATE/roster.csv"

log "Done"
echo "Portal URL : $URL"
echo "Roster     : $STATE/roster.csv (hand each student their access code)"
column -s, -t <"$STATE/roster.csv" | tr -d '"'
