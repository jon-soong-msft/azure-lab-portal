#!/usr/bin/env bash
# azd postprovision: one-time Entra setup (first run only), then builds and deploys the portal and backoffice.
source "$(dirname "$0")/common.sh"

export SUBSCRIPTION_ID PREFIX LOCATION="${AZURE_LOCATION}" AZD_ENV_NAME="${AZURE_ENV_NAME}"
export ADMIN_IP_RANGES="${LAB_ADMIN_IP_RANGES:-}"

# Saves the platform outputs; stops before the apps when the Entra setup hasn't run yet.
bash "$ROOT/scripts/deploy-platform.sh"

if [[ ! -f "$STATE/entra.json" ]]; then
  log "One-time Entra setup (a browser sign-in opens; activate Global Administrator, or Privileged Role Administrator + User Administrator, in PIM first)"
  args=(--pool-size "${LAB_POOL_SIZE:-60}")
  [[ "${LAB_ENTRA_SKIP_ADMIN:-false}" != "true" ]] || args+=(--skip-admin)
  (cd "$ROOT/admin" && npm ci --no-audit --no-fund --loglevel=error && npm run bootstrap:entra -- "${args[@]}")
  bash "$ROOT/scripts/deploy-platform.sh"
fi
