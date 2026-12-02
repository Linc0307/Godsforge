// Rules engine. One Game instance runs one match from setup to the winner.
// The flow is written as an async loop; whenever a player has to decide something the engine `await`s a prompt,
// which the browser answers over the socket. Everything is validated here, so clients can't cheat or desync.
'use strict';
const { BY_KEY, CARDS, PLAY_ANOTHER, SPELL_EMPOWER, hasGodstone } = require('../public/shared/cards.js');
const { solve } = require('../public/shared/solver.js');

const COLORS = ['#e8604c', '#4c8fe8', '#5bbf6a', '#e8c14c'];
const START_LIFE = { 2: 30, 3: 25, 4: 20 };
const MAX_LIFE = 30;

// Attack-phase abilities of Creations
const PREVENT_EMPOWER = { // key: [Veilstones to pay, prevention gained]
  emerald_treant: [1, 2], jade_clover: [1, 2], pyrite_golem: [1, 2], lightning_sword: [1, 2], oakenshield: [2, 4],
  wall_of_stone: [1, 2], celestine_shield: [1, 2], mythril_armor: [1, 2], airship: [2, 7],
};
const SAC_PREVENT = { malachite_manticore: 5, metallic_dragon: 6, apocalypse_titan: 7, wall_of_stone: 10 };
// Creations that "can prevent damage" (Topaz Basilisk's target restriction): any blue shield on the card.
const CAN_PREVENT = new Set(['oakenshield', 'wall_of_stone', 'celestine_shield', 'mythril_armor', 'sapphire_drake',
  ...Object.keys(PREVENT_EMPOWER), ...Object.keys(SAC_PREVENT)]);

const eff = (c) => c.copyOf || c.key;
const def = (c) => BY_KEY[eff(c)];
const cname = (c) => (c.copyOf ? `Doppelganger (as ${BY_KEY[c.copyOf].name})` : BY_KEY[c.key].name);
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const V = (n) => plural(n, 'Veilstone');

class Game {
  constructor(seats, hooks = {}, rng = Math.random, opts = {}) {
    this.rng = rng;
    this.onUpdate = hooks.onUpdate || (() => {});
    const order = seats.slice();
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const custom = Number.isInteger(opts.startLife) && opts.startLife > 0;
    this.startLife = custom ? opts.startLife : START_LIFE[order.length];
    this.maxLife = Math.max(MAX_LIFE, this.startLife); // life cap is 30, or the starting life if that's higher
    // Turn timer: seconds per decision, or null for no timer. When it runs out the game picks for the player.
    this.turnSeconds = Number.isFinite(opts.turnSeconds) && opts.turnSeconds > 0 ? opts.turnSeconds : null;
    this.stopped = false;
    this.players = order.map((s, i) => ({
      id: s.id, name: s.name, seat: i, color: COLORS[i], alive: true, life: this.startLife, veil: 0,
      hand: [], creations: [], diePenalty: 0, conceded: false, diedRound: null, stage: null,
    }));
    this.round = 0;
    this.phase = 'setup';
    this.logLines = [];
    this.pending = new Map(); // playerId -> { prompt, validate, resolve }
    this.promptSeq = 0;
    this.uidSeq = 0;
    this.deck = [];
    this.discard = [];
    this.firstElimRound = null;
    this.over = false;
    this.winners = [];
    this.lastAttack = null;
    this.R = this.freshRound();
  }

  freshRound() {
    return { forge: {}, commits: {}, played: {}, spells: {}, revealed: false, direction: 1, noLifeGain: false, allOpp: new Set(), playedSpell: new Set() };
  }

  // ------------------------------------------------------------------ helpers
  log(text) { this.logLines.push({ round: this.round, text }); if (this.logLines.length > 400) this.logLines.shift(); }
  update() { try { this.onUpdate(); } catch (e) { console.error(e); } }
  p(id) { return this.players.find((x) => x.id === id); }
  alive() { return this.players.filter((p) => p.alive); }
  roll() { return 1 + Math.floor(this.rng() * 6); }
  shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  count(p, key) { return p.creations.filter((c) => eff(c) === key).length; }
  handSize(p) { return 4 + this.count(p, 'volcanic_sphinx') + this.count(p, 'mythril_armor'); }
  byLowestLife(list) { return list.slice().sort((a, b) => a.life - b.life || a.seat - b.seat); }
  nextAlive(p, dir) {
    const n = this.players.length;
    for (let k = 1; k < n; k++) {
      const q = this.players[(((p.seat + dir * k) % n) + n) % n];
      if (q.alive && q !== p) return q;
    }
    return null;
  }
  target(p) { return this.nextAlive(p, this.R.direction); }
  targeter(p) { return this.nextAlive(p, -this.R.direction); }
  extraDamageActive() { return this.firstElimRound !== null && this.round > this.firstElimRound; }

