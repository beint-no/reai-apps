# apps.reai.no (Web platform)

Single-origin, single-Worker web platform hosted on `apps.reai.no`.

## Architecture

- Everything outside `/app/*` is pure static HTML, plain modern CSS and AVIF/SVG assets built with `lyn` (`https://github.com/beint-no/lyn`) and served directly from Cloudflare edge without running the Worker.
- `/app/*` routes to the single Cloudflare Worker (`worker.js`), which dispatches cleanly to encapsulated JS modules under `worker/lib/` and `worker/apps/`.
- Interactive apps are server-rendered with auto-escaping `html\`...\`` tagged templates (`worker/lib/html.js`), HTMX 4 (vendored in `apps/shared/vendor/`) and zero-framework Declarative Shadow DOM Web Components (`worker/lib/ui.js`) to eliminate FOUC.
- ReAI authentication runs strictly server-to-server inside `worker/lib/auth.js`. Access tokens are encrypted with AES-256-GCM inside an `HttpOnly; Secure; SameSite=Lax; Path=/app` cookie and never touch `localStorage` or browser JS.
- Plain modern ESM JavaScript with strict JSDoc (`// @ts-check`, `tsconfig.json` `checkJs: true`, `strict: true`), with native ESM and zero Worker runtime npm dependencies. The isolated DMP certificate page uses a single build-time esbuild bundle for local PDF signing. Never load remote scripts there.
- Modern browser platform only (Baseline Newly Available is encouraged whenever it simplifies or speeds up the site): AVIF images, `@view-transition`, `interpolate-size`, `@starting-style`, `content-visibility`, native CSS nesting, `@layer`, `color-mix()`, Popover API, Invoker Commands (`command`/`commandfor`), Declarative Shadow DOM, Web Crypto and native ESM. Never add polyfills or legacy fallbacks; outdated browsers receive a notice to update.

## Commands

```sh
# Install dev-only JSDoc type-checking dependencies once
npm --prefix web ci

# Build catalog (offline placeholders), lint generated and Worker pages, check API calls and run tests
tools/web/build.py --offline

# Local preview (static catalog + Worker SSR/HTMX apps) with a throwaway session secret
(cd web && SESSION_SECRET=$(openssl rand -hex 32) wrangler dev -c sky.toml)

# Deploy to apps.reai.no with sky, `go install github.com/beint-no/sky/cmd/sky@latest` (requires CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID and SESSION_SECRET set on the Worker)
tools/web/deploy.py
```

## Build checks

`tools/web/build.py` runs the full shared `reai-site-lint` registry against this repository, the
Lyn output, browser assets and offline HTML rendered by every app entry route. It lints first-party JS;
third-party scripts under `apps/shared/vendor/` ship as published. Use `npm --prefix web run lint -- -live`
after building for the same optional live probes used by other sites.

The ReAI query check (`npm --prefix web run lint:api`) fetches the live Public API contract from
`https://app.reai.no/agentsapi/public/catalog` (override with `REAI_SPEC_URL`) and checks Worker call sites
against it directly. Use the `query` option for ReAI parameters; values that repeat use arrays in this option.

## Production deployment

The Web platform workflow verifies pull requests offline. A push to main touching `web/`, `tools/web/`, `apps.json` or the workflow itself builds the catalog with published releases, runs the checks and deploys that commit and its verified assets. The `web-production` GitHub environment accepts only the main branch and supplies `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` to the deployment step. The token has Editor access to the individual `apps-reai-no` Worker. The Worker is configured in `web/sky.toml` and deployed with [sky](https://github.com/beint-no/sky), pinned with its checksum in the workflow, so Worker code, assets and Durable Objects ship together. CI passes `--skip-routes`, which keeps the existing custom domain without zone access. Operators can apply domain changes with the local deployment command and zone access.

## Production secrets

`SESSION_SECRET`, `VIPPS_ACCOUNTING_CLIENT_ID` and `VIPPS_ACCOUNTING_CLIENT_SECRET` are listed in `secrets.required` in `web/sky.toml`, so a deploy fails if the Worker does not have them. To set or rotate one, pass the value on stdin:

```sh
openssl rand -hex 32 | sky secret put SESSION_SECRET --name apps-reai-no
```

The Worker generates a throwaway `SESSION_SECRET` itself only when the request URL is `localhost` or `127.0.0.1`. Any other host fails closed if `SESSION_SECRET` is unset. `VIPPS_ACCOUNTING_CLIENT_ID` and `VIPPS_ACCOUNTING_CLIENT_SECRET` are ReAI's Vipps MobilePay accounting partner keys used by `/app/vipps/`.

## Languages and front page

- Norwegian (`nb`) is the default language and is served at `/`; English lives under `/en/`. In Markdown, write links without a language prefix (`/web-apps/vipps/`); lyn resolves them to the page's own language.
- `/app/*` Worker apps are English and link to the English catalog (`/en/`, `/en/web-apps/`, `/en/docs/`).
- The front page's curated "most used systems by industry" list lives in `data/popular.json`. Keep it to the most used Norwegian systems (about 4 to 6 per industry) and point each entry at an existing `/web-apps/<slug>/` page.
- Switching accounting system is handled by people: link to ReAI's contact page instead of promoting the switcher apps above the fold.

## Integrations

- Each app lives in its own folder, `web/worker/apps/<slug>/`, with `index.js` (exports `handle`) and `AGENTS.md`. Read the folder's `AGENTS.md` before changing an integration.
- `AGENTS.md` links the vendor's current API documentation and records the API version, auth, endpoints used, ReAI endpoints and caveats. Update it in the same change as the code, including the "Last verified" date.
- Use only documented endpoints on the newest API version, with server-side filtering and paging; never invent hosts, paths or fields. Build only for active vendors whose customers can get an API key (or a documented export when no API exists).
- Shared helpers belong in `web/worker/lib/`; apps never import from another app's folder. Payment provider settlements use `settlement-voucher.js` for one review voucher per settlement.
