/**
 * LiveSyncCollector — Production-oriented match collection, validation, deduplication,
 * change-history tracking, historical multi-day import, and 5-minute scheduled sync.
 *
 * Design rules:
 * - Strictly respects TournamentSoftware access/cookie boundaries (never bypasses cookie walls or CAPTCHAs).
 * - Supports permitted public JSON feeds (Squore Live JSON, authorized federation API/JSON feeds)
 *   and structured match batches via token-protected doPost webhook.
 * - Never invents missing fields; preserves unknown opponents as unresolved.
 * - Only confirmed final match statuses (COMPLETED, WALKOVER, RETIRED with winner) affect rankings.
 */
const LiveSyncCollector = {
  VALID_STATUSES: Object.freeze([
    "SCHEDULED",
    "LIVE",
    "COMPLETED",
    "WALKOVER",
    "RETIRED",
    "WITHDRAWN",
    "DISQUALIFIED",
    "CANCELLED",
    "UNKNOWN",
  ]),

  RANKING_ELIGIBLE_STATUSES: Object.freeze({
    COMPLETED: true,
    WALKOVER: true,
    RETIRED: true,
  }),

  /**
   * Normalizes any raw status string into one of the 9 official match statuses.
   * Never treats a LIVE or SCHEDULED match as COMPLETED.
   */
  normalizeMatchStatus: function (rawStatus, hasWinner) {
    const s = String(rawStatus || "").trim().toUpperCase();
    if (!s) return hasWinner ? "COMPLETED" : "UNKNOWN";
    if (/WALKOVER|\bW\.?O\.?\b/.test(s)) return "WALKOVER";
    if (/RETIRE|\bRET\.?\b/.test(s)) return "RETIRED";
    if (/WITHDRAW|\bW\.?D\.?\b/.test(s)) return "WITHDRAWN";
    if (/DISQUAL|\bDQ\b|\bDEF\.?\b/.test(s)) return "DISQUALIFIED";
    if (/CANCEL|POSTPONE|ABANDON/.test(s)) return "CANCELLED";
    if (/COMPLET|FINISH|FINAL|ENDED|DONE/.test(s)) return "COMPLETED";
    if (/LIVE|IN_PROGRESS|PLAYING|WARMUP|ON_COURT|STARTED/.test(s)) return "LIVE";
    if (/SCHED|UPCOMING|PENDING|NOT_STARTED|PLANNED/.test(s)) return "SCHEDULED";
    if (this.VALID_STATUSES.indexOf(s) !== -1) return s;
    return "UNKNOWN";
  },

  /**
   * Returns true ONLY when a match has a confirmed final outcome eligible to affect rankings.
   * Live scores and scheduled matches always return false.
   */
  isRankingEligible: function (match) {
    if (!match) return false;
    const status = this.normalizeMatchStatus(match.status, Boolean(match.winner));
    if (!this.RANKING_ELIGIBLE_STATUSES[status]) return false;
    return Boolean(String(match.winner || "").trim());
  },

  /**
   * Generates a deterministic, stable match_id so repeated 5-minute syncs never create duplicates.
   */
  buildStableMatchId: function (params) {
    const p = params || {};
    const tid = String(p.tournamentId || "TRN").trim();
    const srcId = String(p.sourceMatchId || "").trim();
    if (srcId) {
      return "M_" + tid + "_" + srcId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
    }
    const cat = String(p.categoryId || "UNK").trim().toUpperCase();
    const rnd = String(p.roundCode || "UNK").trim().toUpperCase();
    const dt = String(p.matchDate || "").replace(/[^0-9]/g, "").slice(0, 8);
    const p1 = TournamentSoftwareAdapter.compactArabicKey_(p.player1 || "");
    const p2 = TournamentSoftwareAdapter.compactArabicKey_(p.player2 || "");
    const pair = [p1, p2].sort().join("__");
    const rawKey = [tid, cat, rnd, dt, pair].join("|");

    let digest = "";
    try {
      if (typeof Utilities !== "undefined" && Utilities.computeDigest) {
        const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, rawKey);
        digest = bytes
          .map(function (b) {
            const v = b < 0 ? b + 256 : b;
            return (v < 16 ? "0" : "") + v.toString(16);
          })
          .join("")
          .slice(0, 16);
      }
    } catch (err) {
      digest = "";
    }
    if (!digest) {
      // Deterministic JS fallback hash for non-GAS environments
      let h = 2166136261;
      for (let i = 0; i < rawKey.length; i++) {
        h ^= rawKey.charCodeAt(i);
        h = (h * 16777619) >>> 0;
      }
      digest = h.toString(16);
    }
    return "M_" + tid.slice(0, 20) + "_" + cat + "_" + rnd + "_" + digest;
  },

  /**
   * Enumerates every calendar day (YYYYMMDD) inclusive between startDate and endDate.
   */
  enumerateDateRangeYmd: function (startDate, endDate) {
    const startIso = TournamentSoftwareAdapter.normalizeCairoDateYmd(startDate);
    const endIso = TournamentSoftwareAdapter.normalizeCairoDateYmd(endDate);
    if (!startIso || !endIso) return [];
    const s = new Date(startIso + "T12:00:00Z");
    const e = new Date(endIso + "T12:00:00Z");
    if (isNaN(s.getTime()) || isNaN(e.getTime()) || s > e) return [];

    const days = [];
    const cur = new Date(s.getTime());
    let guard = 0;
    while (cur <= e && guard < 60) {
      days.push(cur.toISOString().slice(0, 10).replace(/-/g, ""));
      cur.setUTCDate(cur.getUTCDate() + 1);
      guard++;
    }
    return days;
  },

  /**
   * Safe HTTP fetch with bounded retry/backoff for transient 5xx/timeout errors.
   * Never retries 403/401 or cookie-consent/CAPTCHA walls.
   */
  fetchWithRetry_: function (url, maxAttempts) {
    const attempts = Math.max(1, Math.min(Number(maxAttempts) || 3, 4));
    let lastErr = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = UrlFetchApp.fetch(url, {
          method: "get",
          muteHttpExceptions: true,
          followRedirects: true,
          headers: {
            "User-Agent": "ESLI-LiveSyncCollector/1.0 (Google Apps Script)",
            "Accept-Language": "ar-EG,ar;q=0.9,en;q=0.8",
          },
        });
        const code = res.getResponseCode();
        const body = res.getContentText() || "";
        if (code >= 200 && code < 300) {
          return { ok: true, statusCode: code, body: body, attempts: i + 1 };
        }
        if (code === 401 || code === 403 || code === 404) {
          return {
            ok: false,
            statusCode: code,
            body: body,
            error: "HTTP " + code + " (non-retryable)",
            attempts: i + 1,
          };
        }
        lastErr = "HTTP " + code;
      } catch (err) {
        lastErr = err.message;
      }
      if (i + 1 < attempts && typeof Utilities !== "undefined" && Utilities.sleep) {
        Utilities.sleep(500 * Math.pow(2, i));
      }
    }
    return { ok: false, statusCode: 0, body: "", error: String(lastErr || "Fetch failed"), attempts: attempts };
  },

  /**
   * Computes change events between an existing match record and an incoming normalized match.
   * Pure function (unit-testable without Sheets).
   */
  detectMatchChanges: function (existingMatch, existingResult, incoming) {
    const changes = [];
    const now = new Date().toISOString();
    const matchId = incoming.matchId;
    const tid = incoming.tournamentId;
    const srcUrl = incoming.sourceUrl || "";

    if (!existingMatch) {
      changes.push({
        change_id: SecurityService.generateId("CHG"),
        match_id: matchId,
        tournament_id: tid,
        change_type: "NEW_MATCH",
        field_changed: "match",
        old_value: "",
        new_value: (incoming.player1 || "") + " vs " + (incoming.player2 || "") + " [" + incoming.status + "]",
        detected_at: now,
        source_url: srcUrl,
      });
      return changes;
    }

    const oldStatus = String(existingMatch.status || "");
    const newStatus = String(incoming.status || "");
    if (oldStatus !== newStatus) {
      changes.push({
        change_id: SecurityService.generateId("CHG"),
        match_id: matchId,
        tournament_id: tid,
        change_type: "STATUS_CHANGED",
        field_changed: "status",
        old_value: oldStatus,
        new_value: newStatus,
        detected_at: now,
        source_url: srcUrl,
      });
    }

    const oldScore = String((existingResult && existingResult.score) || "");
    const newScore = String(incoming.score || "");
    if (newScore && oldScore !== newScore) {
      changes.push({
        change_id: SecurityService.generateId("CHG"),
        match_id: matchId,
        tournament_id: tid,
        change_type: "SCORE_CHANGED",
        field_changed: "score",
        old_value: oldScore,
        new_value: newScore,
        detected_at: now,
        source_url: srcUrl,
      });
    }

    const oldWinner = String(existingMatch.winner_id || "");
    const newWinner = String(incoming.winner || "");
    if (newWinner && oldWinner !== newWinner) {
      changes.push({
        change_id: SecurityService.generateId("CHG"),
        match_id: matchId,
        tournament_id: tid,
        change_type: "WINNER_CHANGED",
        field_changed: "winner",
        old_value: oldWinner,
        new_value: newWinner,
        detected_at: now,
        source_url: srcUrl,
      });
    }

    return changes;
  },

  /**
   * Normalizes an incoming match payload without inventing missing fields.
   * Unknown opponents remain empty/unresolved (never inferred from Q numbers).
   */
  normalizeIncomingMatch: function (tournamentId, raw) {
    const r = raw || {};
    const cat = String(r.categoryId || r.category || "").trim().toUpperCase().replace(/\s+/g, "_");
    const rnd = String(r.roundCode || r.round || "").trim().toUpperCase();
    const p1 = String(r.player1 || r.playerA || r.winnerNameOrCode || "").trim();
    const p2 = String(r.player2 || r.playerB || r.loserNameOrCode || "").trim();
    const winner = String(r.winner || (r.winnerNameOrCode && r.loserNameOrCode ? r.winnerNameOrCode : "")).trim();
    const loser = String(
      r.loser ||
        (winner && p1 && p2
          ? winner === p1
            ? p2
            : winner === p2
              ? p1
              : ""
          : "")
    ).trim();
    const status = this.normalizeMatchStatus(r.status || r.matchStatus, Boolean(winner));
    const matchDate = r.matchDate ? TournamentSoftwareAdapter.normalizeCairoDateYmd(r.matchDate) : "";
    const matchTime = String(r.matchTime || r.time || "").trim();

    const matchId =
      String(r.matchId || "").trim() ||
      this.buildStableMatchId({
        tournamentId: tournamentId,
        sourceMatchId: r.sourceMatchId || "",
        categoryId: cat,
        roundCode: rnd,
        matchDate: matchDate,
        player1: p1,
        player2: p2,
      });

    return {
      tournamentId: String(tournamentId || "").trim(),
      matchId: matchId,
      sourceMatchId: String(r.sourceMatchId || "").trim(),
      matchDate: matchDate,
      matchTime: matchTime,
      categoryId: cat,
      roundCode: rnd,
      court: String(r.court || "").trim(),
      player1: p1,
      player2: p2,
      winner: this.RANKING_ELIGIBLE_STATUSES[status] ? winner : "",
      loser: this.RANKING_ELIGIBLE_STATUSES[status] ? loser : "",
      score: String(r.score || r.result || "").trim(),
      status: status,
      sourceUrl: String(r.sourceUrl || "").trim(),
    };
  },

  /**
   * Idempotently persists normalized matches into Matches, MatchResults, MatchChangeLog,
   * and feeds ONLY confirmed ranking-eligible results into TournamentPlayerProgress + LiveRankings.
   */
  ingestNormalizedMatches: function (tournamentId, rawMatches, options) {
    const opts = options || {};
    const tid = String(tournamentId || "").trim();
    if (!tid) throw new Error("tournamentId is required.");
    const tournament = TournamentService.getById(tid);
    const tClass =
      opts.tournamentClassOverride ||
      (tournament && tournament.tournament_class && tournament.tournament_class !== "UNCONFIRMED"
        ? tournament.tournament_class
        : "CLUB_TIER_1");

    const self = this;
    const now = new Date().toISOString();
    const normalized = (rawMatches || []).map(function (m) {
      return self.normalizeIncomingMatch(tid, m);
    });

    // Deduplicate within the incoming batch itself by matchId
    const dedupMap = {};
    normalized.forEach(function (m) {
      dedupMap[m.matchId] = m;
    });
    const uniqueIncoming = Object.keys(dedupMap).map(function (k) {
      return dedupMap[k];
    });

    if (opts.dryRun) {
      const eligibleCount = uniqueIncoming.filter(function (m) {
        return self.isRankingEligible(m);
      }).length;
      return {
        ok: true,
        dryRun: true,
        tournamentId: tid,
        received: (rawMatches || []).length,
        uniqueMatches: uniqueIncoming.length,
        rankingEligible: eligibleCount,
        sample: uniqueIncoming.slice(0, 5),
      };
    }

    return Database.withLock(function () {
      const existingMatches = Database.indexBy(APP.SHEETS.MATCHES, "match_id", { useCache: false });
      const existingResults = Database.indexBy(APP.SHEETS.MATCH_RESULTS, "match_id", { useCache: false });

      const matchRowsToUpsert = [];
      const resultRowsToUpsert = [];
      const changeEvents = [];
      const rankingBatch = [];

      uniqueIncoming.forEach(function (m) {
        const prevM = existingMatches[m.matchId] || null;
        const prevR = existingResults[m.matchId] || null;
        const changes = self.detectMatchChanges(prevM, prevR, m);

        if (changes.length > 0) {
          changes.forEach(function (c) {
            changeEvents.push(c);
          });
        }

        if (!prevM || changes.length > 0) {
          matchRowsToUpsert.push({
            match_id: m.matchId,
            tournament_category_id: tid + "::" + (m.categoryId || "UNK"),
            round_code: m.roundCode,
            player1_id: m.player1,
            player2_id: m.player2,
            scheduled_at: m.matchDate && m.matchTime ? m.matchDate + " " + m.matchTime : m.matchDate || "",
            court: m.court,
            status: m.status,
            winner_id: m.winner,
            loser_id: m.loser,
            source_match_id: m.sourceMatchId,
            source_url: m.sourceUrl,
            last_sync_at: now,
          });
        }

        if (m.score || m.winner || m.status !== "SCHEDULED") {
          resultRowsToUpsert.push({
            result_id: "RES_" + m.matchId,
            match_id: m.matchId,
            winner_id: m.winner,
            loser_id: m.loser,
            score: m.score,
            match_status: m.status,
            verified: self.isRankingEligible(m),
            source_timestamp: m.matchDate || now,
            imported_at: now,
          });
        }

        if (self.isRankingEligible(m) && m.winner && m.loser && m.categoryId && m.roundCode) {
          rankingBatch.push({
            categoryHint: m.categoryId,
            roundHint: m.roundCode,
            winnerNameOrCode: m.winner,
            loserNameOrCode: m.loser,
            matchStatus: m.status,
            score: m.score,
            rawLine: m.categoryId + " | " + m.roundCode + " | " + m.winner + " def. " + m.loser,
          });
        }
      });

      if (matchRowsToUpsert.length > 0) {
        Database.upsertBatch(APP.SHEETS.MATCHES, matchRowsToUpsert, "match_id");
      }
      if (resultRowsToUpsert.length > 0) {
        Database.upsertBatch(APP.SHEETS.MATCH_RESULTS, resultRowsToUpsert, "result_id");
      }
      if (changeEvents.length > 0) {
        try {
          Database.appendBatch(APP.SHEETS.MATCH_CHANGE_LOG, changeEvents);
        } catch (chgErr) {
          // If MatchChangeLog sheet not yet migrated, log warning without failing sync
          Logger.log("MatchChangeLog append skipped (run setupProject/Migrations.runAll): " + chgErr.message);
        }
      }

      let rankingUpdate = { ok: true, imported: 0, playersMatched: 0, playersUnmatched: 0 };
      if (rankingBatch.length > 0) {
        rankingUpdate = TournamentSoftwareAdapter.importPastedMatches({
          tournamentId: tid,
          tournamentClassOverride: tClass,
          matches: rankingBatch,
          actor: opts.actor || "live_sync_collector",
          dryRun: false,
        });
        if (rankingUpdate.ok && rankingUpdate.imported > 0 && opts.publishSnapshot !== false) {
          LiveRankingEngine.recalculateAndPublishSnapshot(tid, "");
        }
      }

      const props = PropertiesService.getScriptProperties();
      props.setProperty("LAST_SYNC_AT_" + tid, now);
      props.setProperty("LAST_SYNC_STATUS_" + tid, "SUCCESS");
      props.deleteProperty("LAST_SYNC_ERROR_" + tid);

      Database.append(APP.SHEETS.SYNC_LOG, {
        sync_id: SecurityService.generateId("SYNC"),
        source: opts.source || "LIVE_SYNC_COLLECTOR",
        tournament_id: tid,
        status: "SUCCESS",
        records_imported: matchRowsToUpsert.length,
        errors: "",
        started_at: now,
        completed_at: new Date().toISOString(),
      });

      return {
        ok: true,
        tournamentId: tid,
        received: (rawMatches || []).length,
        uniqueMatches: uniqueIncoming.length,
        matchesUpserted: matchRowsToUpsert.length,
        changesDetected: changeEvents.length,
        rankingEligible: rankingBatch.length,
        rankingUpdate: rankingUpdate,
        syncedAt: now,
      };
    });
  },

  /**
   * Historical multi-day importer (Phase 2): iterates every calendar day between
   * tournament start_date and end_date, parses all matches per day, and ingests cleanly.
   */
  importTournamentHistoricalDays: function (tournamentId, dayTextMap, options) {
    const opts = options || {};
    const tid = String(tournamentId || "").trim();
    const tournament = TournamentService.getById(tid);
    if (!tournament) throw new Error("Tournament not found: " + tid);

    const days = this.enumerateDateRangeYmd(
      opts.startDate || tournament.start_date || tournament.planned_start_date,
      opts.endDate || tournament.end_date || tournament.planned_end_date
    );
    const map = dayTextMap || {};
    const allNormalized = [];
    const perDayReport = [];

    days.forEach(function (ymd) {
      const payload = map[ymd];
      if (!payload) {
        perDayReport.push({ date: ymd, status: "NO_DATA_PROVIDED", parsed: 0 });
        return;
      }
      const isoDate = ymd.slice(0, 4) + "-" + ymd.slice(4, 6) + "-" + ymd.slice(6, 8);
      if (Array.isArray(payload)) {
        payload.forEach(function (m) {
          allNormalized.push(Object.assign({ matchDate: isoDate }, m));
        });
        perDayReport.push({ date: ymd, status: "PARSED", parsed: payload.length });
      } else {
        const parsed = TournamentSoftwareAdapter.parsePastedMatches(String(payload), {});
        parsed.forEach(function (m) {
          allNormalized.push({
            matchDate: isoDate,
            categoryId: m.categoryHint,
            roundCode: m.roundHint,
            player1: m.winnerNameOrCode,
            player2: m.loserNameOrCode,
            winner: m.winnerNameOrCode,
            loser: m.loserNameOrCode,
            status: m.matchStatus || "COMPLETED",
            score: m.score || "",
            sourceUrl: tournament.source_url || "",
          });
        });
        perDayReport.push({ date: ymd, status: "PARSED", parsed: parsed.length });
      }
    });

    const ingestRes = this.ingestNormalizedMatches(tid, allNormalized, {
      dryRun: Boolean(opts.dryRun),
      actor: opts.actor || "historical_importer",
      source: "HISTORICAL_MULTI_DAY_IMPORT",
      publishSnapshot: !opts.dryRun,
    });

    return {
      ok: true,
      tournamentId: tid,
      daysChecked: days,
      perDayReport: perDayReport,
      ingest: ingestRes,
    };
  },

  /**
   * Parses rows from TournamentFeedInbox (or an exported Tournament Planner Google Sheet),
   * grouping matches cleanly by tournament_id (supports exact IDs or Arabic/English names
   * like "المعادي" / "سبورتنج") so tournaments never mix.
   */
  parseFeedInboxRows: function (rows, tournamentsList) {
    const allTournaments = Array.isArray(tournamentsList)
      ? tournamentsList
      : TournamentService.list({});
    const byId = {};
    allTournaments.forEach(function (t) {
      byId[String(t.tournament_id)] = t;
    });

    const grouped = {};
    const skipped = [];

    (rows || []).forEach(function (row, idx) {
      const p1 = String(row.player1 || row.player_1 || row.playerA || "").trim();
      const p2 = String(row.player2 || row.player_2 || row.playerB || "").trim();
      if (!p1 && !p2) return;

      const rawTrn = String(row.tournament_id || row.tournament || row.event || "").trim();
      let trn = byId[rawTrn] || null;
      if (!trn && rawTrn) {
        trn = TournamentSoftwareAdapter.matchTournamentByTitle(rawTrn, allTournaments);
      }
      if (!trn) {
        skipped.push({ row: idx + 2, reason: "Unrecognized tournament: " + (rawTrn || "(empty)") });
        return;
      }

      const rawCat = String(row.category || row.category_id || row.division || "").trim();
      const catId =
        SquoreAdapter.normalizeDivisionToCategoryId_(rawCat) ||
        rawCat.toUpperCase().replace(/\s+/g, "_");
      const rawRound = String(row.round || row.round_code || "").trim();
      const roundCode =
        SquoreAdapter.normalizeRoundToCode_(rawRound) ||
        rawRound.toUpperCase().replace(/\s+/g, "_");
      const winner = String(row.winner || "").trim();
      const score = String(row.score || row.result || "").trim();
      const rawStatus = String(row.status || row.match_status || "").trim();
      const inferredStatus = rawStatus || (winner ? "COMPLETED" : score ? "LIVE" : "SCHEDULED");

      const tid = trn.tournament_id;
      if (!grouped[tid]) grouped[tid] = [];
      grouped[tid].push({
        sourceMatchId: String(row.source_match_id || row.match_id || "").trim(),
        matchDate: row.match_date || row.date || "",
        matchTime: row.match_time || row.time || "",
        categoryId: catId,
        roundCode: roundCode,
        court: String(row.court || "").trim(),
        player1: p1,
        player2: p2,
        winner: winner,
        score: score,
        status: inferredStatus,
        sourceUrl: String(row.source_url || trn.source_url || "").trim(),
      });
    });

    return { grouped: grouped, skipped: skipped };
  },

  /**
   * Reads match rows from the built-in TournamentFeedInbox sheet (or an external shared
   * Google Sheet configured via Setting "feed_inbox_spreadsheet_id"), routes each tournament
   * independently, deduplicates, logs changes, and updates live rankings.
   */
  syncFromFeedInboxSheet: function (options) {
    const opts = options || {};
    const externalSsId = String(
      opts.spreadsheetId || Database.getSetting("feed_inbox_spreadsheet_id", "") || ""
    ).trim();
    const sheetName =
      String(opts.sheetName || Database.getSetting("feed_inbox_sheet_name", "") || "").trim() ||
      (APP.SHEETS && APP.SHEETS.TOURNAMENT_FEED_INBOX) ||
      "TournamentFeedInbox";

    let rawRows = [];
    if (externalSsId) {
      SecurityService.assertNotSourceSpreadsheet(externalSsId);
      const ss = SpreadsheetApp.openById(externalSsId);
      const sh = ss.getSheetByName(sheetName) || ss.getSheets()[0];
      if (!sh) return { ok: false, error: "Feed sheet not found: " + sheetName };
      const values = sh.getDataRange().getValues();
      if (values.length >= 2) {
        const headers = values.shift().map(function (h) {
          return String(h || "").trim().toLowerCase().replace(/\s+/g, "_");
        });
        rawRows = values.map(function (r) {
          const obj = {};
          headers.forEach(function (h, i) {
            obj[h] = r[i] instanceof Date ? r[i].toISOString() : r[i];
          });
          return obj;
        });
      }
    } else {
      try {
        rawRows = Database.records(sheetName, { useCache: false });
      } catch (err) {
        return { ok: true, skipped: true, reason: "TournamentFeedInbox not initialized yet (run setupProject)." };
      }
    }

    if (!rawRows.length) {
      return { ok: true, tournamentsSynced: 0, totalRows: 0, results: [], skippedRows: [] };
    }

    const parsed = this.parseFeedInboxRows(rawRows);
    const self = this;
    const results = [];
    Object.keys(parsed.grouped).forEach(function (tid) {
      results.push(
        self.ingestNormalizedMatches(tid, parsed.grouped[tid], {
          dryRun: Boolean(opts.dryRun),
          source: externalSsId ? "EXTERNAL_SHEET_FEED_5MIN" : "TOURNAMENT_FEED_INBOX_5MIN",
          actor: opts.actor || "sheet_feed_collector",
          publishSnapshot: !opts.dryRun,
        })
      );
    });

    return {
      ok: true,
      sourceSpreadsheetId: externalSsId || "APP_DATABASE",
      sheetName: sheetName,
      totalRows: rawRows.length,
      tournamentsSynced: results.length,
      results: results,
      skippedRows: parsed.skipped,
    };
  },

  /**
   * 5-minute scheduled live synchronization handler (Phase 3 & 6).
   * 1) Reads TournamentFeedInbox / shared Tournament Planner Google Sheet first.
   * 2) Also polls permitted public Squore Live JSON feed if matches are active.
   */
  runScheduledSync: function () {
    const startedAt = new Date().toISOString();
    const sheetSync = this.syncFromFeedInboxSheet({ actor: "live_collector_trigger" });
    const feedUrl =
      Database.getSetting("live_collector_squore_url", "") || SquoreAdapter.DEFAULT_LIVE_URL;
    const jsonUrl = SquoreAdapter.buildJsonFeedUrl(feedUrl);
    const httpRes = this.fetchWithRetry_(jsonUrl, 2);

    const props = PropertiesService.getScriptProperties();
    const squoreResults = [];
    if (httpRes.ok) {
      const parsedFeed = SquoreAdapter.fetchRecentMatchesJson(jsonUrl);
      if (parsedFeed.ok) {
        const allTournaments = TournamentService.list({});
        const activeTrn = TournamentService.getActiveTournament();
        const byTournament = {};
        (parsedFeed.matches || []).forEach(function (m) {
          if (!m.playerA && !m.playerB) return;
          const matchedTrn =
            TournamentSoftwareAdapter.matchTournamentByTitle(m.event, allTournaments) || activeTrn;
          if (!matchedTrn) return;
          const tid = matchedTrn.tournament_id;
          if (!byTournament[tid]) byTournament[tid] = [];
          byTournament[tid].push({
            sourceMatchId: m.sourceMatchId,
            matchDate: m.date,
            matchTime: m.time,
            categoryId: m.categoryId,
            roundCode: m.roundCode,
            court: m.court,
            player1: m.playerA,
            player2: m.playerB,
            winner: m.isCompleted ? m.winnerName : "",
            loser: m.isCompleted ? m.loserName : "",
            score: m.result,
            status: m.isCompleted ? "COMPLETED" : m.status || "LIVE",
            sourceUrl: jsonUrl,
          });
        });

        const self = this;
        Object.keys(byTournament).forEach(function (tid) {
          squoreResults.push(
            self.ingestNormalizedMatches(tid, byTournament[tid], {
              source: "SQUORE_LIVE_5MIN",
              actor: "live_collector_trigger",
              publishSnapshot: true,
            })
          );
        });
      }
    }

    props.setProperty("LAST_COLLECTOR_AT", new Date().toISOString());
    props.deleteProperty("LAST_COLLECTOR_ERROR");
    return {
      ok: true,
      startedAt: startedAt,
      sheetFeed: sheetSync,
      squoreFeed: { ok: httpRes.ok, sourceUrl: jsonUrl, tournamentsSynced: squoreResults.length, results: squoreResults },
    };
  },

  /**
   * Installs an idempotent 5-minute time-driven trigger for runLiveCollectorSync().
   */
  setupFiveMinuteTrigger: function () {
    this.removeFiveMinuteTriggers();
    const trigger = ScriptApp.newTrigger("runLiveCollectorSync")
      .timeBased()
      .everyMinutes(5)
      .create();
    return {
      ok: true,
      handler: "runLiveCollectorSync",
      intervalMinutes: 5,
      triggerId: trigger.getUniqueId(),
    };
  },

  removeFiveMinuteTriggers: function () {
    let removed = 0;
    ScriptApp.getProjectTriggers().forEach(function (t) {
      if (t.getHandlerFunction() === "runLiveCollectorSync") {
        ScriptApp.deleteTrigger(t);
        removed++;
      }
    });
    return { ok: true, removed: removed };
  },

  getHealth: function () {
    const props = PropertiesService.getScriptProperties();
    const active = TournamentService.getActiveTournament();
    const tid = active ? active.tournament_id : "";
    return {
      ok: true,
      lastCollectorAt: props.getProperty("LAST_COLLECTOR_AT") || "",
      lastCollectorError: props.getProperty("LAST_COLLECTOR_ERROR") || "",
      activeTournamentId: tid,
      activeTournamentLastSync: tid ? props.getProperty("LAST_SYNC_AT_" + tid) || "" : "",
      activeTournamentStatus: tid ? props.getProperty("LAST_SYNC_STATUS_" + tid) || "" : "",
    };
  },
};
