#!/usr/bin/env bash
# Deploys the shared lab platform: infrastructure, the student portal and instructor backoffice images,
# and their Container Apps. Idempotent; re-run to ship new versions.
#   1. First run: SUBSCRIPTION_ID=... ./scripts/deploy-platform.sh            (infrastructure, then stops)
#   2. One-time Entra setup: (cd admin && npm run bootstrap:entra)            (admin role via PIM)
#   3. Run this script again to build and deploy the apps.
# With azd (azd up), the postprovision hook runs this script with AZD_ENV_NAME set: azd has already deployed the
# infrastructure, so phase 1 reuses its outputs.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SUBSCRIPTION_ID="${SUBSCRIPTION_ID:-}"
LOCATION="${LOCATION:-eastus2}"
PREFIX="${PREFIX:-labs}"
# Optional comma-separated CIDRs allowed to reach the backoffice (Entra sign-in is always required).
ADMIN_IP_RANGES="${ADMIN_IP_RANGES:-}"
# Set to an existing image tag to redeploy settings (for example after the Entra bootstrap) without rebuilding images.
IMAGE_TAG="${IMAGE_TAG:-}"
AZD_ENV_NAME="${AZD_ENV_NAME:-}"

STATE="$ROOT/.lab-state/platform"
mkdir -p "$STATE"
chmod 700 "$ROOT/.lab-state" "$STATE"
umask 077

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
need() { command -v "$1" >/dev/null || { echo "Missing required tool: $1" >&2; exit 1; }; }
need az; need jq; need openssl

# Azure CLI on Windows needs native file paths and emits CRLF output.
AZ_ROOT="$ROOT"
AZ_STATE="$STATE"
if command -v cygpath >/dev/null; then
  AZ_ROOT="$(cygpath -w "$ROOT")"
  AZ_STATE="$(cygpath -w "$STATE")"
fi
AZ_COMMAND="$(command -v az)"
az() { "$AZ_COMMAND" "$@" | tr -d '\r'; }

# Builds an image in ACR without streaming its log: Azure CLI on Windows crashes on non-ASCII log output.
acr_build() {
  local image="$1" context="$2" logfile="$3" run status
  run=$(az acr build --subscription "$SUBSCRIPTION_ID" -r "$ACR" -t "$image" "$context" --no-logs --query runId -o tsv)
  echo "  $image (ACR run $run)"
  while :; do
    status=$(az acr task show-run --subscription "$SUBSCRIPTION_ID" -r "$ACR" --run-id "$run" --query status -o tsv)
    case "$status" in
      Succeeded) return 0 ;;
      Failed | Canceled | Error | Timeout)
        az acr task logs --subscription "$SUBSCRIPTION_ID" -r "$ACR" --run-id "$run" >"$logfile" 2>&1 || true
        tail -40 "$logfile"
        echo "Image build $image $status (full log: $logfile)" >&2
        exit 1
        ;;
    esac
    sleep 10
  done
}

[[ -n "$SUBSCRIPTION_ID" ]] || SUBSCRIPTION_ID=$(az account show --query id -o tsv)
DEPLOYER=$(az ad signed-in-user show --query id -o tsv)
PLATFORM_RG="rg-$PREFIX-platform"

rm -f "$STATE/outputs.json.tmp"
if [[ -n "$AZD_ENV_NAME" ]]; then
  log "Phase 1: platform infrastructure deployed by azd (environment $AZD_ENV_NAME)"
  az deployment sub list --subscription "$SUBSCRIPTION_ID" \
    --query "sort_by([?tags.\"azd-env-name\" == '$AZD_ENV_NAME' && properties.provisioningState == 'Succeeded'], &properties.timestamp)[-1].properties.outputs" \
    -o json >"$STATE/outputs.json.tmp" || true
  if ! jq -e '.acrName.value' "$STATE/outputs.json.tmp" >/dev/null 2>&1; then
    echo "  azd deployment outputs not found; deploying the infrastructure here instead"
    rm -f "$STATE/outputs.json.tmp"
  fi
fi

if [[ ! -f "$STATE/outputs.json.tmp" ]]; then
  # Lab deployments add subnets to the platform VNet; redeploying the VNet itself would remove them.
  VNET_EXISTS=false
  if az network vnet show --subscription "$SUBSCRIPTION_ID" -g "$PLATFORM_RG" -n "vnet-$PREFIX" --query id -o tsv >/dev/null 2>&1; then VNET_EXISTS=true; fi

  log "Phase 1: platform infrastructure in $LOCATION (prefix $PREFIX)"
  az deployment sub create --subscription "$SUBSCRIPTION_ID" --location "$LOCATION" --name "$PREFIX-platform" \
    --template-file "$AZ_ROOT/infra/platform/main.bicep" \
    --parameters location="$LOCATION" prefix="$PREFIX" deployerPrincipalId="$DEPLOYER" deployApps=false vnetExists="$VNET_EXISTS" \
    --query properties.outputs -o json >"$STATE/outputs.json.tmp"
