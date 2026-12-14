# Egyptian Squash Live Intelligence (ESLI) — Master Implementation Plan & Project Context (`v0.4.1`)

**Workspace:** `o:\Projects\SquashRankingReplica`  
**Apps Script ID:** `1YU9fWu8LYc3OtadGUkFX6wgTTllCdVzt8t-FgjiBf7mWKAjmCWUPDgsu`  
**Official Source Spreadsheet (STRICTLY READ-ONLY):** `13IcDe58BZMGSWxcXMMGr4aWIz7zsKlEiNejJZBxegZY` (`rank` / `Sheet1`, 1,874 ranking records, 1,747 unique players, 36 clubs, 14 categories)

---

## 1. Completed Milestones (Phases 1–9 — `v0.1.0` → `v0.4.0`)

- [x] **Phase 1 — Existing Project Audit**: Inspected all baseline files; fixed `appsscript.json` timezone to `Africa/Cairo`; added `.clasp.json` `filePushOrder` and `.claspignore`.
- [x] **Phase 2 — Database Foundation**: Dedicated Google Sheets application database (`DATABASE_SPREADSHEET_ID`), 20 versioned schemas (`Config.gs`, `Migrations.gs`), strict read-only source guard (`SecurityService.gs`), `LockService` + `CacheService` + batch I/O (`Database.gs`), idempotent seeding (`SeedService.gs`).
- [x] **Phase 3 — Official Source Integration**: Read-only sync (`SourceDataService.gs`, `SourceSyncService.gs`), unified `Players` vs `PlayerCategoryRankings` separation, 3-way duplicate classification (`SAME_CATEGORY`, `CROSS_CATEGORY`, `POSSIBLE_DATA_ERROR` — verified 127 legitimate cross-category, 0 errors), unlisted official tournament reconciliation (602 players from `بطولة الصيد` preserved with 0 loss), and match-day `AgeEligibilityService.gs`.
- [x] **Phase 4 — Ranking Rules Engine & GOLD Points Table**:
  - `RankingRulesEngine.gs`: Rules A (`0–4` divide by 4 + conduct), B (`5–8` drop 1 lowest), C (`9+` drop 2 lowest), scratch provisional recalculation with tournament replacement accounting, and `validateAgainstOfficialSource()` (**1,874 / 1,874 = 100% exact match**).
  - `TournamentPointsService.gs`: Exact 5-class × 11-round GOLD table verified against official Regulations Page 17 (including `CLUB_TIER_2` `R256 = 10`), strict `MD_R32` vs `PRELIM_R32` separation.
- [x] **Phase 5 — Tournament Management, Draw Progression & Ingestion**:
  - `DrawProgressionEngine.gs`: Bracket advancement via `next_match_id`/`next_slot`, guaranteed provisional points on advancement, `"Winner of Match X"` placeholders.
  - `BrowserBridge.gs`: Token-protected Web App `doPost` endpoint with chunked `CacheService` storage (up to 180 KB), `LockService` concurrency guard, MD5 day-content skip hashing, GUID-based automatic tournament routing, and **1-Click All-Days Bookmarklet** (`autoImport: true`) that discovers all `/matches/YYYYMMDD` tabs on the operator's consented TournamentSoftware page and updates live rankings in one click.
  - `TournamentAdapters.gs`: Custom TournamentSoftware Matches `innerText` / inline-safe HTML parser (reads all categories, strictly distinguishes `Qualification round of 32` vs `Round of 32`, keeps inline `<a>`/`<span>` on one line, extracts Arabic names, detects `W`, `Retired`, `Walkover`, preserves highest stage reached across rounds/days) + `normalizeCairoDateYmd()` + `ManualResultsAdapter` CSV import + `TournamentService` CRUD & active tournament persistence.
- [x] **Phase 6 — Live Ranking Engine & What-If Simulator (`LiveRankingEngine.gs`)**:
  - Per-category `CacheService` caching + `clearCategoryCaches()` invalidation on every sync/import + single-call `apiGetInitialView()` for fast load.
  - Match-day over-age detection (`تجاوز السن`, hidden by default) and `التغيير` decomposition into `pointsRankChange` (`نقاط`) vs `ageOutRankChange` (`سن`).
  - Dropped lowest tournament tracking (`droppedTournamentIds` for strikethrough display).
  - Deterministic target round calculator (`getTargetRoundTable`) and 1,000-trial Monte Carlo simulator (`simulatePlayerRank`).
- [x] **Phase 7 — Production Web UI (`Index.html`, `Styles.html`, `JavaScript.html`)**:
  - Dark/Light theme toggle (`☀️ الوضع الفاتح` / `🌙 الوضع الداكن`).
  - Live tournament banner with pulsing red live dot (`🔴`) and quick links to Sporting draws & all ESF tournaments.
  - Compact 15-column fit table (`حالي`, `سابق`, `تغيير`, `الكود`, `اسم اللاعب`, `النادي`, `المرحلة`, `الإسكندرية`, `الجزيرة`, `الزهور`, `كأس مصر`, `الصيد`, `المعادي`, `🔴 سبورتنج`, `نقاط التصنيف`) with frameless compact round indicators (`1..4`, `8`, `16`, `32`, `32Q`, `64`, `128`, `256`), strikethrough dropped tournaments, and 60s silent auto-refresh.
  - Player Detail Modal with tournament breakdown, `🎯 محتاج توصل لفين في البطولة الجاية؟`, and `🔮 ماذا لو؟` + distribution histogram chart.
  - Full Admin tab: Tournament CRUD (add/edit/set active/delete), Browser Bridge bookmarklet setup & load, Smart Paste preview/import, CSV import, and Official Source sync.
