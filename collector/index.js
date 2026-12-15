/**
 * ESLI Playwright Collector (Node.js)
 *
 * - Runs in an isolated automation browser context (collector/.state/ts-consent.json),
 *   never touching the user's personal Chrome profile.
 * - Handles the standard public GDPR cookie-consent banner ("Accept Necessary" / "Agree" / "Accept")
 *   and reuses the saved consent state across 5-minute sync runs.
 * - Immediately aborts if any CAPTCHA, Cloudflare Turnstile, or login wall appears.
 * - Extracts all rendered matches for each tournament calendar day and POSTs verified
 *   batches to ESLI's token-protected Web App endpoint (mode: "matches_batch").
 *
 * Usage:
 *   node index.js --test                  # First acceptance test (Dec 10, 2026 -> 3 verified records)
 *   node index.js --sync                  # One-shot historical + live sync for Sporting & Maadi
 *   node index.js --watch                 # Continuous 5-minute sync loop with persistent log
 */

const fs = require("fs");
const path = require("path");
const { chromium } = require("playwright");

const STATE_DIR = path.join(__dirname, ".state");
const LOG_DIR = path.join(__dirname, "logs");
const STORAGE_STATE_PATH = path.join(STATE_DIR, "ts-consent.json");
const SYNC_LOG_PATH = path.join(LOG_DIR, "sync-log.jsonl");

const CONFIG_PATH = path.join(__dirname, "config.json");
let fileConfig = {};
try {
  if (fs.existsSync(CONFIG_PATH)) {
    fileConfig = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) || {};
  }
} catch (err) {
  fileConfig = {};
}

const DEFAULT_TOURNAMENTS = [
  {
    tournamentId: "CAL_2026_MAADI_CLUB",
    guid: String(process.env.MAADI_GUID || fileConfig.maadiGuid || "bf816316-42d7-47dc-bb6a-43f9caf18542").trim().toLowerCase(),
    name: "بطولة نادي المعادي 26-27",
    startDate: "2026-12-04",
    endDate: "2026-12-10",
  },
  {
    tournamentId: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
    guid: String(process.env.SPORTING_GUID || fileConfig.sportingGuid || "95411c4e-7723-4d2c-b166-77d0889ee8a7").trim().toLowerCase(),
    name: "بطولة نادي سبورتنج 26-27",
    startDate: "2026-12-10",
    endDate: "2026-12-15",
  },
];

function ensureDirs() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

function appendSyncLog(entry) {
  ensureDirs();
  fs.appendFileSync(
    SYNC_LOG_PATH,
    JSON.stringify(Object.assign({ loggedAt: new Date().toISOString() }, entry)) + "\n",
    "utf8"
  );
}

function enumerateDateRangeYmd(startIso, endIso) {
  const s = new Date(startIso + "T12:00:00Z");
  const e = new Date(endIso + "T12:00:00Z");
  const out = [];
  for (let d = new Date(s.getTime()); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10).replace(/-/g, ""));
  }
  return out;
}

async function detectAntiBotChallenge(page) {
  const html = await page.content();
  const title = await page.title();
  const markers = [
    /challenges\.cloudflare\.com/i,
    /cf-turnstile/i,
    /g-recaptcha/i,
    /hcaptcha/i,
    /verify you are human/i,
    /just a moment\.\.\./i,
  ];
  return markers.some((re) => re.test(html) || re.test(title));
}

/**
 * Detects and completes the normal public GDPR cookie-consent banner/wall on TournamentSoftware.
 * Prefers "Accept Necessary" / "Necessary" if offered, else "Accept" / "Agree" / "Save".
 */
