# Changelog

## [0.5.0] - 2026-12-14
### LiveSyncCollector, MatchChangeLog Schema (v3) & 5-Minute Scheduled Sync
- Added `LiveSyncCollector.gs` providing deterministic stable `match_id` deduplication, 9-status validation (`SCHEDULED`, `LIVE`, `COMPLETED`, `WALKOVER`, `RETIRED`, `WITHDRAWN`, `DISQUALIFIED`, `CANCELLED`, `UNKNOWN`), strict ranking eligibility (never applying `LIVE`/`SCHEDULED` scores to rankings), `MatchChangeLog` history (`NEW_MATCH`, `STATUS_CHANGED`, `SCORE_CHANGED`, `WINNER_CHANGED`), historical multi-day calendar importer (`importTournamentHistoricalDays`), bounded retry/backoff fetcher, and 5-minute time-driven trigger orchestration (`setupFiveMinuteLiveSync()` / `runLiveCollectorSync()`).
- Bumped `APP.SCHEMA_VERSION` to `3` and `APP.VERSION` to `0.5.0` in `Config.gs`, adding `MatchChangeLog` sheet schema (auto-provisioned non-destructively by `Migrations.runAll()`).
- Extended `doPost(e)` in `BrowserBridge.gs` to accept `mode: "matches_batch"` from any permitted external collector (e.g., official API poller or authorized Playwright script) with `BRIDGE_TOKEN` validation.
- Hardened `TournamentSoftwareAdapter.parsePastedMatches()` against HTML `<input>` regex attribute leaks and added `compactArabicKey_()` compound Arabic name matching (`عبداللة`/`عبد الله`, `عزالدين`/`عز الدين`, `عبدالرؤف`/`عبد الرؤوف`).
- Added unit tests #22–#26 in `TestSuite.gs` (26/26 total suites).

## [0.4.2] - 2026-12-14
### Strict Tournament Routing (Maadi vs Sporting Isolation) & Per-Tournament Reset
- Upgraded `TournamentSoftwareAdapter.resolveTournamentByUrl(url, title, options)` and added `matchTournamentByTitle()` so Bookmarklet imports match first by URL GUID, then by normalized Arabic/English tournament title tokens (e.g. `المعادى` -> `CAL_2026_MAADI_CLUB`, `سبورتنج` -> `TS_95411C4E_7723_4D2C_B166_77D0889EE8A7`) while excluding Masters events, auto-saving discovered `source_url` when blank, and returning `null` instead of falling back to the active tournament.
- Guarded `BrowserBridge.stage()` to pass `payload.title`, reject unregistered tournaments with an explicit error + `UNREGISTERED_TOURNAMENT` audit log entry, and added `BrowserBridge.clearHashesForTournament()` so MD5 day-skip caches clear cleanly on reset.
- Added `TournamentService.resetTournamentProgress(tournamentId, actor)`, `apiResetTournamentProgress(tournamentId)`, and `Code.gs` helper `resetSportingAndMaadiProgress()` to clear mixed `TournamentPlayerProgress`/`LiveRankings` rows cleanly without touching the read-only official source sheet.
- Removed server-blocked `btn-discover-fed` / `btn-sync-ts` Admin buttons (and their event listeners in `JavaScript.html`) and replaced them with `btn-reset-progress` (`مسح نتائج البطولة النشطة لإعادة الاستيراد`).
- Added unit test #21 in `TestSuite.gs` verifying Maadi/Sporting disambiguation, Masters exclusion, null fallback, and `normalizePlayerNameKey_` (21/21 total suites).

