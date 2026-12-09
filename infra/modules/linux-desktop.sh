#!/usr/bin/env bash
set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
LAB_USER='__LAB_USERNAME__'
LAB_HOME="$(getent passwd "$LAB_USER" | cut -d: -f6)"
[[ -n "$LAB_HOME" ]] || { echo "Lab user has no home directory" >&2; exit 1; }

APT_OPTS=(-o DPkg::Lock::Timeout=600 -o Acquire::Retries=5 -o Acquire::http::Timeout=30)
# The Azure Ubuntu mirror occasionally stalls or drops connections; retry, then fall back to the main archive.
install_packages() {
  local attempt
  for attempt in 1 2 3 4; do
    if [[ $attempt -eq 4 ]]; then
      echo "Switching to archive.ubuntu.com after repeated mirror failures" >&2
      sed -i 's#http://azure.archive.ubuntu.com/ubuntu#http://archive.ubuntu.com/ubuntu#g' /etc/apt/sources.list.d/*.sources /etc/apt/sources.list 2>/dev/null || true
    fi
    if apt-get "${APT_OPTS[@]}" update && apt-get "${APT_OPTS[@]}" install -y "$@"; then
      return 0
    fi
    if ((attempt < 4)); then
      echo "Package install attempt $attempt failed; retrying in $((attempt * 20)) seconds" >&2
      sleep $((attempt * 20))
    fi
  done
  return 1
}

install_packages --no-install-recommends xfce4 xfce4-terminal xrdp xorgxrdp dbus-x11 curl ca-certificates

WORK="$(mktemp -d)"
trap 'rm -f "$WORK/google-chrome.deb"; rmdir "$WORK"' EXIT
curl --fail --location --retry 5 --retry-all-errors --connect-timeout 30 \
  https://dl.google.com/linux/direct/google-chrome-stable_current_amd64.deb \
  --output "$WORK/google-chrome.deb"
chmod 755 "$WORK"
install_packages "$WORK/google-chrome.deb"

printf '#!/bin/sh\nunset DBUS_SESSION_BUS_ADDRESS\nunset SESSION_MANAGER\nexec startxfce4\n' >"$LAB_HOME/.xsession"
chmod 700 "$LAB_HOME/.xsession"
mkdir -p "$LAB_HOME/Desktop"
cat >"$LAB_HOME/Desktop/Microsoft Foundry.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Name=Microsoft Foundry
Exec=google-chrome --no-first-run https://ai.azure.com
Icon=google-chrome
Terminal=false
EOF
chmod 755 "$LAB_HOME/Desktop/Microsoft Foundry.desktop"
chown "$LAB_USER:$LAB_USER" "$LAB_HOME/.xsession" "$LAB_HOME/Desktop" "$LAB_HOME/Desktop/Microsoft Foundry.desktop"
usermod -a -G ssl-cert xrdp
systemctl enable xrdp
systemctl restart xrdp
systemctl is-active --quiet xrdp