- [x] **Phase 8 — Automated Testing (`TestSuite.gs`)**: 20 unit test suites covering Rules A/B/C, conduct points, 55 GOLD cells, `MD_R32` vs `PRELIM_R32`, duplicate classification, age eligibility, replacement accounting, rank changes, read-only guard, draw progression, TournamentSoftware URL & real Dec 10 Matches innerText + inline HTML parsing, Cairo UTC date normalization, and unlisted official tournament reconciliation.
- [x] **Phase 9 — Deployment & Triggers (`Code.gs`)**: Web App (`Execute as: Me`, `Who has access: Anyone`), `XFrameOptionsMode.ALLOWALL`, idempotent `setupAutoSyncTrigger()` / `removeAutoSyncTriggers()`.

---

## 2. Verified 2026–2027 Season Tournament Map

| # | Tournament | Confirmed Class | Dates | Status |
| --- | --- | --- | --- | --- |
| 1 | منطقة الإسكندرية 26-27 | `REGIONS` (بطولة منطقة) | 2026-09-10 → 2026-09-18 | `COMPLETED` |
| 2 | بطولة نادي الجزيرة 26-27 | `CLUB_TIER_1` (أندية فئة A) | 2026-10-01 → 2026-10-08 | `COMPLETED` |
| 2 | بطولة نادي الزهور 26-27 | `CLUB_TIER_1` (أندية فئة A) | 2026-10-01 → 2026-10-08 | `COMPLETED` |
| 3 | كأس مصر 26-27 | `EGYPT_CUP` (كأس مصر) | 2026-10-22 → 2026-10-31 | `COMPLETED` |
| 4 | بطولة نادي الصيد 26-27 | `CLUB_TIER_2` (أندية فئة B) | 2026-11-26 → 2026-12-02 | `COMPLETED` |
| 5 | بطولة نادي المعادي 26-27 | `CLUB_TIER_1` (أندية فئة A) | 2026-12-04 → 2026-12-10 | `COMPLETED` |
| 5 | بطولة نادي سبورتنج 26-27 | `CLUB_TIER_1` (أندية فئة A) | 2026-12-10 → 2026-12-15 | `ACTIVE` (LIVE) |
| 6 | بطولة نادي كلوب 1 (نيو جيزة) 26-27 | `CLUB_TIER_2` (أندية فئة B) | 2026-12-24 → 2026-12-30 | `PLANNED` |

> **Split-Club Rule**: Players cannot compete in both `الجزيرة` & `الزهور`, nor in both `المعادي` & `سبورتنج`, yet each tournament is displayed in its own independent column with its own results.

---

## 3. Resume Checklist (`v0.4.2` Complete → Next `v0.5.0`)

### Completed in `v0.4.2`
- Strict tournament routing by GUID and normalized Arabic/English title tokens (`matchTournamentByTitle` + `resolveTournamentByUrl`, no active-tournament fallback, auto-saves `source_url`, excludes Masters events).
- Per-tournament reset tooling: `TournamentService.resetTournamentProgress()`, `BrowserBridge.clearHashesForTournament()`, `apiResetTournamentProgress()`, `resetSportingAndMaadiProgress()`, and Admin UI reset button (`btn-reset-progress`).

### Immediate Deploy & Clean Re-Import Steps
1. Run `clasp push`, run `runAllTests()` (`21 / 21 PASS`), and run `resetSportingAndMaadiProgress()` once in Apps Script editor.
2. Deploy **New version** (`Manage deployments → Edit → New version → Deploy`).
3. Click the Chrome Bookmark **once** on **بطولة نادي المعادي 26-27** and **once** on **بطولة نادي سبورتنج 26-27** to populate each column cleanly.

### Planned `v0.5.0` Enhancements
1. **Expandable Match Journey in Player Drawer**: Persist parsed match-by-match scores into `Matches` / `MatchResults` on import so clicking any tournament inside a player's drawer expands every match played (opponent, round, date, game-by-game score chips).
3. **Rank Progression SVG Line Chart (`📈 الترتيب بعد كل بطولة`)**: Plot player rank movement from `ب1` through `ب5` inside the Player Detail Drawer.
4. **Head-to-Head (`⚔️ المواجهات المباشرة`)**: Search any rival to view head-to-head match history this season.
5. **Live & Upcoming Matches Side Drawer**: Clickable live tournament banner opening a dedicated drawer showing completed results, upcoming schedule, and optional live Squore court scores.
6. **Upcoming Tournament Deadlines & Google Calendar Links**: Display registration open/close dates and draw date for the next tournament (`نادي كلوب 1`) with 1-click Google Calendar links.
