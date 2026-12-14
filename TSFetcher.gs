/**
 * TSFetcher — يجلب صفحات tournamentsoftware.com من سيرفر Google مع التعامل مع صفحة موافقة الكوكيز
 * (نفس ما يفعله المتصفح عند الضغط على Accept)، ويحفظ الكوكي في ScriptProperties.
 * لا يتجاوز CAPTCHA ولا 403/429/503: هذه تُرجَع كما هي ليتصرف المستدعي.
 */
const TSFetcher = {
  UA: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
  PROP: "TS_COOKIES",

  loadCookies_: function () {
    try {
      return JSON.parse(
        PropertiesService.getScriptProperties().getProperty(this.PROP) || "{}",
      );
    } catch (e) {
      return {};
    }
  },
  saveCookies_: function (jar) {
    PropertiesService.getScriptProperties().setProperty(
      this.PROP,
      JSON.stringify(jar),
    );
  },
  resetCookies: function () {
    PropertiesService.getScriptProperties().deleteProperty(this.PROP);
  },
  header_: function (resp, name) {
    const h = resp.getAllHeaders();
    const key = Object.keys(h).filter(function (k) {
      return k.toLowerCase() === name.toLowerCase();
    })[0];
    return key ? h[key] : null;
  },
  mergeSetCookie_: function (jar, resp) {
    let sc = this.header_(resp, "Set-Cookie") || [];
    if (!Array.isArray(sc)) sc = [sc];
    sc.forEach(function (line) {
      const pair = String(line).split(";")[0];
      const i = pair.indexOf("=");
      if (i > 0) jar[pair.slice(0, i).trim()] = pair.slice(i + 1).trim();
    });
  },
  cookieHeader_: function (jar) {
    return Object.keys(jar)
      .map(function (k) {
        return k + "=" + jar[k];
      })
      .join("; ");
  },
  abs_: function (base, link) {
    if (/^https?:\/\//i.test(link)) return link;
    const m = base.match(/^(https?:\/\/[^\/]+)/i);
    if (link.charAt(0) === "/") return m[1] + link;
    return base.replace(/[^\/]*$/, "") + link;
  },
  decode_: function (s) {
    return String(s || "")
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  },
  isWall_: function (url, body) {
    if (/cookiewall/i.test(url)) return true;
    return (
      /cookiewall/i.test(body) && !/\/tournament\/[0-9a-f-]{36}/i.test(body)
    );
  },

  /** يرجع {status, html, url}. لا يرمي خطأ لأكواد HTTP؛ يرمي فقط إذا فشلت الموافقة أو كثرت التحويلات. */
  fetchResponse: function (url) {
    const self = this;
    const jar = this.loadCookies_();
    let current = url,
      hops = 0,
      accepted = false;

    while (hops++ < 10) {
      const resp = UrlFetchApp.fetch(current, {
        followRedirects: false,
        muteHttpExceptions: true,
        headers: {
          "User-Agent": self.UA,
          "Accept-Language": "en-US,en;q=0.9,ar;q=0.8",
          Cookie: self.cookieHeader_(jar),
        },
      });
      self.mergeSetCookie_(jar, resp);
      const code = resp.getResponseCode();
      const loc = self.header_(resp, "Location");

      if (code >= 300 && code < 400 && loc) {
        current = self.abs_(current, self.decode_(loc));
        continue;
      }

      const body = resp.getContentText() || "";
      if (code === 200 && self.isWall_(current, body)) {
        if (accepted)
          throw new Error(
            "Cookie wall still shown after accept. Run TS_diagnoseCookieWall().",
          );
        accepted = true;
        const f = body.match(
          /<form[^>]*action="([^"]*)"[^>]*>([\s\S]*?)<\/form>/i,
        );
        if (!f)
          throw new Error(
            "Cookie wall form not found. Run TS_diagnoseCookieWall().",
          );
        const payload = {};
        const inputRe = /<input[^>]*>/gi;
        let m;
        while ((m = inputRe.exec(f[2])) !== null) {
          const name = (m[0].match(/name="([^"]*)"/i) || [])[1];
          const val = (m[0].match(/value="([^"]*)"/i) || [])[1] || "";
          if (name) payload[name] = self.decode_(val);
        }
        // أزرار <button name=.. value=..>: نفضّل زر القبول
        const btnRe = /<button[^>]*>/gi;
        let b,
          chosen = null;
        while ((b = btnRe.exec(f[2])) !== null) {
          const n = (b[0].match(/name="([^"]*)"/i) || [])[1];
          const v = (b[0].match(/value="([^"]*)"/i) || [])[1] || "";
          if (!n) continue;
          if (!chosen || /accept|agree|allow|ok/i.test(v + n))
            chosen = { n: n, v: v };
        }
        if (chosen) payload[chosen.n] = self.decode_(chosen.v);

        const post = UrlFetchApp.fetch(self.abs_(current, self.decode_(f[1])), {
          method: "post",
          payload: payload,
          followRedirects: false,
          muteHttpExceptions: true,
          headers: {
            "User-Agent": self.UA,
            Cookie: self.cookieHeader_(jar),
            Referer: current,
          },
        });
        self.mergeSetCookie_(jar, post);
        self.saveCookies_(jar);
        current = url;
        hops = 0;
        continue;
      }

      self.saveCookies_(jar);
      return { status: code, html: body, url: current };
    }
    throw new Error("Too many redirects.");
  },

  fetch: function (url) {
    const r = this.fetchResponse(url);
    if (r.status !== 200) throw new Error("HTTP " + r.status + " for " + url);
    return r.html;
  },
};

