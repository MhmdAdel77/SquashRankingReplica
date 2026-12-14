/**
 * Tournament Draw Progression Engine.
 * Deterministically tracks player progression through bracket structures from
 * Preliminary R256 through Main Draw Final & 3rd-Place Playoff.
 *
 * Design rules:
 * - Never infers opponents from qualifier (Q) numbers alone.
 * - Uses explicit match_id -> next_match_id / next_slot bracket links.
 * - Unknown next opponents are represented as "Winner of Match <ID>".
 * - Pure and testable independently from SpreadsheetApp and LiveRankingEngine.
 */
const DrawProgressionEngine = {
  ROUND_PROGRESSION_ORDER: Object.freeze([
    "R256",
    "R128",
    "R64",
    "PRELIM_R32",
    "MD_R32",
    "R16",
    "QF",
    "SF",
    "THIRD_PLACE",
    "FINAL",
  ]),

  NEXT_ROUND_ON_WIN: Object.freeze({
    R256: "R128",
    R128: "R64",
    R64: "PRELIM_R32",
    PRELIM_R32: "MD_R32",
    MD_R32: "R16",
    R16: "QF",
    QF: "SF",
    SF: "FINAL",
    FINAL: "FIRST",
    THIRD_PLACE: "THIRD",
  }),

  POINTS_ROUND_ON_LOSS: Object.freeze({
    R256: "R256",
    R128: "R128",
    R64: "R64",
    PRELIM_R32: "PRELIM_R32",
    MD_R32: "MD_R32",
    R16: "R16",
    QF: "QF",
    SF: "FOURTH",
    THIRD_PLACE: "FOURTH",
    FINAL: "SECOND",
  }),

  /**
   * Maps a round the player has reached (and is still active in) to their guaranteed minimum points round.
   * Example: Winning PRELIM_R32 advances the player to MD_R32 -> guaranteed MD_R32 provisional points.
   */
  guaranteedPointsRoundForActiveStage: function(stageRoundCode) {
    const code = String(stageRoundCode || "").trim().toUpperCase();
    if (code === "FIRST") return "FIRST";
    if (code === "SECOND") return "SECOND";
    if (code === "THIRD") return "THIRD";
    if (code === "FOURTH") return "FOURTH";
    if (code === "FINAL") return "SECOND"; // Finalist is guaranteed at least 2nd place
    if (code === "THIRD_PLACE") return "FOURTH"; // In 3rd-place playoff -> guaranteed at least 4th
    if (code === "SF") return "FOURTH"; // Semifinalist is guaranteed at least 4th place
    return code;
  },

  roundRank_: function(roundCode) {
    const map = {
      R256: 1,
      R128: 2,
      R64: 3,
      PRELIM_R32: 4,
      MD_R32: 5,
      R16: 6,
      QF: 7,
      SF: 8,
      FOURTH: 8,
      THIRD_PLACE: 9,
      THIRD: 9,
      FINAL: 10,
      SECOND: 10,
      FIRST: 11,
    };
    return map[String(roundCode || "").trim().toUpperCase()] || 0;
  },

  /**
   * Evaluates a full bracket of draw slots and matches, advancing winners through next_match_id
   * and computing each player's status, furthest stage reached, next opponent, and provisional points.
   */
  evaluateBracket: function(params) {
    params = params || {};
    const matches = Array.isArray(params.matches) ? params.matches : [];
    const drawSlots = Array.isArray(params.drawSlots) ? params.drawSlots : [];
    const tournamentClass = params.tournamentClass || APP.TOURNAMENT_CLASSES.UNCONFIRMED;
    const pointsTableId = params.pointsTableId || TournamentPointsService.GOLD_TABLE_ID;
    const statusPolicy = params.statusPolicy || {};

    // Index matches and draw links
    const matchMap = {};
    const feederByNextMatch = {};

    matches.forEach(function(m) {
      const id = String(m.match_id || m.matchId || "");
      if (!id) return;
      matchMap[id] = Object.assign({}, m, {
        matchId: id,
        roundCode: String(m.round_code || m.roundCode || "").trim().toUpperCase(),
        status: String(m.status || APP.MATCH_STATUSES.SCHEDULED).trim().toUpperCase(),
        player1Id: m.player1_id || m.player1Id || "",
        player2Id: m.player2_id || m.player2Id || "",
        winnerId: m.winner_id || m.winnerId || "",
        loserId: m.loser_id || m.loserId || "",
        nextMatchId: m.next_match_id || m.nextMatchId || "",
        nextSlot: Number(m.next_slot || m.nextSlot || 0),
      });
    });

    drawSlots.forEach(function(slot) {
      const mId = String(slot.match_id || slot.matchId || "");
      const nextId = String(slot.next_match_id || slot.nextMatchId || "");
      if (mId && matchMap[mId] && nextId) {
        matchMap[mId].nextMatchId = nextId;
        matchMap[mId].nextSlot = Number(slot.next_slot || slot.nextSlot || 0);
      }
      if (mId && nextId) {
        if (!feederByNextMatch[nextId]) feederByNextMatch[nextId] = [];
        if (feederByNextMatch[nextId].indexOf(mId) === -1) {
          feederByNextMatch[nextId].push(mId);
        }
      }
    });

    // Build feeder links from matches themselves too
    Object.keys(matchMap).forEach(function(id) {
      const m = matchMap[id];
      if (m.nextMatchId) {
        if (!feederByNextMatch[m.nextMatchId]) feederByNextMatch[m.nextMatchId] = [];
        if (feederByNextMatch[m.nextMatchId].indexOf(id) === -1) {
          feederByNextMatch[m.nextMatchId].push(id);
        }
      }
    });

    // Propagate confirmed winners into next_match_id slots (in round order)
    const orderedMatches = Object.keys(matchMap)
      .map(function(id) {
        return matchMap[id];
      })
      .sort(function(a, b) {
        return (
          DrawProgressionEngine.roundRank_(a.roundCode) -
          DrawProgressionEngine.roundRank_(b.roundCode)
        );
      });

    const isDecidedStatus = function(status) {
      return (
        status === APP.MATCH_STATUSES.COMPLETED ||
        status === APP.MATCH_STATUSES.WALKOVER ||
        status === APP.MATCH_STATUSES.RETIRED ||
        status === APP.MATCH_STATUSES.WITHDRAWN ||
        status === APP.MATCH_STATUSES.DISQUALIFIED
      );
    };

    orderedMatches.forEach(function(m) {
      if (isDecidedStatus(m.status) && m.winnerId && m.nextMatchId && matchMap[m.nextMatchId]) {
        const nextMatch = matchMap[m.nextMatchId];
        if (m.nextSlot === 1 && !nextMatch.player1Id) {
          nextMatch.player1Id = m.winnerId;
        } else if (m.nextSlot === 2 && !nextMatch.player2Id) {
          nextMatch.player2Id = m.winnerId;
        } else if (!nextMatch.player1Id && nextMatch.player2Id !== m.winnerId) {
          nextMatch.player1Id = m.winnerId;
        } else if (!nextMatch.player2Id && nextMatch.player1Id !== m.winnerId) {
          nextMatch.player2Id = m.winnerId;
        }
      }
    });

    // Track per-player progression
    const playerProgress = {};
    const ensurePlayer = function(playerId) {
      const pid = String(playerId || "").trim();
      if (!pid) return null;
      if (!playerProgress[pid]) {
        playerProgress[pid] = {
          playerId: pid,
          currentStatus: APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE,
          highestStageReached: "",
          lastCompletedRound: "",
          lastMatchStatus: APP.MATCH_STATUSES.SCHEDULED,
          matchesPlayed: 0,
          matchesWon: 0,
          nextMatchId: "",
          nextOpponentLabel: "",
          provisionalPoints: null,
          finalPoints: null,
          pointsBreakdown: null,
          warnings: [],
        };
      }
      return playerProgress[pid];
    };

    const self = this;

    // Seed players from draw slots even before matches start
    drawSlots.forEach(function(slot) {
      if (slot.player_id || slot.playerId) {
        const p = ensurePlayer(slot.player_id || slot.playerId);
        const rc = String(slot.round_code || slot.roundCode || "").trim().toUpperCase();
        if (p && rc && self.roundRank_(rc) > self.roundRank_(p.highestStageReached)) {
          p.highestStageReached = rc;
        }
      }
    });

    orderedMatches.forEach(function(m) {
      const p1 = ensurePlayer(m.player1Id);
      const p2 = ensurePlayer(m.player2Id);

      [p1, p2].forEach(function(p) {
        if (!p) return;
        if (self.roundRank_(m.roundCode) > self.roundRank_(p.highestStageReached)) {
          p.highestStageReached = m.roundCode;
        }
      });

      if (isDecidedStatus(m.status) && m.winnerId) {
        const winner = ensurePlayer(m.winnerId);
        const loserId =
          m.loserId ||
          (m.player1Id && m.player1Id !== m.winnerId
            ? m.player1Id
            : m.player2Id && m.player2Id !== m.winnerId
              ? m.player2Id
              : "");
        const loser = ensurePlayer(loserId);

        if (winner) {
          winner.matchesPlayed++;
          winner.matchesWon++;
          winner.lastCompletedRound = m.roundCode;
          winner.lastMatchStatus = m.status;
          const nextStage = self.NEXT_ROUND_ON_WIN[m.roundCode] || m.roundCode;
          if (self.roundRank_(nextStage) > self.roundRank_(winner.highestStageReached)) {
            winner.highestStageReached = nextStage;
          }
          if (m.roundCode === "FINAL" || m.roundCode === "THIRD_PLACE") {
            winner.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.ELIMINATED; // Tournament finished for player
            winner.isTournamentFinished = true;
          } else {
            winner.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE;
            winner.nextMatchId = m.nextMatchId || "";
          }
        }

        if (loser) {
          loser.matchesPlayed++;
          loser.lastCompletedRound = m.roundCode;
          loser.lastMatchStatus = m.status;
          const lossStage = self.POINTS_ROUND_ON_LOSS[m.roundCode] || m.roundCode;
          if (self.roundRank_(lossStage) > self.roundRank_(loser.highestStageReached)) {
            loser.highestStageReached = lossStage;
          }
          if (m.status === APP.MATCH_STATUSES.WITHDRAWN) {
            loser.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.WITHDRAWN;
          } else if (m.status === APP.MATCH_STATUSES.RETIRED) {
            loser.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.RETIRED;
          } else if (m.status === APP.MATCH_STATUSES.DISQUALIFIED) {
            loser.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.DISQUALIFIED;
          } else if (m.roundCode === "SF" && m.thirdPlaceMatchId) {
            loser.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE;
            loser.nextMatchId = m.thirdPlaceMatchId;
          } else {
            loser.currentStatus = APP.PLAYER_TOURNAMENT_STATUSES.ELIMINATED;
            loser.isTournamentFinished = true;
          }
        }
      } else if (
        m.status === APP.MATCH_STATUSES.SCHEDULED ||
        m.status === APP.MATCH_STATUSES.LIVE
      ) {
        if (p1 && p1.currentStatus === APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE) {
          p1.nextMatchId = m.matchId;
        }
        if (p2 && p2.currentStatus === APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE) {
          p2.nextMatchId = m.matchId;
        }
      }
    });

    // Resolve next opponent labels & provisional/final points for each player
    Object.keys(playerProgress).forEach(function(pid) {
      const p = playerProgress[pid];

      if (p.nextMatchId && matchMap[p.nextMatchId]) {
        const nm = matchMap[p.nextMatchId];
        const otherPlayer =
          nm.player1Id && nm.player1Id !== pid
            ? nm.player1Id
            : nm.player2Id && nm.player2Id !== pid
              ? nm.player2Id
              : "";
        if (otherPlayer) {
          p.nextOpponentLabel = otherPlayer;
        } else {
          const feeders = (feederByNextMatch[p.nextMatchId] || []).filter(function(fid) {
            const fm = matchMap[fid];
            return fm && fm.winnerId !== pid && fm.player1Id !== pid && fm.player2Id !== pid;
          });
          p.nextOpponentLabel = feeders.length
            ? "Winner of Match " + feeders[0]
            : "Winner of Match " + p.nextMatchId;
        }
      }

      const pointsRound = self.guaranteedPointsRoundForActiveStage(p.highestStageReached);
      const effectiveStatus = p.isTournamentFinished
        ? p.lastMatchStatus || APP.MATCH_STATUSES.COMPLETED
        : APP.MATCH_STATUSES.COMPLETED;

      if (pointsRound) {
        const ptsResult = TournamentPointsService.getPoints({
          tournamentClass: tournamentClass,
          roundCode: pointsRound,
          pointsTableId: pointsTableId,
          matchStatus: effectiveStatus,
          statusPolicy: statusPolicy,
        });
        p.pointsBreakdown = ptsResult;
        p.provisionalPoints = ptsResult.points;
        if (p.isTournamentFinished) {
          p.finalPoints = ptsResult.points;
        }
        if (ptsResult.warnings && ptsResult.warnings.length) {
          p.warnings = p.warnings.concat(ptsResult.warnings);
        }
      }
    });

    return {
      matches: orderedMatches,
      playerProgress: playerProgress,
      activeCount: Object.keys(playerProgress).filter(function(pid) {
        return playerProgress[pid].currentStatus === APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE;
      }).length,
      eliminatedCount: Object.keys(playerProgress).filter(function(pid) {
        return playerProgress[pid].currentStatus !== APP.PLAYER_TOURNAMENT_STATUSES.ACTIVE;
      }).length,
    };
  },
};
