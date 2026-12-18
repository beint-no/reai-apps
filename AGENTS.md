# ReAI Apps

Use current native toolchains and dependencies without preserving legacy compatibility.

Change printing, recovery or retry behavior only with evidence that the change is needed, never to improve a benchmark.

Use a dedicated worktree under ~/.r-worktrees and a descriptive codex/ branch. Read the app's AGENTS.md before changing its source.
For a new app, follow CONTRIBUTING.md. Register identity in apps.json and reuse the platform build/release tooling.
Apps are English only: no localization resources, translation tables or language switching, and requests send `Accept-Language: en`. Keep user-facing copy concise and factual. Never commit credentials, private keys, signing files, build output, or customer data.

Apple apps use the Swift version in .swift-version, SwiftUI, Observation, strict concurrency, macOS 15+, and arm64 only. No third-party dependencies unless justified.
Keep each app independent. Share release tooling; introduce shared runtime code only when real duplication warrants it.
Read https://app.reai.no/agentsapi/public before changing API calls. ReAI owns permissions and accounting behavior.
Device authorization accepts self-declared app names. Approval chooses one company; tokens remain bound to it.

Windows apps live in windows/; read windows/AGENTS.md and the app module instructions. Shared build tools live in tools/windows.

Web apps, the `apps.reai.no` catalog, and native update feeds (`updates/*.xml` and `updates/*.json`) live in `web/` and are built by `tools/web/build.py`; read `web/AGENTS.md` for architecture and commands.

apps.json is authoritative for app identity and downloadable filename.
For Apple, build affected apps with tools/apple/build.py <app>. Set SWIFT_BIN when the pinned Swift is not the default. For Windows, use tools/windows/build.ps1 -App <app> on Windows and verify x64 startup and packaging in CI.
Never release an ad-hoc Apple build. Release tags use <app>/v<version> and point to a commit merged into main. The Release app action on main chooses the next patch version; build numbers use 235 + GITHUB_RUN_NUMBER to keep Sparkle updates increasing.
The apple-release environment holds signing and notary secrets; PR jobs must never receive them.
App builds run on pull requests, release tags and manual releases only, not on pushes to main: the pull request already built the change, and macOS and Windows runners are the slowest and most expensive.
Sign with hardened runtime, notarize the outer DMG, staple and assess before publishing. See tools/apple/README.md.

Scripts in tools/ declare PEP 723 metadata requiring Python 3.15 and run via uv; CI installs 3.15 with actions/setup-python.
Downloads come only from published, non-prerelease app releases. Do not link to CI artifacts. Apple downloads must be signed and notarized. The owner chose free unsigned Windows ZIP releases; label them clearly and explain SmartScreen/Smart App Control restrictions. Do not add paid signing or Store requirements.
Keep app versions independent. Add new platform folders when they contain a real app.
