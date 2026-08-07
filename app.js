/* 番茄时光 app.js — 界面与交互 */
(function () {
  'use strict';
  var TT = window.TT;
  var store = TT.store;

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  var WEEK_CN = ['日', '一', '二', '三', '四', '五', '六'];
  function weekdayCn(dateStr) { return '周' + WEEK_CN[new Date(dateStr + 'T00:00:00').getDay()]; }
  function hm(ts) {
    var d = new Date(ts);
    return TT.pad(d.getHours()) + ':' + TT.pad(d.getMinutes());
  }

  /* ---------------- Toast ---------------- */
  function showToast(msg) {
    var root = $('#toast-root');
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    root.appendChild(el);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { el.remove(); }, 350);
    }, 2200);
  }

  /* ---------------- Modal ---------------- */
  function openSheet(html) {
    var root = $('#modal-root');
    root.innerHTML = '';
    var mask = document.createElement('div');
    mask.className = 'modal-mask';
    var sheet = document.createElement('div');
    sheet.className = 'modal-sheet';
    sheet.innerHTML = html;
    mask.appendChild(sheet);
    root.appendChild(mask);
    function close() { mask.remove(); root.innerHTML = ''; }
    mask.addEventListener('click', function (e) { if (e.target === mask) close(); });
    return { close: close, sheet: sheet, mask: mask };
  }

  function confirmSheet(title, message, okText, danger) {
    return new Promise(function (resolve) {
      var m = openSheet(
        '<h3>' + esc(title) + '</h3>' +
        '<p class="modal-tip">' + esc(message) + '</p>' +
        '<div class="modal-actions">' +
        '<button class="btn" data-cb="cancel">取消</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" data-cb="ok">' + esc(okText || '确定') + '</button>' +
        '</div>'
      );
      m.sheet.addEventListener('click', function (e) {
        var cb = e.target && e.target.getAttribute && e.target.getAttribute('data-cb');
        if (cb === 'ok') { m.close(); resolve(true); }
        else if (cb === 'cancel') { m.close(); resolve(false); }
      });
    });
  }

  /* ---------------- State ---------------- */
  var state = {
    activeTab: 'today',
    timer: null,
    durationMin: 25,
    sleepEditId: null,
    reflectEditDate: null,
    mood: 3
  };

  /* ---------------- Theme ---------------- */
  function applyTheme() {
    var t = store.settings.theme;
    var dark = t === 'dark' || (t === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    var meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#17151A' : '#FF5A5F');
  }

  /* ---------------- Timer ---------------- */
  var TIMER_SAVE = 'timer';

  function persistTimer() {
    if (state.timer && (state.timer.running || state.timer.accMs > 0 || state.timer.mode === 'break')) {
      store.setRaw(TIMER_SAVE, state.timer);
    } else {
      store.setRaw(TIMER_SAVE, null);
    }
  }

  function freshTimer(mode) {
    return { mode: mode, running: false, startedAt: null, accMs: 0, durationMs: 0, endAt: null };
  }

  function restoreTimer() {
    var t = store.getRaw(TIMER_SAVE, null);
    if (!t) { state.timer = freshTimer('pomodoro'); return; }
    state.timer = { mode: t.mode || 'pomodoro', running: !!t.running, startedAt: t.startedAt || null, accMs: t.accMs || 0, durationMs: t.durationMs || 0, endAt: t.endAt || null };
    if (t.running) {
      if (t.mode === 'pomodoro' && t.endAt) {
        if (t.endAt <= Date.now()) {
          recordStudy('pomodoro', Math.max(1, Math.round((t.durationMs || 0) / 60000)), t.startedAt || Date.now(), Date.now(), '');
          state.timer = freshTimer('pomodoro');
          showToast('上次的番茄已完成并打卡 ✅');
        }
      } else if (t.mode === 'break' && t.endAt && t.endAt <= Date.now()) {
        state.timer = freshTimer('pomodoro');
      }
    }
    if (t.mode === 'break' && !t.running) state.timer = freshTimer('pomodoro');
    persistTimer();
  }

  function timerRemainingMs() {
    var t = state.timer;
    if (!t) return 0;
    if (t.running && t.mode === 'pomodoro' && t.endAt) return Math.max(0, t.endAt - Date.now());
    if (t.running && t.mode === 'break' && t.endAt) return Math.max(0, t.endAt - Date.now());
    if (t.running && t.mode === 'free') return t.accMs + (Date.now() - t.startedAt);
    return t.mode === 'free' ? t.accMs : ((t.durationMs || state.durationMin * 60000) - t.accMs);
  }

  function recordStudy(type, minutes, startTs, endTs, note) {
    store.data.study.push({
      id: TT.uid(),
      type: type,
      date: TT.toDateStr(new Date(startTs)),
      startTs: startTs,
      endTs: endTs,
      minutes: minutes,
      note: note || ''
    });
    store.saveStudy();
  }

  function notify(title, body) {
    try {
      if (store.settings.notifications && ('Notification' in window) && Notification.permission === 'granted') {
        new Notification(title, { body: body, icon: 'icons/icon-192.png' });
      }
    } catch (e) {}
  }

  function startTimer() {
    var t = state.timer;
    var now = Date.now();
    if (t.mode === 'pomodoro') {
      if (!t.durationMs || t.durationMs <= 0) t.durationMs = state.durationMin * 60000;
      if (t.accMs >= t.durationMs) t.accMs = 0;
      t.startedAt = now;
      t.endAt = now + (t.durationMs - t.accMs);
      t.running = true;
    } else if (t.mode === 'free') {
      t.startedAt = now;
      t.running = true;
    } else if (t.mode === 'break') {
      t.startedAt = now;
      t.endAt = now + t.durationMs;
      t.running = true;
    }
    persistTimer();
    renderFocus();
  }

  function pauseTimer() {
    var t = state.timer;
    var now = Date.now();
    if (!t.running) return;
    if (t.mode === 'pomodoro' || t.mode === 'break') {
      t.accMs = t.accMs + (t.endAt ? t.endAt - now : 0);
      t.endAt = null;
    } else if (t.mode === 'free') {
      t.accMs = t.accMs + (now - t.startedAt);
    }
    t.running = false;
    t.startedAt = null;
    persistTimer();
    renderFocus();
  }

  function resetTimer() {
    state.timer = freshTimer('pomodoro');
    persistTimer();
    renderFocus();
  }

  function completePomodoro(early) {
    var t = state.timer;
    var now = Date.now();
    var minutes = early ? Math.max(1, Math.round((now - t.startedAt) / 60000)) : state.durationMin;
    recordStudy('pomodoro', minutes, t.startedAt, now, '');
    showToast('番茄完成，已打卡 ✅ 休息一下吧');
    notify('🍅 番茄完成', '专注 ' + minutes + ' 分钟，休息一下吧');
    state.timer = { mode: 'break', running: true, startedAt: now, accMs: 0, durationMs: store.settings.breakMin * 60000, endAt: now + store.settings.breakMin * 60000 };
    persistTimer();
    renderFocus();
    renderToday();
  }

  function completeFree() {
    var t = state.timer;
    var now = Date.now();
    var elapsed = t.accMs + (t.running && t.startedAt ? now - t.startedAt : 0);
    pauseTimer();
    var minutes = Math.round(elapsed / 60000);
    if (minutes < 1) {
      showToast('本次时长不足 1 分钟，未保存');
      resetTimer();
      return;
    }
    var m = openSheet(
      '<h3>本次专注完成</h3>' +
      '<p class="modal-tip">时长 <b>' + TT.fmtMin(minutes) + '</b>，是否保存打卡？</p>' +
      '<div class="field"><label>备注（可选）</label><input class="input" id="free-note" placeholder="如：数学 / 背单词" maxlength="50"></div>' +
      '<div class="modal-actions">' +
      '<button class="btn" id="free-cancel">放弃</button>' +
      '<button class="btn primary" id="free-save">保存打卡</button>' +
      '</div>'
    );
    m.sheet.querySelector('#free-cancel').addEventListener('click', function () { m.close(); resetTimer(); showToast('已放弃本次记录'); });
    m.sheet.querySelector('#free-save').addEventListener('click', function () {
      var note = m.sheet.querySelector('#free-note').value.trim();
      recordStudy('free', minutes, now - elapsed, now, note);
      m.close();
      resetTimer();
      showToast('已打卡 ' + TT.fmtMin(minutes) + ' 🎉');
      renderToday();
    });
  }

  function skipBreak() {
    state.timer = freshTimer('pomodoro');
    persistTimer();
    renderFocus();
  }

  function tick() {
    var t = state.timer;
    if (!t) return;
    var rem = timerRemainingMs();
    if (t.mode === 'pomodoro' && t.running && rem <= 0) { completePomodoro(false); return; }
    if (t.mode === 'break' && t.running && rem <= 0) {
      showToast('休息结束 ☕ 开始下一个番茄吧');
      notify('☕ 休息结束', '准备好就开始下一个番茄吧');
      state.timer = freshTimer('pomodoro');
      persistTimer();
      renderFocus();
      return;
    }
    if (state.activeTab === 'focus' || t.running) updateTimerUI();
  }

  function fmtMs(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    if (h > 0) return TT.pad(h) + ':' + TT.pad(m) + ':' + TT.pad(sec);
    return TT.pad(m) + ':' + TT.pad(sec);
  }

  function updateTimerUI() {
    var num = $('#tab-focus .time .num');
    if (!num) return;
    var t = state.timer;
    num.textContent = fmtMs(timerRemainingMs());
    var ring = $('#tab-focus .timer-ring circle[stroke-dasharray]');
    if (ring && t.mode !== 'free') {
      var total = t.durationMs || state.durationMin * 60000;
      var progress = 1 - timerRemainingMs() / total;
      var C = 2 * Math.PI * 100;
      ring.setAttribute('stroke-dashoffset', String(C * Math.max(0, Math.min(1, 1 - progress))));
    }
  }

  /* ---------------- Charts ---------------- */
  function barChartSVG(values, labels, fmt, todayIndex) {
    var W = 320, H = 132, baseY = 112, topY = 24;
    var maxV = Math.max.apply(null, values.concat([1]));
    var n = values.length;
    var slot = W / n;
    var bw = Math.min(30, slot * 0.55);
    var s = '';
    for (var i = 0; i < n; i++) {
      var v = values[i];
      var h = Math.max(2, (v / maxV) * (baseY - topY));
      var x = i * slot + (slot - bw) / 2;
      var y = baseY - h;
      var isT = todayIndex === i;
      var fill = isT ? '#FF5A5F' : (v > 0 ? '#F3B8B5' : '#E8E2DB');
      s += '<rect class="chart-bar" x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="6" fill="' + fill + '"/>';
      if (v > 0) s += '<text class="chart-value" x="' + (x + bw / 2).toFixed(1) + '" y="' + (y - 5).toFixed(1) + '">' + fmt(v) + '</text>';
      s += '<text class="chart-label' + (isT ? ' today' : '') + '" x="' + (x + bw / 2).toFixed(1) + '" y="' + (baseY + 14) + '">' + labels[i] + '</text>';
    }
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '">' + s + '</svg>';
  }

  function weekDayLabels(endDateStr) {
    return TT.lastNDates(7, endDateStr).map(function (d) {
      return '周' + WEEK_CN[new Date(d + 'T00:00:00').getDay()];
    });
  }

  function hashDate(d) {
    var h = 0;
    for (var i = 0; i < d.length; i++) { h = (h * 31 + d.charCodeAt(i)) | 0; }
    return Math.abs(h);
  }

  /* ---------------- Render: Today ---------------- */
  function renderToday() {
    var el = $('#tab-today');
    var today = TT.todayStr();
    var study = TT.studySessionsOn(today);
    var studyMin = TT.studyMinutesOn(today);
    var pomos = TT.pomodorosOn(today);
    var sleep = TT.sleepRecordOn(today);
    var streak = TT.streakDays();
    var quote = TT.QUOTES[hashDate(today) % TT.QUOTES.length];
    var prog = TT.todoProgress(today);
    var weekStudy = TT.weekStudyMinutes(today);
    var checkedToday = store.data.habits.checkins[today] || [];

    var studyHtml = study.length
      ? study.slice().reverse().map(function (s) {
          return '<div class="list-item">' +
            '<span class="badge ' + (s.type === 'pomodoro' ? 'pomodoro' : 'free') + '">' + (s.type === 'pomodoro' ? '番茄' : '自由') + '</span>' +
            '<div class="grow"><div class="t">' + hm(s.startTs) + ' - ' + hm(s.endTs) + (s.note ? ' · ' + esc(s.note) : '') + '</div><div class="s">' + TT.fmtMin(s.minutes) + '</div></div>' +
            '<button class="mini-btn danger" data-action="del-study" data-id="' + s.id + '">✕</button>' +
            '</div>';
        }).join('')
      : '<div class="empty">今天还没有学习打卡，去「专注」开始一个番茄吧 🍅</div>';

    var habitHtml = store.data.habits.list.length
      ? store.data.habits.list.map(function (h) {
          var on = checkedToday.indexOf(h.id) >= 0;
          return '<div class="list-item">' +
            '<div class="todo-check' + (on ? ' on' : '') + '" data-action="toggle-habit-today" data-hid="' + h.id + '">✓</div>' +
            '<div class="grow"><div class="t">' + esc(h.emoji || '') + ' ' + esc(h.name) + '</div></div>' +
            '</div>';
        }).join('')
      : '<div class="empty">还没有习惯，去「规划」页添加吧</div>';

    var sleepVal = sleep ? (sleep.minutes / 60).toFixed(1) + ' 小时' : '--';
    var sleepOk = sleep ? (sleep.minutes >= store.settings.sleepGoalMin ? '达标' : '不足') : '未记录';

    el.innerHTML =
      '<div class="greet">' +
      '<div class="date">' + today + ' ' + weekdayCn(today) + '</div>' +
      (streak > 0 ? '<span class="streak-pill">🔥 已连续打卡 ' + streak + ' 天</span>' : '<span class="streak-pill">今天开始你的第一次打卡吧</span>') +
      '</div>' +

      '<div class="quote-card">💬 ' + esc(quote) + '</div>' +

      '<div class="stat-grid">' +
      '<div class="stat-card accent"><div class="label">今日学习</div><div class="value">' + studyMin + '<small> 分钟</small></div></div>' +
      '<div class="stat-card"><div class="label">今日番茄</div><div class="value">' + pomos + '<small> 个</small></div></div>' +
      '<div class="stat-card"><div class="label">昨晚睡眠</div><div class="value">' + sleepVal + '<small> ' + sleepOk + '</small></div></div>' +
      '<div class="stat-card"><div class="label">今日待办</div><div class="value">' + prog.done + '/' + prog.total + '<small> 完成</small></div></div>' +
      '</div>' +

      '<div class="quick-row">' +
      '<button class="quick-btn" data-action="go-focus"><span class="ic">⏱️</span>开始专注</button>' +
      '<button class="quick-btn" data-action="go-sleep"><span class="ic">😴</span>记录睡眠</button>' +
      '<button class="quick-btn" data-action="go-reflection"><span class="ic">📝</span>写反思</button>' +
      '</div>' +

      '<div class="card"><div class="card-title">本周学习 <span class="sub">分钟</span></div>' +
      (weekStudy.some(function (v) { return v > 0; }) ? barChartSVG(weekStudy, weekDayLabels(today), function (v) { return v >= 60 ? (v / 60).toFixed(1) + 'h' : String(v); }, 6) : '<div class="chart-empty">本周还没有学习记录，开始第一个番茄吧</div>') +
      '</div>' +

      '<div class="card"><div class="card-title">今日打卡</div>' +
      '<div class="divider-title">📚 学习打卡</div>' + studyHtml +
      '<div class="divider-title">✅ 习惯打卡</div>' + habitHtml +
      '</div>';
  }

  /* ---------------- Render: Focus ---------------- */
  function renderFocus() {
    var el = $('#tab-focus');
    var t = state.timer;
    var mode = t.mode;
    var running = t.running;
    var rem = timerRemainingMs();
    var total = mode === 'free' ? Math.max(1, t.accMs) : (t.durationMs || state.durationMin * 60000);
    var progress = mode === 'free' ? 0 : (1 - rem / total);

    var C = 2 * Math.PI * 100;
    var off = C * Math.max(0, Math.min(1, 1 - progress));
    var ringColor = mode === 'break' ? '#34C759' : '#FF5A5F';

    var mainBtn = '';
    var tip = '';

    if (mode === 'free') {
      tip = running ? '计时中，可随时结束并打卡' : (t.accMs > 0 ? '已暂停' : '开始后自动记录学习时长');
      if (!running) mainBtn = '<button class="btn primary block" data-action="timer-start">' + (t.accMs > 0 ? '继续计时' : '开始计时') + '</button>';
      else mainBtn = '<div class="btn-row"><button class="btn" data-action="timer-pause">暂停</button><button class="btn primary" data-action="timer-complete">结束并打卡</button></div>';
    } else if (mode === 'break') {
      tip = running ? '休息中 ☕' : '休息';
      mainBtn = '<button class="btn primary block" data-action="timer-skip-break">跳过休息</button>';
    } else {
      var mins = Math.round(total / 60000);
      tip = running ? '专注中，保持状态' : (t.accMs > 0 ? '已暂停' : '预计 ' + mins + ' 分钟');
      if (!running) mainBtn = '<button class="btn primary block" data-action="timer-start">' + (t.accMs > 0 ? '继续专注' : '开始专注') + '</button>';
      else {
        mainBtn =
          '<div class="btn-row">' +
          '<button class="btn" data-action="timer-pause">暂停</button>' +
          '<button class="btn primary" data-action="timer-complete">完成并打卡</button>' +
          '</div>' +
          '<div style="height:10px"></div>' +
          '<button class="btn ghost block" data-action="timer-cancel">放弃本次</button>';
      }
    }

    var pills = [15, 25, 45].map(function (m) {
      var active = !running && mode === 'pomodoro' && Math.round(total / 60000) === m && t.accMs === 0;
      return '<button class="pill' + (active ? ' active' : '') + '" data-action="set-duration" data-min="' + m + '">' + m + ' 分钟</button>';
    }).join('');

    el.innerHTML =
      '<div class="segmented">' +
      '<button id="mode-pomodoro" class="' + (mode === 'pomodoro' ? 'active' : '') + '" data-action="mode-pomodoro">🍅 番茄钟</button>' +
      '<button id="mode-free" class="' + (mode === 'free' ? 'active' : '') + '" data-action="mode-free">⏱️ 自由计时</button>' +
      '</div>' +

      '<div class="card timer-wrap">' +
      '<div class="timer-ring">' +
      '<svg width="230" height="230" viewBox="0 0 220 220">' +
      '<circle cx="110" cy="110" r="100" fill="none" stroke="var(--card-2)" stroke-width="12"/>' +
      '<circle cx="110" cy="110" r="100" fill="none" stroke="' + ringColor + '" stroke-width="12" stroke-linecap="round" stroke-dasharray="' + C + '" stroke-dashoffset="' + off + '" style="transition:stroke-dashoffset .4s linear"/>' +
      '</svg>' +
      '<div class="time"><div class="num">' + fmtMs(rem) + '</div><div class="tip">' + esc(tip) + '</div></div>' +
      '</div>' +
      (mode === 'pomodoro' && !running && t.accMs === 0 ? '<div class="pills">' + pills + '<span class="pill custom">自定义 <input id="custom-min" type="number" min="1" max="120" value="' + state.durationMin + '" inputmode="numeric"></span></div>' : '') +
      mainBtn +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title">使用小贴士</div>' +
      '<div class="muted">· 番茄钟到点自动打卡，也可提前「完成并打卡」<br>' +
      '· 自由计时：开始后锁屏/切后台也照常计时，结束手动打卡<br>' +
      '· 计时基于时间戳计算，熄屏也不怕丢失<br>' +
      '· 完成后会自动进入短休息（可在设置中调整时长）</div>' +
      '</div>';
  }

  /* ---------------- Render: Plan ---------------- */
  function renderPlan() {
    var el = $('#tab-plan');
    var today = TT.todayStr();
    var weekKey = 'week:' + TT.isoWeekKey(today);
    var weekGoal = (store.data.plans[weekKey] && store.data.plans[weekKey].goal) || '';
    var plan = store.data.plans[today] || { todos: [] };
    var prog = TT.todoProgress(today);
    var checkedToday = store.data.habits.checkins[today] || [];

    var todosHtml = plan.todos.length
      ? plan.todos.map(function (td) {
          return '<div class="list-item">' +
            '<div class="todo-check' + (td.done ? ' on' : '') + '" data-action="toggle-todo" data-id="' + td.id + '">✓</div>' +
            '<div class="grow"><div class="todo-text' + (td.done ? ' done' : '') + '">' + esc(td.text) + '</div></div>' +
            (td.pomodoros ? '<span class="todo-pom">🍅×' + td.pomodoros + '</span>' : '') +
            '<button class="mini-btn danger" data-action="del-todo" data-id="' + td.id + '">✕</button>' +
            '</div>';
        }).join('')
      : '<div class="empty">今天还没有待办，先列 1-3 件最重要的事吧</div>';

    var habitsHtml = store.data.habits.list.map(function (h) {
      var on = checkedToday.indexOf(h.id) >= 0;
      return '<div class="list-item">' +
        '<div class="todo-check' + (on ? ' on' : '') + '" data-action="toggle-habit-today" data-hid="' + h.id + '">✓</div>' +
        '<div class="grow"><div class="t">' + esc(h.emoji || '') + ' ' + esc(h.name) + '</div></div>' +
        '<button class="mini-btn danger" data-action="del-habit" data-id="' + h.id + '">✕</button>' +
        '</div>';
    }).join('');

    el.innerHTML =
      '<div class="card">' +
      '<div class="card-title">🎯 本周目标 <span class="sub">' + esc(TT.weekRangeText(today)) + '</span></div>' +
      '<div class="input-row"><input class="input" id="weekgoal-input" placeholder="本周最想完成的一件事…" maxlength="60" value="' + esc(weekGoal) + '"><button class="btn primary" data-action="save-weekgoal">保存</button></div>' +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title">📋 今日待办 <span class="sub">' + today + '</span></div>' +
      '<div class="input-row"><input class="input" id="todo-input" placeholder="添加待办…" maxlength="60"><input class="input" id="todo-pom" type="number" min="0" max="10" value="1" style="width:74px" title="预计番茄数"><button class="btn primary" data-action="add-todo">添加</button></div>' +
      (plan.todos.length ? '<div class="progress-track"><div class="progress-fill" style="width:' + prog.pct + '%"></div></div><div class="progress-text">' + prog.done + '/' + prog.total + ' 已完成 · ' + prog.pct + '%</div>' : '') +
      todosHtml +
      (plan.todos.some(function (t) { return t.done; }) ? '<div style="text-align:right;margin-top:6px"><button class="mini-btn" data-action="clear-done">清除已完成</button></div>' : '') +
      '</div>' +

      '<div class="card">' +
      '<div class="card-title">✅ 习惯打卡 <span class="sub">今日</span></div>' +
      '<div class="input-row"><input class="input" id="habit-input" placeholder="新习惯，如：喝水 8 杯" maxlength="20"><input class="input" id="habit-emoji" placeholder="表情" maxlength="4" style="width:70px"><button class="btn primary" data-action="add-habit">添加</button></div>' +
      habitsHtml +
      '</div>';
  }

  /* ---------------- Render: Sleep ---------------- */
  function renderSleep() {
    var el = $('#tab-sleep');
    var today = TT.todayStr();
    var weekSleep = TT.weekSleepMinutes(today);
    var avg = TT.sleepAvgLast7(today);
    var goal = store.settings.sleepGoalMin;
    var recs = store.data.sleep.slice().sort(function (a, b) { return a.wakeDate < b.wakeDate ? 1 : -1; }).slice(0, 10);
    var edit = state.sleepEditId ? store.data.sleep.filter(function (r) { return r.id === state.sleepEditId; })[0] : null;

    var listHtml = recs.length
      ? recs.map(function (r) {
          var ok = r.minutes >= goal;
          return '<div class="list-item">' +
            '<div class="grow"><div class="t">' + r.wakeDate + ' ' + weekdayCn(r.wakeDate) + '</div>' +
            '<div class="s">' + r.bed + ' 入睡 · ' + r.wake + ' 起床</div></div>' +
            '<span class="badge ' + (ok ? 'sleep-ok' : 'sleep-low') + '">' + (r.minutes / 60).toFixed(1) + 'h ' + (ok ? '达标' : '不足') + '</span>' +
            '<button class="mini-btn" data-action="edit-sleep" data-id="' + r.id + '">✎</button>' +
            '<button class="mini-btn danger" data-action="del-sleep" data-id="' + r.id + '">✕</button>' +
            '</div>';
        }).join('')
      : '<div class="empty">还没有睡眠记录，记录昨晚的睡眠吧</div>';

    el.innerHTML =
      '<div class="card">' +
      '<div class="card-title">😴 记录睡眠 <span class="sub">目标 ' + (goal / 60).toFixed(1) + ' 小时</span></div>' +
      '<div class="field"><label>起床日期</label><input class="input" type="date" id="sleep-date" value="' + (edit ? edit.wakeDate : today) + '"></div>' +
      '<div class="input-row">' +
      '<div class="field" style="flex:1"><label>入睡时间</label><input class="input" type="time" id="sleep-bed" value="' + (edit ? edit.bed : '23:30') + '"></div>' +
      '<div class="field" style="flex:1"><label>起床时间</label><input class="input" type="time" id="sleep-wake" value="' + (edit ? edit.wake : '07:00') + '"></div>' +
      '</div>' +
      '<div class="muted" id="sleep-preview" style="margin-bottom:12px"></div>' +
      '<button class="btn primary block" data-action="save-sleep">' + (edit ? '更新记录' : '保存记录') + '</button>' +
      (edit ? '<button class="btn ghost block" data-action="cancel-sleep-edit" style="margin-top:8px">取消编辑</button>' : '') +
      '</div>' +

      '<div class="card"><div class="card-title">近 7 天睡眠 <span class="sub">平均 ' + (avg ? (avg / 60).toFixed(1) : '--') + ' 小时</span></div>' +
      (weekSleep.some(function (v) { return v > 0; }) ? barChartSVG(weekSleep, weekDayLabels(today), function (v) { return (v / 60).toFixed(1) + 'h'; }, 6) : '<div class="chart-empty">最近还没有睡眠记录</div>') +
      '</div>' +

      '<div class="card"><div class="card-title">历史记录</div>' + listHtml + '</div>';

    updateSleepPreview();
  }

  function updateSleepPreview() {
    var bedEl = $('#sleep-bed'), wakeEl = $('#sleep-wake'), out = $('#sleep-preview');
    if (!out || !bedEl || !wakeEl) return;
    var bed = bedEl.value, wake = wakeEl.value;
    if (!bed || !wake) return;
    var mins = TT.sleepDuration(bed, wake);
    var goal = store.settings.sleepGoalMin;
    if (mins === 0) { out.textContent = '入睡与起床时间不能相同'; return; }
    var ok = mins >= goal;
    out.textContent = '本次睡眠约 ' + TT.fmtMin(mins) + '，' + (ok ? '已达标 🎉' : '比目标少 ' + TT.fmtMin(goal - mins));
  }

  /* ---------------- Render: Reflection ---------------- */
  var MOODS = ['😞', '😕', '😐', '🙂', '😄'];
  function renderReflection() {
    var el = $('#tab-reflection');
    var today = TT.todayStr();
    var edit = state.reflectEditDate ? store.data.reflections.filter(function (r) { return r.date === state.reflectEditDate; })[0] : null;
    var list = store.data.reflections.slice().sort(function (a, b) { return a.date < b.date ? 1 : -1; });

    var listHtml = list.length
      ? list.map(function (r) {
          var lines = [];
          if (r.good) lines.push('收获：' + r.good);
          if (r.improve) lines.push('改进：' + r.improve);
          if (r.plan) lines.push('计划：' + r.plan);
          if (r.note) lines.push('笔记：' + r.note);
          var preview = lines.map(function (l) { return esc(l.length > 34 ? l.slice(0, 34) + '…' : l); }).join('<br>');
          return '<div class="list-item" style="align-items:flex-start">' +
            '<div style="font-size:22px;line-height:1.2">' + MOODS[r.mood - 1] + '</div>' +
            '<div class="grow"><div class="t">' + r.date + ' ' + weekdayCn(r.date) + '</div><div class="s">' + preview + '</div></div>' +
            '<div style="display:flex;flex-direction:column;gap:2px">' +
            '<button class="mini-btn" data-action="edit-reflection" data-date="' + r.date + '">✎</button>' +
            '<button class="mini-btn danger" data-action="del-reflection" data-date="' + r.date + '">✕</button>' +
            '</div></div>';
        }).join('')
      : '<div class="empty">还没有反思记录。睡前花 3 分钟复盘今天吧 ✍️</div>';

    var moodHtml = MOODS.map(function (m, i) {
      var v = edit ? edit.mood : state.mood;
      return '<button class="mood-btn' + (v === i + 1 ? ' active' : '') + '" data-action="set-mood" data-mood="' + (i + 1) + '">' + m + '</button>';
    }).join('');

    el.innerHTML =
      '<div class="card">' +
      '<div class="card-title">📝 每日反思 <span class="sub">' + (edit ? '编辑 ' + edit.date : today) + '</span></div>' +
      '<div class="field"><label>日期</label><input class="input" type="date" id="reflect-date" value="' + (edit ? edit.date : today) + '"></div>' +
      '<div class="field"><label>今天的心情</label><div class="mood-row">' + moodHtml + '</div></div>' +
      '<div class="field"><label>今天收获 / 做得好的地方</label><textarea class="textarea" id="reflect-good" placeholder="完成的事、学到的、感谢的…" maxlength="500">' + esc(edit ? edit.good : '') + '</textarea></div>' +
      '<div class="field"><label>有待改进的地方</label><textarea class="textarea" id="reflect-improve" placeholder="下次可以做得更好的…" maxlength="500">' + esc(edit ? edit.improve : '') + '</textarea></div>' +
      '<div class="field"><label>明天最重要的计划</label><textarea class="textarea" id="reflect-plan" placeholder="明天最重要的一件事…" maxlength="500">' + esc(edit ? edit.plan : '') + '</textarea></div>' +
      '<div class="field"><label>自由笔记（可选）</label><textarea class="textarea" id="reflect-note" placeholder="想写点什么都可以…" maxlength="1000">' + esc(edit ? edit.note : '') + '</textarea></div>' +
      '<button class="btn primary block" data-action="save-reflection">' + (edit ? '更新反思' : '保存反思') + '</button>' +
      (edit ? '<button class="btn ghost block" data-action="cancel-reflect-edit" style="margin-top:8px">取消编辑</button>' : '') +
      '</div>' +

      '<div class="card"><div class="card-title">历史反思</div>' + listHtml + '</div>';
  }

  /* ---------------- Settings ---------------- */
  function renderSettings() {
    var s = store.settings;
    var m = openSheet(
      '<h3>⚙️ 设置</h3>' +
      '<div class="field"><label>番茄时长（分钟）</label><input class="input" type="number" id="set-pomodoro" min="1" max="120" value="' + s.pomodoroMin + '"></div>' +
      '<div class="field"><label>短休息时长（分钟）</label><input class="input" type="number" id="set-break" min="1" max="30" value="' + s.breakMin + '"></div>' +
      '<div class="field"><label>睡眠目标（小时）</label><input class="input" type="number" id="set-sleepgoal" min="4" max="12" step="0.5" value="' + (s.sleepGoalMin / 60) + '"></div>' +
      '<div class="switch-row"><div class="lbl">学习提醒通知<small>番茄完成、休息结束时提醒</small></div><div class="switch' + (s.notifications ? ' on' : '') + '" data-action="toggle-notify"></div></div>' +
      '<div class="field"><label>深色模式</label><div class="segmented" style="margin-bottom:0">' +
      '<button class="' + (s.theme === 'auto' ? 'active' : '') + '" data-action="set-theme" data-theme="auto">跟随系统</button>' +
      '<button class="' + (s.theme === 'light' ? 'active' : '') + '" data-action="set-theme" data-theme="light">浅色</button>' +
      '<button class="' + (s.theme === 'dark' ? 'active' : '') + '" data-action="set-theme" data-theme="dark">深色</button>' +
      '</div></div>' +
      '<hr class="hr">' +
      '<div class="btn-row">' +
      '<button class="btn" data-action="export-data">📤 导出备份</button>' +
      '<button class="btn" data-action="import-data">📥 导入备份</button>' +
      '</div>' +
      '<div style="height:10px"></div>' +
      '<button class="btn danger block" data-action="clear-data">🗑️ 清空所有数据</button>' +
      '<p class="footer-note">番茄时光 v1.0.0 · 数据仅保存在本机<br>建议每周导出一次备份</p>'
    );
    return m;
  }

  /* ---------------- Data export / import ---------------- */

  function exportData() {
    var payload = store.exportData();
    var json = JSON.stringify(payload, null, 2);
    var name = '番茄时光备份-' + TT.todayStr() + '.json';
    if (window.AndroidBridge && typeof window.AndroidBridge.saveFile === 'function') {
      window.AndroidBridge.saveFile(name, json);
      store.settings.lastExportAt = new Date().toISOString();
      store.saveSettings();
      showToast('备份已导出 📤');
      return;
    }
    var blob = new Blob([json], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    store.settings.lastExportAt = new Date().toISOString();
    store.saveSettings();
    showToast('备份已导出 📤');
  }

  function importData(file) {
    var reader = new FileReader();
    reader.onload = function () {
      var obj;
      try { obj = JSON.parse(reader.result); } catch (e) { showToast('备份文件解析失败'); return; }
      confirmSheet('导入备份', '将用备份内容替换当前所有数据，确定继续吗？', '导入', true).then(function (ok) {
        if (!ok) return;
        if (!store.importData(obj)) { showToast('备份格式不正确'); return; }
        store.settings.lastImportAt = new Date().toISOString();
        store.saveSettings();
        state.durationMin = store.settings.pomodoroMin;
        resetTimer();
        applyTheme();
        renderAll();
        showToast('导入成功 ✅');
      });
    };
    reader.readAsText(file);
  }

  /* ---------------- Tab switching ---------------- */
  function switchTab(name) {
    state.activeTab = name;
    $$('.tab-page').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + name); });
    $$('.nav-item').forEach(function (b) { b.classList.toggle('active', b.getAttribute('data-tab') === name); });
    window.scrollTo(0, 0);
    if (name === 'today') renderToday();
    else if (name === 'focus') renderFocus();
    else if (name === 'plan') renderPlan();
    else if (name === 'sleep') renderSleep();
    else if (name === 'reflection') renderReflection();
  }

  function renderAll() {
    renderToday(); renderFocus(); renderPlan(); renderSleep(); renderReflection();
  }

  /* ---------------- Event wiring ---------------- */
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-action]');
    if (!btn) return;
    var action = btn.getAttribute('data-action');

    switch (action) {
      case 'go-focus': switchTab('focus'); break;
      case 'go-sleep': switchTab('sleep'); break;
      case 'go-reflection': switchTab('reflection'); break;
      case 'del-study': {
        var sid = btn.getAttribute('data-id');
        store.data.study = store.data.study.filter(function (s) { return s.id !== sid; });
        store.saveStudy(); renderToday(); showToast('已删除该条打卡');
        break;
      }
      case 'toggle-habit-today': {
        var hid = btn.getAttribute('data-hid');
        var today = TT.todayStr();
        var arr = store.data.habits.checkins[today] || [];
        var idx = arr.indexOf(hid);
        if (idx >= 0) arr.splice(idx, 1); else arr.push(hid);
        store.data.habits.checkins[today] = arr;
        store.saveHabits();
        renderToday(); if (state.activeTab === 'plan') renderPlan();
        break;
      }
      case 'timer-start': startTimer(); break;
      case 'timer-pause': pauseTimer(); break;
      case 'timer-complete': {
        if (state.timer.mode === 'free') completeFree();
        else {
          var elapsedNow = state.timer.running ? (Date.now() - state.timer.startedAt) : state.timer.accMs;
          if (elapsedNow >= 60000) completePomodoro(true);
          else showToast('专注不足 1 分钟，还不能打卡');
        }
        break;
      }
      case 'timer-cancel': {
        confirmSheet('放弃本次番茄', '当前番茄不会计入打卡，确定放弃？', '放弃', true).then(function (ok) { if (ok) { resetTimer(); showToast('已放弃'); } });
        break;
      }
      case 'timer-skip-break': skipBreak(); break;
      case 'set-duration': {
        setDuration(parseInt(btn.getAttribute('data-min'), 10));
        break;
      }
      case 'mode-pomodoro':
      case 'mode-free': {
        var target = action === 'mode-free' ? 'free' : 'pomodoro';
        if (state.timer.running || state.timer.accMs > 0 || state.timer.mode === 'break') {
          confirmSheet('切换模式', '切换会放弃当前计时，确定？', '切换', false).then(function (ok) {
            if (!ok) return;
            state.timer = freshTimer(target);
            persistTimer();
            renderFocus();
          });
        } else {
          state.timer = freshTimer(target);
          persistTimer();
          renderFocus();
        }
        break;
      }
      case 'save-weekgoal': {
        var goal = $('#weekgoal-input').value.trim();
        store.data.plans['week:' + TT.isoWeekKey(TT.todayStr())] = { goal: goal };
        store.savePlans();
        showToast(goal ? '本周目标已保存 🎯' : '已清除本周目标');
        renderPlan();
        break;
      }
      case 'add-todo': {
        var text = $('#todo-input').value.trim();
        if (!text) { showToast('请输入待办内容'); break; }
        var pom = Math.max(0, Math.min(10, parseInt($('#todo-pom').value || '0', 10) || 0));
        var today = TT.todayStr();
        if (!store.data.plans[today]) store.data.plans[today] = { todos: [] };
        store.data.plans[today].todos.push({ id: TT.uid(), text: text, pomodoros: pom, done: false });
        store.savePlans(); renderPlan(); renderToday(); showToast('已添加到今日待办 ✅');
        break;
      }
      case 'toggle-todo': {
        var tid = btn.getAttribute('data-id');
        var today2 = TT.todayStr();
        var plan = store.data.plans[today2];
        if (plan) plan.todos.forEach(function (td) { if (td.id === tid) td.done = !td.done; });
        store.savePlans(); renderPlan(); renderToday();
        break;
      }
      case 'del-todo': {
        var did = btn.getAttribute('data-id');
        var today3 = TT.todayStr();
        var plan2 = store.data.plans[today3];
        if (plan2) plan2.todos = plan2.todos.filter(function (td) { return td.id !== did; });
        store.savePlans(); renderPlan(); renderToday();
        break;
      }
      case 'clear-done': {
        var today4 = TT.todayStr();
        var plan3 = store.data.plans[today4];
        if (plan3) plan3.todos = plan3.todos.filter(function (td) { return !td.done; });
        store.savePlans(); renderPlan(); renderToday();
        break;
      }
      case 'add-habit': {
        var name = $('#habit-input').value.trim();
        if (!name) { showToast('请输入习惯名称'); break; }
        var emoji = $('#habit-emoji').value.trim() || '⭐';
        store.data.habits.list.push({ id: TT.uid(), name: name, emoji: emoji });
        store.saveHabits(); renderPlan(); renderToday(); showToast('已添加习惯 ✅');
        break;
      }
      case 'del-habit': {
        var hdid = btn.getAttribute('data-id');
        store.data.habits.list = store.data.habits.list.filter(function (h) { return h.id !== hdid; });
        store.saveHabits(); renderPlan(); renderToday(); showToast('已删除习惯');
        break;
      }
      case 'save-sleep': {
        var wd = $('#sleep-date').value;
        var bed = $('#sleep-bed').value;
        var wake = $('#sleep-wake').value;
        if (!wd || !bed || !wake) { showToast('请填写完整日期与时间'); break; }
        var mins = TT.sleepDuration(bed, wake);
        if (mins === 0) { showToast('入睡与起床时间不能相同'); break; }
        store.data.sleep = store.data.sleep.filter(function (r) {
          return r.wakeDate !== wd && r.id !== (state.sleepEditId || '');
        });
        store.data.sleep.push({
          id: state.sleepEditId || TT.uid(),
          wakeDate: wd, bed: bed, wake: wake, minutes: mins, goal: store.settings.sleepGoalMin
        });
        store.saveSleep();
        state.sleepEditId = null;
        showToast('睡眠已记录 😴');
        renderSleep(); renderToday();
        break;
      }
      case 'edit-sleep': {
        state.sleepEditId = btn.getAttribute('data-id');
        renderSleep();
        break;
      }
      case 'del-sleep': {
        var sid2 = btn.getAttribute('data-id');
        confirmSheet('删除记录', '确定删除这条睡眠记录？', '删除', true).then(function (ok) {
          if (!ok) return;
          store.data.sleep = store.data.sleep.filter(function (r) { return r.id !== sid2; });
          if (state.sleepEditId === sid2) state.sleepEditId = null;
          store.saveSleep(); renderSleep(); renderToday(); showToast('已删除');
        });
        break;
      }
      case 'cancel-sleep-edit': state.sleepEditId = null; renderSleep(); break;
      case 'set-mood': state.mood = parseInt(btn.getAttribute('data-mood'), 10); renderReflection(); break;
      case 'save-reflection': {
        var rdate = $('#reflect-date').value;
        if (!rdate) { showToast('请选择日期'); break; }
        var rec = {
          date: rdate,
          mood: state.mood,
          good: $('#reflect-good').value.trim(),
          improve: $('#reflect-improve').value.trim(),
          plan: $('#reflect-plan').value.trim(),
          note: $('#reflect-note').value.trim()
        };
        var existing = store.data.reflections.filter(function (r) { return r.date === rdate; })[0];
        if (existing) Object.assign(existing, rec);
        else store.data.reflections.push(rec);
        store.saveReflections();
        state.reflectEditDate = null;
        showToast('反思已保存 ✍️');
        renderReflection(); renderToday();
        break;
      }
      case 'edit-reflection': {
        state.reflectEditDate = btn.getAttribute('data-date');
        var rec2 = store.data.reflections.filter(function (r) { return r.date === state.reflectEditDate; })[0];
        if (rec2) state.mood = rec2.mood;
        renderReflection();
        break;
      }
      case 'del-reflection': {
        var rd = btn.getAttribute('data-date');
        confirmSheet('删除反思', '确定删除这篇反思？', '删除', true).then(function (ok) {
          if (!ok) return;
          store.data.reflections = store.data.reflections.filter(function (r) { return r.date !== rd; });
          if (state.reflectEditDate === rd) state.reflectEditDate = null;
          store.saveReflections(); renderReflection(); showToast('已删除');
        });
        break;
      }
      case 'cancel-reflect-edit': state.reflectEditDate = null; renderReflection(); break;
      case 'toggle-notify': {
        store.settings.notifications = !store.settings.notifications;
        store.saveSettings();
        if (store.settings.notifications && ('Notification' in window) && Notification.permission === 'default') {
          Notification.requestPermission();
        }
        renderSettings();
        break;
      }
      case 'set-theme': {
        store.settings.theme = btn.getAttribute('data-theme');
        store.saveSettings();
        applyTheme();
        renderSettings();
        break;
      }
      case 'export-data': exportData(); break;
      case 'import-data': {
        var fi = document.createElement('input');
        fi.type = 'file';
        fi.accept = '.json,application/json';
        fi.style.display = 'none';
        document.body.appendChild(fi);
        fi.addEventListener('change', function () {
          if (fi.files && fi.files[0]) importData(fi.files[0]);
          fi.remove();
        });
        fi.click();
        break;
      }
      case 'clear-data': {
        confirmSheet('清空数据', '将删除本机全部打卡、睡眠、规划、反思数据，且不可恢复！确定？', '全部清空', true).then(function (ok) {
          if (!ok) return;
          store.clearAll();
          resetTimer();
          applyTheme();
          renderAll();
          showToast('数据已清空');
        });
        break;
      }
      default: break;
    }
  });

  function setDuration(mins) {
    if (state.timer.running) return;
    if (state.timer.mode !== 'pomodoro') state.timer = freshTimer('pomodoro');
    mins = Math.max(1, Math.min(120, Math.round(mins)));
    state.durationMin = mins;
    state.timer.durationMs = mins * 60000;
    state.timer.accMs = 0;
    store.settings.pomodoroMin = mins;
    store.saveSettings();
    persistTimer();
    renderFocus();
  }

  document.addEventListener('input', function (e) {
    var id = e.target.id;
    if (id === 'sleep-bed' || id === 'sleep-wake') updateSleepPreview();
    if (id === 'custom-min') {
      var v = parseInt(e.target.value, 10);
      if (v >= 1 && v <= 120) setDuration(v);
    }
    if (id === 'set-pomodoro') {
      var vp = parseInt(e.target.value, 10);
      if (vp >= 1 && vp <= 120) { store.settings.pomodoroMin = vp; state.durationMin = vp; store.saveSettings(); }
    }
    if (id === 'set-break') {
      var vb = parseInt(e.target.value, 10);
      if (vb >= 1 && vb <= 30) { store.settings.breakMin = vb; store.saveSettings(); }
    }
    if (id === 'set-sleepgoal') {
      var vg = parseFloat(e.target.value);
      if (vg >= 4 && vg <= 12) { store.settings.sleepGoalMin = Math.round(vg * 60); store.saveSettings(); }
    }
  });


  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.id === 'todo-input') {
      var add = $('[data-action="add-todo"]');
      if (add) add.click();
    }
  });

  /* ---------------- Init ---------------- */
  function init() {
    store.load();
    restoreTimer();
    applyTheme();
    state.durationMin = store.settings.pomodoroMin;
    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    }
    $$('.nav-item').forEach(function (b) {
      b.addEventListener('click', function () { switchTab(b.getAttribute('data-tab')); });
    });
    $('#btn-settings').addEventListener('click', function () { renderSettings(); });
    setInterval(tick, 500);
    switchTab('today');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();





