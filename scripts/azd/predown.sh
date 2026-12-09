#!/usr/bin/env bash
# azd predown: deletes every lab of this platform (their subnets keep the platform VNet from being deleted),
# purges their Foundry resources, and removes the backoffice identity's subscription role assignments.
source "$(dirname "$0")/common.sh"
need jq

if [[ "$(az group exists --subscription "$SUBSCRIPTION_ID" -n "$PLATFORM_RG")" != "true" ]]; then
  echo "Platform $PLATFORM_RG not found; nothing to clean up before azd down."
  exit 0
fi

# Each lab has a subnet snet-lab-<id> in the platform VNet and a resource group rg-lab-<id>.
LAB_RGS=()
for subnet in $(az network vnet subnet list --subscription "$SUBSCRIPTION_ID" -g "$PLATFORM_RG" --vnet-name "vnet-$PREFIX" \
  --query "[?starts_with(name, 'snet-lab-')].name" -o tsv 2>/dev/null || true); do
  rg="rg-lab-${subnet#snet-lab-}"
  if [[ "$(az group exists --subscription "$SUBSCRIPTION_ID" -n "$rg")" == "true" ]]; then LAB_RGS+=("$rg"); fi
done

if ((${#LAB_RGS[@]})); then
  log "Labs to delete: ${LAB_RGS[*]}"
  if [[ "${LAB_DOWN_CONFIRM:-}" != "true" ]]; then
    read -r -p "Delete these labs, including their VMs and Foundry resources? [y/N] " ok || ok=""
    [[ "$ok" == "y" || "$ok" == "Y" ]] || { echo "Cancelled (set LAB_DOWN_CONFIRM=true to skip this question)." >&2; exit 1; }
  fi

  ACCOUNTS=()
  for rg in "${LAB_RGS[@]}"; do
    while read -r name location; do
      [[ -z "$name" ]] || ACCOUNTS+=("$rg $name $location")
    done < <(az cognitiveservices account list --subscription "$SUBSCRIPTION_ID" -g "$rg" --query "[].[name, location]" -o tsv)
    az group delete --subscription "$SUBSCRIPTION_ID" -n "$rg" --yes --no-wait
  done
  echo "Deleting ${#LAB_RGS[@]} lab resource group(s) (this takes a few minutes)..."
  for rg in "${LAB_RGS[@]}"; do
    az group wait --subscription "$SUBSCRIPTION_ID" -n "$rg" --deleted --timeout 3600
    echo "  deleted $rg"
  done
  # Foundry resources are soft-deleted; purge them so names and quota are released.
  for a in "${ACCOUNTS[@]}"; do
    read -r rg name location <<<"$a"
    if az cognitiveservices account purge --subscription "$SUBSCRIPTION_ID" -g "$rg" -n "$name" -l "$location" -o none; then
      echo "  purged $name"
    else
      warn "could not purge Foundry resource $name"
    fi
  done
fi

ADMIN_PRINCIPAL=$(az identity show --subscription "$SUBSCRIPTION_ID" -g "$PLATFORM_RG" -n "id-$PREFIX-admin" --query principalId -o tsv 2>/dev/null || true)
if [[ -n "$ADMIN_PRINCIPAL" ]]; then
  log "Removing the backoffice identity's subscription role assignments"
  IDS=$(az role assignment list --subscription "$SUBSCRIPTION_ID" --scope "/subscriptions/$SUBSCRIPTION_ID" \
    --query "[?principalId == '$ADMIN_PRINCIPAL'].id" -o tsv)
  # shellcheck disable=SC2086
  [[ -z "$IDS" ]] || az role assignment delete --subscription "$SUBSCRIPTION_ID" --ids $IDS -o none
  echo "  $(wc -w <<<"$IDS" | tr -d ' ') removed"
fi
