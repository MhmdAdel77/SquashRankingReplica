function doGet(e) {
  const template = HtmlService.createTemplateFromFile("Index");
  template.appName = APP.NAME;
  template.appVersion = APP.VERSION;
  return template
    .evaluate()
    .setTitle(APP.NAME)
    .addMetaTag("viewport", "width=device-width, initial-scale=1")
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}

/**
 * Creates a dedicated application database spreadsheet (never modifying the read-only source).
 */
function createApplicationDatabase(name) {
  const ss = Migrations.ensureDatabaseSpreadsheet(name);
  SecurityService.assertNotSourceSpreadsheet(ss.getId());
  return {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetUrl: ss.getUrl(),
  };
}

/**
 * Run once from the Apps Script editor to provision the dedicated application database,
 * apply all schema migrations, and seed federation defaults.
 */
function setupProject(options) {
  const migrationResult = Migrations.runAll(options || {});
  const seedResult = SeedService.seedDefaults();
  return {
    ok: true,
    spreadsheetId: migrationResult.spreadsheetId,
    spreadsheetUrl: migrationResult.spreadsheetUrl,
    schemaVersion: migrationResult.schemaVersion,
    sheets: Object.keys(SCHEMAS),
    migration: migrationResult,
    seed: seedResult,
  };
}

function runDatabaseHealthCheck() {
  return Migrations.healthCheck();
}

function syncOfficialSource(options) {
  return SourceSyncService.syncOfficialSource(options || {});
}

function runRankingValidationAudit() {
  return RankingRulesEngine.validateAgainstOfficialSource();
}

function runAllTests() {
  return TestSuite.runAll();
}

function syncActiveTournament() {
  const active = TournamentService.getActiveTournament();
  if (!active) return { ok: false, error: "No active tournament found in Tournaments sheet." };
  return TournamentService.syncFromSourceUrl(active.tournament_id);
}

function discoverFederationTournaments() {
  const res = TournamentSoftwareAdapter.discoverFederationTournaments();
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function inspectSquoreLiveFeed(url) {
  const res = SquoreAdapter.inspectLiveFeed(url || SquoreAdapter.DEFAULT_LIVE_URL);
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function publishActiveTournamentSnapshot() {
  return LiveRankingEngine.recalculateAndPublishSnapshot(
    LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID,
    ""
  );
}

/** One-shot helper to clear mixed Sporting/Maadi results before clean re-import via Bookmarklet. */
function resetSportingAndMaadiProgress() {
  const sporting = TournamentService.resetTournamentProgress(
    "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
    "apps_script_console"
  );
  const maadi = TournamentService.resetTournamentProgress(
    "CAL_2026_MAADI_CLUB",
    "apps_script_console"
  );
  const res = { ok: true, sporting: sporting, maadi: maadi };
  console.log(JSON.stringify(res, null, 2));
  return res;
}

/** 5-minute scheduled live synchronization handler (invoked by Apps Script time-driven trigger). */
function runLiveCollectorSync() {
  const res = LiveSyncCollector.runScheduledSync();
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function setupFiveMinuteLiveSync() {
  return LiveSyncCollector.setupFiveMinuteTrigger();
}

function removeFiveMinuteLiveSync() {
  return LiveSyncCollector.removeFiveMinuteTriggers();
}

function getLiveSyncHealth() {
  const res = LiveSyncCollector.getHealth();
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function syncFeedInboxNow() {
  const res = LiveSyncCollector.syncFromFeedInboxSheet({ actor: "apps_script_console" });
  console.log(JSON.stringify(res, null, 2));
  return res;
}

/** Sets a secret Admin PIN in Script Properties to authorize Admin tab actions on public Web Apps. */
function setAdminPin(pin) {
  const clean = String(pin || "").trim();
  if (clean.length < 4) throw new Error("Admin PIN must be at least 4 characters.");
  PropertiesService.getScriptProperties().setProperty("ADMIN_PIN", clean);
  return { ok: true, message: "ADMIN_PIN updated in Script Properties." };
}

/**
 * Installs an idempotent time-driven trigger to periodically sync active tournament data
 * and refresh provisional rankings (defaults to every 15 minutes).
 */
function setupAutoSyncTrigger(intervalMinutes) {
  const mins = Number(intervalMinutes || Database.getSetting("sync_interval_minutes", 15)) || 15;
  const validMins = [1, 5, 10, 15, 30].indexOf(mins) !== -1 ? mins : 15;
  removeAutoSyncTriggers();
  ScriptApp.newTrigger("scheduledLiveSyncHandler")
    .timeBased()
    .everyMinutes(validMins)
    .create();
  Database.setSetting("sync_interval_minutes", String(validMins), "Scheduled live sync interval (minutes)");
  auditLog_("system", "SETUP_TRIGGER", "ScriptApp", "scheduledLiveSyncHandler", "Every " + validMins + " minutes");
  return { ok: true, handler: "scheduledLiveSyncHandler", everyMinutes: validMins };
}

function removeAutoSyncTriggers() {
  const triggers = ScriptApp.getProjectTriggers();
  let removed = 0;
  triggers.forEach(function(t) {
    if (t.getHandlerFunction() === "scheduledLiveSyncHandler") {
      ScriptApp.deleteTrigger(t);
      removed++;
    }
  });
  return { ok: true, removed: removed };
}

function scheduledLiveSyncHandler() {
  const activeId =
    Database.getSetting("active_tournament_id", "") ||
    LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID;
  return { ok: true, liveSync: LiveMatchSync.run(activeId, {}) };
}

/** تثبيت المزامنة اللحظية: كل دقيقة (الجولات بدون تغيير تنتهي في ثوانٍ قليلة). */
function setupLiveSyncEveryMinute() {
  return setupAutoSyncTrigger(1);
}

function getAppBootstrap() {
  return {
    name: APP.NAME,
    shortName: APP.SHORT_NAME,
    version: APP.VERSION,
    language: APP.DEFAULT_LANGUAGE,
    categories: CategoryService.list(),
    activeSeasonId: Database.getSetting("active_season_id", "SEASON_2026_2027"),
  };
}

function testVisibleOutput() {
  const result = {
    message: APP.NAME + " is running",
    version: APP.VERSION,
    spreadsheetId: APP.SOURCE_SPREADSHEET_ID,
    timestamp: new Date().toISOString(),
  };

  try {
    const ui = SpreadsheetApp.getUi();
    if (ui) {
      ui.alert("PROJECT TEST", JSON.stringify(result, null, 2), ui.ButtonSet.OK);
    }
  } catch (err) {
    console.log(JSON.stringify(result, null, 2));
  }

  return result;
}
