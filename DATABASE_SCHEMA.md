# ESLI Database Schema (`SCHEMA_VERSION = 2`)

The application stores all state in a **dedicated Google Spreadsheet** referenced by `ScriptProperties.DATABASE_SPREADSHEET_ID`. The official federation source spreadsheet (`13IcDe58BZMGSWxcXMMGr4aWIz7zsKlEiNejJZBxegZY`) is never mutated.

## Core Principles
1. **Stable Primary Keys**: Every table defines an explicit stable key in `TABLE_KEYS` (`Config.gs`). Row numbers are never used as primary keys.
2. **Player Identity vs Category Ranking**: A player has one unified row in `Players` keyed by `federation_player_code` (`player_id = PLR_<code>`) and one row per category participation in `PlayerCategoryRankings`.
3. **Non-Destructive Migrations**: `Migrations.ensureSheetSchema()` appends new schema columns without overwriting existing rows and blocks destructive schema drift.

## Tables (20 Sheets)

| Sheet Name | Primary Key | Purpose |
| --- | --- | --- |
| `Players` | `player_id` | Unified player identities (`federation_player_code`, `full_name_ar`, `full_name_en`, `gender`, `birth_date`, `club_id`, `nationality`, `active`, `source_url`, `created_at`, `updated_at`) |
| `Clubs` | `club_id` | Normalized clubs (`name_ar`, `name_en`, `active`) |
| `Categories` | `category_id` | 14 official categories (`BS U11..U23`, `MS`, `GS U11..U23`, `WS`) |
| `Seasons` | `season_id` | Season windows and configurable `age_reference_date` |
| `PlayerCategoryRankings` | `ranking_record_id` | Preserves all 1,874+ category ranking records (`official_rank`, `official_points`, `average_points`, `conduct_points`, `tournament_count`, `events_json`, `source_row`, `previous_rank`, `updated_at`) |
| `Rankings` | `ranking_id` | Backward-compatible ranking projection for v0.1.0 API/UI consumers |
| `Tournaments` | `tournament_id` | Planned & active tournaments (`tournament_class`, `points_table_id`, `planned_start_date`, `planned_end_date`, `start_date`, `end_date`, `source_url`, `source_type`, `status`, `notes`, `last_sync_at`) |
| `TournamentCategories` | `tournament_category_id` | Per-tournament category draw & qualifying sizes |
| `TournamentDraws` | `draw_id` | Bracket slots (`round_code`, `draw_position`, `match_id`, `next_match_id`, `next_slot`, `player_id`, `qualifier_reference`) |
| `Matches` | `match_id` | Scheduled, live, and completed matches |
| `MatchResults` | `result_id` | Verified/unverified imported match results with `source_timestamp` and `imported_at` |
| `TournamentPlayerProgress` | `progress_id` | Player progression (`ACTIVE`, `ELIMINATED`, `WITHDRAWN`, `RETIRED`, `DISQUALIFIED`), provisional and final points |
| `TournamentPoints` | `points_id` | Configurable points tables (seeded with `GOLD_OFFICIAL_V1`, 55 rows) |
| `RankingRules` | `rule_id` | Season-scoped configurable ranking calculation parameters |
| `LiveRankings` | `snapshot_id` | Provisional live ranking snapshots with rank changes |
| `RankingHistory` | `history_id` | Historical reproducible score breakdowns (`counted_tournaments`, `excluded_tournaments`) |
| `SyncLog` | `sync_id` | Source synchronization audit (`records_imported`, `errors`, `started_at`, `completed_at`) |
| `Settings` | `key` | Application configuration (`schema_version`, `active_season_id`, `sync_interval_minutes`, `enforce_age_eligibility`) |
| `Users` | `user_id` | Role-based access control (`SUPER_ADMIN`, `ADMIN`, `DATA_OPERATOR`, `VIEWER`, `PUBLIC`) |
| `AuditLog` | `timestamp` | Security & mutation audit trail |
