/**
 * Tournament Data Source Adapters & Tournament Management Service.
 * - TournamentSoftwareAdapter: Public URL parsing and compliant UrlFetchApp fetching (never bypasses auth/CAPTCHA).
 * - SquoreAdapter: Public Squore live feed adapter.
 * - ManualResultsAdapter: Idempotent CSV / JSON / manual results importer with audit logging.
 * - TournamentService: CRUD and synchronization orchestration.
 */

const TournamentSoftwareAdapter = {
  FEDERATION_ORG_ID: "9f8aaac7-8a9d-4511-83ec-a38b95fc2e2e",
  BASE_URL: "https://www.tournamentsoftware.com",

  parseTournamentUrl: function (url) {
    const raw = String(url || "").trim();
    const guidMatch =
      raw.match(/\/tournament\/([0-9a-fA-F-]{36})/i) ||
      raw.match(/[?&]id=([0-9a-fA-F-]{36})/i);
    const drawMatch =
      raw.match(/\/draw\/(\d+)/i) || raw.match(/[?&]draw=(\d+)/i);
    const dateMatch = raw.match(/\/matches\/(\d{8})/i);

    if (!guidMatch) {
      return {
        ok: false,
        error:
          "Invalid TournamentSoftware URL: expected /tournament/{GUID} or ?id={GUID}",
        sourceUrl: raw,
      };
    }

    const guid = guidMatch[1].toUpperCase();
    return {
      ok: true,
      tournamentGuid: guid,
      tournamentId: "TS_" + guid.replace(/-/g, "_"),
      drawId: drawMatch ? drawMatch[1] : null,
      matchDate: dateMatch ? dateMatch[1] : null,
      baseUrl: this.BASE_URL + "/sport/tournament.aspx?id=" + guid,
      drawsUrl: this.BASE_URL + "/sport/draws.aspx?id=" + guid,
      drawUrlForId: function (drawId) {
        return (
          "https://www.tournamentsoftware.com/sport/draw.aspx?id=" +
          guid +
          "&draw=" +
          drawId
        );
      },
      matchesUrlForDate: function (yyyymmdd) {
        return (
          "https://www.tournamentsoftware.com/sport/matches.aspx?id=" +
          guid +
          "&d=" +
          yyyymmdd
        );
      },
    };
  },

  /**
   * Normalizes a date value (YYYY-MM-DD, Date, or Google Sheets UTC ISO timestamp like "2026-12-14T22:00:00.000Z")
   * into an exact YYYY-MM-DD date in Africa/Cairo timezone (avoiding off-by-1-day UTC truncation).
   */
  normalizeCairoDateYmd: function (value) {
    if (!value) return "";
    if (!(value instanceof Date)) {
      const str = String(value).trim();
      if (!str) return "";
      if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    }
    const d = value instanceof Date ? value : new Date(value);
    if (isNaN(d.getTime())) return "";
    try {
      if (typeof Utilities !== "undefined" && Utilities.formatDate) {
        return Utilities.formatDate(d, APP.TIME_ZONE || "Africa/Cairo", "yyyy-MM-dd");
      }
    } catch (err) {
      // Fallback below
    }
    // Africa/Cairo is UTC+2 (no DST since 2023+ winter; Intl handles DST automatically when available)
    try {
      if (typeof Intl !== "undefined" && Intl.DateTimeFormat) {
        return new Intl.DateTimeFormat("en-CA", {
          timeZone: (typeof APP !== "undefined" && APP.TIME_ZONE) || "Africa/Cairo",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(d);
      }
    } catch (intlErr) {
      // Fallback
    }
    const shifted = new Date(d.getTime() + 2 * 3600000);
    return shifted.toISOString().slice(0, 10);
  },

  /**
   * Matches a browser page title against registered Tournaments using normalized
   * Arabic/English club tokens while excluding Masters events from regular club events.
   */
  matchTournamentByTitle: function (title, tournamentsList) {
    const rawTitle = String(title || "").trim();
    if (!rawTitle) return null;
    const isMastersPage = /\bmasters\b|ماسترز|ماستر/i.test(rawTitle);
    const normTitle = normalizePlayerNameKey_(rawTitle);
    const lowerTitle = rawTitle.toLowerCase();
    const list = tournamentsList || [];

    const tokenGroups = [
      ["معادي", "maadi"],
      ["سبورتنج", "sporting"],
      ["صيد", "seid", "said"],
      ["جزيره", "gezira"],
      ["زهور", "zohour"],
      ["اسكندريه", "alexandria"],
      ["كاس مصر", "egypt cup"],
      ["كلوب 1", "نيو جيزه", "new giza", "club 1", "club one"],
    ];

    // 1. Direct normalized tournament name inclusion (supports any custom Admin-added tournament)
    for (let i = 0; i < list.length; i++) {
      const t = list[i];
      const tName = String(t.name || "").trim();
      if (!tName) continue;
      const isMastersRec = /\bmasters\b|ماسترز|ماستر/i.test(tName);
      if (isMastersPage !== isMastersRec) continue;
      const cleanName = normalizePlayerNameKey_(tName).replace(/\b26-27\b|\b25-26\b/g, "").trim();
      if (cleanName && normTitle.indexOf(cleanName) !== -1) {
        return t;
      }
    }

    // 2. Canonical token-group matching (handles ى/ي, ة/ه, and Arabic/English variants)
    for (let g = 0; g < tokenGroups.length; g++) {
      const tokens = tokenGroups[g];
      const titleHasToken = tokens.some(function (tok) {
        return normTitle.indexOf(tok) !== -1 || lowerTitle.indexOf(tok) !== -1;
      });
      if (!titleHasToken) continue;

      const matches = list.filter(function (t) {
        const tName = String(t.name || "");
        const isMastersRec = /\bmasters\b|ماسترز|ماستر/i.test(tName);
        if (isMastersPage !== isMastersRec) return false;
        const normRec = normalizePlayerNameKey_(tName);
        const lowerRec = tName.toLowerCase();
        return tokens.some(function (tok) {
          return normRec.indexOf(tok) !== -1 || lowerRec.indexOf(tok) !== -1;
        });
      });
      if (matches.length === 1) return matches[0];
    }

    return null;
  },

  /**
   * Resolves a Tournaments database record strictly from a TournamentSoftware URL GUID
   * or normalized page title. Auto-saves a discovered source_url when blank.
   * Returns null instead of falling back to the active tournament so results never mix.
   */
  resolveTournamentByUrl: function (url, title, options) {
    const opts = options || {};
    const parsed = this.parseTournamentUrl(url);
    const all = Array.isArray(opts.tournaments)
      ? opts.tournaments
      : TournamentService.list({});

    if (parsed && parsed.ok) {
      const guidLower = parsed.tournamentGuid.toLowerCase();
      const guidHit = all.find(function (t) {
        if (String(t.tournament_id) === String(parsed.tournamentId)) return true;
        return String(t.source_url || "").toLowerCase().indexOf(guidLower) !== -1;
      });
      if (guidHit) return guidHit;
    }

    const titleHit = this.matchTournamentByTitle(title, all);
    if (titleHit) {
      if (
        opts.persistSourceUrl !== false &&
        parsed &&
        parsed.ok &&
        !String(titleHit.source_url || "").trim()
      ) {
        const updated = Object.assign({}, titleHit, {
          source_url: parsed.baseUrl,
          source_type: titleHit.source_type || "TOURNAMENT_SOFTWARE",
        });
        Database.upsertBatch(APP.SHEETS.TOURNAMENTS, [updated], "tournament_id");
        auditLog_(
          "browser_bridge",
          "LINK_TOURNAMENT_URL",
          "Tournaments",
          titleHit.tournament_id,
          parsed.baseUrl
        );
        return updated;
      }
      return titleHit;
    }

    return null;
  },

  /**
   * Fetches a public TournamentSoftware page via UrlFetchApp with standard cookie-consent preference.
   * Strictly halts on any CAPTCHA, Turnstile, or HTTP 403/429/503 restriction (never bypasses anti-bot gates).
   */
  fetchPublicPage: function (url) {
    const fetchedAt = new Date().toISOString();
    try {
      const response = UrlFetchApp.fetch(url, {
        method: "get",
        muteHttpExceptions: true,
        followRedirects: true,
        headers: {
          "User-Agent": "ESLI-RankingBot/1.0 (Google Apps Script; read-only public pages)",
          "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
        },
      });
      const status = response.getResponseCode();
      const html = response.getContentText() || "";
      const titleM = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const diagnostics = {
        statusCode: status,
        htmlLength: html.length,
        pageTitle: titleM ? titleM[1].replace(/\s+/g, " ").trim().slice(0, 160) : "",
        hasCookieWallMarker: /cookiewall/i.test(html),
        hasDrawLinks: /draw\.aspx|\/draw\/\d+/i.test(html),
        hasTournamentLinks: /tournament\.aspx\?id=|\/tournament\/[0-9a-f-]{36}/i.test(html),
        snippet: html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 300),
      };

      if (status === 403 || status === 429 || status === 503) {
        return {
          ok: false,
          blocked: true,
          statusCode: status,
          sourceUrl: url,
          fetchedAt: fetchedAt,
          diagnostics: diagnostics,
          reason:
            "Source returned HTTP " +
            status +
            " (access restricted or rate-limited). Use browser bridge or CSV/paste import.",
        };
      }

      if (/captcha|cf-turnstile|recaptcha|verify you are human/i.test(html)) {
        return {
          ok: false,
          blocked: true,
          statusCode: status,
          sourceUrl: url,
          fetchedAt: fetchedAt,
          diagnostics: diagnostics,
          reason:
            "TournamentSoftware returned a CAPTCHA / anti-bot challenge. Automatic fetching halted per policy; use browser bridge or CSV/paste import.",
        };
      }

      // A real consent wall has the marker AND none of the real page content (tournament/draw links).
      if (
        diagnostics.hasCookieWallMarker &&
        !diagnostics.hasDrawLinks &&
        !diagnostics.hasTournamentLinks
      ) {
        return {
          ok: false,
          blocked: true,
          statusCode: status,
          sourceUrl: url,
          fetchedAt: fetchedAt,
          diagnostics: diagnostics,
          reason:
            "TournamentSoftware returned its cookie-consent page to the server. Automatic fetching halted (consent must be given in a browser). Use the Browser Bridge or paste import.",
        };
      }

      return {
        ok: status >= 200 && status < 300,
        blocked: false,
        statusCode: status,
        html: html,
        sourceUrl: url,
        fetchedAt: fetchedAt,
      };
    } catch (err) {
      return {
        ok: false,
        blocked: false,
        statusCode: 0,
        sourceUrl: url,
        fetchedAt: fetchedAt,
        reason: err.message,
      };
    }
  },

  /**
   * Discovers public Egyptian Squash Federation tournaments from the official org feed.
   */
  discoverFederationTournaments: function () {
    const orgUrl = this.BASE_URL + "/find.aspx?a=7&q=" + this.FEDERATION_ORG_ID;
    const fetchRes = this.fetchPublicPage(orgUrl);
    if (!fetchRes.ok) {
      return {
        ok: false,
        blocked: fetchRes.blocked,
        sourceUrl: orgUrl,
        error: fetchRes.reason,
        diagnostics: fetchRes.diagnostics,
      };
    }
    const html = fetchRes.html || "";
    const regex =
      /(?:sport\/tournament\.aspx\?id=|\/tournament\/)([0-9a-fA-F-]{36})/gi;
    const seen = {};
    const ids = [];
    let match;
    while ((match = regex.exec(html)) !== null) {
      const guid = match[1].toUpperCase();
      if (!seen[guid]) {
        seen[guid] = true;
        ids.push({
          tournamentGuid: guid,
          tournamentId: "TS_" + guid.replace(/-/g, "_"),
          url: this.BASE_URL + "/tournament/" + guid,
        });
      }
    }
    return { ok: true, sourceUrl: orgUrl, count: ids.length, tournaments: ids };
  },

  /**
   * Parses public draw links from a TournamentSoftware /draws HTML page.
   */
  parseDrawsListHtml: function (html, baseUrl) {
    const draws = [];
    const text = String(html || "");
    const regex =
      /href="([^"]*(?:\/draw\/(\d+)|draw\.aspx[^"]*?[?&]draw=(\d+))[^"]*)"[^>]*>([^<]+)<\/a>/gi;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const drawId = match[2] || match[3];
      const title = match[4].replace(/\s+/g, " ").trim();
      if (
        drawId &&
        !draws.some(function (d) {
          return d.drawId === drawId;
        })
      ) {
        const rawHref = match[1].replace(/&amp;/g, "&");
        const resolvedUrl = /^https?:\/\//i.test(rawHref)
          ? rawHref
          : rawHref.charAt(0) === "/"
            ? this.BASE_URL + rawHref
            : this.BASE_URL + "/sport/" + rawHref;
        draws.push({
          drawId: drawId,
          name: title,
          url: resolvedUrl,
        });
      }
    }
    return draws;
  },

  /**
   * Maps TournamentSoftware category header (e.g. "BS U11 - Qualification", "GS U13", "MS")
   * to { categoryId, isQualification }.
   */
  parseCategoryHeaderLine_: function(line) {
    const raw = String(line || "").trim();
    const m = raw.match(/^(BS\s+U(?:11|13|15|17|19|23)|GS\s+U(?:11|13|15|17|19|23)|MS|WS)(?:\s*-\s*(.+))?$/i);
    if (!m) return null;
    const code = m[1].toUpperCase().replace(/\s+/g, "_");
    const suffix = String(m[2] || "").trim();
    return {
      categoryId: code,
      isQualification: /qualif|prelim/i.test(suffix),
      raw: raw,
    };
  },

  /**
   * Maps TournamentSoftware round line strictly distinguishing PRELIM_R32 from MD_R32.
   */
  parseRoundHeaderLine_: function(line, isQualification) {
    const raw = String(line || "").trim();
    if (!raw) return "";
    const low = raw.toLowerCase();
    const qual = Boolean(isQualification) || /qualif|prelim/.test(low);

    if (/256/.test(low)) return "R256";
    if (/128/.test(low)) return "R128";
    if (/64/.test(low)) return "R64";
    if (/32/.test(low)) return qual ? "PRELIM_R32" : "MD_R32";
    if (/16/.test(low)) return "R16";
    if (/quarter|round of 8|\bqf\b/.test(low)) return "QF";
    if (/3rd|third|3\/4/.test(low)) return "THIRD_PLACE";
    if (/semi|\bsf\b/.test(low)) return "SF";
    if (/^final$|\bfinal\b/.test(low) && !/semi|quarter/.test(low)) return "FINAL";
    return "";
  },

  /**
   * Extracts clean player name from TournamentSoftware line: "فراس محمد جاد - الزهور [1]" -> "فراس محمد جاد".
   */
  extractPlayerNameFromTsLine_: function(line) {
    const cleaned = String(line || "")
      .replace(/\[[^\]]*\]/g, "")
      .trim();
    const dashIdx = cleaned.indexOf(" - ");
    return dashIdx !== -1 ? cleaned.slice(0, dashIdx).trim() : cleaned;
  },

  /**
   * Parses matches from TournamentSoftware Matches page innerText (captured via Browser Bridge or paste),
   * OR pipe-separated manual lines ("BS_U11 | PRELIM_R32 | Winner | Loser | 3-1").
   */
  parsePastedMatches: function(rawText, options) {
    options = options || {};
    const text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!text) return [];

    const normalizedText = /<(?:div|tr|li|p|td|th|span|br)\b/i.test(text)
      ? text
          .replace(/<(script|style|svg|noscript|nav|header|footer)[\s\S]*?<\/\1>/gi, " ")
          .replace(/<!--[\s\S]*?-->/g, " ")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<\/(?:tr|div|li|p|h[1-6]|section|article)>/gi, "\n")
          .replace(/<\/(?:td|th)>/gi, " ")
          .replace(/<[^>]+>/g, " ")
          .replace(/&nbsp;/gi, " ")
          .replace(/&amp;/gi, "&")
          .replace(/&#39;|&apos;/gi, "'")
          .replace(/&quot;/gi, '"')
      : text;

    const lines = normalizedText
      .split("\n")
      .map(function(l) {
        return l.replace(/[ \t]+/g, " ").trim();
      })
      .filter(Boolean);

    const parsed = [];
    const self = this;

    // Pass 1: Official TournamentSoftware Matches block parser
    for (let i = 0; i < lines.length; i++) {
      const catInfo = self.parseCategoryHeaderLine_(lines[i]);
      if (!catInfo) continue;

      const roundLine = lines[i + 1] || "";
      const roundCode = self.parseRoundHeaderLine_(roundLine, catInfo.isQualification);
      if (!roundCode) continue;

      let j = i + 2;
      const playersInBlock = [];
      let winnerIdx = -1;
      let matchStatus = APP.MATCH_STATUSES.COMPLETED;
      const scores = [];

      while (j < lines.length) {
        const cur = lines[j];
        if (cur === "H2H") {
          j++;
          break;
        }
        if (self.parseCategoryHeaderLine_(cur) || /^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(cur)) {
          break;
        }
        if (cur === "W") {
          if (playersInBlock.length === 1) winnerIdx = 0;
          else if (playersInBlock.length >= 2) winnerIdx = 1;
        } else if (/^retired$|^ret\.?$/i.test(cur)) {
          matchStatus = APP.MATCH_STATUSES.RETIRED;
        } else if (/^walkover$|^w\.?o\.?$/i.test(cur)) {
          matchStatus = APP.MATCH_STATUSES.WALKOVER;
        } else if (/^withdrawn$|^wd$/i.test(cur)) {
          matchStatus = APP.MATCH_STATUSES.WITHDRAWN;
        } else if (/^\d{1,2}(?:[\s-]+\d{1,2})*$/.test(cur)) {
          cur.split(/[\s-]+/).forEach(function(numTok) {
            if (numTok) scores.push(numTok);
          });
        } else if (playersInBlock.length < 2 && cur.length >= 3) {
          playersInBlock.push(self.extractPlayerNameFromTsLine_(cur));
        }
        j++;
      }

      if (playersInBlock.length === 2 && winnerIdx !== -1) {
        const loserIdx = winnerIdx === 0 ? 1 : 0;
        const formattedScore = [];
        for (let s = 0; s + 1 < scores.length; s += 2) {
          formattedScore.push(scores[s] + "-" + scores[s + 1]);
        }
        parsed.push({
          categoryHint: catInfo.categoryId,
          roundHint: roundCode,
          winnerNameOrCode: playersInBlock[winnerIdx],
          loserNameOrCode: playersInBlock[loserIdx],
          matchStatus: matchStatus,
          score: formattedScore.join(" "),
          rawLine:
            catInfo.categoryId +
            " | " +
            roundCode +
            " | " +
            playersInBlock[winnerIdx] +
            " def. " +
            playersInBlock[loserIdx],
        });
      }

      i = j - 1;
    }

    if (parsed.length > 0) return parsed;

    // Pass 2: Fallback for manual pipe-separated or "A def. B"
    const validCatRe = /^(?:BS|GS)[\s_]?U(?:11|13|15|17|19|23)$|^(?:MS|WS)$/i;
    const validRoundRe = /^(?:R256|R128|R64|PRELIM_R32|MD_R32|R32|R16|QF|SF|FINAL|THIRD_PLACE|FIRST|SECOND|THIRD|FOURTH|Q\d+)$/i;
    const htmlArtifactRe = /<|>|data-val|placeholder=|class=|autocomplete=|regexpattern=/i;

    for (let k = 0; k < lines.length; k++) {
      const line = lines[k];
      if (!line || htmlArtifactRe.test(line)) continue;

      if (line.indexOf("|") !== -1) {
        const parts = line.split("|").map(function(p) { return p.trim(); });
        if (parts.length >= 4 && validCatRe.test(parts[0]) && validRoundRe.test(parts[1])) {
          parsed.push({
            categoryHint: parts[0],
            roundHint: parts[1],
            winnerNameOrCode: parts[2],
            loserNameOrCode: parts[3],
            matchStatus: APP.MATCH_STATUSES.COMPLETED,
            score: parts[4] || "",
            rawLine: line,
          });
          continue;
        }
      }

      const defMatch = line.match(/^(.+?)\s+(?:def\.?|bt\.?|beats|فاز على)\s+(.+?)(?:\s+(\d{1,2}-\d{1,2}.*|w\.?o\.?|ret\.?))?$/i);
      if (defMatch) {
        parsed.push({
          categoryHint: options.categoryId || "",
          roundHint: options.roundCode || "",
          winnerNameOrCode: defMatch[1].trim(),
          loserNameOrCode: defMatch[2].trim(),
          matchStatus: APP.MATCH_STATUSES.COMPLETED,
          score: (defMatch[3] || "").trim(),
          rawLine: line,
        });
      }
    }

    return parsed;
  },

  /**
   * Produces a space-free normalized Arabic/Latin key to match compound name variants
   * such as "عبداللة" vs "عبد الله", "عزالدين" vs "عز الدين", and "عبدالرؤف" vs "عبد الرؤوف".
   */
  compactArabicKey_: function(name) {
    return normalizePlayerNameKey_(
      String(name || "")
        .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
        .replace(/ؤ/g, "و")
        .replace(/ئ/g, "ي")
    )
      .replace(/وو+/g, "و")
      .replace(/\s+/g, "");
  },

  /**
   * Matches parsed TournamentSoftware matches against the official Players table and records
   * winner advancement (next round) & loser elimination (current round) in TournamentPlayerProgress,
   * preserving the highest stage reached across multiple rounds/days.
   */
  importPastedMatches: function(params) {
    params = params || {};
    const tournamentId = String(params.tournamentId || LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID).trim();
    const categoryId = String(params.categoryId || "BS_U11").trim().toUpperCase().replace(/\s+/g, "_");
    const roundCode = String(params.roundCode || "MD_R32").trim().toUpperCase();
    const tournamentClass = String(params.tournamentClassOverride || "CLUB_TIER_2").trim().toUpperCase();
    // params.matches: مباريات مُحلَّلة مسبقاً (الاستيراد التزايدي) — يتخطى إعادة التحليل.
    const matches = params.matches || this.parsePastedMatches(params.rawText, {
      categoryId: categoryId,
      roundCode: roundCode,
    });

    const players = Database.records(APP.SHEETS.PLAYERS, { useCache: false });
    const byCode = {};
    const byName = {};
    const byCompactName = {};
    const self = this;
    players.forEach(function(p) {
      if (p.federation_player_code) byCode[String(p.federation_player_code).trim()] = p;
      const arKey = normalizePlayerNameKey_(p.full_name_ar);
      const enKey = normalizePlayerNameKey_(p.full_name_en);
      if (arKey) byName[arKey] = p;
      if (enKey) byName[enKey] = p;
      const arCompact = self.compactArabicKey_(p.full_name_ar);
      const enCompact = self.compactArabicKey_(p.full_name_en);
      if (arCompact) {
        if (!byCompactName[arCompact]) byCompactName[arCompact] = [];
        byCompactName[arCompact].push(p);
      }
      if (enCompact && enCompact !== arCompact) {
        if (!byCompactName[enCompact]) byCompactName[enCompact] = [];
        byCompactName[enCompact].push(p);
      }
    });

    const findPlayer = function(nameOrCode) {
      const clean = String(nameOrCode || "").replace(/\[[^\]]*\]/g, "").replace(/\(\d+\)/g, "").trim();
      if (!clean) return null;
      if (byCode[clean]) return byCode[clean];
      const key = normalizePlayerNameKey_(clean);
      if (byName[key]) return byName[key];
      const compactKey = self.compactArabicKey_(clean);
      if (compactKey && byCompactName[compactKey] && byCompactName[compactKey].length === 1) {
        return byCompactName[compactKey][0];
      }
      const hits = players.filter(function(p) {
        const pKey = normalizePlayerNameKey_(p.full_name_ar || p.full_name_en);
        return pKey && (pKey.indexOf(key) !== -1 || key.indexOf(pKey) !== -1);
      });
      return hits.length === 1 ? hits[0] : null;
    };

    // Load existing progress for this tournament so earlier-day imports never downgrade a player
    const existingRankByKey = {};
    try {
      Database.records(APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS, { useCache: false }).forEach(function(row) {
        if (String(row.tournament_id) !== tournamentId) return;
        const pCode = String(row.player_id || "").replace(/^PLR_/, "");
        const k = String(row.category_id) + "::" + pCode;
        existingRankByKey[k] = DrawProgressionEngine.roundRank_(row.last_completed_round);
      });
    } catch (err) {
      // Ignore if table is empty.
    }

    const bestByPlayerCat = {};
    const mergeProgress = function(entry) {
      const k = entry.category_id + "::" + entry.player_code;
      const newRank = DrawProgressionEngine.roundRank_(entry.round_code);
      const existingRank = existingRankByKey[k] || 0;
      if (newRank < existingRank) return;

      const cur = bestByPlayerCat[k];
      const curRank = cur ? DrawProgressionEngine.roundRank_(cur.round_code) : -1;
      if (!cur || newRank > curRank) {
        bestByPlayerCat[k] = entry;
      } else if (newRank === curRank && entry.player_status === "ELIMINATED") {
        bestByPlayerCat[k] = entry;
      }
    };

    const matched = [];
    const unmatched = [];

    matches.forEach(function(m) {
      const round = String(m.roundHint || roundCode).trim().toUpperCase();
      const cat = String(m.categoryHint || categoryId).trim().toUpperCase().replace(/\s+/g, "_");
      const nextRound = DrawProgressionEngine.NEXT_ROUND_ON_WIN[round] || round;
      const lossRound = DrawProgressionEngine.POINTS_ROUND_ON_LOSS[round] || round;
      const winnerAwarded = DrawProgressionEngine.guaranteedPointsRoundForActiveStage(nextRound);

      const winner = findPlayer(m.winnerNameOrCode);
      const loser = findPlayer(m.loserNameOrCode);

      if (winner) {
        mergeProgress({
          player_code: winner.federation_player_code,
          category_id: cat,
          round_code: winnerAwarded,
          player_status: round === "FINAL" || round === "THIRD_PLACE" ? "ELIMINATED" : "ACTIVE",
        });
        matched.push({
          role: "WINNER",
          category: cat,
          input: m.winnerNameOrCode,
          player: winner.full_name_ar,
          code: winner.federation_player_code,
          awardedRound: winnerAwarded,
        });
      } else {
        unmatched.push({ role: "WINNER", category: cat, input: m.winnerNameOrCode, rawLine: m.rawLine });
      }

      if (loser) {
        mergeProgress({
          player_code: loser.federation_player_code,
          category_id: cat,
          round_code: lossRound,
          player_status: "ELIMINATED",
        });
        matched.push({
          role: "LOSER",
          category: cat,
          input: m.loserNameOrCode,
          player: loser.full_name_ar,
          code: loser.federation_player_code,
          awardedRound: lossRound,
        });
      } else {
        unmatched.push({ role: "LOSER", category: cat, input: m.loserNameOrCode, rawLine: m.rawLine });
      }
    });

    const progressRows = Object.keys(bestByPlayerCat).map(function(k) {
      return bestByPlayerCat[k];
    });

    let importRes = { imported: 0, errors: [] };
    if (progressRows.length > 0 && !params.dryRun) {
      importRes = ManualResultsAdapter.importPlayerProgressRows({
        tournamentId: tournamentId,
        rows: progressRows,
        tournamentClassOverride: tournamentClass,
        actor: params.actor,
      });
    }

    return {
      ok: true,
      dryRun: Boolean(params.dryRun),
      matchesParsed: matches.length,
      uniquePlayerUpdates: progressRows.length,
      playersMatched: matched.length,
      playersUnmatched: unmatched.length,
      imported: importRes.imported,
      matchedSample: matched.slice(0, 20),
      unmatched: unmatched.slice(0, 20),
      errors: importRes.errors || [],
    };
  },
};

