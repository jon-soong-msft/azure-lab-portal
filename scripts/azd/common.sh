# Shared settings for the azd hooks. azd exports its environment (AZURE_*, LAB_*) to every hook.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
STATE="$ROOT/.lab-state/platform"
SUBSCRIPTION_ID="${AZURE_SUBSCRIPTION_ID:?Run this through azd (AZURE_SUBSCRIPTION_ID is not set)}"
PREFIX="${LAB_PREFIX:-labs}"
PLATFORM_RG="rg-$PREFIX-platform"

log() { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33mWARNING: %s\033[0m\n' "$*" >&2; }
need() { command -v "$1" >/dev/null || { echo "Missing required tool: $1" >&2; exit 1; }; }

# Azure CLI on Windows emits CRLF output, and Git Bash would rewrite its /subscriptions/... arguments as file paths.
need az
AZ_COMMAND="$(command -v az)"
az() { MSYS_NO_PATHCONV=1 "$AZ_COMMAND" "$@" | tr -d '\r'; }

"$AZ_COMMAND" account show >/dev/null 2>&1 || { echo "The hooks use the Azure CLI: run 'az login' (same account as azd)." >&2; exit 1; }