/**
 * مزامنة نتائج البطولة الجارية لحظة بلحظة:
 * يجلب /tournament/{guid}/matches/{yyyymmdd} لليوم، يمرّره لـ importPastedMatches،
 * ثم يحدّث لقطة الترتيب اللحظي فقط إذا تغيّرت الصفحة.
 */
const LiveMatchSync = {
  TZ: "Africa/Cairo",
  WINDOW_START_HOUR: 10, // لا مزامنة قبل 10 صباحاً بتوقيت القاهرة
  WINDOW_END_HOUR: 24,

  htmlToText_: function (html) {
    return String(html || "")
      .replace(/<(script|style|svg|nav|header|footer)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, "\n")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&quot;/gi, '"')
      .replace(/[ \t]+/g, " ")
      .split("\n")
      .map(function (l) {
        return l.trim();
      })
      .filter(Boolean)
      .join("\n");
  },

  dateStr_: function (offsetDays) {
    const d = new Date(Date.now() + (offsetDays || 0) * 86400000);
    return Utilities.formatDate(d, this.TZ, "yyyyMMdd");
  },

  targetDates_: function (tournament) {
    const hour = Number(Utilities.formatDate(new Date(), this.TZ, "H"));
    const dates = [this.dateStr_(0)];
    if (hour < 4) dates.unshift(this.dateStr_(-1)); // مباريات بعد منتصف الليل
    const start = String(tournament.start_date || "").replace(/-/g, "");
    const end = String(tournament.end_date || "").replace(/-/g, "");
    return dates.filter(function (d) {
      return (!start || d >= start) && (!end || d <= end);
    });
  },

  SNAPSHOT_EVERY_MS: 15 * 60 * 1000, // حفظ لقطة LiveRankings في الشيت كل 15 دقيقة فقط

  catNorm_: function (c) {
    return String(c || "BS_U11")
      .trim()
      .toUpperCase()
      .replace(/\s+/g, "_");
  },

  /** بصمة قصيرة لكل مباراة (12 خانة hex) لاكتشاف الجديد فقط. */
  matchKey_: function (m) {
    const raw = [
      m.categoryHint,
      m.roundHint,
      m.winnerNameOrCode,
      m.loserNameOrCode,
      m.matchStatus,
      m.score,
    ].join("|");
    const bytes = Utilities.computeDigest(
      Utilities.DigestAlgorithm.MD5,
      raw,
      Utilities.Charset.UTF_8,
    );
    return bytes
      .slice(0, 6)
      .map(function (b) {
        return ("0" + (b & 0xff).toString(16)).slice(-2);
      })
      .join("");
  },

  /**
   * نقطة الدخول (تُستدعى من الـ trigger كل دقيقة).
   * - قفل خفيف يمنع تداخل تشغيلين.
   * - تزايدي: يستورد المباريات الجديدة فقط.
   * - عند وجود جديد: يبطل ويسخّن كاش الفئات المتأثرة ثم يرفع النسخة.
   */
  run: function (tournamentId, opts) {
    opts = opts || {};
    const cache = CacheService.getScriptCache();
    const runKey = "LMS_RUNNING_" + tournamentId;
    if (!opts.force && cache.get(runKey))
      return { ok: true, skipped: "previous run still active" };
    cache.put(runKey, "1", 240);
    try {
      return LiveMatchSync.runInner_(tournamentId, opts);
    } finally {
      cache.remove(runKey);
    }
  },

  runInner_: function (tournamentId, opts) {
    const t = TournamentService.getById(tournamentId);
    if (!t)
      return { ok: false, error: "Tournament not found: " + tournamentId };

    const hour = Number(Utilities.formatDate(new Date(), this.TZ, "H"));
    if (!opts.force && hour < this.WINDOW_START_HOUR && hour >= 4) {
      return { ok: true, skipped: "outside live window" };
    }

    const parsed = TournamentSoftwareAdapter.parseTournamentUrl(t.source_url);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    const guid = parsed.tournamentGuid.toLowerCase();
    const dates = opts.dates || this.targetDates_(t);
    if (!dates.length)
      return { ok: true, skipped: "no match day in tournament date range" };

    const seasonId =
      t.season_id ||
      Database.getSetting("active_season_id", "SEASON_2026_2027");
    const klass =
      t.tournament_class && t.tournament_class !== "UNCONFIRMED"
        ? t.tournament_class
        : "CLUB_TIER_1";
    const props = PropertiesService.getScriptProperties();
    const results = [];
    const affected = {};
    let totalNew = 0;

    dates.forEach(function (d) {
      try {
        const url =
          TournamentSoftwareAdapter.BASE_URL +
          "/tournament/" +
          guid +
          "/matches/" +
          d;
        const r = TSFetcher.fetchResponse(url);
        if (r.status === 404) {
          results.push({ date: d, skipped: "404" });
          return;
        }
        if (r.status !== 200) {
          results.push({ date: d, ok: false, error: "HTTP " + r.status });
          return;
        }
        if (
          /captcha|cf-turnstile|recaptcha|verify you are human/i.test(r.html)
        ) {
          results.push({
            date: d,
            ok: false,
            error: "CAPTCHA/anti-bot — halted",
          });
          return;
        }

        const matches = TournamentSoftwareAdapter.parsePastedMatches(
          LiveMatchSync.htmlToText_(r.html),
          {},
        );
        const seenKey = "LMS_SEEN_" + tournamentId + "_" + d;
        const stored = (props.getProperty(seenKey) || "")
          .split(",")
          .filter(Boolean);
        const seen = {};
        if (!opts.force)
          stored.forEach(function (k) {
            seen[k] = true;
          });

        const fresh = [],
          freshKeys = [];
        matches.forEach(function (m) {
          const k = LiveMatchSync.matchKey_(m);
          if (!seen[k]) {
            fresh.push(m);
            freshKeys.push(k);
          }
        });
        if (!fresh.length) {
          results.push({ date: d, ok: true, parsed: matches.length, new: 0 });
          return;
        }

        const imp = TournamentSoftwareAdapter.importPastedMatches({
          tournamentId: tournamentId,
          tournamentClassOverride: klass,
          matches: fresh,
          actor: "auto_sync",
          dryRun: Boolean(opts.dryRun),
        });
        if (imp && imp.ok && !opts.dryRun) {
          const union = {};
          stored.concat(freshKeys).forEach(function (k) {
            union[k] = true;
          });
          props.setProperty(seenKey, Object.keys(union).join(","));
          fresh.forEach(function (m) {
            affected[LiveMatchSync.catNorm_(m.categoryHint)] = true;
          });
          totalNew += fresh.length;
        }
        results.push({
          date: d,
          ok: Boolean(imp && imp.ok),
          parsed: matches.length,
          new: fresh.length,
          imported: imp && imp.imported,
          unmatched: imp && imp.playersUnmatched,
        });
      } catch (err) {
        results.push({ date: d, ok: false, error: err.message });
      }
    });

    LiveVersion.markChecked();
    if (opts.dryRun || totalNew === 0)
      return { ok: true, changed: false, results: results };

    const cats = Object.keys(affected);
    let snapshot = null;
    const snapKey = "LMS_LAST_SNAPSHOT_" + tournamentId;
    if (
      Date.now() - Number(props.getProperty(snapKey) || 0) >
      this.SNAPSHOT_EVERY_MS
    ) {
      snapshot = LiveRankingEngine.recalculateAndPublishSnapshot(
        tournamentId,
        "",
      );
      props.setProperty(snapKey, String(Date.now()));
    }
    // الترتيب مهم: أبطل ← سخّن ← ارفع النسخة (حتى لا يرى المتصفح نسخة جديدة قبل جاهزية بياناتها)
    LiveRankingEngine.clearCategoryCaches(tournamentId, seasonId, cats);
    const warmed = LiveRankingEngine.warmCategories(tournamentId, cats);
    const ver = LiveVersion.bump(cats);
    try {
      Database.upsertBatch(
        APP.SHEETS.TOURNAMENTS,
        [
          {
            tournament_id: tournamentId,
            last_sync_at: new Date().toISOString(),
          },
        ],
        "tournament_id",
      );
    } catch (e) {
      /* non-fatal */
    }

    return {
      ok: true,
      changed: true,
      newMatches: totalNew,
      categories: cats,
      warmed: warmed,
      version: ver.v,
      snapshot: snapshot,
      results: results,
    };
  },
};