const SquoreAdapter = {
  DEFAULT_LIVE_URL:
    "https://squore.double-yellow.be/live?hideColumns=eventBigroundBig&after=2026-12-12&eventContains=%D8%A8%D8%B7%D9%88%D9%84%D8%A9&bgImageBig=1",

  fetchLivePage: function (url) {
    const targetUrl = String(url || this.DEFAULT_LIVE_URL).trim();
    const fetchedAt = new Date().toISOString();
    try {
      const response = UrlFetchApp.fetch(targetUrl, {
        method: "get",
        muteHttpExceptions: true,
        followRedirects: true,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
          "Accept-Language": "ar-EG,ar;q=0.9,en;q=0.8",
        },
      });
      const status = response.getResponseCode();
      const headers = response.getHeaders ? response.getHeaders() : {};
      const body = response.getContentText() || "";
      return {
        ok: status >= 200 && status < 300,
        statusCode: status,
        contentType: headers["Content-Type"] || headers["content-type"] || "",
        body: body,
        sourceUrl: targetUrl,
        fetchedAt: fetchedAt,
      };
    } catch (err) {
      return {
        ok: false,
        statusCode: 0,
        sourceUrl: targetUrl,
        fetchedAt: fetchedAt,
        reason: err.message,
      };
    }
  },

  stripHtml_: function (str) {
    return String(str || "")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/\s+/g, " ")
      .trim();
  },

  /**
   * Parses HTML table rows from Squore Live page (defensive, no invented APIs).
   */
  parseLiveTableHtml: function (html) {
    const text = String(html || "");
    const rows = [];
    const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let trMatch;
    while ((trMatch = trRegex.exec(text)) !== null) {
      const rowHtml = trMatch[1];
      const cells = [];
      const tdRegex = /<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi;
      let tdMatch;
      while ((tdMatch = tdRegex.exec(rowHtml)) !== null) {
        cells.push(this.stripHtml_(tdMatch[1]));
      }
      if (cells.length >= 2 && cells.some(Boolean)) {
        rows.push(cells);
      }
    }
    return rows;
  },

  /**
   * Builds Squore's public JSON endpoint URL from either a /live page URL or direct JSON URL.
   * Verified from live.ajax.js: /recent.matches.json.php?after={YYYYMMDD}-000001&_=0&v=1&eventContains=...
   */
  buildJsonFeedUrl: function (liveUrl) {
    const raw = String(liveUrl || this.DEFAULT_LIVE_URL).trim();
    if (/recent\.matches\.json\.php/i.test(raw)) return raw;

    const afterMatch = raw.match(/[?&]after=([^&]+)/i);
    const eventMatch = raw.match(/[?&]eventContains=([^&]+)/i);

    let afterParam = afterMatch ? decodeURIComponent(afterMatch[1]).replace(/-/g, "") : "";
    if (!afterParam) {
      const d = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
      afterParam =
        d.getFullYear() +
        String(d.getMonth() + 1).padStart(2, "0") +
        String(d.getDate()).padStart(2, "0");
    }
    if (!/-\d{6}$/.test(afterParam)) {
      afterParam += "-000001";
    }

    let url =
      "https://squore.double-yellow.be/recent.matches.json.php?after=" +
      encodeURIComponent(afterParam) +
      "&_=0&v=1";
    if (eventMatch && eventMatch[1]) {
      url += "&eventContains=" + eventMatch[1];
    }
    return url;
  },

  normalizeDivisionToCategoryId_: function (division) {
    const raw = String(division || "").trim().toUpperCase();
    if (!raw) return "";
    if (/\bMS\b|MEN/.test(raw) && !/U\d{2}/.test(raw)) return "MS";
    if (/\bWS\b|WOMEN/.test(raw) && !/U\d{2}/.test(raw)) return "WS";
    const ageMatch = raw.match(/U?(11|13|15|17|19|23)\b/);
    if (!ageMatch) return "";
    const age = "U" + ageMatch[1];
    if (/\bGS\b|\bG\d|GIRL|ناشئات|بنات|سيدات/.test(raw)) return "GS_" + age;
    if (/\bBS\b|\bB\d|BOY|ناشئين|اولاد|أولاد|رجال/.test(raw)) return "BS_" + age;
    return "";
  },

  normalizeRoundToCode_: function (roundStr) {
    const raw = String(roundStr || "").trim().toUpperCase();
    if (!raw) return "";
    if (/FINAL|نهائي/.test(raw) && !/SEMI|QUARTER|نصف|ربع/.test(raw)) return "FINAL";
    if (/3RD|THIRD|3\/4|المركز الثالث/.test(raw)) return "THIRD_PLACE";
    if (/SEMI|\bSF\b|نصف/.test(raw)) return "SF";
    if (/QUARTER|\bQF\b|\bR8\b|^8$|ربع|دور 8/.test(raw)) return "QF";
    if (/\bR16\b|^16$|دور 16/.test(raw)) return "R16";
    if (/32Q|Q32|PRELIM.*32|QUAL.*32|تمهيد/.test(raw)) return "PRELIM_R32";
    if (/\bMD_R32\b|\bR32\b|^32$|دور 32/.test(raw)) return "MD_R32";
    if (/\bR64\b|^64$|64/.test(raw)) return "R64";
    if (/\bR128\b|^128$|128/.test(raw)) return "R128";
    if (/\bR256\b|^256$|256/.test(raw)) return "R256";
    return "";
  },

  determineWinnerFromResult_: function (resultStr, statusStr) {
    const res = String(resultStr || "").trim();
    const st = String(statusStr || "").trim().toUpperCase();
    // Match best-of-5 (3-x) or best-of-3 (2-x when finished)
    const gamesMatch = res.match(/^(\d+)\s*-\s*(\d+)/);
    if (gamesMatch) {
      const a = Number(gamesMatch[1]);
      const b = Number(gamesMatch[2]);
      if (a >= 3 && a > b) return { completed: true, winner: "A" };
      if (b >= 3 && b > a) return { completed: true, winner: "B" };
      if (/FINISH|END|COMPLET|FINAL/.test(st) && a !== b) {
        return { completed: true, winner: a > b ? "A" : "B" };
      }
    }
    return { completed: false, winner: "" };
  },

  /**
   * Fetches live & recent matches directly from Squore's public recent.matches.json.php endpoint.
   */
  fetchRecentMatchesJson: function (liveUrl) {
    const jsonUrl = this.buildJsonFeedUrl(liveUrl);
    const res = this.fetchLivePage(jsonUrl);
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.statusCode,
        jsonUrl: jsonUrl,
        error: res.reason || "HTTP " + res.statusCode,
      };
    }

    let parsed;
    try {
      parsed = JSON.parse(res.body || "[]");
    } catch (err) {
      return {
        ok: false,
        statusCode: res.statusCode,
        jsonUrl: jsonUrl,
        error: "JSON parse failed: " + err.message,
        bodySnippet: (res.body || "").slice(0, 400),
      };
    }

    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object"
        ? Object.keys(parsed).map(function (k) {
            return parsed[k];
          })
        : [];

    const self = this;
    const matches = rawList
      .filter(function (item) {
        return item && typeof item === "object";
      })
      .map(function (item) {
        const playerA = item.A || (item.players && item.players.A) || "";
        const playerB = item.B || (item.players && item.players.B) || "";
        const eventName =
          typeof item.event === "string"
            ? item.event
            : (item.event && item.event.name) || "";
        const division =
          item.division || (item.event && item.event.division) || "";
        const round = item.round || (item.event && item.event.round) || "";
        const result = item.result || "";
        const status = item.status || item.state || "";
        const outcome = self.determineWinnerFromResult_(result, status);

        return {
          sourceMatchId: String(item.id || item.matchId || item.URL || (playerA + "_" + playerB + "_" + (item.date || ""))),
          date: item.date || (item.when && item.when.date) || "",
          time: item.time || (item.when && item.when.time) || "",
          event: eventName,
          division: division,
          categoryId: self.normalizeDivisionToCategoryId_(division || eventName),
          roundRaw: round,
          roundCode: self.normalizeRoundToCode_(round),
          court: item.court || "",
          playerA: String(playerA).trim(),
          playerB: String(playerB).trim(),
          result: String(result).trim(),
          status: String(status).trim(),
          isCompleted: outcome.completed,
          winnerSide: outcome.winner,
          winnerName: outcome.winner === "A" ? String(playerA).trim() : outcome.winner === "B" ? String(playerB).trim() : "",
          loserName: outcome.winner === "A" ? String(playerB).trim() : outcome.winner === "B" ? String(playerA).trim() : "",
        };
      });

    const completed = matches.filter(function (m) {
      return m.isCompleted;
    });

    return {
      ok: true,
      jsonUrl: jsonUrl,
      fetchedAt: res.fetchedAt,
      totalMatches: matches.length,
      completedMatches: completed.length,
      liveMatches: matches.length - completed.length,
      sampleMatches: matches.slice(0, 15),
      matches: matches,
      rawJsonKeys: parsed && typeof parsed === "object" ? Object.keys(parsed) : [],
      rawJsonPreview: (res.body || "").slice(0, 1800),
    };
  },

  /**
   * Syncs completed Squore Live matches into TournamentPlayerProgress and recalculates rankings.
   */
  syncLiveMatchesToTournament: function (params) {
    params = params || {};
    const tournamentId = String(
      params.tournamentId || LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID
    ).trim();
    const feed = this.fetchRecentMatchesJson(params.url || this.DEFAULT_LIVE_URL);
    if (!feed.ok) return feed;

    const completed = feed.matches.filter(function (m) {
      return m.isCompleted && m.winnerName && m.loserName;
    });

    if (completed.length === 0) {
      return {
        ok: true,
        jsonUrl: feed.jsonUrl,
        totalMatches: feed.totalMatches,
        completedMatches: 0,
        imported: 0,
        message: "No completed matches ready to score yet.",
        sampleMatches: feed.sampleMatches,
      };
    }

    const lines = completed
      .filter(function (m) {
        return m.categoryId && m.roundCode;
      })
      .map(function (m) {
        return [m.categoryId, m.roundCode, m.winnerName, m.loserName, m.result].join(" | ");
      });

    if (lines.length === 0) {
      return {
        ok: true,
        jsonUrl: feed.jsonUrl,
        totalMatches: feed.totalMatches,
        completedMatches: completed.length,
        imported: 0,
        message: "Completed matches found, but division/round labels need mapping. Inspect sampleMatches.",
        sampleMatches: completed.slice(0, 15),
      };
    }

    const tournament = TournamentService.getById(tournamentId);
    const importRes = TournamentSoftwareAdapter.importPastedMatches({
      tournamentId: tournamentId,
      tournamentClassOverride:
        params.tournamentClassOverride ||
        (tournament && tournament.tournament_class) ||
        "CLUB_TIER_2",
      rawText: lines.join("\n"),
      actor: params.actor || "squore_auto_sync",
      dryRun: Boolean(params.dryRun),
    });

    if (!params.dryRun && importRes.imported > 0) {
      importRes.snapshot = LiveRankingEngine.recalculateAndPublishSnapshot(tournamentId, "");
    }

    return Object.assign({}, importRes, {
      jsonUrl: feed.jsonUrl,
      totalMatchesInFeed: feed.totalMatches,
      completedMatchesInFeed: completed.length,
      mappedLines: lines.length,
    });
  },

  /**
   * Fetches and inspects the public Squore Live JSON feed directly.
   */
  inspectLiveFeed: function (url) {
    const jsonRes = this.fetchRecentMatchesJson(url);
    return {
      ok: jsonRes.ok,
      jsonUrl: jsonRes.jsonUrl,
      fetchedAt: jsonRes.fetchedAt,
      totalMatches: jsonRes.totalMatches || 0,
      completedMatches: jsonRes.completedMatches || 0,
      liveMatches: jsonRes.liveMatches || 0,
      rawJsonKeys: jsonRes.rawJsonKeys || [],
      rawJsonPreview: jsonRes.rawJsonPreview || "",
      sampleMatches: jsonRes.sampleMatches || [],
      error: jsonRes.error || "",
    };
  },
};