async function handleCookieConsentIfPresent(page, context) {
  const url = page.url();
  const bodyText = await page.evaluate(() => (document.body ? document.body.innerText : ""));
  const isConsentScreen =
    /cookiewall/i.test(url) ||
    /we request permission for the use of cookies/i.test(bodyText) ||
    /cookie settings/i.test(bodyText);

  if (!isConsentScreen) {
    return { consentNeeded: false, action: "ALREADY_CONSENTED" };
  }

  // Inspect visible buttons / submit inputs on the consent screen
  const candidateSelectors = [
    'button:has-text("Accept necessary")',
    'button:has-text("Accept Necessary")',
    'button:has-text("Only necessary")',
    'button:has-text("Necessary only")',
    'button:has-text("Accept all")',
    'button:has-text("Accept")',
    'button:has-text("Agree")',
    'button:has-text("Save")',
    'button.js-accept-basic',
    'button[type="submit"]',
    'input[type="submit"]',
  ];

  for (const sel of candidateSelectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible())) {
      const label = ((await loc.textContent()) || (await loc.getAttribute("value")) || sel).trim();
      await Promise.all([
        page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {}),
        loc.click(),
      ]);
      await page.waitForTimeout(1000);
      await context.storageState({ path: STORAGE_STATE_PATH });
      return { consentNeeded: true, action: "CLICKED_CONSENT", buttonLabel: label };
    }
  }

  return { consentNeeded: true, action: "NO_CONSENT_BUTTON_FOUND" };
}

function normalizeCategory(raw) {
  const s = String(raw || "").trim().toUpperCase();
  const m = s.match(/\b(BS|GS)\s*U\s*(11|13|15|17|19|23)\b/);
  if (m) return m[1] + "_U" + m[2];
  if (/\bMS\b/.test(s)) return "MS";
  if (/\bWS\b/.test(s)) return "WS";
  return "";
}

function normalizeRound(raw, isQual) {
  const s = String(raw || "").trim().toUpperCase();
  if (/FINAL/.test(s) && !/SEMI|QUARTER/.test(s)) return "FINAL";
  if (/3RD|THIRD|3\/4/.test(s)) return "THIRD_PLACE";
  if (/SEMI/.test(s)) return "SF";
  if (/QUARTER/.test(s)) return "QF";
  if (/ROUND OF 16|\bR16\b/.test(s)) return "R16";
  if (/QUAL.*32|32Q|Q32/.test(s)) return "PRELIM_R32";
  if (/ROUND OF 32|\bR32\b/.test(s)) return isQual ? "PRELIM_R32" : "MD_R32";
  if (/ROUND OF 64|\bR64\b/.test(s)) return "R64";
  if (/ROUND OF 128|\bR128\b/.test(s)) return "R128";
  if (/ROUND OF 256|\bR256\b/.test(s)) return "R256";
  return "";
}

