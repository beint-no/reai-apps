# Browser PDF password tool

This route adds password protection to an unencrypted PDF entirely in the browser. It uses the pinned `@libpdf/core` package from `web/package.json`, bundled locally with esbuild. The page must never upload PDF bytes, passwords or filenames.

The worker writes AES-256 PDF security data and encrypts metadata. Keep signed and already encrypted documents out of the workflow. Validate output with qpdf during local QA and test recent Safari and Chrome releases on desktop and mobile.
