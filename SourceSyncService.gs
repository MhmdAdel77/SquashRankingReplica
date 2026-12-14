/**
 * Synchronizes the read-only official ranking spreadsheet into the dedicated ESLI database.
 * - Separates unified player identity (by federation_player_code) from category ranking records.
 * - Preserves all official ranking rows (e.g. all 1,874 records) without deleting duplicates.
 * - Produces a comprehensive data quality and duplicate classification audit report.
 */
const SourceSyncService = {
  makeClubId_: function(clubName) {
    const clean = String(clubName || "").trim();
    if (!clean) return "CLB_UNASSIGNED";
    let hash = 0;
    for (let i = 0; i < clean.length; i++) {
      hash = (hash * 31 + clean.charCodeAt(i)) >>> 0;
    }
    return "CLB_" + hash.toString(36).toUpperCase();
  },

  makeCategoryId_: function(categoryCode) {
    const clean = String(categoryCode || "").trim().toUpperCase();
    if (clean === "MS") return "MS";
    if (clean === "WS") return "WS";
    return clean.replace(/\s+/g, "_");
  },

  syncOfficialSource: function(options) {
    options = options || {};
    const startedAt = new Date().toISOString();
    const syncId = SecurityService.generateId("SYNC");
    const seasonId =
      options.seasonId || Database.getSetting("active_season_id", "SEASON_2026_2027");

    try {
      const bundle = SourceDataService.getRankingSourceBundle();
      const records = bundle.records;
      const duplicateAudit = classifyDuplicatePlayerRecords(records);

      const now = new Date().toISOString();
      const existingPlayersMap = {};
      try {
        Database.records(APP.SHEETS.PLAYERS, { useCache: false }).forEach(function(p) {
          if (p.federation_player_code) {
            existingPlayersMap[String(p.federation_player_code)] = p;
          }
        });
      } catch (err) {
        // Fresh table.
      }

      const existingCategoriesMap = {};
      Database.records(APP.SHEETS.CATEGORIES, { useCache: false }).forEach(function(c) {
        existingCategoriesMap[String(c.code || c.category_id)] = c;
      });

      const clubsMap = {};
      const extraCategoriesMap = {};
      const unifiedPlayersMap = {};
      const categoryRankingRows = [];
      const compatRankingRows = [];

      let missingBirthDateCount = 0;
      let ambiguousBirthDateCount = 0;
      let missingClubCount = 0;
      const unmappedCategories = [];

      records.forEach(function(rec) {
        const clubName = rec.club || "";
        const clubId = SourceSyncService.makeClubId_(clubName);
        if (!clubName) {
          missingClubCount++;
        }
        if (!clubsMap[clubId]) {
          clubsMap[clubId] = {
            club_id: clubId,
            name_ar: clubName || "غير محدد",
            name_en: clubName ? "" : "Unassigned",
            active: true,
          };
        }

        const catCode = rec.category;
        const catRecord = existingCategoriesMap[catCode];
        const categoryId = catRecord ? catRecord.category_id : SourceSyncService.makeCategoryId_(catCode);
        if (!catRecord && catCode && !extraCategoriesMap[categoryId]) {
          unmappedCategories.push(catCode);
          extraCategoriesMap[categoryId] = {
            category_id: categoryId,
            code: catCode,
            name_ar: catCode,
            name_en: catCode,
            gender: rec.gender || "",
            age_group: AgeEligibilityService.extractAgeGroupFromCategory(catCode),
            sort_order: 99,
            active: true,
          };
        }

        if (!rec.birthDateRaw) missingBirthDateCount++;
        if (rec.birthDateAmbiguous) ambiguousBirthDateCount++;

        const code = rec.playerCode;
        const existingPlayer = existingPlayersMap[code];
        const playerId = existingPlayer ? existingPlayer.player_id : "PLR_" + code;

        if (!unifiedPlayersMap[code]) {
          unifiedPlayersMap[code] = {
            player_id: playerId,
            federation_player_code: code,
            full_name_ar: rec.playerName,
            full_name_en: existingPlayer ? existingPlayer.full_name_en || "" : "",
            gender: rec.gender || (existingPlayer ? existingPlayer.gender || "" : ""),
            birth_date: rec.birthDateNormalized || rec.birthDateRaw || "",
            club_id: clubId,
            nationality: (existingPlayer && existingPlayer.nationality) || "EGY",
            active: true,
            source_url: APP.SOURCE_URL,
            created_at: (existingPlayer && existingPlayer.created_at) || now,
            updated_at: now,
          };
        }

        const recordId = "PCR_" + seasonId + "_" + categoryId + "_" + code + "_R" + rec.sourceRow;

        const storedEvents = (rec.tournaments || []).slice();
        if (rec.unlistedOfficialPoints && rec.unlistedOfficialPoints > 0) {
          storedEvents.push({
            key: "OFFICIAL_UNLISTED_TOURNAMENT",
            name: "بطولة رسمية مدمجة بالمعدل الرسمي (غير مفصلة بالأعمدة K-R)",
            points: rec.unlistedOfficialPoints,
            position: null,
            positionRaw: "",
            isUnlistedOfficial: true,
          });
        }

        categoryRankingRows.push({
          ranking_record_id: recordId,
          player_id: playerId,
          category_id: categoryId,
          season_id: seasonId,
          official_rank: rec.rank === null ? "" : rec.rank,
          official_points: rec.totalPoints === null ? "" : rec.totalPoints,
          average_points: rec.averagePoints === null ? "" : rec.averagePoints,
          conduct_points: rec.conductPoints === null ? "" : rec.conductPoints,
          tournament_count: rec.tournamentCount === null ? "" : rec.tournamentCount,
          events_json: JSON.stringify(storedEvents),
          source_row: rec.sourceRow,
          previous_rank: "",
          updated_at: now,
        });

        compatRankingRows.push({
          ranking_id: recordId,
          season: seasonId,
          category_id: categoryId,
          player_id: playerId,
          rank: rec.rank === null ? "" : rec.rank,
          points: rec.totalPoints === null ? "" : rec.totalPoints,
          previous_rank: "",
          effective_date: now.slice(0, 10),
          source_url: APP.SOURCE_URL,
          updated_at: now,
        });
      });

      const clubList = Object.keys(clubsMap).map(function(id) {
        return clubsMap[id];
      });
      const playerList = Object.keys(unifiedPlayersMap).map(function(code) {
        return unifiedPlayersMap[code];
      });
      const extraCategories = Object.keys(extraCategoriesMap).map(function(id) {
        return extraCategoriesMap[id];
      });

      Database.upsertBatch(APP.SHEETS.CLUBS, clubList, "club_id");
      if (extraCategories.length > 0) {
        Database.upsertBatch(APP.SHEETS.CATEGORIES, extraCategories, "category_id");
      }
      Database.upsertBatch(APP.SHEETS.PLAYERS, playerList, "player_id");
      Database.replaceTable(APP.SHEETS.PLAYER_CATEGORY_RANKINGS, categoryRankingRows);
      Database.replaceTable(APP.SHEETS.RANKINGS, compatRankingRows);
      Database.setSetting("last_official_sync_at", now, "Last official ranking spreadsheet sync timestamp");
      try {
        const activeTrn = TournamentService.getActiveTournament();
        LiveRankingEngine.clearCategoryCaches(
          activeTrn ? activeTrn.tournament_id : LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID,
          seasonId
        );
      } catch (cacheErr) {
        // Non-fatal
      }

      const completedAt = new Date().toISOString();
      const dataQualityReport = {
        ok: true,
        syncId: syncId,
        seasonId: seasonId,
        sourceSpreadsheetId: APP.SOURCE_SPREADSHEET_ID,
        totalSheetRows: bundle.totalSheetRows,
        totalRecordsImported: categoryRankingRows.length,
        uniquePlayersCount: playerList.length,
        uniqueClubsCount: clubList.length,
        skippedRowsCount: bundle.skippedRows.length,
        skippedRowsSample: bundle.skippedRows.slice(0, 20),
        missingBirthDateCount: missingBirthDateCount,
        ambiguousBirthDateCount: ambiguousBirthDateCount,
        missingClubCount: missingClubCount,
        unmappedCategories: unmappedCategories,
        duplicateSummary: {
          duplicateCodesCount: duplicateAudit.duplicateCodesCount,
          extraOccurrences: duplicateAudit.extraOccurrences,
          sameCategoryDuplicates: duplicateAudit.sameCategoryDuplicates,
          crossCategoryDuplicates: duplicateAudit.crossCategoryDuplicates,
          possibleDataErrorDuplicates: duplicateAudit.possibleDataErrorDuplicates,
          sameCategoryItems: duplicateAudit.sameCategoryItems,
          possibleDataErrorItems: duplicateAudit.possibleDataErrorItems,
        },
        startedAt: startedAt,
        completedAt: completedAt,
      };

      Database.append(APP.SHEETS.SYNC_LOG, {
        sync_id: syncId,
        source: "OFFICIAL_RANKING_SHEET",
        tournament_id: "",
        status: "SUCCESS",
        records_imported: categoryRankingRows.length,
        errors: bundle.skippedRows.length ? JSON.stringify(bundle.skippedRows.slice(0, 10)) : "",
        started_at: startedAt,
        completed_at: completedAt,
      });

      auditLog_(
        "system",
        "SYNC_OFFICIAL_SOURCE",
        "PlayerCategoryRankings",
        syncId,
        "Imported " +
          categoryRankingRows.length +
          " ranking records for " +
          playerList.length +
          " unique players."
      );

      return dataQualityReport;
    } catch (err) {
      const failedAt = new Date().toISOString();
      try {
        Database.append(APP.SHEETS.SYNC_LOG, {
          sync_id: syncId,
          source: "OFFICIAL_RANKING_SHEET",
          tournament_id: "",
          status: "FAILED",
          records_imported: 0,
          errors: err.message,
          started_at: startedAt,
          completed_at: failedAt,
        });
      } catch (logErr) {
        // Ignore logging failure.
      }
      throw err;
    }
  },
};