## [0.4.1] - 2026-12-14
### Reliability, Cache Invalidation & Browser Bridge Hardening
- Added `LiveRankingEngine.clearCategoryCaches()` using `CacheService.getScriptCache().removeAll()` and wired it into `recalculateAndPublishSnapshot()`, `SourceSyncService.syncOfficialSource()`, `ManualResultsAdapter.importPlayerProgressRows()`, and `BrowserBridge.stage()` so ranking updates reflect immediately for visitors.
- Upgraded `BrowserBridge.stage()` with `TournamentSoftwareAdapter.resolveTournamentByUrl()` (automatic tournament routing by URL GUID), MD5 day-content change-skip hashing (`BRIDGE_HASH_<tid>_<day>`), and `Database.withLock()` concurrency protection.
- Hardened `TournamentSoftwareAdapter.parsePastedMatches()` so inline `<a>`/`<span>` tags stay on one line while block tags break cleanly, and added `TournamentSoftwareAdapter.normalizeCairoDateYmd()` to convert UTC ISO sheet timestamps to exact `Africa/Cairo` `YYYY-MM-DD`.
- Added unit tests #19 and #20 in `TestSuite.gs` (20/20 total suites).

## [0.4.0] - 2026-12-13
### Verified Reference Audit & Season Class Lock-In
- Verified official 2026–2027 tournament classes in `SeedService.gs`: `الصيد = CLUB_TIER_2` (أندية فئة B), `المعادي` & `سبورتنج = CLUB_TIER_1` (أندية فئة A, MD R32 = 170), `كلوب 1 = CLUB_TIER_2`.
- Removed non-ESF calendar placeholders (`US Junior Open`, `Egyptian Junior Open`, `Junior League`) and localized all tournament records to official Arabic federation names.

### Browser Bridge & Real TournamentSoftware Matches Parser
- Added `BrowserBridge.gs` (token-protected `doPost` with chunked `CacheService` storage up to 180 KB + bookmarklet generator) for compliant capture of `tournamentsoftware.com` pages from the operator's browser.
- Built dedicated TournamentSoftware Matches `innerText` parser in `TournamentAdapters.gs` supporting all categories, `Qualification round of 32` vs `Round of 32`, `W`/`Retired`/`Walkover` detection, and highest-stage preservation across rounds/days.
- Added unit test #18 in `TestSuite.gs` using real Dec 10 Sporting matches fixtures.

### Live Engine & Reference-Parity UI Upgrades
- Added match-day over-age evaluation (`تجاوز السن`, hidden by default) and `التغيير` decomposition into `pointsRankChange` (`نقاط`) vs `ageOutRankChange` (`سن`) in `LiveRankingEngine.gs`.
- Added dropped lowest tournament tracking (`droppedTournamentIds` -> strikethrough in table + `(ملغاة)` in Player Detail Modal).
- Added deterministic target round table (`apiGetTargetRoundTable` -> `🎯 محتاج توصل لفين في البطولة الجاية؟`) and Monte Carlo vertical histogram bar chart.
- Added Dark/Light theme toggle (`☀️ الوضع الفاتح` / `🌙 الوضع الداكن`), pulsing red live dot (`🔴`) on `سبورتنج`, independent columns for all 7 tournaments (`الإسكندرية`, `الجزيرة`, `الزهور`, `كأس مصر`, `الصيد`, `المعادي`, `سبورتنج`), single-call `apiGetInitialView()` + per-category `CacheService` caching, and full Admin Tournament CRUD (`add`/`edit`/`set active`/`delete`).
- Created `IMPLEMENTATION_PLAN.md` consolidating full architecture, verified season map, and `v0.5.0` roadmap.

## [0.3.0] - 2026-12-13
### Official Regulations Page 17 Verification
- Updated `CLUB_TIER_2` `R256` in `TournamentPointsService.gs`, `TestSuite.gs`, and `RANKING_RULES.md` from `0` to `10` (`١٠`) per the uploaded official regulations page 17 image.
- Registered active tournament `TS_95411C4E_7723_4D2C_B166_77D0889EE8A7` (`https://www.tournamentsoftware.com/tournament/95411C4E-7723-4D2C-B166-77D0889EE8A7`, `CLUB_TIER_2`) in `SeedService.gs`.

### Phase 5 — Tournament Management & Draw Progression
- Added `DrawProgressionEngine.gs` to advance winners strictly via bracket `next_match_id`/`next_slot` links, track `ACTIVE`/`ELIMINATED` statuses, compute guaranteed provisional points per round, and represent unknown opponents as `"Winner of Match X"`.
- Added `TournamentAdapters.gs` with `TournamentSoftwareAdapter`, `SquoreAdapter`, `ManualResultsAdapter` (CSV/batch import), and `TournamentService`.

