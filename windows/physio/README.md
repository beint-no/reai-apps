# ReAI Physio

Free preview with four fictional physiotherapy cases under the [ReAI Open Source License](../../LICENSE). **Never enter real patient information.** This is not a production medical record, billing system or Helfo client.

Open Nora’s draft, compare visits, adjust pain and function, finalize and book a follow-up. [Walkthrough](https://apps.reai.no/en/docs/physio/) · [Downloads](https://apps.reai.no/en/desktop/physio/)

No account or network required. A failed load leaves the file untouched and opens temporary examples. JSON exports include all notes in plain text. CSV contains monthly totals only. Neither export can be imported here. Reset demo replaces local changes. Remove saved exports separately.

On Windows 11 25H2+ (x64), extract the unsigned ZIP and open ReAI.Physio.exe. Windows may warn about an unknown publisher or block the app. Verify the source and keep security settings enabled. To update, quit and extract the new release into a new folder.

Windows protects the demo in `%LOCALAPPDATA%\ReAI\Physio` for your Windows user. To remove, quit, delete the extracted folder and the local data directory.

## Private practice evaluation

Use fictional data only. This is a separate single-operator workspace. The identity and HPR number are self-declared. Locking a note attributes it to that authenticated session. The access log is stored with the record and has no independent external witness. A person with the passphrase and copies of the files could replace them. Never share the credential.

The encrypted private-v1.rphy file lives beside demo-v1.dat. A successful commit also replaces today's encrypted snapshot in the chosen folder. Prior UTC days remain. Use a separate protected drive, archive offline copies and keep the passphrase separately. The app cannot recover a forgotten passphrase. If saving fails, stop and compare the primary and backup copies before resuming. Do not overwrite a divergent copy. Restore only to an empty workspace using a fresh backup folder. Test recovery and reconcile subsequent corrections and deletions. Signed note and log exports are plain text.

The RPHY01 format uses a 16-byte salt, PBKDF2-HMAC-SHA256 with 600,000 iterations, a 256-bit key and AES-GCM with a fresh 12-byte nonce and 16-byte tag. The six-byte header and salt are authenticated. Both platforms read the same encrypted JSON. Keep the primary and backups out of source control, shared folders and consumer cloud sync. Removing the demo leaves this workspace and its backups intact.