const ManualResultsAdapter = {
  /**
   * Parses CSV text (header row + data rows) into array of objects.
   */
  parseCsv: function (csvText) {
    const text = String(csvText || "")
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .trim();
    if (!text) return [];
    const lines = text.split("\n").filter(function (line) {
      return line.trim() !== "";
    });
    if (lines.length < 2) return [];

    const parseLine = function (line) {
      const cells = [];
      let current = "";
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
          if (ch === '"' && line[i + 1] === '"') {
            current += '"';
            i++;
          } else if (ch === '"') {
            inQuotes = false;
          } else {
            current += ch;
          }
        } else if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          cells.push(current.trim());
          current = "";
        } else {
          current += ch;
        }
      }
      cells.push(current.trim());
      return cells;
    };

    const headers = parseLine(lines[0]).map(function (h) {
      return h.trim().toLowerCase();
    });
    const rows = [];
    for (let r = 1; r < lines.length; r++) {
      const values = parseLine(lines[r]);
      const obj = {};
      headers.forEach(function (h, idx) {
        obj[h] = values[idx] !== undefined ? values[idx] : "";
      });
      rows.push(obj);
    }
    return rows;
  },

  /**
   * Idempotently imports player round progress or match results into TournamentPlayerProgress / Matches.
   * Supported row shapes:
   * 1) Player round advancement: { player_code, category_id, round_code, status }
   * 2) Match result: { source_match_id, category_id, round_code, player1_code, player2_code, winner_code, score, status }
   */
  importPlayerProgressRows: function (params) {
    params = params || {};
    const tournamentId = String(params.tournamentId || "").trim();
    if (!tournamentId) throw new Error("tournamentId is required.");

    const tournament = TournamentService.getById(tournamentId);
    if (!tournament) throw new Error("Tournament not found: " + tournamentId);

    const rows = Array.isArray(params.rows)
      ? params.rows
      : typeof params.csvText === "string"
        ? this.parseCsv(params.csvText)
        : [];
    const actor =
      params.actor || SecurityService.getCurrentUser().email || "operator";
    const now = new Date().toISOString();

    const playersByCode = {};
    Database.records(APP.SHEETS.PLAYERS, { useCache: false }).forEach(
      function (p) {
        if (p.federation_player_code) {
          playersByCode[String(p.federation_player_code).trim()] = p;
        }
      },
    );

    const progressRecords = [];
    const errors = [];

    rows.forEach(function (row, idx) {
      const code = String(
        row.player_code || row.federation_player_code || row.code || "",
      ).trim();
      const categoryId = String(
        row.category_id || row.category || params.categoryId || "",
      )
        .trim()
        .toUpperCase()
        .replace(/\s+/g, "_");
      const roundCode = String(row.round_code || row.round || "")
        .trim()
        .toUpperCase();
      const drawType = row.draw_type || row.drawType || "";
      const matchStatus = String(
        row.match_status || row.status || APP.MATCH_STATUSES.COMPLETED,
      )
        .trim()
        .toUpperCase();
      const playerStatus = String(
        row.player_status || APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE,
      )
        .trim()
        .toUpperCase();

      if (!code || !categoryId || !roundCode) {
        errors.push(
          "Row " +
            (idx + 1) +
            ": missing player_code, category_id, or round_code.",
        );
        return;
      }

      const player = playersByCode[code];
      const playerId = player ? player.player_id : "PLR_" + code;

      const ptsEval = TournamentPointsService.getPoints({
        tournamentClass:
          params.tournamentClassOverride || tournament.tournament_class,
        roundCode: roundCode,
        drawType: drawType,
        pointsTableId:
          tournament.points_table_id || TournamentPointsService.GOLD_TABLE_ID,
        matchStatus: matchStatus,
      });

      if (!ptsEval.ok && ptsEval.points === null) {
        errors.push(
          "Row " +
            (idx + 1) +
            " (" +
            code +
            "): " +
            ptsEval.warnings.join("; "),
        );
        return;
      }

      progressRecords.push({
        progress_id: "PRG_" + tournamentId + "_" + categoryId + "_" + playerId,
        tournament_id: tournamentId,
        category_id: categoryId,
        player_id: playerId,
        last_completed_round: ptsEval.roundCode || roundCode,
        current_status: playerStatus,
        provisional_points: ptsEval.points,
        final_points:
          playerStatus === APP.PLAYER_TOURNAMENT_STATUSES.ELIMINATED
            ? ptsEval.points
            : "",
        updated_at: now,
      });
    });

    const upsertRes = progressRecords.length
      ? Database.upsertBatch(
          APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS,
          progressRecords,
          "progress_id",
        )
      : { inserted: 0, updated: 0, total: 0 };

    Database.upsertBatch(
      APP.SHEETS.TOURNAMENTS,
      [{ tournament_id: tournamentId, last_sync_at: now }],
      "tournament_id",
    );
    LiveRankingEngine.clearCategoryCaches(
      tournamentId,
      tournament.season_id,
      Object.keys(
        progressRecords.reduce(function (acc, r) {
          if (r.category_id) acc[String(r.category_id)] = true;
          return acc;
        }, {}),
      ),
    );

    Database.append(APP.SHEETS.SYNC_LOG, {
      sync_id: SecurityService.generateId("SYNC"),
      source: "MANUAL_RESULTS_IMPORT",
      tournament_id: tournamentId,
      status: errors.length ? "PARTIAL" : "SUCCESS",
      records_imported: progressRecords.length,
      errors: errors.length ? JSON.stringify(errors.slice(0, 15)) : "",
      started_at: now,
      completed_at: new Date().toISOString(),
    });

    auditLog_(
      actor,
      "IMPORT_TOURNAMENT_PROGRESS",
      "TournamentPlayerProgress",
      tournamentId,
      "Upserted " +
        progressRecords.length +
        " player progress rows (" +
        errors.length +
        " errors).",
    );

    return {
      ok: true,
      tournamentId: tournamentId,
      imported: progressRecords.length,
      upsert: upsertRes,
      errors: errors,
      updatedAt: now,
    };
  },
};

