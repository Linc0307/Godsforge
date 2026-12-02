/* Browser client. Renders the shared state the server sends and turns clicks into answers. */
(() => {
  'use strict';
  const { BY_KEY, COST_LABEL, SPELL_EMPOWER, PLAY_ANOTHER } = window.GF_CARDS;
  const { solve } = window.GF_SOLVER;
  const socket = io();
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (s) => esc(s).replace(/\{V\}/g, '<span class="gem" title="Veilstone"></span>');
  const gem = '<span class="gem" title="Veilstone"></span>';
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const MAX_START_LIFE = 100;
  let clockOffset = 0; // server clock minus this browser's clock
  const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  const timerHTML = (deadline) => (deadline ? `<span class="timer" data-deadline="${deadline}"></span>` : '');
  function tickTimers() {
    const now = Date.now() + clockOffset;
    document.querySelectorAll('.timer[data-deadline]').forEach((el) => {
      const left = Math.max(0, Math.ceil((+el.dataset.deadline - now) / 1000));
      const txt = '⏱ ' + fmtTime(left);
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('low', left <= 10);
    });
  }
  setInterval(tickTimers, 250);

  let S = null;
  let session = null;
  try { session = JSON.parse(localStorage.getItem('gf_session') || 'null'); } catch (e) { session = null; }
  const ui = { promptId: null, sel: [], empower: {}, form: {}, take: {}, picks: [], logLen: 0 };

  // ------------------------------------------------------------------ connection
  socket.on('connect', () => { if (session) socket.emit('join', { code: session.code, token: session.token }); });
  socket.on('joined', (d) => {
    session = { code: d.code, token: d.token };
    localStorage.setItem('gf_session', JSON.stringify(session));
    localStorage.setItem('gf_name', d.name);
    history.replaceState(null, '', '?room=' + d.code);
  });
  socket.on('left', () => { session = null; localStorage.removeItem('gf_session'); S = null; history.replaceState(null, '', location.pathname); render(); });
  socket.on('state', (d) => { const prev = S; S = d; if (d.game) clockOffset = d.game.serverNow - Date.now(); readyFlash(prev, d); render(); });
  socket.on('kicked', (m) => { session = null; localStorage.removeItem('gf_session'); S = null; history.replaceState(null, '', location.pathname); $('#modal').classList.add('hidden'); render(); toast(m); });
  socket.on('roomClosed', (m) => { session = null; localStorage.removeItem('gf_session'); S = null; history.replaceState(null, '', location.pathname); $('#modal').classList.add('hidden'); render(); toast(m, true); });
  socket.on('info', (m) => toast(m, true));

  // Flash "X is ready" for 1 second on the screens of players who aren't ready yet.
  function readyFlash(prev, cur) {
    if (!prev || !prev.game || !cur || !cur.game || cur.game.over) return;
    if (prev.lobby.code !== cur.lobby.code) return;
    const myPrompt = cur.game.me && cur.game.me.prompt;
    const meObj = cur.game.players.find((p) => cur.game.me && p.id === cur.game.me.id);
    if (!meObj || !meObj.alive || !myPrompt || myPrompt.ready) return;
    const names = [];
    for (const p of cur.game.players) {
      if (p.id === meObj.id) continue;
      const before = prev.game.players.find((x) => x.id === p.id);
      if (p.ready && before && !before.ready) names.push(p.name);
    }
    if (!names.length) return;
    const el = $('#flash');
    el.textContent = names.length === 1 ? `${names[0]} is ready` : `${names.join(' & ')} are ready`;
    el.classList.remove('hidden');
    el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    clearTimeout(readyFlash.tm);
    readyFlash.tm = setTimeout(() => el.classList.add('hidden'), 1000);
  }
  socket.on('errorMsg', (m) => {
    if (!S && session && /No game/.test(m)) { session = null; localStorage.removeItem('gf_session'); }
    toast(m);
  });
  socket.on('disconnect', () => toast('Connection lost — reconnecting…', true));

  function toast(msg, info) {
    const t = $('#toast'); t.textContent = msg; t.className = info ? 'info' : '';
    clearTimeout(toast.tm); toast.tm = setTimeout(() => t.classList.add('hidden'), 4000);
  }

  // ------------------------------------------------------------------ home & lobby
  const params = new URLSearchParams(location.search);
  $('#nameInput').value = localStorage.getItem('gf_name') || '';
  if (params.get('room')) $('#codeInput').value = params.get('room').toUpperCase();
  $('#createBtn').onclick = () => socket.emit('create', { name: $('#nameInput').value });
  $('#joinBtn').onclick = () => socket.emit('join', { code: $('#codeInput').value.trim().toUpperCase(), name: $('#nameInput').value });
  $('#codeInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('#joinBtn').click(); });
  $('#startBtn').onclick = () => socket.emit('start');
  $('#leaveBtn').onclick = () => socket.emit('leaveLobby');
  $('#copyLinkBtn').onclick = () => {
    const link = location.origin + location.pathname + '?room=' + S.lobby.code;
    (navigator.clipboard ? navigator.clipboard.writeText(link) : Promise.reject()).then(() => toast('Invite link copied!', true), () => prompt('Copy this link:', link));
  };

  function show(id) { for (const s of ['home', 'lobby', 'game']) $('#' + s).classList.toggle('hidden', s !== id); }

  function render() {
    if (!S || !S.lobby) return show('home');
    if (!S.game) return renderLobby();
    show('game');
    renderGame();
  }

  function renderLobby() {
    show('lobby');
    const L = S.lobby;
    $('#lobbyCode').textContent = L.code;
    const host = L.hostId === L.meId;
    $('#memberList').innerHTML = L.members.map((m) => `<li><span><span class="dot ${m.connected ? '' : 'off'}"></span>${esc(m.name)}${m.id === L.meId ? ' (you)' : ''}</span>${m.id === L.hostId ? '<span class="muted">host</span>' : host ? `<button class="kick danger" data-kick="${m.id}">Kick</button>` : ''}</li>`).join('');
    $('#memberList').querySelectorAll('[data-kick]').forEach((b) => {
      b.onclick = () => {
        const m = L.members.find((x) => x.id === b.dataset.kick);
        if (m && confirm(`Remove ${m.name} from the room?`)) socket.emit('kick', { playerId: m.id });
      };
    });
    $('#startBtn').classList.toggle('hidden', !host);
    $('#startBtn').disabled = L.members.length < 2;
    const life = L.startLife == null ? L.standardLife : L.startLife;
    const cap = Math.max(30, life);
    // Don't rebuild while the host is typing in the box (another player joining would wipe it).
    const typing = document.activeElement && document.activeElement.id === 'lifeInput';
    $('#lifeRange').textContent = host ? `Ranges from 1 to ${MAX_START_LIFE}` : '';
    if (!typing) {
      $('#lifeSetting').innerHTML = `<div class="lifeset">
        ${host ? `<input id="lifeInput" type="number" min="1" max="${MAX_START_LIFE}" step="1" value="${life}" title="Type a number and press Enter">` : `<span class="val">${life}</span>`}
        ${L.startLife == null ? '<span class="muted">standard for ' + Math.max(2, L.members.length) + ' players</span>' : (host ? '<button id="stdLife" class="ghost">Use standard</button>' : '<span class="muted">custom</span>')}</div>
        <p class="hint">Standard: 30 (2 players), 25 (3), 20 (4).</p>
        <p class="hint maxlife">Max life during the game: ${cap}.</p>`;
      const input = $('#lifeInput');
      if (input) {
        input.onchange = () => {
          const raw = input.value.trim();
          const n = Number(raw);
          if (raw === '' || !Number.isFinite(n) || n < 1 || n > MAX_START_LIFE) {
            toast(`Starting life must be a number from 1 to ${MAX_START_LIFE}.`);
            input.value = life;
            return;
          }
          socket.emit('settings', { startLife: Math.round(n) });
        };
        input.onkeydown = (e) => { if (e.key === 'Enter') input.blur(); };
        input.onblur = () => { if (S && S.lobby && !S.game) setTimeout(() => { if (S && S.lobby && !S.game) renderLobby(); }, 0); };
      }
      if ($('#stdLife')) $('#stdLife').onclick = () => socket.emit('settings', { startLife: null });
    }
    if (!(document.activeElement && document.activeElement.id === 'timerSelect')) {
      const opts = ['<option value="off">Off</option>'];
      for (let t = 30; t <= 300; t += 15) opts.push(`<option value="${t}" ${L.turnSeconds === t ? 'selected' : ''}>${fmtTime(t)}</option>`);
      $('#timerSetting').innerHTML = host
        ? `<div class="lifeset"><select id="timerSelect">${opts.join('').replace('value="off">', L.turnSeconds ? 'value="off">' : 'value="off" selected>')}</select>
            <span class="muted">${L.turnSeconds ? 'per decision' : 'no time limit'}</span></div>
           <p class="hint">If time runs out, the game chooses for you: your selected cards are crafted if you can afford them (otherwise you take 4 Veilstones), and other choices are skipped.</p>`
        : `<div class="lifeset"><span class="val">${L.turnSeconds ? fmtTime(L.turnSeconds) : 'Off'}</span>${L.turnSeconds ? '<span class="muted">per decision</span>' : ''}</div>`;
      const sel = $('#timerSelect');
      if (sel) sel.onchange = () => { socket.emit('settings', { turnSeconds: sel.value === 'off' ? null : Number(sel.value) }); sel.blur(); };
    }
    $('#lobbyHint').textContent = host
      ? (L.members.length < 2 ? 'Waiting for at least one more player to join…' : `Ready with ${L.members.length} players. Seats are shuffled when the game starts.`)
      : 'Waiting for the host to start the game…';
  }

  // ------------------------------------------------------------------ card rendering
  function costChip(c) {
    if (typeof c === 'number') return `<span class="cost e${c}" title="${COST_LABEL[c]}">${c}</span>`;
    if (c === 'V') return `<span class="cost v" title="Veilstone"></span>`;
    if (/\+$/.test(c)) return `<span class="cost sum s${parseInt(c, 10)}" title="${COST_LABEL[c]}">${c}</span>`;
    const t = { even2: 'TWO EVEN', odd2: 'TWO ODD', run3: 'THREE IN A ROW', kind4: 'FOUR OF A KIND' }[c];
    return `<span class="cost pat" title="${COST_LABEL[c]}">${t}</span>`;
  }
  function cardHTML(key, o = {}) {
    const base = BY_KEY[key];
    const d = o.copyOf ? BY_KEY[o.copyOf] : base;
    const cls = ['card', base.type, o.cls || ''].join(' ');
    const name = o.copyOf ? `${base.name} → ${d.name}` : base.name;
    let h = `<div class="${cls}" ${o.attrs || ''}>`;
    if (o.badge) h += `<span class="badge">${o.badge}</span>`;
    h += `<div class="cname">${esc(name)}</div><div class="ctype">${base.type}</div>`;
    h += `<div class="costs">${base.cost.map(costChip).join('')}</div>`;
    if (d.reveal) h += `<div class="ctext"><span class="icon-eye"></span>${fmt(d.reveal)}</div>`;
    if (d.recurring) h += `<div class="ctext"><span class="icon-rec"></span>${fmt(d.recurring)}</div>`;
    if (d.other) h += `<div class="ctext">${fmt(d.other)}</div>`;
    if (d.attackText) h += `<div class="ctext attackfx">${fmt(d.attackText)}</div>`;
    h += `<div class="stats">${d.attack != null ? `<span class="atk" title="Attack value">⚔ ${d.attack}</span>` : ''}${d.prevent != null ? `<span class="prv" title="Damage prevention">⛨ ${d.prevent}</span>` : ''}</div>`;
    if (o.ok != null) h += `<span class="ok ${o.ok ? 'yes' : 'no'}">${o.ok ? 'can craft' : "can't craft now"}</span>`;
    return h + '</div>';
  }
  function miniHTML(c, o = {}) {
    const base = BY_KEY[c.key];
    const d = c.copyOf ? BY_KEY[c.copyOf] : base;
    const name = c.copyOf ? `Doppelganger→${d.name}` : base.name;
    const cls = ['mini', base.type, o.cls || '', o.isNew ? 'new' : ''].join(' ');
    let extra = '';
    if (c.empower) extra += ` <span title="Empowered">+${c.empower}${gem}</span>`;
    if (c.how) extra += ` <span class="owner">(${esc(c.how)})</span>`;
    return `<span class="${cls}" data-key="${c.key}" data-copy="${c.copyOf || ''}" ${o.attrs || ''}>${esc(name)}${d.attack != null ? `<span class="atk">⚔${d.attack}</span>` : ''}${d.prevent != null ? `<span class="prv">⛨${d.prevent}</span>` : ''}${o.owner ? `<span class="owner">${esc(o.owner)}</span>` : ''}${extra}</span>`;
  }
  function dieHTML(v, o = {}) {
    const P = { 1: [5], 2: [3, 7], 3: [3, 5, 7], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] }[v] || [];
    let cells = '';
    for (let i = 1; i <= 9; i++) cells += P.includes(i) ? `<i style="grid-area:${Math.ceil(i / 3)}/${((i - 1) % 3) + 1}"></i>` : '';
    return `<div class="die ${o.small ? 'small' : ''} ${v === 1 ? 'one' : ''} ${o.click ? 'click' : ''}" ${o.attrs || ''} title="${v === 1 ? 'Etherium (wild)' : v}">${cells}</div>`;
  }

  // hover tooltip for mini cards
  document.addEventListener('mouseover', (e) => {
    const m = e.target.closest('.mini[data-key]');
    const tip = $('#cardTip');
    if (!m) { tip.classList.add('hidden'); return; }
    tip.innerHTML = cardHTML(m.dataset.key, { copyOf: m.dataset.copy || null });
    tip.classList.remove('hidden');
    const r = m.getBoundingClientRect();
    const x = Math.min(window.innerWidth - 185, Math.max(5, r.left));
    const y = r.top > 260 ? r.top - 250 : r.bottom + 8;
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  });

  // ------------------------------------------------------------------ game
  const PHASES = [['upkeep', 'Upkeep'], ['forge', 'Forge Roll'], ['reveal', 'Reveal'], ['attack', 'Attack'], ['end', 'End of round']];

  function renderGame() {
    const G = S.game;
    const me = G.players.find((p) => p.id === G.me.id);
    const pr = G.me.prompt;
    if ((pr ? pr.id : null) !== ui.promptId) resetUi(pr);
    document.documentElement.style.setProperty('--pc', me ? me.color : '#888');

    // top bar
    const host = S.lobby.hostId === S.lobby.meId;
    $('#topbar').innerHTML = `
      <span class="round">Round ${G.round}</span>
      <span class="phases">${PHASES.map(([k, n]) => `<span class="${phaseOn(G, me, k) ? 'on' : ''}">${n}</span>`).join('')}</span>
      <span class="chip">${G.direction === 1 ? 'Attacks go in seat order' : '⇄ Attacks reversed this round'}</span>
      <span class="chip">Fate Deck ${G.deckCount} · Discard ${G.discardCount}</span>
      ${G.turnSeconds ? `<span class="chip">⏱ ${fmtTime(G.turnSeconds)} per decision</span>` : ''}
      ${G.extraDamage ? '<span class="chip warn">+7 damage to everyone each Attack</span>' : ''}
      ${G.noLifeGain ? '<span class="chip warn">No life gain this round</span>' : ''}
      <span class="spacer"></span>
      <span class="chip">Room ${esc(S.lobby.code)}</span>
      <button id="rulesBtn">Rules</button>
      ${host ? '<button id="fixBtn">Fix table</button><button id="endRoomBtn" class="danger">End room</button>' : ''}
      ${me && me.alive && !G.over && !me.conceded ? '<button id="concedeBtn" class="danger">Concede</button>' : ''}`;
    $('#rulesBtn').onclick = showRules;
    if ($('#fixBtn')) $('#fixBtn').onclick = showFix;
    if ($('#endRoomBtn')) $('#endRoomBtn').onclick = showEndRoom;
    if ($('#concedeBtn')) $('#concedeBtn').onclick = () => { if (confirm('Concede this game? You will be eliminated at the next Attack phase.')) socket.emit('concede'); };

    // opponents in turn order after me
    const n = G.players.length;
    const mySeat = me ? me.seat : 0;
    const others = [];
    for (let k = 1; k < n; k++) others.push(G.players.find((p) => p.seat === (mySeat + k) % n));
    $('#opponents').innerHTML = others.map((p) => playerPanel(p, G, me)).join('');

    // mine
    $('#mine').innerHTML = me ? myPanel(me, G, pr) : '';
    $('#mine').style.setProperty('--pc', me ? me.color : '#888');

    // action
    renderAction(G, me, pr);
    bindHand(G, me, pr);
    renderSide(G);
    tickTimers();
  }

  // During Upkeep/Forge each player moves at their own pace: highlight your own stage.
  function phaseOn(G, me, k) {
    if ((G.phase === 'upkeep' || G.phase === 'forge') && me && me.alive && me.stage) return me.stage === k;
    return G.phase === k;
  }

  function resetUi(pr) {
    ui.promptId = pr ? pr.id : null;
    ui.sel = []; ui.empower = {}; ui.take = {}; ui.picks = [];
    ui.form = {};
    if (pr && pr.type === 'form') for (const f of pr.fields) ui.form[f.key] = f.kind === 'check' ? false : f.options[0].value;
  }

  function statusOf(p, G) {
    if (!p.alive) return '<span class="status">☠ eliminated</span>';
    if (G.over) return '';
    const t = p.deadline ? ' ' + timerHTML(p.deadline) : '';
    if (p.stage === 'upkeep') return `<span class="status waiting">upkeep…${t}</span>`;
    if (p.ready) return '<span class="status ready">✓ ready</span>';
    if (p.stage === 'forge' && p.forge) return p.forge.committed ? '<span class="status ready">✓ ready</span>' : `<span class="status waiting">forging…${t}</span>`;
    return p.waiting ? `<span class="status waiting">deciding…${t}</span>` : '';
  }
  function nameOf(G, id) { const p = G.players.find((x) => x.id === id); return p ? esc(p.name) : '?'; }

  function zones(p, G) {
    let h = '';
    const newUids = new Set(p.played.map((x) => x.uid));
    if (p.creations.length) h += `<div class="zone-label">Creations</div><div class="zone">${p.creations.map((c) => miniHTML(c, { isNew: newUids.has(c.uid) })).join('')}</div>`;
    const spells = p.played.filter((x) => BY_KEY[x.key].type === 'spell');
    if (spells.length) h += `<div class="zone-label">Spells this round</div><div class="zone">${spells.map((c) => miniHTML(c)).join('')}</div>`;
    return h;
  }

  function playerPanel(p, G, me) {
    const isTarget = me && me.target === p.id && me.alive;
    let dice = '';
    if ((G.phase === 'forge' || G.phase === 'upkeep') && p.forge && p.alive) dice = `<div class="dice">${p.forge.dice.map((v) => dieHTML(v, { small: true })).join('')}<span class="muted" style="font-size:11px">${p.forge.rerolls} re-roll${p.forge.rerolls === 1 ? '' : 's'} left</span></div>`;
    return `<div class="pp ${p.alive ? '' : 'dead'} ${isTarget ? 'target' : ''}" style="--pc:${p.color}">
      <div class="pp-head">
        <span class="pp-name" style="color:${p.color}">${esc(p.name)}</span>${isTarget ? '<span class="chip warn">your target</span>' : ''}
        <span class="lifebox"><span class="heart">♥</span><span class="life">${p.life}</span></span>
        <span class="pp-stat">${gem}${p.veil}</span>
        <span class="pp-stat">🂠 ${p.handCount}</span>
        ${statusOf(p, G)}
      </div>
      ${p.alive && p.target ? `<div class="arrow">attacks → <b style="color:${G.players.find((x) => x.id === p.target).color}">${p.target === me.id ? 'you' : nameOf(G, p.target)}</b>${p.diePenalty ? ' · rolls one fewer die next Forge Roll' : ''}</div>` : ''}
      ${dice}
      ${zones(p, G)}
    </div>`;
  }

  function myPanel(me, G, pr) {
    const tgt = me.target ? G.players.find((x) => x.id === me.target) : null;
    const attacker = G.players.find((x) => x.target === me.id && x.alive);
    const handInteractive = pr && ((pr.type === 'forge' && !pr.ready) || (pr.type === 'pickCards' && !pr.cardsData));
    const handCards = G.me.hand.map((c) => {
      let o = {};
      if (pr && pr.type === 'forge' && !pr.ready) {
        const idx = ui.sel.indexOf(c.uid);
        o = { cls: 'clickable' + (idx >= 0 ? ' sel' : ''), badge: idx >= 0 ? (ui.sel.length > 1 ? idx + 1 : '✓') : '', ok: forgeAffordable(c, me, pr) };
      } else if (pr && pr.type === 'pickCards' && !pr.cardsData) {
        const allowed = pr.cards.includes(c.uid);
        const sel = ui.picks.includes(c.uid);
        o = { cls: (allowed ? 'clickable' : 'dim') + (sel ? ' sel' : ''), badge: sel ? '✓' : '' };
      }
      o.attrs = `data-uid="${c.uid}"`;
      return cardHTML(c.key, o);
    }).join('');
    return `
      <div class="pp-head">
        <span class="pp-name" style="color:${me.color}">${esc(me.name)} (you)</span>
        <span class="lifebox"><span class="heart">♥</span><span class="life">${me.life}</span></span>
        <span class="pp-stat" title="Veilstones">${gem}<b>${me.veil}</b> Veilstones</span>
        <span class="pp-stat">Hand size ${me.handSize}</span>
        ${me.alive && tgt ? `<span class="arrow">You attack → <b style="color:${tgt.color}">${esc(tgt.name)}</b>${attacker ? ` · attacked by <b style="color:${attacker.color}">${esc(attacker.name)}</b>` : ''}</span>` : ''}
        ${me.diePenalty ? '<span class="chip warn">You roll one fewer die next Forge Roll</span>' : ''}
        ${statusOf(me, G)}
      </div>
      ${zones(me, G)}
      <div class="zone-label">Your hand${handInteractive ? ' — click cards to select' : ''}</div>
      <div class="hand" id="hand">${handCards || '<span class="muted">No cards in hand.</span>'}</div>`;
  }

  // ------------------------------------------------------------------ forge helpers
  function forgeCtx(me, pr) { return { dice: me.forge.dice, veil: me.veil, harp: pr.harp, jade: pr.jade, phil: pr.phil, lowLife: pr.lowLife }; }
  const affCache = new Map();
  function forgeAffordable(c, me, pr) {
    const k = JSON.stringify([c.key, me.forge.dice, me.veil, pr.harp, pr.jade, pr.phil, pr.lowLife]);
    if (!affCache.has(k)) { if (affCache.size > 500) affCache.clear(); affCache.set(k, solve(Object.assign({ selection: [c.key] }, forgeCtx(me, pr))).ok); }
    return affCache.get(k);
  }
  function handCard(uid) { return S.game.me.hand.find((c) => c.uid === uid); }

  function bindHand(G, me, pr) {
    const hand = $('#hand');
    if (!hand || !pr) return;
    hand.querySelectorAll('.card[data-uid]').forEach((el) => {
      el.onclick = () => {
        const uid = el.dataset.uid;
        if (pr.type === 'forge' && !pr.ready) {
          const i = ui.sel.indexOf(uid);
          if (i >= 0) ui.sel.splice(i, 1); else ui.sel.push(uid);
          renderGame();
        } else if (pr.type === 'pickCards' && !pr.cardsData && pr.cards.includes(uid)) {
          togglePick(uid, pr);
          renderGame();
        }
      };
    });
  }
  function togglePick(uid, pr) {
    const i = ui.picks.indexOf(uid);
    if (i >= 0) { ui.picks.splice(i, 1); return; }
    if (ui.picks.length >= pr.max) {
      if (pr.max === 1) ui.picks = [uid];
      else toast(`You can pick at most ${pr.max}.`);
      return;
    }
    ui.picks.push(uid);
  }

  // ------------------------------------------------------------------ action panel
  function send(answer) { socket.emit('answer', { promptId: ui.promptId, answer }); }

  function renderAction(G, me, pr) {
    const el = $('#actionPanel');
    if (G.over) {
      const w = G.winners.map((id) => nameOf(G, id));
      const host = S.lobby.hostId === S.lobby.meId;
      el.innerHTML = `<div class="winner"><div class="big">${w.length === 1 ? `🏆 ${w[0]} wins!` : `Tie: ${w.join(' & ')}`}</div>
        <p class="muted">${w.length > 1 ? 'The rulebook says tied players play another round — start a rematch to settle it.' : 'Good game!'}</p>
        ${host ? '<div class="btnrow" style="justify-content:center"><button class="primary" id="rematchBtn">Rematch (same players)</button><button id="newRoomBtn">New room (change settings)</button></div>' : '<p class="muted">The host can start a rematch.</p>'}</div>`;
      if ($('#rematchBtn')) $('#rematchBtn').onclick = () => socket.emit('start');
      if ($('#newRoomBtn')) $('#newRoomBtn').onclick = () => socket.emit('endRoom', { mode: 'new' });
      return;
    }
    if (G.phase === 'error') {
      el.innerHTML = '<h2>Something went wrong</h2><p class="sub">The rules engine hit an unexpected error (see the log). The host can start a rematch from the lobby, or use “Fix table”.</p>' + (S.lobby.hostId === S.lobby.meId ? '<button class="primary" id="rematchBtn">Start a new game</button>' : '');
      if ($('#rematchBtn')) $('#rematchBtn').onclick = () => socket.emit('start');
      return;
    }
    if (!pr) {
      const waiting = G.players.filter((p) => p.waiting).map((p) => esc(p.name));
      const msg = me && !me.alive ? 'You have been eliminated — you can keep watching the game.' : waiting.length ? `Waiting for ${waiting.join(', ')}…` : 'Resolving…';
      let extra = '';
      if (G.lastAttack && G.lastAttack.round === G.round && ['attack', 'end'].includes(G.phase)) extra = attackSummary(G);

      el.innerHTML = `<h2>${PHASES.find((x) => x[0] === G.phase) ? PHASES.find((x) => x[0] === G.phase)[1] : 'Game'}</h2><p class="sub">${msg}</p>${extra}`;
      return;
    }
    const head = `<h2>${esc(pr.title)} ${timerHTML(pr.deadline)}</h2>${pr.text ? `<p class="sub">${fmt(pr.text)}</p>` : ''}`;
    if (pr.ready) {
      const waiting = G.players.filter((p) => p.alive && p.id !== me.id && (p.waiting || p.stage === 'upkeep')).map((p) => esc(p.name));
      const what = pr.type === 'forge'
        ? (G.me.commit === 'pass' ? 'Craft nothing and take 4 Veilstones' : `Craft <b>${esc(G.me.commit || '')}</b>`)
        : 'Your choices are locked in';
      el.innerHTML = `<h2>${esc(pr.title)}</h2><div class="lockbox"><div>✓ Ready — ${what}.</div>
        <div class="muted">${waiting.length ? `Waiting for ${waiting.join(', ')}…` : 'Everyone is ready…'} You can change your mind until everyone is ready.</div>
        <div class="btnrow"><button id="unreadyBtn">Unready</button></div></div>`;
      $('#unreadyBtn').onclick = () => socket.emit('unready');
      return;
    }
    if (pr.type === 'forge') return renderForge(el, G, me, pr, head);
    if (pr.type === 'pickCards') return renderPickCards(el, G, me, pr, head);
    if (pr.type === 'choice') {
      el.innerHTML = head + `<div class="btnrow">${pr.options.map((o, i) => `<button data-i="${i}" ${o.disabled ? 'disabled' : ''}>${esc(o.label)}</button>`).join('')}</div>`;
      el.querySelectorAll('button[data-i]').forEach((b) => { b.onclick = () => send({ value: pr.options[+b.dataset.i].value }); });
      return;
    }
    if (pr.type === 'pickCreations') {
      el.innerHTML = head + `<div class="zone">${pr.candidates.map((c) => miniHTML(c, { cls: 'pick' + (ui.picks.includes(c.uid) ? ' sel' : ''), owner: c.ownerName, attrs: `data-pick="${c.uid}"` })).join('')}</div>
        <div class="btnrow"><button class="primary" id="okBtn" ${ui.picks.length < pr.min || ui.picks.length > pr.max ? 'disabled' : ''}>${ui.picks.length ? 'Confirm' : pr.min ? 'Confirm' : 'Skip'}</button><span class="muted">${pr.min === pr.max ? `Pick ${pr.max}.` : `Pick up to ${pr.max}.`}</span></div>`;
      el.querySelectorAll('[data-pick]').forEach((m) => {
        m.onclick = () => {
          const u = m.dataset.pick; const i = ui.picks.indexOf(u);
          if (i >= 0) ui.picks.splice(i, 1); else if (pr.max === 1) ui.picks = [u]; else if (ui.picks.length < pr.max) ui.picks.push(u);
          renderGame();
        };
      });
      $('#okBtn').onclick = () => send({ uids: ui.picks });
      return;
    }
    if (pr.type === 'form') return renderForm(el, G, me, pr, head);
    if (pr.type === 'thief') {
      const tot = Object.values(ui.take).reduce((a, b) => a + b, 0);
      el.innerHTML = head + pr.players.map((q) => `<div class="formrow"><span style="flex:1">${esc(q.name)} <span class="muted">(has ${q.veil})</span></span>
        <span class="stepper"><button data-q="${q.id}" data-d="-1">−</button><b>${ui.take[q.id] || 0}</b><button data-q="${q.id}" data-d="1">+</button></span></div>`).join('') +
        `<div class="btnrow"><button class="primary" id="okBtn">Take ${tot} ${gem}</button><span class="muted">Up to 4 in total.</span></div>`;
      el.querySelectorAll('[data-q]').forEach((b) => {
        b.onclick = () => {
          const q = pr.players.find((x) => x.id === b.dataset.q);
          const cur = ui.take[q.id] || 0; const nv = cur + +b.dataset.d;
          if (nv < 0 || nv > q.veil || tot + +b.dataset.d > 4) return;
          ui.take[q.id] = nv; renderGame();
        };
      });
      $('#okBtn').onclick = () => send({ take: ui.take });
      return;
    }
    el.innerHTML = head + '<p>Unknown prompt.</p>';
  }

  function attackSummary(G) {
    return `<div class="plan">${G.lastAttack.results.map((r) => `<div><b style="color:${G.players.find((p) => p.id === r.id).color}">${esc(r.name)}</b>: ${r.incoming} incoming${r.prevented ? `, ${r.prevented} prevented` : ''}, ${r.taken} taken${r.gain ? `, +${r.gain} life` : ''} → <b>${r.after}</b> life${r.heart ? ' (Heart of the Forge)' : ''}</div>`).join('')}</div>`;
  }

  function renderPickCards(el, G, me, pr, head) {
    if (pr.cardsData) { // cards not in hand (Winds of Fate)
      el.innerHTML = head + `<div class="hand">${pr.cardsData.map((c) => cardHTML(c.key, { cls: 'clickable' + (ui.picks.includes(c.uid) ? ' sel' : ''), attrs: `data-wc="${c.uid}"` })).join('')}</div>
        <div class="btnrow"><button class="primary" id="okBtn" ${ui.picks.length !== 1 ? 'disabled' : ''}>Play this one</button></div>`;
      el.querySelectorAll('[data-wc]').forEach((c) => { c.onclick = () => { ui.picks = [c.dataset.wc]; renderGame(); }; });
      $('#okBtn').onclick = () => send({ uids: ui.picks });
      return;
    }
    const n = ui.picks.length;
    const discarding = pr.title.startsWith('Upkeep') || pr.title.startsWith('First round');
    const label = discarding ? (n ? `Discard ${plural(n, 'card')}` : 'Keep my hand') : (n ? `Play ${plural(n, 'card')}` : 'Play nothing');
    el.innerHTML = head + `<p class="sub">Click cards in your hand below${pr.cards.length < G.me.hand.length ? ' (only the highlighted ones can be picked)' : ''}.</p>
      <div class="btnrow"><button class="primary" id="okBtn" ${n < (pr.min || 0) ? 'disabled' : ''}>${label}</button></div>`;
    $('#okBtn').onclick = () => send({ uids: ui.picks });
  }

  function renderForge(el, G, me, pr, head) {
    const f = me.forge;
    const ctx = forgeCtx(me, pr);
    const sel = ui.sel.filter((u) => handCard(u));
    ui.sel = sel;
    const keys = sel.map((u) => handCard(u).key);
    const emp = sel.map((u) => ui.empower[u] || 0);
    // keep the server told what's selected, so the turn timer can craft it if time runs out
    const draftKey = ui.promptId + ':' + JSON.stringify([sel, emp]);
    if (ui.lastDraft !== draftKey) { ui.lastDraft = draftKey; socket.emit('forgeDraft', { cards: sel, empower: emp }); }
    const res = sel.length ? solve(Object.assign({ selection: keys, empower: emp }, ctx)) : null;
    const plan = res && res.ok ? res.plan : null;

    const dieLabel = (i) => {
      if (!plan) return '';
      const d = plan.dice[i];
      const bits = [];
      if (d.phil) bits.push('Philosopher’s Stone');
      else if (d.final !== d.orig) bits.push(`shift → ${d.final}${d.jade ? ' (Jade Clover)' : ''}${d.cost ? ` (${plural(d.cost, 'Veilstone')})` : ''}`);
      if (d.role === 'cost') bits.push(`<span class="cost-l">${COST_LABEL[d.comp]} for ${esc(BY_KEY[keys[d.sel]].name)}</span>`);
      else if (d.role === 'veilstone') bits.push('→ Veilstone');
      else bits.push('<span class="muted">unused</span>');
      return bits.join('<br>');
    };
    const diceHtml = f.dice.map((v, i) => `<div class="dicewrap">${dieHTML(v, { click: f.rerolls > 0, attrs: `data-die="${i}"` })}<div class="lbl">${dieLabel(i)}</div></div>`).join('');

    const abil = [];
    if (pr.jade) abil.push('Jade Clover: one free shift of 1–2');
    if (pr.harp) abil.push('Veil Harp: each Veilstone shifts 1–2');
    if (pr.phil) abil.push('Philosopher’s Stone: set one die, or +1 Veilstone');
    if (pr.lowLife) abil.push('Apocalypse Titan costs only a Veilstone (you’re at 5 or less life)');

    let planHtml = '';
    if (!sel.length) planHtml = '<div class="plan"><span class="muted">Click a card in your hand to see if you can craft it. The game works out the best way to use your dice and Veilstones automatically.</span></div>';
    else if (!plan) planHtml = `<div class="plan bad">${esc(res.error)}</div>`;
    else {
      const parts = [];
      if (plan.generated) parts.push(`+${plan.generated} from dice`);
      if (plan.philGain) parts.push(`+${plan.philGain} Philosopher’s Stone`);
      if (plan.shiftCost) parts.push(`−${plan.shiftCost} shifting`);
      if (plan.vCost) parts.push(`−${plan.vCost} card cost`);
      if (plan.empowerTotal) parts.push(`−${plan.empowerTotal} empowering`);
      const free = plan.free.map((i) => BY_KEY[keys[i]].name);
      planHtml = `<div class="plan"><div>✅ You can craft <b>${keys.map((k) => esc(BY_KEY[k].name)).join(' + ')}</b>${free.length ? ` (${free.map(esc).join(', ')} free via Dimension Door)` : ''}.</div>
        <div>Veilstones: ${me.veil} → <b>${plan.net}</b>${parts.length ? ` <span class="muted">(${parts.join(', ')})</span>` : ''}</div></div>`;
    }
    const empRows = sel.filter((u) => SPELL_EMPOWER[handCard(u).key]).map((u) => {
      const k = handCard(u).key; const rule = SPELL_EMPOWER[k]; const step = rule.even ? 2 : 1;
      const desc = { fireball: '+2 attack each, max 4', earthquake: '+2 attack each, max 4', drain_life: '+1 life each, no limit; +1 attack each up to +4', elemental_storm: '+5 attack per 2, max 4' }[k];
      return `<div class="formrow"><span style="flex:1">Empower <b>${BY_KEY[k].name}</b> with extra Veilstones <span class="muted">(${desc})</span></span>
        <span class="stepper"><button data-emp="${u}" data-d="${-step}">−</button><b>${ui.empower[u] || 0}</b>${gem}<button data-emp="${u}" data-d="${step}">+</button></span></div>`;
    }).join('');
    const multi = keys.some((k) => PLAY_ANOTHER.has(k) || k === 'dimension_door')
      ? '<p class="sub">You picked a card that lets you play more — select the extra card(s) too. Dimension Door makes up to two non-Godstone cards free.</p>' : '';

    el.innerHTML = head + `
      <div class="btnrow"><b>Your dice</b><span class="muted">${f.rerolls} re-roll${f.rerolls === 1 ? '' : 's'} left — click a die to re-roll it. 1 = Etherium (wild), never worth re-rolling.</span></div>
      <div class="dice" style="padding-bottom:6px">${diceHtml}</div>
      ${abil.length ? `<p class="sub">${abil.join(' · ')}</p>` : ''}
      ${planHtml}${empRows}${multi}
      <div class="btnrow">
        <button class="primary" id="craftBtn" ${plan ? '' : 'disabled'}>Craft${sel.length > 1 ? ' these cards' : ''}</button>
        <button id="passBtn">Craft nothing — take 4 ${gem}</button>
      </div>`;
    el.querySelectorAll('[data-die]').forEach((d) => {
      d.onclick = () => {
        if (f.rerolls <= 0) return toast('No re-rolls left.');
        const v = f.dice[+d.dataset.die];
        if (v === 1 && !confirm('That 1 is Etherium — it can already be any number. Re-roll it anyway?')) return;
        socket.emit('forgeAction', { type: 'reroll', index: +d.dataset.die });
      };
    });
    el.querySelectorAll('[data-emp]').forEach((b) => {
      b.onclick = () => {
        const u = b.dataset.emp; const rule = SPELL_EMPOWER[handCard(u).key];
        let v = Math.max(0, (ui.empower[u] || 0) + +b.dataset.d);
        if (rule.max != null) v = Math.min(rule.max, v);
        ui.empower[u] = v; renderGame();
      };
    });
    $('#craftBtn').onclick = () => send({ cards: sel, empower: emp });
    $('#passBtn').onclick = () => { if (!sel.length || confirm('Craft nothing this round and take 4 Veilstones?')) send({ pass: true }); };
  }

  function renderForm(el, G, me, pr, head) {
    let cost = 0;
    for (const f of pr.fields) if (f.kind === 'check' && ui.form[f.key]) cost += f.cost || 0;
    const rows = pr.fields.map((f) => {
      if (f.kind === 'check') return `<label class="formrow"><input type="checkbox" data-f="${f.key}" ${ui.form[f.key] ? 'checked' : ''}><span style="flex:1">${esc(f.label)}</span>${f.cost ? `<span>${f.cost}${gem}</span>` : ''}</label>`;
      return `<div class="formrow"><span style="flex:1">${esc(f.label)}</span><select data-f="${f.key}">${f.options.map((o) => `<option value="${esc(o.value)}" ${ui.form[f.key] === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></div>`;
    }).join('');
    let info = '';
    if (pr.info) {
      const I = pr.info;
      let air = 0, gen = I.basePrevent, life = 0;
      for (const f of pr.fields) if (f.kind === 'check' && ui.form[f.key]) { if (f.airship) air += f.prevent; else if (f.prevent) gen += f.prevent; if (f.life) life += f.life; }
      const pre = Math.max(0, I.creationDmg - air) + I.spellDmg;
      const taken = Math.max(0, pre - gen) + I.unpreventable;
      const gain = I.noLifeGain ? 0 : I.gains + life;
      let after = Math.min(G.maxLife || 30, I.life - taken + gain);
      let heart = false;
      if (after < 1 && I.hasHeart) { after = 1; heart = true; }
      info = `<div class="incoming"><b>Incoming:</b> ${I.lines.length ? '<br>' + I.lines.map(esc).join('<br>') : ' nothing'}
        <br><span class="muted">Your prevention: ${I.basePrevent} base${gen > I.basePrevent ? ` + ${gen - I.basePrevent} chosen` : ''}${air ? ` (+${air} Airship vs. Creations)` : ''}. Life gain: ${I.noLifeGain ? 'blocked this round' : I.gains + life}.</span></div>
        <div class="preview">If you confirm: take <b>${taken}</b>${gain ? `, gain <b>${gain}</b>` : ''} → <b>${after}</b> life${heart ? ' (Heart of the Forge is sacrificed)' : after < 1 ? ' — <b style="color:var(--red)">you would be eliminated</b>' : ''} <span class="muted">(assuming opponents don’t change anything — all choices resolve at once)</span></div>`;
    }
    el.innerHTML = head + info + rows + `<div class="btnrow"><button class="primary" id="okBtn" ${cost > me.veil ? 'disabled' : ''}>Confirm${cost ? ` (pay ${cost} ${gem})` : ''}</button>${cost > me.veil ? `<span class="muted">You only have ${me.veil} Veilstones.</span>` : ''}</div>`;
    el.querySelectorAll('[data-f]').forEach((inp) => {
      inp.onchange = () => { ui.form[inp.dataset.f] = inp.type === 'checkbox' ? inp.checked : inp.value; renderGame(); };
    });
    $('#okBtn').onclick = () => send({ values: ui.form });
  }

  // ------------------------------------------------------------------ side panel (game log)

  function renderSide(G) {
    const box = $('#logBox');
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    const html = G.log.map((l) => `<div class="logline ${/^— Round/.test(l.text) ? 'round' : ''}">${esc(l.text)}</div>`).join('');
    if (box.dataset.h !== String(html.length) + G.log.length) {
      box.innerHTML = html; box.dataset.h = String(html.length) + G.log.length;
      if (atBottom || ui.logLen === 0) box.scrollTop = box.scrollHeight;
      ui.logLen = G.log.length;
    }
  }

  // ------------------------------------------------------------------ modals
  function modal(html) {
    $('#modalBody').innerHTML = html + '<div class="btnrow" style="margin-top:14px"><button id="closeModal">Close</button></div>';
    $('#modal').classList.remove('hidden');
    $('#closeModal').onclick = () => $('#modal').classList.add('hidden');
  }
  $('#modal').addEventListener('click', (e) => { if (e.target.id === 'modal') $('#modal').classList.add('hidden'); });

  function showRules() {
    modal(`<h2>Quick rules</h2>
      <p>Everyone acts at the same time in each phase. You attack the next player in seat order (shown as “attacks →”). Last one standing wins. Life can’t go above ${S.game ? S.game.maxLife : 30}.</p>
      <p><b>1. Upkeep</b> — draw up to your hand size (4, +1 for each Volcanic Sphinx / Mythril Armor), then discard up to 2 cards and draw back up. First round only: before that, you may throw back any cards with a Godstone or Veilstone cost for replacements. “Each Upkeep” effects happen. As soon as you finish your Upkeep you go straight to your Forge Roll.</p>
      <p><b>2. Forge Roll</b> — roll 4 dice; you may re-roll twice (one die twice, or two dice once). Pick the card(s) to craft — the game finds the best way to pay automatically, including Veilstone shifts. Or craft nothing and take 4 ${gem}. You can Unready to change your mind until everyone is ready. Spell empowering: Fireball, Earthquake and Elemental Storm take at most 4 extra ${gem}; Drain Life takes any amount (life keeps growing, the attack bonus stops at +4).</p>
      <p><b>3. Reveal</b> — everyone’s cards flip over; Reveal effects (👁) happen. Leftover dice give Veilstones.</p>
      <p><b>4. Attack</b> — first choose attack options (Imp, Weal or Woe, Divine Wrath, Lightning Sword), then see the damage coming at you and choose empowers/sacrifices to defend. Everything resolves at once. After the first elimination, everyone takes 7 extra unpreventable damage every Attack phase; the player who was targeting an eliminated player gets 3 ${gem}.</p>
      <p><b>End of round</b> — destroy effects (all optional), then Spellbind, then Spells are discarded.</p>
      <h3>Paying costs</h3>
      <table>
        <tr><td>${costChip(2)} ${costChip(3)} ${costChip(4)} ${costChip(5)}</td><td>Fire, Air, Water, Earth — a die showing the number, or dice adding up to exactly it.</td></tr>
        <tr><td>${costChip('9+')} ${costChip('10+')} ${costChip('11+')}</td><td>Feywood, Bloodstone, Mythril — two or more dice adding up to at least that.</td></tr>
        <tr><td>${costChip('even2')} ${costChip('odd2')}</td><td>Light / Shadow — two even / two odd dice.</td></tr>
        <tr><td>${costChip('run3')}</td><td>Crystal — three dice in a row (e.g. 3 4 5).</td></tr>
        <tr><td>${costChip('kind4')}</td><td>Godstone — four dice showing the same number.</td></tr>
        <tr><td>${costChip('V')}</td><td>Pay one Veilstone.</td></tr>
        <tr><td>${dieHTML(1, { small: true })}</td><td>A 1 is Etherium: it counts as any number 2–6 (and as a 6 for sums and Veilstones).</td></tr>
        <tr><td>${dieHTML(6, { small: true })}</td><td>Leftover 6s, leftover dice adding to exactly 6, and leftover 1s each give a Veilstone.</td></tr>
        <tr><td>${gem}</td><td>Veilstones: shift a die up/down 1 (not to 1, not above 6), pay ${gem} costs, or empower cards.</td></tr>
      </table>
      <p class="muted">House rulings used: destroy effects are optional; the 7 endgame damage can’t be prevented; the Veilstone supply is unlimited; Ruination destroys two Creations; Crystal Barrier prevents 15.</p>`);
  }

  function showEndRoom() {
    modal(`<h2>End room</h2><p>This ends the current game for everyone.</p>
      <div class="btnrow"><button class="primary" id="erNew">Start a new room with everyone</button><button class="danger" id="erClose">Close the room for everyone</button></div>
      <p class="muted">“New room” moves all players into a fresh lobby with a new code, where you can change settings like starting life and start again.</p>`);
    $('#erNew').onclick = () => { socket.emit('endRoom', { mode: 'new' }); $('#modal').classList.add('hidden'); };
    $('#erClose').onclick = () => { if (confirm('Close the room? Everyone returns to the title screen.')) { socket.emit('endRoom', { mode: 'close' }); $('#modal').classList.add('hidden'); } };
  }

  function showFix() {
    const G = S.game;
    modal(`<h2>Fix table</h2><p class="muted">Host only. Use this if something needs correcting — every change is written to the game log.</p>` +
      G.players.map((p) => `<div class="formrow"><span style="flex:1;color:${p.color}">${esc(p.name)}</span>
        Life <input type="number" id="fl_${p.id}" value="${p.life}" style="width:70px">
        ${gem} <input type="number" id="fv_${p.id}" value="${p.veil}" min="0" style="width:70px">
        <button data-fix="${p.id}">Apply</button>
        ${p.alive && !p.conceded && S.lobby.members.some((m) => m.id === p.id && !m.connected) ? `<button class="danger" data-fc="${p.id}" title="Use if this player left for good">Concede for them</button>` : ''}</div>`).join(''));
    document.querySelectorAll('[data-fc]').forEach((b) => {
      b.onclick = () => { if (confirm('Concede for this disconnected player? Their choices become automatic and they are eliminated at the next Attack phase.')) { socket.emit('forceConcede', { playerId: b.dataset.fc }); $('#modal').classList.add('hidden'); } };
    });
    document.querySelectorAll('[data-fix]').forEach((b) => {
      b.onclick = () => { const id = b.dataset.fix; socket.emit('adjust', { playerId: id, life: $('#fl_' + id).value, veil: $('#fv_' + id).value }); toast('Applied.', true); };
    });
  }

  render();
})();
