const CategoryService = {
  list: function() {
    return Database.records(APP.SHEETS.CATEGORIES, { useCache: true })
      .filter(function(row) {
        return String(row.active).toLowerCase() !== "false";
      })
      .sort(function(a, b) {
        return (Number(a.sort_order) || 9999) - (Number(b.sort_order) || 9999);
      });
  },
};
