#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.15"
# dependencies = []
# ///
import sys
from build import configuration

app = configuration(sys.argv[1])
connection = 'Open the app, click **Connect to ReAI**, choose a company, and approve in your browser.'
updating = ("While running, ReAI Shipping checks for signed updates every 24 hours on weekdays when idle, downloads them automatically and installs them when you quit. **ReAI Shipping → Check for Updates…** works any day when idle."
            if sys.argv[1] == 'shipping' else
            "While running, ReAI Product Labels checks for signed updates every 24 hours on weekdays when idle, downloads them automatically and installs them when you quit. **ReAI Product Labels → Check for Updates…** works any day when idle."
            if sys.argv[1] == 'product-labels' else
            f"After this initial installation, use **{app['name']} → Check for Updates…** to download and install future updates in the app. No scheduled checks or automatic updates."
            if app.get('sparkle', False) else 'To update, quit the app and replace it in Applications.')
print(f'''Requires Apple Silicon (M1 or newer) and macOS 15 or newer.

1. Download **{app['asset']}** below and open it.
2. Drag **{app['name']}** to **Applications**.
3. {connection}

Signed with our Apple Developer ID and notarized by Apple. No build tools or security-setting changes are needed.
The normal first-open confirmation from macOS may appear.

[App instructions](https://github.com/beint-no/reai-apps/tree/main/{app['path']}) · [All ReAI apps](https://beint-no.github.io/reai-apps/)

{updating} A SHA-256 checksum is included in `SHA256SUMS`.
''')
