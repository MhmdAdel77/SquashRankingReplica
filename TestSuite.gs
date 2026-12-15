/**
 * Automated Unit Test Suite for Egyptian Squash Live Intelligence (ESLI).
 * Pure, zero-dependency Google Apps Script V8 tests runnable via runAllTests().
 */
const TestSuite = {
  assertEqual_: function(actual, expected, message) {
    if (actual !== expected) {
      throw new Error(
        (message || "Assertion failed") +
          " | expected: " +
          JSON.stringify(expected) +
          ", actual: " +
          JSON.stringify(actual)
      );
    }
  },

  assertClose_: function(actual, expected, tolerance, message) {
    const tol = typeof tolerance === "number" ? tolerance : 1e-6;
    if (Math.abs(Number(actual) - Number(expected)) > tol) {
      throw new Error(
        (message || "Numeric assertion failed") +
          " | expected: " +
          expected +
          " (+/-" +
          tol +
          "), actual: " +
          actual
      );
    }
  },

  assertTrue_: function(condition, message) {
    if (!condition) {
      throw new Error(message || "Expected condition to be true");
    }
  },

  assertThrows_: function(fn, expectedSubstring, message) {
    let threw = false;
    try {
      fn();
    } catch (err) {
      threw = true;
      if (expectedSubstring && String(err.message).indexOf(expectedSubstring) === -1) {
        throw new Error(
          (message || "Thrown error mismatch") +
            " | expected substring: '" +
            expectedSubstring +
            "', actual: '" +
            err.message +
            "'"
        );
      }
    }
    if (!threw) {
      throw new Error(message || "Expected function to throw an error");
    }
  },

  makeTournaments_: function(pointsList) {
    return pointsList.map(function(pts, idx) {
      return {
        tournamentId: "T_" + (idx + 1),
        name: "Tournament " + (idx + 1),
        points: pts,
        date: "2026-09-" + String(idx + 1).padStart(2, "0"),
      };
    });
  },

  tests_: function() {
    const self = this;
    return [
      {
        name: "Rule A: 0 to 4 tournaments divide by 4 plus conduct points",
        fn: function() {
          const r0 = RankingRulesEngine.calculateScore({
            tournaments: [],
            conductPoints: 20,
          });
          self.assertEqual_(r0.ruleApplied, "RULE_A_FIRST_FOUR");
          self.assertEqual_(r0.divisor, 4);
          self.assertEqual_(r0.averagePoints, 0);
          self.assertEqual_(r0.finalRankingScore, 20);

          const r1 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1000]),
            conductPoints: 10,
          });
          self.assertEqual_(r1.divisor, 4);
          self.assertEqual_(r1.averagePoints, 250);
          self.assertEqual_(r1.finalRankingScore, 260);

          const r2 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1000, 600]),
            conductPoints: 0,
          });
          self.assertEqual_(r2.averagePoints, 400);
          self.assertEqual_(r2.finalRankingScore, 400);

          const r3 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1000, 600, 400]),
            conductPoints: 5,
          });
          self.assertEqual_(r3.averagePoints, 500);
          self.assertEqual_(r3.finalRankingScore, 505);

          const r4 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([3000, 2250, 1685, 950]),
            conductPoints: 15,
          });
          self.assertEqual_(r4.ruleApplied, "RULE_A_FIRST_FOUR");
          self.assertEqual_(r4.excludedLowestCount, 0);
          self.assertEqual_(r4.totalCountedPoints, 7885);
          self.assertClose_(r4.averagePoints, 1971.25, 0.001);
          self.assertClose_(r4.finalRankingScore, 1986.25, 0.001);
        },
      },
      {
        name: "Rule B: 5th through 8th tournaments drop 1 lowest and average remaining",
        fn: function() {
          const r5 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1000, 800, 600, 400, 100]),
            conductPoints: 10,
          });
          self.assertEqual_(r5.ruleApplied, "RULE_B_FIVE_TO_EIGHT");
          self.assertEqual_(r5.excludedLowestCount, 1);
          self.assertEqual_(r5.excludedTournaments[0].points, 100);
          self.assertEqual_(r5.countedTournamentCount, 4);
          self.assertEqual_(r5.divisor, 4);
          self.assertEqual_(r5.totalCountedPoints, 2800);
          self.assertEqual_(r5.averagePoints, 700);
          self.assertEqual_(r5.finalRankingScore, 710);

          const r6 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1200, 1000, 800, 600, 400, 50]),
            conductPoints: 0,
          });
          self.assertEqual_(r6.excludedLowestCount, 1);
          self.assertEqual_(r6.countedTournamentCount, 5);
          self.assertEqual_(r6.divisor, 5);
          self.assertEqual_(r6.averagePoints, 800);

          const r7 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([700, 700, 700, 700, 700, 700, 10]),
            conductPoints: 25,
          });
          self.assertEqual_(r7.countedTournamentCount, 6);
          self.assertEqual_(r7.divisor, 6);
          self.assertEqual_(r7.finalRankingScore, 725);

          const r8 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([900, 800, 700, 600, 500, 400, 300, 20]),
            conductPoints: 0,
          });
          self.assertEqual_(r8.ruleApplied, "RULE_B_FIVE_TO_EIGHT");
          self.assertEqual_(r8.excludedLowestCount, 1);
          self.assertEqual_(r8.countedTournamentCount, 7);
          self.assertEqual_(r8.divisor, 7);
          self.assertEqual_(r8.averagePoints, 600);
        },
      },
      {
        name: "Rule C: 9th+ tournaments drop 2 lowest and average remaining",
        fn: function() {
          const r9 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([900, 800, 700, 600, 500, 400, 300, 50, 25]),
            conductPoints: 10,
          });
          self.assertEqual_(r9.ruleApplied, "RULE_C_NINE_PLUS");
          self.assertEqual_(r9.excludedLowestCount, 2);
          self.assertEqual_(r9.excludedTournaments[0].points, 25);
          self.assertEqual_(r9.excludedTournaments[1].points, 50);
          self.assertEqual_(r9.countedTournamentCount, 7);
          self.assertEqual_(r9.divisor, 7);
          self.assertEqual_(r9.totalCountedPoints, 4200);
          self.assertEqual_(r9.averagePoints, 600);
          self.assertEqual_(r9.finalRankingScore, 610);

          const r10 = RankingRulesEngine.calculateScore({
            tournaments: self.makeTournaments_([1000, 900, 800, 700, 600, 500, 400, 300, 100, 50]),
            conductPoints: 0,
          });
          self.assertEqual_(r10.excludedLowestCount, 2);
          self.assertEqual_(r10.countedTournamentCount, 8);
          self.assertEqual_(r10.divisor, 8);
          self.assertEqual_(r10.averagePoints, 650);
        },
      },
      {
        name: "Conduct points: positive, zero, and negative conduct adjustments",
        fn: function() {
          const base = self.makeTournaments_([400, 400, 400, 400]);
          const pos = RankingRulesEngine.calculateScore({ tournaments: base, conductPoints: 35 });
          const zero = RankingRulesEngine.calculateScore({ tournaments: base, conductPoints: 0 });
          const neg = RankingRulesEngine.calculateScore({ tournaments: base, conductPoints: -25 });
          self.assertEqual_(pos.finalRankingScore, 435);
          self.assertEqual_(zero.finalRankingScore, 400);
          self.assertEqual_(neg.finalRankingScore, 375);
        },
      },
      {
        name: "GOLD points table: exact verification of all 55 class-round combinations",
        fn: function() {
          const expected = {
            FIRST: [3000, 2250, 1685, 950, 535],
            SECOND: [2250, 1685, 1265, 710, 400],
            THIRD: [1685, 1265, 950, 535, 300],
            FOURTH: [1265, 950, 710, 400, 225],
            QF: [950, 710, 535, 300, 170],
            R16: [710, 535, 400, 225, 125],
            MD_R32: [535, 400, 300, 170, 95],
            PRELIM_R32: [400, 300, 225, 125, 70],
            R64: [300, 225, 170, 95, 55],
            R128: [225, 170, 125, 70, 30],
            R256: [170, 125, 95, 55, 10],
          };
          const classes = ["REPUBLIC", "EGYPT_CUP", "REGIONS", "CLUB_TIER_1", "CLUB_TIER_2"];
          Object.keys(expected).forEach(function(roundCode) {
            classes.forEach(function(cls, idx) {
              const res = TournamentPointsService.getPoints({
                tournamentClass: cls,
                roundCode: roundCode,
                matchStatus: APP.MATCH_STATUSES.COMPLETED,
              });
              self.assertTrue_(res.ok, "Expected ok for " + cls + " " + roundCode);
              self.assertEqual_(
                res.points,
                expected[roundCode][idx],
                "GOLD mismatch for " + cls + " / " + roundCode
              );
            });
          });
        },
      },
      {
        name: "Main Draw R32 vs Preliminary R32 strict distinction",
        fn: function() {
          const md = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "MD_R32",
          });
          const prelim = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "PRELIM_R32",
          });
          self.assertEqual_(md.points, 535);
          self.assertEqual_(md.drawType, "MAIN");
          self.assertEqual_(prelim.points, 400);
          self.assertEqual_(prelim.drawType, "QUALIFYING");

          const ambiguous = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "R32",
          });
          self.assertEqual_(ambiguous.ok, false, "Ambiguous R32 without drawType must fail");
          self.assertEqual_(ambiguous.points, null);

          const resolvedMain = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "R32",
            drawType: "MAIN",
          });
          const resolvedQual = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "R32",
            drawType: "QUALIFYING",
          });
          self.assertEqual_(resolvedMain.points, 535);
          self.assertEqual_(resolvedQual.points, 400);

          const mismatch = TournamentPointsService.getPoints({
            tournamentClass: "REPUBLIC",
            roundCode: "MD_R32",
            drawType: "QUALIFYING",
          });
          self.assertEqual_(mismatch.ok, false, "MD_R32 with QUALIFYING drawType must fail");
        },
      },
      {
        name: "Unconfirmed or non-GOLD tournament class must not auto-apply GOLD points",
        fn: function() {
          const unconfirmed = TournamentPointsService.getPoints({
            tournamentClass: "UNCONFIRMED",
            roundCode: "FIRST",
          });
          self.assertEqual_(unconfirmed.ok, false);
          self.assertEqual_(unconfirmed.points, null);
          self.assertEqual_(unconfirmed.verified, false);
        },
      },
      {
        name: "Exceptional and non-completed match statuses handled safely",
        fn: function() {
          const scheduled = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.SCHEDULED,
          });
          self.assertEqual_(scheduled.points, null);
          self.assertEqual_(scheduled.isFinal, false);

          const live = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.LIVE,
          });
          self.assertEqual_(live.points, null);

          const walkoverPending = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.WALKOVER,
          });
          self.assertEqual_(walkoverPending.verified, false);
          self.assertEqual_(walkoverPending.points, null);

          const walkoverConfigured = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.WALKOVER,
            statusPolicy: { walkoverMode: "FULL_ROUND_POINTS" },
          });
          self.assertEqual_(walkoverConfigured.points, 710);

          const retired = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.RETIRED,
          });
          self.assertEqual_(retired.points, 710);
          self.assertEqual_(retired.verified, false);

          const withdrawn = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.WITHDRAWN,
            statusPolicy: { withdrawnMode: "ZERO" },
          });
          self.assertEqual_(withdrawn.points, 0);

          const dq = TournamentPointsService.getPoints({
            tournamentClass: "EGYPT_CUP",
            roundCode: "QF",
            matchStatus: APP.MATCH_STATUSES.DISQUALIFIED,
          });
          self.assertEqual_(dq.points, 0);
          self.assertEqual_(dq.verified, false);
        },
      },
      {
        name: "Duplicate player codes: SAME_CATEGORY, CROSS_CATEGORY, POSSIBLE_DATA_ERROR",
        fn: function() {
          const fixtureRecords = [
            // CROSS_CATEGORY (valid)
            { sourceRow: 3, rank: 1, category: "BS U13", playerName: "أحمد علي", playerCode: "EGY1001", club: "الجزيرة", birthDate: "2014-05-10", totalPoints: 1200 },
            { sourceRow: 260, rank: 8, category: "BS U15", playerName: "أحمد علي", playerCode: "EGY1001", club: "الجزيرة", birthDate: "2014-05-10", totalPoints: 650 },
            // SAME_CATEGORY (same code twice in GS U15)
            { sourceRow: 500, rank: 12, category: "GS U15", playerName: "مريم حسن", playerCode: "EGY2002", club: "سبورتنج", birthDate: "2012-03-01", totalPoints: 500 },
            { sourceRow: 501, rank: 15, category: "GS U15", playerName: "مريم حسن", playerCode: "EGY2002", club: "سبورتنج", birthDate: "2012-03-01", totalPoints: 450 },
            // POSSIBLE_DATA_ERROR (conflicting name/gender across occurrences)
            { sourceRow: 700, rank: 4, category: "BS U17", playerName: "عمر طارق", playerCode: "EGY3003", club: "الزهور", birthDate: "2010-01-12", totalPoints: 900 },
            { sourceRow: 900, rank: 7, category: "GS U17", playerName: "نور طارق", playerCode: "EGY3003", club: "الزهور", birthDate: "2010-08-20", totalPoints: 700 },
          ];

          const report = classifyDuplicatePlayerRecords(fixtureRecords);
          self.assertEqual_(report.uniqueCodes, 3);
          self.assertEqual_(report.duplicateCodesCount, 3);
          self.assertEqual_(report.sameCategoryDuplicates, 1);
          self.assertEqual_(report.crossCategoryDuplicates, 1);
          self.assertEqual_(report.possibleDataErrorDuplicates, 1);
          self.assertEqual_(report.possibleDataErrorItems[0].code, "EGY3003");
        },
      },
      {
        name: "AgeEligibilityService: same/older allowed, younger blocked, unconfigured cutoff pending",
        fn: function() {
          const pending = AgeEligibilityService.evaluateEligibility({
            birthDate: "2016-05-01",
            participationCategory: "BS U11",
            seasonAgeReferenceDate: "",
          });
          self.assertEqual_(pending.allowed, null);
          self.assertEqual_(pending.status, "PENDING_REGULATION_CUTOFF");

          const u11InU11 = AgeEligibilityService.evaluateEligibility({
            eligibleBaseAgeGroup: "U11",
            participationCategory: "BS U11",
          });
          const u11InU15 = AgeEligibilityService.evaluateEligibility({
            eligibleBaseAgeGroup: "U11",
            participationCategory: "BS U15",
          });
          const u15InU11 = AgeEligibilityService.evaluateEligibility({
            eligibleBaseAgeGroup: "U15",
            participationCategory: "BS U11",
          });
          const u15InU13 = AgeEligibilityService.evaluateEligibility({
            eligibleBaseAgeGroup: "U15",
            participationCategory: "BS U13",
          });

          self.assertEqual_(u11InU11.allowed, true);
          self.assertEqual_(u11InU15.allowed, true);
          self.assertEqual_(u15InU11.allowed, false);
          self.assertEqual_(u15InU13.allowed, false);

          const computedAge = AgeEligibilityService.evaluateEligibility({
            birthDate: "2014-06-01",
            seasonAgeReferenceDate: "2026-09-01",
            participationCategory: "BS U13",
          });
          self.assertEqual_(computedAge.actualAge, 12);
          self.assertEqual_(computedAge.eligibleBaseAgeGroup, "U13");
          self.assertEqual_(computedAge.allowed, true);
        },
      },
      {
        name: "Tournament replacement accounting & non-counting events in provisional recalculation",
        fn: function() {
          const historical = [
            { tournamentId: "ALEX", name: "Alexandria", points: 1000 },
            { tournamentId: "GEZIRA", name: "El Gezira", points: 800 },
            { tournamentId: "ZOHOUR", name: "El Zohour", points: 600 },
            { tournamentId: "EGYPT_CUP", name: "Egypt Cup", points: 400 },
          ];

          // Replacing EGYPT_CUP 400 -> 1200 keeps count at 4 (avg goes from 700 to 900)
          const replaced = RankingRulesEngine.calculateWithProvisionalTournament({
            historicalTournaments: historical,
            provisionalTournament: {
              tournamentId: "EGYPT_CUP_2026",
              replacesTournamentId: "EGYPT_CUP",
              name: "Egypt Cup 2026",
              points: 1200,
            },
            conductPoints: 0,
          });
          self.assertEqual_(replaced.replacementApplied, true);
          self.assertEqual_(replaced.official.averagePoints, 700);
          self.assertEqual_(replaced.provisional.eligibleTournamentCount, 4);
          self.assertEqual_(replaced.provisional.averagePoints, 900);
          self.assertEqual_(replaced.pointsDelta, 200);

          // Adding a 5th provisional tournament triggers Rule B (drops lowest 400 -> avg of 4 remaining)
          const added = RankingRulesEngine.calculateWithProvisionalTournament({
            historicalTournaments: historical,
            provisionalTournament: {
              tournamentId: "NEW_OPEN",
              name: "New Open",
              points: 1200,
            },
            conductPoints: 0,
          });
          self.assertEqual_(added.replacementApplied, false);
          self.assertEqual_(added.provisional.ruleApplied, "RULE_B_FIVE_TO_EIGHT");
          self.assertEqual_(added.provisional.averagePoints, 900);

          // Non-eligible tournament leaves score unchanged
          const nonEligible = RankingRulesEngine.calculateWithProvisionalTournament({
            historicalTournaments: historical,
            provisionalTournament: {
              tournamentId: "EXHIBITION",
              name: "Exhibition",
              points: 3000,
              countsTowardRanking: false,
            },
            conductPoints: 0,
          });
          self.assertEqual_(nonEligible.provisional.averagePoints, 700);
          self.assertEqual_(nonEligible.pointsDelta, 0);
        },
      },
      {
        name: "Category ranking recalculation, unique sequential ranks & younger-player tie-breaker",
        fn: function() {
          const ranked = RankingRulesEngine.rankPlayers([
            { playerId: "P1", score: 800, birthDate: "2016-05-30", previousRank: 1 },
            { playerId: "P2", score: 950, birthDate: "2016-01-10", previousRank: 3 },
            { playerId: "P3", score: 800, birthDate: "2017-07-10", previousRank: 2 },
            { playerId: "P4", score: 600, birthDate: "2016-09-01", previousRank: 4 },
          ]);

          self.assertEqual_(ranked[0].playerId, "P2");
          self.assertEqual_(ranked[0].currentRank, 1);
          self.assertEqual_(ranked[0].rankChange, 2); // 3 -> 1 (+2)
          self.assertEqual_(ranked[0].movement, "UP");

          // Exact tie at 800: P3 (born 2017-07-10, younger) ranks #2 above P1 (born 2016-05-30) #3 — no duplicate ranks
          self.assertEqual_(ranked[1].playerId, "P3");
          self.assertEqual_(ranked[1].currentRank, 2);
          self.assertEqual_(ranked[1].rankChange, 0);
          self.assertEqual_(ranked[1].movement, "UNCHANGED");

          self.assertEqual_(ranked[2].playerId, "P1");
          self.assertEqual_(ranked[2].currentRank, 3);
          self.assertEqual_(ranked[2].rankChange, -2); // 1 -> 3 (-2)
          self.assertEqual_(ranked[2].movement, "DOWN");

          self.assertEqual_(ranked[3].currentRank, 4);
        },
      },
      {
        name: "Security guard: official source spreadsheet is strictly read-only",
        fn: function() {
          self.assertThrows_(
            function() {
              SecurityService.assertNotSourceSpreadsheet(APP.SOURCE_SPREADSHEET_ID);
            },
            "SECURITY VIOLATION",
            "Must reject writes targeting the official source spreadsheet ID"
          );

          // Separate application DB ID must succeed without throwing
          SecurityService.assertNotSourceSpreadsheet("APP_DB_SPREADSHEET_123");
        },
      },
      {
        name: "DrawProgressionEngine: winner advances from PRELIM_R32 to MD_R32 and resolves next opponent",
        fn: function() {
          const result = DrawProgressionEngine.evaluateBracket({
            tournamentClass: "CLUB_TIER_2",
            matches: [
              {
                match_id: "M_PRELIM_1",
                round_code: "PRELIM_R32",
                player1_id: "PLR_100",
                player2_id: "PLR_101",
                status: "COMPLETED",
                winner_id: "PLR_100",
                loser_id: "PLR_101",
                next_match_id: "M_MD32_1",
                next_slot: 1,
              },
              {
                match_id: "M_PRELIM_2",
                round_code: "PRELIM_R32",
                player1_id: "PLR_102",
                player2_id: "PLR_103",
                status: "SCHEDULED",
                next_match_id: "M_MD32_1",
                next_slot: 2,
              },
              {
                match_id: "M_MD32_1",
                round_code: "MD_R32",
                status: "SCHEDULED",
              },
            ],
          });

          const winner = result.playerProgress["PLR_100"];
          const loser = result.playerProgress["PLR_101"];

          self.assertEqual_(winner.currentStatus, "ACTIVE");
          self.assertEqual_(winner.highestStageReached, "MD_R32");
          self.assertEqual_(winner.provisionalPoints, 95); // Club Tier 2 MD_R32 = 95
          self.assertEqual_(winner.nextOpponentLabel, "Winner of Match M_PRELIM_2");

          self.assertEqual_(loser.currentStatus, "ELIMINATED");
          self.assertEqual_(loser.provisionalPoints, 70); // Club Tier 2 PRELIM_R32 = 70
          self.assertEqual_(loser.finalPoints, 70);
        },
      },
      {
        name: "TournamentSoftwareAdapter: parses tournament GUID and builds public URLs",
        fn: function() {
          const parsed = TournamentSoftwareAdapter.parseTournamentUrl(
            "https://www.tournamentsoftware.com/tournament/95411C4E-7723-4D2C-B166-77D0889EE8A7"
          );
          self.assertEqual_(parsed.ok, true);
          self.assertEqual_(parsed.tournamentGuid, "95411C4E-7723-4D2C-B166-77D0889EE8A7");
          self.assertEqual_(parsed.tournamentId, "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7");
          self.assertEqual_(
            parsed.drawsUrl,
            "https://www.tournamentsoftware.com/sport/draws.aspx?id=95411C4E-7723-4D2C-B166-77D0889EE8A7"
          );
          self.assertEqual_(
            parsed.matchesUrlForDate("20261213"),
            "https://www.tournamentsoftware.com/sport/matches.aspx?id=95411C4E-7723-4D2C-B166-77D0889EE8A7&d=20261213"
          );
        },
      },
      {
        name: "ManualResultsAdapter: parses CSV rows cleanly",
        fn: function() {
          const rows = ManualResultsAdapter.parseCsv(
            "player_code,category_id,round_code,player_status\n11850,BS_U11,MD_R32,ACTIVE\n8842,BS_U11,QF,ELIMINATED"
          );
          self.assertEqual_(rows.length, 2);
          self.assertEqual_(rows[0].player_code, "11850");
          self.assertEqual_(rows[0].round_code, "MD_R32");
          self.assertEqual_(rows[1].player_status, "ELIMINATED");
        },
      },
      {
        name: "Official source unlisted tournament reconciliation preserves exact baseline on live updates",
        fn: function() {
          // Real fixture: Row 8 (اياد احمد شلبى): visible 400+400+710=1510, officialAvg=477.5 => unlisted=400
          const calc = RankingRulesEngine.calculateWithProvisionalTournament({
            historicalTournaments: [
              { tournamentId: "ALEX", name: "Alexandria", points: 400 },
              { tournamentId: "ZOHOUR", name: "El Zohour", points: 400 },
              { tournamentId: "EGYPT_CUP", name: "Egypt Cup", points: 710 },
              { tournamentId: "OFFICIAL_UNLISTED_TOURNAMENT", name: "Unlisted Official", points: 400 },
            ],
            provisionalTournament: {
              tournamentId: "CURRENT_CLUB_T2",
              name: "Club Tier 2",
              points: 535,
            },
            conductPoints: 500,
          });
          self.assertEqual_(calc.official.finalRankingScore, 977.5);
          // 5th tournament triggers Rule B (drops one 400 -> (400+710+400+535)/4 + 500 = 1011.25)
          self.assertEqual_(calc.provisional.ruleApplied, "RULE_B_FIVE_TO_EIGHT");
          self.assertEqual_(calc.provisional.finalRankingScore, 1011.25);
        },
      },
      {
        name: "TournamentSoftwareAdapter: parses real Sporting matches innerText (W, Retired, Qualification R32/R64)",
        fn: function() {
          const sample = [
            "BS U11 - Qualification",
            "Qualification round of 32",
            "فراس محمد جاد - الزهور [1]",
            "W",
            "يونس محمد عبدالرحيم - وادى دجلة [17/32]",
            "11",
            "7",
            "12",
            "10",
            "H2H",
            "BS U15 - Qualification",
            "Qualification round of 32",
            "ياسين معتز صلاح - كيلنج شوت [17/32]",
            "Retired",
            "حمزة محمد السيد - سبورتنج [5/8]",
            "W",
            "1",
            "4",
            "H2H",
          ].join("\n");

          const parsed = TournamentSoftwareAdapter.parsePastedMatches(sample);
          self.assertEqual_(parsed.length, 2);
          self.assertEqual_(parsed[0].categoryHint, "BS_U11");
          self.assertEqual_(parsed[0].roundHint, "PRELIM_R32");
          self.assertEqual_(parsed[0].winnerNameOrCode, "فراس محمد جاد");
          self.assertEqual_(parsed[0].loserNameOrCode, "يونس محمد عبدالرحيم");
          self.assertEqual_(parsed[0].score, "11-7 12-10");

          self.assertEqual_(parsed[1].categoryHint, "BS_U15");
          self.assertEqual_(parsed[1].winnerNameOrCode, "حمزة محمد السيد");
          self.assertEqual_(parsed[1].loserNameOrCode, "ياسين معتز صلاح");
          self.assertEqual_(parsed[1].matchStatus, "RETIRED");
        },
      },
      {
        name: "TournamentSoftwareAdapter: inline HTML <a>/<span> tags keep player+club+seed on one line",
        fn: function() {
          const htmlSample = [
            '<div class="match">',
            '  <div class="cat">BS U11</div>',
            '  <div class="rnd">Round of 32</div>',
            '  <div class="p1"><a href="/player/1">عيسي محمد عيسي</a> <span>- الزهور</span> <span>[1]</span></div>',
            '  <div class="res">W</div>',
            '  <div class="p2"><a href="/player/2">سيف تامر ابراهيم</a> <span>- سبورتنج</span> <span>[2]</span></div>',
            '  <div class="sc"><span>11</span><span>5</span><span>11</span><span>7</span><span>11</span><span>4</span></div>',
            '  <div class="h2h">H2H</div>',
            '</div>',
          ].join("\n");

          const parsed = TournamentSoftwareAdapter.parsePastedMatches(htmlSample);
          self.assertEqual_(parsed.length, 1);
          self.assertEqual_(parsed[0].categoryHint, "BS_U11");
          self.assertEqual_(parsed[0].roundHint, "MD_R32");
          self.assertEqual_(parsed[0].winnerNameOrCode, "عيسي محمد عيسي");
          self.assertEqual_(parsed[0].loserNameOrCode, "سيف تامر ابراهيم");
          self.assertEqual_(parsed[0].score, "11-5 11-7 11-4");
        },
      },
      {
        name: "TournamentSoftwareAdapter: normalizeCairoDateYmd preserves Africa/Cairo date across UTC midnight",
        fn: function() {
          self.assertEqual_(
            TournamentSoftwareAdapter.normalizeCairoDateYmd("2026-12-14T22:00:00.000Z"),
            "2026-12-15"
          );
          self.assertEqual_(
            TournamentSoftwareAdapter.normalizeCairoDateYmd("2026-12-10"),
            "2026-12-10"
          );
        },
      },
      {
        name: "TournamentSoftwareAdapter: strict Maadi vs Sporting title disambiguation & normalizePlayerNameKey_ (no active fallback)",
        fn: function() {
          self.assertEqual_(
            normalizePlayerNameKey_("بطولة نادى المعادى 26-27"),
            normalizePlayerNameKey_("بطولة نادي المعادي 26-27")
          );
          const mockTournaments = [
            {
              tournament_id: "CAL_2026_MAADI_CLUB",
              name: "بطولة نادي المعادي 26-27",
              source_url: "",
            },
            {
              tournament_id: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
              name: "بطولة نادي سبورتنج 26-27",
              source_url: "https://www.tournamentsoftware.com/sport/draws.aspx?id=95411C4E-7723-4D2C-B166-77D0889EE8A7",
            },
          ];

          const maadiMatch = TournamentSoftwareAdapter.resolveTournamentByUrl(
            "https://www.tournamentsoftware.com/tournament/11111111-2222-3333-4444-555555555555/matches/20261205",
            "Matches - بطولة نادى المعادى 26-27 | Tournamentsoftware.com",
            { tournaments: mockTournaments, persistSourceUrl: false }
          );
          self.assertTrue_(maadiMatch && maadiMatch.tournament_id === "CAL_2026_MAADI_CLUB", "Maadi title must route to CAL_2026_MAADI_CLUB");

          const sportingMatch = TournamentSoftwareAdapter.resolveTournamentByUrl(
            "https://www.tournamentsoftware.com/tournament/95411C4E-7723-4D2C-B166-77D0889EE8A7/matches/20261212",
            "Matches - بطولة نادى سبورتنج 26-27",
            { tournaments: mockTournaments, persistSourceUrl: false }
          );
          self.assertTrue_(sportingMatch && sportingMatch.tournament_id === "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7", "Sporting GUID must route to Sporting");

          const mastersBlocked = TournamentSoftwareAdapter.resolveTournamentByUrl(
            "https://www.tournamentsoftware.com/tournament/99999999-2222-3333-4444-555555555555/matches/20261208",
            "بطولة نادى المعادى 26-27 Masters",
            { tournaments: mockTournaments, persistSourceUrl: false }
          );
          self.assertEqual_(mastersBlocked, null, "Masters event must not overwrite regular Maadi club record");

          const unknownBlocked = TournamentSoftwareAdapter.resolveTournamentByUrl(
            "https://www.tournamentsoftware.com/tournament/AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE",
            "Some Unregistered Tournament",
            { tournaments: mockTournaments, persistSourceUrl: false }
          );
          self.assertEqual_(unknownBlocked, null, "Unknown tournament must return null instead of falling back to Sporting");
        },
      },
      {
        name: "TournamentSoftwareAdapter: rejects HTML input regex artifacts & matches compound Arabic names",
        fn: function() {
          const htmlNoise =
            'or &#" data-val-visualtextinputvalidator-regexpattern="^(?!(.|\\n)*&lt;[a-zA-Z!\\/?])(?!(.|\\n)*&#)(.|\\n)*$" data-val="true" placeholder="Search in player and country...">';
          const parsedNoise = TournamentSoftwareAdapter.parsePastedMatches(htmlNoise, {});
          self.assertEqual_(parsedNoise.length, 0, "HTML input regex attributes must not parse as matches");

          self.assertEqual_(
            TournamentSoftwareAdapter.compactArabicKey_("عبداللة احمد السعيد"),
            TournamentSoftwareAdapter.compactArabicKey_("عبد الله احمد السعيد")
          );
          self.assertEqual_(
            TournamentSoftwareAdapter.compactArabicKey_("عزالدين كريم عباس"),
            TournamentSoftwareAdapter.compactArabicKey_("عز الدين كريم عباس")
          );
          self.assertEqual_(
            TournamentSoftwareAdapter.compactArabicKey_("احمد عبدالرؤف قرنى"),
            TournamentSoftwareAdapter.compactArabicKey_("احمد عبد الرؤوف قرني")
          );
        },
      },
      {
        name: "LiveSyncCollector: stable match_id is deterministic and order-insensitive for duplicate prevention",
        fn: function() {
          const idA = LiveSyncCollector.buildStableMatchId({
            tournamentId: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
            categoryId: "GS_U13",
            roundCode: "R64",
            matchDate: "2026-12-10",
            player1: "فريده احمد فرغلى",
            player2: "عليا محمد الحضري",
          });
          const idB = LiveSyncCollector.buildStableMatchId({
            tournamentId: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
            categoryId: "GS_U13",
            roundCode: "R64",
            matchDate: "2026-12-10",
            player1: "عليا محمد الحضري",
            player2: "فريدة احمد فرغلي",
          });
          self.assertEqual_(idA, idB, "Reversed player order with Arabic variants must produce identical match_id");
        },
      },
      {
        name: "LiveSyncCollector: supports all 9 match statuses and blocks LIVE/SCHEDULED from rankings",
        fn: function() {
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("scheduled", false), "SCHEDULED");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("playing", false), "LIVE");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("finished", true), "COMPLETED");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("w.o.", true), "WALKOVER");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("ret.", true), "RETIRED");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("withdrawn", false), "WITHDRAWN");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("DQ", false), "DISQUALIFIED");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("cancelled", false), "CANCELLED");
          self.assertEqual_(LiveSyncCollector.normalizeMatchStatus("mystery", false), "UNKNOWN");

          self.assertEqual_(LiveSyncCollector.isRankingEligible({ status: "LIVE", winner: "Player A" }), false);
          self.assertEqual_(LiveSyncCollector.isRankingEligible({ status: "SCHEDULED", winner: "Player A" }), false);
          self.assertEqual_(LiveSyncCollector.isRankingEligible({ status: "COMPLETED", winner: "" }), false);
          self.assertEqual_(LiveSyncCollector.isRankingEligible({ status: "COMPLETED", winner: "Player A" }), true);
          self.assertEqual_(LiveSyncCollector.isRankingEligible({ status: "WALKOVER", winner: "Player A" }), true);
        },
      },
      {
        name: "LiveSyncCollector: detects NEW_MATCH, STATUS_CHANGED, SCORE_CHANGED, and WINNER_CHANGED",
        fn: function() {
          const incoming1 = LiveSyncCollector.normalizeIncomingMatch("TS_TEST", {
            matchId: "M_TEST_1",
            categoryId: "BS_U15",
            roundCode: "MD_R32",
            player1: "Player A",
            player2: "Player B",
            status: "LIVE",
            score: "11-8",
          });
          const newChanges = LiveSyncCollector.detectMatchChanges(null, null, incoming1);
          self.assertEqual_(newChanges.length, 1);
          self.assertEqual_(newChanges[0].change_type, "NEW_MATCH");
          self.assertEqual_(incoming1.winner, "", "LIVE match must not assign winner");

          const incoming2 = LiveSyncCollector.normalizeIncomingMatch("TS_TEST", {
            matchId: "M_TEST_1",
            categoryId: "BS_U15",
            roundCode: "MD_R32",
            player1: "Player A",
            player2: "Player B",
            winner: "Player A",
            status: "COMPLETED",
            score: "11-8 11-6 11-4",
          });
          const updChanges = LiveSyncCollector.detectMatchChanges(
            { status: "LIVE", winner_id: "" },
            { score: "11-8" },
            incoming2
          );
          const types = updChanges.map(function(c) { return c.change_type; });
          self.assertTrue_(types.indexOf("STATUS_CHANGED") !== -1, "Must detect STATUS_CHANGED");
          self.assertTrue_(types.indexOf("SCORE_CHANGED") !== -1, "Must detect SCORE_CHANGED");
          self.assertTrue_(types.indexOf("WINNER_CHANGED") !== -1, "Must detect WINNER_CHANGED");
        },
      },
      {
        name: "LiveSyncCollector: enumerates full tournament calendar date range (Dec 10..15 = 6 days)",
        fn: function() {
          const days = LiveSyncCollector.enumerateDateRangeYmd("2026-12-10", "2026-12-15");
          self.assertEqual_(days.length, 6);
          self.assertEqual_(days[0], "20261210");
          self.assertEqual_(days[5], "20261215");
        },
      },
      {
        name: "LiveSyncCollector: parseFeedInboxRows separates Maadi vs Sporting and normalizes categories/rounds",
        fn: function() {
          const mockTournaments = [
            { tournament_id: "CAL_2026_MAADI_CLUB", name: "بطولة نادي المعادي 26-27", source_url: "" },
            { tournament_id: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7", name: "بطولة نادي سبورتنج 26-27", source_url: "" },
          ];
          const parsed = LiveSyncCollector.parseFeedInboxRows(
            [
              {
                tournament_id: "المعادي",
                match_date: "2026-12-06",
                category: "BS U11",
                round: "32Q",
                player1: "لاعب أ",
                player2: "لاعب ب",
                winner: "لاعب أ",
                score: "11-5 11-4 11-3",
              },
              {
                tournament_id: "سبورتنج",
                match_date: "2026-12-12",
                category: "GS U13",
                round: "32",
                player1: "لاعبة ج",
                player2: "لاعبة د",
                winner: "",
                score: "11-8",
              },
            ],
            mockTournaments
          );
          self.assertEqual_(parsed.skipped.length, 0);
          self.assertEqual_(parsed.grouped["CAL_2026_MAADI_CLUB"].length, 1);
          self.assertEqual_(parsed.grouped["CAL_2026_MAADI_CLUB"][0].categoryId, "BS_U11");
          self.assertEqual_(parsed.grouped["CAL_2026_MAADI_CLUB"][0].roundCode, "PRELIM_R32");
          self.assertEqual_(parsed.grouped["CAL_2026_MAADI_CLUB"][0].status, "COMPLETED");
          self.assertEqual_(parsed.grouped["TS_95411C4E_7723_4D2C_B166_77D0889EE8A7"].length, 1);
          self.assertEqual_(parsed.grouped["TS_95411C4E_7723_4D2C_B166_77D0889EE8A7"][0].roundCode, "MD_R32");
          self.assertEqual_(parsed.grouped["TS_95411C4E_7723_4D2C_B166_77D0889EE8A7"][0].status, "LIVE");
        },
      },
      {
        name: "AgeEligibilityService: blocks U11 when birthday falls on start, middle, or end of tournament window",
        fn: function() {
          // Born 2016-02-11: turns 11 on 2027-02-11
          const onStartDay = AgeEligibilityService.evaluateTournamentWindowEligibility({
            birthDate: "2016-02-11",
            currentCategoryId: "BS_U11",
            tournament: { start_date: "2027-02-11", end_date: "2027-02-20" },
          });
          self.assertEqual_(onStartDay.eligibleInCurrentCategory, false);
          self.assertEqual_(onStartDay.recommendedCategoryId, "BS_U13");

          // Mid-tournament birthday: tournament Feb 5..15, birthday Feb 11 -> ineligible for U11
          const midTournament = AgeEligibilityService.evaluateTournamentWindowEligibility({
            birthDate: "2016-02-11",
            currentCategoryId: "BS_U11",
            tournament: { start_date: "2027-02-05", end_date: "2027-02-15" },
          });
          self.assertEqual_(midTournament.eligibleInCurrentCategory, false);
          self.assertEqual_(midTournament.recommendedCategoryId, "BS_U13");

          // Before birthday: tournament Jan 20..28 -> still 10 -> eligible for U11
          const beforeBirthday = AgeEligibilityService.evaluateTournamentWindowEligibility({
            birthDate: "2016-02-11",
            currentCategoryId: "BS_U11",
            tournament: { start_date: "2027-01-20", end_date: "2027-01-28" },
          });
          self.assertEqual_(beforeBirthday.eligibleInCurrentCategory, true);
          self.assertEqual_(beforeBirthday.recommendedCategoryId, "BS_U11");
          self.assertEqual_(AgeEligibilityService.getNextOlderCategoryId("BS_U11"), "BS_U13");
        },
      },
      {
        name: "LiveRankingEngine: smart U11 vs U13 advisor protects high average on small Tier-B events & recommends high-weight Republic",
        fn: function() {
          const strongHistory = [
            { tournamentId: "E1", points: 400 },
            { tournamentId: "E2", points: 400 },
            { tournamentId: "E3", points: 710 },
            { tournamentId: "E4", points: 400 },
            { tournamentId: "E5", points: 300 },
          ];

          // Small Tier-B event (CLUB_TIER_2): player avg is 477.5, even 2nd=400 lowers avg -> advise playing UP in U13!
          const tierB = LiveRankingEngine.computeTournamentSmartAdvice({
            eligibleInCurrentCategory: true,
            currentCategoryId: "BS_U11",
            nextOlderCategoryId: "BS_U13",
            tournamentClass: "CLUB_TIER_2",
            historicalEvents: strongHistory,
            conductPoints: 500,
          });
          self.assertEqual_(tierB.strategy, "MOVE_UP_PROTECT_RANK");
          self.assertEqual_(tierB.recommendedCategoryId, "BS_U13");

          // Republic Championship: high points -> advise staying in BS_U11!
          const republic = LiveRankingEngine.computeTournamentSmartAdvice({
            eligibleInCurrentCategory: true,
            currentCategoryId: "BS_U11",
            nextOlderCategoryId: "BS_U13",
            tournamentClass: "REPUBLIC",
            historicalEvents: strongHistory,
            conductPoints: 500,
          });
          self.assertEqual_(republic.strategy, "PLAY_CURRENT");
          self.assertEqual_(republic.recommendedCategoryId, "BS_U11");

          // After birthday: must move up to BS_U13
          const agedOut = LiveRankingEngine.computeTournamentSmartAdvice({
            eligibleInCurrentCategory: false,
            recommendedCategoryId: "BS_U13",
            currentCategoryId: "BS_U11",
            nextOlderCategoryId: "BS_U13",
            tournamentClass: "CLUB_TIER_1",
            historicalEvents: strongHistory,
            conductPoints: 500,
          });
          self.assertEqual_(agedOut.strategy, "MUST_MOVE_UP");
          self.assertEqual_(agedOut.recommendedCategoryId, "BS_U13");

          // Aging out soon on Regions: must advise BS U13 (never BS U11) even when eligibleInCurrentCategory=true
          const lastRegions = LiveRankingEngine.computeTournamentSmartAdvice({
            eligibleInCurrentCategory: true,
            recommendedCategoryId: "BS_U11",
            currentCategoryId: "BS_U11",
            nextOlderCategoryId: "BS_U13",
            tournamentClass: "REGIONS",
            historicalEvents: strongHistory,
            conductPoints: 500,
            willAgeOutThisSeason: true,
            tournamentsUntilMoveUp: 1,
          });
          self.assertEqual_(lastRegions.recommendedCategoryId, "BS_U13");
          self.assertTrue_(lastRegions.adviceAr.indexOf("العب BS U13") !== -1, "Must recommend BS U13 in text");
        },
      },
      {
        name: "RankingRulesEngine: new first-time category entry (e.g. U11 playing up in U13) scores pts/4 + conduct with null previousRank",
        fn: function() {
          const calc = RankingRulesEngine.calculateWithProvisionalTournament({
            historicalTournaments: [],
            provisionalTournament: {
              tournamentId: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
              points: 170,
              countsTowardRanking: true,
              isProvisional: true,
            },
            conductPoints: 500,
          });
          self.assertEqual_(calc.provisional.averagePoints, 42.5);
          self.assertEqual_(calc.provisional.finalRankingScore, 542.5);
          const ranked = RankingRulesEngine.rankPlayers([
            { playerId: "PLR_11775", score: 542.5, birthDate: "2016-05-30", previousRank: null, isNewCategoryEntry: true },
            { playerId: "PLR_OTHER", score: 542.5, birthDate: "2015-01-10", previousRank: 80 },
          ]);
          self.assertEqual_(ranked[0].playerId, "PLR_11775");
          self.assertEqual_(ranked[0].currentRank, 1);
          self.assertEqual_(ranked[0].previousRank, null);
        },
      },
      {
        name: "ESF 2026-2027 Regulations: nonDroppable W.O. (p.15), Silver eligibility (p.18), Top-16 MD32 & U17 Top-3 exception",
        fn: function() {
          // 5 events including a first-match W.O. (0 pts, nonDroppable=true):
          // Rule B drops lowest DROPPABLE (200), NOT the 0-pt W.O.! Remaining: 0+300+400+500 = 1200 / 4 = 300
          const woCalc = RankingRulesEngine.calculateScore({
            tournaments: [
              { tournamentId: "T1", points: 0, nonDroppable: true },
              { tournamentId: "T2", points: 200 },
              { tournamentId: "T3", points: 300 },
              { tournamentId: "T4", points: 400 },
              { tournamentId: "T5", points: 500 },
            ],
            conductPoints: 500,
          });
          self.assertEqual_(woCalc.averagePoints, 300);
          self.assertEqual_(woCalc.finalRankingScore, 800);
          self.assertEqual_(woCalc.excludedTournaments[0].tournamentId, "T2");

          // Silver eligibility: U11/U13 top 24 blocked; U15/U17 top 12 blocked
          self.assertEqual_(AgeEligibilityService.evaluateSilverEligibility("BS_U11", 24).eligible, false);
          self.assertEqual_(AgeEligibilityService.evaluateSilverEligibility("BS_U11", 25).eligible, true);
          self.assertEqual_(AgeEligibilityService.evaluateSilverEligibility("GS_U15", 12).eligible, false);
          self.assertEqual_(AgeEligibilityService.evaluateSilverEligibility("GS_U15", 13).eligible, true);
          self.assertEqual_(AgeEligibilityService.evaluateSilverEligibility("MS", 5).applicable, false);

          // Direct MD32 Top-16 & Top-3 U17 dual-category exception
          self.assertEqual_(AgeEligibilityService.evaluateDirectMainDraw32(16).guaranteedTop16, true);
          self.assertEqual_(AgeEligibilityService.evaluateDirectMainDraw32(17).guaranteedTop16, false);
          self.assertEqual_(AgeEligibilityService.evaluateSpecialRules({ categoryId: "BS_U17", goldRank: 3 }).canPlayU17AndU19Together, true);
          self.assertEqual_(AgeEligibilityService.evaluateSpecialRules({ categoryId: "BS_U17", goldRank: 4 }).canPlayU17AndU19Together, false);
        },
      },
      {
        name: "LiveRankingEngine: TournamentEntrants seeding promotes #17 into Top-16 direct MD32 when a Top-16 skips & flags <8 / <=32",
        fn: function() {
          // 40 ranked players; #5 skips the tournament, so overall #17 enters as Tournament Seed #16 (DIRECT_MD_R32)
          const rankedRows = [];
          for (var i = 1; i <= 40; i++) {
            rankedRows.push({
              playerId: "P_" + i,
              federationPlayerCode: String(1000 + i),
              playerName: "لاعب رقم " + i,
              clubName: "نادي",
              birthDate: "2016-01-01",
              currentRank: i,
              provisionalScore: 1000 - i * 10,
            });
          }
          const entrants39 = rankedRows
            .filter(function(r) { return r.currentRank !== 5; })
            .map(function(r) { return { player_id: r.playerId, player_name: r.playerName }; });

          const res39 = LiveRankingEngine.computeSeedingFromEntrants(entrants39, rankedRows);
          self.assertEqual_(res39.totalEntrants, 39);
          self.assertEqual_(res39.cancellationRisk, false);
          self.assertEqual_(res39.directMainDrawOnly, false);
          self.assertEqual_(res39.promotedToTop16Count, 1);
          self.assertEqual_(res39.skippedTop16.length, 1);
          self.assertEqual_(res39.skippedTop16[0].overallRank, 5);
          // Seed #16 should be overall #17 and marked DIRECT_MD_R32 + promotedIntoTop16
          const seed16 = res39.rows[15];
          self.assertEqual_(seed16.tournamentSeed, 16);
          self.assertEqual_(seed16.overallRank, 17);
          self.assertEqual_(seed16.isDirectMd32, true);
          self.assertEqual_(seed16.promotedIntoTop16, true);
          // Seed #17 (overall #18) is QUALIFYING
          self.assertEqual_(res39.rows[16].drawPlacement, "QUALIFYING");

          // Fewer than 8 entrants -> cancellationRisk = true & directMainDrawOnly = true
          const res6 = LiveRankingEngine.computeSeedingFromEntrants(entrants39.slice(0, 6), rankedRows);
          self.assertEqual_(res6.cancellationRisk, true);
          self.assertEqual_(res6.directMainDrawOnly, true);

          // 24 entrants -> directMainDrawOnly = true, cancellationRisk = false
          const res24 = LiveRankingEngine.computeSeedingFromEntrants(entrants39.slice(0, 24), rankedRows);
          self.assertEqual_(res24.cancellationRisk, false);
          self.assertEqual_(res24.directMainDrawOnly, true);
          self.assertEqual_(res24.rows[23].isDirectMd32, true);
        },
      },
      {
        name: "LiveRankingEngine: Pre-registration Excel/PDF sheet comparator recommends tournament giving Direct MD32 & easier draw",
        fn: function() {
          const rankedRows = [];
          for (var i = 1; i <= 50; i++) {
            rankedRows.push({
              playerId: "P_" + i,
              federationPlayerCode: String(2000 + i),
              playerName: "لاعب اختبار " + i,
              clubName: "نادي",
              birthDate: "2016-01-01",
              currentRank: i,
              provisionalScore: 1500 - i * 15,
              conductPoints: 500,
              historicalEvents: [
                { tournamentId: "H1", points: 300, countsTowardRanking: true },
                { tournamentId: "H2", points: 250, countsTowardRanking: true },
                { tournamentId: "H3", points: 200, countsTowardRanking: true },
              ],
            });
          }
          const target = rankedRows[17]; // Overall #18
          // Tournament A (Heavy, 40 entrants > 32): Top 17 + #19..#40 enter -> target is Seed #18 (QUALIFYING)
          const entriesA = rankedRows
            .filter(function(r) { return r.currentRank <= 40 && r.currentRank !== 18; })
            .map(function(r) { return { code: r.federationPlayerCode, name: r.playerName }; });
          // Tournament B (Lighter, 37 entrants > 32): Only 6 from Top-16 + #19..#48 enter -> target becomes Seed #7 (DIRECT MD32 + promotedIntoTop16!)
          const entriesB = rankedRows
            .filter(function(r) { return (r.currentRank <= 6 || (r.currentRank >= 19 && r.currentRank <= 48)); })
            .map(function(r) { return { code: r.federationPlayerCode, name: r.playerName }; });

          const rules = RankingRulesEngine.DEFAULT_RULES;
          const anA = LiveRankingEngine.analyzeSingleEntrantSheet_(
            { name: "بطولة المعادي", tournamentClass: "CLUB_TIER_1", rawEntries: entriesA },
            rankedRows,
            target,
            rules
          );
          const anB = LiveRankingEngine.analyzeSingleEntrantSheet_(
            { name: "بطولة سبورتنج", tournamentClass: "CLUB_TIER_1", rawEntries: entriesB },
            rankedRows,
            target,
            rules
          );
          self.assertEqual_(anA.target.tournamentSeed, 18);
          self.assertEqual_(anA.target.isDirectMd32, false);
          self.assertEqual_(anB.target.tournamentSeed, 7);
          self.assertEqual_(anB.target.isDirectMd32, true);
          self.assertEqual_(anB.target.promotedIntoTop16, true);

          const cmp = LiveRankingEngine.compareEntrantSheets_(anA, anB);
          self.assertEqual_(cmp.recommendedSide, "B");
          self.assertEqual_(cmp.recommendedName, "بطولة سبورتنج");
        },
      },
    ];
  },

  runAll: function() {
    const cases = this.tests_();
    const results = [];
    let passed = 0;
    let failed = 0;

    cases.forEach(function(tc) {
      try {
        tc.fn();
        passed++;
        results.push({ name: tc.name, status: "PASS" });
      } catch (err) {
        failed++;
        results.push({ name: tc.name, status: "FAIL", error: err.message });
      }
    });

    const summary = {
      ok: failed === 0,
      total: cases.length,
      passed: passed,
      failed: failed,
      executedAt: new Date().toISOString(),
      results: results,
    };

    console.log(JSON.stringify(summary, null, 2));
    return summary;
  },
};
