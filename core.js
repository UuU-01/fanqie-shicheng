/* 番茄时光 core.js — 数据层与纯逻辑（浏览器 / Node 通用） */
(function (global) {
  'use strict';

  var STORE_VERSION = 1;
  var PREFIX = 'tt_v' + STORE_VERSION + '_';

  var DEFAULT_SETTINGS = {
    pomodoroMin: 25,
    breakMin: 5,
    sleepGoalMin: 450,      // 7.5 小时
    notifications: false,
    theme: 'auto',          // auto | light | dark
    lastExportAt: null,
    lastImportAt: null
  };

  var DEFAULT_HABITS = [
    { id: 'h1', name: '阅读', emoji: '📚' },
    { id: 'h2', name: '运动', emoji: '🏃' },
    { id: 'h3', name: '早睡', emoji: '🌙' }
  ];

  function pad(n) { return String(n).padStart(2, '0'); }

  function toDateStr(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }

  function todayStr() { return toDateStr(new Date()); }

  function addDays(dateStr, n) {
    var p = dateStr.split('-').map(Number);
    var dt = new Date(p[0], p[1] - 1, p[2]);
    dt.setDate(dt.getDate() + n);
    return toDateStr(dt);
  }

  /* 最近 n 天日期（含 endDateStr，升序） */
  function lastNDates(n, endDateStr) {
    var end = endDateStr || todayStr();
    var out = [];
    for (var i = n - 1; i >= 0; i--) out.push(addDays(end, -i));
    return out;
  }

  function isoWeekKey(dateStr) {
    var p = dateStr.split('-').map(Number);
    var dt = new Date(p[0], p[1] - 1, p[2]);
    var day = (dt.getDay() + 6) % 7;               // 周一=0
    var thursday = new Date(dt);
    thursday.setDate(dt.getDate() - day + 3);
    var y4 = thursday.getFullYear();
    var jan1 = new Date(y4, 0, 1);
    var week = Math.ceil((((thursday - jan1) / 86400000) + jan1.getDay() + 1) / 7);
    return y4 + '-W' + pad(week);
  }

  function weekRangeText(dateStr) {
    var p = dateStr.split('-').map(Number);
    var dt = new Date(p[0], p[1] - 1, p[2]);
    var day = (dt.getDay() + 6) % 7;
    var mon = new Date(dt); mon.setDate(dt.getDate() - day);
    var sun = new Date(dt); sun.setDate(dt.getDate() - day + 6);
    return (mon.getMonth() + 1) + '月' + mon.getDate() + '日 ~ ' + (sun.getMonth() + 1) + '月' + sun.getDate() + '日';
  }

  function fmtMin(min) {
    min = Math.round(min);
    if (min < 60) return min + ' 分钟';
    var h = Math.floor(min / 60), m = min % 60;
    return m ? h + ' 小时 ' + m + ' 分' : h + ' 小时';
  }

  /* 睡眠时长：bed '23:30' wake '07:00' → 分钟；跨零点自动处理 */
  function sleepDuration(bed, wake) {
    var bp = bed.split(':').map(Number);
    var wp = wake.split(':').map(Number);
    var mins = (wp[0] * 60 + wp[1]) - (bp[0] * 60 + bp[1]);
    if (mins < 0) mins += 24 * 60;
    return mins;
  }

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- 存储层 ---------- */
  var store = {
    _read: function (key, fallback) {
      try {
        var raw = localStorage.getItem(PREFIX + key);
        return raw == null ? fallback : JSON.parse(raw);
      } catch (e) { return fallback; }
    },
    _write: function (key, val) {
      try { localStorage.setItem(PREFIX + key, JSON.stringify(val)); } catch (e) {}
    },
    data: { study: [], sleep: [], plans: {}, habits: null, reflections: [] },
    settings: null,

    getRaw: function (key, fallback) { return this._read(key, fallback); },
    setRaw: function (key, val) { this._write(key, val); },

    load: function () {
      this.data.study = this._read('study', []);
      this.data.sleep = this._read('sleep', []);
      this.data.plans = this._read('plans', {});
      this.data.habits = this._read('habits', null);
      if (!this.data.habits || !Array.isArray(this.data.habits.list)) {
        this.data.habits = { list: JSON.parse(JSON.stringify(DEFAULT_HABITS)), checkins: {} };
      }
      if (!this.data.habits.checkins) this.data.habits.checkins = {};
      this.data.reflections = this._read('reflections', []);
      this.settings = Object.assign({}, DEFAULT_SETTINGS, this._read('settings', {}));
    },

    saveStudy: function () { this._write('study', this.data.study); },
    saveSleep: function () { this._write('sleep', this.data.sleep); },
    savePlans: function () { this._write('plans', this.data.plans); },
    saveHabits: function () { this._write('habits', this.data.habits); },
    saveReflections: function () { this._write('reflections', this.data.reflections); },
    saveSettings: function () { this._write('settings', this.settings); },
    saveAll: function () {
      this.saveStudy(); this.saveSleep(); this.savePlans();
      this.saveHabits(); this.saveReflections(); this.saveSettings();
    },

    exportData: function () {
      return {
        app: '番茄时光',
        version: STORE_VERSION,
        exportedAt: new Date().toISOString(),
        data: {
          study: this.data.study,
          sleep: this.data.sleep,
          plans: this.data.plans,
          habits: this.data.habits,
          reflections: this.data.reflections,
          settings: this.settings
        }
      };
    },

    importData: function (obj) {
      var d = obj && obj.data;
      if (!d || typeof d !== 'object') return false;
      this.data.study = Array.isArray(d.study) ? d.study : [];
      this.data.sleep = Array.isArray(d.sleep) ? d.sleep : [];
      this.data.plans = (d.plans && typeof d.plans === 'object') ? d.plans : {};
      this.data.habits = (d.habits && Array.isArray(d.habits.list))
        ? d.habits : { list: JSON.parse(JSON.stringify(DEFAULT_HABITS)), checkins: {} };
      if (!this.data.habits.checkins) this.data.habits.checkins = {};
      this.data.reflections = Array.isArray(d.reflections) ? d.reflections : [];
      this.settings = Object.assign({}, DEFAULT_SETTINGS, d.settings || {});
      this.saveAll();
      return true;
    },

    clearAll: function () {
      this.data.study = [];
      this.data.sleep = [];
      this.data.plans = {};
      this.data.habits = { list: JSON.parse(JSON.stringify(DEFAULT_HABITS)), checkins: {} };
      this.data.reflections = [];
      this.settings = Object.assign({}, DEFAULT_SETTINGS);
      this.saveAll();
    }
  };

  /* ---------- 统计 ---------- */
  function studySessionsOn(dateStr) { return store.data.study.filter(function (s) { return s.date === dateStr; }); }
  function studyMinutesOn(dateStr) {
    return studySessionsOn(dateStr).reduce(function (a, s) { return a + (s.minutes || 0); }, 0);
  }
  function pomodorosOn(dateStr) {
    return studySessionsOn(dateStr).filter(function (s) { return s.type === 'pomodoro'; }).length;
  }
  function hasCheckinOn(dateStr) {
    if (studySessionsOn(dateStr).length > 0) return true;
    var hb = store.data.habits.checkins[dateStr];
    return !!(hb && hb.length);
  }
  /* 连续打卡天数：今天没打卡时允许从昨天起算 */
  function streakDays() {
    var day = todayStr();
    if (!hasCheckinOn(day)) day = addDays(day, -1);
    var n = 0;
    while (hasCheckinOn(day)) { n++; day = addDays(day, -1); }
    return n;
  }
  function weekStudyMinutes(endDateStr) {
    return lastNDates(7, endDateStr).map(function (d) { return studyMinutesOn(d); });
  }
  function weekSleepMinutes(endDateStr) {
    return lastNDates(7, endDateStr).map(function (d) {
      var rec = sleepRecordOn(d);
      return rec ? rec.minutes : 0;
    });
  }
  function sleepRecordOn(wakeDateStr) {
    var recs = store.data.sleep.filter(function (r) { return r.wakeDate === wakeDateStr; });
    return recs.length ? recs[recs.length - 1] : null;
  }
  function sleepAvgLast7(endDateStr) {
    var vals = weekSleepMinutes(endDateStr).filter(function (v) { return v > 0; });
    if (!vals.length) return 0;
    return Math.round(vals.reduce(function (a, b) { return a + b; }, 0) / vals.length);
  }
  function todoProgress(dateStr) {
    var plan = store.data.plans[dateStr];
    if (!plan || !plan.todos || !plan.todos.length) return { done: 0, total: 0, pct: 0 };
    var done = plan.todos.filter(function (t) { return t.done; }).length;
    return { done: done, total: plan.todos.length, pct: Math.round(done / plan.todos.length * 100) };
  }

  var QUOTES = [
    '种一棵树最好的时间是十年前，其次是现在。',
    '不积跬步，无以至千里。',
    '今天的努力，是明天的底气。',
    '专注当下，把一件事做好。',
    '自律给我自由。',
    '慢慢来，比较快。',
    '完成比完美更重要。',
    '每天进步一点点，坚持带来大改变。',
    '把时间花在值得的地方。',
    '小目标，大坚持。'
  ];

  var TT = {
    VERSION: STORE_VERSION,
    PREFIX: PREFIX,
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    DEFAULT_HABITS: DEFAULT_HABITS,
    QUOTES: QUOTES,
    store: store,
    pad: pad, toDateStr: toDateStr, todayStr: todayStr, addDays: addDays,
    lastNDates: lastNDates, isoWeekKey: isoWeekKey, weekRangeText: weekRangeText,
    fmtMin: fmtMin, sleepDuration: sleepDuration, uid: uid,
    studySessionsOn: studySessionsOn, studyMinutesOn: studyMinutesOn, pomodorosOn: pomodorosOn,
    hasCheckinOn: hasCheckinOn, streakDays: streakDays,
    weekStudyMinutes: weekStudyMinutes, weekSleepMinutes: weekSleepMinutes,
    sleepRecordOn: sleepRecordOn, sleepAvgLast7: sleepAvgLast7, todoProgress: todoProgress
  };

  global.TT = TT;
  if (typeof module !== 'undefined' && module.exports) module.exports = TT;
})(typeof window !== 'undefined' ? window : globalThis);
