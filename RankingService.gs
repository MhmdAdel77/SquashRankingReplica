const RankingService = {
  list: function(filters) {
    filters = filters || {};
    let rows = Database.records(APP.SHEETS.RANKINGS, { useCache: true });
    ["season", "category_id", "player_id"].forEach(function(key) {
      if (filters[key] !== undefined && filters[key] !== "") {
        rows = rows.filter(function(row) {
          return String(row[key]) === String(filters[key]);
        });
      }
    });
    rows.sort(function(a, b) {
      const rankA = Number(a.rank) || Number.MAX_SAFE_INTEGER;
      const rankB = Number(b.rank) || Number.MAX_SAFE_INTEGER;
      return rankA - rankB;
    });
    return rows;
  },

  getTable: function(filters) {
    const rankings = this.list(filters);
    const playerMap = Database.indexBy(APP.SHEETS.PLAYERS, "player_id", { useCache: true });
    const clubMap = Database.indexBy(APP.SHEETS.CLUBS, "club_id", { useCache: true });
    const categoryMap = Database.indexBy(APP.SHEETS.CATEGORIES, "category_id", { useCache: true });

    return rankings.map(function(row) {
      const player = playerMap[String(row.player_id)] || {};
      const club = clubMap[String(player.club_id)] || {};
      const category = categoryMap[String(row.category_id)] || {};
      return Object.assign({}, row, {
        federation_player_code: player.federation_player_code || "",
        player_name_ar: player.full_name_ar || "",
        player_name_en: player.full_name_en || "",
        club_id: club.name_ar || player.club_id || "",
        club_code: player.club_id || "",
        club_name_ar: club.name_ar || "",
        club_name_en: club.name_en || "",
        category_code: category.code || row.category_id || "",
        category_name_ar: category.name_ar || "",
      });
    });
  },
};