### Phase 6 — Live Ranking Engine & What-If Simulator
- Added `LiveRankingEngine.gs` (`getLiveRankingTable`, `recalculateAndPublishSnapshot`, and `simulatePlayerRank` supporting both deterministic round projection and 1,000-trial Monte Carlo simulation with 80% interval).

### Phase 7 — Dark-Navy RTL Federation Web UI
- Rebuilt `Index.html`, `Styles.html`, and `JavaScript.html` to match the reference dark-navy RTL layout: 8-column all-players live ranking table (`الرانك الجديد`, `السابق`, `التغيير`, `كود اللاعب`, `اسم اللاعب`, `النادي`, `المرحلة`, `نقاط البطولة المضافة`), Category/Club/Tournament/Search/Over-Age filters, Player Profile + `"ماذا لو؟ توقع ترتيبك"` modal, GOLD points table view, and Admin CSV import & sync panel.
- Expanded `ApiService.gs`, `Code.gs`, `.clasp.json`, and `TestSuite.gs` (16 total unit test suites).

## [0.2.0] - 2026-12-13
### Phase 1 — Existing Project Audit
- Audited all 14 existing `.gs`, `.html`, and config files.
- Fixed `appsscript.json` timezone from `America/New_York` to `Africa/Cairo`.
- Configured `.clasp.json` `filePushOrder` and created `.claspignore`.

### Phase 2 — Database Foundation
- Expanded `Config.gs` to 20 tables (`SCHEMAS`, `TABLE_KEYS`), `APP.ROLES`, `APP.MATCH_STATUSES`, `APP.PLAYER_TOURNAMENT_STATUSES`, `APP.DUPLICATE_TYPES`, `APP.TOURNAMENT_CLASSES`, and `APP.AGE_ORDER`.
- Added `SecurityService.gs` with strict read-only guard (`assertNotSourceSpreadsheet`), RBAC hierarchy, HTML escaping, and input sanitization.
- Upgraded `Database.gs` with `LockService`, `CacheService`, batch reads/writes (`appendBatch`, `upsertBatch`, `replaceTable`), and indexing helpers.
- Added `Migrations.gs` for dedicated application spreadsheet creation, non-destructive schema upgrades, and `healthCheck()`.
- Added `SeedService.gs` to idempotently seed the 14 official categories, 55-cell GOLD points table, `SEASON_2026_2027`, configurable `RankingRules`, and planned 2026–2027 calendar.

### Phase 3 — Official Source Integration
- Enhanced `SourceDataService.gs` with dynamic tournament column-pair parsing, birth date normalization, `sourceRow` tracking, and 3-way duplicate classification (`SAME_CATEGORY`, `CROSS_CATEGORY`, `POSSIBLE_DATA_ERROR`).
- Added `SourceSyncService.gs` to separate unified `Players` from `PlayerCategoryRankings`, preserve all official rows, populate clubs & backward-compatible `Rankings`, and output a data quality report.
- Added `AgeEligibilityService.gs` enforcing same/older category eligibility without inventing unconfirmed season cutoff dates.

### Phase 4 — Ranking Rules Engine & Points Table
- Added `TournamentPointsService.gs` with exact GOLD points table and strict separation between `MD_R32` and `PRELIM_R32`.
- Added `RankingRulesEngine.gs` implementing Rules A/B/C, conduct points, scratch provisional recalculation with tournament replacement accounting, rank movement calculation, and official source regression audit (`validateAgainstOfficialSource`).
- Added `TestSuite.gs` with 13 unit test suites covering calculation rules, GOLD table, round disambiguation, duplicate classification, age eligibility, replacement accounting, and read-only source protection.
- Updated `PlayerService.gs`, `RankingService.gs`, `SearchService.gs`, `CategoryService.gs`, `ApiService.gs`, and `Code.gs`.

## [0.1.0]
- Initial starter Google Apps Script project with 6 sheets, read-only `SourceDataService`, basic services, and RTL Arabic web app shell.
