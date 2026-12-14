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
};
