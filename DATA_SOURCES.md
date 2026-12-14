# ESLI Data Sources & Integration Contracts

## 1. Official Ranking Source Spreadsheet (Read-Only)
- **Spreadsheet ID**: `13IcDe58BZMGSWxcXMMGr4aWIz7zsKlEiNejJZBxegZY`
- **Spreadsheet Name**: `rank`
- **Worksheet**: `Sheet1`
- **Structure**: 1,876 rows × 18 columns (Row 1: main headings, Row 2: tournament subheadings, Rows 3–1876: 1,874 ranking records).
- **Read-Only Enforcement**: `SecurityService.assertNotSourceSpreadsheet()` blocks any write attempt targeting this ID.

### Column Mapping (`SourceDataService.gs`)
| Col | Arabic Heading | Meaning |
| --- | --- | --- |
| A | التصنيف | Current rank |
| B | المرحلة | Ranking category (`BS U11..U23`, `MS`, `GS U11..U23`, `WS`) |
| C | اسم اللاعب | Player name |
| D | كود اللاعب | Unique federation player code |
| E | النادي | Club |
| F | تاريخ الميلاد | Birth date |
| G | نقاط التصنيف | Total ranking score |
| H | المعدل | Tournament average |
| I | نقاط السلوك | Conduct points |
| J | بطولات اللاعب | Number of tournaments |
| K–L | منطقة الإسكندرية | Alexandria points / position (`نقاط` / `مراكز`) |
| M–N | بطولة نادي الجزيرة | El Gezira points / position |
| O–P | بطولة نادي الزهور | El Zohour points / position |
| Q–R | كأس مصر | Egypt Cup points / position |

> **Dynamic Event Parsing**: `parseSourceTournamentHeaders_()` scans columns in `(points, position)` pairs starting at column K so additional tournament columns added later in `Sheet1` are captured automatically.

### Duplicate Player Code Classification
Because players may compete in multiple age categories, repeated `player_code` values are classified non-destructively into:
- `SAME_CATEGORY`: Repeated code within the same category.
- `CROSS_CATEGORY`: Repeated code across multiple categories with consistent player identity.
- `POSSIBLE_DATA_ERROR`: Repeated code with conflicting normalized name, birth date, or category-implied gender.

---

## 2. Planned 2026–2027 Tournament Calendar (`SeedService.gs`)
Seeded as `status = PLANNED` and `tournament_class = UNCONFIRMED` (planned schedule data from federation calendar image, not verified live events):
1. Egyptian Junior Open (5–9 August)
2. Alexandria Regional Championship (10–18 September)
3. El Zohour / El Gezira Club Championship (1–7 October)
4. Egypt Cup (22–30 October)
5. Junior League (9–17 November)
6. El Seid Club Championship (26 November – 2 December)
7. Sporting / Maadi Club Championship (10–16 December)
8. US Junior Open (19–23 December)
9. New Giza Club Championship (24–30 December)

---

## 3. Live Tournament Data Source Strategy (Implemented)
- **Primary / Official Source — `TournamentSoftwareAdapter`** (`tournamentsoftware.com`):
  - Authoritative source for all Egyptian Squash Federation tournaments (`FEDERATION_ORG_ID = 9f8aaac7-8a9d-4511-83ec-a38b95fc2e2e`), official brackets, and verified match results.
  - Because `tournamentsoftware.com` enforces an interactive browser `cookiewall` against server-side `UrlFetchApp`, results are imported cleanly and compliantly via the **TournamentSoftware Smart Paste Importer** (`TournamentSoftwareAdapter.importPastedMatches` with dry-run preview) or **CSV Import** (`ManualResultsAdapter`) inside the Admin tab.
- **Secondary / Optional Real-Time Feed — `SquoreAdapter`** (`squore.double-yellow.be`):
  - Connects to Squore's public JSON feed (`recent.matches.json.php`) for optional automated 5–15 minute live updates (`setupAutoSyncTrigger`) while matches are in progress on court.
- **Manual Fallback — `ManualResultsAdapter`**:
  - Idempotent CSV / batch player-progress import with full `SyncLog` and `AuditLog` tracking.
