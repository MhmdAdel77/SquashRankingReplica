const SearchService = {
  players: function(query, filters) {
    const q = String(query || "").trim().toLocaleLowerCase();
    return PlayerService.list(filters).filter(function(player) {
      if (!q) return true;
      return [
        player.player_id,
        player.federation_player_code,
        player.full_name_ar,
        player.full_name_en,
      ].some(function(value) {
        return String(value || "").toLocaleLowerCase().indexOf(q) !== -1;
      });
    });
  },
};
