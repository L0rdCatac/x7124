/* ============================================================
   Felix — application logic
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

  var BG_DB_NAME = 'myspace.backgrounds.v1';
  var BG_STORE = 'images';
  var MAX_BACKGROUNDS = 48;

  var state = {
    records: {},
    settings: Sleep.normalizeSettings(Sleep.DEFAULTS),
    unlocked: false,
    renderedToday: null,
    idleTimer: null,
    toastTimer: null,
    currentView: 'home',
    backgrounds: []
  };

  var els = {};

  var IDS = [
    'lockScreen', 'lockForm', 'passwordInput', 'unlockBtn', 'lockError',
    'appShell', 'lockBtn', 'homeView', 'homeTime', 'homeGreeting',
    'healthView', 'studyView', 'gameView',
    'scoreTotal', 'scoreRing', 'durScore', 'bedScore', 'regScore', 'wakeScore',
    'recordForm', 'recordDate', 'bedTime', 'wakeTime', 'recordError',
    'saveRecordBtn', 'cancelEditBtn',
    'recentList', 'historyPanel', 'historyCount', 'historyList',
    'settingsForm', 'targetHours', 'bedGoal', 'resetSettingsBtn', 'settingsError',
    'goalsPanel', 'goalsSummary',
    'backgroundLayer', 'backgroundMosaic', 'backgroundInput', 'backgroundList',
    'backgroundStatus', 'clearBackgroundsBtn',
    'settingsBtn', 'settingsPanel', 'closeSettingsBtn',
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

  function formatClock(date) {
    return (
      String(date.getHours()).padStart(2, '0') +
      ':' +
      String(date.getMinutes()).padStart(2, '0') +
      ':' +
      String(date.getSeconds()).padStart(2, '0')
    );
  }

  function formatHoursValue(hours) {
    return String(Math.round(Number(hours) * 100) / 100);
  }

  function formatFullDateLabel(dateKey) {
    var date = Sleep.parseLocalDate(dateKey);
    if (!date) {
      return dateKey;
    }
    return date.getFullYear() + ' · ' + Sleep.formatDateLabel(dateKey);
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function setError(element, message) {
    if (!element) {
      return;
    }
    element.textContent = message || '';
    element.hidden = !message;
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
    showToast('Could not save. Local storage is unavailable.');
    return false;
  }

  function persistSettings() {
    if (writeJson(KEYS.settings, state.settings)) {
      return true;
    }
    showToast('Could not save. Local storage is unavailable.');
    return false;
  }

  /* ---------------- Toast / form messages ---------------- */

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
    setError(els.recordError, message);
  }

  function hideRecordError() {
    setError(els.recordError, '');
  }

  function showSettingsError(message) {
    setError(els.settingsError, message);
  }

  function clearSettingsError() {
    setError(els.settingsError, '');
  }

  function showBackgroundMessage(message, isError) {
    if (!els.backgroundStatus) {
      return;
    }
    els.backgroundStatus.textContent = message || '';
    els.backgroundStatus.hidden = !message;
    els.backgroundStatus.classList.toggle('is-error', Boolean(isError));
  }

  /* ---------------- Clock / greeting ---------------- */

  function greetingForHour(hour) {
    if (hour >= 5 && hour < 12) {
      return 'Good morning, Felix';
    }
    if (hour >= 12 && hour < 17) {
      return 'Good afternoon, Felix';
    }
    return 'Good evening, Felix';
  }

  function updateHomeClock(date) {
    els.homeTime.textContent = formatClock(date);
    els.homeGreeting.textContent = greetingForHour(date.getHours());
  }

  /* ---------------- View navigation ---------------- */

  function showView(name) {
    var view = name === 'health' || name === 'study' || name === 'game' ? name : 'home';
    state.currentView = view;
    els.homeView.hidden = view !== 'home';
    els.healthView.hidden = view !== 'health';
    els.studyView.hidden = view !== 'study';
    els.gameView.hidden = view !== 'game';
    closeSettingsPanel();
    if (window.RhythmGame) {
      if (view === 'game') {
        window.RhythmGame.activate();
      } else {
        window.RhythmGame.deactivate();
      }
    }
    window.scrollTo(0, 0);
  }

  /* ---------------- Health score ---------------- */

  function setSubScore(name, value) {
    var scoreElement = els[name + 'Score'];
    if (!scoreElement) {
      return;
    }
    scoreElement.textContent = Number.isFinite(value) ? value.toFixed(1) : '--';
  }

  function renderHealth() {
    var result = Sleep.calculateHealth(state.records, state.settings, new Date());

    if (result.n === 0) {
      els.scoreTotal.textContent = '--';
      els.scoreRing.style.strokeDasharray = String(RING_CIRCUMFERENCE);
      els.scoreRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
      setSubScore('dur', null);
      setSubScore('bed', null);
      setSubScore('reg', null);
      setSubScore('wake', null);
    } else {
      els.scoreTotal.textContent = String(result.total);
      els.scoreRing.style.strokeDasharray = String(RING_CIRCUMFERENCE);
      els.scoreRing.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - result.total / 100));
      setSubScore('dur', result.durScore);
      setSubScore('bed', result.bedScore);
      setSubScore('reg', result.regScore);
      setSubScore('wake', result.wakeScore);
    }

    els.goalsSummary.textContent =
      formatHoursValue(state.settings.targetHours) + ' h · ' + state.settings.bedGoal;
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
    var statusHtml = '';
    var actionsHtml;

    var editAction =
      '<button class="row-action" type="button" data-action="edit" data-date="' +
      dateAttribute +
      '">Edit</button>';
    var deleteAction =
      '<button class="row-action danger" type="button" data-action="delete" data-date="' +
      dateAttribute +
      '">Delete</button>';

    if (!entry.record) {
      timesHtml = '<div class="night-times night-empty">—</div>';
      actionsHtml =
        '<button class="row-action" type="button" data-action="new" data-date="' +
        dateAttribute +
        '">Log</button>';
    } else if (!entry.valid) {
      var hasTimes =
        entry.bed instanceof Date &&
        !Number.isNaN(entry.bed.getTime()) &&
        entry.wake instanceof Date &&
        !Number.isNaN(entry.wake.getTime());
      if (hasTimes) {
        timesHtml =
          '<div class="night-times">' +
          formatTime(entry.bed) +
          ' <span class="arrow">→</span> ' +
          formatTime(entry.wake) +
          '</div>';
      } else {
        timesHtml = '<div class="night-times night-empty">—</div>';
      }
      statusHtml = '<span class="night-status status-invalid">Invalid</span>';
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
      els.recentList.innerHTML = '<div class="empty-state">No data</div>';
      return;
    }

    els.recentList.innerHTML = entries
      .map(function (entry, index) {
        var options = {};
        if (index === 0) {
          options.relativeLabel = 'Today';
        } else if (index === 1) {
          options.relativeLabel = 'Yesterday';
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

    els.historyCount.textContent = String(keys.length);

    if (keys.length === 0) {
      els.historyList.innerHTML = '<div class="empty-state">No records</div>';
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

  function setDefaultRecordTimes() {
    els.bedTime.value = DEFAULT_TIMES.bed;
    els.wakeTime.value = DEFAULT_TIMES.wake;
  }

  function updateRecordFormState() {
    var date = els.recordDate.value;
    var hasRecord = Boolean(date) && hasOwn(state.records, date);
    els.saveRecordBtn.textContent = hasRecord ? 'Update' : 'Save';
    els.cancelEditBtn.hidden = !hasRecord;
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
      setDefaultRecordTimes();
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
      setDefaultRecordTimes();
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
    } else {
      setDefaultRecordTimes();
    }
    hideRecordError();
    updateRecordFormState();
  }

  function handleRecordSubmit(event) {
    event.preventDefault();
    hideRecordError();

    var date = els.recordDate.value;
    if (!Sleep.parseLocalDate(date)) {
      showRecordError('Choose a valid date.');
      return;
    }
    if (date > currentTodayKey()) {
      showRecordError('Future dates are not allowed.');
      return;
    }
    if (!els.bedTime.value || !els.wakeTime.value) {
      showRecordError('Enter both bed and wake times.');
      return;
    }

    var built;
    try {
      built = Sleep.buildRecordFromTimes(date, els.bedTime.value, els.wakeTime.value);
    } catch (error) {
      showRecordError(error && error.message ? error.message : 'Invalid date or time.');
      return;
    }

    var info = Sleep.getNightInfo(built.record);
    if (!info.valid) {
      showRecordError('Sleep duration must be longer than 0.2 hours and shorter than 24 hours.');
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
    showToast((existed ? 'Updated ' : 'Saved ') + Sleep.formatDateLabel(date));
  }

  function deleteRecord(dateKey) {
    if (!hasOwn(state.records, dateKey)) {
      return;
    }
    var label = Sleep.formatDateLabel(dateKey);
    if (!window.confirm('Remove the sleep record for ' + label + '?')) {
      return;
    }

    var previous = state.records[dateKey];
    delete state.records[dateKey];

    if (!persistRecords()) {
      state.records[dateKey] = previous;
      return;
    }

    renderAll();
    showToast('Removed ' + label);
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

  /* ---------------- Goals ---------------- */

  function handleSettingsSubmit(event) {
    event.preventDefault();
    clearSettingsError();

    var validation = Sleep.validateSettings({
      targetHours: els.targetHours.value,
      bedGoal: els.bedGoal.value
    });

    if (!validation.ok) {
      showSettingsError(validation.errors.join(' '));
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
    renderAll();
    showToast('Goals saved');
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
    renderAll();
    showToast('Goals reset');
  }

  /* ---------------- Background images ---------------- */

  function openBackgroundDb() {
    return new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('Background storage is unavailable.'));
        return;
      }
      var request = window.indexedDB.open(BG_DB_NAME, 1);
      request.onupgradeneeded = function () {
        var db = request.result;
        if (!db.objectStoreNames.contains(BG_STORE)) {
          db.createObjectStore(BG_STORE, { keyPath: 'id' });
        }
      };
      request.onsuccess = function () {
        resolve(request.result);
      };
      request.onerror = function () {
        reject(request.error || new Error('Could not open background storage.'));
      };
    });
  }

  function loadBackgroundRecords() {
    return openBackgroundDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(BG_STORE, 'readonly');
        var request = tx.objectStore(BG_STORE).getAll();
        request.onsuccess = function () {
          resolve(request.result || []);
        };
        request.onerror = function () {
          reject(request.error || new Error('Could not load backgrounds.'));
        };
        tx.oncomplete = function () {
          db.close();
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error || new Error('Could not load backgrounds.'));
        };
        tx.onabort = function () {
          db.close();
          reject(tx.error || new Error('Could not load backgrounds.'));
        };
      });
    });
  }

  function putBackgroundRecord(record) {
    return openBackgroundDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(BG_STORE, 'readwrite');
        tx.objectStore(BG_STORE).put(record);
        tx.oncomplete = function () {
          db.close();
          resolve();
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error || new Error('Could not save background.'));
        };
        tx.onabort = function () {
          db.close();
          reject(tx.error || new Error('Could not save background.'));
        };
      });
    });
  }

  function deleteBackgroundRecord(id) {
    return openBackgroundDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(BG_STORE, 'readwrite');
        tx.objectStore(BG_STORE).delete(id);
        tx.oncomplete = function () {
          db.close();
          resolve();
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error || new Error('Could not remove background.'));
        };
        tx.onabort = function () {
          db.close();
          reject(tx.error || new Error('Could not remove background.'));
        };
      });
    });
  }

  function clearBackgroundRecords() {
    return openBackgroundDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(BG_STORE, 'readwrite');
        tx.objectStore(BG_STORE).clear();
        tx.oncomplete = function () {
          db.close();
          resolve();
        };
        tx.onerror = function () {
          db.close();
          reject(tx.error || new Error('Could not clear backgrounds.'));
        };
        tx.onabort = function () {
          db.close();
          reject(tx.error || new Error('Could not clear backgrounds.'));
        };
      });
    });
  }

  function releaseBackgroundUrls() {
    state.backgrounds.forEach(function (item) {
      if (item.url) {
        URL.revokeObjectURL(item.url);
      }
    });
  }

  function refreshBackgrounds() {
    return loadBackgroundRecords()
      .then(function (records) {
        releaseBackgroundUrls();
        state.backgrounds = records
          .filter(function (record) {
            return record && record.blob instanceof Blob;
          })
          .sort(function (a, b) {
            return (a.createdAt || 0) - (b.createdAt || 0);
          })
          .map(function (record) {
            return {
              id: record.id,
              name: record.name,
              createdAt: record.createdAt,
              blob: record.blob,
              url: URL.createObjectURL(record.blob)
            };
          });
        renderBackgrounds();
      })
      .catch(function (error) {
        showBackgroundMessage(
          error && error.message ? error.message : 'Background storage is unavailable.',
          true
        );
        renderBackgrounds();
      });
  }

  function buildMosaic(count) {
    if (count <= 0) {
      return [];
    }
    var leaves = [{ x: 0, y: 0, w: 100, h: 100 }];
    var splitCount = 0;

    while (leaves.length < count) {
      var index = 0;
      var largestArea = -1;
      for (var i = 0; i < leaves.length; i += 1) {
        var area = leaves[i].w * leaves[i].h;
        if (area > largestArea + 1e-9) {
          largestArea = area;
          index = i;
        }
      }

      var leaf = leaves[index];
      var ratio = splitCount % 2 === 0 ? 0.46 : 0.54;
      splitCount += 1;

      if (leaf.w >= leaf.h) {
        var leftWidth = leaf.w * ratio;
        leaves.splice(
          index,
          1,
          { x: leaf.x, y: leaf.y, w: leftWidth, h: leaf.h },
          { x: leaf.x + leftWidth, y: leaf.y, w: leaf.w - leftWidth, h: leaf.h }
        );
      } else {
        var topHeight = leaf.h * ratio;
        leaves.splice(
          index,
          1,
          { x: leaf.x, y: leaf.y, w: leaf.w, h: topHeight },
          { x: leaf.x, y: leaf.y + topHeight, w: leaf.w, h: leaf.h - topHeight }
        );
      }
    }

    leaves.sort(function (a, b) {
      return b.w * b.h - a.w * a.h;
    });
    return leaves;
  }

  function mosaicValue(value) {
    return Math.round(value * 10000) / 10000 + '%';
  }

  function renderBackgrounds() {
    if (!els.backgroundMosaic) {
      return;
    }

    if (state.backgrounds.length === 0) {
      els.backgroundMosaic.innerHTML = '';
      document.body.classList.remove('has-background');
    } else {
      var leaves = buildMosaic(state.backgrounds.length);
      els.backgroundMosaic.innerHTML = state.backgrounds
        .map(function (item, index) {
          var leaf = leaves[index];
          return (
            '<figure class="bg-tile" style="left:' +
            mosaicValue(leaf.x) +
            ';top:' +
            mosaicValue(leaf.y) +
            ';width:' +
            mosaicValue(leaf.w) +
            ';height:' +
            mosaicValue(leaf.h) +
            '"><img src="' +
            escapeHtml(item.url) +
            '" alt="" draggable="false"></figure>'
          );
        })
        .join('');
      document.body.classList.add('has-background');
    }

    renderBackgroundList();
  }

  function renderBackgroundList() {
    if (!els.backgroundList) {
      return;
    }
    els.backgroundList.innerHTML = '';

    if (state.backgrounds.length === 0) {
      var empty = document.createElement('p');
      empty.className = 'background-empty';
      empty.textContent = 'No images';
      els.backgroundList.appendChild(empty);
    } else {
      state.backgrounds.forEach(function (item) {
        var thumb = document.createElement('div');
        thumb.className = 'background-item';

        var image = document.createElement('img');
        image.src = item.url;
        image.alt = '';

        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'background-remove';
        remove.setAttribute('data-remove', item.id);
        remove.setAttribute('aria-label', 'Remove image');
        remove.textContent = '×';

        thumb.appendChild(image);
        thumb.appendChild(remove);
        els.backgroundList.appendChild(thumb);
      });
    }

    els.clearBackgroundsBtn.hidden = state.backgrounds.length === 0;
  }

  function handleBackgroundUpload(event) {
    var input = event.target;
    var allFiles = Array.prototype.slice.call(input.files || []);
    input.value = '';

    var files = allFiles.filter(function (file) {
      return file && typeof file.type === 'string' && file.type.indexOf('image/') === 0;
    });

    if (files.length === 0) {
      showBackgroundMessage('Only image files can be added.', true);
      return;
    }

    var available = MAX_BACKGROUNDS - state.backgrounds.length;
    if (available <= 0) {
      showBackgroundMessage('Up to ' + MAX_BACKGROUNDS + ' images are supported.', true);
      return;
    }

    var skipped = 0;
    if (files.length > available) {
      skipped = files.length - available;
      files = files.slice(0, available);
    }

    var baseTime = Date.now();
    var failed = 0;

    Promise.all(
      files.map(function (file, index) {
        var record = {
          id: 'bg-' + baseTime + '-' + index + '-' + Math.random().toString(36).slice(2, 8),
          name: file.name || 'image',
          blob: file,
          createdAt: baseTime + index
        };
        return putBackgroundRecord(record).catch(function () {
          failed += 1;
        });
      })
    )
      .then(function () {
        return refreshBackgrounds();
      })
      .then(function () {
        if (failed > 0 || skipped > 0) {
          var notes = [];
          if (failed > 0) {
            notes.push(failed + ' image' + (failed === 1 ? '' : 's') + ' could not be added.');
          }
          if (skipped > 0) {
            notes.push('Up to ' + MAX_BACKGROUNDS + ' images are supported.');
          }
          showBackgroundMessage(notes.join(' '), true);
        } else {
          showBackgroundMessage('');
          showToast(files.length === 1 ? 'Background added' : 'Backgrounds added');
        }
      })
      .catch(function (error) {
        showBackgroundMessage(
          error && error.message ? error.message : 'Could not add images.',
          true
        );
      });
  }

  function handleBackgroundListClick(event) {
    var target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    var button = target.closest('button[data-remove]');
    if (!button) {
      return;
    }
    var id = button.getAttribute('data-remove');
    if (!id) {
      return;
    }
    deleteBackgroundRecord(id)
      .then(function () {
        return refreshBackgrounds();
      })
      .then(function () {
        showToast('Background removed');
      })
      .catch(function (error) {
        showBackgroundMessage(
          error && error.message ? error.message : 'Could not remove background.',
          true
        );
      });
  }

  function handleClearBackgrounds() {
    if (state.backgrounds.length === 0) {
      return;
    }
    if (!window.confirm('Remove all background images?')) {
      return;
    }
    clearBackgroundRecords()
      .then(function () {
        return refreshBackgrounds();
      })
      .then(function () {
        showToast('Backgrounds cleared');
      })
      .catch(function (error) {
        showBackgroundMessage(
          error && error.message ? error.message : 'Could not clear backgrounds.',
          true
        );
      });
  }

  /* ---------------- Settings panel ---------------- */

  function openSettingsPanel() {
    els.settingsPanel.hidden = false;
    els.settingsBtn.setAttribute('aria-expanded', 'true');
  }

  function closeSettingsPanel() {
    if (!els.settingsPanel) {
      return;
    }
    els.settingsPanel.hidden = true;
    els.settingsBtn.setAttribute('aria-expanded', 'false');
  }

  function toggleSettingsPanel() {
    if (els.settingsPanel.hidden) {
      openSettingsPanel();
    } else {
      closeSettingsPanel();
    }
  }

  function handleDocumentClick(event) {
    if (els.settingsPanel.hidden) {
      return;
    }
    var target = event.target;
    if (!(target instanceof Node)) {
      return;
    }
    if (els.settingsPanel.contains(target) || els.settingsBtn.contains(target)) {
      return;
    }
    closeSettingsPanel();
  }

  /* ---------------- Rendering all ---------------- */

  function renderAll() {
    state.renderedToday = currentTodayKey();
    els.recordDate.max = state.renderedToday;
    updateHomeClock(new Date());
    renderHealth();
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
      applyRecordToInputs(state.records[today]);
    } else {
      setDefaultRecordTimes();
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
  }

  function shakeLockForm() {
    els.lockForm.classList.remove('shake');
    void els.lockForm.offsetWidth;
    els.lockForm.classList.add('shake');
  }

  function setLockError(message) {
    setError(els.lockError, message);
  }

  function showLock(message) {
    state.unlocked = false;
    window.clearTimeout(state.idleTimer);
    els.appShell.hidden = true;
    els.lockScreen.hidden = false;
    closeSettingsPanel();
    showView('home');
    setLockError(message || '');
    resetPasswordField();
    els.passwordInput.focus();
  }

  function showApp() {
    els.lockScreen.hidden = true;
    els.appShell.hidden = false;
    state.unlocked = true;
    resetPasswordField();
    showView('home');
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
      setLockError('Enter password.');
      els.passwordInput.focus();
      return;
    }

    setLockError('');
    setUnlocking(true);

    try {
      var valid = await Auth.verifyPassword(password);
      if (!valid) {
        await delay(300);
        setLockError('Incorrect password.');
        shakeLockForm();
        els.passwordInput.focus();
        els.passwordInput.select();
        return;
      }

      Auth.unlockSession();
      showApp();
      initDashboard();
    } catch (error) {
      setLockError(error && error.message ? error.message : 'Unlock failed. Try again.');
    } finally {
      setUnlocking(false);
      if (state.unlocked) {
        resetPasswordField();
      }
    }
  }

  /* ---------------- Idle auto-lock / clock ---------------- */

  function resetIdleTimer() {
    if (!state.unlocked) {
      return;
    }
    window.clearTimeout(state.idleTimer);
    state.idleTimer = window.setTimeout(function () {
      if (state.unlocked) {
        lockApp('Locked after inactivity.');
      }
    }, IDLE_LOCK_MS);
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      return;
    }
    if (!state.unlocked) {
      return;
    }
    updateHomeClock(new Date());
    resetIdleTimer();
    if (currentTodayKey() !== state.renderedToday) {
      renderAll();
    }
  }

  function tick() {
    if (!state.unlocked || document.hidden) {
      return;
    }
    updateHomeClock(new Date());
    if (currentTodayKey() !== state.renderedToday) {
      renderAll();
    }
  }

  /* ---------------- Event binding ---------------- */

  function bindEvents() {
    els.lockForm.addEventListener('submit', handleUnlock);
    els.passwordInput.addEventListener('input', function () {
      setLockError('');
    });
    els.lockBtn.addEventListener('click', function () {
      lockApp('');
    });

    document.querySelectorAll('[data-view]').forEach(function (button) {
      button.addEventListener('click', function () {
        showView(button.getAttribute('data-view'));
      });
    });

    els.settingsBtn.addEventListener('click', toggleSettingsPanel);
    els.closeSettingsBtn.addEventListener('click', closeSettingsPanel);
    els.backgroundInput.addEventListener('change', handleBackgroundUpload);
    els.backgroundList.addEventListener('click', handleBackgroundListClick);
    els.clearBackgroundsBtn.addEventListener('click', handleClearBackgrounds);

    els.recordDate.addEventListener('change', handleRecordDateChange);
    els.recordForm.addEventListener('submit', handleRecordSubmit);
    els.cancelEditBtn.addEventListener('click', resetFormToToday);

    els.recentList.addEventListener('click', handleListClick);
    els.historyList.addEventListener('click', handleListClick);

    els.settingsForm.addEventListener('submit', handleSettingsSubmit);
    els.resetSettingsBtn.addEventListener('click', resetSettingsDefaults);
    els.targetHours.addEventListener('input', clearSettingsError);
    els.bedGoal.addEventListener('input', clearSettingsError);

    document.addEventListener('click', handleDocumentClick);
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && !els.settingsPanel.hidden) {
        closeSettingsPanel();
      }
    });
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

  /* ---------------- Init ---------------- */

  function init() {
    cacheElements();
    bindEvents();

    var now = new Date();
    updateHomeClock(now);
    var today = Sleep.formatLocalDate(now);
    els.recordDate.max = today;
    els.recordDate.value = today;
    setDefaultRecordTimes();
    setError(els.lockError, '');
    setError(els.recordError, '');
    setError(els.settingsError, '');
    showBackgroundMessage('');

    refreshBackgrounds();

    if (Auth.isUnlocked()) {
      showApp();
      initDashboard();
    } else {
      showLock('');
    }

    window.setInterval(tick, 1000);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
