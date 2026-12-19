# ReAI Physio

Free MIT-licensed preview with four fictional physiotherapy cases. **Never enter real patient information.** This is not a production medical record, billing system or Helfo client.

Open Nora’s draft, compare visits, adjust pain and function, finalize and book a follow-up. [Walkthrough](https://apps.reai.no/en/docs/physio/) · [Downloads](https://apps.reai.no/en/desktop/physio/)

No account or network required. A failed load leaves the file untouched and opens temporary examples. JSON exports include all notes in plain text. CSV contains monthly totals only. Neither export can be imported here. Reset demo replaces local changes. Remove saved exports separately.

On macOS 15+ with Apple Silicon, open the signed and notarized DMG and drag ReAI Physio into Applications. Quit and replace the app to update.

Demo data is encrypted in `~/Library/Application Support/no.reai.physio/demo-v1.dat` using a local Keychain key. Losing that key loses access. To remove, quit, delete the app and its data directory and remove the no.reai.physio offline-demo item from Keychain.
