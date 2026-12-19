#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.15"
# dependencies = []
# ///
import sys
from build import configuration

app = configuration(sys.argv[1])
connection = 'Open the app, click **Connect to ReAI**, choose a company, and approve in your browser.'
if sys.argv[1] == 'physio':
    connection = 'Open a fictional case. This offline preview needs no account. **Never enter real patient data.**'
elif sys.argv[1] == 'terminal-check':
    connection = 'Open the app and click **Run self-test**. The self-test uses no account. A SmartPOS pilot paired to a live server can move real money.'
updating = ("While idle, the app checks for signed updates every 24 hours on weekdays, downloads them automatically "
            "and installs them when you quit. Use **Check for Updates…** in the app any day when idle."
            if app.get('sparkle', False) else 'To update, quit the app and replace it in Applications.')
print(f'''Requires Apple Silicon (M1 or newer) and macOS 15 or newer.

1. Download **{app['asset']}** below and open it.
2. Drag **{app['name']}** to **Applications**.
3. {connection}

Signed with our Apple Developer ID and notarized by Apple. No build tools or security-setting changes are needed.
The normal first-open confirmation from macOS may appear.

[App instructions](https://github.com/beint-no/reai-apps/tree/main/{app['path']}) · [All ReAI apps](https://apps.reai.no/en/desktop/)

{updating} A SHA-256 checksum is included in `SHA256SUMS`.
''')
