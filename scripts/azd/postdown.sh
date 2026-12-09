#!/usr/bin/env bash
# azd postdown: removes the custom Lab VM Operator role and the platform's Entra objects (backoffice app registration,
# lab accounts and the Lab users administrative unit). Set LAB_KEEP_ENTRA=true to keep the Entra objects.
# Deleting them needs User Administrator and Privileged Role Administrator (or Global Administrator);
# if that fails, activate the roles and run: azd hooks run postdown
source "$(dirname "$0")/common.sh"
need jq

log "Removing the Lab VM Operator ($PREFIX) role"
if az role definition delete --subscription "$SUBSCRIPTION_ID" --name "Lab VM Operator ($PREFIX)" --scope "/subscriptions/$SUBSCRIPTION_ID" -o none 2>/dev/null; then
  echo "  removed"
else
  warn "could not delete the custom role Lab VM Operator ($PREFIX); delete it once nothing uses it"
fi

ENTRA="$STATE/entra.json"
if [[ "${LAB_KEEP_ENTRA:-false}" == "true" || ! -f "$ENTRA" ]]; then
  [[ ! -f "$ENTRA" ]] || echo "Keeping the Entra objects (LAB_KEEP_ENTRA=true). After the next azd up, re-run: (cd admin && npm run bootstrap:entra)"
  rm -f "$STATE/outputs.json" "$STATE"/build-*.log
  exit 0
fi

failed=false
AU=$(jq -r '.labUsersAuId // empty' "$ENTRA")
APP=$(jq -r '.apiClientId // empty' "$ENTRA")
GRAPH=https://graph.microsoft.com/v1.0

# Without working Graph access every lookup below would look like "already deleted"; stop and keep the state instead.
if ! az ad signed-in-user show --query id -o tsv >/dev/null; then
  warn "Microsoft Graph isn't reachable with the Azure CLI sign-in. Run 'az login', then: azd hooks run postdown"
  rm -f "$STATE/outputs.json"
  exit 1
fi

if [[ -n "$AU" ]]; then
  log "Deleting the lab accounts and the Lab users administrative unit"
  if users=$(az rest --url "$GRAPH/directory/administrativeUnits/$AU/members/microsoft.graph.user?\$select=id,userPrincipalName&\$top=999" \
    --query "value[].userPrincipalName" -o tsv 2>/dev/null); then
    count=0
    for upn in $users; do
      if az ad user delete --id "$upn" 2>/dev/null; then count=$((count + 1)); else warn "could not delete $upn"; failed=true; fi
    done
    echo "  $count lab account(s) deleted"
    if az rest --method delete --url "$GRAPH/directory/administrativeUnits/$AU" 2>/dev/null; then
      echo "  administrative unit deleted"
    else
      warn "could not delete administrative unit $AU"; failed=true
    fi
  elif [[ -n "$(az rest --url "$GRAPH/directory/administrativeUnits/$AU" --query id -o tsv 2>/dev/null || true)" ]]; then
    warn "could not list the lab accounts in administrative unit $AU"; failed=true
  fi
fi

if [[ -n "$APP" ]]; then
  log "Deleting the backoffice app registration"
  if [[ -z "$(az ad app show --id "$APP" --query appId -o tsv 2>/dev/null || true)" ]]; then
    echo "  already deleted"
  elif az ad app delete --id "$APP" 2>/dev/null; then
    echo "  deleted $APP"
  else
    warn "could not delete app registration $APP"; failed=true
  fi
fi

if [[ "$failed" == "true" ]]; then
  warn "Some Entra objects remain (details in $ENTRA). Activate User Administrator and Privileged Role Administrator, then run: azd hooks run postdown"
  rm -f "$STATE/outputs.json"
  exit 1
fi
rm -rf "$STATE"
echo "Platform state removed."
