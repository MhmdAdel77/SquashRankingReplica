/**
 * Live Provisional Ranking Engine & What-If Rank Simulator.
 * Combines official PlayerCategoryRankings with active TournamentPlayerProgress,
 * recalculates every affected category from scratch via RankingRulesEngine,
 * computes rank movement, persists LiveRankings snapshots, and powers What-If simulations.
 */
const LiveRankingEngine = {
  DEFAULT_ACTIVE_TOURNAMENT_ID: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",

  parseEventsJson_: function(eventsJson) {
    if (!eventsJson) return [];
    try {
      const parsed = typeof eventsJson === "string" ? JSON.parse(eventsJson) : eventsJson;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter(function(ev) {
          return ev && ev.points !== null && ev.points !== undefined && ev.points !== "";
        })
        .map(function(ev, idx) {
          return {
            tournamentId: ev.key || ev.tournamentId || "HIST_" + (idx + 1),
            name: ev.name || "Event " + (idx + 1),
            points: Number(ev.points),
            position: ev.position !== undefined ? ev.position : null,
            positionRaw:
              ev.positionRaw !== undefined && ev.positionRaw !== ""
                ? String(ev.positionRaw)
                : ev.position !== null && ev.position !== undefined
                  ? String(ev.position)
                  : "",
            isUnlistedOfficial: Boolean(ev.isUnlistedOfficial),
            countsTowardRanking: true,
          };
        });
    } catch (err) {
      return [];
    }
  },

  todayCairoIso_: function() {
    try {
      if (typeof Utilities !== "undefined" && Utilities.formatDate) {
        return Utilities.formatDate(new Date(), APP.TIME_ZONE || "Africa/Cairo", "yyyy-MM-dd");
      }
    } catch (err) {
      // Fallback
    }
    return new Date().toISOString().slice(0, 10);
  },

  /**
   * Invalidates all cached per-category live ranking payloads so visitors immediately see updates.
   */
  clearCategoryCaches: function(tournamentId, seasonId, categoryIds) {
    try {
      if (typeof CacheService === "undefined" || !CacheService.getScriptCache) return 0;
      const season = seasonId || Database.getSetting("active_season_id", "SEASON_2026_2027");
      const tid = tournamentId || this.DEFAULT_ACTIVE_TOURNAMENT_ID;
      // categoryIds (اختياري): إبطال الفئات المتأثرة فقط بدل كل الفئات.
      const ids = categoryIds && categoryIds.length
        ? categoryIds
        : CategoryService.list().map(function(c) { return c.category_id; });
      const keys = ids.map(function(id) {
        return Database.cacheKey_("LIVE_CAT_V2_" + season + "_" + tid + "_" + id);
      });
      keys.push(Database.cacheKey_("TABLE_" + APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS));
      keys.push(Database.cacheKey_("TABLE_" + APP.SHEETS.PLAYER_CATEGORY_RANKINGS));
      keys.push(Database.cacheKey_("TABLE_" + APP.SHEETS.LIVE_RANKINGS));
      CacheService.getScriptCache().removeAll(keys);
      return keys.length;
    } catch (err) {
      return 0;
    }
  },

  /**
   * Computes live provisional rankings for one or all categories for a given tournament.
   * Includes match-day over-age detection, points vs age-out rank change decomposition,
   * and dropped lowest tournament IDs for Rule B/C strikethrough rendering.
   */
  getLiveRankingTable: function(filters) {
    filters = filters || {};
    const seasonId =
      filters.seasonId || Database.getSetting("active_season_id", "SEASON_2026_2027");
    const tournamentId = filters.tournamentId || this.DEFAULT_ACTIVE_TOURNAMENT_ID;
    const categoryFilter = String(filters.categoryId || "").trim();
    const clubFilter = String(filters.clubId || "").trim();
    const query = String(filters.query || "").trim().toLocaleLowerCase();
    const includeOverAge = filters.showOverAge !== false;

    // Fast CacheService hit for single-category unfiltered views (~25-45 KB, < 200ms)
    const canUseCategoryCache =
      Boolean(categoryFilter) && !clubFilter && !query && includeOverAge && !filters.bypassCache;
    const cacheKey = "LIVE_CAT_V2_" + seasonId + "_" + tournamentId + "_" + categoryFilter;
    if (canUseCategoryCache) {
      const cached = Database.cacheGet(cacheKey);
      if (cached) return cached;
    }

    const rules = RankingRulesEngine.loadSeasonRules(seasonId);
    const playerMap = Database.indexBy(APP.SHEETS.PLAYERS, "player_id", { useCache: true });
    const clubMap = Database.indexBy(APP.SHEETS.CLUBS, "club_id", { useCache: true });
    const categoryMap = Database.indexBy(APP.SHEETS.CATEGORIES, "category_id", { useCache: true });
    const tournament = TournamentService.getById(tournamentId);
    const configuredAgeRef = AgeEligibilityService.getSeasonAgeReferenceDate(seasonId);
    const effectiveAgeRefDate = configuredAgeRef || this.todayCairoIso_();

    const pcrRows = Database.records(APP.SHEETS.PLAYER_CATEGORY_RANKINGS, { useCache: true }).filter(
      function(row) {
        if (seasonId && row.season_id && String(row.season_id) !== String(seasonId)) return false;
        if (categoryFilter && String(row.category_id) !== categoryFilter) return false;
        return true;
      }
    );

    const allProgressRows = Database.records(APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS, {
      useCache: false,
    });
    const progressRows = allProgressRows.filter(function(p) {
      return String(p.tournament_id) === String(tournamentId);
    });

    const maadiTournament = TournamentService.list({}).find(function(t) {
      return (
        String(t.tournament_id) === "CAL_2026_MAADI_CLUB" ||
        (/معاد|maadi/i.test(String(t.name || "")) &&
          String(t.tournament_id) !== String(tournamentId))
      );
    });
    const maadiProgressByKey = {};
    if (maadiTournament) {
      allProgressRows.forEach(function(p) {
        if (String(p.tournament_id) === String(maadiTournament.tournament_id)) {
          maadiProgressByKey[String(p.category_id) + "::" + String(p.player_id)] = p;
        }
      });
    }

    const progressByKey = {};
    progressRows.forEach(function(p) {
      const k = String(p.category_id) + "::" + String(p.player_id);
      progressByKey[k] = p;
    });

    // Group ranking records by category so each category is ranked independently
    const byCategory = {};
    pcrRows.forEach(function(row) {
      const catId = String(row.category_id);
      if (!byCategory[catId]) byCategory[catId] = [];
      byCategory[catId].push(row);
    });

    const allRankedRows = [];
    const self = this;

    Object.keys(byCategory).forEach(function(catId) {
      const cat = categoryMap[catId] || {
        category_id: catId,
        code: catId,
        name_ar: catId,
        sort_order: 999,
      };
      const entries = byCategory[catId].map(function(rec) {
        const player = playerMap[String(rec.player_id)] || {};
        const club = clubMap[String(player.club_id)] || {};
        const historical = self.parseEventsJson_(rec.events_json);
        const conductPoints = Number(rec.conduct_points || 0);
        const progress = progressByKey[catId + "::" + String(rec.player_id)] || null;
        const maadiProgress = maadiProgressByKey[catId + "::" + String(rec.player_id)] || null;

        let provisionalEvent = null;
        if (
          progress &&
          progress.provisional_points !== "" &&
          progress.provisional_points !== null &&
          progress.provisional_points !== undefined
        ) {
          provisionalEvent = {
            tournamentId: tournamentId,
            name: (tournament && tournament.name) || tournamentId,
            points: Number(progress.provisional_points),
            countsTowardRanking: true,
            isProvisional: true,
          };
        } else if (
          maadiProgress &&
          maadiProgress.provisional_points !== "" &&
          maadiProgress.provisional_points !== null &&
          maadiProgress.provisional_points !== undefined
        ) {
          provisionalEvent = {
            tournamentId: maadiTournament.tournament_id,
            name: maadiTournament.name || "بطولة المعادي",
            points: Number(maadiProgress.provisional_points),
            countsTowardRanking: true,
            isProvisional: true,
          };
        }

        const evalRes = RankingRulesEngine.calculateWithProvisionalTournament({
          historicalTournaments: historical,
          provisionalTournament: provisionalEvent,
          conductPoints: conductPoints,
          rules: rules,
        });

        // If no provisional event is active, use official_points from sheet as exact baseline
        const officialScore =
          rec.official_points !== "" && rec.official_points !== null
            ? Number(rec.official_points)
            : evalRes.official.finalRankingScore;
        const provisionalScore = provisionalEvent
          ? evalRes.provisional.finalRankingScore
          : officialScore;

        let isOverAge = false;
        if (effectiveAgeRefDate && player.birth_date) {
          const elig = AgeEligibilityService.evaluateEligibility({
            birthDate: player.birth_date,
            seasonAgeReferenceDate: effectiveAgeRefDate,
            participationCategory: cat.code || catId,
          });
          isOverAge = elig.allowed === false;
        }

        const droppedTournamentIds = (evalRes.provisional.excludedTournaments || [])
          .filter(function(ex) {
            return ex.exclusionReason === "LOWEST_TOURNAMENT_DROPPED";
          })
          .map(function(ex) {
            return String(ex.tournamentId || "");
          });

        return {
          rankingRecordId: rec.ranking_record_id,
          playerId: rec.player_id,
          federationPlayerCode: player.federation_player_code || "",
          playerName: player.full_name_ar || player.full_name_en || rec.player_id,
          playerNameEn: player.full_name_en || "",
          clubId: player.club_id || "",
          clubName: club.name_ar || club.name_en || "",
          birthDate: player.birth_date || "",
          categoryId: catId,
          categoryCode: cat.code || catId,
          categoryNameAr: cat.name_ar || catId,
          categorySortOrder: Number(cat.sort_order) || 999,
          previousRank: rec.official_rank !== "" ? Number(rec.official_rank) : null,
          officialScore: officialScore,
          score: provisionalScore,
          provisionalScore: provisionalScore,
          averagePoints: provisionalEvent
            ? evalRes.provisional.averagePoints
            : Number(rec.average_points || evalRes.official.averagePoints),
          conductPoints: conductPoints,
          tournamentCount: provisionalEvent
            ? evalRes.provisional.eligibleTournamentCount
            : Number(rec.tournament_count || historical.length),
          addedPoints: progress && progress.provisional_points !== "" ? Number(progress.provisional_points) : null,
          roundReached: progress ? progress.last_completed_round || "" : "",
          tournamentStatus: progress ? progress.current_status || "" : "",
          maadiPoints: maadiProgress && maadiProgress.provisional_points !== "" ? Number(maadiProgress.provisional_points) : null,
          maadiRound: maadiProgress ? maadiProgress.last_completed_round || "" : "",
          droppedTournamentIds: droppedTournamentIds,
          isProvisional: Boolean(provisionalEvent),
          isOverAge: isOverAge,
          historicalEvents: historical,
        };
      });

      // Rank all entries by points only (preserving previousRank on ties) to isolate points movement
      const rankedPointsOnlyAll = entries
        .slice()
        .sort(function(a, b) {
          const scoreB = Number(b.score || 0);
          const scoreA = Number(a.score || 0);
          if (scoreB !== scoreA) return scoreB - scoreA;
          const prevA = a.previousRank !== null && a.previousRank !== undefined && a.previousRank !== "" ? Number(a.previousRank) : 999999;
          const prevB = b.previousRank !== null && b.previousRank !== undefined && b.previousRank !== "" ? Number(b.previousRank) : 999999;
          if (prevA !== prevB) return prevA - prevB;
          return String(a.playerId || "").localeCompare(String(b.playerId || ""));
        });
      const rankPointsOnlyByPlayer = {};
      rankedPointsOnlyAll.forEach(function(r, idx) {
        rankPointsOnlyByPlayer[String(r.playerId)] = idx + 1;
      });

      // Rank all entries with younger-DOB tie-breaker (before over-age removal)
      const rankedAll = RankingRulesEngine.rankPlayers(entries);
      const rankAllByPlayer = {};
      rankedAll.forEach(function(r) {
        rankAllByPlayer[String(r.playerId)] = r.currentRank;
      });

      // Rank eligible (non-over-age) players for the live category rank
      const eligibleOnly = entries.filter(function(e) {
        return !e.isOverAge;
      });
      const overAgeOnly = entries.filter(function(e) {
        return e.isOverAge;
      });
      const rankedEligible = RankingRulesEngine.rankPlayers(eligibleOnly);

      rankedEligible.forEach(function(item) {
        const rankByPointsOnly = rankPointsOnlyByPlayer[String(item.playerId)] || item.currentRank;
        const rankWithoutAgeOut = rankAllByPlayer[String(item.playerId)] || item.currentRank;
        const ageTieGain = rankByPointsOnly - rankWithoutAgeOut;
        const ageOutGain = rankWithoutAgeOut - item.currentRank;
        const pointsDeltaRank =
          item.previousRank !== null ? item.previousRank - rankByPointsOnly : 0;
        item.ageOutRankChange = ageTieGain + ageOutGain;
        item.pointsRankChange = pointsDeltaRank;
        allRankedRows.push(item);
      });

      overAgeOnly
        .sort(function(a, b) {
          return Number(b.score || 0) - Number(a.score || 0);
        })
        .forEach(function(item) {
          allRankedRows.push(
            Object.assign({}, item, {
              currentRank: null,
              rankChange: 0,
              pointsRankChange: 0,
              ageOutRankChange: 0,
              movement: "OVER_AGE",
            })
          );
        });
    });

    // Sort globally by category sort_order, then eligible ranks first, then over-age at bottom
    allRankedRows.sort(function(a, b) {
      if (a.categorySortOrder !== b.categorySortOrder) {
        return a.categorySortOrder - b.categorySortOrder;
      }
      if (a.isOverAge !== b.isOverAge) return a.isOverAge ? 1 : -1;
      return (a.currentRank || 99999) - (b.currentRank || 99999);
    });

    // Apply presentation filters AFTER category ranking so ranks remain accurate
    const filtered = allRankedRows.filter(function(row) {
      if (!includeOverAge && row.isOverAge) return false;
      if (clubFilter && String(row.clubId) !== clubFilter) return false;
      if (query) {
        const hay = [
          row.playerName,
          row.playerNameEn,
          row.federationPlayerCode,
          row.clubName,
          row.categoryCode,
        ]
          .join(" ")
          .toLocaleLowerCase();
        if (hay.indexOf(query) === -1) return false;
      }
      return true;
    });

    // Discover ordered official tournament columns present in historical events
    const tournamentColumnsMap = {};
    const tournamentColumns = [];
    allRankedRows.forEach(function(row) {
      (row.historicalEvents || []).forEach(function(ev) {
        if (ev.isUnlistedOfficial) return;
        const key = String(ev.tournamentId || "");
        if (key && !tournamentColumnsMap[key]) {
          tournamentColumnsMap[key] = true;
          tournamentColumns.push({ key: key, name: ev.name || key });
        }
      });
    });

    const response = {
      ok: true,
      seasonId: seasonId,
      tournamentId: tournamentId,
      tournament: tournament,
      tournamentColumns: tournamentColumns,
      lastOfficialSyncAt: Database.getSetting("last_official_sync_at", ""),
      totalBeforeFilters: allRankedRows.length,
      totalDisplayed: filtered.length,
      activePlayersInTournament: progressRows.length,
      rows: filtered,
    };

    if (canUseCategoryCache) {
      Database.cachePut(cacheKey, response, 300);
    }

    return response;
  },

  /**
   * يسخّن كاش الفئات المحددة (بعد إبطاله) حتى لا يدفع أول زائر كلفة الحساب.
   */
  warmCategories: function(tournamentId, categoryIds) {
    const warmed = [];
    (categoryIds || []).forEach(function(cat) {
      try {
        LiveRankingEngine.getLiveRankingTable({
          tournamentId: tournamentId,
          categoryId: cat,
          showOverAge: true,
        });
        warmed.push(cat);
      } catch (err) {
        console.error("warmCategories " + cat + ": " + err.message);
      }
    });
    return warmed;
  },

  /**
   * Persists a LiveRankings snapshot for a tournament (all categories or one category).
   */
  recalculateAndPublishSnapshot: function(tournamentId, categoryId) {
    const table = this.getLiveRankingTable({
      tournamentId: tournamentId,
      categoryId: categoryId || "",
      showOverAge: true,
      bypassCache: true,
    });
    const now = new Date().toISOString();
    const snapshotRows = table.rows.map(function(r) {
      return {
        snapshot_id:
          "SNAP_" + table.tournamentId + "_" + r.categoryId + "_" + r.playerId,
        season_id: table.seasonId,
        category_id: r.categoryId,
        player_id: r.playerId,
        previous_rank: r.previousRank === null ? "" : r.previousRank,
        current_rank: r.currentRank,
        previous_points: r.officialScore,
        provisional_points: r.provisionalScore,
        rank_change: r.rankChange,
        tournament_id: table.tournamentId,
        snapshot_time: now,
      };
    });

    if (snapshotRows.length > 0) {
      Database.upsertBatch(APP.SHEETS.LIVE_RANKINGS, snapshotRows, "snapshot_id");
    }
    this.clearCategoryCaches(
      table.tournamentId,
      table.seasonId,
      categoryId ? [String(categoryId)] : null
    );

    auditLog_(
      "system",
      "PUBLISH_LIVE_SNAPSHOT",
      "LiveRankings",
      table.tournamentId,
      "Published " + snapshotRows.length + " provisional ranking rows."
    );

    return {
      ok: true,
      tournamentId: table.tournamentId,
      publishedCount: snapshotRows.length,
      snapshotTime: now,
    };
  },

  /**
   * "ماذا لو؟ توقع ترتيبك" — Deterministic round projection OR 1,000-trial Monte Carlo simulator.
   */
  simulatePlayerRank: function(params) {
    params = params || {};
    const playerId = String(params.playerId || "").trim();
    const categoryId = String(params.categoryId || "").trim();
    const targetCategoryId = String(params.targetCategoryId || categoryId).trim();
    const isCrossCategorySim = Boolean(targetCategoryId && targetCategoryId !== categoryId);
    const tournamentClass = String(params.tournamentClass || "CLUB_TIER_2").toUpperCase();
    const roundCode = String(params.roundCode || "").toUpperCase();
    const mode = String(params.mode || (roundCode ? "DETERMINISTIC" : "MONTE_CARLO")).toUpperCase();
    const trials = Math.min(Math.max(Number(params.trials || 1000), 100), 2000);

    const sourceData = this.getLiveRankingTable({
      tournamentId: params.tournamentId || this.DEFAULT_ACTIVE_TOURNAMENT_ID,
      categoryId: categoryId,
      showOverAge: true,
    });
    const evalData = isCrossCategorySim
      ? this.getLiveRankingTable({
          tournamentId: params.tournamentId || this.DEFAULT_ACTIVE_TOURNAMENT_ID,
          categoryId: targetCategoryId,
          showOverAge: true,
        })
      : sourceData;

    const players = evalData.rows.slice();
    const sourceTarget = sourceData.rows.find(function(p) {
      return (
        String(p.playerId) === playerId ||
        String(p.federationPlayerCode) === playerId
      );
    });
    if (!sourceTarget) {
      throw new Error("Player not found in category " + categoryId + ": " + playerId);
    }

    let target = players.find(function(p) {
      return String(p.playerId) === String(sourceTarget.playerId);
    });
    let crossCategoryNewEntry = false;
    if (!target) {
      // Moving up to an older age group where the player does not yet have a ranking record
      crossCategoryNewEntry = true;
      target = Object.assign({}, sourceTarget, {
        categoryId: targetCategoryId,
        categoryCode: targetCategoryId.replace(/_/g, " "),
        historicalEvents: [],
        currentRank: players.length + 1,
        provisionalScore: Number(sourceTarget.conductPoints || 0),
        averagePoints: 0,
      });
      players.push(target);
    }

    const rules = RankingRulesEngine.loadSeasonRules(evalData.seasonId);

    if (mode === "DETERMINISTIC") {
      const ptsRes = TournamentPointsService.getPoints({
        tournamentClass: tournamentClass,
        roundCode: roundCode,
        pointsTableId: TournamentPointsService.GOLD_TABLE_ID,
        matchStatus: APP.MATCH_STATUSES.COMPLETED,
      });
      if (!ptsRes.ok || ptsRes.points === null) {
        throw new Error(ptsRes.warnings.join("; ") || "Unable to compute points for round.");
      }

      const simCalc = RankingRulesEngine.calculateWithProvisionalTournament({
        historicalTournaments: target.historicalEvents,
        provisionalTournament: {
          tournamentId: "WHATIF_EVENT",
          name: "What-If Simulation",
          points: ptsRes.points,
          countsTowardRanking: true,
          isProvisional: true,
        },
        conductPoints: target.conductPoints,
        rules: rules,
      });

      const simulatedEntries = players.map(function(p) {
        if (p.playerId === target.playerId) {
          return {
            playerId: p.playerId,
            birthDate: p.birthDate || "",
            score: simCalc.provisional.finalRankingScore,
            averagePoints: simCalc.provisional.averagePoints,
            conductPoints: p.conductPoints,
            previousRank: p.currentRank,
          };
        }
        return {
          playerId: p.playerId,
          birthDate: p.birthDate || "",
          score: p.provisionalScore,
          averagePoints: p.averagePoints,
          conductPoints: p.conductPoints,
          previousRank: p.currentRank,
        };
      });

      const ranked = RankingRulesEngine.rankPlayers(simulatedEntries);
      const hit = ranked.find(function(r) {
        return r.playerId === target.playerId;
      });

      return {
        ok: true,
        mode: "DETERMINISTIC",
        playerId: target.playerId,
        playerName: target.playerName,
        categoryCode: target.categoryCode,
        targetCategoryId: targetCategoryId,
        isCrossCategorySim: isCrossCategorySim,
        crossCategoryNewEntry: crossCategoryNewEntry,
        tournamentClass: tournamentClass,
        roundCode: ptsRes.roundCode,
        addedPoints: ptsRes.points,
        currentRank: target.currentRank,
        projectedRank: hit.currentRank,
        rankChange: target.currentRank - hit.currentRank,
        currentScore: target.provisionalScore,
        projectedScore: simCalc.provisional.finalRankingScore,
        breakdown: simCalc.provisional,
      };
    }

    // Monte Carlo simulation (1,000 trials) using GOLD round probabilities weighted by current rank
    const rounds = ["R64", "PRELIM_R32", "MD_R32", "R16", "QF", "FOURTH", "THIRD", "SECOND", "FIRST"];
    const roundPoints = rounds.map(function(rc) {
      const r = TournamentPointsService.getPoints({
        tournamentClass: tournamentClass,
        roundCode: rc,
      });
      return r.points || 0;
    });

    const totalPlayers = Math.max(players.length, 2);
    const rankCounts = {};
    const simulatedRanks = [];

    // Estimate each player's round distribution from their relative rank (higher rank wins ~75% of matches)
    const samplePointsForRank = function(rankPos) {
      const pct = (rankPos - 1) / totalPlayers; // 0 = top seed, 1 = bottom
      const baseStrength = 1 - pct;
      let stage = 0;
      for (let step = 0; step < roundPoints.length - 1; step++) {
        // Win probability decreases as rounds get deeper; top seeds have higher survival probability
        const difficulty = (step + 1) / roundPoints.length;
        const winProb = Math.min(0.88, Math.max(0.12, 0.5 + (baseStrength - difficulty) * 0.75));
        if (Math.random() < winProb) {
          stage++;
        } else {
          break;
        }
      }
      return roundPoints[stage];
    };

    for (let t = 0; t < trials; t++) {
      const targetPts = samplePointsForRank(target.currentRank || totalPlayers);
      const targetScore = RankingRulesEngine.calculateWithProvisionalTournament({
        historicalTournaments: target.historicalEvents,
        provisionalTournament: {
          tournamentId: "MC_EVENT",
          points: targetPts,
          countsTowardRanking: true,
        },
        conductPoints: target.conductPoints,
        rules: rules,
      }).provisional.finalRankingScore;

      let betterCount = 0;
      for (let i = 0; i < players.length; i++) {
        const other = players[i];
        if (other.playerId === target.playerId) continue;
        // Fast approximate check for rivals within plausible range
        const otherPts = samplePointsForRank(other.currentRank || totalPlayers);
        const otherScore = RankingRulesEngine.calculateWithProvisionalTournament({
          historicalTournaments: other.historicalEvents,
          provisionalTournament: {
            tournamentId: "MC_EVENT",
            points: otherPts,
            countsTowardRanking: true,
          },
          conductPoints: other.conductPoints,
          rules: rules,
        }).provisional.finalRankingScore;
        if (otherScore > targetScore) betterCount++;
      }

      const simRank = betterCount + 1;
      simulatedRanks.push(simRank);
      rankCounts[simRank] = (rankCounts[simRank] || 0) + 1;
    }

    simulatedRanks.sort(function(a, b) {
      return a - b;
    });
    const p10 = simulatedRanks[Math.floor(trials * 0.1)];
    const median = simulatedRanks[Math.floor(trials * 0.5)];
    const p90 = simulatedRanks[Math.floor(trials * 0.9)];

    let modeRank = median;
    let maxFreq = 0;
    Object.keys(rankCounts).forEach(function(rk) {
      if (rankCounts[rk] > maxFreq) {
        maxFreq = rankCounts[rk];
        modeRank = Number(rk);
      }
    });

    return {
      ok: true,
      mode: "MONTE_CARLO",
      trials: trials,
      playerId: target.playerId,
      playerName: target.playerName,
      categoryCode: target.categoryCode,
      tournamentClass: tournamentClass,
      currentRank: target.currentRank,
      mostLikelyRank: modeRank,
      medianRank: median,
      interval80Low: p10,
      interval80High: p90,
      distribution: rankCounts,
    };
  },

  /**
   * "🎯 محتاج توصل لفين في البطولة الجاية؟"
   * Deterministic target table across SKIP (لن يشارك) and all 11 GOLD rounds.
   */
  getTargetRoundTable: function(params) {
    params = params || {};
    const playerId = String(params.playerId || "").trim();
    const categoryId = String(params.categoryId || "").trim();
    const tournamentClass = String(params.tournamentClass || "CLUB_TIER_2").toUpperCase();
    const tournamentId = params.tournamentId || this.DEFAULT_ACTIVE_TOURNAMENT_ID;

    const liveData = this.getLiveRankingTable({
      tournamentId: tournamentId,
      categoryId: categoryId,
      showOverAge: false,
    });
    const players = liveData.rows;
    const target = players.find(function(p) {
      return (
        String(p.playerId) === playerId ||
        String(p.federationPlayerCode) === playerId
      );
    });
    if (!target) {
      throw new Error("Player not found in category " + categoryId + ": " + playerId);
    }

    const rules = RankingRulesEngine.loadSeasonRules(liveData.seasonId);
    const rounds = [
      { code: "SKIP", labelAr: "لن يشارك" },
      { code: "FIRST", labelAr: "الأول" },
      { code: "SECOND", labelAr: "الثاني" },
      { code: "THIRD", labelAr: "الثالث" },
      { code: "FOURTH", labelAr: "الرابع" },
      { code: "QF", labelAr: "دور 8" },
      { code: "R16", labelAr: "دور 16" },
      { code: "MD_R32", labelAr: "دور 32" },
      { code: "PRELIM_R32", labelAr: "32Q" },
      { code: "R64", labelAr: "دور 64" },
      { code: "R128", labelAr: "دور 128" },
      { code: "R256", labelAr: "دور 256" },
    ];

    const rows = rounds.map(function(item) {
      let addedPoints = 0;
      let projectedScore = target.provisionalScore;

      if (item.code !== "SKIP") {
        const ptsRes = TournamentPointsService.getPoints({
          tournamentClass: tournamentClass,
          roundCode: item.code,
          pointsTableId: TournamentPointsService.GOLD_TABLE_ID,
          matchStatus: APP.MATCH_STATUSES.COMPLETED,
        });
        addedPoints = ptsRes.points !== null ? ptsRes.points : 0;

        const baseEvents = (target.historicalEvents || []).slice();
        if (target.addedPoints !== null && target.addedPoints !== undefined) {
          baseEvents.push({
            tournamentId: tournamentId,
            name: "Current Tournament",
            points: target.addedPoints,
            countsTowardRanking: true,
          });
        }
        const simCalc = RankingRulesEngine.calculateWithProvisionalTournament({
          historicalTournaments: baseEvents,
          provisionalTournament: {
            tournamentId: "NEXT_TARGET_EVENT",
            name: "Next Tournament",
            points: addedPoints,
            countsTowardRanking: true,
          },
          conductPoints: target.conductPoints,
          rules: rules,
        });
        projectedScore = simCalc.provisional.finalRankingScore;
      }

      let better = 0;
      players.forEach(function(other) {
        if (other.playerId === target.playerId) return;
        if (Number(other.provisionalScore || 0) > projectedScore) better++;
      });
      const projectedRank = better + 1;

      return {
        roundCode: item.code,
        labelAr: item.labelAr,
        addedPoints: item.code === "SKIP" ? null : addedPoints,
        projectedScore: projectedScore,
        scoreDelta: Math.round((projectedScore - target.provisionalScore) * 100) / 100,
        projectedRank: projectedRank,
        rankDelta: (target.currentRank || projectedRank) - projectedRank,
      };
    });

    return {
      ok: true,
      playerId: target.playerId,
      playerName: target.playerName,
      categoryCode: target.categoryCode,
      currentRank: target.currentRank,
      currentScore: target.provisionalScore,
      tournamentClass: tournamentClass,
      rows: rows,
    };
  },

  /**
   * Lists active & planned tournaments for a player, evaluating age eligibility across
   * the full tournament window (start_date .. end_date) so mid-tournament or end-day
   * birthdays automatically recommend the next older age category.
   */
  getPlayerPlannedEligibility: function(params) {
    params = params || {};
    const playerId = String(params.playerId || "").trim();
    const categoryId = String(params.categoryId || "").trim().toUpperCase();
    const playerMap = Database.indexBy(APP.SHEETS.PLAYERS, "player_id", { useCache: true });
    const player = playerMap[playerId] || null;
    const birthDate = player ? player.birth_date || "" : params.birthDate || "";
    const nextOlderCategoryId = AgeEligibilityService.getNextOlderCategoryId(categoryId);

    const upcoming = TournamentService.list({})
      .filter(function(t) {
        const st = String(t.status || "").toUpperCase();
        return st === "PLANNED" || st === "ACTIVE";
      })
      .slice()
      .sort(function(a, b) {
        const da = TournamentSoftwareAdapter.normalizeCairoDateYmd(
          a.start_date || a.planned_start_date || ""
        );
        const db = TournamentSoftwareAdapter.normalizeCairoDateYmd(
          b.start_date || b.planned_start_date || ""
        );
        return da.localeCompare(db);
      })
      .map(function(t) {
        const startIso = TournamentSoftwareAdapter.normalizeCairoDateYmd(
          t.start_date || t.planned_start_date || ""
        );
        const endIso = TournamentSoftwareAdapter.normalizeCairoDateYmd(
          t.end_date || t.planned_end_date || startIso
        );
        const evalRes = AgeEligibilityService.evaluateTournamentWindowEligibility({
          birthDate: birthDate,
          currentCategoryId: categoryId,
          tournament: t,
        });
        return {
          tournamentId: t.tournament_id,
          name: t.name || t.tournament_id,
          tournamentClass: t.tournament_class || "UNCONFIRMED",
          status: t.status || "PLANNED",
          startDate: startIso,
          endDate: endIso,
          eligibleInCurrentCategory: evalRes.eligibleInCurrentCategory,
          recommendedCategoryId: evalRes.recommendedCategoryId,
          ageAtTournamentEnd: evalRes.ageAtTournamentEnd,
        };
      });

    return {
      ok: true,
      playerId: playerId,
      birthDate: birthDate,
      currentCategoryId: categoryId,
      nextOlderCategoryId: nextOlderCategoryId,
      tournaments: upcoming,
    };
  },
};
