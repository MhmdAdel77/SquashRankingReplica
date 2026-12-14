/**
 * LiveVersion — عدّاد نسخ خفيف للنتائج اللحظية.
 * يُرفع (bump) فقط عندما تتغير نتائج فئة فعلاً، بعد أن يصبح كاشها جاهزاً.
 * المتصفح يستعلم عنه كل ~15 ثانية (apiGetLiveVersion) ولا يحمّل الجدول إلا إذا تغيّرت نسخة فئته.
 */
const LiveVersion = {
  KEY: "LIVE_VERSION_STATE",
  CHECKED_KEY: "LMS_CHECKED_AT",

  empty_: function () {
    return { v: 0, cats: {}, at: "" };
  },

  get: function () {
    let raw = null;
    try {
      raw = CacheService.getScriptCache().get(this.KEY);
    } catch (e) {}
    if (!raw) raw = PropertiesService.getScriptProperties().getProperty(this.KEY);
    try {
      const s = raw ? JSON.parse(raw) : this.empty_();
      s.cats = s.cats || {};
      return s;
    } catch (e) {
      return this.empty_();
    }
  },

  /** رقم النسخة المقابل لفئة (أو الرقم العام إذا لم تُحدَّد فئة). */
  stampFor: function (categoryId) {
    const s = this.get();
    const cat = String(categoryId || "").trim();
    return cat ? s.cats[cat] || 0 : s.v || 0;
  },

  bump: function (categoryIds) {
    const s = this.get();
    s.v = Date.now();
    s.at = new Date().toISOString();
    (categoryIds || []).forEach(function (c) {
      s.cats[String(c)] = s.v;
    });
    const raw = JSON.stringify(s);
    PropertiesService.getScriptProperties().setProperty(this.KEY, raw);
    try {
      CacheService.getScriptCache().put(this.KEY, raw, 21600);
    } catch (e) {}
    return s;
  },

  /** نبض المزامنة: آخر مرة فحص فيها الـ trigger المصدر (حتى لو لم يتغير شيء). */
  markChecked: function () {
    try {
      CacheService.getScriptCache().put(this.CHECKED_KEY, new Date().toISOString(), 900);
    } catch (e) {}
  },
  getChecked: function () {
    try {
      return CacheService.getScriptCache().get(this.CHECKED_KEY) || "";
    } catch (e) {
      return "";
    }
  },
};
