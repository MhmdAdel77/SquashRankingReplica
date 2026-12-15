/**
 * Reads the official ranking spreadsheet.
 * STRICTLY READ-ONLY: never modifies, overwrites, or deletes source data.
 */

function getRankingSourceSheet_() {
  let configuredId = APP.SOURCE_SPREADSHEET_ID;
  let configuredSheet = APP.SOURCE_SHEET_NAME || "Sheet1";
  try {
    if (typeof Database !== "undefined" && Database.getSetting) {
      configuredId = Database.getSetting("source_spreadsheet_id", "") || configuredId;
      configuredSheet = Database.getSetting("source_sheet_name", "") || configuredSheet;
    }
  } catch (err) {
    // Fallback to APP defaults
  }
  return SpreadsheetApp
    .openById(configuredId)
    .getSheetByName(configuredSheet);
}

function normalizeNumber_(value) {
  if (value === "" || value === null || value === undefined) {
    return null;
  }

  const cleaned = String(value).replace(/,/g, "").trim();
  if (!cleaned) return null;
  const number = Number(cleaned);
  return Number.isFinite(number) ? number : null;
}

function normalizeBirthDate_(raw) {
  if (raw === null || raw === undefined || raw === "") {
    return { raw: "", iso: "", ambiguous: false };
  }
  if (raw instanceof Date && !isNaN(raw.getTime())) {
    const y = raw.getFullYear();
    const m = String(raw.getMonth() + 1).padStart(2, "0");
    const d = String(raw.getDate()).padStart(2, "0");
    return { raw: y + "-" + m + "-" + d, iso: y + "-" + m + "-" + d, ambiguous: false };
  }

  const text = String(raw).trim();
  if (!text) return { raw: "", iso: "", ambiguous: false };

  // ISO YYYY-MM-DD or YYYY/MM/DD
  const isoMatch = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return {
        raw: text,
        iso: String(y) + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"),
        ambiguous: false,
      };
    }
  }

  // DD/MM/YYYY or DD-MM-YYYY (Egyptian standard) vs MM/DD/YYYY
  const dmyMatch = text.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const p1 = Number(dmyMatch[1]);
    const p2 = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (p1 > 12 && p2 >= 1 && p2 <= 12) {
      return {
        raw: text,
        iso: String(y) + "-" + String(p2).padStart(2, "0") + "-" + String(p1).padStart(2, "0"),
        ambiguous: false,
      };
    }
    if (p2 > 12 && p1 >= 1 && p1 <= 12) {
      return {
        raw: text,
        iso: String(y) + "-" + String(p1).padStart(2, "0") + "-" + String(p2).padStart(2, "0"),
        ambiguous: false,
      };
    }
    if (p1 >= 1 && p1 <= 12 && p2 >= 1 && p2 <= 12) {
      // Egypt locale uses DD/MM/YYYY, flag as ambiguous only if p1 !== p2.
      return {
        raw: text,
        iso: String(y) + "-" + String(p2).padStart(2, "0") + "-" + String(p1).padStart(2, "0"),
        ambiguous: p1 !== p2,
      };
    }
  }

  return { raw: text, iso: "", ambiguous: true };
}

