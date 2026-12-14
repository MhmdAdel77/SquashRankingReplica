/**
 * Official Tournament Points Table Service.
 * Implements the authoritative GOLD tournament points distribution table and enforces
 * strict separation between Preliminary Round 32 (PRELIM_R32) and Main Draw Round 32 (MD_R32).
 */
const TournamentPointsService = {
  GOLD_TABLE_ID: "GOLD_OFFICIAL_V1",

  CLASS_METADATA: Object.freeze({
    REPUBLIC: { code: "REPUBLIC", name_ar: "بطولة الجمهورية", name_en: "Republic Championship" },
    EGYPT_CUP: { code: "EGYPT_CUP", name_ar: "بطولة كأس مصر", name_en: "Egypt Cup" },
    REGIONS: { code: "REGIONS", name_ar: "بطولات المناطق", name_en: "Regional Championships" },
    CLUB_TIER_1: { code: "CLUB_TIER_1", name_ar: "أندية فئة أولى", name_en: "Club Tier 1" },
    CLUB_TIER_2: { code: "CLUB_TIER_2", name_ar: "أندية فئة ثانية", name_en: "Club Tier 2" },
  }),

  ROUND_METADATA: Object.freeze({
    FIRST: { code: "FIRST", label_en: "First", label_ar: "المركز الأول", drawType: "MAIN", sortOrder: 1 },
    SECOND: { code: "SECOND", label_en: "Second", label_ar: "المركز الثاني", drawType: "MAIN", sortOrder: 2 },
    THIRD: { code: "THIRD", label_en: "Third", label_ar: "المركز الثالث", drawType: "MAIN", sortOrder: 3 },
    FOURTH: { code: "FOURTH", label_en: "Fourth", label_ar: "المركز الرابع", drawType: "MAIN", sortOrder: 4 },
    QF: { code: "QF", label_en: "Quarterfinal / Round 8", label_ar: "دور الـ 8", drawType: "MAIN", sortOrder: 5 },
    R16: { code: "R16", label_en: "Round 16", label_ar: "دور الـ 16", drawType: "MAIN", sortOrder: 6 },
    MD_R32: { code: "MD_R32", label_en: "Main Draw Round 32", label_ar: "دور الـ 32 الرئيسي", drawType: "MAIN", sortOrder: 7 },
    PRELIM_R32: { code: "PRELIM_R32", label_en: "Preliminary Round 32", label_ar: "دور الـ 32 التمهيدي", drawType: "QUALIFYING", sortOrder: 8 },
    R64: { code: "R64", label_en: "Round 64", label_ar: "دور الـ 64", drawType: "QUALIFYING", sortOrder: 9 },
    R128: { code: "R128", label_en: "Round 128", label_ar: "دور الـ 128", drawType: "QUALIFYING", sortOrder: 10 },
    R256: { code: "R256", label_en: "Round 256", label_ar: "دور الـ 256", drawType: "QUALIFYING", sortOrder: 11 },
  }),

  GOLD_POINTS_TABLE: Object.freeze({
    FIRST: { REPUBLIC: 3000, EGYPT_CUP: 2250, REGIONS: 1685, CLUB_TIER_1: 950, CLUB_TIER_2: 535 },
    SECOND: { REPUBLIC: 2250, EGYPT_CUP: 1685, REGIONS: 1265, CLUB_TIER_1: 710, CLUB_TIER_2: 400 },
    THIRD: { REPUBLIC: 1685, EGYPT_CUP: 1265, REGIONS: 950, CLUB_TIER_1: 535, CLUB_TIER_2: 300 },
    FOURTH: { REPUBLIC: 1265, EGYPT_CUP: 950, REGIONS: 710, CLUB_TIER_1: 400, CLUB_TIER_2: 225 },
    QF: { REPUBLIC: 950, EGYPT_CUP: 710, REGIONS: 535, CLUB_TIER_1: 300, CLUB_TIER_2: 170 },
    R16: { REPUBLIC: 710, EGYPT_CUP: 535, REGIONS: 400, CLUB_TIER_1: 225, CLUB_TIER_2: 125 },
    MD_R32: { REPUBLIC: 535, EGYPT_CUP: 400, REGIONS: 300, CLUB_TIER_1: 170, CLUB_TIER_2: 95 },
    PRELIM_R32: { REPUBLIC: 400, EGYPT_CUP: 300, REGIONS: 225, CLUB_TIER_1: 125, CLUB_TIER_2: 70 },
    R64: { REPUBLIC: 300, EGYPT_CUP: 225, REGIONS: 170, CLUB_TIER_1: 95, CLUB_TIER_2: 55 },
    R128: { REPUBLIC: 225, EGYPT_CUP: 170, REGIONS: 125, CLUB_TIER_1: 70, CLUB_TIER_2: 30 },
    R256: { REPUBLIC: 170, EGYPT_CUP: 125, REGIONS: 95, CLUB_TIER_1: 55, CLUB_TIER_2: 10 },
  }),

  buildGoldSeedRecords: function() {
    const rows = [];
    const rounds = Object.keys(this.GOLD_POINTS_TABLE);
    const classes = Object.keys(this.CLASS_METADATA);

    for (let i = 0; i < rounds.length; i++) {
      const roundCode = rounds[i];
      const roundMeta = this.ROUND_METADATA[roundCode];
      for (let j = 0; j < classes.length; j++) {
        const tournamentClass = classes[j];
        rows.push({
          points_id: "PTS_" + this.GOLD_TABLE_ID + "_" + tournamentClass + "_" + roundCode,
          points_table_id: this.GOLD_TABLE_ID,
          tournament_class: tournamentClass,
          round_code: roundCode,
          draw_type: roundMeta.drawType,
          points: this.GOLD_POINTS_TABLE[roundCode][tournamentClass],
          effective_from: "2026-08-01",
          effective_to: "",
          source_reference: "ESF Official Gold Points Distribution Table",
        });
      }
    }
    return rows;
  },

  normalizeClass_: function(tournamentClass) {
    const raw = String(tournamentClass || "").trim();
    if (!raw) return "";
    const upper = raw.toUpperCase();
    if (this.CLASS_METADATA[upper]) return upper;

    const aliases = {
      "بطولة الجمهورية": "REPUBLIC",
      "بطولة كأس مصر": "EGYPT_CUP",
      "كأس مصر": "EGYPT_CUP",
      "بطولات المناطق": "REGIONS",
      "أندية فئة أولى": "CLUB_TIER_1",
      "أندية فئة ثانية": "CLUB_TIER_2",
    };
    return aliases[raw] || upper;
  },

  /**
   * Resolves round code while strictly forbidding ambiguous R32 without drawType.
   */
  resolveRoundCode: function(roundCode, drawType) {
    const rawRound = String(roundCode || "").trim().toUpperCase();
    const rawDraw = drawType ? String(drawType).trim().toUpperCase() : "";

    if (rawRound === "R32" || rawRound === "ROUND_32" || rawRound === "32") {
      if (rawDraw === "MAIN") return { ok: true, roundCode: "MD_R32", drawType: "MAIN" };
      if (rawDraw === "QUALIFYING" || rawDraw === "PRELIM" || rawDraw === "PRELIMINARY") {
        return { ok: true, roundCode: "PRELIM_R32", drawType: "QUALIFYING" };
      }
      return {
        ok: false,
        error:
          "Ambiguous round 'R32': drawType ('MAIN' or 'QUALIFYING') is required to distinguish MD_R32 from PRELIM_R32.",
      };
    }

    const aliases = {
      "1": "FIRST",
      "1ST": "FIRST",
      "WINNER": "FIRST",
      "CHAMPION": "FIRST",
      "2": "SECOND",
      "2ND": "SECOND",
      "RUNNER_UP": "SECOND",
      "FINALIST": "SECOND",
      "3": "THIRD",
      "3RD": "THIRD",
      "4": "FOURTH",
      "4TH": "FOURTH",
      "R8": "QF",
      "QUARTERFINAL": "QF",
      "QUARTERFINALS": "QF",
      "ROUND_8": "QF",
      "16": "R16",
      "ROUND_16": "R16",
      "MAIN_R32": "MD_R32",
      "MAIN_DRAW_R32": "MD_R32",
      "PRELIM_32": "PRELIM_R32",
      "PRELIMINARY_R32": "PRELIM_R32",
      "QUALIFYING_R32": "PRELIM_R32",
      "64": "R64",
      "ROUND_64": "R64",
      "128": "R128",
      "ROUND_128": "R128",
      "256": "R256",
      "ROUND_256": "R256",
    };

    const resolved = this.ROUND_METADATA[rawRound] ? rawRound : aliases[rawRound] || "";
    if (!resolved) {
      return { ok: false, error: "Unsupported round code: " + roundCode };
    }

    const meta = this.ROUND_METADATA[resolved];
    if (rawDraw) {
      const normalizedDraw =
        rawDraw === "PRELIM" || rawDraw === "PRELIMINARY" ? "QUALIFYING" : rawDraw;
      if (normalizedDraw !== meta.drawType) {
        return {
          ok: false,
          error:
            "Round/drawType mismatch: " +
            resolved +
            " belongs to " +
            meta.drawType +
            " draw, not " +
            normalizedDraw +
            ".",
        };
      }
    }

    return { ok: true, roundCode: resolved, drawType: meta.drawType };
  },

  getPointsTable: function(pointsTableId) {
    const requestedId = String(pointsTableId || this.GOLD_TABLE_ID).trim();
    if (requestedId === this.GOLD_TABLE_ID) {
      return this.GOLD_POINTS_TABLE;
    }

    try {
      const rows = Database.findByField(
        APP.SHEETS.TOURNAMENT_POINTS,
        "points_table_id",
        requestedId,
        { useCache: true }
      );
      if (rows.length > 0) {
        const table = {};
        rows.forEach(function(r) {
          if (!table[r.round_code]) table[r.round_code] = {};
          table[r.round_code][r.tournament_class] = Number(r.points);
        });
        return table;
      }
    } catch (err) {
      // Outside initialized spreadsheet context.
    }

    return null;
  },

  /**
   * Computes points awarded for a tournament class, round, and match status.
   */
  getPoints: function(params) {
    params = params || {};
    const warnings = [];
    const pointsTableId = String(params.pointsTableId || this.GOLD_TABLE_ID).trim();
    const tournamentClass = this.normalizeClass_(params.tournamentClass);
    const matchStatus = String(params.matchStatus || APP.MATCH_STATUSES.COMPLETED)
      .trim()
      .toUpperCase();

    if (!tournamentClass || tournamentClass === "UNCONFIRMED" || !this.CLASS_METADATA[tournamentClass]) {
      return {
        ok: false,
        points: null,
        tournamentClass: tournamentClass || "UNCONFIRMED",
        pointsTableId: pointsTableId,
        roundCode: params.roundCode || "",
        drawType: params.drawType || "",
        matchStatus: matchStatus,
        isFinal: false,
        verified: false,
        sourceReference: "",
        warnings: [
          "Tournament class '" +
            (params.tournamentClass || "UNCONFIRMED") +
            "' is not confirmed for GOLD points table. Cannot apply points automatically.",
        ],
      };
    }

    if (
      matchStatus === APP.MATCH_STATUSES.SCHEDULED ||
      matchStatus === APP.MATCH_STATUSES.LIVE ||
      matchStatus === APP.MATCH_STATUSES.CANCELLED
    ) {
      return {
        ok: true,
        points: null,
        tournamentClass: tournamentClass,
        pointsTableId: pointsTableId,
        roundCode: params.roundCode || "",
        drawType: params.drawType || "",
        matchStatus: matchStatus,
        isFinal: false,
        verified: true,
        sourceReference: "ESF Live Match State Rule",
        warnings: [
          "Match status '" + matchStatus + "' has not completed elimination; no final round points awarded yet.",
        ],
      };
    }

    const roundInfo = this.resolveRoundCode(params.roundCode, params.drawType);
    if (!roundInfo.ok) {
      return {
        ok: false,
        points: null,
        tournamentClass: tournamentClass,
        pointsTableId: pointsTableId,
        roundCode: params.roundCode || "",
        drawType: params.drawType || "",
        matchStatus: matchStatus,
        isFinal: false,
        verified: false,
        sourceReference: "",
        warnings: [roundInfo.error],
      };
    }

    const table = this.getPointsTable(pointsTableId);
    if (!table || !table[roundInfo.roundCode] || table[roundInfo.roundCode][tournamentClass] === undefined) {
      return {
        ok: false,
        points: null,
        tournamentClass: tournamentClass,
        pointsTableId: pointsTableId,
        roundCode: roundInfo.roundCode,
        drawType: roundInfo.drawType,
        matchStatus: matchStatus,
        isFinal: false,
        verified: false,
        sourceReference: "",
        warnings: [
          "Points table '" +
            pointsTableId +
            "' has no entry for class " +
            tournamentClass +
            " and round " +
            roundInfo.roundCode +
            ".",
        ],
      };
    }

    const baseRoundPoints = Number(table[roundInfo.roundCode][tournamentClass]);
    const policy = params.statusPolicy || {};
    let awardedPoints = baseRoundPoints;
    let verified = true;

    if (matchStatus === APP.MATCH_STATUSES.WALKOVER) {
      if (typeof policy.walkoverPoints === "number") {
        awardedPoints = policy.walkoverPoints;
      } else if (policy.walkoverMode === "ZERO") {
        awardedPoints = 0;
      } else if (policy.walkoverMode === "FULL_ROUND_POINTS") {
        awardedPoints = baseRoundPoints;
      } else {
        awardedPoints = null;
        verified = false;
        warnings.push(
          "WALKOVER points require configurable tournament/federation regulation confirmation."
        );
      }
    } else if (matchStatus === APP.MATCH_STATUSES.RETIRED) {
      if (typeof policy.retiredPoints === "number") {
        awardedPoints = policy.retiredPoints;
      } else if (policy.retiredMode === "FULL_ROUND_POINTS") {
        awardedPoints = baseRoundPoints;
      } else if (policy.retiredMode === "ZERO") {
        awardedPoints = 0;
      } else {
        // Default configurable placeholder: round reached points marked unverified until regulation confirmed.
        awardedPoints = baseRoundPoints;
        verified = false;
        warnings.push(
          "RETIRED status used configurable fallback (round reached points); verify against official regulations."
        );
      }
    } else if (matchStatus === APP.MATCH_STATUSES.WITHDRAWN) {
      if (typeof policy.withdrawnPoints === "number") {
        awardedPoints = policy.withdrawnPoints;
      } else if (policy.withdrawnMode === "FULL_ROUND_POINTS") {
        awardedPoints = baseRoundPoints;
      } else if (policy.withdrawnMode === "ZERO") {
        awardedPoints = 0;
      } else {
        awardedPoints = null;
        verified = false;
        warnings.push(
          "WITHDRAWN points require configurable tournament/federation regulation confirmation."
        );
      }
    } else if (matchStatus === APP.MATCH_STATUSES.DISQUALIFIED) {
      if (typeof policy.disqualifiedPoints === "number") {
        awardedPoints = policy.disqualifiedPoints;
      } else {
        awardedPoints = 0;
        verified = false;
        warnings.push(
          "DISQUALIFIED status defaulted to 0 points pending explicit federation regulation verification."
        );
      }
    } else if (matchStatus !== APP.MATCH_STATUSES.COMPLETED) {
      awardedPoints = null;
      verified = false;
      warnings.push("Unknown match status '" + matchStatus + "'; points cannot be determined.");
    }

    return {
      ok: awardedPoints !== null,
      points: awardedPoints,
      baseRoundPoints: baseRoundPoints,
      tournamentClass: tournamentClass,
      pointsTableId: pointsTableId,
      roundCode: roundInfo.roundCode,
      drawType: roundInfo.drawType,
      matchStatus: matchStatus,
      isFinal: matchStatus === APP.MATCH_STATUSES.COMPLETED,
      verified: verified,
      sourceReference:
        pointsTableId === this.GOLD_TABLE_ID
          ? "ESF Official Gold Points Distribution Table"
          : pointsTableId,
      warnings: warnings,
    };
  },
};
