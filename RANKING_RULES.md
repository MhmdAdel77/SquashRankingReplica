# Egyptian Squash Federation — Ranking Rules & Points Specification

## 1. Official Calculation Rules (Federation Regulations Page 17)

Implemented in `RankingRulesEngine.gs`:

### Rule A — First 4 Tournaments (`0 <= N <= 4`)
- Sum all eligible tournament points earned.
- Divide by **4** (fixed divisor, regardless of whether the player played 1, 2, 3, or 4 tournaments).
- Add conduct points (`نقاط السلوك`).
- Formula: `Ranking Score = (Sum of Tournament Points / 4) + Conduct Points`.

### Rule B — 5th through 8th Tournaments (`5 <= N <= 8`)
- Exclude the **1** tournament with the lowest points.
- Calculate the average of the remaining tournaments (configurable via `TIER_5_8_DIVISOR_MODE`, defaulting to `REMAINING_COUNT`).
- Add conduct points.

### Rule C — 9th Tournament Onward (`N >= 9`)
- Exclude the **2** tournaments with the lowest points.
- Calculate the average of the remaining tournaments (configurable via `TIER_9_PLUS_DIVISOR_MODE`, defaulting to `REMAINING_COUNT`).
- Add conduct points.

---

## 2. Official GOLD Tournament Points Distribution (`TournamentPointsService.gs`)

| Round / Position | Draw Type | Republic (`بطولة الجمهورية`) | Egypt Cup (`بطولة كأس مصر`) | Regions (`بطولات المناطق`) | Club Tier 1 (`أندية فئة أولى`) | Club Tier 2 (`أندية فئة ثانية`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| `FIRST` | MAIN | 3000 | 2250 | 1685 | 950 | 535 |
| `SECOND` | MAIN | 2250 | 1685 | 1265 | 710 | 400 |
| `THIRD` | MAIN | 1685 | 1265 | 950 | 535 | 300 |
| `FOURTH` | MAIN | 1265 | 950 | 710 | 400 | 225 |
| `QF` | MAIN | 950 | 710 | 535 | 300 | 170 |
| `R16` | MAIN | 710 | 535 | 400 | 225 | 125 |
| `MD_R32` | MAIN | 535 | 400 | 300 | 170 | 95 |
| `PRELIM_R32` | QUALIFYING | 400 | 300 | 225 | 125 | 70 |
| `R64` | QUALIFYING | 300 | 225 | 170 | 95 | 55 |
| `R128` | QUALIFYING | 225 | 170 | 125 | 70 | 30 |
| `R256` | QUALIFYING | 170 | 125 | 95 | 55 | 10 |

### Preliminary R32 vs Main Draw R32 Guard
`TournamentPointsService.resolveRoundCode()` rejects ambiguous `"R32"` inputs unless `drawType` (`"MAIN"` or `"QUALIFYING"`) is explicitly supplied, preventing confusion between `MD_R32` and `PRELIM_R32`.

---

## 3. Age Eligibility Rules (`AgeEligibilityService.gs`)
- Age progression order: `U11 -> U13 -> U15 -> U17 -> U19 -> U23 -> SENIOR`.
- A player may participate in their eligible base age category or any **older** category.
- A player may **never** participate in a **younger** category than their eligible base category.

---

## 4. Open Regulatory Items (Explicitly Configurable, Not Invented)

1. **Season Age Cutoff Date (`Seasons.age_reference_date`)**: Left blank until official federation seasonal regulations confirm the exact reference date. `AgeEligibilityService` returns `PENDING_REGULATION_CUTOFF` rather than guessing.
2. **Rule B & Rule C Exact Denominator / Incomplete Records**: Configurable via `RankingRules` (`TIER_5_8_DIVISOR_MODE`, `TIER_9_PLUS_DIVISOR_MODE`). Must be verified by running `runRankingValidationAudit()` against official federation examples before locking.
3. **Non-GOLD Tournament Classifications**: `GOLD_OFFICIAL_V1` is never applied automatically to tournaments marked `UNCONFIRMED` or other tiers (e.g. Silver/Bronze if applicable).
4. **Exceptional Match Status Points (`WALKOVER`, `RETIRED`, `WITHDRAWN`, `DISQUALIFIED`)**: Handled via configurable `statusPolicy` and `RankingRules` placeholders; flagged as `verified: false` until confirmed by official regulations.