function stripClubAndSeed(line) {
  return String(line || "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\r?\n[\s\S]*$/, "")
    .replace(/\s+-\s+[\s\S]*$/, "")
    .trim();
}

/**
 * Extracts all rendered match records from a loaded TournamentSoftware daily Matches page.
 */
async function extractMatchesFromPage(page, tournamentId, yyyymmdd, sourceUrl) {
  const isoDate = yyyymmdd.slice(0, 4) + "-" + yyyymmdd.slice(4, 6) + "-" + yyyymmdd.slice(6, 8);

  const rawItems = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll(".match, .match-group__item, li.match-group__item"));
    if (cards.length > 0) {
      return cards.map((card) => {
        const text = (card.innerText || "").trim();
        const headerEl = card.querySelector(".match__header, .match__header-title");
        const timeEl = card.querySelector(".match__time, time");
        const courtEl = card.querySelector(".match__location, .match__court");
        const rows = Array.from(card.querySelectorAll(".match__row"));
        const scores = Array.from(card.querySelectorAll(".points__cell, .match__result")).map((el) =>
          (el.innerText || "").trim()
        );
        const h2hLink = card.querySelector('a[href*="head-to-head"], a[href*="match"]');
        return {
          mode: "DOM_CARD",
          header: headerEl ? headerEl.innerText.trim() : "",
          time: timeEl ? timeEl.innerText.trim() : "",
          court: courtEl ? courtEl.innerText.trim() : "",
          players: rows.map((r) => ({
            text: (r.innerText || "").trim(),
            isWinner: r.classList.contains("has-won") || !!r.querySelector(".match__status--won, .icon-check"),
          })),
          scoresText: scores.filter(Boolean).join(" "),
          sourceMatchId: card.getAttribute("data-match-id") || (h2hLink ? h2hLink.getAttribute("href") : "") || "",
          rawText: text,
        };
      });
    }
    return [{ mode: "INNER_TEXT_FALLBACK", rawText: document.body ? document.body.innerText : "" }];
  });

  const matches = [];
  if (rawItems.length === 1 && rawItems[0].mode === "INNER_TEXT_FALLBACK") {
    // Parse standard TournamentSoftware innerText schedule blocks
    const lines = String(rawItems[0].rawText || "")
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    let currentTime = "";
    for (let i = 0; i < lines.length; i++) {
      if (/^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(lines[i])) {
        currentTime = lines[i];
        continue;
      }
      const catId = normalizeCategory(lines[i]);
      if (!catId) continue;
      const isQual = /qualif/i.test(lines[i]);
      const roundCode = normalizeRound(lines[i + 1] || "", isQual);
      if (!roundCode) continue;

      let j = i + 2;
      const players = [];
      let winnerIdx = -1;
      let status = "SCHEDULED";
      const scoreNums = [];

      while (j < lines.length && lines[j] !== "H2H") {
        const cur = lines[j];
        if (normalizeCategory(cur) || /^\d{1,2}:\d{2}\s*(?:AM|PM)$/i.test(cur)) break;
        if (cur === "W") {
          winnerIdx = players.length === 1 ? 0 : 1;
          status = "COMPLETED";
        } else if (/^retired$|^ret\.?$/i.test(cur)) {
          status = "RETIRED";
        } else if (/^walkover$|^w\.?o\.?$/i.test(cur)) {
          status = "WALKOVER";
        } else if (/^withdrawn$|^wd$/i.test(cur)) {
          status = "WITHDRAWN";
        } else if (/^\d{1,2}$/.test(cur)) {
          scoreNums.push(cur);
        } else if (players.length < 2 && cur.length >= 3) {
          players.push(stripClubAndSeed(cur));
        }
        j++;
      }

      if (players.length === 2) {
        const formatted = [];
        for (let s = 0; s + 1 < scoreNums.length; s += 2) {
          formatted.push(scoreNums[s] + "-" + scoreNums[s + 1]);
        }
        const winner = winnerIdx !== -1 ? players[winnerIdx] : "";
        const loser = winnerIdx !== -1 ? players[winnerIdx === 0 ? 1 : 0] : "";
        matches.push({
          tournamentId,
          matchDate: isoDate,
          matchTime: currentTime,
          categoryId: catId,
          roundCode,
          court: "",
          player1: players[0],
          player2: players[1],
          winner,
          loser,
          score: formatted.join(" "),
          status: winner ? status : scoreNums.length ? "LIVE" : "SCHEDULED",
          sourceUrl,
        });
      }
      i = j;
    }
    return matches;
  }

  for (const item of rawItems) {
    const lines = String(item.header || item.rawText || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const catLine = lines.find((l) => normalizeCategory(l)) || "";
    const catId = normalizeCategory(catLine);
    const isQual = /qualif/i.test(catLine);
    const rndLine = lines.find((l) => normalizeRound(l, isQual)) || "";
    const roundCode = normalizeRound(rndLine, isQual);
    if (!catId || item.players.length < 2) continue;

    const p1 = stripClubAndSeed(item.players[0].text);
    const p2 = stripClubAndSeed(item.players[1].text);
    const winner = item.players[0].isWinner ? p1 : item.players[1].isWinner ? p2 : "";
    const loser = winner ? (winner === p1 ? p2 : p1) : "";
    const status = /walkover|w\.?o\.?/i.test(item.rawText)
      ? "WALKOVER"
      : /retired|ret\.?/i.test(item.rawText)
        ? "RETIRED"
        : winner
          ? "COMPLETED"
          : item.scoresText
            ? "LIVE"
            : "SCHEDULED";

    matches.push({
      tournamentId,
      sourceMatchId: item.sourceMatchId,
      matchDate: isoDate,
      matchTime: item.time,
      categoryId: catId,
      roundCode,
      court: item.court,
      player1: p1,
      player2: p2,
      winner,
      loser,
      score: item.scoresText,
      status,
      sourceUrl,
    });
  }

  return matches;
}

