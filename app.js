(function () {
  'use strict';

  /* ════════ constants ════════ */
  const STORE_KEY = 'chain-of-habits.v1';
  const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7];
  const DAY_LETTERS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const TIME_RE = /^\d{2}:\d{2}$/;
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  /* ════════ state ════════ */
  function dateKey(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + day;
  }
  function addDays(d, n) { const c = new Date(d); c.setDate(c.getDate() + n); return c; }
  function todayKey() { return dateKey(new Date()); }

  let state;
  try { state = JSON.parse(localStorage.getItem(STORE_KEY)); } catch (e) { state = null; }
  if (!state || !Array.isArray(state.habits)) {
    state = { startDate: todayKey(), habits: [], completions: {} };
  }

  // heal hand-edited data: the chain silently stalls if startDate is
  // missing, malformed, or later than the first record
  (function healState() {
    const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
    if (!state.completions || typeof state.completions !== 'object') state.completions = {};
    state.habits = state.habits.filter(h => h && h.id && h.name);
    state.habits.forEach(h => {
      if (!DATE_RE.test(h.created || '')) h.created = todayKey();
      if (!TIME_RE.test(h.time || '')) h.time = '08:00';
      h.days = Array.isArray(h.days) ? h.days.filter(d => ALL_DAYS.includes(d)) : [];
      if (!h.days.length) h.days = ALL_DAYS.slice();
    });
    const candidates = state.habits.map(h => h.created)
      .concat(Object.keys(state.completions).filter(k => DATE_RE.test(k)));
    if (DATE_RE.test(state.startDate || '') && state.startDate <= todayKey()) {
      candidates.push(state.startDate);
    }
    candidates.push(todayKey());
    state.startDate = candidates.reduce((a, b) => (a < b ? a : b));
  })();

  function save() { localStorage.setItem(STORE_KEY, JSON.stringify(state)); }

  /* ════════ derived data ════════ */
  function doneSet(key) { return state.completions[key] || []; }
  function isDone(habitId, key) { return doneSet(key).includes(habitId); }
  function habitsExistingOn(key) { return state.habits.filter(h => h.created <= key); }

  function weekdayOf(key) {
    // 1 = Monday … 7 = Sunday
    return ((new Date(key + 'T00:00:00').getDay() + 6) % 7) + 1;
  }
  function isDueOn(h, key) { return h.days.includes(weekdayOf(key)); }
  function habitsDueOn(key) { return habitsExistingOn(key).filter(h => isDueOn(h, key)); }

  // a perfect day: at least one habit existed and every habit scheduled for
  // that weekday was done — a rest day with nothing due still counts
  function isPerfect(key) {
    const req = habitsExistingOn(key);
    if (!req.length) return false;
    const done = doneSet(key);
    return req.every(h => !isDueOn(h, key) || done.includes(h.id));
  }

  function daysTracked() {
    const start = new Date(state.startDate + 'T00:00:00');
    const now = new Date(); now.setHours(0, 0, 0, 0);
    return Math.max(1, Math.round((now - start) / 86400000) + 1);
  }

  // every day from startDate to today, with its chain status
  function chainDays() {
    const out = [];
    let d = new Date(state.startDate + 'T00:00:00');
    const end = todayKey();
    let guard = 0;
    while (dateKey(d) <= end && guard++ < 4000) {
      const k = dateKey(d);
      out.push({
        key: k,
        status: isPerfect(k) ? 'link' : (k === end ? 'pending' : 'miss')
      });
      d = addDays(d, 1);
    }
    return out;
  }

  function linksForged() {
    return chainDays().filter(d => d.status === 'link').length;
  }

  function chainPieces() {
    let pieces = 0, inRun = false;
    for (const d of chainDays()) {
      if (d.status === 'link') { if (!inRun) pieces++; inRun = true; }
      else inRun = false;
    }
    return pieces;
  }

  // current chain: consecutive perfect days; an unfinished today doesn't break it yet
  function currentChain() {
    let n = 0;
    let d = new Date();
    if (!isPerfect(dateKey(d))) d = addDays(d, -1);
    let guard = 0;
    while (guard++ < 4000) {
      const k = dateKey(d);
      if (k < state.startDate) break;
      if (isPerfect(k)) { n++; d = addDays(d, -1); } else break;
    }
    return n;
  }

  function longestChain() {
    let best = 0, run = 0;
    for (const d of chainDays()) {
      if (d.status === 'link') { run++; if (run > best) best = run; }
      else if (d.status === 'miss') run = 0;
      // a pending today neither extends nor breaks
    }
    return best;
  }

  function habitStreak(h) {
    let streak = 0;
    let d = new Date();
    // an unfinished scheduled today doesn't break the streak yet
    if (isDueOn(h, dateKey(d)) && !isDone(h.id, dateKey(d))) d = addDays(d, -1);
    let guard = 0;
    while (guard++ < 4000) {
      const k = dateKey(d);
      if (k < h.created) break;
      if (isDueOn(h, k)) {
        if (isDone(h.id, k)) streak++;
        else break;
      }
      // non-scheduled days are skipped: they neither add nor break
      d = addDays(d, -1);
    }
    return streak;
  }

  function totalCompleted() {
    return Object.values(state.completions).reduce((s, arr) => s + arr.length, 0);
  }

  function fmt(n) { return n.toLocaleString('en-US'); }

  /* ════════ utilities ════════ */
  function esc(s) {
    return s.replace(/[&<>"']/g, c => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  let toastTimer = null;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2400);
  }

  /* ════════ render · header ════════ */
  function renderHeader() {
    const now = new Date();
    document.getElementById('hdr-date').textContent =
      now.toLocaleDateString('en-GB', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();
    document.getElementById('hdr-current').textContent = currentChain();
    document.getElementById('hdr-best').textContent = longestChain();
    document.getElementById('footer-best').textContent = 'BEST ' + longestChain();
  }

  /* ════════ render · today view ════════ */
  function renderStreak() {
    const chain = currentChain();
    document.getElementById('streak-num').textContent = chain;
    document.querySelector('.streak .unit').textContent = chain === 1 ? 'link' : 'links';

    const line = document.getElementById('streak-line');
    if (!state.habits.length) {
      line.innerHTML = 'No habits yet. <b>The first link is waiting.</b>';
    } else if (chain === 0) {
      line.innerHTML = 'The chain is broken. <b>Forge a new link today</b> - complete every habit before midnight.';
    } else if (chain === 1) {
      line.innerHTML = '<b>One link forged.</b> <em>Don’t break the chain.</em>';
    } else {
      line.innerHTML = '<b>' + chain + ' links</b> and holding. <em>Don’t break the chain.</em>';
    }

    const sub = document.getElementById('streak-sub');
    const tk = todayKey();
    const req = habitsExistingOn(tk);
    const due = habitsDueOn(tk);
    const remaining = due.filter(h => !isDone(h.id, tk)).length;
    if (!req.length) {
      sub.textContent = 'ADD A HABIT TO FORGE THE FIRST LINK';
    } else if (!due.length) {
      sub.textContent = 'REST DAY - NOTHING DUE, THE CHAIN HOLDS';
    } else if (remaining === 0) {
      sub.textContent = 'ALL DONE - A NEW LINK JOINS THE CHAIN TONIGHT';
    } else {
      sub.textContent = remaining + (remaining === 1 ? ' HABIT LEFT TODAY' : ' HABITS LEFT TODAY');
    }
  }

  function renderLedger() {
    const wrap = document.getElementById('ledger');
    wrap.innerHTML = '';
    const tk = todayKey();
    for (let i = 13; i >= 0; i--) {
      const d = addDays(new Date(), -i);
      const k = dateKey(d);
      const req = habitsExistingOn(k);
      const due = req.filter(h => isDueOn(h, k));
      const done = due.filter(h => isDone(h.id, k)).length;
      const rest = req.length > 0 && !due.length;
      const ratio = due.length ? done / due.length : (rest ? 1 : 0);
      const perfect = req.length > 0 && done === due.length;

      const col = document.createElement('div');
      col.className = 'col' + (perfect ? ' perfect' : '') + (k === tk ? ' today' : '');
      col.title = k + ' - ' + (rest ? 'rest day' : done + ' / ' + due.length + ' done');
      col.innerHTML =
        '<div class="bar"><i style="height:' + Math.round(ratio * 100) + '%"></i></div>' +
        '<div class="d">' + String(d.getDate()).padStart(2, '0') + '</div>';
      wrap.appendChild(col);
    }
  }

  function renderHabits() {
    const list = document.getElementById('habit-list');
    const tk = todayKey();
    const habits = state.habits.slice().sort((a, b) => {
      if (a.time !== b.time) return a.time < b.time ? -1 : 1;
      return a.created < b.created ? -1 : 1;
    });

    const dueToday = habits.filter(h => isDueOn(h, tk));
    const doneCount = dueToday.filter(h => isDone(h.id, tk)).length;
    document.getElementById('habit-count').textContent =
      !habits.length ? '' :
        (dueToday.length ? doneCount + ' / ' + dueToday.length + ' DONE' : 'REST DAY');

    if (!habits.length) {
      list.innerHTML =
        '<div class="empty-habits">' +
        '<div class="big">Nothing here yet.</div>' +
        '<div class="small micro">ADD YOUR FIRST HABIT BELOW</div>' +
        '</div>';
      return;
    }

    list.innerHTML = habits.map(h => {
      const due = isDueOn(h, tk);
      const done = isDone(h.id, tk);
      const streak = habitStreak(h);
      const schedule = h.days.length === 7
        ? 'EVERY DAY'
        : h.days.map(d => DAY_LETTERS[d - 1]).join('');
      const detail = h.detail ? '<span class="dot">·</span>' + esc(h.detail) : '';
      const restTag = due ? '' : '<span class="dot">·</span>REST TODAY';
      return (
        '<div class="habit' + (done ? ' done' : '') + (due ? '' : ' rest') + '" data-id="' + h.id + '">' +
        '<div class="check"></div>' +
        '<div class="body">' +
        '<div class="name">' + esc(h.name) + '</div>' +
        '<div class="meta">' + h.time + '<span class="dot">·</span>' + schedule + detail + restTag + '</div>' +
        '</div>' +
        '<div class="streak-chip"><b>' + streak + '</b> ' + (streak === 1 ? 'day' : 'days') + '</div>' +
        '<button class="strike" title="Delete habit">✕</button>' +
        '</div>'
      );
    }).join('');

    list.querySelectorAll('.habit').forEach(row => {
      const id = row.dataset.id;
      row.addEventListener('click', () => {
        if (row.classList.contains('rest')) return;
        toggleHabit(id);
      });
      const strike = row.querySelector('.strike');
      strike.addEventListener('click', (e) => {
        e.stopPropagation();
        if (strike.classList.contains('armed')) {
          deleteHabit(id);
        } else {
          strike.classList.add('armed');
          strike.textContent = 'DELETE?';
        }
      });
      row.addEventListener('mouseleave', () => {
        strike.classList.remove('armed');
        strike.textContent = '✕';
      });
    });
  }

  /* ════════ render · chain view ════════ */
  const CHAIN_WINDOW = 105;   // most recent days shown by default
  let chainZoom = 'window';   // 'window' | 'all'

  function chainViewDays() {
    const days = chainDays();
    const truncated = days.length > CHAIN_WINDOW;
    return {
      days: (truncated && chainZoom === 'window') ? days.slice(-CHAIN_WINDOW) : days,
      total: days.length,
      truncated: truncated
    };
  }

  // 2D SVG fallback, used when the 3D module can't load (e.g. file://
  // blocks local ES modules). Same encoding: ovals joined by bars, gaps
  // where the chain broke.
  function renderChain2D() {
    const host = document.getElementById('chain-2d');
    document.getElementById('gl-canvas').style.display = 'none';
    document.getElementById('chain-stage').classList.remove('gl');
    host.hidden = false;

    const days = chainViewDays().days;
    const PER_ROW = 21;
    const DX = 24;          // horizontal distance between link centres
    const ROW_H = 46;
    const RX = 10, RY = 7;  // oval link radii
    const PAD_X = 14, PAD_TOP = 30, PAD_BOTTOM = 14;

    const rows = Math.ceil(days.length / PER_ROW);
    const W = PAD_X * 2 + (PER_ROW - 1) * DX + RX * 2;
    const H = PAD_TOP + (rows - 1) * ROW_H + RY + PAD_BOTTOM;

    // the current (active) chain glows: trailing run of links,
    // ignoring a still-pending today
    const inCurrent = new Set();
    let i = days.length - 1;
    if (i >= 0 && days[i].status === 'pending') i--;
    while (i >= 0 && days[i].status === 'link') { inCurrent.add(i); i--; }

    let parts = [];
    days.forEach((day, idx) => {
      const row = Math.floor(idx / PER_ROW);
      const col = idx % PER_ROW;
      const cx = PAD_X + RX + col * DX;
      const cy = PAD_TOP + row * ROW_H;
      const cur = inCurrent.has(idx);
      const d = new Date(day.key + 'T00:00:00');

      // row label: date of the first slot in each row
      if (col === 0) {
        parts.push('<text x="' + (PAD_X + 2) + '" y="' + (cy - RY - 8) +
          '" font-family="Geist Mono, monospace" font-size="8" letter-spacing="1" fill="#5A6577">' +
          MONTHS[d.getMonth()] + ' ' + String(d.getDate()).padStart(2, '0') + '</text>');
      }

      if (day.status === 'link') {
        // connector bar to the previous link (same row only)
        if (col > 0 && days[idx - 1] && days[idx - 1].status === 'link') {
          const barCur = cur && inCurrent.has(idx - 1);
          parts.push('<rect x="' + (cx - DX + RX - 2) + '" y="' + (cy - 2.5) +
            '" width="' + (DX - RX * 2 + 4) + '" height="5" rx="2.5" fill="' +
            (barCur ? '#B86A24' : '#4A4031') + '"/>');
        }
        const stroke = cur ? '#FFBE7A' : '#7E6A45';
        const style = cur ? ' style="filter: drop-shadow(0 0 5px rgba(245,158,76,0.55))"' : '';
        parts.push('<g' + style + '><title>' + day.key + ' — link forged</title>' +
          '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + RX + '" ry="' + RY +
          '" fill="none" stroke="' + stroke + '" stroke-width="2.6"/></g>');
      } else if (day.status === 'pending') {
        parts.push('<g class="pending"><title>' + day.key + ' — today, still open</title>' +
          '<ellipse cx="' + cx + '" cy="' + cy + '" rx="' + RX + '" ry="' + RY +
          '" fill="none" stroke="#97A2B2" stroke-width="1.6" stroke-dasharray="4 4"/></g>');
      } else {
        parts.push('<g><title>' + day.key + ' — broken</title>' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="1.8" fill="#3A4254"/></g>');
      }
    });

    host.innerHTML =
      '<svg viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" aria-label="Habit chain">' +
      parts.join('') + '</svg>';
  }
  // chain.js calls this if WebGL init fails
  window.__chainFallback = renderChain2D;

  function renderChainLog() {
    const chain = currentChain();
    const best = longestChain();
    const links = linksForged();
    const pieces = chainPieces();

    document.getElementById('cc-current').textContent = chain;
    document.getElementById('cc-longest').textContent = best;
    document.getElementById('cc-pieces').textContent = pieces;

    const tk = todayKey();
    const req = habitsExistingOn(tk);
    const due = habitsDueOn(tk);
    const doneToday = due.filter(h => isDone(h.id, tk)).length;
    document.getElementById('lg-today').innerHTML = !req.length
      ? '<small>no habits yet</small>'
      : (!due.length
        ? '<small>REST DAY — LINK FORGED</small>'
        : (doneToday === due.length
          ? doneToday + ' / ' + due.length + ' <small>— LINK FORGED</small>'
          : doneToday + ' / ' + due.length + ' <small>done — finish all to forge the link</small>'));

    document.getElementById('lg-days').textContent = daysTracked();
    document.getElementById('lg-links').textContent = fmt(links);
    document.getElementById('lg-longest').textContent = best + (best === 1 ? ' link' : ' links');
    document.getElementById('lg-pieces').textContent = pieces;
    document.getElementById('lg-total').textContent = fmt(totalCompleted());

    const verse = document.getElementById('log-verse');
    if (!state.habits.length) {
      verse.textContent = 'No habits yet. Add one and forge the first link tonight.';
    } else if (chain === 0) {
      verse.textContent = 'The chain lies in pieces. It only takes one perfect day to start a new one.';
    } else if (chain >= best && best > 1) {
      verse.textContent = 'This is your longest chain ever - ' + chain + ' links. Every day now sets a new record.';
    } else {
      verse.textContent = 'Your chain is ' + chain + (chain === 1 ? ' link' : ' links') +
        ' long. The record is ' + best + '. Don’t break it.';
    }
  }

  /* ════════ render orchestration ════════ */
  function renderToday() {
    renderHeader();
    renderStreak();
    renderLedger();
    renderHabits();
  }
  function renderChainView() {
    renderHeader();
    renderChainLog();

    const empty = document.getElementById('chain-empty');
    const canvas = document.getElementById('gl-canvas');
    if (!state.habits.length) {
      empty.hidden = false;
      canvas.style.visibility = 'hidden';
      if (window.ChainScene) window.ChainScene.hide();
      return;
    }
    empty.hidden = true;
    canvas.style.visibility = '';

    const view = chainViewDays();
    const zoomBtn = document.getElementById('btn-zoom');
    zoomBtn.hidden = !view.truncated;
    zoomBtn.textContent = chainZoom === 'window'
      ? 'SHOW ALL · ' + view.total + ' DAYS'
      : 'SHOW LAST ' + CHAIN_WINDOW + ' DAYS';
    // the 3D module reads this if it finishes loading after we get here
    window.__chainData = { days: view.days };

    if (window.ChainScene) {
      window.ChainScene.show();
    } else {
      // module may still be loading; if it never arrives (file:// blocks
      // local ES modules), draw the 2D chain instead
      setTimeout(function () {
        if (window.ChainScene) window.ChainScene.show();
        else renderChain2D();
      }, 1200);
    }
  }

  /* ════════ actions ════════ */
  function toggleHabit(id) {
    const tk = todayKey();
    const arr = state.completions[tk] || (state.completions[tk] = []);
    const i = arr.indexOf(id);
    let nowDone;
    if (i === -1) { arr.push(id); nowDone = true; }
    else { arr.splice(i, 1); nowDone = false; }
    save();
    renderToday();
    if (nowDone) {
      const due = habitsDueOn(tk);
      const left = due.filter(h => !isDone(h.id, tk)).length;
      toast(left === 0 ? 'All done. A new link is forged.' : 'Done - ' + left + ' left today.');
    }
  }

  function deleteHabit(id) {
    state.habits = state.habits.filter(h => h.id !== id);
    for (const k in state.completions) {
      state.completions[k] = state.completions[k].filter(x => x !== id);
      if (!state.completions[k].length) delete state.completions[k];
    }
    save();
    renderToday();
    toast('Habit deleted.');
  }

  /* ════════ reset ════════ */
  const resetVeil = document.getElementById('veil-reset');
  function openReset() { resetVeil.classList.add('open'); }
  function closeReset() { resetVeil.classList.remove('open'); }

  function afterWipe(msg) {
    save();
    closeReset();
    chainZoom = 'window';
    show(location.hash === '#chain' ? 'chain' : 'today');
    toast(msg);
  }

  function resetProgress() {
    const tk = todayKey();
    state.completions = {};
    state.startDate = tk;
    // habits survive but restart from today: leaving an older `created` would
    // let healState drag startDate back and re-open the days we just cleared
    state.habits.forEach(h => { h.created = tk; });
    afterWipe('Progress reset. Day one again.');
  }

  function eraseEverything() {
    state = { startDate: todayKey(), habits: [], completions: {} };
    afterWipe('Everything erased. A blank slate.');
  }

  /* ════════ modal ════════ */
  const veil = document.getElementById('veil');
  let selectedDays = new Set(ALL_DAYS);

  function openModal() {
    veil.classList.add('open');
    document.getElementById('f-name').value = '';
    document.getElementById('f-detail').value = '';
    document.getElementById('f-time').value = '08:00';
    selectedDays = new Set(ALL_DAYS);
    syncDayButtons();
    setTimeout(() => document.getElementById('f-name').focus(), 150);
  }
  function closeModal() { veil.classList.remove('open'); }
  function syncDayButtons() {
    document.querySelectorAll('#days-row button').forEach(b =>
      b.classList.toggle('sel', selectedDays.has(Number(b.dataset.day))));
  }
  function commitHabit() {
    const name = document.getElementById('f-name').value.trim();
    if (!name) { document.getElementById('f-name').focus(); return; }
    if (!selectedDays.size) { toast('Pick at least one day.'); return; }
    const detail = document.getElementById('f-detail').value.trim();
    const time = document.getElementById('f-time').value;
    state.habits.push({
      id: 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      name: name,
      time: TIME_RE.test(time) ? time : '08:00',
      detail: detail,
      days: ALL_DAYS.filter(d => selectedDays.has(d)),
      created: todayKey()
    });
    save();
    closeModal();
    renderToday();
    toast('Habit added.');
  }

  document.getElementById('btn-zoom').addEventListener('click', () => {
    chainZoom = chainZoom === 'window' ? 'all' : 'window';
    renderChainView();
  });
  document.getElementById('btn-add').addEventListener('click', openModal);
  document.getElementById('btn-cancel').addEventListener('click', closeModal);
  document.getElementById('btn-commit').addEventListener('click', commitHabit);
  document.querySelectorAll('#days-row button').forEach(b =>
    b.addEventListener('click', () => {
      const d = Number(b.dataset.day);
      if (selectedDays.has(d)) selectedDays.delete(d);
      else selectedDays.add(d);
      syncDayButtons();
    }));
  veil.addEventListener('click', (e) => { if (e.target === veil) closeModal(); });

  document.getElementById('btn-reset').addEventListener('click', openReset);
  document.getElementById('btn-reset-cancel').addEventListener('click', closeReset);
  document.getElementById('btn-reset-progress').addEventListener('click', resetProgress);
  document.getElementById('btn-reset-all').addEventListener('click', eraseEverything);
  resetVeil.addEventListener('click', (e) => { if (e.target === resetVeil) closeReset(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeModal(); closeReset(); }
    if (e.key === 'Enter' && veil.classList.contains('open')) commitHabit();
  });

  /* ════════ view switching ════════ */
  const views = {
    today: { btn: document.getElementById('nav-today'), el: document.getElementById('view-today') },
    chain: { btn: document.getElementById('nav-chain'), el: document.getElementById('view-chain') }
  };
  function show(name) {
    for (const k in views) {
      views[k].el.classList.toggle('on', k === name);
      views[k].btn.classList.toggle('active', k === name);
    }
    if (name === 'chain') {
      renderChainView();
    } else {
      renderToday();
      if (window.ChainScene) window.ChainScene.hide();
    }
    if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
    window.scrollTo({ top: 0 });
  }
  views.today.btn.addEventListener('click', () => show('today'));
  views.chain.btn.addEventListener('click', () => show('chain'));

  /* ════════ stars ════════ */
  (function () {
    const layer = document.getElementById('stars');
    for (let i = 0; i < 70; i++) {
      const s = document.createElement('span');
      s.style.left = Math.random() * 100 + 'vw';
      s.style.top = Math.random() * 100 + 'vh';
      s.style.animationDelay = (Math.random() * 6) + 's';
      s.style.animationDuration = (4 + Math.random() * 5) + 's';
      const size = Math.random() < 0.85 ? 1.2 : 2;
      s.style.width = size + 'px';
      s.style.height = size + 'px';
      if (Math.random() < 0.08) s.style.background = '#F59E4C';
      layer.appendChild(s);
    }
  })();

  /* ════════ dev helpers (browser console) ════════ */
  // simulate(20)          → 20 perfect days before today
  // simulate(20, [3, 7])  → ...but the days 3 and 7 days ago were missed
  // simulate(60, 5)       → 60 days with 5 random misses
  // resetData()           → wipe everything and start over
  window.simulate = function (days, miss) {
    if (!state.habits.length) { toast('Add at least one habit first.'); return; }
    days = Math.max(1, Math.min(days || 20, 3650));
    let missed = new Set();
    if (Array.isArray(miss)) {
      miss.forEach(n => missed.add(n));
    } else if (typeof miss === 'number') {
      while (missed.size < Math.min(miss, days - 1)) {
        missed.add(1 + Math.floor(Math.random() * (days - 1)));
      }
    }
    state.startDate = dateKey(addDays(new Date(), -days));
    state.habits.forEach(h => { h.created = state.startDate; });
    state.completions = {};
    for (let ago = days; ago >= 1; ago--) {
      if (missed.has(ago)) continue;
      const k = dateKey(addDays(new Date(), -ago));
      const ids = habitsDueOn(k).map(h => h.id);
      if (ids.length) state.completions[k] = ids;
    }
    save();
    show(location.hash === '#chain' ? 'chain' : 'today');
    toast('Simulated ' + days + ' days, ' + missed.size + ' missed.');
  };
  window.resetData = function () {
    localStorage.removeItem(STORE_KEY);
    location.reload();
  };

  /* ════════ boot ════════ */
  save();
  if (location.hash === '#chain') show('chain');
  else { renderToday(); show('today'); }

  /* ════════ PWA: offline cache + installability ════════ */
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { });
    });
  }
})();
