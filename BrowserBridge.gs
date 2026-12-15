/**
 * Browser Bridge — sanctioned 1-click way to bring TournamentSoftware matches into ESLI.
 *
 * When the operator clicks the bookmarklet inside their own consented browser session on a
 * TournamentSoftware tournament page, the bookmarklet:
 *  1) Collects all match-day links (/matches/YYYYMMDD) visible on the current tournament page
 *     (or falls back to the current page's innerText).
 *  2) Sends each day's public match text to this Web App (doPost), protected by BRIDGE_TOKEN.
 *  3) Stages the text AND (when autoImport=true) immediately parses, matches players, updates
 *     TournamentPlayerProgress, and refreshes the live ranking snapshot.
 */
const BrowserBridge = {
  MAX_TEXT_CHARS: 180000,
  CHUNK_SIZE: 35000,
  META_KEY: "BRIDGE_STAGED_META",
  CHUNK_PREFIX: "BRIDGE_STAGED_CHUNK_",
  CACHE_TTL_SECONDS: 21600,

  getOrCreateToken_: function () {
    const props = PropertiesService.getScriptProperties();
    let token = props.getProperty("BRIDGE_TOKEN");
    if (!token) {
      token =
        Utilities.getUuid().replace(/-/g, "") +
        Utilities.getUuid().replace(/-/g, "");
      props.setProperty("BRIDGE_TOKEN", token);
    }
    return token;
  },

  rotateToken: function () {
    PropertiesService.getScriptProperties().deleteProperty("BRIDGE_TOKEN");
    return this.getOrCreateToken_();
  },

  buildBookmarklet_: function (webAppUrl, token) {
    // 1-click All-Days bookmarklet: discovers all /matches/YYYYMMDD tabs on the current tournament page,
    // fetches each day cleanly from the user's consented browser session, and auto-imports into ESLI.
    const code =
      "(async function(){" +
      "var ep='" + webAppUrl + "';" +
      "var tk='" + token + "';" +
      "var links=Array.from(document.querySelectorAll('a[href*=\"/matches/\"]'))" +
      ".map(function(a){return a.href;})" +
      ".filter(function(h){return /\\/matches\\/\\d{8}/i.test(h);});" +
      "var uniq=[];links.forEach(function(u){if(uniq.indexOf(u)===-1)uniq.push(u);});" +
      "if(!uniq.length){" +
      "var t=document.body.innerText||'';" +
      "await fetch(ep,{method:'POST',mode:'no-cors',headers:{'Content-Type':'text/plain'},body:JSON.stringify({token:tk,url:location.href,title:document.title,autoImport:true,text:t.slice(0," + this.MAX_TEXT_CHARS + ")})});" +
      "alert('ESLI: sent current page ('+t.length+' chars) & triggered ranking update!');return;" +
      "}" +
      "var sent=0;" +
      "for(var i=0;i<uniq.length;i++){" +
      "try{" +
      "var r=await fetch(uniq[i]);" +
      "var html=await r.text();" +
      "var doc=new DOMParser().parseFromString(html,'text/html');" +
      "doc.querySelectorAll('script,style,svg,header,footer,nav').forEach(function(el){el.remove();});" +
      "var txt=doc.body?doc.body.innerHTML:html;" +
      "await fetch(ep,{method:'POST',mode:'no-cors',headers:{'Content-Type':'text/plain'},body:JSON.stringify({token:tk,url:uniq[i],title:doc.title||uniq[i],autoImport:true,isLastDay:(i===uniq.length-1),text:txt.slice(0," + this.MAX_TEXT_CHARS + ")})});" +
      "sent++;" +
      "await new Promise(function(ok){setTimeout(ok,250);});" +
      "}catch(e){console.error(e);}" +
      "}" +
      "alert('ESLI: synced '+sent+' tournament days! Reload ESLI to view updated live rankings.');" +
      "})();";
    return "javascript:" + code;
  },

  getBridgeInfo: function () {
    const token = this.getOrCreateToken_();
    let webAppUrl = "";
    try {
      webAppUrl = ScriptApp.getService().getUrl() || "";
    } catch (err) {
      webAppUrl = "";
    }
    return {
      ok: true,
      webAppUrl: webAppUrl,
      bookmarklet: webAppUrl ? this.buildBookmarklet_(webAppUrl, token) : "",
      note:
        "1-Click All-Days Bookmarklet: Open ANY day of the tournament's Matches page on tournamentsoftware.com and click this bookmark ONCE. It automatically syncs all tournament days (Dec 10..15) and updates live rankings.",
    };
  },

  stage: function (payload) {
    const expected =
      PropertiesService.getScriptProperties().getProperty("BRIDGE_TOKEN");
    if (!expected || !payload || payload.token !== expected) {
      return { ok: false, error: "Invalid token." };
    }
    const text = String(payload.text || "").slice(0, this.MAX_TEXT_CHARS);
    if (!text.trim()) return { ok: false, error: "Empty page text." };
    const sourceUrl = String(payload.url || "");
    if (!/^https:\/\/([a-z0-9-]+\.)?tournamentsoftware\.com\//i.test(sourceUrl)) {
      return {
        ok: false,
        error: "Only tournamentsoftware.com pages are accepted.",
      };
    }

    const cache = CacheService.getScriptCache();
    const chunkCount = Math.ceil(text.length / this.CHUNK_SIZE);
    const putMap = {};
    for (let i = 0; i < chunkCount; i++) {
      putMap[this.CHUNK_PREFIX + i] = text.slice(
        i * this.CHUNK_SIZE,
        (i + 1) * this.CHUNK_SIZE
      );
    }
    const meta = {
      receivedAt: new Date().toISOString(),
      sourceUrl: sourceUrl,
      title: String(payload.title || "").slice(0, 200),
      length: text.length,
      chunkCount: chunkCount,
    };
    putMap[this.META_KEY] = JSON.stringify(meta);
    cache.putAll(putMap, this.CACHE_TTL_SECONDS);

    let autoImportResult = null;
    if (payload.autoImport) {
      autoImportResult = Database.withLock(function () {
        try {
          const targetTrn = TournamentSoftwareAdapter.resolveTournamentByUrl(
            sourceUrl,
            payload.title
          );
          if (!targetTrn) {
            const label = String(payload.title || sourceUrl).slice(0, 120);
            auditLog_(
              "browser_bridge",
              "UNREGISTERED_TOURNAMENT",
              "Tournaments",
              sourceUrl,
              label
            );
            return {
              ok: false,
              error:
                "Unregistered tournament (" +
                label +
                "). Add it in Admin first so results do not mix.",
            };
          }
          const tid = targetTrn.tournament_id;
          const tClass =
            targetTrn &&
            targetTrn.tournament_class &&
            targetTrn.tournament_class !== "UNCONFIRMED"
              ? targetTrn.tournament_class
              : "CLUB_TIER_1";
          const seasonId = targetTrn ? targetTrn.season_id : "";

          // MD5 change-detection per tournament + match day (skips unchanged pages)
          const dateMatch = sourceUrl.match(/(?:\/matches\/|[?&]d=)(\d{8})/i);
          const dayKey = dateMatch ? dateMatch[1] : "PAGE";
          const hashKey = "BRIDGE_HASH_" + tid + "_" + dayKey;
          const props = PropertiesService.getScriptProperties();
          let textHash = "";
          try {
            if (typeof Utilities !== "undefined" && Utilities.computeDigest) {
              textHash = Utilities.base64Encode(
                Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, text)
              );
            }
          } catch (hashErr) {
            textHash = "";
          }

          if (!payload.force && textHash && props.getProperty(hashKey) === textHash) {
            if (payload.isLastDay && props.getProperty("BRIDGE_BATCH_DIRTY_" + tid) === "1") {
              props.deleteProperty("BRIDGE_BATCH_DIRTY_" + tid);
              LiveRankingEngine.recalculateAndPublishSnapshot(tid, "");
            }
            return { ok: true, tournamentId: tid, dayKey: dayKey, unchanged: true, imported: 0 };
          }

          const imp = TournamentSoftwareAdapter.importPastedMatches({
            tournamentId: tid,
            tournamentClassOverride: tClass,
            rawText: text,
            actor: "browser_bridge_auto",
            dryRun: false,
          });

          if (imp && imp.ok) {
            if (textHash) props.setProperty(hashKey, textHash);
            if (imp.imported > 0) {
              LiveRankingEngine.clearCategoryCaches(tid, seasonId);
              props.setProperty("BRIDGE_BATCH_DIRTY_" + tid, "1");
            }
            if (payload.isLastDay || (imp.imported > 0 && !dateMatch)) {
              props.deleteProperty("BRIDGE_BATCH_DIRTY_" + tid);
              LiveRankingEngine.recalculateAndPublishSnapshot(tid, "");
            }
          }
          return Object.assign({}, imp, { tournamentId: tid, dayKey: dayKey });
        } catch (err) {
          return { ok: false, error: err.message };
        }
      });
    }

    auditLog_(
      "bridge",
      payload.autoImport ? "AUTO_IMPORT_BROWSER_PAGE" : "STAGE_BROWSER_PAGE",
      "BrowserBridge",
      sourceUrl,
      "chars=" +
        text.length +
        (autoImportResult
          ? ", matches=" + (autoImportResult.matchesParsed || 0) + ", imported=" + (autoImportResult.imported || 0)
          : "")
    );
    return {
      ok: true,
      length: text.length,
      chunks: chunkCount,
      autoImport: autoImportResult,
    };
  },

  clearHashesForTournament: function (tournamentId) {
    const tid = String(tournamentId || "").trim();
    if (!tid) return 0;
    const props = PropertiesService.getScriptProperties();
    const keys = props.getKeys();
    const hashPrefix = "BRIDGE_HASH_" + tid + "_";
    const dirtyKey = "BRIDGE_BATCH_DIRTY_" + tid;
    let deleted = 0;
    keys.forEach(function (k) {
      if (k.indexOf(hashPrefix) === 0 || k === dirtyKey) {
        props.deleteProperty(k);
        deleted++;
      }
    });
    return deleted;
  },

  getStaged: function () {
    const cache = CacheService.getScriptCache();
    const rawMeta = cache.get(this.META_KEY);
    if (!rawMeta) {
      return {
        ok: false,
        error:
          "Nothing staged (click the Bookmarklet on tournamentsoftware.com first, or it expired after 6 hours).",
      };
    }
    const meta = JSON.parse(rawMeta);
    const keys = [];
    for (let i = 0; i < (meta.chunkCount || 0); i++) {
      keys.push(this.CHUNK_PREFIX + i);
    }
    const chunks = keys.length ? cache.getAll(keys) : {};
    let fullText = "";
    for (let j = 0; j < keys.length; j++) {
      fullText += chunks[keys[j]] || "";
    }
    return Object.assign({ ok: true, text: fullText }, meta);
  },
};