async function fetchDayWithPlaywright(context, tournament, yyyymmdd) {
  const targetUrl = `https://www.tournamentsoftware.com/tournament/${tournament.guid}/matches/${yyyymmdd}`;
  const page = await context.newPage();
  const observedJsonEndpoints = [];

  page.on("response", (res) => {
    const ct = res.headers()["content-type"] || "";
    if (/application\/json/i.test(ct)) {
      observedJsonEndpoints.push({ url: res.url(), status: res.status() });
    }
  });

  try {
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });

    if (await detectAntiBotChallenge(page)) {
      throw new Error("BLOCKED_ANTI_BOT: CAPTCHA or anti-bot challenge detected; halting per policy.");
    }

    const consent = await handleCookieConsentIfPresent(page, context);
    if (consent.consentNeeded) {
      await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });
    }

    if (await detectAntiBotChallenge(page)) {
      throw new Error("BLOCKED_ANTI_BOT: CAPTCHA or anti-bot challenge detected after consent; halting.");
    }

    const matches = await extractMatchesFromPage(page, tournament.tournamentId, yyyymmdd, targetUrl);
    return {
      ok: true,
      date: yyyymmdd,
      sourceUrl: targetUrl,
      consent,
      matchesCount: matches.length,
      observedJsonEndpoints,
      matches,
    };
  } finally {
    await page.close();
  }
}

async function pushBatchToEsli(tournamentId, matches) {
  const endpoint = process.env.ESLI_WEBAPP_URL || fileConfig.webAppUrl;
  const token = process.env.ESLI_BRIDGE_TOKEN || fileConfig.bridgeToken;
  if (!endpoint || !token) {
    return { ok: false, skipped: true, reason: "Set ESLI_WEBAPP_URL & ESLI_BRIDGE_TOKEN (or collector/config.json) to push to Google Sheets." };
  }
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({
      token,
      mode: "matches_batch",
      tournamentId,
      source: "PLAYWRIGHT_COLLECTOR",
      matches,
    }),
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch (err) {
    return { ok: res.ok, status: res.status, raw: text.slice(0, 300) };
  }
}

async function openAutomationContext(browser) {
  ensureDirs();
  const opts = {
    locale: "en-US",
    timezoneId: "Africa/Cairo",
  };
  if (fs.existsSync(STORAGE_STATE_PATH)) {
    opts.storageState = STORAGE_STATE_PATH;
  }
  return browser.newContext(opts);
}

async function runAcceptanceTest() {
  const browser = await chromium.launch({ headless: process.env.HEADLESS !== "false" });
  try {
    const context = await openAutomationContext(browser);
    const sporting = DEFAULT_TOURNAMENTS[DEFAULT_TOURNAMENTS.length - 1];
    const result = await fetchDayWithPlaywright(context, sporting, "20261210");
    console.log(
      JSON.stringify(
        {
          ok: result.ok && result.matchesCount >= 3,
          date: result.date,
          sourceUrl: result.sourceUrl,
          consent: result.consent,
          totalMatchesExtracted: result.matchesCount,
          observedJsonEndpoints: result.observedJsonEndpoints,
          sampleThreeMatches: result.matches.slice(0, 3),
        },
        null,
        2
      )
    );
    await context.close();
  } finally {
    await browser.close();
  }
}