/* ===== دوال تُشغَّل يدوياً من المحرر ===== */

function TS_diagnoseCookieWall() {
  const url =
    "https://www.tournamentsoftware.com/tournament/95411c4e-7723-4d2c-b166-77d0889ee8a7/matches/" +
    LiveMatchSync.dateStr_(0);
  TSFetcher.resetCookies();
  const raw = UrlFetchApp.fetch(url, {
    followRedirects: false,
    muteHttpExceptions: true,
    headers: { "User-Agent": TSFetcher.UA },
  });
  console.log(
    "RAW CODE: " +
      raw.getResponseCode() +
      " LOCATION: " +
      (TSFetcher.header_(raw, "Location") || ""),
  );
  console.log(raw.getContentText().slice(0, 2500));
  try {
    const r = TSFetcher.fetchResponse(url);
    console.log(
      "AFTER ACCEPT: status=" +
        r.status +
        " length=" +
        r.html.length +
        " url=" +
        r.url,
    );
    console.log(LiveMatchSync.htmlToText_(r.html).slice(0, 1500));
  } catch (e) {
    console.error("FAILED: " + e.message);
  }
}

/** تجربة بدون كتابة: تعرض كم مباراة استُخرجت ومن لم يُطابَق. */
function TS_testLiveSyncDryRun() {
  const active = TournamentService.getActiveTournament();
  const res = LiveMatchSync.run(active.tournament_id, {
    dryRun: true,
    force: true,
  });
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function TS_testDryRunYesterday() {
  const a = TournamentService.getActiveTournament();
  const r = LiveMatchSync.run(a.tournament_id, {
    dryRun: true,
    force: true,
    dates: ["20261213"],
  });
  console.log(JSON.stringify(r, null, 2));
  return r;
}

function TS_backfillAllDays() {
  const a = TournamentService.getActiveTournament();
  const r = LiveMatchSync.run(a.tournament_id, {
    force: true,
    dates: ["20261210", "20261211", "20261212", "20261213", "20261214"],
  });
  console.log(JSON.stringify(r, null, 2));
  return r;
}
function TS_listUnmatched() {
  const a = TournamentService.getActiveTournament();
  const all = [];
  ["20261210", "20261211", "20261212", "20261213", "20261214"].forEach(
    function (d) {
      const r = LiveMatchSync.run(a.tournament_id, {
        dryRun: true,
        force: true,
        dates: [d],
      });
      console.log(d + ": " + JSON.stringify(r.results[0]));
    },
  );
  // تفاصيل الأسماء: نعيد تشغيل الاستيراد التجريبي ونطبع غير المطابقين
  const guid = TournamentSoftwareAdapter.parseTournamentUrl(
    a.source_url,
  ).tournamentGuid.toLowerCase();
  ["20261210", "20261211", "20261214"].forEach(function (d) {
    const html = TSFetcher.fetch(
      "https://www.tournamentsoftware.com/tournament/" + guid + "/matches/" + d,
    );
    const imp = TournamentSoftwareAdapter.importPastedMatches({
      tournamentId: a.tournament_id,
      tournamentClassOverride: "CLUB_TIER_1",
      rawText: LiveMatchSync.htmlToText_(html),
      dryRun: true,
    });
    console.log(d + " UNMATCHED: " + JSON.stringify(imp.unmatched, null, 1));
  });
}
function TS_diagnoseData() {
  const out = {};
  const pcr = Database.records(APP.SHEETS.PLAYER_CATEGORY_RANKINGS, {
    useCache: false,
  });
  out.pcrRows = pcr.length;
  let withEvents = 0,
    unlisted = 0;
  const eventColumns = {};
  pcr.forEach(function (r) {
    let ev = [];
    try {
      ev = JSON.parse(r.events_json || "[]");
    } catch (e) {}
    if (ev.length) withEvents++;
    ev.forEach(function (e) {
      if (e.isUnlistedOfficial || e.key === "OFFICIAL_UNLISTED_TOURNAMENT")
        unlisted++;
      const n = e.name || e.key;
      eventColumns[n] = (eventColumns[n] || 0) + 1;
    });
  });
  out.pcrRowsWithEvents = withEvents;
  out.unlistedOfficialEvents_Seid = unlisted;
  out.eventColumns = eventColumns;
  const prog = Database.records(APP.SHEETS.TOURNAMENT_PLAYER_PROGRESS, {
    useCache: false,
  });
  const byT = {};
  prog.forEach(function (p) {
    byT[p.tournament_id] = (byT[p.tournament_id] || 0) + 1;
  });
  out.progressRowsByTournament = byT;
  out.liveRankingRows = Database.records(APP.SHEETS.LIVE_RANKINGS, {
    useCache: false,
  }).length;
  console.log(JSON.stringify(out, null, 2));
  return out;
}
