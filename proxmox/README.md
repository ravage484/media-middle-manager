# Proxmox VE helper script

Files for installing Media Middle Manager in its own LXC container, written for the [community-scripts](https://github.com/community-scripts/ProxmoxVE) helper-script engine.

| File | Purpose |
|---|---|
| `ct/mediamiddlemanager.sh` | Runs on the Proxmox host: creates the container, and handles updates |
| `install/mediamiddlemanager-install.sh` | Runs inside the new container |
| `systemd/` | The units behind the **Update now** button, copied into the container by the install and update scripts |
| `ct/headers/mediamiddlemanager` | The banner. Only needed if the app is ever submitted to the community-scripts repositories; this engine does not read it from here |
| `frontend/public/json/media-middle-manager.json` | Website metadata, also only for a submission |

**The file names have no hyphens on purpose.** The engine derives them from the app name with the spaces removed (`Media Middle Manager` becomes `mediamiddlemanager`), and it looks for exactly `install/mediamiddlemanager-install.sh` and `ct/mediamiddlemanager.sh` (the latter for the `update` command). A hyphenated name makes the install fail with "Could not fetch install/mediamiddlemanager-install.sh".

The engine lives in its own repository (`community-scripts/core`) and can load the `ct/` and `install/` scripts from any location via `COMMUNITY_SCRIPTS_URL`. That is how this project uses it, so **no fork of the community-scripts repository is needed**.

## What it sets up

- Debian 13 unprivileged LXC: 1 vCPU, 1 GB RAM, 4 GB disk (the 1 GB is for the one-time build).
- Node.js 22 (kept on its newest patch by the update command), then `npm ci`, `npm run build` and `npm prune --omit=dev`.
- A systemd service, `media-middle-manager`, listening on port **3001**.
- Your settings and history in `/opt/media-middle-manager_data`, kept outside the app folder so updates never touch them.

## Before you use it

1. **The repository must be public while you install.** Two things are fetched anonymously over the internet: the two scripts from `raw.githubusercontent.com`, and the release tarball inside the container. Both return 404 for a private repository. The engine can use a `GITHUB_TOKEN` for the release lookup, but I could not confirm the token is passed into the container or that it covers the tarball download, so do not rely on it. Make the repo public for the install (you can make it private again afterwards; updates need it public again), or use the manual install in the main README.
2. **Publish a release.** The installer downloads the latest *release*, not the default branch:

   ```bash
   gh release create vX.Y.Z --repo ravage484/media-middle-manager --title "vX.Y.Z" --notes "Release notes here"
   ```
3. Push any script changes to `main` first, because the host script fetches the install script from `main`.

## Running it

On the Proxmox host shell:

```bash
COMMUNITY_SCRIPTS_URL="https://raw.githubusercontent.com/ravage484/media-middle-manager/main/proxmox" bash -c "$(curl -fsSL https://raw.githubusercontent.com/ravage484/media-middle-manager/main/proxmox/ct/mediamiddlemanager.sh)"
```

`COMMUNITY_SCRIPTS_URL` tells the engine where to find `ct/` and `install/`. The engine itself, and the shared `tools.func` (Node.js setup, release download), still come from `community-scripts/core`. Choose **Default** at the prompt for the settings in the table above, or **Advanced** to change CPU, RAM, disk, network and so on.

To change the container defaults without prompts, set the variables on the same line, for example `var_ram=2048 var_disk=8`.

### Running from a local checkout

If you would rather not pull the scripts over the internet, clone the repo on the Proxmox host and point the engine at the folder:

```bash
COMMUNITY_SCRIPTS_ROOT=/root/media-middle-manager/proxmox bash /root/media-middle-manager/proxmox/ct/mediamiddlemanager.sh
```

The engine prefers local files when they exist. The container still downloads the release from GitHub, so the repo must still be public for that step.

## Updating

Press **Update now** under Settings > About in the app, or run `update` in the container console. Either does these, in order:

1. **Updates the container's system packages** (`apt upgrade`) and **Node.js 22 to its newest patch**, every time, even when the app has no new release. A container installed on an older Node (20, which no longer gets security fixes) is moved up to 22, and the database module is rebuilt for it.
2. **If there is a new release:** downloads it to `/opt/media-middle-manager.new` and builds it there while the old version keeps running. Only if that worked is the service stopped, the folders swapped and the service started. A failed update leaves the old version running, and the next `update` tries again.
3. **If there is not:** restarts the service, so it runs on the updated Node.js and packages.

The replaced version stays in `/opt/media-middle-manager.old` until the next update. If a new version builds but does not run, put the old one back:

```bash
systemctl stop media-middle-manager && mv /opt/media-middle-manager /opt/media-middle-manager.bad && mv /opt/media-middle-manager.old /opt/media-middle-manager && systemctl start media-middle-manager
```

### The Update now button

The app runs as the `mmm` user and cannot update itself. The button writes an empty file, `/opt/media-middle-manager_data/update-request`; `media-middle-manager-update.path` sees it and starts `media-middle-manager-update.service`, which runs `update` unattended as root and records how it went in `/var/lib/media-middle-manager-update/status`. If an update fails, `journalctl -u media-middle-manager-update` says why. An unattended update stops rather than ask when the container has less than 1 GB of RAM or its disk is more than 80% full.

A container installed before the button existed gets it the next time you run `update` from the console, once a release that has it is out.

Node 22, not 24, because the database module (`better-sqlite3` 11.x) has prebuilt binaries only up to Node 22. Moving to Node 24 needs a newer `better-sqlite3` first.

According to the engine's source, `update` is a small script written into the container at install time that already contains your `COMMUNITY_SCRIPTS_URL`, so it fetches `ct/mediamiddlemanager.sh` from your repo. If it ever does not, run the full command above instead.

## Notes

- These scripts were syntax-checked, written against the current engine (`community-scripts/core`) and compared with a current Node app's scripts, and the install steps (`npm ci`, build, prune, start with the service's environment variables) were rehearsed on a clean copy. They have **not** been run on a real Proxmox host, so expect to fix something on the first run. If it fails, the engine keeps the container so you can read the install log inside it.
- The first visit to the app asks you to create an account, and until you do, anyone who can reach port 3001 can claim it. To avoid that window, add `Environment=MMM_ADMIN_USER=...` and `Environment=MMM_ADMIN_PASSWORD=...` to the systemd unit before the first start (the install script does not set them).
- To bring an existing install's data into the container, download a **database backup** from the old install (Settings > Import / Export), then restore it in the container's app. In the restore form, give the old install's `secret.key` in the **Key of the backup** field. The keys are re-encrypted under the container's own key, so no key file has to be copied onto the container.
- Stored API keys are encrypted. The key is generated on first start into `/opt/media-middle-manager_data/secret.key`; back that file up separately from the database, or set `Environment=MMM_SECRET_KEY=...` in the systemd unit to keep the key out of the data folder. Without it, the stored keys cannot be recovered.
- The database is SQLite through `better-sqlite3`, a native module. It ships prebuilt binaries for current Node versions, and the install script also installs `build-essential` and `python3` so it can compile the module if no prebuilt one matches (for example on ARM).
- The service runs as its own unprivileged user, `mmm`, not root, and only `/opt/media-middle-manager_data` (mode 700) is writable by it. The unit also sets `NoNewPrivileges`, an empty capability set and `UMask=0077`. It deliberately does not use mount-namespace options such as `ProtectSystem` or `PrivateTmp`, which can stop a service from starting inside an unprivileged LXC container. You can add them if your container supports them (`nesting=1`).
- Forgot your password? Run the reset **as the service user**, so the database files stay owned by it: `cd /opt/media-middle-manager && runuser -u mmm -- env DATA_DIR=/opt/media-middle-manager_data npm run reset-password -- admin "new password"`. Running it as root would leave root-owned files in the data folder that the service could no longer write.
- Failed logins are logged with the client address: `journalctl -u media-middle-manager | grep "\[auth\]"`. The same log is also in the app under Settings > Logs, and as a file at `/opt/media-middle-manager_data/logs/mmm.log`.

## Hardening a container that was installed before this

Containers created from v0.1.1 or earlier run the service as root. New installs and updates do not change the service file, so apply this once inside the container:

```bash
useradd --system --home-dir /opt/media-middle-manager_data --no-create-home --shell /usr/sbin/nologin mmm
```

```bash
chown -R mmm:mmm /opt/media-middle-manager_data && chmod 700 /opt/media-middle-manager_data
```

```bash
sed -i '/^\[Service\]/a User=mmm\nGroup=mmm\nUMask=0077\nNoNewPrivileges=true\nCapabilityBoundingSet=\nAmbientCapabilities=' /etc/systemd/system/media-middle-manager.service && systemctl daemon-reload && systemctl restart media-middle-manager
```

Then check that it runs as the new user and answers:

```bash
ps -o user=,cmd= -C node && curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3001/api/auth/status
```

You should see `mmm` as the user and `200`. If it does not start, `journalctl -u media-middle-manager -n 30` says why; the usual cause is data files still owned by root, which the `chown` above fixes.
