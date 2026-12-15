# Egyptian Squash Live Intelligence (ESLI) — Complete AI & Developer Handoff Context

> **Last Updated:** 2026-12-15  
> **Purpose:** Single source of truth so any AI coding agent (Antigravity, Claude, GPT, Cursor, Gemini) or human engineer can immediately understand, maintain, and extend ESLI without prior chat history.

---

## 1. Project Identity & Infrastructure

- **Local Workspace:** `o:\Projects\SquashRankingReplica`
- **GitHub Repository:** `https://github.com/MhmdAdel77/SquashRankingReplica` (branch `main`)
- **Platform:** Google Apps Script (V8) + Dedicated Google Sheets Database + GitHub Actions Playwright Collector
- **Apps Script ID:** `1YU9fWu8LYc3OtadGUkFX6wgTTllCdVzt8t-FgjiBf7mWKAjmCWUPDgsu`
- **Web App Deployment URL:** `https://script.google.com/macros/s/AKfycbx46Dp8KX3V2f-9DsdSou93z-K7k59iQbkk0eRjqCqsNvWH72WxgaEPz1YnTZaoR-XXjQ/exec`
- **Official ESF Source Spreadsheet (STRICTLY READ-ONLY):** `13IcDe58BZMGSWxcXMMGr4aWIz7zsKlEiNejJZBxegZY` (tab `Sheet1`, ~1,874 rows — configurable dynamically at runtime via `Settings.source_spreadsheet_id` without editing code).
- **Timezone:** `Africa/Cairo` (UTC+2)
- **Unit Test Suite:** `TestSuite.gs` → `runAllTests()` (**33 / 33 PASS**)

---

## 2. Non-Negotiable Engineering & Domain Rules

1. **Official Source Is Strictly Read-Only:** NEVER write to `APP.SOURCE_SPREADSHEET_ID` (`rank` sheet). All live state lives in the separate application spreadsheet (`Database.appSpreadsheet()`).
2. **No Anti-Bot / CAPTCHA Bypass:** Never bypass CAPTCHA, Cloudflare Turnstile, or cookie walls via `UrlFetchApp` header/cookie forgery. All TournamentSoftware extraction runs through the isolated Playwright collector (`collector/index.js`) on GitHub Actions using standard public cookie-consent interaction, halting immediately on any anti-bot challenge.
3. **Public Visitor Independence:** Visitors to the ESLI Web App never interact with TournamentSoftware cookies or logins.
4. **Consumer `@gmail.com` Web App Auth:** Because `Execute as: Me` + `Who has access: Anyone` returns `""` for `Session.getActiveUser().getEmail()`, all write/admin API calls are protected by `ADMIN_PIN` (or `BRIDGE_TOKEN`) stored in `PropertiesService.getScriptProperties()` (`SecurityService.requireRole`). Never commit secrets or tokens to Git.
5. **Strict Tournament Disambiguation:** Separate simultaneous tournaments (e.g., Maadi `BF816316-42D7-47DC-BB6A-43F9CAF18542` vs Sporting `95411C4E-7723-4D2C-B166-77D0889EE8A7`) must NEVER mix results (`TournamentSoftwareAdapter.resolveTournamentByUrl` has no fallback to active tournament and blocks Masters/Veterans events).

---

## 3. Official ESF 2026–2027 Regulations Implemented

Source: *لائحة المسابقات 2026-2027 — الاتحاد المصري للإسكواش* (33 pages).