function getCairoTodayYmd(offsetDays) {
  const d = new Date(Date.now() + (offsetDays || 0) * 86400000);
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Cairo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    })
      .format(d)
      .replace(/-/g, "");
  } catch (err) {
    return new Date(d.getTime() + 2 * 3600000).toISOString().slice(0, 10).replace(/-/g, "");
  }
}

async function fetchTournamentsFromEsli() {
  const endpoint = process.env.ESLI_WEBAPP_URL || fileConfig.webAppUrl;
  const token = process.env.ESLI_BRIDGE_TOKEN || fileConfig.bridgeToken;
  if (!endpoint || !token) return null;
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "text/plain" },
      body: JSON.stringify({ token, mode: "list_tournaments" }),
    });
    const data = await res.json();
    if (data && data.ok && Array.isArray(data.tournaments) && data.tournaments.length > 0) {
      return data.tournaments;
    }
  } catch (err) {
    // Fallback to DEFAULT_TOURNAMENTS
  }
  return null;
}

/**
 * Discovers all /matches/YYYYMMDD day tabs directly from the tournament's public Matches page
 * (automatically covering every day up to Finals without relying on hardcoded dates).
 */
async function discoverTournamentDaysFromPage(context, tournament) {
  const baseMatchesUrl = `https://www.tournamentsoftware.com/tournament/${tournament.guid}/matches`;
  const page = await context.newPage();
  try {
    await page.goto(baseMatchesUrl, { waitUntil: "networkidle", timeout: 30000 });
    if (await detectAntiBotChallenge(page)) {
      throw new Error("BLOCKED_ANTI_BOT: CAPTCHA or anti-bot challenge detected; halting.");
    }
    const consent = await handleCookieConsentIfPresent(page, context);
    if (consent.consentNeeded) {
      await page.goto(baseMatchesUrl, { waitUntil: "networkidle", timeout: 30000 });
    }
    const discovered = await page.evaluate(() => {
      const links = Array.from(document.querySelectorAll("a[href]"))
        .map((a) => a.getAttribute("href") || "")
        .map((h) => {
          const m = h.match(/\/matches\/(\d{8})/i);
          return m ? m[1] : "";
        })
        .filter(Boolean);
      return Array.from(new Set(links)).sort();
    });
    return discovered;
  } catch (err) {
    return [];
  } finally {
    await page.close();
  }
}