function normalizePlayerNameKey_(name) {
  return String(name || "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .toLowerCase();
}

function inferGenderFromCategory_(categoryCode) {
  const code = String(categoryCode || "").trim().toUpperCase();
  if (code.indexOf("BS") === 0 || code === "MS") return "M";
  if (code.indexOf("GS") === 0 || code === "WS") return "F";
  return "";
}

/**
 * Extracts dynamic tournament columns starting at column K (index 10) in (points, position) pairs.
 */
function parseSourceTournamentHeaders_(headerRow1, headerRow2) {
  const headers = [];
  const row1 = headerRow1 || [];
  const row2 = headerRow2 || [];

  for (let col = 10; col < row1.length; col += 2) {
    const title = String(row1[col] || "").trim() || "Tournament_" + (col + 1);
    const subPoints = String(row2[col] || "").trim();
    const subPos = String(row2[col + 1] || "").trim();
    headers.push({
      key: "event_" + (col - 9),
      name: title,
      pointsCol: col,
      positionCol: col + 1,
      pointsSubheader: subPoints,
      positionSubheader: subPos,
    });
  }
  return headers;
}

function parseSourceEvents_(headerRow1, headerRow2, dataRow) {
  const tournamentHeaders = parseSourceTournamentHeaders_(headerRow1, headerRow2);
  const tournaments = tournamentHeaders.map(function(h) {
    const rawPos = String(dataRow[h.positionCol] || "").trim();
    return {
      key: h.key,
      name: h.name,
      points: normalizeNumber_(dataRow[h.pointsCol]),
      position: normalizeNumber_(dataRow[h.positionCol]),
      positionRaw: rawPos,
    };
  });

  // Backward-compatible named events for columns K..R
  const events = {
    alexandria: {
      points: normalizeNumber_(dataRow[10]),
      position: normalizeNumber_(dataRow[11]),
    },
    elGezira: {
      points: normalizeNumber_(dataRow[12]),
      position: normalizeNumber_(dataRow[13]),
    },
    elZohour: {
      points: normalizeNumber_(dataRow[14]),
      position: normalizeNumber_(dataRow[15]),
    },
    egyptCup: {
      points: normalizeNumber_(dataRow[16]),
      position: normalizeNumber_(dataRow[17]),
    },
  };

  return { events: events, tournaments: tournaments };
}

function parseRankingSheetValues_(values) {
  if (!values || values.length < 3) {
    return {
      records: [],
      skippedRows: [],
      tournamentHeaders: [],
      totalSheetRows: values ? values.length : 0,
    };
  }

  const headerRow1 = values[0] || [];
  const headerRow2 = values[1] || [];
  const tournamentHeaders = parseSourceTournamentHeaders_(headerRow1, headerRow2);
  const records = [];
  const skippedRows = [];

  for (let i = 2; i < values.length; i++) {
    const row = values[i];
    const sourceRow = i + 1;
    const playerName = String(row[2] || "").trim();
    const playerCode = String(row[3] || "").trim();
    const isCompletelyBlank = row.every(function(cell) {
      return String(cell || "").trim() === "";
    });

    if (isCompletelyBlank) continue;

    if (!playerName || !playerCode) {
      skippedRows.push({
        sourceRow: sourceRow,
        category: String(row[1] || "").trim(),
        playerName: playerName,
        playerCode: playerCode,
        reason: !playerCode ? "BLANK_PLAYER_CODE" : "BLANK_PLAYER_NAME",
      });
      continue;
    }

    const birth = normalizeBirthDate_(row[5]);
    const parsedEvents = parseSourceEvents_(headerRow1, headerRow2, row);
    const officialAvg = normalizeNumber_(row[7]);
    const visibleSum = parsedEvents.tournaments.reduce(function(sum, ev) {
      return sum + (ev.points !== null ? ev.points : 0);
    }, 0);
    const visibleCount = parsedEvents.tournaments.filter(function(ev) {
      return ev.points !== null;
    }).length;
    let unlistedOfficialPoints = 0;
    if (officialAvg !== null && visibleCount <= 4) {
      const impliedSum = Math.round(officialAvg * 4 * 100) / 100;
      const diff = Math.round((impliedSum - visibleSum) * 100) / 100;
      if (diff > 0.05) {
        unlistedOfficialPoints = diff;
      }
    }

    records.push({
      sourceRow: sourceRow,
      rank: normalizeNumber_(row[0]),
      category: String(row[1] || "").trim(),
      playerName: playerName,
      playerCode: playerCode,
      club: String(row[4] || "").trim(),
      birthDate: birth.raw,
      birthDateRaw: birth.raw,
      birthDateNormalized: birth.iso,
      birthDateAmbiguous: birth.ambiguous,
      gender: inferGenderFromCategory_(row[1]),
      totalPoints: normalizeNumber_(row[6]),
      averagePoints: officialAvg,
      conductPoints: normalizeNumber_(row[8]),
      tournamentCount: normalizeNumber_(row[9]),
      unlistedOfficialPoints: unlistedOfficialPoints,
      events: parsedEvents.events,
      tournaments: parsedEvents.tournaments,
    });
  }

  return {
    records: records,
    skippedRows: skippedRows,
    tournamentHeaders: tournamentHeaders,
    totalSheetRows: values.length,
  };
}

function getRankingSourceBundle() {
  const sheet = getRankingSourceSheet_();
  if (!sheet) {
    throw new Error("Source sheet Sheet1 was not found.");
  }
  const values = sheet.getDataRange().getDisplayValues();
  return parseRankingSheetValues_(values);
}

function getRankingRecords() {
  return getRankingSourceBundle().records;
}

/**
 * Diagnostic report for the source data.
 */
function inspectRankingDetails() {
  const bundle = getRankingSourceBundle();
  const records = bundle.records;
  const categories = {};
  const playerCodes = {};
  const duplicateCodes = [];

  records.forEach(function(player) {
    categories[player.category] = (categories[player.category] || 0) + 1;
    playerCodes[player.playerCode] = (playerCodes[player.playerCode] || 0) + 1;
  });

  Object.keys(playerCodes).forEach(function(code) {
    if (playerCodes[code] > 1) {
      duplicateCodes.push(code);
    }
  });

  const report = {
    totalSheetRows: bundle.totalSheetRows,
    totalRecords: records.length,
    skippedRowsCount: bundle.skippedRows.length,
    uniquePlayers: Object.keys(playerCodes).length,
    duplicatePlayerCodesCount: duplicateCodes.length,
    duplicatePlayerCodes: duplicateCodes,
    categories: categories,
    tournamentHeaders: bundle.tournamentHeaders,
    sampleRecords: records.slice(0, 5),
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

function testRankingAdapter() {
  try {
    const records = getRankingRecords();
    console.log("TOTAL RECORDS: " + records.length);
    console.log("SAMPLE: " + JSON.stringify(records.slice(0, 5), null, 2));

    const categories = {};
    records.forEach(function(player) {
      categories[player.category] = (categories[player.category] || 0) + 1;
    });
    console.log("CATEGORIES: " + JSON.stringify(categories));
    return { ok: true, totalRecords: records.length, categories: categories };
  } catch (error) {
    console.error(error.stack || error.message);
    throw error;
  }
}

/**
 * Classifies repeated player codes from source records without modifying or deleting any data.
 * Accepts optional preloaded records array so unit tests can run deterministically without Sheet I/O.
 */
function classifyDuplicatePlayerRecords(recordsInput) {
  const records = recordsInput || getRankingRecords();
  const groups = {};

  records.forEach(function(rec) {
    const code = String(rec.playerCode || "").trim();
    if (!code) return;
    if (!groups[code]) groups[code] = [];
    groups[code].push({
      sourceRow: rec.sourceRow || null,
      rank: rec.rank,
      category: String(rec.category || "").trim(),
      name: String(rec.playerName || "").trim(),
      normalizedName: normalizePlayerNameKey_(rec.playerName),
      club: String(rec.club || "").trim(),
      birthDate: String(rec.birthDateNormalized || rec.birthDate || "").trim(),
      gender: rec.gender || inferGenderFromCategory_(rec.category),
      points: rec.totalPoints,
    });
  });

  const duplicates = Object.keys(groups)
    .filter(function(code) {
      return groups[code].length > 1;
    })
    .map(function(code) {
      const group = groups[code];
      const categories = [];
      const uniqueNames = [];
      const uniqueBirthDates = [];
      const uniqueGenders = [];
      const categoryCounts = {};

      group.forEach(function(item) {
        if (categories.indexOf(item.category) === -1) categories.push(item.category);
        categoryCounts[item.category] = (categoryCounts[item.category] || 0) + 1;
        if (item.normalizedName && uniqueNames.indexOf(item.normalizedName) === -1) {
          uniqueNames.push(item.normalizedName);
        }
        if (item.birthDate && uniqueBirthDates.indexOf(item.birthDate) === -1) {
          uniqueBirthDates.push(item.birthDate);
        }
        if (item.gender && uniqueGenders.indexOf(item.gender) === -1) {
          uniqueGenders.push(item.gender);
        }
      });

      const hasSameCategoryRepeat = Object.keys(categoryCounts).some(function(cat) {
        return categoryCounts[cat] > 1;
      });

      const conflictReasons = [];
      if (uniqueNames.length > 1) conflictReasons.push("CONFLICTING_PLAYER_NAME");
      if (uniqueBirthDates.length > 1) conflictReasons.push("CONFLICTING_BIRTH_DATE");
      if (uniqueGenders.length > 1) conflictReasons.push("CONFLICTING_GENDER_CATEGORY");

      let duplicateType;
      if (conflictReasons.length > 0) {
        duplicateType = APP.DUPLICATE_TYPES.POSSIBLE_DATA_ERROR;
      } else if (hasSameCategoryRepeat) {
        duplicateType = APP.DUPLICATE_TYPES.SAME_CATEGORY;
      } else {
        duplicateType = APP.DUPLICATE_TYPES.CROSS_CATEGORY;
      }

      return {
        code: code,
        occurrences: group.length,
        categories: categories,
        duplicateType: duplicateType,
        conflictReasons: conflictReasons,
        records: group,
      };
    });

  const sameCategory = duplicates.filter(function(d) {
    return d.duplicateType === APP.DUPLICATE_TYPES.SAME_CATEGORY;
  });
  const crossCategory = duplicates.filter(function(d) {
    return d.duplicateType === APP.DUPLICATE_TYPES.CROSS_CATEGORY;
  });
  const possibleErrors = duplicates.filter(function(d) {
    return d.duplicateType === APP.DUPLICATE_TYPES.POSSIBLE_DATA_ERROR;
  });

  return {
    uniqueCodes: Object.keys(groups).length,
    totalRecordsWithCodes: records.filter(function(r) {
      return Boolean(String(r.playerCode || "").trim());
    }).length,
    duplicateCodesCount: duplicates.length,
    extraOccurrences: duplicates.reduce(function(sum, item) {
      return sum + item.occurrences - 1;
    }, 0),
    sameCategoryDuplicates: sameCategory.length,
    crossCategoryDuplicates: crossCategory.length,
    possibleDataErrorDuplicates: possibleErrors.length,
    sameCategoryItems: sameCategory,
    possibleDataErrorItems: possibleErrors,
    duplicateSamples: duplicates.slice(0, 25),
    allDuplicates: duplicates,
  };
}

function analyzeDuplicatePlayerCodes() {
  const bundle = getRankingSourceBundle();
  const classification = classifyDuplicatePlayerRecords(bundle.records);

  const report = {
    uniqueCodes: classification.uniqueCodes,
    totalRecords: bundle.records.length,
    duplicateCodesCount: classification.duplicateCodesCount,
    extraOccurrences: classification.extraOccurrences,
    sameCategoryDuplicates: classification.sameCategoryDuplicates,
    crossCategoryDuplicates: classification.crossCategoryDuplicates,
    possibleDataErrorDuplicates: classification.possibleDataErrorDuplicates,
    blankCodes: bundle.skippedRows.filter(function(r) {
      return r.reason === "BLANK_PLAYER_CODE";
    }).length,
    sameCategoryItems: classification.sameCategoryItems,
    possibleDataErrorItems: classification.possibleDataErrorItems,
    duplicateSamples: classification.duplicateSamples,
  };

  console.log(JSON.stringify(report, null, 2));
  return report;
}

const SourceDataService = Object.freeze({
  getRankingSourceBundle: getRankingSourceBundle,
  getRankingRecords: getRankingRecords,
  parseRankingSheetValues: parseRankingSheetValues_,
  classifyDuplicatePlayerRecords: classifyDuplicatePlayerRecords,
  inspectRankingDetails: inspectRankingDetails,
  analyzeDuplicatePlayerCodes: analyzeDuplicatePlayerCodes,
  testRankingAdapter: testRankingAdapter,
  normalizeNumber: normalizeNumber_,
  normalizeBirthDate: normalizeBirthDate_,
});
