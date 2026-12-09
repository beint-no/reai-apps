# ReAI Apps

Free, open-source integrations and desktop apps for [ReAI](https://reai.no), the Norwegian accounting system.

- **Catalog and docs for every app:** [apps.reai.no](https://apps.reai.no/) (English: [apps.reai.no/en/](https://apps.reai.no/en/))
- **Mac and Windows downloads:** [apps.reai.no/desktop/](https://apps.reai.no/desktop/)
- **Which apps exist:** [apps.json](apps.json) is the single source of truth; this README deliberately does not list them.

## Where things live

| Path | What | Read first |
| --- | --- | --- |
| `web/` | apps.reai.no: static catalog built with lyn, plus one Cloudflare Worker serving every web integration under `/app/*` | [web/AGENTS.md](web/AGENTS.md) |
| `web/worker/apps/<slug>/` | One web integration: `index.js` and an `AGENTS.md` linking the vendor's current API docs, version, endpoints and caveats | the folder's `AGENTS.md` |
| `web/content/{nb,en}/` | Catalog and docs pages (Norwegian at `/`, English at `/en/`) | [web/AGENTS.md](web/AGENTS.md) |
| `apple/<app>/`, `windows/<app>/` | Native Mac and Windows apps; each has its own README (install, permissions, storage) and `AGENTS.md` | the app's `README.md` |
| `apps.json` | App identities, paths and download names; build matrices read it | [CONTRIBUTING.md](CONTRIBUTING.md) |
| `site/` | GitHub Pages download site and native update feeds | [AGENTS.md](AGENTS.md) |
| `tools/` | Build, release and deploy tooling for each platform | `tools/<platform>/README.md` |

Repository rules for people and coding agents: [AGENTS.md](AGENTS.md). Adding an app: [CONTRIBUTING.md](CONTRIBUTING.md).

## Build

Scripts run with [uv](https://docs.astral.sh/uv/) and Python 3.15.

```sh
# Web: build, strict typecheck and tests; preview; deploy
npm --prefix web ci
uv run --script tools/web/build.py --offline
(cd web && SESSION_SECRET=$(openssl rand -hex 32) npm exec -- cf dev)
uv run --script tools/web/deploy.py

# Mac (Swift version pinned in .swift-version; app ids from apps.json)
tools/apple/build.py <app>

# Download site
uv run --script site/build.py --offline
```

Windows apps build on Windows or in CI; see [tools/windows/README.md](tools/windows/README.md).

## Release

Merge to `main`, then run the release workflow and pick the app. Versions are chosen automatically.

- Mac: **[Actions → Release app](https://github.com/beint-no/reai-apps/actions/workflows/apps.yml)**, signed and notarized ([details](tools/apple/README.md)).
- Windows: **[Actions → Windows apps](https://github.com/beint-no/reai-apps/actions/workflows/windows.yml)**, free unsigned ZIPs for x64 and ARM64 ([details](tools/windows/README.md)).
- Web changes merged to `main` automatically build, test and deploy to [apps.reai.no](https://apps.reai.no/). Operators can also deploy locally with `tools/web/deploy.py`.

## Connect your own app to ReAI

No registration is needed. Use the OAuth device flow:

1. POST form data to `/oauth/device/authorize` with a self-chosen `client_id` and optional `client_name`.
2. Show `user_code` and open `verification_uri_complete`; the user compares the code, chooses a company and approves.
3. Poll `/oauth/device/token` with `client_id`, `device_code` and `grant_type=urn:ietf:params:oauth:grant-type:device_code`, respecting the returned interval and expiry.
4. Store `access_token` securely, call `/api/me` and send the approved company's id in `X-Tenant-Id`.

The [public API contract](https://app.reai.no/openapi/public) is authoritative. App names are self-declared, not publisher verification.

[Suggest an app](https://github.com/beint-no/reai-apps/issues/new?template=app-idea.yml) · [Report an issue](https://github.com/beint-no/reai-apps/issues) · [MIT license](LICENSE)
