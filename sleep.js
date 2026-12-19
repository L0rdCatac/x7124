/*
 * Sleep health score — pure functions shared by the browser UI and tests.
 *
 * Data contract:
 *   records[localDateKey] = { bed: ISO timestamp, wake: ISO timestamp }
 *   settings = { targetHours: 8, bedGoal: "23:00" }
 *
 * The local date key is the local calendar date on which the user wakes up.
 * The health score always looks at today and the previous 6 local dates.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SleepScore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MS_PER_HOUR = 3600000;
  var DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
  var TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
  var DEFAULTS = Object.freeze({ targetHours: 8, bedGoal: '23:00' });
  var WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function pad2(value) {
    return String(value).padStart(2, '0');
  }

  function formatLocalDate(date) {
    return (
      date.getFullYear() +
      '-' +
      pad2(date.getMonth() + 1) +
      '-' +
      pad2(date.getDate())
    );
  }

  function parseLocalDate(dateKey) {
    if (typeof dateKey !== 'string' || !DATE_KEY_RE.test(dateKey)) {
      return null;
    }
    var parts = dateKey.split('-').map(Number);
    var date = new Date(parts[0], parts[1] - 1, parts[2]);
    if (
      date.getFullYear() !== parts[0] ||
      date.getMonth() !== parts[1] - 1 ||
      date.getDate() !== parts[2]
    ) {
      return null;
    }
    return date;
  }

  function addDaysLocal(date, deltaDays) {
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate() + deltaDays,
      date.getHours(),
      date.getMinutes(),
      date.getSeconds(),
      date.getMilliseconds()
    );
  }

  function mean(values) {
    if (!values || values.length === 0) {
      return 0;
    }
    var sum = 0;
    for (var i = 0; i < values.length; i += 1) {
      sum += values[i];
    }
    return sum / values.length;
  }

  /* Population standard deviation: divide by n, not n - 1. */
  function std(values) {
    if (!values || values.length < 2) {
      return 0;
    }
    var average = mean(values);
    var sumSquares = 0;
    for (var i = 0; i < values.length; i += 1) {
      var difference = values[i] - average;
      sumSquares += difference * difference;
    }
    return Math.sqrt(sumSquares / values.length);
  }

  function clamp(value, low, high) {
    return Math.min(high, Math.max(low, value));
  }

  /* Minutes after 18:00, so 23:00 -> 300 and 01:00 -> 420. */
  function bedOffset(date) {
    return ((date.getHours() + 24 - 18) % 24) * 60 + date.getMinutes();
  }

  function parseHHMM(value) {
    if (typeof value !== 'string') {
      return null;
    }
    var match = TIME_RE.exec(value);
    if (!match) {
      return null;
    }
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function goalOffset(bedGoal) {
    var bedGoalMin = parseHHMM(bedGoal);
    if (bedGoalMin === null) {
      return null;
    }
    return (
      ((Math.floor(bedGoalMin / 60) + 24 - 18) % 24) * 60 +
      (bedGoalMin % 60)
    );
  }

  function normalizeSettings(input) {
    var source = input && typeof input === 'object' ? input : {};
    var targetHours = Number(source.targetHours);
    if (!Number.isFinite(targetHours) || targetHours <= 0 || targetHours >= 24) {
      targetHours = DEFAULTS.targetHours;
    }
    var bedGoal = parseHHMM(source.bedGoal) === null ? DEFAULTS.bedGoal : source.bedGoal;
    return { targetHours: targetHours, bedGoal: bedGoal };
  }

  function validateSettings(input) {
    var errors = [];
    var source = input || {};
    var targetHours = Number(source.targetHours);
    if (!Number.isFinite(targetHours) || targetHours <= 0 || targetHours >= 24) {
      errors.push('Target sleep duration must be greater than 0 and less than 24 hours.');
    }
    if (parseHHMM(source.bedGoal) === null) {
      errors.push('Target bedtime must use the HH:MM format.');
    }
    return {
      ok: errors.length === 0,
      errors: errors,
      value: {
        targetHours: targetHours,
        bedGoal: source.bedGoal
      }
    };
  }

  function getNightInfo(record) {
    if (!record || typeof record !== 'object') {
      return { valid: false, reason: 'missing' };
    }
    var bed = new Date(record.bed);
    var wake = new Date(record.wake);
    if (Number.isNaN(bed.getTime()) || Number.isNaN(wake.getTime())) {
      return { valid: false, reason: 'invalid' };
    }
    var duration = (wake.getTime() - bed.getTime()) / MS_PER_HOUR;
    if (!(duration > 0.2 && duration < 24)) {
      return { valid: false, reason: 'duration', bed: bed, wake: wake, duration: duration };
    }
    return { valid: true, bed: bed, wake: wake, duration: duration };
  }

  /* Today plus the previous 6 local calendar dates, newest first. */
  function getWindowDates(now) {
    var base = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    var today = new Date(base.getFullYear(), base.getMonth(), base.getDate());
    var keys = [];
    for (var i = 0; i < 7; i += 1) {
      keys.push(formatLocalDate(addDaysLocal(today, -i)));
    }
    return keys;
  }

  function calculateHealth(records, settings, now) {
    var sourceRecords =
      records && typeof records === 'object' && !Array.isArray(records) ? records : {};
    var config = normalizeSettings(settings);
    var reference = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    var windowKeys = getWindowDates(reference);

    var windowEntries = windowKeys.map(function (dateKey) {
      var hasRecord = Object.prototype.hasOwnProperty.call(sourceRecords, dateKey);
      var record = hasRecord ? sourceRecords[dateKey] : null;
      var info = getNightInfo(record);
      var entry = { date: dateKey, record: record };
      Object.keys(info).forEach(function (key) {
        entry[key] = info[key];
      });
      return entry;
    });

    var nights = windowEntries.filter(function (entry) {
      return entry.valid;
    });

    var result = {
      settings: config,
      window: windowEntries,
      nights: nights,
      n: nights.length,
      total: null,
      durScore: null,
      bedScore: null,
      regScore: null,
      wakeScore: null,
      conf: null,
      rawSum: null,
      avgDur: null,
      avgBed: null,
      bedSd: null,
      wakeSd: null,
      goalOff: goalOffset(config.bedGoal),
      weekdayWakeCount: 0
    };

    if (nights.length === 0) {
      return result;
    }

    var n = nights.length;
    var durations = nights.map(function (entry) {
      return entry.duration;
    });
    var bedOffsets = nights.map(function (entry) {
      return bedOffset(entry.bed);
    });
    var weekdayWakeMinutes = nights
      .filter(function (entry) {
        var day = entry.wake.getDay();
        return day >= 1 && day <= 5;
      })
      .map(function (entry) {
        return entry.wake.getHours() * 60 + entry.wake.getMinutes();
      });

    var avgDur = mean(durations);
    var avgBed = mean(bedOffsets);
    var bedSd = std(bedOffsets);
    var wakeSd = weekdayWakeMinutes.length >= 2 ? std(weekdayWakeMinutes) : 0;

    var durScore = clamp(
      40 - Math.max(0, Math.abs(avgDur - config.targetHours) - 0.35) * 13,
      0,
      40
    );
    var bedScore = clamp(25 - (Math.max(0, avgBed - result.goalOff) / 60) * 9, 0, 25);
    var regScore = clamp(20 - (bedSd / 60) * 16, 0, 20);
    var wakeScore = clamp(15 - (wakeSd / 60) * 10, 0, 15);

    var conf = Math.min(1, 0.7 + n * 0.1);
    var rawSum = durScore + bedScore + regScore + wakeScore;

    result.n = n;
    result.total = Math.round(rawSum * conf);
    result.durScore = durScore;
    result.bedScore = bedScore;
    result.regScore = regScore;
    result.wakeScore = wakeScore;
    result.conf = conf;
    result.rawSum = rawSum;
    result.avgDur = avgDur;
    result.avgBed = avgBed;
    result.bedSd = bedSd;
    result.wakeSd = wakeSd;
    result.weekdayWakeCount = weekdayWakeMinutes.length;
    return result;
  }

  /*
   * Builds the stored { bed, wake } pair from the wake-up date and two HH:MM
   * wall-clock times. If bedtime is later on the clock than wake time, bedtime
   * is on the previous local date (e.g. 23:30 -> 07:00 crosses midnight).
   */
  function buildRecordFromTimes(wakeDateKey, bedTime, wakeTime) {
    var wakeDate = parseLocalDate(wakeDateKey);
    if (!wakeDate) {
      throw new Error('Invalid date format.');
    }
    var bedMinutes = parseHHMM(bedTime);
    var wakeMinutes = parseHHMM(wakeTime);
    if (bedMinutes === null || wakeMinutes === null) {
      throw new Error('Invalid time format.');
    }

    var wake = new Date(
      wakeDate.getFullYear(),
      wakeDate.getMonth(),
      wakeDate.getDate(),
      Math.floor(wakeMinutes / 60),
      wakeMinutes % 60,
      0,
      0
    );
    var bed = new Date(
      wakeDate.getFullYear(),
      wakeDate.getMonth(),
      wakeDate.getDate(),
      Math.floor(bedMinutes / 60),
      bedMinutes % 60,
      0,
      0
    );
    if (bedMinutes > wakeMinutes) {
      bed = addDaysLocal(bed, -1);
    }

    return {
      record: { bed: bed.toISOString(), wake: wake.toISOString() },
      durationHours: (wake.getTime() - bed.getTime()) / MS_PER_HOUR,
      bed: bed,
      wake: wake
    };
  }

  function formatDuration(hours) {
    if (!Number.isFinite(hours)) {
      return '--';
    }
    var totalMinutes = Math.round(hours * 60);
    var wholeHours = Math.floor(totalMinutes / 60);
    var minutes = totalMinutes % 60;
    if (wholeHours === 0) {
      return minutes + ' min';
    }
    if (minutes === 0) {
      return wholeHours + ' h';
    }
    return wholeHours + ' h ' + minutes + ' min';
  }

  function offsetToClock(offsetMinutes) {
    if (!Number.isFinite(offsetMinutes)) {
      return '--';
    }
    var clock = ((Math.round(offsetMinutes) + 18 * 60) % 1440 + 1440) % 1440;
    return pad2(Math.floor(clock / 60)) + ':' + pad2(clock % 60);
  }

  function formatDateLabel(dateKey) {
    var date = parseLocalDate(dateKey);
    if (!date) {
      return dateKey;
    }
    return MONTHS[date.getMonth()] + ' ' + date.getDate() + ' ' + WEEKDAYS[date.getDay()];
  }

  return {
    DEFAULTS: DEFAULTS,
    mean: mean,
    std: std,
    clamp: clamp,
    bedOffset: bedOffset,
    goalOffset: goalOffset,
    parseHHMM: parseHHMM,
    normalizeSettings: normalizeSettings,
    validateSettings: validateSettings,
    formatLocalDate: formatLocalDate,
    parseLocalDate: parseLocalDate,
    addDaysLocal: addDaysLocal,
    getWindowDates: getWindowDates,
    getNightInfo: getNightInfo,
    calculateHealth: calculateHealth,
    buildRecordFromTimes: buildRecordFromTimes,
    formatDuration: formatDuration,
    offsetToClock: offsetToClock,
    formatDateLabel: formatDateLabel
  };
});
