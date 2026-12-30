#!/usr/bin/env bash

# Copyright (c) 2021-2026 community-scripts ORG
# Author: ravage484
# License: MIT | https://github.com/community-scripts/ProxmoxVE/raw/main/LICENSE
# Source: https://github.com/ravage484/media-middle-manager

source /dev/stdin <<<"$FUNCTIONS_FILE_PATH"
color
verb_ip6
catch_errors
setting_up_container
network_check
update_os

msg_info "Installing Dependencies"
$STD apt install -y \
  build-essential \
  python3
msg_ok "Installed Dependencies"

# Node 22 on purpose: the database module (better-sqlite3 11.x) ships prebuilt binaries up to Node 22 only. The update command keeps this
# version on its newest patch, and moves an older container up to it.
NODE_VERSION="22" setup_nodejs

fetch_and_deploy_gh_release "media-middle-manager" "ravage484/media-middle-manager" "tarball"

msg_info "Building Media Middle Manager"
cd /opt/media-middle-manager || exit
$STD npm ci
$STD npm run build
$STD npm prune --omit=dev
msg_ok "Built Media Middle Manager"

msg_info "Creating Service"
# The app runs as its own unprivileged user, not root, so a flaw in it cannot touch the rest of the container.
# Only the data folder is writable by that user; the application files stay owned by root.
id mmm &>/dev/null || useradd --system --home-dir /opt/media-middle-manager_data --no-create-home --shell /usr/sbin/nologin mmm
mkdir -p /opt/media-middle-manager_data
chown -R mmm:mmm /opt/media-middle-manager_data
chmod 700 /opt/media-middle-manager_data
# The hardening below is limited to options that work inside an unprivileged LXC container; mount-namespace options
# (ProtectSystem, PrivateTmp, ...) can stop a service from starting there.
cat <<EOF >/etc/systemd/system/media-middle-manager.service
[Unit]
Description=Media Middle Manager
After=network.target

[Service]
Type=simple
User=mmm
Group=mmm
WorkingDirectory=/opt/media-middle-manager
Environment=NODE_ENV=production
Environment=PORT=3001
Environment=DATA_DIR=/opt/media-middle-manager_data
ExecStart=/usr/bin/node server/index.js
Restart=on-failure
UMask=0077
NoNewPrivileges=true
CapabilityBoundingSet=
AmbientCapabilities=

[Install]
WantedBy=multi-user.target
EOF
systemctl enable -q --now media-middle-manager
msg_ok "Created Service"

# The "Update now" button (Settings > About). The units come with the release; an older release has none.
if [[ -d /opt/media-middle-manager/proxmox/systemd ]]; then
  cp /opt/media-middle-manager/proxmox/systemd/media-middle-manager-update.* /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable -q --now media-middle-manager-update.path
  install -d -m 755 /var/lib/media-middle-manager-update # the app offers the button when this folder exists
fi

motd_ssh
customize
cleanup_lxc
