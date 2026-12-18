Native macOS time tracker for the ReAI public API. No third-party dependencies.
Keep credentials in Keychain, networking in actors, and timer/accounting behavior on ReAI.
Read https://app.reai.no/agentsapi/public before changing API calls. Every tenant request needs X-Tenant-Id.
Persist the exact start request UUID or stop timer ID before sending; never silently retry a mutation with a new identity.
From the repository root, build/package with `tools/apple/build.py time-tracker`. Follow the shared release instructions in tools/apple/README.md.
