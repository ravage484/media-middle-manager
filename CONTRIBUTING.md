# Contributing

Thanks for helping. The project is in early testing, so small, focused changes are easiest to review. For anything large, open an issue first to agree on the approach.

For security problems, do **not** open an issue; see [SECURITY.md](SECURITY.md).

## Setup

Requires Node.js 20 or newer (22 recommended; not 24 yet, see the [README](README.md#manual)).

```bash
git clone https://github.com/ravage484/media-middle-manager.git
cd media-middle-manager
npm ci
npm run dev
```

The UI runs on <http://localhost:5173> with hot reload and proxies `/api` to the server on port 3001. Data goes to `./data` (set `DATA_DIR` to use another folder). Use throwaway titles when testing delete features, because they remove real files.

| Command | Does |
|---|---|
| `npm run dev` | Server (restarts on change) and Vite together |
| `npm run build` | Production build into `dist/` |
| `npm start` | Serve the built app on port 3001 |
| `npm test` | Unit tests (Node's built-in test runner, no extra dependencies) |
| `npm run reset-password -- <user> "<password>"` | Set or create an account |

### Tests

`npm test` runs everything in [test/](test/) and takes about ten seconds. Each file runs in its own process, and files that touch the server import `test/support/env.js` first, which points `DATA_DIR` at a throwaway folder, so a test never reads or changes your real data. To run one file: `node --test test/lib.test.js`.

| File | Covers |
|---|---|
| `secrets.test.js` | Encryption of API keys: round trip, key sources, tampering, values bound to their row |
| `auth.test.js` | Sign-in over real HTTP: setup rules, sessions and cookies, password change, login lockout, old hashes, same-origin check |
| `lib.test.js` | Service validation, export, and import (merge, replace, repeat imports, bad files) against a real SQLite database |
| `keep-prefs.test.js` | The Keep list and per-account preferences |
| `log.test.js` | Log format, forged-line protection, the Logs tab's reader, request logging |
| `tmdb.test.js`, `widgets-util.test.js` | The cleaning of data that comes from other services |
| `updates.test.js` | The release check, and the Update now request and its states |
| `install.test.js` | Every dependency with an install script is allowed to run it |
| `client.test.js` | Browser-side helpers that are plain functions: stale scale, status badges, dates, themes |

Calls to Radarr, Sonarr and the other services, and the React screens, are not covered yet. When you fix a bug or add a rule, add a test next to the ones above. The native database module is built for one Node version: if the tests fail with `NODE_MODULE_VERSION`, run `npm rebuild better-sqlite3` with the Node you test on.

For anything the tests do not cover, check your change in the running app and say how you tried it in the pull request.

## Where things are

See [Project layout](README.md#project-layout) in the README. Adding a Home widget for a service is described in [Adding widgets for a service](README.md#adding-widgets-for-a-service).

## Guidelines

- **Keep secrets out of everything.** API keys, passwords and tokens stay on the server, are never sent to the browser unmasked, and never go into the log, an error message or a URL.
- **Validate on the server.** Anything that changes a service takes ids rather than free text, goes through the validators in `server/`, and needs a confirm step in the UI when it deletes or is hard to undo.
- **A failing service fails alone.** Show the error for that section and let the rest of the page load.
- **A dependency with an install script** also needs its name under `allowScripts` in `package.json`, or npm 12 skips the script. A test checks this.
- **No new dependency without a reason.** The app works offline (fonts are bundled), so avoid anything that loads from a CDN.
- **Match the existing style** (ES modules, no TypeScript, comments that say why).
- **Update the docs** in the same change: the README for user-visible behaviour, new environment variables or endpoints, and [CHANGELOG.md](CHANGELOG.md) under an "Unreleased" heading.

## Pull requests

Branch from `main` (the maintainer works on a `dev` branch), keep each pull request to one change, and describe what it does and how you tried it. GitHub runs `npm test` and `npm run build` on every pull request ([ci.yml](.github/workflows/ci.yml)); both should pass before merging. By contributing you agree your work is released under the [MIT License](LICENSE).

## Releasing (maintainer)

1. Bump `version` in `package.json` (and `package-lock.json`), and move the "Unreleased" changelog entries under the new version.
2. Merge to `main`, then publish a GitHub release with a `vX.Y.Z` tag. The Proxmox installer and update command download the latest *release*, not the branch.