function normalizeEventCategoryName(raw) {
  const s = String(raw || "").trim().toUpperCase().replace(/\s+/g, " ");
  if (!s || /MASTER|VETERAN|35\+|40\+|45\+|50\+|55\+|60\+|DOUBLE/i.test(s)) return "";
  const m = s.match(/\b(BS|GS|BOYS|GIRLS|BU|GU|B|G)\s*[-]?\s*U?\s*(11|13|15|17|19|23)\b/);
  if (m) {
    const prefix = m[1].startsWith("G") ? "GS" : "BS";
    return prefix + "_U" + m[2];
  }
  if (/\b(MS|MEN'?S?\s*SINGLES?|MEN)\b/.test(s) && !/WOMEN/.test(s)) return "MS";
  if (/\b(WS|WOMEN'?S?\s*SINGLES?|WOMEN|LADIES)\b/.test(s)) return "WS";
  return "";
}

/**
 * Extracts published tournament entrants per category from TournamentSoftware
 * (/sport/events.aspx?id={GUID} -> /sport/event.aspx?id={GUID}&event={N}).
 */
async function extractTournamentEntrants(context, tournament) {
  const eventsUrl = `https://www.tournamentsoftware.com/sport/events.aspx?id=${tournament.guid}`;
  const page = await context.newPage();
  const entrants = [];
  try {
    await page.goto(eventsUrl, { waitUntil: "networkidle", timeout: 30000 });
    if (await detectAntiBotChallenge(page)) {
      throw new Error("BLOCKED_ANTI_BOT: CAPTCHA or anti-bot challenge detected on events page; halting.");
    }
    const consent = await handleCookieConsentIfPresent(page, context);
    if (consent.consentNeeded) {
      await page.goto(eventsUrl, { waitUntil: "networkidle", timeout: 30000 });
    }

    const eventLinks = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('a[href*="event.aspx"]'))
        .map((a) => ({
          href: a.href,
          text: (a.textContent || "").trim(),
        }))
        .filter((x) => x.href && x.text);
    });

    const seenEventUrls = new Set();
    const targets = [];
    for (const link of eventLinks) {
      const catId = normalizeEventCategoryName(link.text);
      if (!catId || seenEventUrls.has(link.href)) continue;
      seenEventUrls.add(link.href);
      targets.push({ catId, url: link.href });
    }

    for (const target of targets) {
      try {
        await page.goto(target.url, { waitUntil: "networkidle", timeout: 25000 });
        if (await detectAntiBotChallenge(page)) {
          throw new Error("BLOCKED_ANTI_BOT: CAPTCHA detected on event entries page; halting.");
        }
        const rows = await page.evaluate(() => {
          const out = [];
          const trs = Array.from(document.querySelectorAll("table.ruler tbody tr, table.admintable tbody tr, table tbody tr"));
          for (const tr of trs) {
            const pLink = tr.querySelector('a[href*="player.aspx"], a[href*="/player/"]');
            if (!pLink) continue;
            const rawName = (pLink.textContent || "").trim();
            if (!rawName) continue;
            const clubLink = tr.querySelector('a[href*="club.aspx"]');
            const clubName = clubLink ? (clubLink.textContent || "").trim() : "";
            const cells = Array.from(tr.querySelectorAll("td")).map((td) => (td.textContent || "").trim());
            const seedCell = cells.find((c) => /^\d+(\/\d+)?$/.test(c)) || "";
            out.push({ rawName, clubName, seedText: seedCell });
          }
          if (out.length > 0) return out;

          // Fallback: modern list layout (.list__item or player links)
          const pLinks = Array.from(document.querySelectorAll('a[href*="player.aspx"], a[href*="/player/"]'));
          for (const a of pLinks) {
            const rawName = (a.textContent || "").trim();
            if (rawName) out.push({ rawName, clubName: "", seedText: "" });
          }
          return out;
        });

        for (const r of rows) {
          const cleanName = r.rawName
            .replace(/\r?\n[\s\S]*$/, "")
            .replace(/\[[^\]]*\]/g, "")
            .replace(/\s+-\s+[\s\S]*$/, "")
            .replace(/\s+/g, " ")
            .trim();
          if (!cleanName) continue;
          entrants.push({
            categoryId: target.catId,
            playerName: cleanName,
            clubName: r.clubName || "",
            seedText: r.seedText || "",
            sourceUrl: target.url,
          });
        }
      } catch (eventErr) {
        if (/BLOCKED_ANTI_BOT/i.test(String(eventErr.message || ""))) throw eventErr;
      }
    }
    return { ok: true, sourceUrl: eventsUrl, categoriesFound: targets.length, entrants };
  } catch (err) {
    return { ok: false, sourceUrl: eventsUrl, error: err.message, entrants };
  } finally {
    await page.close();
  }
}

async function pushEntrantsToEsli(tournamentId, entrants, sourceUrl) {
  const endpoint = process.env.ESLI_WEBAPP_URL || fileConfig.webAppUrl;
  const token = process.env.ESLI_BRIDGE_TOKEN || fileConfig.bridgeToken;
  if (!endpoint || !token) {
    return { ok: false, skipped: true, reason: "ESLI_WEBAPP_URL or ESLI_BRIDGE_TOKEN not set." };
  }
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({
      token,
      mode: "entrants_batch",
      tournamentId,
      sourceUrl: sourceUrl || "",
      entrants,
    }),
  });
  return res.json();
}

