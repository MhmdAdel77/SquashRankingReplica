const PlayerService = {
  list: function(filters) {
    filters = filters || {};
    let players = Database.records(APP.SHEETS.PLAYERS, { useCache: true });
    if (filters.clubId) {
      players = players.filter(function(p) {
        return String(p.club_id) === String(filters.clubId);
      });
    }
    if (filters.gender) {
      players = players.filter(function(p) {
        return String(p.gender).toLowerCase() === String(filters.gender).toLowerCase();
      });
    }
    if (filters.active !== undefined && filters.active !== "") {
      players = players.filter(function(p) {
        return String(p.active).toLowerCase() === String(filters.active).toLowerCase();
      });
    }
    return players;
  },

  getById: function(id) {
    return (
      this.list({}).find(function(player) {
        return String(player.player_id) === String(id);
      }) || null
    );
  },

  getByCode: function(federationCode) {
    const target = String(federationCode || "").trim();
    if (!target) return null;
    return (
      this.list({}).find(function(player) {
        return (
          String(player.federation_player_code) === target ||
          String(player.player_id) === target
        );
      }) || null
    );
  },

  getProfile: function(playerIdOrCode) {
    const player = this.getById(playerIdOrCode) || this.getByCode(playerIdOrCode);
    if (!player) return null;

    const clubs = Database.indexBy(APP.SHEETS.CLUBS, "club_id", { useCache: true });
    const categories = Database.indexBy(APP.SHEETS.CATEGORIES, "category_id", { useCache: true });
    const categoryRankings = Database.findByField(
      APP.SHEETS.PLAYER_CATEGORY_RANKINGS,
      "player_id",
      player.player_id,
      { useCache: true }
    ).map(function(rec) {
      let events = [];
      try {
        events = rec.events_json ? JSON.parse(rec.events_json) : [];
      } catch (err) {
        events = [];
      }
      const cat = categories[String(rec.category_id)] || {};
      return Object.assign({}, rec, {
        category_code: cat.code || rec.category_id,
        category_name_ar: cat.name_ar || "",
        category_name_en: cat.name_en || "",
        events: events,
      });
    });

    const club = clubs[String(player.club_id)] || {};
    return {
      player: player,
      club: {
        club_id: player.club_id || "",
        name_ar: club.name_ar || "",
        name_en: club.name_en || "",
      },
      categoryRankings: categoryRankings,
    };
  },
};
