/* ============================================================
   Felix — rhythm practice
   ============================================================ */
(function (root, factory) {
  'use strict';
  var api = factory(root);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.RhythmGame = api;
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', api.init);
    } else {
      api.init();
    }
  }
})(typeof window !== 'undefined' ? window : null, function (root) {
  'use strict';

  var TRAVEL_TIME = 0.5;
  var PERFECT_WINDOW = 0.05;
  var GOOD_WINDOW = 0.1;
  var MISS_WINDOW = 0.15;
  var MIN_BPM = 150;
  var MAX_BPM = 300;
  var DEFAULT_BPM = 180;
  var DEFAULT_DURATION = 10;
  var DURATIONS = [1, 3, 5, 10, 30];
  var METRONOME_SUBDIVISION = 4;
  var KEY_LANES = {
    f: 0,
    j: 1,
    d: 0,
    k: 1,
    arrowleft: 0,
    arrowright: 1
  };
  var FLASH_COLORS = {
    perfect: '147, 197, 253',
    good: '196, 181, 253',
    miss: '251, 113, 133'
  };
  var GOOD_FEEDBACK_COLORS = {
    early: '96, 165, 250',
    late: '248, 113, 113'
  };
  var GOOD_FEEDBACK_DURATION = 0.5;

  var state = {
    initialized: false,
    active: false,
    playing: false,
    phase: 'idle',
    bpm: DEFAULT_BPM,
    duration: DEFAULT_DURATION,
    notes: [],
    counts: { perfect: 0, good: 0, miss: 0 },
    resultStats: { early: 0, late: 0, avgDelayMs: null, accuracy: null, score: 0 },
    startTime: 0,
    endTime: 0,
    rafId: 0,
    flashes: [null, null],
    goodFeedback: [null, null],
    audioCtx: null,
    metronome: null,
    canvas: null,
    ctx: null,
    stage: null,
    el: {},
    durationButtons: [],
    resizeObserver: null,
    dpr: 1,
    geometry: { width: 0, height: 0, topY: 0, judgmentY: 0, laneW: 0, gap: 0, totalW: 0, laneX: [0, 0], trackH: 0 }
  };

  function clampBpm(value, fallback) {
    var fallbackNumber = Number.isFinite(Number(fallback)) ? Number(fallback) : DEFAULT_BPM;
    var n = Number(value);
    if (!Number.isFinite(n)) {
      n = fallbackNumber;
    }
    n = Math.round(n);
    return Math.min(MAX_BPM, Math.max(MIN_BPM, n));
  }

  function noteInterval(bpm) {
    return 60 / clampBpm(bpm) / 4;
  }

  function generateNotes(startTime, bpm, duration) {
    var interval = noteInterval(bpm);
    var firstHit = startTime + TRAVEL_TIME;
    var lastHit = startTime + Number(duration) - MISS_WINDOW;
    var notes = [];
    for (var i = 0; ; i += 1) {
      var hitTime = firstHit + i * interval;
      if (hitTime > lastHit + 1e-9) {
        break;
      }
      notes.push({
        lane: i % 2 === 0 ? 1 : 0,
        hitTime: hitTime,
        state: 'pending'
      });
    }
    return notes;
  }

  function judgeOffset(offset) {
    var abs = Math.abs(Number(offset));
    if (!Number.isFinite(abs)) {
      return null;
    }
    if (abs <= PERFECT_WINDOW) {
      return 'perfect';
    }
    if (abs <= GOOD_WINDOW) {
      return 'good';
    }
    return null;
  }

  function nowSeconds() {
    return (root && root.performance && root.performance.now ? root.performance.now() : Date.now()) / 1000;
  }

  function calculateAccuracy(counts) {
    var perfect = counts && Number(counts.perfect) || 0;
    var good = counts && Number(counts.good) || 0;
    var miss = counts && Number(counts.miss) || 0;
    var total = perfect + good + miss;
    if (total <= 0) {
      return 0;
    }
    return (perfect + good * 0.5) / total;
  }

  function calculateScore(bpm, accuracy) {
    var accuracyValue = Math.min(1, Math.max(0, Number(accuracy) || 0));
    var bpmFactor = (clampBpm(bpm) - MIN_BPM) / (MAX_BPM - MIN_BPM);
    return Math.round(1000 * accuracyValue * (0.7 + 0.3 * bpmFactor));
  }

  function requestFrame(callback) {
    if (root && typeof root.requestAnimationFrame === 'function') {
      return root.requestAnimationFrame(callback);
    }
    return setTimeout(callback, 16);
  }

  function cancelFrame(id) {
    if (root && typeof root.cancelAnimationFrame === 'function') {
      root.cancelAnimationFrame(id);
    } else {
      clearTimeout(id);
    }
  }

  function $(id) {
    return document.getElementById(id);
  }

  /* ---------------- Audio / metronome ---------------- */

  function getAudioContext() {
    if (state.audioCtx) {
      return state.audioCtx;
    }
    var AudioCtor = root && (root.AudioContext || root.webkitAudioContext);
    if (!AudioCtor) {
      return null;
    }
    try {
      state.audioCtx = new AudioCtor();
    } catch (error) {
      state.audioCtx = null;
    }
    return state.audioCtx;
  }

  function resumeAudioContext() {
    var context = getAudioContext();
    if (!context) {
      return null;
    }
    if (context.state === 'suspended' && typeof context.resume === 'function') {
      try {
        var pending = context.resume();
        if (pending && typeof pending.catch === 'function') {
          pending.catch(function () {});
        }
      } catch (error) {
        // Audio is optional; gameplay must not depend on it.
      }
    }
    return context;
  }

  function playMetronomeClick(context, time, accent) {
    try {
      var oscillator = context.createOscillator();
      var gain = context.createGain();
      oscillator.type = 'triangle';
      oscillator.frequency.setValueAtTime(accent ? 1760 : 1100, time);
      gain.gain.setValueAtTime(0.0001, time);
      gain.gain.exponentialRampToValueAtTime(accent ? 0.16 : 0.05, time + (accent ? 0.003 : 0.0015));
      gain.gain.exponentialRampToValueAtTime(0.0001, time + (accent ? 0.06 : 0.028));
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start(time);
      oscillator.stop(time + (accent ? 0.065 : 0.032));
    } catch (error) {
      // Ignore audio failures; the game still works.
    }
  }

  function scheduleMetronome(now) {
    var metronome = state.metronome;
    if (!metronome || !state.playing) {
      return;
    }
    var context = state.audioCtx;
    if (!context) {
      return;
    }
    if (context.state !== 'running') {
      if (context.state === 'suspended') {
        resumeAudioContext();
      }
      return;
    }
    var lookahead = 0.12;
    while (true) {
      var beatTime = metronome.firstBeat + metronome.index * metronome.interval;
      if (beatTime >= state.endTime - 0.001 || beatTime > now + lookahead) {
        break;
      }
      if (beatTime >= now - 0.04) {
        var at = context.currentTime + Math.max(0, beatTime - now);
        playMetronomeClick(context, at, metronome.index % METRONOME_SUBDIVISION === 0);
      }
      metronome.index += 1;
    }
  }

  /* ---------------- Game setup ---------------- */

  function init() {
    if (state.initialized) {
      return;
    }

    var view = $('gameView');
    var canvas = $('gameCanvas');
    if (!view || !canvas) {
      return;
    }

    state.el = {
      view: view,
      bpmInput: $('gameBpm'),
      startBtn: $('gameStartBtn'),
      result: $('gameResult'),
      perfect: $('gamePerfect'),
      good: $('gameGood'),
      miss: $('gameMiss'),
      early: $('gameEarly'),
      late: $('gameLate'),
      avgDelay: $('gameAvgDelay'),
      accuracy: $('gameAccuracy'),
      score: $('gameScore')
    };
    state.canvas = canvas;
    state.ctx = canvas.getContext('2d');
    state.stage = canvas.parentElement;
    state.durationButtons = Array.prototype.slice.call(view.querySelectorAll('.game-duration-btn'));

    if (!state.ctx || !state.el.bpmInput || !state.el.startBtn || !state.el.result) {
      return;
    }

    state.initialized = true;
    state.el.bpmInput.value = String(DEFAULT_BPM);
    state.bpm = DEFAULT_BPM;
    state.duration = DEFAULT_DURATION;
    updateDurationButtons();
    updatePhaseUi();

    state.el.bpmInput.addEventListener('change', normalizeBpmInput);
    state.el.bpmInput.addEventListener('blur', normalizeBpmInput);
    state.el.bpmInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        startGame();
      }
    });
    state.el.startBtn.addEventListener('click', function () {
      if (state.phase === 'playing') {
        return;
      }
      startGame();
    });
    state.durationButtons.forEach(function (button) {
      button.addEventListener('click', function () {
        if (state.playing) {
          return;
        }
        selectDuration(Number(button.getAttribute('data-duration')));
      });
    });
    canvas.addEventListener('pointerdown', handlePointerDown);
    canvas.addEventListener('contextmenu', function (event) {
      event.preventDefault();
    });
    document.addEventListener('keydown', handleKeyDown);

    if (root && typeof root.ResizeObserver === 'function') {
      state.resizeObserver = new root.ResizeObserver(function () {
        resizeCanvas();
        if (!state.playing) {
          draw();
        }
      });
      state.resizeObserver.observe(state.stage);
    } else if (root && root.addEventListener) {
      root.addEventListener('resize', function () {
        resizeCanvas();
        if (!state.playing) {
          draw();
        }
      });
    }

    resizeCanvas();
    draw();
  }

  function activeNoteInLane(lane, now) {
    var notes = state.notes;
    for (var i = 0; i < notes.length; i += 1) {
      var note = notes[i];
      if (note.state !== 'pending' || note.lane !== lane) {
        continue;
      }
      var offset = now - note.hitTime;
      if (offset < -GOOD_WINDOW) {
        return null;
      }
      if (Math.abs(offset) <= GOOD_WINDOW) {
        return { note: note, offset: offset };
      }
    }
    return null;
  }

  function registerMisses(now) {
    for (var i = 0; i < state.notes.length; i += 1) {
      var note = state.notes[i];
      if (note.state === 'pending' && now - note.hitTime > MISS_WINDOW) {
        note.state = 'miss';
        state.counts.miss += 1;
        state.flashes[note.lane] = { time: now, type: 'miss' };
      }
    }
  }

  function hitLane(lane, time) {
    if (!state.playing) {
      return;
    }
    var now = typeof time === 'number' ? time : nowSeconds();
    registerMisses(now);
    var active = activeNoteInLane(lane, now);
    if (!active) {
      return;
    }
    var rating = judgeOffset(active.offset);
    if (!rating) {
      return;
    }
    active.note.state = rating;
    active.note.offset = active.offset;
    state.counts[rating] += 1;
    state.flashes[lane] = { time: now, type: rating };
    if (rating === 'good') {
      state.goodFeedback[lane] = { time: now, type: active.offset < 0 ? 'early' : 'late' };
    }
  }

  function handleKeyDown(event) {
    if (!state.active || !state.playing || event.repeat) {
      return;
    }
    var key = event.key ? event.key.toLowerCase() : '';
    if (!Object.prototype.hasOwnProperty.call(KEY_LANES, key)) {
      return;
    }
    var target = event.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
      return;
    }
    event.preventDefault();
    hitLane(KEY_LANES[key]);
  }

  function handlePointerDown(event) {
    if (!state.active || !state.playing) {
      return;
    }
    if (event.pointerType === 'mouse' && event.button === 2) {
      event.preventDefault();
      hitLane(1);
      return;
    }
    var rect = state.canvas.getBoundingClientRect();
    var g = state.geometry;
    if (!rect.width || !g.width) {
      return;
    }
    var x = (event.clientX - rect.left) * (g.width / rect.width);
    var lane = x >= g.laneX[0] && x <= g.laneX[0] + g.laneW ? 0 : x >= g.laneX[1] && x <= g.laneX[1] + g.laneW ? 1 : -1;
    if (lane < 0) {
      return;
    }
    event.preventDefault();
    hitLane(lane);
  }

  function frame() {
    if (!state.playing) {
      return;
    }
    var now = nowSeconds();
    registerMisses(now);
    scheduleMetronome(now);
    draw(now);
    if (now >= state.endTime) {
      finishGame(now);
      return;
    }
    state.rafId = requestFrame(frame);
  }

  function startGame() {
    if (!state.initialized || state.playing) {
      return;
    }
    normalizeBpmInput();
    var start = nowSeconds();
    state.notes = generateNotes(start, state.bpm, state.duration);
    state.counts = { perfect: 0, good: 0, miss: 0 };
    state.resultStats = { early: 0, late: 0, avgDelayMs: null, accuracy: null, score: 0 };
    state.flashes = [null, null];
    state.goodFeedback = [null, null];
    state.startTime = start;
    state.endTime = start + state.duration;
    state.metronome = {
      firstBeat: start + TRAVEL_TIME,
      interval: (60 / state.bpm) / METRONOME_SUBDIVISION,
      index: 0
    };
    resumeAudioContext();
    state.playing = true;
    state.phase = 'playing';
    hideResult();
    updatePhaseUi();
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    resizeCanvas();
    cancelFrame(state.rafId);
    state.rafId = requestFrame(frame);
  }

  function formatAverageDelay(ms) {
    if (ms === null || !Number.isFinite(ms)) {
      return '--';
    }
    var rounded = Math.round(ms * 10) / 10;
    if (rounded === 0) {
      rounded = 0;
    }
    return (rounded > 0 ? '+' : '') + rounded.toFixed(1) + ' ms';
  }

  function formatAccuracy(percent) {
    var rounded = Math.round(percent * 10) / 10;
    return (rounded % 1 === 0 ? rounded.toFixed(0) : rounded.toFixed(1)) + '%';
  }

  function finishGame(now) {
    if (!state.playing) {
      return;
    }
    registerMisses(now);
    for (var i = 0; i < state.notes.length; i += 1) {
      if (state.notes[i].state === 'pending') {
        state.notes[i].state = 'miss';
        state.counts.miss += 1;
      }
    }
    var early = 0;
    var late = 0;
    var delaySum = 0;
    var hitCount = 0;
    for (var j = 0; j < state.notes.length; j += 1) {
      var note = state.notes[j];
      if (note.state !== 'perfect' && note.state !== 'good') {
        continue;
      }
      hitCount += 1;
      delaySum += typeof note.offset === 'number' ? note.offset : 0;
      if (note.state === 'good') {
        if (note.offset < 0) {
          early += 1;
        } else if (note.offset > 0) {
          late += 1;
        }
      }
    }
    var avgDelayMs = hitCount > 0 ? (delaySum / hitCount) * 1000 : null;
    var accuracy = calculateAccuracy(state.counts) * 100;
    var score = calculateScore(state.bpm, accuracy / 100);
    state.resultStats = {
      early: early,
      late: late,
      avgDelayMs: avgDelayMs,
      accuracy: accuracy,
      score: score
    };
    state.playing = false;
    state.phase = 'result';
    state.metronome = null;
    cancelFrame(state.rafId);
    updatePhaseUi();
    if (state.el.perfect) {
      state.el.perfect.textContent = String(state.counts.perfect);
      state.el.good.textContent = String(state.counts.good);
      state.el.miss.textContent = String(state.counts.miss);
    }
    if (state.el.early) {
      state.el.early.textContent = String(early);
    }
    if (state.el.late) {
      state.el.late.textContent = String(late);
    }
    if (state.el.avgDelay) {
      state.el.avgDelay.textContent = formatAverageDelay(avgDelayMs);
    }
    if (state.el.accuracy) {
      state.el.accuracy.textContent = formatAccuracy(accuracy);
    }
    if (state.el.score) {
      state.el.score.textContent = String(score);
    }
    state.el.result.hidden = false;
    draw(now);
  }

  function activate() {
    if (!state.initialized) {
      init();
    }
    if (!state.initialized) {
      return;
    }
    state.active = true;
    if (!state.playing) {
      state.phase = 'idle';
      hideResult();
      updatePhaseUi();
    }
    resizeCanvas();
    draw();
  }

  function deactivate() {
    if (!state.initialized) {
      return;
    }
    state.active = false;
    state.metronome = null;
    cancelFrame(state.rafId);
    if (state.playing) {
      state.playing = false;
      state.notes = [];
      state.phase = 'idle';
    } else if (state.phase === 'result') {
      state.phase = 'idle';
    }
    hideResult();
    updatePhaseUi();
    state.goodFeedback = [null, null];
  }

  function normalizeBpmInput() {
    if (!state.el.bpmInput) {
      return state.bpm;
    }
    state.bpm = clampBpm(state.el.bpmInput.value, state.bpm);
    state.el.bpmInput.value = String(state.bpm);
    return state.bpm;
  }

  function selectDuration(duration) {
    if (DURATIONS.indexOf(duration) === -1) {
      return;
    }
    state.duration = duration;
    updateDurationButtons();
  }

  function updateDurationButtons() {
    state.durationButtons.forEach(function (button) {
      var selected = Number(button.getAttribute('data-duration')) === state.duration;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
  }

  function updatePhaseUi() {
    if (!state.el.bpmInput || !state.el.startBtn) {
      return;
    }
    var playing = state.phase === 'playing';
    state.el.bpmInput.disabled = playing;
    state.durationButtons.forEach(function (button) {
      button.disabled = playing;
    });
    state.el.startBtn.disabled = playing;
    state.el.startBtn.textContent = state.phase === 'result' ? 'Restart' : 'Start';
  }

  function hideResult() {
    if (state.el.result) {
      state.el.result.hidden = true;
    }
  }

  /* ---------------- Canvas ---------------- */

  function resizeCanvas() {
    if (!state.canvas || !state.ctx) {
      return;
    }
    var rect = state.canvas.getBoundingClientRect();
    var width = Math.round(rect.width);
    var height = Math.round(rect.height);
    if (width <= 0 || height <= 0) {
      return;
    }
    var dpr = Math.min(3, (root && root.devicePixelRatio) || 1);
    state.dpr = dpr;
    var pixelWidth = Math.round(width * dpr);
    var pixelHeight = Math.round(height * dpr);
    if (state.canvas.width !== pixelWidth || state.canvas.height !== pixelHeight) {
      state.canvas.width = pixelWidth;
      state.canvas.height = pixelHeight;
    }
    state.geometry = computeGeometry(width, height);
  }

  function computeGeometry(width, height) {
    var gap = Math.max(8, Math.min(18, width * 0.018));
    var totalW = Math.min(width - 32, 960);
    var laneW = (totalW - gap) / 2;
    var totalLaneW = laneW * 2 + gap;
    var startX = (width - totalLaneW) / 2;
    var topY = 46;
    var judgmentY = height - 22;
    return {
      width: width,
      height: height,
      topY: topY,
      judgmentY: judgmentY,
      laneW: laneW,
      gap: gap,
      totalW: totalLaneW,
      laneX: [startX, startX + laneW + gap],
      trackH: judgmentY - topY
    };
  }

  function draw(now) {
    if (!state.ctx) {
      return;
    }
    var g = state.geometry;
    if (!g.width || !g.height) {
      return;
    }
    var time = typeof now === 'number' ? now : nowSeconds();
    var ctx = state.ctx;
    ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
    ctx.clearRect(0, 0, g.width, g.height);

    drawLanes(ctx, g);
    drawJudgmentLine(ctx, g);
    drawFlashes(ctx, g, time);
    drawGoodFeedback(ctx, g, time);
    drawNotes(ctx, g, time);
  }

  function drawLanes(ctx, g) {
    for (var lane = 0; lane < 2; lane += 1) {
      var x = g.laneX[lane];
      var gradient = ctx.createLinearGradient(0, g.topY, 0, g.judgmentY);
      gradient.addColorStop(0, 'rgba(255, 255, 255, 0.012)');
      gradient.addColorStop(1, 'rgba(125, 211, 252, 0.055)');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, g.topY, g.laneW, g.trackH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, g.topY + 0.5, g.laneW - 1, g.trackH - 1);

      ctx.save();
      ctx.fillStyle = 'rgba(226, 238, 255, 0.48)';
      ctx.font = '600 13px Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(lane === 0 ? 'F' : 'J', x + g.laneW / 2, 22);
      ctx.restore();
    }
  }

  function drawJudgmentLine(ctx, g) {
    ctx.save();
    ctx.strokeStyle = 'rgba(191, 233, 255, 0.96)';
    ctx.lineWidth = 2;
    ctx.shadowColor = 'rgba(125, 211, 252, 0.9)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.moveTo(g.laneX[0], g.judgmentY);
    ctx.lineTo(g.laneX[0] + g.totalW, g.judgmentY);
    ctx.stroke();
    ctx.restore();
  }

  function drawFlashes(ctx, g, now) {
    for (var lane = 0; lane < 2; lane += 1) {
      var flash = state.flashes[lane];
      if (!flash) {
        continue;
      }
      var age = now - flash.time;
      if (age < 0 || age > 0.18) {
        continue;
      }
      var alpha = 1 - age / 0.18;
      var rgb = FLASH_COLORS[flash.type] || FLASH_COLORS.miss;
      var x = g.laneX[lane];
      var gradient = ctx.createLinearGradient(0, g.judgmentY - 72, 0, g.judgmentY);
      gradient.addColorStop(0, 'rgba(' + rgb + ', 0)');
      gradient.addColorStop(1, 'rgba(' + rgb + ', ' + (alpha * 0.42).toFixed(3) + ')');
      ctx.fillStyle = gradient;
      ctx.fillRect(x, g.judgmentY - 72, g.laneW, 72);
    }
  }

  function drawGoodFeedback(ctx, g, now) {
    for (var lane = 0; lane < 2; lane += 1) {
      var feedback = state.goodFeedback[lane];
      if (!feedback) {
        continue;
      }
      var age = now - feedback.time;
      if (age < 0 || age > GOOD_FEEDBACK_DURATION) {
        continue;
      }
      var alpha = 1 - age / GOOD_FEEDBACK_DURATION;
      var rgb = GOOD_FEEDBACK_COLORS[feedback.type];
      var x = g.laneX[lane] + g.laneW / 2;
      var y = g.judgmentY - 18 - Math.min(10, age * 30);
      ctx.save();
      ctx.font = '600 12px Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(' + rgb + ', ' + alpha.toFixed(3) + ')';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.65)';
      ctx.shadowBlur = 4;
      ctx.fillText(feedback.type, x, y);
      ctx.restore();
    }
  }

  function drawNotes(ctx, g, now) {
    for (var i = 0; i < state.notes.length; i += 1) {
      var note = state.notes[i];
      if (note.state !== 'pending') {
        continue;
      }
      var timeToHit = note.hitTime - now;
      if (timeToHit > TRAVEL_TIME + 0.001) {
        continue;
      }
      var progress = 1 - timeToHit / TRAVEL_TIME;
      var y = g.topY + progress * g.trackH;
      if (y < g.topY - 1 || y > g.height + 2) {
        continue;
      }
      var x = g.laneX[note.lane];
      var noteWidth = g.laneW * 0.72;
      var noteX = x + (g.laneW - noteWidth) / 2;
      ctx.save();
      ctx.strokeStyle = note.lane === 0 ? 'rgba(222, 244, 255, 0.98)' : 'rgba(240, 231, 255, 0.98)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.shadowColor = note.lane === 0 ? 'rgba(125, 211, 252, 0.88)' : 'rgba(196, 181, 253, 0.86)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.moveTo(noteX, y);
      ctx.lineTo(noteX + noteWidth, y);
      ctx.stroke();
      ctx.restore();
    }
  }

  function getState() {
    return {
      phase: state.phase,
      playing: state.playing,
      bpm: state.bpm,
      duration: state.duration,
      totalNotes: state.notes.length,
      counts: {
        perfect: state.counts.perfect,
        good: state.counts.good,
        miss: state.counts.miss
      },
      resultStats: {
        early: state.resultStats.early,
        late: state.resultStats.late,
        avgDelayMs: state.resultStats.avgDelayMs,
        accuracy: state.resultStats.accuracy,
        score: state.resultStats.score
      },
      metronome: {
        audioState: state.audioCtx ? state.audioCtx.state : 'none',
        nextBeat: state.metronome ? state.metronome.index : 0,
        interval: state.metronome ? state.metronome.interval : null
      }
    };
  }

  return {
    init: init,
    activate: activate,
    deactivate: deactivate,
    start: startGame,
    getState: getState,
    generateNotes: generateNotes,
    judgeOffset: judgeOffset,
    noteInterval: noteInterval,
    calculateAccuracy: calculateAccuracy,
    calculateScore: calculateScore,
    clampBpm: clampBpm,
    constants: {
      TRAVEL_TIME: TRAVEL_TIME,
      PERFECT_WINDOW: PERFECT_WINDOW,
      GOOD_WINDOW: GOOD_WINDOW,
      MISS_WINDOW: MISS_WINDOW,
      MIN_BPM: MIN_BPM,
      MAX_BPM: MAX_BPM,
      DURATIONS: DURATIONS.slice()
    }
  };
});