  draw(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      if (!this.deck.length) {
        if (!this.discard.length) break;
        this.deck = this.shuffle(this.discard.splice(0));
        this.log('The Fate Deck ran out — the discard pile was shuffled into a new Fate Deck.');
      }
      out.push(this.deck.pop());
    }
    return out;
  }
  toDiscard(card) { card.copyOf = null; card.playedRound = null; this.discard.push(card); }
  removeCreation(card) {
    for (const p of this.players) {
      const i = p.creations.indexOf(card);
      if (i >= 0) { p.creations.splice(i, 1); return p; }
    }
    return null;
  }
  findCreation(uid) {
    for (const p of this.players) for (const c of p.creations) if (c.uid === uid) return { owner: p, card: c };
    return null;
  }
  destroyable(card, controller) {
    if (eff(card) === 'crystal_phoenix') return false;
    if (controller.creations.some((o) => o !== card && eff(o) === 'oakenshield')) return false;
    return true;
  }
  gainLife(p, n, why) {
    if (n <= 0) return;
    if (this.R.noLifeGain) { this.log(`${p.name} cannot gain life this round (Shadow Gorgon) — ${why} gives nothing.`); return; }
    const before = p.life;
    p.life = Math.min(this.maxLife, p.life + n);
    this.log(`${p.name} gains ${p.life - before} life (${why}).`);
  }
  gainVeil(p, n, why) { if (n > 0) { p.veil += n; this.log(`${p.name} gains ${V(n)} (${why}).`); } }

  // ------------------------------------------------------------------ prompts
  ask(p, prompt, validate) {
    if (!p.alive && !prompt.allowDead) return Promise.resolve(prompt.default);
    if (p.conceded) return Promise.resolve(prompt.default);
    prompt.id = ++this.promptSeq;
    return new Promise((resolve) => {
      const pe = { prompt, validate, resolve };
      this.pending.set(p.id, pe);
      this.armTimer(p.id, pe);
      this.update();
    });
  }

  // ---- turn timer
  armTimer(pid, pe, ms) {
    if (!this.turnSeconds || this.stopped) return;
    if (ms == null) ms = this.turnSeconds * 1000;
    clearTimeout(pe.timer);
    pe.deadline = Date.now() + ms;
    pe.timer = setTimeout(() => this.timeUp(pid, pe), ms);
  }
  timeUp(pid, pe) {
    if (this.stopped || this.over || this.pending.get(pid) !== pe || (pe.gate && pe.ready)) return;
    const p = this.p(pid);
    const pr = pe.prompt;
    let value = pr.default; let what = 'the default was chosen';
    if (pr.type === 'pickCards') what = pr.cardsData ? `playing ${BY_KEY[pr.cardsData.find((c) => c.uid === value[0]).key].name}` : (value.length ? 'the default was chosen' : 'no cards chosen');
    else if (pr.type === 'form') what = pr.info ? 'no empowers or sacrifices' : 'default attack choices';
    else if (pr.type === 'pickCreations') what = value.length ? `picked ${pr.candidates.find((c) => c.uid === value[0]) ? BY_KEY[pr.candidates.find((c) => c.uid === value[0]).copyOf || pr.candidates.find((c) => c.uid === value[0]).key].name : 'the first option'}` : 'skipped';
    else if (pr.type === 'choice') { const o = pr.options.find((x) => x.value === value); what = o ? `chose "${o.label}"` : what; }
    else if (pr.type === 'thief') what = 'took nothing';
    if (pr.type === 'forge') {
      what = 'taking 4 Veilstones';
      if (pe.draft) {
        let r = null;
        try { r = pe.validate(pe.draft); } catch (e) { r = null; }
        if (r && !r.error && r.value && !r.value.pass) { value = r.value; what = 'crafting their selected ' + value.cards.map((c) => BY_KEY[c.key].name).join(' + '); }
      }
    }
    this.log(`⏱ ${p.name} ran out of time on "${pe.prompt.title}" — ${what}.`);
    if (pe.gate) {
      pe.ready = true; pe.value = value;
      if (pe.onReady) pe.onReady(true);
      this.gateSubmit(pe.gate, pid, value);
    } else {
      this.pending.delete(pid);
      pe.resolve(value);
    }
    this.update();
  }
  // The client keeps the server told what's selected in the Forge Roll, so time running out can craft it.
  forgeDraft(playerId, draft) {
    const pe = this.pending.get(playerId);
    if (!pe || pe.prompt.type !== 'forge' || pe.ready) return;
    const cards = Array.isArray(draft && draft.cards) ? draft.cards.slice(0, 12).map(String) : [];
    const empower = Array.isArray(draft && draft.empower) ? draft.empower.slice(0, 12).map((x) => x | 0) : [];
    pe.draft = cards.length ? { cards, empower } : null;
  }
  stop() {
    this.stopped = true;
    for (const pe of this.pending.values()) clearTimeout(pe.timer);
  }
  answer(playerId, promptId, ans) {
    const pe = this.pending.get(playerId);
    if (!pe || pe.prompt.id !== promptId) return 'That choice is no longer needed.';
    if (pe.gate && pe.ready) return 'You are already ready — click Unready to change your choice.';
    let r;
    try { r = pe.validate ? pe.validate(ans) : { value: ans }; } catch (e) { console.error(e); r = { error: 'Invalid answer.' }; }
    if (!r || r.error) return (r && r.error) || 'Invalid answer.';
    if (pe.gate) {
      pe.ready = true; pe.value = r.value;
      if (pe.onReady) pe.onReady(true);
      this.gateSubmit(pe.gate, playerId, r.value);
      this.update();
      return null;
    }
    clearTimeout(pe.timer);
    this.pending.delete(playerId);
    pe.resolve(r.value);
    this.update();
    return null;
  }

  // A gate collects one answer from each member. Members can take their answer back ("Unready")
  // until the last member is ready; then everyone's answers are released together.
  makeGate(players) {
    const g = { members: new Set(players.map((p) => p.id)), answers: new Map(), done: false };
    g.promise = new Promise((r) => { g.release = r; });
    if (!g.members.size) { g.done = true; g.release(g.answers); }
    return g;
  }
  gateAsk(g, p, prompt, validate, onReady) {
    if (p.conceded || !p.alive) { this.gateSubmit(g, p.id, prompt.default); return g.promise.then((m) => m.get(p.id)); }
    prompt.id = ++this.promptSeq;
    const pe = { prompt, validate, gate: g, ready: false, value: undefined, onReady };
    this.pending.set(p.id, pe);
    this.armTimer(p.id, pe);
    this.update();
    return g.promise.then((m) => m.get(p.id));
  }
  gateSubmit(g, pid, value) {
    if (g.done) return;
    g.answers.set(pid, value);
    if (g.answers.size >= g.members.size) {
      g.done = true;
      for (const id of g.members) { const pe = this.pending.get(id); if (pe && pe.gate === g) { clearTimeout(pe.timer); this.pending.delete(id); } }
      g.release(g.answers);
    }
  }
  unready(playerId) {
    const pe = this.pending.get(playerId);
    if (!pe || !pe.gate || !pe.ready || pe.gate.done) return 'Nothing to unready.';
    if (this.p(playerId).conceded) return 'You have conceded.';
    pe.ready = false; pe.value = undefined;
    pe.gate.answers.delete(playerId);
    if (pe.onReady) pe.onReady(false);
    // Unreadying keeps your remaining time, but always leaves at least 15 seconds to choose again.
    if (this.turnSeconds) {
      const floor = Math.min(15000, this.turnSeconds * 1000);
      this.armTimer(playerId, pe, Math.max(floor, (pe.deadline || 0) - Date.now()));
    }
    this.update();
    return null;
  }
  askChoice(p, title, text, options, def) {
    return this.ask(p, { type: 'choice', title, text, options, default: def }, (a) => {
      const v = a && a.value;
      return options.some((o) => o.value === v && !o.disabled) ? { value: v } : { error: 'Pick one of the options.' };
    });
  }
  askCreations(p, title, text, candidates, max, min = 0) {
    const cands = candidates.map(({ card, owner }) => ({ uid: card.uid, key: card.key, copyOf: card.copyOf || null, owner: owner.id, ownerName: owner.name }));
    return this.ask(p, { type: 'pickCreations', title, text, candidates: cands, min, max, default: cands.slice(0, min).map((c) => c.uid) }, (a) => {
      const uids = Array.isArray(a && a.uids) ? a.uids : [];
      if (new Set(uids).size !== uids.length) return { error: 'Pick each Creation only once.' };
      if (uids.length > max || uids.length < min) return { error: max === min ? `Pick ${max}.` : `Pick up to ${max}.` };
      if (!uids.every((u) => cands.some((c) => c.uid === u))) return { error: 'That Creation is not a valid choice.' };
      return { value: uids };
    });
  }
  askForm(p, title, text, fields, info, gate) {
    const dflt = {};
    for (const f of fields) dflt[f.key] = f.kind === 'check' ? false : f.options[0].value;
    const askFn = gate ? (pr, v) => this.gateAsk(gate, p, pr, v) : (pr, v) => this.ask(p, pr, v);
    return askFn({ type: 'form', title, text, fields, info, default: dflt }, (a) => {
      const vals = (a && a.values) || {};
      const out = {}; let cost = 0;
      for (const f of fields) {
        if (f.kind === 'check') { out[f.key] = !!vals[f.key]; if (out[f.key]) cost += f.cost || 0; }
        else {
          const o = f.options.find((x) => x.value === vals[f.key]) || f.options[0];
          out[f.key] = o.value; cost += o.cost || 0;
        }
      }
      if (cost > p.veil) return { error: `That costs ${V(cost)} but you only have ${p.veil}.` };
      return { value: out };
    });
  }

  // ------------------------------------------------------------------ main loop
  start() {
    this.run().catch((err) => {
      console.error(err);
      this.log('⚠ Rules engine error: ' + err.message + ' — the host can use "Fix table" to adjust and start a rematch.');
      this.phase = 'error';
      this.update();
    });
  }

  async run() {
    // Setup
    for (const c of CARDS) for (let i = 0; i < c.count; i++) this.deck.push({ uid: 'c' + ++this.uidSeq, key: c.key, copyOf: null, playedRound: null });
    this.shuffle(this.deck);
    for (const p of this.players) p.hand = this.draw(4);
    this.log(`New game: ${this.players.map((p) => p.name).join(' → ')} (each attacks the next player in this order; last attacks first). Everyone starts at ${this.players[0].life} life.`);
    this.round = 1;
    while (!this.over) {
      this.R = this.freshRound();
      this.log(`— Round ${this.round} —`);
      await this.upkeepAndForge();
      await this.revealPhase();
      await this.attackPhase();
      if (this.over) break;
      await this.endOfRound();
      this.round++;
    }
    this.phase = 'gameover';
    this.pending.clear();
    this.update();
  }

  // ------------------------------------------------------------------ Phases 1 & 2: Upkeep, then Forge Roll
  // Each player goes through their own Upkeep and straight on to their Forge Roll, so nobody waits for
  // someone else's Upkeep. Only the final "what do I craft" choice waits for everyone (and can be un-readied).
  async upkeepAndForge() {
    this.phase = 'upkeep';
    const alive = this.alive();
    const forgeGate = this.makeGate(alive);
    await Promise.all(alive.map(async (p) => {
      p.stage = 'upkeep';
      await this.playerUpkeep(p);
      p.stage = 'forge';
      if (this.players.every((q) => !q.alive || q.stage === 'forge')) this.phase = 'forge';
      await this.playerForge(p, forgeGate);
    }));
    this.phase = 'forge';
    for (const p of alive) p.stage = null;
  }

  refill(p) {
    const need = this.handSize(p) - p.hand.length;
    if (need > 0) p.hand.push(...this.draw(need));
  }

  async discardPrompt(p, title, text, eligible, max) {
    const uids = await this.ask(p, { type: 'pickCards', title, text, max, cards: eligible.map((c) => c.uid), default: [] }, (a) => {
      const u = Array.isArray(a && a.uids) ? a.uids : [];
      if (new Set(u).size !== u.length || !u.every((x) => eligible.some((c) => c.uid === x) && p.hand.some((c) => c.uid === x))) return { error: 'Invalid cards.' };
      if (u.length > max) return { error: `You can discard at most ${max}.` };
      return { value: u };
    });
    for (const uid of uids) {
      const i = p.hand.findIndex((c) => c.uid === uid);
      if (i >= 0) this.toDiscard(p.hand.splice(i, 1)[0]);
    }
    return uids.length;
  }

  async playerUpkeep(p) {
    // 1. Draw up to hand size
    this.refill(p);
    this.update();
    // 2. First round only: throw back Godstone / Veilstone-cost cards for replacements (one pass)
    if (this.round === 1) {
      const special = p.hand.filter((c) => BY_KEY[c.key].cost.some((x) => x === 'V' || x === 'kind4'));
      if (special.length) {
        const n = await this.discardPrompt(p, 'First round: hard-to-craft cards',
          'Discard any number of these cards with a Godstone (four of a kind) or Veilstone in their cost. You draw a replacement for each one.', special, special.length);
        if (n) { p.hand.push(...this.draw(n)); this.log(`${p.name} throws back ${plural(n, 'Godstone/Veilstone card')} and draws replacements.`); }
        this.update();
      }
    }
    // 3. Regular discard of 0-2, then draw back up
    const n = await this.discardPrompt(p, 'Upkeep: discard?', 'Discard up to two cards (optional). You draw back up to your hand size afterwards.', p.hand.slice(), 2);
    if (n) this.log(`${p.name} discards ${plural(n, 'card')} and draws back up.`);
    this.refill(p);
    // 4. "Each Upkeep" effects (only Creations already in play)
    for (const c of p.creations) {
      if (['veilstone_beacon', 'emerald_treant', 'celestine_shield'].includes(eff(c))) this.gainVeil(p, 1, cname(c));
    }
    for (const lev of p.creations.filter((c) => eff(c) === 'leviathan')) {
      if (!p.creations.includes(lev)) continue; // sacrificed to an earlier Leviathan
      const opts = [{ value: 'pay', label: 'Pay 3 Veilstones', disabled: p.veil < 3 }]
        .concat(p.creations.map((c) => ({ value: c.uid, label: 'Sacrifice ' + cname(c) })));
      const choice = await this.askChoice(p, `Upkeep: ${cname(lev)}`, 'Pay 3 Veilstones or sacrifice a Creation.', opts, p.veil >= 3 ? 'pay' : lev.uid);
      if (choice === 'pay') { p.veil -= 3; this.log(`${p.name} pays 3 Veilstones for ${cname(lev)}.`); }
      else {
        const c = p.creations.find((x) => x.uid === choice);
        this.removeCreation(c); this.log(`${p.name} sacrifices ${cname(c)} for ${cname(lev)}.`); this.toDiscard(c);
      }
    }
    this.update();
  }

  async playerForge(p, gate) {
    const n = Math.max(1, 4 + this.count(p, 'scepter_of_fortune') - p.diePenalty);
    if (p.diePenalty) this.log(`${p.name} rolls ${n} dice this Forge Roll (Earthquake).`);
    p.diePenalty = 0;
    const f = (this.R.forge[p.id] = { dice: Array.from({ length: n }, () => this.roll()), rerolls: 2, committed: false });
    const ctx = () => ({ harp: this.count(p, 'veil_harp') > 0, jade: this.count(p, 'jade_clover'), phil: this.count(p, 'philosophers_stone'), lowLife: p.life <= 5 });
    const prompt = Object.assign({ type: 'forge', title: 'Forge Roll', text: 'Re-roll up to twice, then choose what to craft (or take 4 Veilstones instead).', default: { pass: true } }, ctx());
    const res = await this.gateAsk(gate, p, prompt, (a) => {
      if (a && a.pass) return { value: { pass: true } };
      const uids = Array.isArray(a && a.cards) ? a.cards : [];
      if (!uids.length) return { error: 'Choose a card, or take 4 Veilstones.' };
      if (new Set(uids).size !== uids.length) return { error: 'Invalid selection.' };
      const cards = uids.map((u) => p.hand.find((c) => c.uid === u));
      if (cards.some((c) => !c)) return { error: 'That card is not in your hand.' };
      const empower = uids.map((_, i) => Math.max(0, Math.min(99, (a.empower && a.empower[i]) | 0)));
      const r = solve(Object.assign({ dice: f.dice, veil: p.veil, selection: cards.map((c) => c.key), empower }, ctx()));
      if (!r.ok) return { error: r.error };
      return { value: { cards, empower, plan: r.plan } };
    }, (ready) => { f.committed = ready; });
    f.committed = true;
    this.R.commits[p.id] = res;
  }

  forgeAction(playerId, action) {
    const pe = this.pending.get(playerId);
    const f = this.R.forge[playerId];
    if (!pe || pe.prompt.type !== 'forge' || !f || pe.ready) return pe && pe.ready ? 'Click Unready first to change your dice.' : 'You can’t do that now.';
    if (action && action.type === 'reroll') {
      const i = action.index | 0;
      if (f.rerolls <= 0) return 'No re-rolls left.';
      if (i < 0 || i >= f.dice.length) return 'Invalid die.';
      const old = f.dice[i];
      f.dice[i] = this.roll();
      f.rerolls--;
      this.log(`${this.p(playerId).name} re-rolls a ${old} → ${f.dice[i]}.`);
      this.update();
      return null;
    }
    return 'Unknown action.';
  }

  // ------------------------------------------------------------------ Phase 3: Reveal
  playCard(p, card, empower, how) {
    const d = BY_KEY[card.key];
    const list = (this.R.played[p.id] = this.R.played[p.id] || []);
    list.push({ card, empower, how });
    if (d.type === 'creation') { card.playedRound = this.round; p.creations.push(card); }
    else { (this.R.spells[p.id] = this.R.spells[p.id] || []).push({ card, empower }); this.R.playedSpell.add(p.id); }
  }

  simpleReveal(p, key, card) {
    const nm = card.copyOf ? cname(card) : BY_KEY[key].name;
    switch (key) {
      case 'veilstone_beacon': case 'veil_harp': case 'pyrite_golem': case 'heart_of_the_forge': this.gainVeil(p, 3, nm); break;
      case 'jade_clover': this.gainLife(p, 3, nm); this.gainVeil(p, 3, nm); break;
      case 'philosophers_stone': this.gainLife(p, 5, nm); break;
      case 'celestine_shield': case 'regeneration_orb': case 'banish': this.gainVeil(p, 1, nm); break;
      case 'channel_veilstones': case 'shatter': case 'crystal_barrier': this.gainVeil(p, 2, nm); break;
      case 'natures_revenge': this.gainLife(p, 7, nm); break;
      case 'sapphire_drake': this.R.allOpp.add(card.uid); this.log(`${nm} will damage all of ${p.name}'s opponents this round.`); break;
      case 'shadow_gorgon': this.R.noLifeGain = true; this.log(`${nm}: players cannot gain life this round.`); break;
    }
  }

  async revealPhase() {
    this.phase = 'reveal';
    const pass = [];
    for (const p of this.alive()) {
      const cm = this.R.commits[p.id];
      if (!cm || cm.pass) {
        const phil = this.count(p, 'philosophers_stone');
        p.veil += 4 + phil;
        pass.push(p);
        this.log(`${p.name} crafts nothing and takes 4 Veilstones${phil ? ` (+${phil} from Philosopher's Stone)` : ''}.`);
        continue;
      }
      const { cards, empower, plan } = cm;
      p.veil = plan.net;
      const free = new Set(plan.free);
      cards.forEach((card, i) => {
        p.hand.splice(p.hand.indexOf(card), 1);
        this.playCard(p, card, empower[i] || 0, free.has(i) ? 'Dimension Door' : null);
      });
      const parts = cards.map((c, i) => BY_KEY[c.key].name + (free.has(i) ? ' (free via Dimension Door)' : '') + (empower[i] ? ` (empowered with ${V(empower[i])})` : ''));
      const vbits = [];
      if (plan.generated) vbits.push(`+${plan.generated} from dice`);
      if (plan.philGain) vbits.push(`+${plan.philGain} Philosopher's Stone`);
      if (plan.shiftCost) vbits.push(`−${plan.shiftCost} to shift dice`);
      if (plan.vCost) vbits.push(`−${plan.vCost} in costs`);
      if (plan.empowerTotal) vbits.push(`−${plan.empowerTotal} empowering`);
      this.log(`${p.name} reveals ${parts.join(', ')}.${vbits.length ? ' Veilstones: ' + vbits.join(', ') + ` → ${p.veil}.` : ''}`);
    }
    this.R.revealed = true;
    this.update();

    // Simultaneous Reveal effects (Shadow Gorgon first so it covers everything this round)
    const revealedNow = [];
    for (const p of this.alive()) for (const pl of this.R.played[p.id] || []) revealedNow.push({ p, card: pl.card });
    for (const { p, card } of revealedNow) if (card.key === 'shadow_gorgon') this.simpleReveal(p, 'shadow_gorgon', card);
    for (const { p, card } of revealedNow) {
      if (card.key === 'shadow_gorgon' || card.key === 'doppelganger') continue;
      this.simpleReveal(p, card.key, card);
    }
    this.update();

    // Winds of Fate
    for (const p of this.byLowestLife(this.alive())) {
      for (const pl of (this.R.played[p.id] || []).slice()) {
        if (pl.card.key !== 'winds_of_fate') continue;
        const rev = await this.askChoice(p, 'Winds of Fate', "Change the direction of everyone's attack this round?",
          [{ value: 'no', label: 'Keep the direction' }, { value: 'yes', label: 'Reverse the direction' }], 'no');
        if (rev === 'yes') { this.R.direction *= -1; this.log(`${p.name} reverses the direction of everyone's attack this round (Winds of Fate)!`); }
        else this.log(`${p.name} keeps the attack direction (Winds of Fate).`);
        const drawn = this.draw(2);
        if (!drawn.length) { this.log('No cards left to draw for Winds of Fate.'); continue; }
        let keep = drawn[0];
        if (drawn.length === 2) {
          const pick = await this.ask(p, { type: 'pickCards', title: 'Winds of Fate', text: 'You drew two cards. Choose one to play for free (no empowers); the other is discarded.', cardsData: drawn.map((c) => ({ uid: c.uid, key: c.key })), min: 1, max: 1, default: [drawn[0].uid] }, (a) => {
            const u = Array.isArray(a && a.uids) ? a.uids : [];
            return u.length === 1 && drawn.some((c) => c.uid === u[0]) ? { value: u } : { error: 'Choose one of the two cards.' };
          });
          keep = drawn.find((c) => c.uid === pick[0]);
          for (const c of drawn) if (c !== keep) this.toDiscard(c);
        }
        this.log(`${p.name} plays ${BY_KEY[keep.key].name} for free (Winds of Fate).`);
        await this.playFreeAtReveal(p, keep, 'Winds of Fate');
      }
    }

    // Doppelganger: copy any Creation in play, even ones played this round; Reveal effects are copied.
    for (const p of this.byLowestLife(this.alive())) {
      for (const pl of (this.R.played[p.id] || []).slice()) {
        const card = pl.card;
        if (card.key !== 'doppelganger' || card.copyOf || !p.creations.includes(card)) continue;
        const cands = [];
        for (const q of this.alive()) for (const c of q.creations) if (c !== card && !(c.key === 'doppelganger' && !c.copyOf)) cands.push({ card: c, owner: q });
        if (!cands.length) { this.log(`${p.name}'s Doppelganger has nothing to copy.`); continue; }
        const pick = await this.askCreations(p, 'Doppelganger', 'Choose a Creation in play for Doppelganger to become a copy of.', cands, 1, 1);
        const src = this.findCreation(pick[0]);
        card.copyOf = eff(src.card);
        this.log(`${p.name}'s Doppelganger becomes a copy of ${BY_KEY[card.copyOf].name}.`);
        if (card.copyOf === 'shadow_gorgon') this.simpleReveal(p, 'shadow_gorgon', card);
        else this.simpleReveal(p, card.copyOf, card);
        if (PLAY_ANOTHER.has(card.copyOf)) this.log('(Its "play another card" effect does nothing — the Forge Roll is over.)');
      }
    }
    this.update();

    // "After the Reveal" effects: Veilstone Thief, Banish
    for (const p of this.byLowestLife(this.alive())) {
      for (const pl of (this.R.played[p.id] || []).slice()) {
        if (pl.card.key === 'veilstone_thief') await this.resolveThief(p);
        if (pl.card.key === 'banish') await this.destroyEffect(p, 'Banish', 'After the Reveal, destroy any Creation (optional).', 1, () => true);
      }
    }
    this.update();
  }

  async playFreeAtReveal(p, card, source) {
    this.playCard(p, card, 0, source);
    if (card.key === 'shadow_gorgon') this.simpleReveal(p, 'shadow_gorgon', card);
    else if (card.key !== 'doppelganger') this.simpleReveal(p, card.key, card);
    if (PLAY_ANOTHER.has(card.key)) this.log(`(${BY_KEY[card.key].name}'s "play another card" does nothing — the Forge Roll is over.)`);
    this.update();
    if (card.key === 'dimension_door') {
      const elig = p.hand.filter((c) => !hasGodstone(c.key));
      if (!elig.length) { this.log(`${p.name} has no cards that Dimension Door can play.`); return; }
      const uids = await this.ask(p, { type: 'pickCards', title: 'Dimension Door', text: 'Play up to two cards from your hand that have no Godstone in their cost, for free (no empowers).', cards: elig.map((c) => c.uid), min: 0, max: 2, default: [] }, (a) => {
        const u = Array.isArray(a && a.uids) ? a.uids : [];
        if (u.length > 2 || new Set(u).size !== u.length || !u.every((x) => elig.some((c) => c.uid === x))) return { error: 'Pick up to two eligible cards.' };
        return { value: u };
      });
      for (const uid of uids) {
        const c = p.hand.find((x) => x.uid === uid);
        if (!c) continue;
        p.hand.splice(p.hand.indexOf(c), 1);
        this.log(`${p.name} plays ${BY_KEY[c.key].name} for free (Dimension Door).`);
        await this.playFreeAtReveal(p, c, 'Dimension Door');
      }
    }
  }

  async resolveThief(p) {
    const others = this.alive().filter((q) => q !== p && q.veil > 0);
    let mode = 'gain';
    if (others.length) {
      mode = await this.askChoice(p, 'Veilstone Thief', 'Gain 4 Veilstones, or take up to 4 Veilstones from any player(s)?',
        [{ value: 'gain', label: 'Gain 4 Veilstones' }, { value: 'take', label: 'Take up to 4 from other players' }], 'gain');
    }
    if (mode === 'gain') { this.gainVeil(p, 4, 'Veilstone Thief'); return; }
    const pool = this.alive().filter((q) => q !== p && q.veil > 0);
    const take = await this.ask(p, { type: 'thief', title: 'Veilstone Thief', text: 'Take up to 4 Veilstones in total from other players.', players: pool.map((q) => ({ id: q.id, name: q.name, veil: q.veil })), default: {} }, (a) => {
      const t = (a && a.take) || {}; const out = {}; let tot = 0;
      for (const [id, n0] of Object.entries(t)) {
        const n = n0 | 0; if (!n) continue;
        const q = pool.find((x) => x.id === id);
        if (!q || n < 0 || n > q.veil) return { error: 'Invalid amount.' };
        out[id] = n; tot += n;
      }
      if (tot > 4) return { error: 'You can take at most 4 in total.' };
      return { value: out };
    });
    let tot = 0;
    for (const [id, n] of Object.entries(take)) {
      const q = this.p(id); const k = Math.min(n, q.veil);
      q.veil -= k; p.veil += k; tot += k;
      if (k) this.log(`${p.name} takes ${V(k)} from ${q.name} (Veilstone Thief).`);
    }
    if (!tot) this.log(`${p.name} takes no Veilstones (Veilstone Thief).`);
  }

  // Generic "destroy N Creations" (optional, per your house ruling). filter(card) restricts targets.
  async destroyEffect(p, source, text, n, filter) {
    for (let k = 0; k < n; k++) {
      const cands = [];
      for (const q of this.alive()) for (const c of q.creations) if (this.destroyable(c, q) && filter(c)) cands.push({ card: c, owner: q });
      if (!cands.length) { this.log(`${source}: there is no Creation that can be destroyed.`); return; }
      const pick = await this.askCreations(p, source, text + (n > 1 ? ` (${k + 1} of ${n})` : ''), cands, 1, 0);
      if (!pick.length) { this.log(`${p.name} chooses not to destroy a Creation (${source}).`); return; }
      const f = this.findCreation(pick[0]);
      if (!f || !this.destroyable(f.card, f.owner)) continue;
      this.removeCreation(f.card);
      this.log(`${p.name} destroys ${f.owner.name}'s ${cname(f.card)} (${source}).`);
      this.toDiscard(f.card);
      this.update();
    }
  }

  // ------------------------------------------------------------------ Phase 4: Attack
  async attackPhase() {
    this.phase = 'attack';
    const R = this.R;
    const alive = this.alive();
    if (alive.length < 2) return this.checkWinner([]);
    const spells = (p) => R.spells[p.id] || [];
    const offense = {}; // pid -> values
    const sacrificed = new Set(); // card uids sacrificed this phase
    const swordSacs = new Set();

    // Step A: offensive choices (made before anyone knows the damage coming at them)
    const offFields = {};
    for (const p of alive) {
      const fields = [];
      for (const c of p.creations) {
        if (eff(c) === 'mischievous_imp') fields.push({ key: 'imp_' + c.uid, kind: 'select', label: cname(c), options: [{ value: '4', label: '4 attack' }, { value: 'steal', label: `2 attack and steal a Veilstone from ${this.target(p).name}` }] });
        if (eff(c) === 'lightning_sword') fields.push({ key: 'swordsac_' + c.uid, kind: 'check', label: `Sacrifice ${cname(c)} for +6 attack`, cost: 0 });
      }
      for (const s of spells(p)) {
        if (s.card.key === 'weal_or_woe') fields.push({ key: 'weal_' + s.card.uid, kind: 'select', label: 'Weal or Woe', options: [{ value: 'attack', label: '3 attack' }, { value: 'life', label: 'Gain 3 life' }] });
        if (s.card.key === 'divine_wrath') fields.push({ key: 'wrath_' + s.card.uid, kind: 'check', label: 'Divine Wrath: pay 3 Veilstones to deal its damage to ALL opponents', cost: 3 });
      }
      offFields[p.id] = fields;
    }
    const offGate = this.makeGate(alive.filter((p) => offFields[p.id].length));
    await Promise.all(alive.map(async (p) => {
      offense[p.id] = offFields[p.id].length ? await this.askForm(p, 'Attack phase — your attack choices', `You are attacking ${this.target(p).name}.`, offFields[p.id], null, offGate) : {};
    }));
    // pay offense costs, mark sacrifices
    for (const p of alive) {
      const o = offense[p.id];
      for (const s of spells(p)) if (s.card.key === 'divine_wrath' && o['wrath_' + s.card.uid]) { p.veil -= 3; this.log(`${p.name} pays 3 Veilstones: Divine Wrath hits all opponents.`); }
      for (const c of p.creations) if (o['swordsac_' + c.uid]) { sacrificed.add(c.uid); swordSacs.add(c.uid); this.log(`${p.name} sacrifices ${cname(c)} for +6 attack.`); }
    }
    // Mischievous Imp steals happen before the attack (lowest life first)
    for (const p of this.byLowestLife(alive)) {
      for (const c of p.creations) {
        if (eff(c) !== 'mischievous_imp' || offense[p.id]['imp_' + c.uid] !== 'steal') continue;
        const t = this.target(p);
        if (t.veil > 0) { t.veil--; p.veil++; this.log(`${p.name}'s ${cname(c)} steals a Veilstone from ${t.name}.`); }
        else this.log(`${p.name}'s ${cname(c)} finds no Veilstone to steal from ${t.name}.`);
      }
    }
    // Chaos Ring rolls
    const chaos = {};
    for (const p of alive) for (const c of p.creations) if (eff(c) === 'chaos_ring') {
      const r = this.roll(); chaos[c.uid] = r;
      this.log(`${p.name}'s ${cname(c)} rolls ${r} for its attack value${r <= 3 ? ' and gains a Veilstone' : ''}.`);
      if (r <= 3) p.veil++;
    }

    // Build incoming damage and life gains
    const inc = {}; const gains = {};
    for (const p of alive) { inc[p.id] = []; gains[p.id] = []; }
    const hit = (from, to, amount, source, kind, unpreventable) => { if (amount > 0 && to) inc[to.id].push({ from: from.id, fromName: from.name, source, amount, kind, unpreventable: !!unpreventable }); };
    const opponents = (p) => alive.filter((q) => q !== p);
    for (const p of alive) {
      const t = this.target(p); const o = offense[p.id];
      for (const c of p.creations) {
        const k = eff(c); const nm = cname(c);
        let atk = 0; let unp = false;
        switch (k) {
          case 'volcanic_sphinx': atk = R.playedSpell.has(p.id) ? 6 : 3; break;
          case 'etherium_cannon': atk = 3 + (p.creations.length - 1); break;
          case 'mischievous_imp': atk = o['imp_' + c.uid] === 'steal' ? 2 : 4; break;
          case 'chaos_ring': atk = chaos[c.uid]; break;
          case 'lightning_sword': atk = 4 + (sacrificed.has(c.uid) ? 6 : 0); break;
          case 'crystal_phoenix': atk = 4; unp = true; break;
          case 'doppelganger': atk = 0; break;
          default: atk = typeof BY_KEY[k].attack === 'number' ? BY_KEY[k].attack : 0;
        }
        if (k === 'onyx_vampire') gains[p.id].push({ n: 3, why: nm });
        if (k === 'regeneration_orb') gains[p.id].push({ n: 3, why: nm });
        if (R.allOpp.has(c.uid)) for (const q of opponents(p)) hit(p, q, atk, nm, 'creation', unp);
        else hit(p, t, atk, nm, 'creation', unp);
      }
      for (const s of spells(p)) {
        const k = s.card.key; const e = s.empower || 0; const nm = BY_KEY[k].name;
        switch (k) {
          case 'fireball': hit(p, t, 6 + 2 * Math.min(e, 4), nm, 'spell', true); break;
          case 'divine_wrath':
            if (o['wrath_' + s.card.uid]) for (const q of opponents(p)) hit(p, q, 7, nm, 'spell'); else hit(p, t, 7, nm, 'spell');
            gains[p.id].push({ n: 7, why: nm }); break;
          case 'earthquake': hit(p, t, 7 + 2 * Math.min(e, 4), nm, 'spell'); break;
          case 'drain_life': hit(p, t, 5 + Math.min(e, 4), nm, 'spell'); gains[p.id].push({ n: 5 + e, why: nm }); break; // attack bonus capped at +4, life uncapped
          case 'elemental_storm': hit(p, t, 8 + 5 * Math.floor(Math.min(e, 4) / 2), nm, 'spell'); break;
          case 'shatter': hit(p, t, 3, nm, 'spell'); break;
          case 'veilstone_thief': hit(p, t, 4, nm, 'spell'); break;
          case 'weal_or_woe': if (o['weal_' + s.card.uid] === 'life') gains[p.id].push({ n: 3, why: nm }); else hit(p, t, 3, nm, 'spell'); break;
          case 'chain_lightning':
            if (opponents(p).length === 1) hit(p, t, 11, nm, 'spell');
            else { hit(p, t, 8, nm, 'spell'); const tt = this.target(t); if (tt && tt !== p) hit(p, tt, 5, nm + ' (chain)', 'spell'); }
            break;
        }
      }
    }
    const extra = this.extraDamageActive();
    if (extra) for (const p of alive) inc[p.id].push({ from: null, fromName: 'Endgame', source: 'a player has been eliminated', amount: 7, kind: 'extra', unpreventable: true });

    // Step B: defensive choices, knowing what's coming
    const sum = (list, f) => list.filter(f).reduce((a, x) => a + x.amount, 0);
    const defense = {};
    const defFields = {};
    for (const p of alive) {
      const fields = [];
      for (const c of p.creations) {
        const k = eff(c); const nm = cname(c);
        if (PREVENT_EMPOWER[k]) { const [cost, amt] = PREVENT_EMPOWER[k]; fields.push({ key: 'emp_' + c.uid, kind: 'check', label: `${nm}: pay ${V(cost)} for +${amt} prevention${k === 'airship' ? ' (not against Spells)' : ''}`, cost, prevent: amt, airship: k === 'airship' }); }
        if (SAC_PREVENT[k] && !sacrificed.has(c.uid)) fields.push({ key: 'sac_' + c.uid, kind: 'check', label: `Sacrifice ${nm} for +${SAC_PREVENT[k]} prevention`, cost: 0, prevent: SAC_PREVENT[k] });
        if (k === 'veil_harp') fields.push({ key: 'harp_' + c.uid, kind: 'check', label: `${nm}: pay 3 Veilstones to gain 6 life`, cost: 3, life: 6 });
        if (k === 'regeneration_orb') fields.push({ key: 'regen_' + c.uid, kind: 'check', label: `${nm}: pay 1 Veilstone to gain 2 more life`, cost: 1, life: 2 });
      }
      defFields[p.id] = fields;
    }
    const defGate = this.makeGate(alive.filter((p) => defFields[p.id].length));
    await Promise.all(alive.map(async (p) => {
      if (!defFields[p.id].length) { defense[p.id] = {}; return; }
      const info = this.defenseInfo(p, inc[p.id], gains[p.id]);
      defense[p.id] = await this.askForm(p, 'Attack phase — defend', 'Incoming damage is shown below. Choose any empowers or sacrifices.', defFields[p.id], info, defGate);
    }));

    // Resolve everything simultaneously
    const results = [];
    const sacLogged = new Set(swordSacs); // sacrifices already written to the log
    for (const p of alive) {
      const d = defense[p.id] || {};
      let gen = 0, air = 0;
      const paid = []; let paidTotal = 0;
      for (const c of p.creations) {
        const k = eff(c);
        if (typeof BY_KEY[k].prevent === 'number') gen += BY_KEY[k].prevent;
        if (d['emp_' + c.uid]) {
          const [cost, amt] = PREVENT_EMPOWER[k]; p.veil -= cost; if (k === 'airship') air += amt; else gen += amt;
          paid.push(`${V(cost)} on ${cname(c)} for +${amt} prevention${k === 'airship' ? ' (not against Spells)' : ''}`); paidTotal += cost;
        }
        if (d['sac_' + c.uid]) { gen += SAC_PREVENT[k]; sacrificed.add(c.uid); sacLogged.add(c.uid); this.log(`${p.name} sacrifices ${cname(c)} for +${SAC_PREVENT[k]} prevention.`); }
        if (d['harp_' + c.uid]) { p.veil -= 3; gains[p.id].push({ n: 6, why: cname(c) }); paid.push(`3 Veilstones on ${cname(c)} for +6 life`); paidTotal += 3; }
        if (d['regen_' + c.uid]) { p.veil -= 1; gains[p.id].push({ n: 2, why: cname(c) + ' (empowered)' }); paid.push(`1 Veilstone on ${cname(c)} for +2 life`); paidTotal += 1; }
      }
      if (paid.length) this.log(`${p.name} pays ${V(paidTotal)}: ${paid.join('; ')}${R.noLifeGain && paid.some((x) => x.endsWith('life')) ? ' (life gain is blocked this round)' : ''}.`);
      for (const s of spells(p)) if (typeof BY_KEY[s.card.key].prevent === 'number') gen += BY_KEY[s.card.key].prevent;
      const list = inc[p.id];
      const cre = sum(list, (x) => !x.unpreventable && x.kind === 'creation');
      const spl = sum(list, (x) => !x.unpreventable && x.kind === 'spell');
      const unp = sum(list, (x) => x.unpreventable);
      const afterAir = Math.max(0, cre - air);
      const preventable = afterAir + spl;
      const taken = Math.max(0, preventable - gen) + unp;
      const gainTotal = R.noLifeGain ? 0 : gains[p.id].reduce((a, g) => a + g.n, 0);
      results.push({ p, incoming: cre + spl + unp, prevented: (cre + spl) - Math.max(0, preventable - gen), taken, gain: gainTotal, before: p.life });
    }
    for (const r of results) {
      const p = r.p;
      let life = Math.min(this.maxLife, p.life - r.taken + r.gain);
      if (life < 1) {
        const heart = p.creations.find((c) => eff(c) === 'heart_of_the_forge' && !sacrificed.has(c.uid));
        if (heart) { sacrificed.add(heart.uid); sacLogged.add(heart.uid); life = 1; r.heart = true; }
      }
      p.life = life; r.after = life;
      const bits = [`${r.incoming} incoming`];
      if (r.prevented) bits.push(`${r.prevented} prevented`);
      bits.push(`${r.taken} taken`);
      if (r.gain) bits.push(`+${r.gain} life`);
      if (R.noLifeGain && gains[p.id].length) bits.push('life gain blocked by Shadow Gorgon');
      this.log(`${p.name}: ${bits.join(', ')} → ${r.before} → ${life} life${r.heart ? ' (Heart of the Forge sacrificed — stays at 1)' : ''}.`);
    }
    // discard sacrificed creations
    for (const p of alive) for (const c of p.creations.slice()) if (sacrificed.has(c.uid)) { this.removeCreation(c); this.toDiscard(c); if (!sacLogged.has(c.uid)) this.log(`${p.name}'s ${cname(c)} is sacrificed.`); }
    // Earthquake: the player targeting the caster rolls one fewer die next Forge Roll
    for (const p of alive) for (const s of spells(p)) if (s.card.key === 'earthquake') {
      const q = this.targeter(p);
      if (q) { q.diePenalty += 1; this.log(`${q.name} must roll one fewer die on their next Forge Roll (Earthquake).`); }
    }
    this.lastAttack = { round: this.round, results: results.map((r) => ({ id: r.p.id, name: r.p.name, incoming: r.incoming, prevented: r.prevented, taken: r.taken, gain: r.gain, before: r.before, after: r.after, heart: !!r.heart, detail: inc[r.p.id].map((x) => ({ fromName: x.fromName, source: x.source, amount: x.amount, unpreventable: x.unpreventable })) })) };

    // Conceded players are eliminated now
    for (const p of alive) if (p.conceded && p.life > 0) { p.life = 0; this.log(`${p.name} has conceded.`); }
    // Deaths
    const dead = alive.filter((p) => p.life <= 0);
    const killers = new Map(dead.map((p) => [p, this.targeter(p)])); // who was targeting them this round
    for (const p of dead) {
      const killer = killers.get(p);
      p.alive = false; p.diedRound = this.round;
      this.log(`☠ ${p.name} is eliminated!`);
      for (const c of p.hand.splice(0)) this.toDiscard(c);
      for (const c of p.creations.splice(0)) this.toDiscard(c);
      if (killer && !dead.includes(killer)) this.gainVeil(killer, 3, `targeting ${p.name} when they were eliminated`);
      this.pending.delete(p.id);
    }
    if (dead.length && this.firstElimRound === null) {
      this.firstElimRound = this.round;
      if (this.alive().length > 1) this.log('From now on, every remaining player takes 7 additional damage in every Attack phase.');
    }
    this.checkWinner(dead);
    this.update();
  }

  defenseInfo(p, list, gains) {
    const cre = list.filter((x) => !x.unpreventable && x.kind === 'creation').reduce((a, x) => a + x.amount, 0);
    const spl = list.filter((x) => !x.unpreventable && x.kind === 'spell').reduce((a, x) => a + x.amount, 0);
    const unp = list.filter((x) => x.unpreventable).reduce((a, x) => a + x.amount, 0);
    let base = 0;
    for (const c of p.creations) if (typeof def(c).prevent === 'number') base += def(c).prevent;
    for (const s of this.R.spells[p.id] || []) if (typeof BY_KEY[s.card.key].prevent === 'number') base += BY_KEY[s.card.key].prevent;
    return {
      life: p.life, veil: p.veil, creationDmg: cre, spellDmg: spl, unpreventable: unp, basePrevent: base,
      gains: gains.reduce((a, g) => a + g.n, 0), noLifeGain: this.R.noLifeGain,
      hasHeart: p.creations.some((c) => eff(c) === 'heart_of_the_forge'),
      lines: list.map((x) => `${x.fromName}: ${x.amount} from ${x.source}${x.unpreventable ? ' (cannot be prevented)' : ''}`),
    };
  }

  checkWinner(deadThisRound) {
    const alive = this.alive();
    if (alive.length === 1) {
      this.over = true; this.winners = [alive[0].id];
      this.log(`🏆 ${alive[0].name} wins!`);
    } else if (alive.length === 0) {
      this.over = true;
      const best = Math.max(...deadThisRound.map((p) => p.life));
      const w = deadThisRound.filter((p) => p.life === best);
      this.winners = w.map((p) => p.id);
      if (w.length === 1) this.log(`Everyone left died at once. ${w[0].name}'s life total (${best}) is closest to zero, so ${w[0].name} wins!`);
      else this.log(`Everyone left died at once, and ${w.map((p) => p.name).join(' and ')} are tied at ${best}. The rulebook says the tied players play another round — start a rematch to settle it!`);
    }
  }

  // ------------------------------------------------------------------ End of round
  async endOfRound() {
    this.phase = 'end';
    const R = this.R;
    for (const p of this.byLowestLife(this.alive())) {
      if (!p.alive) continue;
      for (const s of (R.spells[p.id] || []).slice()) {
        const k = s.card.key;
        if (k === 'shatter') await this.destroyEffect(p, 'Shatter', 'At the end of the round, destroy a Creation (optional).', 1, () => true);
        if (k === 'natures_revenge') await this.destroyEffect(p, "Nature's Revenge", 'At the end of the round, destroy any Creation (optional).', 1, () => true);
        if (k === 'ruination') await this.destroyEffect(p, 'Ruination', 'At the end of the round, destroy two Creations (optional).', 2, () => true);
      }
      for (const c of p.creations.slice()) {
        if (eff(c) === 'topaz_basilisk' && c.playedRound === this.round && p.creations.includes(c)) {
          await this.destroyEffect(p, cname(c), 'At the end of the round you played this, destroy a Creation that can prevent damage (optional).', 1, (t) => CAN_PREVENT.has(eff(t)));
        }
      }
    }
    // Spellbind (after any destroy effects)
    for (const p of this.byLowestLife(this.alive())) {
      for (const s of R.spells[p.id] || []) {
        if (s.card.key !== 'spellbind') continue;
        const cands = [];
        for (const q of this.alive()) if (q !== p) for (const c of q.creations) cands.push({ card: c, owner: q });
        if (!cands.length) { this.log('Spellbind: no opponent controls a Creation.'); continue; }
        const pick = await this.askCreations(p, 'Spellbind', "Take control of an opponent's Creation (they gain a Veilstone).", cands, 1, 0);
        if (!pick.length) { this.log(`${p.name} chooses not to take a Creation (Spellbind).`); continue; }
        const f = this.findCreation(pick[0]);
        if (!f) continue;
        this.removeCreation(f.card); p.creations.push(f.card);
        this.log(`${p.name} takes control of ${f.owner.name}'s ${cname(f.card)} (Spellbind).`);
        this.gainVeil(f.owner, 1, 'Spellbind');
      }
    }
    // Spells are discarded at the end of the round they were played
    for (const id of Object.keys(R.spells)) for (const s of R.spells[id]) this.toDiscard(s.card);
    R.spells = {};
    this.update();
  }

  // ------------------------------------------------------------------ outside actions
  concede(playerId) {
    const p = this.p(playerId);
    if (!p || !p.alive || this.over || p.conceded) return;
    p.conceded = true;
    this.log(`${p.name} concedes (they will be eliminated in the next Attack phase; their choices are automatic until then).`);
    const pe = this.pending.get(playerId);
    if (pe && pe.gate) {
      if (!pe.ready) { pe.ready = true; pe.value = pe.prompt.default; if (pe.onReady) pe.onReady(true); this.gateSubmit(pe.gate, playerId, pe.prompt.default); }
    } else if (pe) { clearTimeout(pe.timer); this.pending.delete(playerId); pe.resolve(pe.prompt.default); }
    this.update();
  }

  adjust(byName, playerId, life, veil) {
    const p = this.p(playerId);
    if (!p) return;
    if (Number.isFinite(life) && life !== p.life) { this.log(`🔧 ${byName} set ${p.name}'s life ${p.life} → ${life}.`); p.life = Math.min(this.maxLife, Math.round(life)); }
    if (Number.isFinite(veil) && veil >= 0 && veil !== p.veil) { this.log(`🔧 ${byName} set ${p.name}'s Veilstones ${p.veil} → ${veil}.`); p.veil = Math.round(veil); }
    this.update();
  }

  // ------------------------------------------------------------------ view for one player (hides other hands)
  viewFor(playerId) {
    const cv = (c) => ({ uid: c.uid, key: c.key, copyOf: c.copyOf || null, playedRound: c.playedRound });
    const me = this.p(playerId);
    const pe = this.pending.get(playerId);
    let prompt = null; let commit = null;
    if (pe) {
      prompt = Object.assign({}, pe.prompt, { ready: !!pe.ready, deadline: pe.deadline || null });
      if (pe.ready && pe.prompt.type === 'forge') commit = pe.value.pass ? 'pass' : pe.value.cards.map((c) => BY_KEY[c.key].name).join(' + ');
    }
    return {
      phase: this.phase, round: this.round, direction: this.R.direction, extraDamage: this.extraDamageActive(),
      deckCount: this.deck.length, discardCount: this.discard.length, over: this.over, winners: this.winners,
      log: this.logLines.slice(-150), lastAttack: this.lastAttack, noLifeGain: this.R.noLifeGain,
      startLife: this.startLife, maxLife: this.maxLife, turnSeconds: this.turnSeconds, serverNow: Date.now(),
      players: this.players.map((p) => {
        const q = this.pending.get(p.id);
        return {
          id: p.id, name: p.name, seat: p.seat, color: p.color, alive: p.alive, life: p.life, veil: p.veil,
          handCount: p.hand.length, handSize: this.handSize(p), conceded: p.conceded, diePenalty: p.diePenalty, stage: p.stage,
          creations: p.creations.map(cv),
          played: this.R.revealed ? (this.R.played[p.id] || []).map((x) => Object.assign(cv(x.card), { empower: x.empower, how: x.how })) : [],
          forge: this.R.forge[p.id] ? { dice: this.R.forge[p.id].dice, rerolls: this.R.forge[p.id].rerolls, committed: this.R.forge[p.id].committed } : null,
          waiting: !!q && !q.ready,
          ready: !!q && !!q.ready,
          deadline: q && !q.ready && q.deadline ? q.deadline : null,
          target: p.alive && this.alive().length > 1 ? this.target(p).id : null,
        };
      }),
      me: me ? { id: me.id, hand: me.hand.map(cv), prompt, commit } : null,
    };
  }
}

module.exports = { Game, eff, CAN_PREVENT, PREVENT_EMPOWER, SAC_PREVENT };