fi
# Replace the outputs only after a successful deployment; other scripts read them.
mv "$STATE/outputs.json.tmp" "$STATE/outputs.json"
out() { jq -r ".$1.value" "$STATE/outputs.json"; }
ACR=$(out acrName)

if [[ ! -f "$STATE/entra.json" ]]; then
  [[ -n "$AZD_ENV_NAME" ]] && exit 0
  log "Next: run the one-time Entra setup, then this script again"
  echo "  (cd admin && npm install && npm run bootstrap:entra)"
  exit 0
fi

# The portal's cookie and console-token keys live in the portal app's own secrets; reuse them so redeploys keep sessions.
# (Key Vault only accepts traffic from the platform VNet, so this script never needs data-plane access to it.)
log "Portal secrets"
portal_secret() {
  az rest --method post --url "https://management.azure.com/subscriptions/$SUBSCRIPTION_ID/resourceGroups/$PLATFORM_RG/providers/Microsoft.App/containerApps/ca-$PREFIX-portal/listSecrets?api-version=2024-03-01" \
    -o json 2>/dev/null | jq -r --arg n "$1" '.value[]? | select(.name == $n) | .value // empty' || true
}
PORTAL_SESSION_SECRET="$(portal_secret session-secret)"
PORTAL_GUAC_TOKEN_KEY="$(portal_secret guac-token-key)"
if [[ ${#PORTAL_SESSION_SECRET} -ne 64 ]]; then PORTAL_SESSION_SECRET="$(openssl rand -hex 32)"; echo "  new session secret"; fi
if [[ ${#PORTAL_GUAC_TOKEN_KEY} -ne 32 ]]; then PORTAL_GUAC_TOKEN_KEY="$(openssl rand -hex 16)"; echo "  new console token key"; fi
export PORTAL_SESSION_SECRET PORTAL_GUAC_TOKEN_KEY

SERVER=$(out acrLoginServer)
if [[ -n "$IMAGE_TAG" ]]; then
  TAG="$IMAGE_TAG"
  log "Using existing images $SERVER/lab-portal:$TAG and $SERVER/lab-admin:$TAG"
else
  log "Compiling the per-lab template"
  az bicep build --file "$AZ_ROOT/infra/lab/lab.bicep" --outfile "$AZ_ROOT/admin/server/assets/lab.json"

  TAG="$(date -u +%Y%m%d%H%M%S)"
  log "Building images $SERVER/lab-portal:$TAG and $SERVER/lab-admin:$TAG"
  acr_build "lab-portal:$TAG" "$AZ_ROOT/app" "$STATE/build-portal.log"
  acr_build "lab-admin:$TAG" "$AZ_ROOT/admin" "$STATE/build-admin.log"
fi

log "Phase 2: portal and backoffice Container Apps"
# The parameters file holds the portal secrets, so it only exists for the duration of the deployment.
trap 'rm -f "$STATE/apps.params.json"' EXIT
jq -n --arg loc "$LOCATION" --arg prefix "$PREFIX" --arg dep "$DEPLOYER" --arg portal "$SERVER/lab-portal:$TAG" --arg admin "$SERVER/lab-admin:$TAG" \
  --arg ips "$ADMIN_IP_RANGES" --slurpfile entra "$STATE/entra.json" \
  '{"$schema":"https://schema.management.azure.com/schemas/2019-04-01/deploymentParameters.json#", contentVersion:"1.0.0.0",
    parameters:{location:{value:$loc}, prefix:{value:$prefix}, deployerPrincipalId:{value:$dep}, deployApps:{value:true}, vnetExists:{value:true},
      portalImage:{value:$portal}, adminImage:{value:$admin}, entra:{value:$entra[0]},
      portalSessionSecret:{value:$ENV.PORTAL_SESSION_SECRET}, portalGuacTokenKey:{value:$ENV.PORTAL_GUAC_TOKEN_KEY},
      adminAllowedIpRanges:{value:($ips | split(",") | map(select(length > 0)))}}}' >"$STATE/apps.params.json"
az deployment sub create --subscription "$SUBSCRIPTION_ID" --location "$LOCATION" --name "$PREFIX-platform-apps" \
  --template-file "$AZ_ROOT/infra/platform/main.bicep" --parameters @"$AZ_STATE/apps.params.json" \
  --query properties.outputs -o json >"$STATE/outputs.json.tmp"
mv "$STATE/outputs.json.tmp" "$STATE/outputs.json"
rm -f "$STATE/apps.params.json"

log "Done"
echo "Student portal : $(out portalUrl)"
echo "Backoffice     : $(out adminUrl)"
echo "Image tag      : $TAG (redeploy settings without rebuilding: IMAGE_TAG=$TAG $0)"
if [[ -z "$(jq -r .labUsersAuId "$STATE/entra.json")" ]]; then
  echo "Lab accounts aren't set up yet: activate an admin role in PIM and run (cd admin && npm run bootstrap:entra), then IMAGE_TAG=$TAG $0."
fi
