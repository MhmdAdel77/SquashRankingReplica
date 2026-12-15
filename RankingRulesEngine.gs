/**
 * Official Egyptian Squash Federation Ranking Rules Engine.
 *
 * Page 17 Regulations Implemented:
 * - Rule A (1-4 tournaments): Sum of tournament points / 4 + conduct points.
 * - Rule B (5-8 tournaments): Exclude 1 lowest tournament, average remaining + conduct points.
 * - Rule C (9+ tournaments): Exclude 2 lowest tournaments, average remaining + conduct points.
 *
 * All calculations are deterministic, scratch-reproducible, and return full audit breakdowns.
 */
const RankingRulesEngine = {
  getDefaultRules: function() {
    return {
      firstFourDivisor: 4,
      tier5To8DropLowest: 1,
      tier5To8DivisorMode: "REMAINING_COUNT",
      tier9PlusDropLowest: 2,
      tier9PlusDivisorMode: "REMAINING_COUNT",
      roundingDecimalPlaces: 2,
      ruleBVerified: false,
      ruleCVerified: false,
    };
  },

  loadSeasonRules: function(seasonId) {
    const defaults = this.getDefaultRules();
    try {
      const targetSeason =
        seasonId || Database.getSetting("active_season_id", "SEASON_2026_2027");
      const rows = Database.findByField(
        APP.SHEETS.RANKING_RULES,
        "season_id",
        targetSeason,
        { useCache: true }
      );
      rows.forEach(function(r) {
        if (r.rule_type === "FIRST_FOUR_DIVISOR" && Number(r.rule_value) > 0) {
          defaults.firstFourDivisor = Number(r.rule_value);
        } else if (r.rule_type === "TIER_5_8_DROP_LOWEST" && Number(r.rule_value) >= 0) {
          defaults.tier5To8DropLowest = Number(r.rule_value);
        } else if (r.rule_type === "TIER_5_8_DIVISOR_MODE" && r.rule_value) {
          defaults.tier5To8DivisorMode = String(r.rule_value).trim();
        } else if (r.rule_type === "TIER_9_PLUS_DROP_LOWEST" && Number(r.rule_value) >= 0) {
          defaults.tier9PlusDropLowest = Number(r.rule_value);
        } else if (r.rule_type === "TIER_9_PLUS_DIVISOR_MODE" && r.rule_value) {
          defaults.tier9PlusDivisorMode = String(r.rule_value).trim();
        } else if (r.rule_type === "ROUNDING_DECIMAL_PLACES" && r.rule_value !== "") {
          defaults.roundingDecimalPlaces = Number(r.rule_value);
        }
      });
    } catch (err) {
      // Fallback to defaults when running pure unit tests without SpreadsheetApp.
    }
    return defaults;
  },

  roundValue_: function(value, decimals) {
    if (decimals === null || decimals === undefined || isNaN(decimals)) return value;
    const factor = Math.pow(10, Number(decimals));
    return Math.round((value + Number.EPSILON) * factor) / factor;
  },

  resolveDivisor_: function(remainingCount, totalCount, mode, fixedValue) {
    if (mode === "TOTAL_COUNT") return Math.max(totalCount, 1);
    if (mode === "FIXED_4") return 4;
    if (mode === "MIN_4_OR_REMAINING") return Math.max(remainingCount, 4);
    if (typeof fixedValue === "number" && fixedValue > 0) return fixedValue;
    return Math.max(remainingCount, 1);
  },

  /**
   * Deterministic ranking score calculation with full audit output.
   */
  calculateScore: function(input) {
    input = input || {};
    const rules = Object.assign({}, this.getDefaultRules(), input.rules || {});
    const rawTournaments = Array.isArray(input.tournaments) ? input.tournaments : [];
    const conductPoints =
      input.conductPoints === null || input.conductPoints === undefined || input.conductPoints === ""
        ? 0
        : Number(input.conductPoints);
    const warnings = [];

    const eligibleTournaments = [];
    const nonCountedTournaments = [];

    rawTournaments.forEach(function(item, index) {
      const normalized = {
        tournamentId: item.tournamentId || item.key || "T_" + (index + 1),
        name: item.name || item.tournamentId || "Tournament " + (index + 1),
        points:
          item.points === null || item.points === undefined || item.points === ""
            ? null
            : Number(item.points),
        countsTowardRanking: item.countsTowardRanking !== false,
        nonDroppable: Boolean(item.nonDroppable || item.isFirstMatchWalkover),
        date: item.date || "",
        isProvisional: Boolean(item.isProvisional),
      };

      if (
        normalized.countsTowardRanking &&
        normalized.points !== null &&
        Number.isFinite(normalized.points)
      ) {
        eligibleTournaments.push(normalized);
      } else {
        nonCountedTournaments.push(
          Object.assign({}, normalized, {
            exclusionReason: !normalized.countsTowardRanking
              ? "NOT_ELIGIBLE_FOR_RANKING"
              : "NO_CONFIRMED_POINTS",
          })
        );
      }
    });

    const count = eligibleTournaments.length;
    let ruleApplied = "RULE_A_FIRST_FOUR";
    let dropCount = 0;
    let divisor = rules.firstFourDivisor || 4;

    if (count >= 5 && count <= 8) {
      ruleApplied = "RULE_B_FIVE_TO_EIGHT";
      dropCount = Math.min(rules.tier5To8DropLowest, Math.max(count - 1, 0));
      if (!rules.ruleBVerified) {
        warnings.push(
          "Rule B (5-8 tournaments) denominator uses configurable mode '" +
            rules.tier5To8DivisorMode +
            "'; validate against official federation examples."
        );
      }
    } else if (count >= 9) {
      ruleApplied = "RULE_C_NINE_PLUS";
      dropCount = Math.min(rules.tier9PlusDropLowest, Math.max(count - 1, 0));
      if (!rules.ruleCVerified) {
        warnings.push(
          "Rule C (9+ tournaments) denominator uses configurable mode '" +
            rules.tier9PlusDivisorMode +
            "'; validate against official federation examples."
        );
      }
    }

    // Sort ascending deterministically to identify the lowest-scoring DROPPABLE tournaments.
    // Official ESF Regulations p.15 item 6: First-match W.O. (0 pts, nonDroppable=true) can NEVER be dropped.
    const droppableAsc = eligibleTournaments
      .filter(function(t) { return !t.nonDroppable; })
      .sort(function(a, b) {
        if (a.points !== b.points) return a.points - b.points;
        if (a.date !== b.date) return String(a.date).localeCompare(String(b.date));
        return String(a.tournamentId).localeCompare(String(b.tournamentId));
      });
    const nonDroppableList = eligibleTournaments.filter(function(t) { return t.nonDroppable; });

    const actualDropCount = Math.min(dropCount, droppableAsc.length);
    const excludedLowest = droppableAsc.slice(0, actualDropCount).map(function(t) {
      return Object.assign({}, t, { exclusionReason: "LOWEST_TOURNAMENT_DROPPED" });
    });
    const countedTournaments = droppableAsc.slice(actualDropCount).concat(nonDroppableList);

    if (ruleApplied === "RULE_B_FIVE_TO_EIGHT") {
      divisor = this.resolveDivisor_(
        countedTournaments.length,
        count,
        rules.tier5To8DivisorMode
      );
    } else if (ruleApplied === "RULE_C_NINE_PLUS") {
      divisor = this.resolveDivisor_(
        countedTournaments.length,
        count,
        rules.tier9PlusDivisorMode
      );
    }

    const totalCountedPoints = countedTournaments.reduce(function(sum, t) {
      return sum + t.points;
    }, 0);

    const averagePointsRaw = divisor > 0 ? totalCountedPoints / divisor : 0;
    const finalRankingScoreRaw = averagePointsRaw + conductPoints;
    const decimals = rules.roundingDecimalPlaces;
    const averagePoints = this.roundValue_(averagePointsRaw, decimals);
    const finalRankingScore = this.roundValue_(finalRankingScoreRaw, decimals);

    return {
      ruleApplied: ruleApplied,
      totalTournamentRecords: rawTournaments.length,
      eligibleTournamentCount: count,
      countedTournaments: countedTournaments,
      countedTournamentCount: countedTournaments.length,
      excludedTournaments: excludedLowest.concat(nonCountedTournaments),
      excludedLowestCount: excludedLowest.length,
      totalCountedPoints: totalCountedPoints,
      divisor: divisor,
      averagePointsRaw: averagePointsRaw,
      averagePoints: averagePoints,
      conductPoints: conductPoints,
      finalRankingScoreRaw: finalRankingScoreRaw,
      finalRankingScore: finalRankingScore,
      isProvisional: eligibleTournaments.some(function(t) {
        return t.isProvisional;
      }),
      warnings: warnings,
    };
  },

  /**
   * Recalculates a player's ranking from scratch when incorporating a provisional live tournament,
   * accounting for tournament replacement vs addition vs non-counting events.
   */
  calculateWithProvisionalTournament: function(params) {
    params = params || {};
    const historical = Array.isArray(params.historicalTournaments)
      ? params.historicalTournaments.slice()
      : [];
    const provisional = params.provisionalTournament || null;
    const conductPoints = params.conductPoints || 0;
    const rules = params.rules || this.getDefaultRules();

    const official = this.calculateScore({
      tournaments: historical,
      conductPoints: conductPoints,
      rules: rules,
    });

    if (!provisional) {
      return {
        official: official,
        provisional: official,
        pointsDelta: 0,
        replacementApplied: false,
        replacedTournamentId: null,
        isProvisional: false,
      };
    }

    let replacementApplied = false;
    let replacedTournamentId = null;
    const combined = historical.slice();
    const targetReplaceId = provisional.replacesTournamentId || provisional.tournamentId;

    if (targetReplaceId) {
      const idx = combined.findIndex(function(t) {
        return String(t.tournamentId) === String(targetReplaceId);
      });
      if (idx !== -1) {
        replacedTournamentId = combined[idx].tournamentId;
        combined[idx] = Object.assign({}, provisional, { isProvisional: true });
        replacementApplied = true;
      }
    }

    if (!replacementApplied) {
      combined.push(Object.assign({}, provisional, { isProvisional: true }));
    }

    const provisionalCalc = this.calculateScore({
      tournaments: combined,
      conductPoints: conductPoints,
      rules: rules,
    });

    const delta = this.roundValue_(
      provisionalCalc.finalRankingScoreRaw - official.finalRankingScoreRaw,
      rules.roundingDecimalPlaces
    );

    return {
      official: official,
      provisional: provisionalCalc,
      pointsDelta: delta,
      replacementApplied: replacementApplied,
      replacedTournamentId: replacedTournamentId,
      isProvisional: provisionalCalc.isProvisional,
    };
  },

  normalizeBirthDateSortKey_: function(val) {
    if (!val) return "";
    if (typeof TournamentSoftwareAdapter !== "undefined" && TournamentSoftwareAdapter.normalizeCairoDateYmd) {
      return TournamentSoftwareAdapter.normalizeCairoDateYmd(val) || "";
    }
    const s = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const d = new Date(s);
    return isNaN(d.getTime()) ? "" : d.toISOString().slice(0, 10);
  },

  /**
   * Sorts a category's players and assigns strictly sequential unique ranks (no duplicate ranks).
   * Federation tie-breaker on exact same points: younger player (later birth date) ranks higher.
   * Positive rankChange means the player moved UP (e.g. from rank 10 to rank 6 -> +4).
   */
  rankPlayers: function(entries) {
    const self = this;
    const sorted = (entries || []).slice().sort(function(a, b) {
      const scoreA = Number(a.score || 0);
      const scoreB = Number(b.score || 0);
      if (scoreB !== scoreA) return scoreB - scoreA;

      // Exact points tie-breaker: younger player (later YYYY-MM-DD birth date) ranks higher
      const dobA = self.normalizeBirthDateSortKey_(a.birthDate || a.birth_date);
      const dobB = self.normalizeBirthDateSortKey_(b.birthDate || b.birth_date);
      if (dobA !== dobB) {
        if (!dobA) return 1;
        if (!dobB) return -1;
        return dobB.localeCompare(dobA);
      }

      const avgA = Number(a.averagePoints || 0);
      const avgB = Number(b.averagePoints || 0);
      if (avgB !== avgA) return avgB - avgA;

      const condA = Number(a.conductPoints || 0);
      const condB = Number(b.conductPoints || 0);
      if (condB !== condA) return condB - condA;

      const prevA = a.previousRank !== null && a.previousRank !== undefined && a.previousRank !== "" ? Number(a.previousRank) : 999999;
      const prevB = b.previousRank !== null && b.previousRank !== undefined && b.previousRank !== "" ? Number(b.previousRank) : 999999;
      if (prevA !== prevB) return prevA - prevB;

      return String(a.playerId || "").localeCompare(String(b.playerId || ""));
    });

    return sorted.map(function(entry, index) {
      const currentRank = index + 1;
      const prevRank =
        entry.previousRank !== undefined &&
        entry.previousRank !== null &&
        entry.previousRank !== ""
          ? Number(entry.previousRank)
          : null;
      const rankChange = prevRank !== null ? prevRank - currentRank : 0;

      return Object.assign({}, entry, {
        currentRank: currentRank,
        previousRank: prevRank,
        rankChange: rankChange,
        movement: rankChange > 0 ? "UP" : rankChange < 0 ? "DOWN" : "UNCHANGED",
      });
    });
  },

  /**
   * Regression audit against the official ranking spreadsheet (read-only).
   * Compares calculated averagePoints & finalRankingScore against source Columns H & G.
   */
  validateAgainstOfficialSource: function(tolerance) {
    const eps = typeof tolerance === "number" ? tolerance : 0.05;
    const records = SourceDataService.getRankingRecords();
    const rules = this.loadSeasonRules();
    const self = this;

    let totalChecked = 0;
    let exactMatchesVisibleOnly = 0;
    let exactMatchesReconciled = 0;
    let unlistedEventRowsCount = 0;
    const mismatches = [];
    const byCount = {};

    records.forEach(function(rec) {
      const visibleTournaments = (rec.tournaments || [])
        .filter(function(ev) {
          return ev.points !== null;
        })
        .map(function(ev) {
          return {
            tournamentId: ev.key,
            name: ev.name,
            points: ev.points,
            countsTowardRanking: true,
          };
        });

      const reconciledTournaments = visibleTournaments.slice();
      if (rec.unlistedOfficialPoints && rec.unlistedOfficialPoints > 0) {
        unlistedEventRowsCount++;
        reconciledTournaments.push({
          tournamentId: "OFFICIAL_UNLISTED_TOURNAMENT",
          name: "Unlisted Official Tournament",
          points: rec.unlistedOfficialPoints,
          countsTowardRanking: true,
        });
      }

      const calcVisible = self.calculateScore({
        tournaments: visibleTournaments,
        conductPoints: rec.conductPoints || 0,
        rules: rules,
      });

      const calcReconciled = self.calculateScore({
        tournaments: reconciledTournaments,
        conductPoints: rec.conductPoints || 0,
        rules: rules,
      });

      totalChecked++;
      const countKey = String(reconciledTournaments.length);
      if (!byCount[countKey]) byCount[countKey] = { total: 0, matched: 0, mismatched: 0 };
      byCount[countKey].total++;

      const expectedTotal = rec.totalPoints;
      const expectedAverage = rec.averagePoints;

      const visTotalDiff =
        expectedTotal !== null ? Math.abs(calcVisible.finalRankingScoreRaw - expectedTotal) : 0;
      const visAvgDiff =
        expectedAverage !== null ? Math.abs(calcVisible.averagePointsRaw - expectedAverage) : 0;
      if (visTotalDiff <= eps && visAvgDiff <= eps) {
        exactMatchesVisibleOnly++;
      }

      const recTotalDiff =
        expectedTotal !== null ? Math.abs(calcReconciled.finalRankingScoreRaw - expectedTotal) : 0;
      const recAvgDiff =
        expectedAverage !== null ? Math.abs(calcReconciled.averagePointsRaw - expectedAverage) : 0;

      if (recTotalDiff <= eps && recAvgDiff <= eps) {
        exactMatchesReconciled++;
        byCount[countKey].matched++;
      } else {
        byCount[countKey].mismatched++;
        if (mismatches.length < 25) {
          mismatches.push({
            sourceRow: rec.sourceRow,
            category: rec.category,
            playerCode: rec.playerCode,
            playerName: rec.playerName,
            reportedTournamentCount: rec.tournamentCount,
            parsedEventCount: visibleTournaments.length,
            unlistedOfficialPoints: rec.unlistedOfficialPoints || 0,
            officialAverage: expectedAverage,
            calculatedAverage: calcReconciled.averagePoints,
            conductPoints: rec.conductPoints,
            officialTotal: expectedTotal,
            calculatedTotal: calcReconciled.finalRankingScore,
            ruleApplied: calcReconciled.ruleApplied,
          });
        }
      }
    });

    const report = {
      ok: mismatches.length === 0,
      tolerance: eps,
      totalChecked: totalChecked,
      exactMatchesVisibleOnly: exactMatchesVisibleOnly,
      exactMatchesReconciled: exactMatchesReconciled,
      unlistedEventRowsCount: unlistedEventRowsCount,
      mismatchesCount: totalChecked - exactMatchesReconciled,
      byTournamentCountBreakdown: byCount,
      mismatchesSample: mismatches,
    };

    console.log(JSON.stringify(report, null, 2));
    return report;
  },
};
