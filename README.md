# Egyptian Squash Live Intelligence (ESLI)

Production-oriented Google Apps Script (V8) & Google Sheets platform for official Egyptian Squash Federation rankings and live provisional tournament ranking intelligence.

## Implementation Checklist (Phases 1–9)
- [x] **Phase 1 — Existing Project Audit** (`ARCHITECTURE.md`)
- [x] **Phase 2 — Database Foundation** (`Config.gs`, `SecurityService.gs`, `Database.gs`, `Migrations.gs`, `SeedService.gs`)
- [x] **Phase 3 — Official Source Integration** (`SourceDataService.gs`, `SourceSyncService.gs`, `AgeEligibilityService.gs`)
- [x] **Phase 4 — Ranking Rules Engine & Points Table** (`TournamentPointsService.gs`, `RankingRulesEngine.gs`, `TestSuite.gs`)
- [x] **Phase 5 — Tournament Management & Draw Progression** (`DrawProgressionEngine.gs`, `TournamentAdapters.gs`)
- [x] **Phase 6 — Live Ranking Engine & What-If Simulator** (`LiveRankingEngine.gs`)
- [x] **Phase 7 — Multi-Module Dark-Navy RTL Web UI** (`Index.html`, `Styles.html`, `JavaScript.html`)
- [x] **Phase 8 — Regression & Unit Testing** (`17/17` unit tests passing, `1,874/1,874` official source reconciliation)
- [x] **Phase 9 — Production Deployment & Trigger Controls** (`doGet` Web App, `setupAutoSyncTrigger`, Admin tournament/class management)

## Documentation
- [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) — Master implementation plan, verified 2026–2027 season map, and `v0.5.0` roadmap
- [ARCHITECTURE.md](ARCHITECTURE.md) — Phase 1 audit report and modular service architecture
- [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) — 20-table Google Sheets database specification
- [RANKING_RULES.md](RANKING_RULES.md) — Federation calculation rules, GOLD points table, and open regulatory items
- [DATA_SOURCES.md](DATA_SOURCES.md) — Official `rank/Sheet1` mapping, duplicate audit rules, and planned calendar
- [CHANGELOG.md](CHANGELOG.md) — Version history

## Setup & Execution (Google Clasp + Apps Script)

1. Push the project to Google Apps Script:
   ```bash
   clasp push
   ```
2. Open the Apps Script editor (`clasp open`) and run these functions in order:
   - `setupProject()` — Creates/links the dedicated application database spreadsheet (never modifying the read-only source spreadsheet), creates all 20 sheets, and seeds categories, GOLD points, season defaults, rules, and planned calendar.
   - `runAllTests()` — Runs the automated unit test suite (`TestSuite.runAll()`).
   - `syncOfficialSource()` — Imports all records from `APP.SOURCE_SPREADSHEET_ID` (`Sheet1`) into `Players`, `Clubs`, `PlayerCategoryRankings`, and `Rankings`, and logs the duplicate & data quality audit report.
   - `runRankingValidationAudit()` — Validates `RankingRulesEngine` calculations against all records in the official source spreadsheet.
   - `runDatabaseHealthCheck()` — Verifies database isolation, schema alignment, and source sheet connectivity.
3. Deploy as a Web App from Apps Script (**Deploy -> New deployment -> Web app**).