/** Web App POST endpoint used by the bookmarklet or a permitted external match collector. */
function doPost(e) {
  let result;
  try {
    const body =
      e && e.postData && e.postData.contents
        ? JSON.parse(e.postData.contents)
        : null;
    if (body && body.mode === "list_tournaments") {
      const expected = PropertiesService.getScriptProperties().getProperty("BRIDGE_TOKEN");
      if (!expected || body.token !== expected) {
        result = { ok: false, error: "Invalid token." };
      } else {
        const list = TournamentService.list({})
          .filter(function (t) {
            return Boolean(String(t.source_url || "").trim());
          })
          .map(function (t) {
            const parsed = TournamentSoftwareAdapter.parseTournamentUrl(t.source_url);
            return {
              tournamentId: t.tournament_id,
              name: t.name || t.tournament_id,
              guid: parsed && parsed.ok ? parsed.tournamentGuid.toLowerCase() : "",
              startDate: TournamentSoftwareAdapter.normalizeCairoDateYmd(
                t.start_date || t.planned_start_date || ""
              ),
              endDate: TournamentSoftwareAdapter.normalizeCairoDateYmd(
                t.end_date || t.planned_end_date || ""
              ),
              status: String(t.status || "").toUpperCase(),
            };
          })
          .filter(function (t) {
            return Boolean(t.guid);
          });
        result = { ok: true, tournaments: list };
      }
    } else if (body && body.mode === "entrants_batch") {
      const expected = PropertiesService.getScriptProperties().getProperty("BRIDGE_TOKEN");
      if (!expected || body.token !== expected) {
        result = { ok: false, error: "Invalid token." };
      } else {
        result = LiveRankingEngine.ingestTournamentEntrants(
          body.tournamentId,
          body.entrants || [],
          { sourceUrl: body.sourceUrl || "" }
        );
      }
    } else if (body && body.mode === "matches_batch") {
      const expected = PropertiesService.getScriptProperties().getProperty("BRIDGE_TOKEN");
      if (!expected || body.token !== expected) {
        result = { ok: false, error: "Invalid token." };
      } else {
        result = LiveSyncCollector.ingestNormalizedMatches(
          body.tournamentId,
          body.matches || [],
          {
            dryRun: Boolean(body.dryRun),
            source: body.source || "EXTERNAL_COLLECTOR_WEBHOOK",
            actor: "collector_webhook",
            publishSnapshot: body.publishSnapshot !== false,
          }
        );
      }
    } else {
      result = BrowserBridge.stage(body);
    }
  } catch (err) {
    result = { ok: false, error: "Bad request: " + err.message };
  }
  return ContentService.createTextOutput(JSON.stringify(result)).setMimeType(
    ContentService.MimeType.JSON
  );
}