const TournamentService = {
  list: function (filters) {
    filters = filters || {};
    let items = Database.records(APP.SHEETS.TOURNAMENTS, { useCache: true });
    if (filters.status) {
      items = items.filter(function (t) {
        return (
          String(t.status).toUpperCase() ===
          String(filters.status).toUpperCase()
        );
      });
    }
    if (filters.seasonId) {
      items = items.filter(function (t) {
        return String(t.season_id) === String(filters.seasonId);
      });
    }
    return items.slice().sort(function (a, b) {
      const dateA = TournamentSoftwareAdapter.normalizeCairoDateYmd(
        a.start_date || a.planned_start_date || a.end_date || a.planned_end_date
      );
      const dateB = TournamentSoftwareAdapter.normalizeCairoDateYmd(
        b.start_date || b.planned_start_date || b.end_date || b.planned_end_date
      );
      if (dateA !== dateB) {
        if (!dateA) return 1;
        if (!dateB) return -1;
        return dateB.localeCompare(dateA);
      }
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
  },

  getById: function (tournamentId) {
    const target = String(tournamentId || "").trim();
    return (
      this.list({}).find(function (t) {
        return String(t.tournament_id) === target;
      }) || null
    );
  },

  getActiveTournament: function () {
    const all = this.list({});
    const savedId = Database.getSetting("active_tournament_id", "");
    if (savedId) {
      const hit = all.find(function (t) {
        return String(t.tournament_id) === String(savedId);
      });
      if (hit) return hit;
    }
    const active = all.find(function (t) {
      return String(t.status).toUpperCase() === "ACTIVE";
    });
    if (active) return active;
    return (
      all.find(function (t) {
        return String(t.tournament_id) === LiveRankingEngine.DEFAULT_ACTIVE_TOURNAMENT_ID;
      }) ||
      all[0] ||
      null
    );
  },

  setActiveTournament: function (tournamentId, actor) {
    const found = this.getById(tournamentId);
    if (!found) throw new Error("Tournament not found: " + tournamentId);
    Database.setSetting(
      "active_tournament_id",
      found.tournament_id,
      "Currently selected active live tournament"
    );
    auditLog_(
      actor || "system",
      "SET_ACTIVE_TOURNAMENT",
      "Tournaments",
      found.tournament_id,
      found.name
    );
    return { ok: true, activeTournamentId: found.tournament_id, tournament: found };
  },

  upsertTournament: function (payload, actor) {
    payload = payload || {};
    const parsedUrl = payload.source_url
      ? TournamentSoftwareAdapter.parseTournamentUrl(payload.source_url)
      : null;
    const tournamentId =
      payload.tournament_id ||
      (parsedUrl && parsedUrl.ok
        ? parsedUrl.tournamentId
        : SecurityService.generateId("TRN"));

    const partnerId = String(payload.shared_partner_id || "").trim();
    let sharedGroupKey = SecurityService.sanitizeInput(
      payload.shared_group_key || "",
      80,
    );
    let partnerToUpdate = null;
    if (partnerId && partnerId !== tournamentId) {
      const partner = this.getById(partnerId);
      if (partner) {
        sharedGroupKey =
          String(partner.shared_group_key || "").trim() ||
          sharedGroupKey ||
          "SHARED_" + [tournamentId, partnerId].sort().join("__").slice(0, 48);
        if (String(partner.shared_group_key || "") !== sharedGroupKey) {
          partnerToUpdate = Object.assign({}, partner, {
            shared_group_key: sharedGroupKey,
          });
        }
      }
    } else if (payload.shared_partner_id === "") {
      sharedGroupKey = "";
    }

    const record = {
      tournament_id: tournamentId,
      name: SecurityService.sanitizeInput(
        payload.name || "Unnamed Tournament",
        200,
      ),
      season_id:
        payload.season_id ||
        Database.getSetting("active_season_id", "SEASON_2026_2027"),
      tournament_class: String(
        payload.tournament_class || "UNCONFIRMED",
      ).toUpperCase(),
      points_table_id:
        payload.points_table_id || TournamentPointsService.GOLD_TABLE_ID,
      planned_start_date: payload.planned_start_date || "",
      planned_end_date: payload.planned_end_date || "",
      start_date: payload.start_date || "",
      end_date: payload.end_date || "",
      source_url: SecurityService.sanitizeInput(payload.source_url || "", 500),
      source_type:
        payload.source_type ||
        (parsedUrl && parsedUrl.ok ? "TOURNAMENT_SOFTWARE" : "MANUAL"),
      status: String(payload.status || "ACTIVE").toUpperCase(),
      notes: SecurityService.sanitizeInput(payload.notes || "", 500),
      last_sync_at: payload.last_sync_at || "",
      shared_group_key: sharedGroupKey,
    };

    const batch = partnerToUpdate ? [record, partnerToUpdate] : [record];
    Database.upsertBatch(APP.SHEETS.TOURNAMENTS, batch, "tournament_id");
    auditLog_(
      actor || "system",
      "UPSERT_TOURNAMENT",
      "Tournaments",
      tournamentId,
      record.name + " (" + record.tournament_class + ")",
    );
    return record;
  },

  deleteTournament: function (tournamentId, actor) {
    const target = String(tournamentId || "").trim();
    if (!target) throw new Error("tournamentId is required.");
    const existing = Database.records(APP.SHEETS.TOURNAMENTS, { useCache: false });
    const remaining = existing.filter(function (t) {
      return String(t.tournament_id) !== target;
    });
    if (remaining.length === existing.length) {
      return { ok: false, error: "Tournament not found: " + target };
    }
    Database.replaceTable(APP.SHEETS.TOURNAMENTS, remaining);
    auditLog_(
      actor || "system",
      "DELETE_TOURNAMENT",
      "Tournaments",
      target,
      "Deleted tournament from application database",
    );
    return { ok: true, deletedId: target, remainingCount: remaining.length };
  },

  resetTournamentProgress: function (tournamentId, actor) {
    const target = String(tournamentId || "").trim();
    if (!target) throw new Error("tournamentId is required.");
    const progressSheet =
      (typeof APP !== "undefined" && APP.SHEETS && APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS) ||
      "TournamentPlayerProgress";
    const liveSheet =
      (typeof APP !== "undefined" && APP.SHEETS && APP.SHEETS.LIVE_RANKINGS) ||
      "LiveRankings";
    const tournament = this.getById(target);
    return Database.withLock(function () {
      const progressRows = Database.records(progressSheet, {
        useCache: false,
      });
      const remainingProgress = progressRows.filter(function (r) {
        return String(r.tournament_id) !== target;
      });
      const removedProgressCount = progressRows.length - remainingProgress.length;
      if (removedProgressCount > 0) {
        Database.replaceTable(progressSheet, remainingProgress);
      }

      const liveRows = Database.records(liveSheet, { useCache: false });
      const remainingLive = liveRows.filter(function (r) {
        return String(r.tournament_id) !== target;
      });
      const removedLiveCount = liveRows.length - remainingLive.length;
      if (removedLiveCount > 0) {
        Database.replaceTable(liveSheet, remainingLive);
      }

      let clearedHashes = 0;
      if (typeof BrowserBridge !== "undefined" && BrowserBridge.clearHashesForTournament) {
        clearedHashes = BrowserBridge.clearHashesForTournament(target);
      }

      LiveRankingEngine.clearCategoryCaches(target, tournament ? tournament.season_id : "");

      auditLog_(
        actor || "system",
        "RESET_TOURNAMENT_PROGRESS",
        "TournamentPlayerProgress",
        target,
        "Removed progress=" +
          removedProgressCount +
          ", liveRankings=" +
          removedLiveCount +
          ", clearedHashes=" +
          clearedHashes
      );

      return {
        ok: true,
        tournamentId: target,
        removedProgressCount: removedProgressCount,
        removedLiveCount: removedLiveCount,
        clearedHashes: clearedHashes,
      };
    });
  },

  syncFromSourceUrl: function (tournamentId) {
    const tournament = this.getById(tournamentId);
    if (!tournament) throw new Error("Tournament not found: " + tournamentId);
    if (!tournament.source_url) {
      return { ok: false, error: "Tournament has no source_url configured." };
    }

    const parsed = TournamentSoftwareAdapter.parseTournamentUrl(
      tournament.source_url,
    );
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }

    const fetchRes = TournamentSoftwareAdapter.fetchPublicPage(parsed.drawsUrl);
    const now = new Date().toISOString();
    if (!fetchRes.ok) {
      Database.append(APP.SHEETS.SYNC_LOG, {
        sync_id: SecurityService.generateId("SYNC"),
        source: "TOURNAMENT_SOFTWARE",
        tournament_id: tournamentId,
        status: fetchRes.blocked ? "BLOCKED_USE_MANUAL" : "FAILED",
        records_imported: 0,
        errors: fetchRes.reason || "Fetch failed",
        started_at: fetchRes.fetchedAt,
        completed_at: now,
      });
      return {
        ok: false,
        blocked: Boolean(fetchRes.blocked),
        sourceUrl: parsed.drawsUrl,
        error: fetchRes.reason,
        fallback:
          "Use ManualResultsAdapter CSV/JSON import in Tournament Administration.",
      };
    }

    const draws = TournamentSoftwareAdapter.parseDrawsListHtml(
      fetchRes.html,
      parsed.baseUrl,
    );
    Database.upsertBatch(
      APP.SHEETS.TOURNAMENTS,
      [{ tournament_id: tournamentId, last_sync_at: now }],
      "tournament_id",
    );
    LiveRankingEngine.clearCategoryCaches(tournamentId, tournament.season_id);
    Database.append(APP.SHEETS.SYNC_LOG, {
      sync_id: SecurityService.generateId("SYNC"),
      source: "TOURNAMENT_SOFTWARE",
      tournament_id: tournamentId,
      status: "SUCCESS",
      records_imported: draws.length,
      errors: "",
      started_at: fetchRes.fetchedAt,
      completed_at: now,
    });

    return {
      ok: true,
      tournamentId: tournamentId,
      sourceUrl: parsed.drawsUrl,
      drawsDiscovered: draws,
      syncedAt: now,
    };
  },
};

/**
 * Multi-Year Season Lifecycle Manager (ESF 2-Phase Season Rollover):
 * - Phase 1 (CARRYOVER_PRE_FIRST_TOURNAMENT): Opens the new season (e.g. 2027/2028) while
 *   keeping the prior season's final rank active for seeding/draws of the FIRST tournament.
 * - Phase 2 (NORMAL after first tournament): Resets prior-season points so the new season
 *   runs purely on new-season tournament points + conduct.
 * - Also allows updating the read-only official source spreadsheet ID without editing code.
 */
const SeasonService = {
  extractSpreadsheetId_: function (input) {
    const raw = String(input || "").trim();
    if (!raw) return "";
    const m = raw.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,})/);
    if (m) return m[1];
    return raw;
  },

  getState: function () {
    const activeSeasonId = Database.getSetting("active_season_id", "SEASON_2026_2027");
    const seasonPhase = Database.getSetting("season_phase", "NORMAL");
    const priorSeasonId = Database.getSetting("prior_season_id", "");
    const sourceSpreadsheetId =
      Database.getSetting("source_spreadsheet_id", "") || APP.SOURCE_SPREADSHEET_ID;
    const sourceSheetName =
      Database.getSetting("source_sheet_name", "") || APP.SOURCE_SHEET_NAME || "Sheet1";
    const seasons = Database.records(APP.SHEETS.SEASONS, { useCache: false });

    return {
      ok: true,
      activeSeasonId: activeSeasonId,
      seasonPhase: seasonPhase,
      priorSeasonId: priorSeasonId,
      sourceSpreadsheetId: sourceSpreadsheetId,
      sourceSheetName: sourceSheetName,
      seasons: seasons,
    };
  },

  updateSourceSpreadsheet: function (payload, actor) {
    payload = payload || {};
    const id = this.extractSpreadsheetId_(payload.sourceSpreadsheetId || "");
    if (!id) {
      throw new Error("يرجى إدخال رابط أو معرّف شيت التصنيف الرسمي (Google Sheet ID).");
    }
    const sheetName = String(payload.sourceSheetName || "Sheet1").trim() || "Sheet1";
    Database.setSetting("source_spreadsheet_id", id, "Official read-only ranking spreadsheet ID");
    Database.setSetting("source_sheet_name", sheetName, "Official read-only ranking sheet tab name");
    auditLog_(
      actor || "system",
      "UPDATE_SOURCE_SPREADSHEET",
      "Settings",
      id,
      "Updated read-only source spreadsheet (" + sheetName + ")"
    );
    return Object.assign({ ok: true }, this.getState());
  },

  /**
   * Phase 1: Opens a new season (e.g. 2027/2028) in CARRYOVER_PRE_FIRST_TOURNAMENT mode.
   * Keeps prior season's final rankings intact for generating Draws / Top-16 Seeding
   * of the first tournament of the new season.
   */
  startNewSeasonCarryover: function (payload, actor) {
    payload = payload || {};
    const seasonName = SecurityService.sanitizeInput(payload.seasonName || "", 60).trim();
    const startDate = String(payload.startDate || "").trim();
    const endDate = String(payload.endDate || "").trim();
    if (!seasonName || !startDate || !endDate) {
      throw new Error("يرجى إدخال اسم الموسم (مثلاً 2027/2028) وتاريخ البداية والنهاية.");
    }
    const slug = seasonName.replace(/[^0-9A-Za-z]+/g, "_").replace(/^_+|_+$/g, "");
    const newSeasonId = "SEASON_" + slug;

    return Database.withLock(function () {
      const prevSeasonId = Database.getSetting("active_season_id", "SEASON_2026_2027");
      const existingSeasons = Database.records(APP.SHEETS.SEASONS, { useCache: false });
      const updated = existingSeasons.map(function (s) {
        if (String(s.season_id) === prevSeasonId && prevSeasonId !== newSeasonId) {
          return Object.assign({}, s, { status: "ARCHIVED" });
        }
        return s;
      });
      if (!updated.some(function (s) { return String(s.season_id) === newSeasonId; })) {
        updated.push({
          season_id: newSeasonId,
          season_name: seasonName,
          start_date: startDate,
          end_date: endDate,
          age_reference_date: startDate,
          status: "ACTIVE",
        });
      }
      Database.replaceTable(APP.SHEETS.SEASONS, updated);
      Database.setSetting("prior_season_id", prevSeasonId, "Archived previous season used for first-tournament seeding carryover");
      Database.setSetting("active_season_id", newSeasonId, "Currently active ranking season ID");
      Database.setSetting(
        "season_phase",
        "CARRYOVER_PRE_FIRST_TOURNAMENT",
        "First tournament of new season uses prior-season final rank for draws/seeding before point reset"
      );

      if (payload.sourceSpreadsheetId) {
        SeasonService.updateSourceSpreadsheet(payload, actor);
      }

      auditLog_(
        actor || "system",
        "START_NEW_SEASON_CARRYOVER",
        "Seasons",
        newSeasonId,
        "Opened " + seasonName + " in CARRYOVER_PRE_FIRST_TOURNAMENT mode (prior: " + prevSeasonId + ")"
      );

      return {
        ok: true,
        newSeasonId: newSeasonId,
        priorSeasonId: prevSeasonId,
        seasonPhase: "CARRYOVER_PRE_FIRST_TOURNAMENT",
        messageAr:
          "تم فتح الموسم الجديد (" +
          seasonName +
          ") في المرحلة الانتقالية: أول بطولة بالموسم الجديد ستستخدم آخر رانك للموسم الماضي لعمل القرعة وتصنيف أول 16. بعد انتهاء أول بطولة اضغط «تصفير نقاط الموسم الماضي».",
      };
    });
  },

  /**
   * Phase 2: Executed AFTER the first tournament of the new season finishes.
   * Clears prior-season historical points in PlayerCategoryRankings so the new season
   * starts cleanly with new-season tournament points + conduct (preserving all Players).
   */
  finalizeSeasonResetAfterFirstTournament: function (actor) {
    return Database.withLock(function () {
      const activeSeasonId = Database.getSetting("active_season_id", "SEASON_2026_2027");
      const now = Database.nowIso();
      const existingPcr = Database.records(APP.SHEETS.PLAYER_CATEGORY_RANKINGS, { useCache: false });

      const resetRows = existingPcr.map(function (r) {
        return Object.assign({}, r, {
          season_id: activeSeasonId,
          previous_rank: r.official_rank || "",
          official_rank: "",
          official_points: 500,
          average_points: 0,
          conduct_points: 500,
          tournament_count: 0,
          events_json: "[]",
          updated_at: now,
        });
      });

      Database.replaceTable(APP.SHEETS.PLAYER_CATEGORY_RANKINGS, resetRows);
      Database.setSetting("season_phase", "NORMAL", "Normal active season with fresh season points");
      LiveRankingEngine.clearCategoryCaches();

      auditLog_(
        actor || "system",
        "FINALIZE_SEASON_POINTS_RESET",
        "Seasons",
        activeSeasonId,
        "Reset prior-season points for " + resetRows.length + " player-category rows after first tournament"
      );

      return {
        ok: true,
        activeSeasonId: activeSeasonId,
        seasonPhase: "NORMAL",
        rowsReset: resetRows.length,
        messageAr:
          "تم تصفير نقاط الموسم الماضي بنجاح (" +
          resetRows.length +
          " سجل) مع الاحتفاظ بجميع اللاعبين وتواريخ الميلاد. الموسم الجديد الآن يعمل بنقاط البطولات الجديدة فقط + نقاط السلوك.",
      };
    });
  },
};
