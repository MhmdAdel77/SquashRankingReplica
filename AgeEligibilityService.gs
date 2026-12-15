/**
 * Age eligibility verification service.
 * Enforces:
 * - A player may compete in their eligible base age category or any OLDER age category.
 * - A player may NOT compete in a YOUNGER age category than their eligible base category.
 * - Season age calculation cutoff date is configurable per season and NEVER invented.
 */
const AgeEligibilityService = {
  AGE_THRESHOLDS: Object.freeze([
    { ageGroup: "U11", maxExclusiveAge: 11 },
    { ageGroup: "U13", maxExclusiveAge: 13 },
    { ageGroup: "U15", maxExclusiveAge: 15 },
    { ageGroup: "U17", maxExclusiveAge: 17 },
    { ageGroup: "U19", maxExclusiveAge: 19 },
    { ageGroup: "U23", maxExclusiveAge: 23 },
  ]),

  extractAgeGroupFromCategory: function(categoryOrAgeGroup) {
    const raw = String(categoryOrAgeGroup || "").trim().toUpperCase();
    if (!raw) return "";
    if (raw === "MS" || raw === "WS" || raw === "SENIOR") return "SENIOR";
    const match = raw.match(/(?:^|[\s_-])(U11|U13|U15|U17|U19|U23)(?:$|[\s_-])/);
    return match ? match[1] : "";
  },

  getAgeGroupIndex: function(ageGroup) {
    const normalized = this.extractAgeGroupFromCategory(ageGroup);
    return APP.AGE_ORDER.indexOf(normalized);
  },

  computeAgeAtDate: function(birthDateIso, referenceDateIso) {
    const bMatch = String(birthDateIso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const rMatch = String(referenceDateIso || "").trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!bMatch || !rMatch) return null;

    const bYear = Number(bMatch[1]);
    const bMonth = Number(bMatch[2]);
    const bDay = Number(bMatch[3]);

    const rYear = Number(rMatch[1]);
    const rMonth = Number(rMatch[2]);
    const rDay = Number(rMatch[3]);

    let age = rYear - bYear;
    if (rMonth < bMonth || (rMonth === bMonth && rDay < bDay)) {
      age -= 1;
    }
    return age;
  },

  determineEligibleBaseAgeGroup: function(actualAgeYears) {
    if (actualAgeYears === null || actualAgeYears === undefined || isNaN(actualAgeYears)) {
      return "";
    }
    for (let i = 0; i < this.AGE_THRESHOLDS.length; i++) {
      if (actualAgeYears < this.AGE_THRESHOLDS[i].maxExclusiveAge) {
        return this.AGE_THRESHOLDS[i].ageGroup;
      }
    }
    return "SENIOR";
  },

  /**
   * Resolves configured season age_reference_date from the Seasons sheet.
   */
  getSeasonAgeReferenceDate: function(seasonId) {
    try {
      const seasons = Database.records(APP.SHEETS.SEASONS, { useCache: true });
      const targetId = seasonId || Database.getSetting("active_season_id", "SEASON_2026_2027");
      const season = seasons.find(function(s) {
        return String(s.season_id) === String(targetId);
      });
      return season && season.age_reference_date ? String(season.age_reference_date).trim() : "";
    } catch (err) {
      return "";
    }
  },

  /**
   * Evaluates whether a player may participate in a target category.
   */
  evaluateEligibility: function(params) {
    params = params || {};
    const participationAgeGroup = this.extractAgeGroupFromCategory(
      params.participationCategory || params.participationAgeGroup
    );
    const participationIndex = this.getAgeGroupIndex(participationAgeGroup);

    if (participationIndex === -1) {
      return {
        allowed: null,
        status: "INVALID_PARTICIPATION_CATEGORY",
        actualAge: null,
        eligibleBaseAgeGroup: "",
        participationAgeGroup: participationAgeGroup,
        referenceDateUsed: "",
        reason: "Unrecognized participation category: " + (params.participationCategory || ""),
      };
    }

    let referenceDate = String(params.seasonAgeReferenceDate || "").trim();
    if (!referenceDate && params.seasonId) {
      referenceDate = this.getSeasonAgeReferenceDate(params.seasonId);
    }

    let actualAge = null;
    if (params.birthDate && referenceDate) {
      actualAge = this.computeAgeAtDate(params.birthDate, referenceDate);
    }

    let eligibleBaseAgeGroup = this.extractAgeGroupFromCategory(params.eligibleBaseAgeGroup);
    if (!eligibleBaseAgeGroup && actualAge !== null) {
      eligibleBaseAgeGroup = this.determineEligibleBaseAgeGroup(actualAge);
    }

    if (!eligibleBaseAgeGroup) {
      return {
        allowed: null,
        status: "PENDING_REGULATION_CUTOFF",
        actualAge: actualAge,
        eligibleBaseAgeGroup: "",
        participationAgeGroup: participationAgeGroup,
        referenceDateUsed: referenceDate,
        reason:
          "Season age eligibility reference date is not configured per official regulations, or player birth date is missing.",
      };
    }

    const baseIndex = this.getAgeGroupIndex(eligibleBaseAgeGroup);
    const allowed = participationIndex >= baseIndex;

    return {
      allowed: allowed,
      status: allowed ? "ELIGIBLE" : "INELIGIBLE_YOUNGER_CATEGORY",
      actualAge: actualAge,
      eligibleBaseAgeGroup: eligibleBaseAgeGroup,
      participationAgeGroup: participationAgeGroup,
      referenceDateUsed: referenceDate,
      reason: allowed
        ? "Eligible: " + eligibleBaseAgeGroup + " player may compete in " + participationAgeGroup + "."
        : "Ineligible: " +
          eligibleBaseAgeGroup +
          " player cannot compete in younger category " +
          participationAgeGroup +
          ".",
    };
  },

  /**
   * Maps a categoryId (e.g. "BS_U11", "GS_U23") to its next older category ("BS_U13", "WS").
   */
  getNextOlderCategoryId: function(categoryId) {
    const raw = String(categoryId || "").trim().toUpperCase();
    const ageGroup = this.extractAgeGroupFromCategory(raw);
    const idx = this.getAgeGroupIndex(ageGroup);
    if (idx === -1 || idx + 1 >= APP.AGE_ORDER.length) return "";
    const nextAge = APP.AGE_ORDER[idx + 1];
    const isFemale = raw.indexOf("GS") === 0 || raw === "WS";
    if (nextAge === "SENIOR") return isFemale ? "WS" : "MS";
    return (isFemale ? "GS_" : "BS_") + nextAge;
  },

  mapAgeGroupToCategoryId: function(ageGroup, baseCategoryId) {
    const raw = String(baseCategoryId || "").trim().toUpperCase();
    const isFemale = raw.indexOf("GS") === 0 || raw === "WS";
    if (ageGroup === "SENIOR") return isFemale ? "WS" : "MS";
    return (isFemale ? "GS_" : "BS_") + ageGroup;
  },

  /**
   * Checks whether a player's birthday reaches/exceeds the category age limit on or before
   * the tournament's end date (including mid-tournament or final-day birthdays).
   */
  evaluateTournamentWindowEligibility: function(params) {
    params = params || {};
    const birthDateIso =
      typeof TournamentSoftwareAdapter !== "undefined" && TournamentSoftwareAdapter.normalizeCairoDateYmd
        ? TournamentSoftwareAdapter.normalizeCairoDateYmd(params.birthDate)
        : String(params.birthDate || "").trim().slice(0, 10);
    const currentCategoryId = String(params.currentCategoryId || "").trim().toUpperCase();
    const trn = params.tournament || {};
    const endIso =
      typeof TournamentSoftwareAdapter !== "undefined" && TournamentSoftwareAdapter.normalizeCairoDateYmd
        ? TournamentSoftwareAdapter.normalizeCairoDateYmd(
            trn.end_date || trn.planned_end_date || trn.start_date || trn.planned_start_date
          )
        : String(trn.end_date || trn.planned_end_date || "").trim().slice(0, 10);

    if (!birthDateIso || !endIso || !currentCategoryId) {
      return {
        evaluated: false,
        eligibleInCurrentCategory: null,
        recommendedCategoryId: currentCategoryId,
        ageAtTournamentEnd: null,
        checkDate: endIso,
      };
    }

    const ageAtEnd = this.computeAgeAtDate(birthDateIso, endIso);
    const eligibleBase = this.determineEligibleBaseAgeGroup(ageAtEnd);
    const currentBase = this.extractAgeGroupFromCategory(currentCategoryId);
    const baseIdx = this.getAgeGroupIndex(eligibleBase);
    const curIdx = this.getAgeGroupIndex(currentBase);
    const eligible = curIdx >= baseIdx;
    const recommendedCategoryId = eligible
      ? currentCategoryId
      : this.mapAgeGroupToCategoryId(eligibleBase, currentCategoryId);

    return {
      evaluated: true,
      eligibleInCurrentCategory: eligible,
      recommendedCategoryId: recommendedCategoryId,
      eligibleBaseAgeGroup: eligibleBase,
      ageAtTournamentEnd: ageAtEnd,
      checkDate: endIso,
    };
  },

  /**
   * Official ESF Regulations p.18: Silver Open tournaments eligibility.
   * - U11 / U13: Top 24 in Gold ranking are ineligible (eligible if rank > 24 or unranked).
   * - U15 / U17: Top 12 in Gold ranking are ineligible (eligible if rank > 12 or unranked).
   * - U19 / U23 / MS / WS: Silver does not apply.
   */
  evaluateSilverEligibility: function(categoryId, goldRank) {
    const ageGroup = this.extractAgeGroupFromCategory(categoryId);
    const cutoff =
      ageGroup === "U11" || ageGroup === "U13"
        ? 24
        : ageGroup === "U15" || ageGroup === "U17"
          ? 12
          : 0;
    if (!cutoff) {
      return { applicable: false, eligible: false, cutoff: 0, reasonAr: "" };
    }
    const r = Number(goldRank || 0);
    const eligible = !r || r > cutoff;
    return {
      applicable: true,
      eligible: eligible,
      cutoff: cutoff,
      reasonAr: eligible
        ? "مؤهل لبطولات السيلفر (خارج أول " + cutoff + " في Gold)"
        : "غير مؤهل لبطولات السيلفر (ضمن أول " + cutoff + " في Gold)",
    };
  },

  /**
   * Official ESF Regulations p.15 item 9 & p.31: Top 16 seeded players entering a tournament
   * start directly in Main Draw Round 32 (exempt from qualifying rounds).
   */
  evaluateDirectMainDraw32: function(goldRank) {
    const r = Number(goldRank || 0);
    const guaranteedTop16 = r >= 1 && r <= 16;
    return {
      guaranteedTop16: guaranteedTop16,
      rank: r || null,
      reasonAr: guaranteedTop16
        ? "ضمن أول 16 بالتصنيف (تأهل مباشر لـ 32 رئيسي بأي بطولة يشارك بها)"
        : "يبدأ من 32 رئيسي فقط إن كان ضمن أول 16 مصنفاً مشاركاً بالبطولة",
    };
  },

  /**
   * Official ESF Regulations p.5 (min age 9), p.15 item 3 (Top-3 U17 dual-category exception),
   * and p.15 item 12 (Senior requires turning 15 one day before tournament start).
   */
  evaluateSpecialRules: function(params) {
    params = params || {};
    const cat = String(params.categoryId || "").trim().toUpperCase();
    const r = Number(params.goldRank || 0);
    const ageGroup = this.extractAgeGroupFromCategory(cat);
    const canPlayU17AndU19Together = ageGroup === "U17" && r >= 1 && r <= 3;

    let underMinAge9 = false;
    let eligibleForSenior = null;
    if (params.birthDate && params.tournamentStartDate) {
      const birthIso = String(params.birthDate).trim().slice(0, 10);
      const startIso = String(params.tournamentStartDate).trim().slice(0, 10);
      const ageAtStart = this.computeAgeAtDate(birthIso, startIso);
      if (ageAtStart !== null) {
        underMinAge9 = ageAtStart < 9;
      }
      // Turning 15 at least 1 day before tournament start
      const d = new Date(startIso + "T12:00:00Z");
      if (!isNaN(d.getTime())) {
        d.setUTCDate(d.getUTCDate() - 1);
        const dayBefore = d.toISOString().slice(0, 10);
        const ageDayBefore = this.computeAgeAtDate(birthIso, dayBefore);
        if (ageDayBefore !== null) {
          eligibleForSenior = ageDayBefore >= 15;
        }
      }
    }

    return {
      underMinAge9: underMinAge9,
      eligibleForSenior: eligibleForSenior,
      canPlayU17AndU19Together: canPlayU17AndU19Together,
    };
  },
};
