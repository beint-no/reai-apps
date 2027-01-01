# ReAI Time Tracker

A macOS menu-bar app for starting and stopping your ReAI timesheet timer.

## Install

Requires **Apple Silicon (M1 or newer)** and **macOS 15 or newer**. Intel Macs are not supported.

1. [Download Time Tracker](https://apps.reai.no/en/desktop/time-tracker/).
2. Open **ReAI-Time-Tracker-Apple-Silicon.dmg** and drag **ReAI Time Tracker.app** into Applications.
3. Open the app. Published downloads are Developer ID signed and Apple-notarized. No build tools or security-setting changes are needed.
4. Click **Connect to ReAI**, sign in in your browser, compare the approval code, choose a company, and approve.
5. Optionally select a project and activity, then click **Start tracking**. Use **Stop & save** when finished.

Your account needs a linked employee, timesheet read/write access, and time tracking enabled in the company.
Project tracking also requires project access. No app registration or API-key copying is needed.

To update, quit the app and replace it in Applications with the latest download.

## Timer behavior

- ReAI stores the timer. Closing the app, sleep, or losing your connection does not stop it.
- Stop saves immediately when ReAI confirms it; there is no periodic timesheet save while running.
- The app reads timer status every 30 seconds. Use **Refresh** to check immediately. Refresh an already-open ReAI timesheet to see changes.
- ReAI stops timers after 10 hours and splits time at Europe/Oslo midnight.
- Only completed whole minutes are saved: 0:59 saves nothing, 1:00 saves 1 minute, 1:59 saves 1 minute. Seconds do not carry between sessions.
- The timer counts down to the first saved minute and previews what Stop will save. ReAI’s response confirms the actual result.
- Minutes accumulate in matching unedited, unbilled timesheet rows; hours are shown with two decimals.
- If a request is interrupted, **Retry saved request** safely confirms its result without duplicating time.
  Pending requests survive restarting the app and require the original account and company.
- To use another company, disconnect and connect again. Existing timers keep running.

Choose **Without a project** for general work, or search for a project/sub-project and optional activity.
**Recent work** starts a previous selection with one click; selections are scoped to your account and company.
**Command + Return** starts/stops while the tracker is focused. **Open timesheet** opens the connected company for review, notes and corrections.

This app tracks your own time. Edit timesheets or track for another employee in ReAI.

## Access and privacy

The app connects directly to `https://app.reai.no`. It has no analytics.
Your password stays in the browser; the resulting access key is stored in macOS Keychain on this device.
The key is restricted to the company chosen during approval, with your existing API permissions, until revoked.

**Disconnect** removes the local key. It does not stop timers or revoke server access.
Revoke the key in [ReAI profile → Access tokens](https://app.reai.no/user/profile#user-access-tokens).
Pending requests and recent-work metadata are stored under `~/Library/Application Support/ReAI Time Tracker/`; it contains no access key.

## Development

From the repository root, with the Swift version in [.swift-version](../../.swift-version) and Apple's macOS SDK installed:

```sh
tools/apple/build.py time-tracker
```

Set `SWIFT_BIN` if that Swift is not your default toolchain. Development builds appear in `dist/time-tracker/`.
See the shared [release instructions](../../tools/apple/README.md).

## API connection

The app uses the registration-free device flow described in the [repository README](../../README.md#connect-your-own-app-to-reai).
The tracker uses `time-tracker` / `ReAI Time Tracker`. Names are self-declared, not publisher verification.
Start and stop use `/api/project-timer/start` and `/api/project-timer/stop` with durable request/timer IDs.
See the [public API contract](https://app.reai.no/agentsapi/public).

[ReAI Open Source License](../../LICENSE) · [ReAI Apps](https://github.com/beint-no/reai-apps) · [Issues](https://github.com/beint-no/reai-apps/issues)
