/**
 * Idempotent database seed service for official categories, GOLD points table,
 * season defaults, configurable ranking rules, and planned 2026-2027 calendar.
 */
const SeedService = {
  OFFICIAL_CATEGORIES: Object.freeze([
    { category_id: "BS_U11", code: "BS U11", name_ar: "ناشئين تحت 11 سنة", name_en: "Boys U11", gender: "M", age_group: "U11", sort_order: 1, active: true },
    { category_id: "BS_U13", code: "BS U13", name_ar: "ناشئين تحت 13 سنة", name_en: "Boys U13", gender: "M", age_group: "U13", sort_order: 2, active: true },
    { category_id: "BS_U15", code: "BS U15", name_ar: "ناشئين تحت 15 سنة", name_en: "Boys U15", gender: "M", age_group: "U15", sort_order: 3, active: true },
    { category_id: "BS_U17", code: "BS U17", name_ar: "ناشئين تحت 17 سنة", name_en: "Boys U17", gender: "M", age_group: "U17", sort_order: 4, active: true },
    { category_id: "BS_U19", code: "BS U19", name_ar: "ناشئين تحت 19 سنة", name_en: "Boys U19", gender: "M", age_group: "U19", sort_order: 5, active: true },
    { category_id: "BS_U23", code: "BS U23", name_ar: "تحت 23 سنة رجال", name_en: "Boys U23", gender: "M", age_group: "U23", sort_order: 6, active: true },
    { category_id: "MS", code: "MS", name_ar: "عمومي رجال", name_en: "Men's Senior", gender: "M", age_group: "SENIOR", sort_order: 7, active: true },
    { category_id: "GS_U11", code: "GS U11", name_ar: "ناشئات تحت 11 سنة", name_en: "Girls U11", gender: "F", age_group: "U11", sort_order: 8, active: true },
    { category_id: "GS_U13", code: "GS U13", name_ar: "ناشئات تحت 13 سنة", name_en: "Girls U13", gender: "F", age_group: "U13", sort_order: 9, active: true },
    { category_id: "GS_U15", code: "GS U15", name_ar: "ناشئات تحت 15 سنة", name_en: "Girls U15", gender: "F", age_group: "U15", sort_order: 10, active: true },
    { category_id: "GS_U17", code: "GS U17", name_ar: "ناشئات تحت 17 سنة", name_en: "Girls U17", gender: "F", age_group: "U17", sort_order: 11, active: true },
    { category_id: "GS_U19", code: "GS U19", name_ar: "ناشئات تحت 19 سنة", name_en: "Girls U19", gender: "F", age_group: "U19", sort_order: 12, active: true },
    { category_id: "GS_U23", code: "GS U23", name_ar: "تحت 23 سنة سيدات", name_en: "Girls U23", gender: "F", age_group: "U23", sort_order: 13, active: true },
    { category_id: "WS", code: "WS", name_ar: "عمومي سيدات", name_en: "Women's Senior", gender: "F", age_group: "SENIOR", sort_order: 14, active: true },
  ]),

  PLANNED_CALENDAR_2026_2027: Object.freeze([
    {
      tournament_id: "CAL_2026_ALEXANDRIA_REGIONAL",
      name: "منطقة الإسكندرية 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "REGIONS",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-09-10",
      planned_end_date: "2026-09-18",
      start_date: "2026-09-10",
      end_date: "2026-09-18",
      source_url: "https://www.tournamentsoftware.com/sport/tournament.aspx?id=A60F5B12-BE31-4B13-AA89-04CE833360BB",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "أول بطولة رسمية بالموسم 26-27.",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_GEZIRA_CLUB",
      name: "بطولة نادي الجزيرة 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_1",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-10-01",
      planned_end_date: "2026-10-08",
      start_date: "2026-10-01",
      end_date: "2026-10-08",
      source_url: "",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "بطولة رسمية مدمجة بشيت التصنيف (بالتزامن مع الزهور، لا يجوز الاشتراك في البطولتين).",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_ZOHOUR_CLUB",
      name: "بطولة نادي الزهور 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_1",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-10-01",
      planned_end_date: "2026-10-08",
      start_date: "2026-10-01",
      end_date: "2026-10-08",
      source_url: "",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "بطولة رسمية مدمجة بشيت التصنيف (بالتزامن مع الجزيرة، لا يجوز الاشتراك في البطولتين).",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_EGYPT_CUP",
      name: "كأس مصر 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "EGYPT_CUP",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-10-22",
      planned_end_date: "2026-10-31",
      start_date: "2026-10-22",
      end_date: "2026-10-31",
      source_url: "",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "بطولة كأس مصر الرسمية للموسم 26-27.",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_EL_SEID_CLUB",
      name: "بطولة نادي الصيد 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_2",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-11-26",
      planned_end_date: "2026-12-02",
      start_date: "2026-11-26",
      end_date: "2026-12-02",
      source_url: "",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "أندية فئة B (المركز الأول = 535 نقطة).",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_MAADI_CLUB",
      name: "بطولة نادي المعادي 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_1",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-12-04",
      planned_end_date: "2026-12-10",
      start_date: "2026-12-04",
      end_date: "2026-12-10",
      source_url: "https://www.tournamentsoftware.com/sport/draws.aspx?id=BF816316-42D7-47DC-BB6A-43F9CAF18542",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "COMPLETED",
      notes: "أندية فئة A (دور 32 رئيسي = 170 نقطة). لا يجوز الاشتراك في المعادي وسبورتنج معاً.",
      last_sync_at: "",
    },
    {
      tournament_id: "TS_95411C4E_7723_4D2C_B166_77D0889EE8A7",
      name: "بطولة نادي سبورتنج 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_1",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-12-10",
      planned_end_date: "2026-12-15",
      start_date: "2026-12-10",
      end_date: "2026-12-15",
      source_url: "https://www.tournamentsoftware.com/sport/draws.aspx?id=95411C4E-7723-4D2C-B166-77D0889EE8A7",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "ACTIVE",
      notes: "البطولة الجارية حالياً — أندية فئة A (دور 32 رئيسي = 170 نقطة).",
      last_sync_at: "",
    },
    {
      tournament_id: "CAL_2026_NEW_GIZA_CLUB",
      name: "بطولة نادي كلوب 1 (نيو جيزة) 26-27",
      season_id: "SEASON_2026_2027",
      tournament_class: "CLUB_TIER_2",
      points_table_id: "GOLD_OFFICIAL_V1",
      planned_start_date: "2026-12-24",
      planned_end_date: "2026-12-30",
      start_date: "2026-12-24",
      end_date: "2026-12-30",
      source_url: "",
      source_type: "TOURNAMENT_SOFTWARE",
      status: "PLANNED",
      notes: "البطولة القادمة رقم 6 — أندية فئة B (24-30 ديسمبر 2026).",
      last_sync_at: "",
    },
  ]),

  seedDefaults: function() {
    const catResult = Database.upsertBatch(
      APP.SHEETS.CATEGORIES,
      this.OFFICIAL_CATEGORIES.slice(),
      "category_id"
    );

    const seasonResult = Database.upsertBatch(
      APP.SHEETS.SEASONS,
      [
        {
          season_id: "SEASON_2026_2027",
          season_name: "2026-2027",
          start_date: "2026-08-01",
          end_date: "2027-07-31",
          // Intentionally blank until the official federation cutoff date is verified.
          age_reference_date: "",
          status: "ACTIVE",
        },
      ],
      "season_id"
    );

    const pointsRows = TournamentPointsService.buildGoldSeedRecords();
    const pointsResult = Database.upsertBatch(
      APP.SHEETS.TOURNAMENT_POINTS,
      pointsRows,
      "points_id"
    );

    const rulesRows = [
      {
        rule_id: "RULE_2026_FIRST_FOUR_DIVISOR",
        season_id: "SEASON_2026_2027",
        rule_type: "FIRST_FOUR_DIVISOR",
        rule_value: "4",
        effective_date: "2026-08-01",
        source_reference: "ESF Regulations Page 17 - Rule A",
      },
      {
        rule_id: "RULE_2026_TIER_5_8_DROP",
        season_id: "SEASON_2026_2027",
        rule_type: "TIER_5_8_DROP_LOWEST",
        rule_value: "1",
        effective_date: "2026-08-01",
        source_reference: "ESF Regulations Page 17 - Rule B",
      },
      {
        rule_id: "RULE_2026_TIER_5_8_DIVISOR_MODE",
        season_id: "SEASON_2026_2027",
        rule_type: "TIER_5_8_DIVISOR_MODE",
        rule_value: "REMAINING_COUNT",
        effective_date: "2026-08-01",
        source_reference: "ESF Regulations Page 17 - Rule B (pending official example verification)",
      },
      {
        rule_id: "RULE_2026_TIER_9_PLUS_DROP",
        season_id: "SEASON_2026_2027",
        rule_type: "TIER_9_PLUS_DROP_LOWEST",
        rule_value: "2",
        effective_date: "2026-08-01",
        source_reference: "ESF Regulations Page 17 - Rule C",
      },
      {
        rule_id: "RULE_2026_TIER_9_PLUS_DIVISOR_MODE",
        season_id: "SEASON_2026_2027",
        rule_type: "TIER_9_PLUS_DIVISOR_MODE",
        rule_value: "REMAINING_COUNT",
        effective_date: "2026-08-01",
        source_reference: "ESF Regulations Page 17 - Rule C (pending official example verification)",
      },
      {
        rule_id: "RULE_2026_ROUNDING_DECIMALS",
        season_id: "SEASON_2026_2027",
        rule_type: "ROUNDING_DECIMAL_PLACES",
        rule_value: "2",
        effective_date: "2026-08-01",
        source_reference: "Configurable precision setting",
      },
      {
        rule_id: "RULE_2026_WALKOVER_POLICY",
        season_id: "SEASON_2026_2027",
        rule_type: "WALKOVER_POINTS_POLICY",
        rule_value: "CONFIGURABLE_PENDING_REGULATION",
        effective_date: "2026-08-01",
        source_reference: "Pending official regulation confirmation",
      },
      {
        rule_id: "RULE_2026_RETIRED_POLICY",
        season_id: "SEASON_2026_2027",
        rule_type: "RETIRED_POINTS_POLICY",
        rule_value: "CONFIGURABLE_PENDING_REGULATION",
        effective_date: "2026-08-01",
        source_reference: "Pending official regulation confirmation",
      },
      {
        rule_id: "RULE_2026_WITHDRAWN_POLICY",
        season_id: "SEASON_2026_2027",
        rule_type: "WITHDRAWN_POINTS_POLICY",
        rule_value: "CONFIGURABLE_PENDING_REGULATION",
        effective_date: "2026-08-01",
        source_reference: "Pending official regulation confirmation",
      },
      {
        rule_id: "RULE_2026_DISQUALIFIED_POLICY",
        season_id: "SEASON_2026_2027",
        rule_type: "DISQUALIFIED_POINTS_POLICY",
        rule_value: "ZERO_PENDING_REGULATION",
        effective_date: "2026-08-01",
        source_reference: "Pending official regulation confirmation",
      },
    ];
    const rulesResult = Database.upsertBatch(
      APP.SHEETS.RANKING_RULES,
      rulesRows,
      "rule_id"
    );

    const calendarResult = Database.upsertBatch(
      APP.SHEETS.TOURNAMENTS,
      this.PLANNED_CALENDAR_2026_2027.slice(),
      "tournament_id"
    );

    const settingsResult = Database.upsertBatch(
      APP.SHEETS.SETTINGS,
      [
        {
          key: "active_season_id",
          value: "SEASON_2026_2027",
          description: "Currently active ranking season ID",
        },
        {
          key: "sync_interval_minutes",
          value: "15",
          description: "Scheduled live synchronization interval in minutes",
        },
        {
          key: "enforce_age_eligibility",
          value: "false",
          description: "Requires official season age_reference_date before enabling automatic blocking",
        },
      ],
      "key"
    );

    auditLog_(
      "system",
      "SEED",
      "Database",
      Database.spreadsheet().getId(),
      "Seeded categories, season, GOLD points, ranking rules, and planned calendar"
    );

    return {
      ok: true,
      categories: catResult,
      seasons: seasonResult,
      tournamentPoints: pointsResult,
      rankingRules: rulesResult,
      plannedCalendar: calendarResult,
      settings: settingsResult,
    };
  },
};
