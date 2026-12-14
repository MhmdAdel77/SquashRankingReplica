# ESLI Playwright Collector

Dedicated Node.js + Playwright automation collector for **Egyptian Squash Live Intelligence (ESLI)**.

## Why this exists
- `UrlFetchApp` inside Google Apps Script receives TournamentSoftware's public GDPR cookie-consent page (`16 KB`) rather than rendered match rows.
- This collector runs in an **isolated Playwright browser context** (`collector/.state/ts-consent.json`), completes the normal public cookie-consent interaction once, reuses that consent state across 5-minute runs, and POSTs verified match batches to ESLI's token-protected Web App (`mode: "matches_batch"`).
- Public ESLI visitors never need TournamentSoftware cookies or login sessions.
- Immediately halts if any CAPTCHA, Cloudflare Turnstile, or login wall appears.

## Setup (one time)
```powershell
cd O:\Projects\SquashRankingReplica\collector
npm install
npx playwright install chromium
```

## 1. First Acceptance Test (2026-12-10 -> 3 verified match records)
```powershell
npm run test:extract
```

## 2. Sync Sporting & Maadi to ESLI (one-shot or every 5 minutes)
Get your `ESLI_WEBAPP_URL` and `ESLI_BRIDGE_TOKEN` from Apps Script (`BrowserBridge.getBridgeInfo()`):
```powershell
$env:ESLI_WEBAPP_URL="https://script.google.com/macros/s/YOUR_DEPLOY_ID/exec"
$env:ESLI_BRIDGE_TOKEN="YOUR_BRIDGE_TOKEN"
$env:MAADI_GUID="BF816316-42..."   # Optional: Maadi GUID to sync Maadi separately

# Run once:
npm run sync:once

# Or run continuously every 5 minutes (logs to collector/logs/sync-log.jsonl):
npm run sync:watch
```
