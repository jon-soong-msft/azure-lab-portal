#!/usr/bin/env bash
# Removes deployment resources and managed lab users, never reused existing accounts.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RG="${RG:-rg-lab-portal}"
STATE="$ROOT/.lab-state/$RG"

read -r -p "Delete resource group '$RG' and its lab users? [y/N] " ok
[[ "$ok" == "y" || "$ok" == "Y" ]] || exit 1

if [[ -f "$STATE/seats.json" ]]; then
  for upn in $(jq -r '.[] | select(.managedUser != false) | .upn | select(. != "")' "$STATE/seats.json"); do
    az ad user delete --id "$upn" 2>/dev/null && echo "deleted $upn" || true
  done
fi

LOCATION=$(az group show -n "$RG" --query location -o tsv 2>/dev/null || true)
ACCOUNTS=$(az cognitiveservices account list -g "$RG" --query "[].name" -o tsv 2>/dev/null || true)

echo "Deleting resource group $RG (this takes a few minutes)..."
az group delete -n "$RG" --yes

# Foundry accounts are soft-deleted; purge so the name and quota are released immediately.
for acct in $ACCOUNTS; do
  az cognitiveservices account purge -g "$RG" -n "$acct" -l "$LOCATION" && echo "purged $acct" || true
done

rm -rf "$STATE"
echo "Teardown complete."
