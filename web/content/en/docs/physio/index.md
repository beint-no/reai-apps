---
physioGuide: true
title: Try a physiotherapy visit in ReAI Physio
seoTitle: Physiotherapy note example and export guide | ReAI Physio
description: Follow a fictional knee case through four visits. Learn how to finalize a note, append a correction and export monthly totals without patient names.
summary: Use Nora Vik and the other three fictional patients in the app. Only enter made-up information.
---

## Open the preview

[Download ReAI Physio](/desktop/physio/). On Mac, open the DMG and drag the app to Applications. On Windows, extract the full ZIP and open ReAI.Physio.exe. The Windows build is unsigned. Keep security settings enabled if Windows blocks it.

## Complete a note

1. Choose Nora Vik. Open a previous **Visit** to review her goal. Return to the **Draft**.
2. Select pain and function scores from 0 to 10. Select a score again to clear it.
3. Describe activity, examination, assessment and plan. Try changing how far Nora walks down the stairs.
4. Choose a payment method and check the example amounts in whole kroner. **Finalize visit** locks the note and amounts. Use **Add note** to append a dated comment.
5. Use **New visit** to book another half hour or **Reschedule** to move a draft. Each case can have one draft at a time.

## Check the exports

**Monthly summary** includes finalized visits by treatment month. The demo assumes payment at the visit unless you select **Outstanding**. Helfo amounts appear separately as receivables. Choose **Export totals as CSV** and open the file in a spreadsheet. It contains only month, category and amount.

**Export journal** writes an unencrypted JSON file with all example notes. The app encrypts local changes on your computer. It cannot reimport exports. **Reset demo** replaces all local changes with new examples.

## Try a separate workspace

From version 0.1.1 choose **Private practice** in the sidebar to start an empty journal for one practitioner. Use invented data only. The sample cases, bookings and monthly totals remain in the separate demo.

1. Enter a fictional therapist, HPR number, clinic and contact details. Use a unique passphrase of at least 16 characters and store it safely apart from backups. We cannot recover it.
2. Choose **Backup folder** on a separate protected drive. Confirm access and choose **Create workspace**. Review authority after one year. Identity and authority are self-declared.
3. Choose **Direct care** and **Register patient**. Use a unique test identifier. Choose **Insert template** to write a note in Norwegian. Check the draft is saved. **Sign note** locks the original with the practitioner's name and time.
4. Set **Purpose** to **Patient rights** and reopen the record. Record the request and grounds. Use **Append signed correction** to preserve the original. Include reasons and appeal information for refusals.
5. Try **Restrict access**. **Direct care** should be denied. Return to **Patient rights** to review the restriction. Assess deletion separately. It removes the selected entry from the active file only. Handle older backups, decisions and disclosures separately.

**Access log** shows the practitioner, purpose, scope and time in UTC. Check identity, authority and content before saving a copy of signed notes or the log. These text files are unencrypted. Save them to a protected location and document the actual recipient, scope, period and grounds for disclosure.

## Rehearse recovery

Each save updates the day's encrypted RPHY file. Earlier days remain. Choose **Audit & recovery** and **Verify backup** to check readability. Then use **Restore backup** in an empty workspace on another computer with the same passphrase and a new, empty backup folder. Compare the latest note, corrections, restrictions and history. Reconcile later changes and deletions before relying on an older copy.

Connect the backup drive before opening the journal. Check disk space and connectivity if saving fails. Use **Lock now** or leave the workspace idle for five minutes. Unsaved changes may be lost if storage fails.

Keep your current clinical system. This evaluation build does not verify HPR, submit Helfo claims or connect to Helsenettet, Physica or ReAI.