| Rule | Reference | Implementation |
|---|---|---|
| **Ranking Formula (Rules A/B/C)** | p. 17 | 1–4 events: `sum / 4 + conduct`; 5–8 events: drop lowest 1 droppable + average remaining + conduct; 9+ events: drop lowest 2 droppable + average remaining + conduct (`RankingRulesEngine.calculateScore`). |
| **Exact-Score Tie-Breaker** | Official | No duplicate ranks (never 13 & 13). On exact same `finalRankingScore`, **younger player (later DOB)** ranks higher (`RankingRulesEngine.rankPlayers`). |
| **First-Match W.O. Penalty** | p. 15 item 6 | A `0`-point first-match `W.O.` (`nonDroppable: true`) **cannot be dropped** under Rule B/C; the lowest *droppable* tournament is dropped instead. |
| **GOLD Points Table (55 combinations)** | p. 17 | Exact points across `REPUBLIC`, `EGYPT_CUP`, `REGIONS`, `CLUB_TIER_1` (A: `MD_R32=170`, `PRELIM_R32=125`), `CLUB_TIER_2` (B: `MD_R32=95`, `QF=170`, `R256=10`). Strict separation between `MD_R32` and `PRELIM_R32`. |
| **Top-16 Direct Main Draw 32** | p. 15 item 9 & p. 31 | Top 16 seeded **entrants** in a specific tournament start directly in `MD_R32`. If any overall Top-16 player skips, #17/#18 moves up into direct `MD_R32` (`LiveRankingEngine.computeSeedingFromEntrants`). |
| **Draw Size Thresholds** | p. 16 item 14 & p. 31 | `< 8` entrants → category cancellation risk; `≤ 32` entrants → direct Main Draw with no qualifying. |
| **Age Window Eligibility** | p. 5 & p. 15 | Minimum age 9. If a player's birthday falls on the start, middle, or end of a tournament window, they are blocked from the younger category (`AgeEligibilityService.evaluateTournamentWindowEligibility`). |
| **Silver Eligibility** | p. 18 | U11/U13 Top 24 Gold blocked from Silver; U15/U17 Top 12 Gold blocked (`AgeEligibilityService.evaluateSilverEligibility`). |
| **Special Dual-Category Rules** | p. 15 items 3 & 12 | Top 3 in U17 may play U17 + U19 together; Seniors (`MS`/`WS`) require age 15+ (`AgeEligibilityService.evaluateSpecialRules`). |
| **Mutually Exclusive Simultaneous Events** | Official | Linked via `Tournaments.shared_group_key` (e.g., Maadi↔Sporting, Gezira↔Zohour, Heliopolis↔TM Sports, Smouha↔Black Ball). Playing one blocks the partner; upcoming pairs show comparison hints. |
| **2-Phase Season Rollover** | Official | Season runs July 1 – June 30. **Phase 1 (`CARRYOVER_PRE_FIRST_TOURNAMENT`):** First tournament of a new season uses the prior season's final rank for Draws/Seeding. **Phase 2 (`NORMAL`):** After the first tournament finishes, prior-season points are reset and new-season points + conduct apply (`SeasonService`). |

---

## 4. File Map & Architecture

### Backend — Google Apps Script (`.gs`)
- **`Config.gs`**: `APP` constants, `SCHEMAS` (including `Tournaments.shared_group_key`, `TournamentEntrants`, `MatchChangeLog`), `TABLE_KEYS`.
- **`Database.gs`**: Sheet CRUD, `CacheService` wrapper, re-entrant `withLock()` (`_lockDepth`), `Settings` store.
- **`SecurityService.gs`**: Role checks (`ADMIN`, `DATA_OPERATOR`), `ADMIN_PIN` / `BRIDGE_TOKEN` verification, input sanitization.
- **`SourceDataService.gs`**: Strictly read-only reader for the official `rank` sheet (reads dynamic `source_spreadsheet_id` from `Settings` with fallback to `APP.SOURCE_SPREADSHEET_ID`).
- **`SourceSyncService.gs`**: Syncs official `rank` sheet into `Players`, `Clubs`, `Categories`, `PlayerCategoryRankings` (preserving exact baseline including unlisted official tournaments like El Seid).
- **`RankingRulesEngine.gs`**: Pure calculation engine (`calculateScore`, `calculateWithProvisionalTournament`, `rankPlayers`, `nonDroppable` W.O. handling).
- **`AgeEligibilityService.gs`**: Window age checks, Silver eligibility, Direct MD32 check, U17 Top-3 & Senior 15+ checks.
- **`TournamentPointsService.gs`**: Official 55-cell GOLD points table & status gating.
- **`TournamentAdapters.gs`**:
  - `TournamentSoftwareAdapter`: URL/GUID parsing, strict title disambiguation, `compactArabicKey_()` for Arabic compound names (`عبداللة`/`عبد الله`, `عزالدين`/`عز الدين`), match parser.
  - `ManualResultsAdapter`: CSV backup importer.
  - `TournamentService`: CRUD sorted newest → oldest, `shared_group_key` partner linking, `resetTournamentProgress`.
  - `SeasonService`: 2-phase multi-year rollover (`startNewSeasonCarryover`, `finalizeSeasonResetAfterFirstTournament`, `updateSourceSpreadsheet`).
- **`LiveSyncCollector.gs`**: Deterministic order-insensitive `match_id`, 9 match statuses (`COMPLETED`/`WALKOVER`/`RETIRED` eligible; `LIVE`/`SCHEDULED` blocked from rankings), `MatchChangeLog` diffing (`NEW_MATCH`, `STATUS_CHANGED`, `SCORE_CHANGED`, `WINNER_CHANGED`), `TournamentFeedInbox` sheet feed.
- **`LiveRankingEngine.gs`**:
  - `getLiveRankingTable`: Live rankings, decomposed `(نقاط / سن)` movement, first-time category entrant synthesis (`جديد` badge).
  - `simulatePlayerRank` & `getTargetRoundTable`: What-If simulator & deterministic round target table.
  - `getPlayerPlannedEligibility` & `computeTournamentSmartAdvice`: Smart U11/U13 advisor + cross-category participation note (`📌 مشاركات اللاعب في فئة عمرية أخرى`) + mutually exclusive pair blocking.
  - `computeSeedingFromEntrants`, `ingestTournamentEntrants`, `getTournamentSeeding`: Live Top-16 Direct MD32 seeding from TournamentSoftware.
  - `analyzeSingleEntrantSheet_`, `compareEntrantSheets_`, `analyzeEntrantSheetComparison`: Pre-registration PDF/Excel entrant sheet analyzer & A-vs-B tournament comparator.
