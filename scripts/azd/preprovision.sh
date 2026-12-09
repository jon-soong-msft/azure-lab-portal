#!/usr/bin/env bash
# azd preprovision: checks tools and tells the template whether the platform VNet exists, so redeploys keep lab subnets.
source "$(dirname "$0")/common.sh"
need jq; need openssl; need node; need npm

exists=false
if az network vnet show --subscription "$SUBSCRIPTION_ID" -g "$PLATFORM_RG" -n "vnet-$PREFIX" --query id -o tsv >/dev/null 2>&1; then exists=true; fi
azd env set LAB_VNET_EXISTS "$exists"
echo "Platform $PLATFORM_RG (VNet exists: $exists)"
