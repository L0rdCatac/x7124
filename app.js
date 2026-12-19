/* ============================================================
   我的空间 — application logic
   ============================================================ */
(function () {
  'use strict';

  var Sleep = window.SleepScore;
  var Auth = window.SleepAuth;

  if (!Sleep || !Auth) {
    return;
  }

  var KEYS = {
    records: 'myspace.sleep.records.v1',
    settings: 'myspace.sleep.settings.v1'
  };

  var IDLE_LOCK_MS = 30 * 60 * 1000;
  var RING_RADIUS = 76;
  var RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
  var DEFAULT_TIMES = { bed: '23:00', wake: '07:00' };

  var state = {
    records: {},
    settings: Sleep.normalizeSettings(Sleep.DEFAULTS),
    unlocked: false,
    renderedToday: null,
    idleTimer: null,
    toastTimer: null
  };

  var els = {};

  var IDS = [
    'lockScreen', 'lockForm', 'passwordInput', 'togglePasswordBtn', 'unlockBtn', 'lockError',
    'appShell', 'lockBtn', 'todayLabel', 'greeting',
    'scoreTotal', 'scoreStatus', 'scoreDesc', 'statNights', 'statTarget', 'statBedGoal',
    'scoreMeta', 'detailAvgDur', 'detailAvgBed', 'detailBedSd', 'detailWakeSd',
    'durScore', 'bedScore', 'regScore', 'wakeScore',
    'durBar', 'bedBar', 'regBar', 'wakeBar', 'scoreRing',
    'recordTitle', 'recordModeTag', 'recordForm', 'recordDate', 'bedTime', 'wakeTime',
    'recordHint', 'recordError', 'saveRecordBtn', 'cancelEditBtn',
    'recentList', 'historyPanel', 'historyCount', 'historyList',
    'settingsForm', 'targetHours', 'bedGoal', 'resetSettingsBtn', 'settingsError',
    'toast'
  ];

  function $(id) {
    return document.getElementById(id);
  }

  function cacheElements() {
    IDS.forEach(function (id) {
      els[id] = $(id);
    });
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function delay(ms) {
    return new Promise(function (resolve) {
      window.setTimeout(resolve, ms);
    });
  }

  function currentTodayKey() {
    return Sleep.formatLocalDate(new Date());
  }

  function formatTime(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
      return '--';
    }
    return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0');
  }

  function formatHoursValue(hours) {
    return String(Math.round(Number(hours) * 100) / 100);
  }

  function formatMinutes(minutes) {
    if (!Number.isFinite(minutes)) {
      return '--';
    }
    return Math.round(minutes) + ' 分钟';
  }

  function formatFullDateLabel(dateKey) {
    var date = Sleep.parseLocalDate(dateKey);
    if (!date) {
      return dateKey;
    }
    return date.getFullYear() + '年' + Sleep.formatDateLabel(dateKey);
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  /* ---------------- Storage ---------------- */

  function readJson(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) {
        return fallback;
      }
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (error) {
      return fallback;
    }
  }

  function writeJson(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function sanitizeRecords(raw) {
    var output = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return output;
    }
    Object.keys(raw).forEach(function (key) {
      if (!Sleep.parseLocalDate(key)) {
        return;
      }
      var record = raw[key];
      if (record && typeof record === 'object' && !Array.isArray(record)) {
        output[key] = record;
      }
    });
    return output;
  }

  function loadState() {
    state.records = sanitizeRecords(readJson(KEYS.records, {}));
    state.settings = Sleep.normalizeSettings(readJson(KEYS.settings, Sleep.DEFAULTS));
  }

  function persistRecords() {
    if (writeJson(KEYS.records, state.records)) {
      return true;
    }
    showToast('保存失败：浏览器禁止了本地存储');
    return false;
  }

  function persistSettings() {
    if (writeJson(KEYS.settings, state.settings)) {
      return true;
    }
    showToast('保存失败：浏览器禁止了本地存储');
    return false;
  }

  /* ---------------- Toast / errors ---------------- */

  function showToast(message) {
    if (!els.toast) {
      return;
    }
    els.toast.textContent = message;
    els.toast.classList.add('show');
    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      els.toast.classList.remove('show');
    }, 2600);
  }

  function showRecordError(message) {
    els.recordError.textContent = message;
    els.recordError.hidden = false;
  }

  function hideRecordError() {
    els.recordError.textContent = '';
    els.recordError.hidden = true;
  }

  function showSettingsError(message) {
    els.settingsError.textContent = message;
    els.settingsError.hidden = false;
  }

  function clearSettingsError() {
    els.settingsError.textContent = '';
    els.settingsError.hidden = true;
  }

  /* ---------------- Greeting ---------------- */

  function updateGreeting(date) {
    var hour = date.getHours();
    var greeting;
    if (hour < 5) {
      greeting = '夜深了';
    } else if (hour < 9) {
      greeting = '早上好';
    } else if (hour < 12) {
      greeting = '上午好';
    } else if (hour < 14) {
      greeting = '中午好';
    } else if (hour < 18) {
      greeting = '下午好';
    } else {
      greeting = '晚上好';
    }
    var weekdays = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    els.todayLabel.textContent =
      date.getFullYear() + '年' + (date.getMonth() + 1) + '月' + date.getDate() + '日 · ' + weekdays[date.getDay()];
    els.greeting.textContent = greeting + '，欢迎回来';
  }

  /* ---------------- Score rendering ---------------- */

  function getStatus(total) {
    if (total >= 90) {
      return {
        label: '非常好',
        className: 'status-good',
        desc: '最近 7 天的睡眠习惯很稳定，继续保持。'
      };
    }
    if (total >= 80) {
      return {
        label: '不错',
        className: 'status-good',
        desc: '整体状态不错，再留意一下入睡时间和作息规律。'
      };
    }
    if (total >= 65) {
      return {
        label: '一般',
        className: 'status-warn',
        desc: '还有提升空间，可以先把睡眠时长和入睡时间调整到目标附近。'
      };
    }
    return {
      label: '需要调整',
      className: 'status-bad',
      desc: '最近 7 天的睡眠还有明显提升空间，先从规律作息开始吧。'
    };
  }

  function setSubScore(name, value, max) {
    var scoreElement = els[name + 'Score'];
    var barElement = els[name + 'Bar'];
    if (!Number.isFinite(value)) {
      scoreElement.textContent = '--';
      barElement.style.width = '0%';
      return;
    }
    scoreElement.textContent = value.toFixed(1);
    var percentage = Math.max(0, Math.min(100, (value / max) * 100));
    barElement.style.width = percentage.toFixed(2) + '%';
  }

  function resetEmptyOverview() {
    els.scoreTotal.textContent = '--';
    els.scoreRing.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    els.scoreRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    els.scoreStatus.textContent = '等待记录';
    els.scoreStatus.className = 'status-pill';
    els.scoreDesc.textContent = '最近 7 天还没有合格的睡眠记录，添加一条后就会生成健康值。';
    els.detailAvgDur.textContent = '--';
    els.detailAvgBed.textContent = '--';
    els.detailBedSd.textContent = '--';
    els.detailWakeSd.textContent = '--';
    els.detailWakeSd.removeAttribute('title');
    setSubScore('dur', null, 40);
    setSubScore('bed', null, 25);
    setSubScore('reg', null, 20);
    setSubScore('wake', null, 15);
    els.scoreMeta.textContent = '按“今天 + 往前 6 天”的本地日历日计算。';
  }

  function renderOverview() {
    var result = Sleep.calculateHealth(state.records, state.settings, new Date());
    var settings = result.settings;

    els.statNights.textContent = result.n + ' / 7';
    els.statTarget.textContent = formatHoursValue(settings.targetHours) + ' 小时';
    els.statBedGoal.textContent = settings.bedGoal;

    if (result.n === 0) {
      resetEmptyOverview();
      return;
    }

    var status = getStatus(result.total);
    els.scoreTotal.textContent = String(result.total);
    els.scoreRing.style.strokeDasharray = String(RING_CIRCUMFERENCE);
    els.scoreRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - result.total / 100));
    els.scoreStatus.textContent = status.label;
    els.scoreStatus.className = 'status-pill ' + status.className;
    els.scoreDesc.textContent = status.desc;

    els.detailAvgDur.textContent = Sleep.formatDuration(result.avgDur);
    els.detailAvgBed.textContent = Sleep.offsetToClock(result.avgBed);
    els.detailBedSd.textContent = formatMinutes(result.bedSd);
    els.detailWakeSd.textContent =
      formatMinutes(result.wakeSd) + (result.weekdayWakeCount < 2 ? '（样本不足）' : '');
    if (result.weekdayWakeCount < 2) {
      els.detailWakeSd.title = '周一至周五的起床记录不足 2 条时，按算法 wakeSd = 0。';
    } else {
      els.detailWakeSd.removeAttribute('title');
    }

    setSubScore('dur', result.durScore, 40);
    setSubScore('bed', result.bedScore, 25);
    setSubScore('reg', result.regScore, 20);
    setSubScore('wake', result.wakeScore, 15);

    els.scoreMeta.textContent =
      '按“今天 + 往前 6 天”计算 · 有效夜晚 ' +
      result.n +
      ' 个 · 可信度 ' +
      Math.round(result.conf * 100) +
      '%';
  }

  /* ---------------- Record lists ---------------- */

  function makeEntry(dateKey, record) {
    var info = Sleep.getNightInfo(record);
    var entry = { date: dateKey, record: record };
    Object.keys(info).forEach(function (key) {
      entry[key] = info[key];
    });
    return entry;
  }

  function buildNightRow(entry, options) {
    options = options || {};
    var dateKey = entry.date;
    var dateLabel = options.fullDate ? formatFullDateLabel(dateKey) : Sleep.formatDateLabel(dateKey);
    var relative = options.relativeLabel
      ? ' <span class="night-rel">' + escapeHtml(options.relativeLabel) + '</span>'
      : '';
    var dateHtml = '<div class="night-date">' + escapeHtml(dateLabel) + relative + '</div>';
    var dateAttribute = escapeHtml(dateKey);
    var timesHtml;
    var statusHtml;
    var actionsHtml;

    var editAction =
      '<button class="icon-btn" type="button" data-action="edit" data-date="' +
      dateAttribute +
      '">编辑</button>';
    var deleteAction =
      '<button class="icon-btn danger" type="button" data-action="delete" data-date="' +
      dateAttribute +
      '">删除</button>';

    if (!entry.record) {
      timesHtml = '<div class="night-times">还没有记录</div>';
      statusHtml = '<span class="night-status status-empty">未记录</span>';
      actionsHtml =
        '<button class="icon-btn" type="button" data-action="new" data-date="' +
        dateAttribute +
        '">记录</button>';
    } else if (!entry.valid) {
      var hasTimes =
        entry.bed instanceof Date &&
        !Number.isNaN(entry.bed.getTime()) &&
        entry.wake instanceof Date &&
        !Number.isNaN(entry.wake.getTime());
      var durationText = Number.isFinite(entry.duration)
        ? Sleep.formatDuration(entry.duration)
        : '无效';
      if (hasTimes) {
        timesHtml =
          '<div class="night-times">' +
          formatTime(entry.bed) +
          ' <span class="arrow">→</span> ' +
          formatTime(entry.wake) +
          '<span class="night-duration">' +
          durationText +
          '</span></div>';
      } else {
        timesHtml = '<div class="night-times">记录数据不完整</div>';
      }
      statusHtml = '<span class="night-status status-invalid">不计入</span>';
      actionsHtml = editAction + deleteAction;
    } else {
      timesHtml =
        '<div class="night-times">' +
        formatTime(entry.bed) +
        ' <span class="arrow">→</span> ' +
        formatTime(entry.wake) +
        '<span class="night-duration">' +
        Sleep.formatDuration(entry.duration) +
        '</span></div>';
      statusHtml = '<span class="night-status status-valid">计入</span>';
      actionsHtml = editAction + deleteAction;
    }

    return (
      '<div class="night-row' +
      (options.compact ? ' compact' : '') +
      '" data-date="' +
      dateAttribute +
      '">' +
      '<div class="night-main">' +
      dateHtml +
      timesHtml +
      '</div>' +
      '<div class="night-side">' +
      statusHtml +
      '<div class="night-actions">' +
      actionsHtml +
      '</div>' +
      '</div>' +
      '</div>'
    );
  }

  function renderRecent() {
    var entries = Sleep.getWindowDates(new Date()).map(function (dateKey) {
      var record = hasOwn(state.records, dateKey) ? state.records[dateKey] : null;
      return makeEntry(dateKey, record);
    });

    if (entries.length === 0) {
      els.recentList.innerHTML = '<div class="empty-state">最近 7 天没有可显示的数据。</div>';
      return;
    }

    els.recentList.innerHTML = entries
      .map(function (entry, index) {
        var options = {};
        if (index === 0) {
          options.relativeLabel = '今天';
        } else if (index === 1) {
          options.relativeLabel = '昨天';
        }
        return buildNightRow(entry, options);
      })
      .join('');
  }

  function renderHistory() {
    var keys = Object.keys(state.records)
      .filter(function (key) {
        return Sleep.parseLocalDate(key) !== null;
      })
      .sort()
      .reverse();

    els.historyCount.textContent = keys.length + ' 条';

    if (keys.length === 0) {
      els.historyList.innerHTML = '<div class="empty-state">还没有任何睡眠记录。</div>';
      return;
    }

    els.historyList.innerHTML = keys
      .map(function (key) {
        return buildNightRow(makeEntry(key, state.records[key]), {
          fullDate: true,
          compact: true
        });
      })
      .join('');
  }

  /* ---------------- Record form ---------------- */

  function applyRecordToInputs(record) {
    if (!record || typeof record !== 'object') {
      return;
    }
    var bed = new Date(record.bed);
    var wake = new Date(record.wake);
    if (!Number.isNaN(bed.getTime())) {
      els.bedTime.value = formatTime(bed);
    }
    if (!Number.isNaN(wake.getTime())) {
      els.wakeTime.value = formatTime(wake);
    }
  }

  function setRecordHint(message, className) {
    els.recordHint.textContent = message;
    els.recordHint.className = 'form-hint' + (className ? ' ' + className : '');
  }

  function updateRecordPreview() {
    var date = els.recordDate.value;
    var bedTime = els.bedTime.value;
    var wakeTime = els.wakeTime.value;

    if (!date || !bedTime || !wakeTime) {
      setRecordHint('请选择日期和入睡/起床时间。', '');
      return;
    }

    try {
      var built = Sleep.buildRecordFromTimes(date, bedTime, wakeTime);
      var info = Sleep.getNightInfo(built.record);
      if (info.valid) {
        setRecordHint(
          '本次睡眠：' + Sleep.formatDuration(info.duration) + '，符合计入条件。',
          'is-ok'
        );
      } else {
        setRecordHint(
          '本次睡眠 ' +
            Sleep.formatDuration(built.durationHours) +
            '，需大于 0.2 小时且小于 24 小时才会计入。',
          'is-error'
        );
      }
    } catch (error) {
      setRecordHint('请检查日期和时间格式。', 'is-error');
    }
  }

  function updateRecordFormState() {
    var date = els.recordDate.value;
    var hasRecord = Boolean(date) && hasOwn(state.records, date);
    els.recordModeTag.textContent = hasRecord ? '编辑记录' : '新记录';
    els.saveRecordBtn.textContent = hasRecord ? '更新记录' : '保存记录';
    els.cancelEditBtn.hidden = !hasRecord;
    updateRecordPreview();
  }

  function focusRecordForm() {
    var reduceMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    els.recordForm.scrollIntoView({
      behavior: reduceMotion ? 'auto' : 'smooth',
      block: 'center'
    });
    window.setTimeout(function () {
      els.bedTime.focus({ preventScroll: true });
    }, 260);
  }

  function startNewRecord(dateKey) {
    if (!Sleep.parseLocalDate(dateKey)) {
      return;
    }
    els.recordDate.value = dateKey;
    if (hasOwn(state.records, dateKey)) {
      applyRecordToInputs(state.records[dateKey]);
    } else {
      els.bedTime.value = DEFAULT_TIMES.bed;
      els.wakeTime.value = DEFAULT_TIMES.wake;
    }
    hideRecordError();
    updateRecordFormState();
    focusRecordForm();
  }

  function startEditRecord(dateKey) {
    if (!hasOwn(state.records, dateKey)) {
      return;
    }
    els.recordDate.value = dateKey;
    applyRecordToInputs(state.records[dateKey]);
    hideRecordError();
    updateRecordFormState();
    focusRecordForm();
  }

  function resetFormToToday() {
    var today = currentTodayKey();
    els.recordDate.value = today;
    if (hasOwn(state.records, today)) {
      applyRecordToInputs(state.records[today]);
    } else {
      els.bedTime.value = DEFAULT_TIMES.bed;
      els.wakeTime.value = DEFAULT_TIMES.wake;
    }
    hideRecordError();
    updateRecordFormState();
  }

  function handleRecordDateChange() {
    var date = els.recordDate.value;
    if (!Sleep.parseLocalDate(date)) {
      updateRecordFormState();
      return;
    }
    if (hasOwn(state.records, date)) {
      applyRecordToInputs(state.records[date]);
    }
    hideRecordError();
    updateRecordFormState();
  }

  function handleRecordInputChange() {
    hideRecordError();
    updateRecordPreview();
  }

  function handleRecordSubmit(event) {
    event.preventDefault();
    hideRecordError();

    var date = els.recordDate.value;
    if (!Sleep.parseLocalDate(date)) {
      showRecordError('请选择有效的日期。');
      return;
    }
    if (date > currentTodayKey()) {
      showRecordError('不能记录未来的日期，请选择今天或更早的日期。');
      return;
    }
    if (!els.bedTime.value || !els.wakeTime.value) {
      showRecordError('请填写入睡时间和起床时间。');
      return;
    }

    var built;
    try {
      built = Sleep.buildRecordFromTimes(date, els.bedTime.value, els.wakeTime.value);
    } catch (error) {
      showRecordError(error && error.message ? error.message : '日期或时间格式无效。');
      return;
    }

    var info = Sleep.getNightInfo(built.record);
    if (!info.valid) {
      showRecordError('睡眠时长需大于 0.2 小时且小于 24 小时，请检查入睡和起床时间。');
      return;
    }

    var existed = hasOwn(state.records, date);
    var previous = state.records[date];
    state.records[date] = built.record;

    if (!persistRecords()) {
      if (existed) {
        state.records[date] = previous;
      } else {
        delete state.records[date];
      }
      return;
    }

    renderAll();
    showToast((existed ? '已更新 ' : '已保存 ') + Sleep.formatDateLabel(date) + ' 的睡眠记录');
  }

  function deleteRecord(dateKey) {
    if (!hasOwn(state.records, dateKey)) {
      return;
    }
    var label = Sleep.formatDateLabel(dateKey);
    if (!window.confirm('确定删除 ' + label + ' 的睡眠记录吗？')) {
      return;
    }

    var previous = state.records[dateKey];
    delete state.records[dateKey];

    if (!persistRecords()) {
      state.records[dateKey] = previous;
      return;
    }

    renderAll();
    showToast('已删除 ' + label + ' 的睡眠记录');
  }

  function handleListClick(event) {
    var target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    var button = target.closest('button[data-action]');
    if (!button) {
      return;
    }
    var action = button.getAttribute('data-action');
    var dateKey = button.getAttribute('data-date');
    if (!dateKey) {
      return;
    }

    if (action === 'edit') {
      startEditRecord(dateKey);
    } else if (action === 'new') {
      startNewRecord(dateKey);
    } else if (action === 'delete') {
      deleteRecord(dateKey);
    }
  }

  /* ---------------- Settings ---------------- */

  function handleSettingsSubmit(event) {
    event.preventDefault();
    clearSettingsError();

    var validation = Sleep.validateSettings({
      targetHours: els.targetHours.value,
      bedGoal: els.bedGoal.value
    });

    if (!validation.ok) {
      showSettingsError(validation.errors.join('；'));
      return;
    }

    var previous = state.settings;
    state.settings = {
      targetHours: Number(validation.value.targetHours),
      bedGoal: validation.value.bedGoal
    };

    if (!persistSettings()) {
      state.settings = previous;
      return;
    }

    els.targetHours.value = formatHoursValue(state.settings.targetHours);
    els.bedGoal.value = state.settings.bedGoal;
    renderOverview();
    showToast('目标设置已保存');
  }

  function resetSettingsDefaults() {
    var previous = state.settings;
    state.settings = Sleep.normalizeSettings(Sleep.DEFAULTS);

    if (!persistSettings()) {
      state.settings = previous;
      return;
    }

    els.targetHours.value = formatHoursValue(state.settings.targetHours);
    els.bedGoal.value = state.settings.bedGoal;
    clearSettingsError();
    renderOverview();
    showToast('已恢复默认设置');
  }

  /* ---------------- Rendering all ---------------- */

  function renderAll() {
    state.renderedToday = currentTodayKey();
    els.recordDate.max = state.renderedToday;
    updateGreeting(new Date());
    renderOverview();
    renderRecent();
    renderHistory();
    updateRecordFormState();
  }

  function initDashboard() {
    loadState();

    var today = currentTodayKey();
    state.renderedToday = today;
    els.recordDate.max = today;
    els.recordDate.value = today;
    els.targetHours.value = formatHoursValue(state.settings.targetHours);
    els.bedGoal.value = state.settings.bedGoal;
    hideRecordError();
    clearSettingsError();

    if (hasOwn(state.records, today)) {
      els.bedTime.value = DEFAULT_TIMES.bed;
      els.wakeTime.value = DEFAULT_TIMES.wake;
      applyRecordToInputs(state.records[today]);
    } else {
      els.bedTime.value = DEFAULT_TIMES.bed;
      els.wakeTime.value = DEFAULT_TIMES.wake;
    }

    renderAll();
    resetIdleTimer();
  }

  /* ---------------- Lock / unlock ---------------- */

  function setUnlocking(loading) {
    els.unlockBtn.classList.toggle('is-loading', loading);
    els.unlockBtn.disabled = loading;
    els.passwordInput.disabled = loading;
  }

  function resetPasswordField() {
    els.passwordInput.type = 'password';
    els.passwordInput.value = '';
    els.togglePasswordBtn.textContent = '显示';
    els.togglePasswordBtn.setAttribute('aria-label', '显示密码');
  }

  function shakeLockForm() {
    els.lockForm.classList.remove('shake');
    void els.lockForm.offsetWidth;
    els.lockForm.classList.add('shake');
  }

  function showLock(message) {
    state.unlocked = false;
    window.clearTimeout(state.idleTimer);
    els.appShell.hidden = true;
    els.lockScreen.hidden = false;
    els.lockError.textContent = message || '';
    resetPasswordField();
    els.passwordInput.focus();
  }

  function showApp() {
    els.lockScreen.hidden = true;
    els.appShell.hidden = false;
    state.unlocked = true;
    resetPasswordField();
    resetIdleTimer();
  }

  function lockApp(message) {
    Auth.lockSession();
    showLock(message || '');
  }

  async function handleUnlock(event) {
    event.preventDefault();

    if (els.unlockBtn.classList.contains('is-loading')) {
      return;
    }

    var password = els.passwordInput.value;
    if (!password) {
      els.lockError.textContent = '请输入访问密码。';
      els.passwordInput.focus();
      return;
    }

    els.lockError.textContent = '';
    setUnlocking(true);

    try {
      var valid = await Auth.verifyPassword(password);
      if (!valid) {
        await delay(350);
        els.lockError.textContent = '密码不正确，请再试一次。';
        shakeLockForm();
        els.passwordInput.focus();
        els.passwordInput.select();
        return;
      }

      Auth.unlockSession();
      showApp();
      initDashboard();
    } catch (error) {
      els.lockError.textContent =
        error && error.message ? error.message : '解锁失败，请重试。';
    } finally {
      setUnlocking(false);
      if (state.unlocked) {
        resetPasswordField();
      }
    }
  }

  function togglePasswordVisibility() {
    var showing = els.passwordInput.type === 'text';
    els.passwordInput.type = showing ? 'password' : 'text';
    els.togglePasswordBtn.textContent = showing ? '显示' : '隐藏';
    els.togglePasswordBtn.setAttribute('aria-label', showing ? '显示密码' : '隐藏密码');
    els.passwordInput.focus();
  }

  /* ---------------- Idle auto-lock / date rollover ---------------- */

  function resetIdleTimer() {
    if (!state.unlocked) {
      return;
    }
    window.clearTimeout(state.idleTimer);
    state.idleTimer = window.setTimeout(function () {
      if (state.unlocked) {
        lockApp('长时间未操作，已自动锁定。');
      }
    }, IDLE_LOCK_MS);
  }

  function handleVisibilityChange() {
    if (document.hidden || !state.unlocked) {
      return;
    }
    resetIdleTimer();
    if (currentTodayKey() !== state.renderedToday) {
      renderAll();
    }
  }

  /* ---------------- Event binding ---------------- */

  function bindEvents() {
    els.lockForm.addEventListener('submit', handleUnlock);
    els.passwordInput.addEventListener('input', function () {
      els.lockError.textContent = '';
    });
    els.togglePasswordBtn.addEventListener('click', togglePasswordVisibility);
    els.lockBtn.addEventListener('click', function () {
      lockApp('');
    });

    els.recordDate.addEventListener('change', handleRecordDateChange);
    els.bedTime.addEventListener('input', handleRecordInputChange);
    els.wakeTime.addEventListener('input', handleRecordInputChange);
    els.recordForm.addEventListener('submit', handleRecordSubmit);
    els.cancelEditBtn.addEventListener('click', resetFormToToday);

    els.recentList.addEventListener('click', handleListClick);
    els.historyList.addEventListener('click', handleListClick);

    els.settingsForm.addEventListener('submit', handleSettingsSubmit);
    els.resetSettingsBtn.addEventListener('click', resetSettingsDefaults);
    els.targetHours.addEventListener('input', clearSettingsError);
    els.bedGoal.addEventListener('input', clearSettingsError);

    document.addEventListener('visibilitychange', handleVisibilityChange);

    ['pointerdown', 'keydown', 'touchstart'].forEach(function (eventName) {
      document.addEventListener(
        eventName,
        function () {
          if (state.unlocked) {
            resetIdleTimer();
          }
        },
        { passive: true }
      );
    });
  }

  function init() {
    cacheElements();
    bindEvents();

    var now = new Date();
    updateGreeting(now);
    var today = Sleep.formatLocalDate(now);
    els.recordDate.max = today;
    els.recordDate.value = today;

    if (Auth.isUnlocked()) {
      showApp();
      initDashboard();
    } else {
      showLock('');
    }

    window.setInterval(function () {
      if (!state.unlocked || document.hidden) {
        return;
      }
      if (currentTodayKey() !== state.renderedToday) {
        renderAll();
      }
    }, 60000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
