function apiGetRankings(filters) {
  try {
    return { ok: true, data: RankingService.getTable(filters || {}) };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSearchPlayers(query, filters) {
  try {
    return { ok: true, data: SearchService.players(query, filters || {}) };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetCategories() {
  try {
    return { ok: true, data: CategoryService.list() };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetHealth() {
  try {
    return { ok: true, data: Migrations.healthCheck() };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetPlayerProfile(playerIdOrCode) {
  try {
    const cleanId = SecurityService.sanitizeInput(playerIdOrCode, 64);
    const profile = PlayerService.getProfile(cleanId);
    if (!profile) {
      return { ok: false, error: "Player not found: " + cleanId };
    }
    return { ok: true, data: profile };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiCalculateRankingPreview(payload) {
  try {
    return { ok: true, data: RankingRulesEngine.calculateScore(payload || {}) };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetGoldPointsTable() {
  try {
    return {
      ok: true,
      data: {
        pointsTableId: TournamentPointsService.GOLD_TABLE_ID,
        classes: TournamentPointsService.CLASS_METADATA,
        rounds: TournamentPointsService.ROUND_METADATA,
        table: TournamentPointsService.GOLD_POINTS_TABLE,
      },
    };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetDashboardBootstrap() {
  try {
    const clubs = Database.records(APP.SHEETS.CLUBS, { useCache: true })
      .filter(function(c) {
        return String(c.active).toLowerCase() !== "false";
      })
      .sort(function(a, b) {
        return String(a.name_ar || "").localeCompare(String(b.name_ar || ""), "ar");
      });

    const tournaments = TournamentService.list({});
    const activeTournament = TournamentService.getActiveTournament();

    return {
      ok: true,
      data: {
        appName: APP.NAME,
        shortName: APP.SHORT_NAME,
        version: APP.VERSION,
        activeSeasonId: Database.getSetting("active_season_id", "SEASON_2026_2027"),
        lastOfficialSyncAt: Database.getSetting("last_official_sync_at", ""),
        categories: CategoryService.list(),
        clubs: clubs,
        tournaments: tournaments,
        activeTournamentId: activeTournament ? activeTournament.tournament_id : "",
        goldPoints: {
          classes: TournamentPointsService.CLASS_METADATA,
          rounds: TournamentPointsService.ROUND_METADATA,
          table: TournamentPointsService.GOLD_POINTS_TABLE,
        },
        user: SecurityService.getCurrentUser(),
      },
    };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetInitialView(options) {
  try {
    options = options || {};
    const bootRes = apiGetDashboardBootstrap();
    if (!bootRes || !bootRes.ok) return bootRes;
    const categoryId =
      options.categoryId !== undefined ? String(options.categoryId) : "BS_U11";
    const tournamentId =
      options.tournamentId ||
      bootRes.data.activeTournamentId ||
      LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID;
    const liveStamp = LiveVersion.stampFor(categoryId);
    const liveRes = LiveRankingEngine.getLiveRankingTable({
      tournamentId: tournamentId,
      categoryId: categoryId,
      showOverAge: true,
    });
    if (liveRes && liveRes.ok) liveRes.liveStamp = liveStamp;
    return {
      ok: true,
      data: {
        bootstrap: bootRes.data,
        initialCategoryId: categoryId,
        live: liveRes,
      },
    };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

/**
 * نقطة خفيفة جداً (بدون حساب) يستعلم عنها المتصفح كل ~15 ثانية.
 * تُرجع رقم نسخة عام + نسخة لكل فئة؛ لا يحمّل المتصفح الجدول إلا إذا تغيّرت نسخة فئته.
 */
function apiGetLiveVersion() {
  try {
    const s = LiveVersion.get();
    return { ok: true, v: s.v, cats: s.cats, at: s.at, checkedAt: LiveVersion.getChecked() };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

function apiGetLiveRankings(filters) {
  try {
    filters = filters || {};
    // نقرأ البصمة قبل الجدول: إن حدث تحديث بينهما يعيد العميل الجلب في الدورة التالية (آمن).
    const liveStamp = LiveVersion.stampFor(filters.categoryId);
    const res = LiveRankingEngine.getLiveRankingTable(filters);
    if (res && res.ok) res.liveStamp = liveStamp;
    return res;
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSimulatePlayerRank(params) {
  try {
    return LiveRankingEngine.simulatePlayerRank(params || {});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetPlayerPlannedEligibility(params) {
  try {
    return LiveRankingEngine.getPlayerPlannedEligibility(params || {});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetTournamentSeeding(params) {
  try {
    return LiveRankingEngine.getTournamentSeeding(params || {});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetTargetRoundTable(params) {
  try {
    return LiveRankingEngine.getTargetRoundTable(params || {});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiUpsertTournament(payload, adminPin) {
  try {
    const pin = adminPin || (payload && payload.adminPin);
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiUpsertTournament", pin);
    const saved = TournamentService.upsertTournament(payload || {}, user.email);
    return { ok: true, data: saved };
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiDeleteTournament(tournamentId, adminPin) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiDeleteTournament", adminPin);
    return TournamentService.deleteTournament(tournamentId, user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiResetTournamentProgress(tournamentId, adminPin) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiResetTournamentProgress", adminPin);
    return TournamentService.resetTournamentProgress(tournamentId, user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiRunLiveCollectorSync(adminPin) {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiRunLiveCollectorSync", adminPin);
    return LiveSyncCollector.runScheduledSync();
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetBridgeInfo() {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiGetBridgeInfo");
    return BrowserBridge.getBridgeInfo();
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetStagedBridgePage() {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiGetStagedBridgePage");
    return BrowserBridge.getStaged();
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSetActiveTournament(tournamentId, adminPin) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiSetActiveTournament", adminPin);
    return TournamentService.setActiveTournament(tournamentId, user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSyncTournamentFromUrl(tournamentId) {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiSyncTournamentFromUrl");
    return TournamentService.syncFromSourceUrl(tournamentId);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiDiscoverFederationTournaments() {
  try {
    SecurityService.requireRole(
      APP.ROLES.DATA_OPERATOR,
      "apiDiscoverFederationTournaments"
    );
    return TournamentSoftwareAdapter.discoverFederationTournaments();
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiInspectSquoreLive(url) {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiInspectSquoreLive");
    return SquoreAdapter.inspectLiveFeed(url);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSyncSquoreLive(payload) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiSyncSquoreLive");
    return SquoreAdapter.syncLiveMatchesToTournament(
      Object.assign({}, payload || {}, { actor: user.email })
    );
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiImportTournamentSoftwarePaste(payload) {
  try {
    const user = SecurityService.requireRole(
      APP.ROLES.DATA_OPERATOR,
      "apiImportTournamentSoftwarePaste"
    );
    const res = TournamentSoftwareAdapter.importPastedMatches(
      Object.assign({}, payload || {}, { actor: user.email })
    );
    if (res.ok && !res.dryRun && res.imported > 0) {
      res.snapshot = LiveRankingEngine.recalculateAndPublishSnapshot(
        (payload && payload.tournamentId) || LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID,
        (payload && payload.categoryId) || ""
      );
    }
    return res;
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiImportManualProgress(payload) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiImportManualProgress");
    const result = ManualResultsAdapter.importPlayerProgressRows(
      Object.assign({}, payload || {}, { actor: user.email })
    );
    if (result.ok && payload && payload.publishSnapshot) {
      result.snapshot = LiveRankingEngine.recalculateAndPublishSnapshot(
        result.tournamentId,
        payload.categoryId || ""
      );
    }
    return result;
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiPublishLiveSnapshot(tournamentId, categoryId, adminPin) {
  try {
    SecurityService.requireRole(APP.ROLES.DATA_OPERATOR, "apiPublishLiveSnapshot", adminPin);
    return LiveRankingEngine.recalculateAndPublishSnapshot(tournamentId, categoryId || "");
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiSyncOfficialSource(adminPin) {
  try {
    SecurityService.requireRole(APP.ROLES.ADMIN, "apiSyncOfficialSource", adminPin);
    return SourceSyncService.syncOfficialSource({});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

/**
 * Public pre-registration advisory endpoint: analyzes 1 or 2 uploaded PDF/Excel entrant sheets
 * to project draw seed, Top-16 direct MD32, realistic round, and A-vs-B recommendation.
 */
function apiAnalyzeEntrantSheets(params) {
  try {
    return LiveRankingEngine.analyzeEntrantSheetComparison(params || {});
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiGetSeasonState() {
  try {
    return SeasonService.getState();
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiUpdateSourceSpreadsheet(payload, adminPin) {
  try {
    const pin = adminPin || (payload && payload.adminPin);
    const user = SecurityService.requireRole(APP.ROLES.ADMIN, "apiUpdateSourceSpreadsheet", pin);
    return SeasonService.updateSourceSpreadsheet(payload || {}, user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiStartNewSeasonCarryover(payload, adminPin) {
  try {
    const pin = adminPin || (payload && payload.adminPin);
    const user = SecurityService.requireRole(APP.ROLES.ADMIN, "apiStartNewSeasonCarryover", pin);
    return SeasonService.startNewSeasonCarryover(payload || {}, user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}

function apiFinalizeSeasonReset(adminPin) {
  try {
    const user = SecurityService.requireRole(APP.ROLES.ADMIN, "apiFinalizeSeasonReset", adminPin);
    return SeasonService.finalizeSeasonResetAfterFirstTournament(user.email);
  } catch (error) {
    console.error(error);
    return { ok: false, error: error.message };
  }
}