async function runSyncOnce(options) {
  const opts = options || {};
  const liveOnly = Boolean(opts.liveOnly);
  const entrantsOnly = Boolean(opts.entrantsOnly);
  const todayYmd = getCairoTodayYmd(0);
  const yesterdayYmd = getCairoTodayYmd(-1);
  const tomorrowYmd = getCairoTodayYmd(1);

  const dynamicList = await fetchTournamentsFromEsli();
  const tournaments = dynamicList || DEFAULT_TOURNAMENTS;

  const browser = await chromium.launch({ headless: process.env.HEADLESS !== "false" });
  const summary = [];
  try {
    const context = await openAutomationContext(browser);
    for (const trn of tournaments) {
      const endYmd = String(trn.endDate || "").replace(/-/g, "");
      if (liveOnly && !entrantsOnly && endYmd && endYmd < yesterdayYmd && trn.status !== "ACTIVE") {
        continue;
      }

      // On full sweep or entrantsOnly, also pull published entrants for seeding (Top-16 direct MD32)
      let entrantsPushRes = null;
      let entrantsCount = 0;
      if ((!liveOnly || entrantsOnly) && trn.guid) {
        const entRes = await extractTournamentEntrants(context, trn);
        entrantsCount = entRes.entrants.length;
        if (entrantsCount > 0) {
          entrantsPushRes = await pushEntrantsToEsli(trn.tournamentId, entRes.entrants, entRes.sourceUrl);
        } else {
          entrantsPushRes = { ok: entRes.ok, stored: 0, note: entRes.error || "No entrants published yet." };
        }
      }

      if (entrantsOnly) {
        const record = {
          mode: "ENTRANTS_ONLY",
          tournamentId: trn.tournamentId,
          name: trn.name,
          entrantsCount,
          entrantsPushRes,
        };
        appendSyncLog(record);
        summary.push(record);
        continue;
      }

      // Dynamically discover actual tournament day tabs from the page; fallback to startDate..endDate
      let days = await discoverTournamentDaysFromPage(context, trn);
      if (!days.length) {
        days = enumerateDateRangeYmd(trn.startDate, trn.endDate);
      }
      if (liveOnly) {
        days = days.filter((d) => d === yesterdayYmd || d === todayYmd || d === tomorrowYmd);
        if (!days.length) continue;
      }

      const allMatches = [];
      const dayStats = [];
      for (const ymd of days) {
        try {
          const dayRes = await fetchDayWithPlaywright(context, trn, ymd);
          allMatches.push(...dayRes.matches);
          dayStats.push({ date: ymd, ok: true, count: dayRes.matchesCount });
        } catch (err) {
          dayStats.push({ date: ymd, ok: false, error: err.message });
        }
      }
      const pushRes = await pushBatchToEsli(trn.tournamentId, allMatches);
      const record = {
        mode: liveOnly ? "LIVE_5MIN" : "FULL_SWEEP",
        tournamentId: trn.tournamentId,
        name: trn.name,
        totalExtracted: allMatches.length,
        entrantsCount,
        entrantsPushRes,
        dayStats,
        pushRes,
      };
      appendSyncLog(record);
      summary.push(record);
    }
    await context.close();
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify({ ok: true, syncedAt: new Date().toISOString(), summary }, null, 2));
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--test")) {
    await runAcceptanceTest();
  } else if (args.includes("--entrants")) {
    await runSyncOnce({ entrantsOnly: true });
  } else if (args.includes("--live")) {
    await runSyncOnce({ liveOnly: true });
  } else if (args.includes("--watch")) {
    await runSyncOnce({ liveOnly: false });
    let tickCount = 0;
    let isRunning = false;
    setInterval(async () => {
      if (isRunning) return;
      isRunning = true;
      tickCount++;
      try {
        // Every 12th tick (1 hour) do a full sweep; otherwise sync today & yesterday in ~3s
        await runSyncOnce({ liveOnly: tickCount % 12 !== 0 });
      } catch (err) {
        appendSyncLog({ ok: false, error: err.message });
      } finally {
        isRunning = false;
      }
    }, 5 * 60 * 1000);
  } else {
    await runSyncOnce({ liveOnly: false });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
