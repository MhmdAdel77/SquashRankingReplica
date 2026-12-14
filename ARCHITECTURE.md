# Egyptian Squash Live Intelligence (ESLI) — Architecture & Phase 1 Audit

## 1. Phase 1 Technical Audit Summary (Baseline v0.1.0 -> v0.2.0)

Before modifying any files, every artifact in `O:\Projects\SquashRankingReplica` was inspected.

### Baseline Findings (v0.1.0)
| File | Baseline Status | Findings & Gaps Addressed in v0.2.0 |
| --- | --- | --- |
| `appsscript.json` | Working manifest, V8 enabled | Timezone was `America/New_York`; updated to `Africa/Cairo`. |
| `.clasp.json` | Script ID bound (`1YU9fWu8LYc3OtadGUkFX6wgTTllCdVzt8t-FgjiBf7mWKAjmCWUPDgsu`) | `filePushOrder` was empty and `.claspignore` was missing; added explicit load order and `.claspignore`. |
| `Config.gs` | Defined `APP` & 6 base `SCHEMAS` | Expanded to 20 tables (`SCHEMAS`, `TABLE_KEYS`), roles, match statuses, tournament classes, and age order while keeping `APP.SOURCE_SPREADSHEET_ID` and backward-compatible keys. |
| `Database.gs` | Basic `spreadsheet()`, `sheet()`, `records()`, `append()` | Lacked `LockService`, `CacheService`, batch `upsertBatch`/`replaceTable`, and explicit guard against writing to the read-only source spreadsheet. Added all of these. |
| `Code.gs` | `doGet`, `setupProject`, `getAppBootstrap`, `testVisibleOutput` | `setupProject` previously threw if unbound; now provisions/uses a dedicated application spreadsheet via `Migrations.ensureDatabaseSpreadsheet()` and runs migrations + seeding. |
| `SourceDataService.gs` | Read-only adapter for `rank/Sheet1` (`getRankingRecords`, `analyzeDuplicatePlayerCodes`) | Only mapped 4 hardcoded event pairs (`K..R`), did not distinguish `POSSIBLE_DATA_ERROR` in duplicate analysis, and did not normalize dates/sourceRow. Upgraded while keeping all existing functions. |
| `CategoryService.gs`, `PlayerService.gs`, `RankingService.gs`, `SearchService.gs`, `ApiService.gs` | Working CRUD/read services | Added caching, `Club` & `Category` joins, `PlayerService.getProfile()`, and new API endpoints (`apiGetHealth`, `apiGetPlayerProfile`, `apiCalculateRankingPreview`, `apiGetGoldPointsTable`). |
| `Index.html`, `Styles.html`, `JavaScript.html` | Initial RTL Arabic UI shell | Preserved working v0.1.0 shell; full 6-module ESLI dashboard scheduled in Phase 7. |
| Missing Core Modules | Absent in v0.1.0 | Created `SecurityService.gs`, `Migrations.gs`, `SeedService.gs`, `AgeEligibilityService.gs`, `TournamentPointsService.gs`, `RankingRulesEngine.gs`, `SourceSyncService.gs`, and `TestSuite.gs`. |

---

## 2. Production System Architecture (Google Apps Script V8 + Google Sheets)

### Technology Stack Constraints
- **Runtime**: Google Apps Script V8 (`appsscript.json`).
- **Database**: Dedicated Google Sheets application spreadsheet (`DATABASE_SPREADSHEET_ID` in `ScriptProperties`).
- **Official Source**: `13IcDe58BZMGSWxcXMMGr4aWIz7zsKlEiNejJZBxegZY` (`rank` / `Sheet1`) — strictly read-only, enforced by `SecurityService.assertNotSourceSpreadsheet()`.
- **Concurrency & Performance**: `LockService.getScriptLock()` wraps all mutations; `CacheService.getScriptCache()` caches frequently read tables with versioned keys; batch `getValues()` / `setValues()` replace cell-by-cell I/O.

### Modular Service Layer
1. **Configuration & Security**: `Config.gs`, `SecurityService.gs`
2. **Persistence & Migrations**: `Database.gs`, `Migrations.gs`, `SeedService.gs`
3. **Official Source & Eligibility**: `SourceDataService.gs`, `SourceSyncService.gs`, `AgeEligibilityService.gs`
4. **Calculation & Points Engine**: `TournamentPointsService.gs`, `RankingRulesEngine.gs`
5. **Query & Web App Layer**: `CategoryService.gs`, `PlayerService.gs`, `RankingService.gs`, `SearchService.gs`, `ApiService.gs`, `Code.gs`
6. **Verification**: `SourceTest.gs`, `TestSuite.gs`

---

## 3. Implementation Roadmap (Phases 1–9)
- [x] **Phase 1**: Existing Project Audit
- [x] **Phase 2**: Database Foundation (dedicated DB, 20 schemas, migrations, seeding, health check)
- [x] **Phase 3**: Official Source Integration (read-only sync, unified players vs category rankings, duplicate audit, age eligibility service)
- [x] **Phase 4**: Ranking Rules Engine (Rules A/B/C, GOLD points table, MD vs Prelim R32 separation, audit output, unit tests)
- [ ] **Phase 5**: Tournament Management & Source Adapters (TournamentSoftware, Squore, Manual CSV/Sheet importer, Draw Progression Engine)
- [ ] **Phase 6**: Live Ranking Engine (real-time match ingestion, player draw progression, provisional snapshots, rank movement)
- [ ] **Phase 7**: Frontend Web App (6 modules: Dashboard, Official Ranking, Live Tournament, Live Ranking, Player Profile, Administration)
- [ ] **Phase 8**: Full Regression, Integration & Performance Testing against live source data
- [ ] **Phase 9**: Web App Deployment, Time-Driven Sync Triggers, Backup & Monitoring
