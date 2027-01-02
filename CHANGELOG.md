# Changelog

All notable changes to Media Middle Manager. Versions are the git tags and GitHub releases; the project is in early testing, so expect breaking changes between versions. Dates are when the version was tagged.

## Unreleased

- **Keep** and **Stop keeping** in the Library's bar for selected titles.
- Keeping or un-keeping more than 1000 titles at once (*Select all*) now works.
- On phones and touch screens the Delete button no longer covers the other button on a poster (the *...* menu in the Library, Keep on the Stale tab).
- **Main genre** filter in the Library: one per title, with blends such as Comedy Horror as their own, so Comedy no longer includes horror comedies.
- **Suggested collections** on the Library page: make a Plex collection for a film franchise (Harry Potter, Alien...) or a blended genre (Comedy Horror, Action Comedy...) with one press. Each can optionally be updated with new films automatically (off by default).
- **Kometa** on the Services page: point Kometa's webhooks at the app to see how its last run went.
- A manual install with npm 12 works again. npm 12 skips dependencies' install scripts unless `package.json` allows them, which left the database module unbuilt, so the app crashed on start.
- Vite 5 to 6.4, and a newer `semver` in the lockfile, which clears the `npm audit` warnings.
- **Restart app** button under **Settings > About** on the Proxmox install.

## 0.6.0 (2026-12-30)

- The app checks GitHub for a newer release (at startup and every 12 hours; `MMM_UPDATE_CHECK=false` turns it off) and says so under **Settings > About**, with a dot on Settings in the menu. On the Proxmox install there is an **Update now** button.
- The Proxmox update command builds the new release next to the running one and swaps only if the build worked, so a failed update leaves the old version running. Existing containers need one `update` from the console to get the button.
- Unit tests (`npm test`) for key encryption, sign-in, import and export, the Keep list, preferences, the log and the browser-side helpers.
- Added LICENSE (MIT), CHANGELOG and CONTRIBUTING, and brought the README, SECURITY and Proxmox documents up to date.

## 0.5.1 (2026-11-01)

- **Logs tab** under Settings: read the server log in the app, filter by level, area and text, follow it live, and download the file.
- Proxmox installer and update command move the container to Node.js 22 and keep it on its newest patch.

## 0.5.0 (2026-10-30)

- Structured logging to the console and a rotating file (`DATA_DIR/logs/mmm.log`), with `LOG_LEVEL`, `MMM_LOG_FORMAT` and `MMM_LOG_FILE`.
- History now records queue actions (removing or blocklisting a download) as well as deletions.
- Per-account preference for showing adult content (hidden by default), and more appearance settings.
- A downloading status on titles, and faster Cover Flow.

## 0.4.0 (2026-10-27)

- Overseerr 4K requests and cancelling a request.
- Cover Flow on Home and Discover; cast and actor search.
- New themes, a scale for the Stale list, local-time release dates and clearer status labels.

## 0.3.1 (2026-10-26)

- The library is warmed in the background so the first load is quicker.
- Updated Proxmox helper script header.

## 0.3.0 (2026-10-25)

- **Discover** tab: search, browse and request through Overseerr.
- **Stale** tab of titles nobody has watched in a while, with a **Keep** list to leave titles out of it.
- **Home** with Dashboard and Media layouts and per-service widgets.
- Phone layout with a bottom tab bar.
- Tdarr as a service (connection test), and trailers in a title's window.

## 0.2.0 (2026-10-24)

- Keywords from Overseerr as a library filter, kept current by a check, a schedule or a webhook.
- Delete individual episodes.
- Plex data cache with Collections and Playlists filters, and Recommendations on a title's window.
- Security hardening and user-management improvements.

## 0.1.1 (2026-10-21)

- Restore a database backup from another install using that install's key.
- Proxmox helper script updated for the current community-scripts engine.

## 0.1.0 (2026-10-21)

First release: browse the merged Radarr and Sonarr library, delete across Overseerr, Radarr/Sonarr and qBittorrent, History, SQLite storage with encrypted API keys, sign-in, and database backup and restore.