- **`BrowserBridge.gs`**: Web App `doPost(e)` webhook supporting `list_tournaments`, `matches_batch`, and `entrants_batch` (authenticated via `BRIDGE_TOKEN`).
- **`ApiService.gs`**: All `google.script.run` RPC endpoints exposed to the frontend.
- **`SeedService.gs`**: Full 2026/2027 ESF calendar (with separated shared-club pairs) + GOLD points + categories + season seed.
- **`Code.gs`**: `doGet`, `setupProject()`, `setAdminPin()`, `runAllTests()`, maintenance helpers.
- **`TestSuite.gs`**: 33 deterministic unit tests covering all rules, parsers, seeding, and sheet comparison.

### Frontend — HTML/CSS/JS
- **`Index.html`**: 4-tab Modern Glass-Court Broadcast UI (`Cairo` font, RTL Arabic, Dark/Light theme):
  1. `التصنيف المباشر (كل اللاعبين)` — Sticky `حالي` column on mobile, separate `اسم اللاعب` & `تاريخ الميلاد` columns, Player Modal with What-If simulator, planned eligibility, and cross-category notes.
  2. `تحليل البطولات والمشاركين` — Pre-registration PDF/Excel entrant sheet comparator (A vs B) + Live TournamentSoftware Entrants Seeding (Top-16 Direct MD32).
  3. `اللائحة وجدول النقاط 26-27` — Complete ESF 2026–2027 regulations summary + Official GOLD & Silver points tables.
  4. `إدارة البطولة والاستيراد` — Admin PIN, Tournament CRUD with shared-partner linking, Sync controls, CSV backup, and 2-Phase Season Manager.
- **`Styles.html`**: Glass-court theme, mobile sticky rank column, light/dark CSS variables.
- **`JavaScript.html`**: Client state, 15s lightweight `LiveVersion` polling, lazy-loaded SheetJS (`xlsx`) & `pdf.js` for client-side Excel/PDF parsing, seeding & comparison renderers, Season Manager wiring.

### Cloud Collector — Node.js + Playwright (`collector/` & `.github/`)
- **`collector/index.js`**: Headless Chromium Playwright collector (`--sync`, `--live`, `--entrants`, `--watch`, `--test`). Fetches active/planned tournaments dynamically from ESLI (`list_tournaments`), discovers all `/matches/YYYYMMDD` day tabs up to Finals, extracts matches & `/sport/events.aspx` entrants, and POSTs to `BrowserBridge.gs`.
- **`.github/workflows/esli-live-sync.yml`**: Runs every 5 minutes (`live`) and supports manual `full` sweep via `workflow_dispatch`. Uses GitHub Secrets `ESLI_WEBAPP_URL` and `ESLI_BRIDGE_TOKEN` + cached Playwright consent state.

---

## 5. Standard Deployment & Operations Checklist

```powershell
# 1. Push Apps Script code
clasp push

# 2. In Apps Script Editor (clasp open):
#    - Run setupProject() if schemas or calendar changed (safe & non-destructive)
#    - Run runAllTests() -> verify 33 / 33 PASS
#    - Deploy -> Manage deployments -> Edit -> New version -> Deploy

# 3. Push repository + collector updates to GitHub
git add .
git commit -m "<message>"
git push origin main

# 4. Trigger full sweep on GitHub Actions (when adding a new tournament or pulling entrants):
#    GitHub -> Actions -> ESLI Live Match Sync -> Run workflow -> full
```

---

## 6. Known Environment Notes & Future Modernization Path

- **Mobile Chrome Multi-Login Quirk:** Because Apps Script Web Apps run inside a Google Drive iframe, users signed into multiple Google accounts on mobile Chrome may see *"Sorry, unable to open the file"*; workaround is Incognito or `/u/0/`.
- **Future Stack Upgrade Option (if scaling to nationwide traffic / PWA):** Keep `collector/index.js` on GitHub Actions unchanged, migrate frontend to **React / Next.js on Cloudflare Pages or Vercel**, and move Sheets storage to **Supabase (PostgreSQL)** or **Cloudflare D1** for sub-300ms loads, zero Google login issues, PWA installability, and live push notifications.
