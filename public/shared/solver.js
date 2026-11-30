// Forge Roll cost solver. Shared by server (authoritative check) and browser (live "can I craft this?" hints).
//
// Given the dice a player rolled, their Veilstones, and the card(s) they want to craft, it searches every legal way to
//   * shift dice with Veilstones (1 step per Veilstone, or 1-2 steps with Veil Harp; never to 1, never above 6),
//   * use Jade Clover's free shift (one die, up or down 1 or 2) and Philosopher's Stone (set one die, or gain a Veilstone),
//   * assign dice to the elements in the costs (each die used once),
//   * collect Veilstones from the leftover dice (a 6, dice adding to exactly 6, or a 1),
// and returns the plan that leaves the player with the most Veilstones. Veilstones gained from dice can be spent
// in the same Forge Roll (rulebook p.6), so only the final balance has to be >= 0.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./cards.js'));
  else root.GF_SOLVER = factory(root.GF_CARDS);
})(typeof self !== 'undefined' ? self : this, function (CARDSMOD) {
  const { BY_KEY, PLAY_ANOTHER, SPELL_EMPOWER, hasGodstone } = CARDSMOD;

  const MIN_DICE = (c) => (typeof c === 'number' ? 1 : c === 'kind4' ? 4 : c === 'run3' ? 3 : 2);
  const ORDER = (c) => (c === 'kind4' ? 0 : c === 'run3' ? 1 : c === 'even2' || c === 'odd2' ? 2 : typeof c === 'number' ? 3 : 4);

  // ---- predicates on a group of dice (1 = Etherium, wild 2..6) ---------------------------------------------
  function groupInfo(values, mask) {
    let size = 0, s = 0, w = 0; const nw = [];
    for (let i = 0; i < values.length; i++) if (mask & (1 << i)) {
      size++;
      if (values[i] === 1) w++; else { s += values[i]; nw.push(values[i]); }
    }
    return { size, s, w, nw };
  }
  function satisfies(comp, g) {
    if (typeof comp === 'number') return g.size >= 1 && g.s + 2 * g.w <= comp && comp <= g.s + 6 * g.w;
    switch (comp) {
      case '9+': return g.size >= 2 && g.s + 6 * g.w >= 9;
      case '10+': return g.size >= 2 && g.s + 6 * g.w >= 10;
      case '11+': return g.size >= 2 && g.s + 6 * g.w >= 11;
      case 'even2': return g.size === 2 && g.nw.every((v) => v % 2 === 0);
      case 'odd2': return g.size === 2 && g.nw.every((v) => v % 2 === 1);
      case 'run3': {
        if (g.size !== 3) return false;
        if (new Set(g.nw).size !== g.nw.length) return false;
        if (g.nw.length === 0) return true;
        return Math.max(...g.nw) - Math.min(...g.nw) <= 2;
      }
      case 'kind4': return g.size === 4 && g.nw.every((v) => v === g.nw[0]);
    }
    return false;
  }

  // Best Veilstone collection from leftover dice: each 1 alone, plus disjoint groups of non-wild dice summing to 6.
  function sixGroups(values, mask) {
    const memo = new Map();
    const f = (m) => {
      if (m === 0) return { n: 0, groups: [] };
      if (memo.has(m)) return memo.get(m);
      const low = m & -m;
      const rest = m & ~low;
      let best = f(rest);
      const i = 31 - Math.clz32(low);
      if (values[i] === 1) {
        const r = f(rest);
        best = { n: r.n + 1, groups: [low, ...r.groups] };
      } else {
        // groups containing `low`
        for (let sub = rest; ; sub = (sub - 1) & rest) {
          const gm = sub | low;
          const g = groupInfo(values, gm);
          if (g.w === 0 && g.s === 6) {
            const r = f(m & ~gm);
            if (r.n + 1 > best.n) best = { n: r.n + 1, groups: [gm, ...r.groups] };
          }
          if (sub === 0) break;
        }
      }
      memo.set(m, best);
      return best;
    };
    return f(mask);
  }

  // Assign dice to cost components. Returns { gen, parts: [mask per comp], six: [masks] } or null.
  function assign(values, comps) {
    const n = values.length, full = (1 << n) - 1;
    const memo = new Map();
    const dfs = (k, mask) => {
      const key = k * 64 + mask;
      if (memo.has(key)) return memo.get(key);
      let best = null;
      if (k === comps.length) {
        const sg = sixGroups(values, mask);
        best = { gen: sg.n, parts: [], six: sg.groups };
      } else {
        for (let sub = mask; sub > 0; sub = (sub - 1) & mask) {
          if (!satisfies(comps[k].c, groupInfo(values, sub))) continue;
          const r = dfs(k + 1, mask & ~sub);
          if (r && (!best || r.gen > best.gen)) best = { gen: r.gen, parts: [sub, ...r.parts], six: r.six };
        }
      }
      memo.set(key, best);
      return best;
    };
    return dfs(0, full);
  }

  // ---- main ------------------------------------------------------------------------------------------------
  // opts: { dice:[1..6], veil, harp, jade, phil, selection:[cardKey], empower:[n per selection], lowLife }
  function solve(opts) {
    const dice = opts.dice || [];
    const sel = opts.selection || [];
    const empower = (opts.empower || []).map((x) => x | 0);
    const veil = opts.veil | 0;
    if (!sel.length) return { ok: false, error: 'Choose a card to craft.' };
    for (const k of sel) if (!BY_KEY[k]) return { ok: false, error: 'Unknown card.' };

    let empowerTotal = 0;
    for (let i = 0; i < sel.length; i++) {
      const e = empower[i] || 0;
      if (e < 0) return { ok: false, error: 'Invalid empower amount.' };
      if (e > 0) {
        const rule = SPELL_EMPOWER[sel[i]];
        if (!rule) return { ok: false, error: BY_KEY[sel[i]].name + ' cannot be empowered when played.' };
        if (rule.even && e % 2) return { ok: false, error: BY_KEY[sel[i]].name + ' must be empowered with an even number of Veilstones.' };
        if (rule.max != null && e > rule.max) return { ok: false, error: `${BY_KEY[sel[i]].name} can be empowered with at most ${rule.max} extra Veilstones.` };
      }
      empowerTotal += e;
    }

    const ddCount = sel.filter((k) => k === 'dimension_door').length;
    const grants = sel.filter((k) => PLAY_ANOTHER.has(k)).length;
    const eligible = [];
    for (let i = 0; i < sel.length; i++) if (sel[i] !== 'dimension_door' && !hasGodstone(sel[i])) eligible.push(i);

    // candidate "free" sets (Dimension Door)
    const freeSets = [];
    for (let m = 0; m < 1 << eligible.length; m++) {
      const F = eligible.filter((_, j) => m & (1 << j));
      if (F.length > 2 * ddCount) continue;
      if (sel.length - F.length > 1 + grants) continue;
      freeSets.push(F);
    }
    if (!freeSets.length) {
      return { ok: false, error: sel.length > 1 ? 'You can only play one card unless a card you play lets you play another.' : 'Cannot play that.' };
    }

    let best = null;
    for (const F of freeSets) {
      const comps = []; let vCost = 0;
      for (let i = 0; i < sel.length; i++) {
        if (F.includes(i)) continue;
        const cost = sel[i] === 'apocalypse_titan' && opts.lowLife ? ['V'] : BY_KEY[sel[i]].cost;
        for (const c of cost) { if (c === 'V') vCost++; else comps.push({ c, sel: i }); }
      }
      if (comps.reduce((a, x) => a + MIN_DICE(x.c), 0) > dice.length) continue;
      comps.sort((a, b) => ORDER(a.c) - ORDER(b.c));
      const r = searchDice(dice, comps, veil, !!opts.harp, (opts.jade | 0) || (opts.jade === true ? 1 : 0), (opts.phil | 0) || (opts.phil === true ? 1 : 0), vCost + empowerTotal);
      if (r && (!best || r.net > best.net || (r.net === best.net && r.shiftCost < best.shiftCost))) {
        best = Object.assign(r, { free: F, vCost, empowerTotal, comps });
      }
    }
    if (!best) return { ok: false, error: "Your dice can't pay for that (even with shifts)." };

    // describe each die's role
    const roles = best.values.map(() => ({ role: 'unused' }));
    best.assignment.parts.forEach((mask, ci) => {
      for (let i = 0; i < dice.length; i++) if (mask & (1 << i)) roles[i] = { role: 'cost', comp: best.comps[ci].c, sel: best.comps[ci].sel };
    });
    best.assignment.six.forEach((mask) => { for (let i = 0; i < dice.length; i++) if (mask & (1 << i)) roles[i] = { role: 'veilstone' }; });
    const diceOut = dice.map((d, i) => Object.assign({ orig: d, final: best.values[i], jade: best.opt[i].jade || false, phil: best.opt[i].phil || false, cost: best.opt[i].cost }, roles[i]));
    return {
      ok: true,
      plan: {
        free: best.free, net: best.net, shiftCost: best.shiftCost, generated: best.gen, philGain: best.philGain,
        vCost: best.vCost, empowerTotal: best.empowerTotal, dice: diceOut,
      },
    };
  }

  // jadeN / philN = how many Jade Clovers / Philosopher's Stones you control (a Doppelganger can copy one).
  function searchDice(dice, comps, veil, harp, jadeN, philN, fixedSpend) {
    const n = dice.length;
    const opts = dice.map((d) => {
      if (d === 1) return [{ v: 1, cost: 0, j: 0 }];
      const o = [];
      for (let v = 2; v <= 6; v++) {
        const steps = Math.abs(v - d);
        let prev = Infinity;
        for (let j = 0; j <= jadeN; j++) {          // j = Jade Clover shifts spent on this die (each moves it 1 or 2)
          if (j > 0 && steps <= 2 * (j - 1)) break;
          const s2 = Math.max(0, steps - 2 * j);
          const cost = harp ? Math.ceil(s2 / 2) : s2;
          if (cost < prev) { o.push({ v, cost, j, jade: j > 0 }); prev = cost; }
        }
      }
      if (philN > 0) o.push({ v: 1, cost: 0, j: 0, phil: true });
      return o;
    });
    const bound = veil + philN + n - fixedSpend; // max shift spend that could possibly be affordable
    if (bound < 0) return null;
    const cache = new Map();
    const values = new Array(n);
    const chosen = new Array(n);
    let best = null;

    const rec = (i, cost, jadeUsed, philUsed, ckey) => {
      if (cost > bound) return;
      if (i === n) {
        let gen = cache.get(ckey);
        if (gen === undefined) {
          const r = assign(values, comps);
          gen = r ? r.gen : -1;
          cache.set(ckey, gen);
        }
        if (gen < 0) return;
        const philGain = philN - philUsed;
        const net = veil + philGain + gen - cost - fixedSpend;
        if (net < 0) return;
        if (!best || net > best.net || (net === best.net && cost < best.shiftCost)) {
          best = { net, shiftCost: cost, gen, philGain, values: values.slice(), opt: chosen.slice() };
        }
        return;
      }
      for (const o of opts[i]) {
        if (jadeUsed + o.j > jadeN) continue;
        if (o.phil && philUsed >= philN) continue;
        values[i] = o.v; chosen[i] = o;
        rec(i + 1, cost + o.cost, jadeUsed + o.j, philUsed + (o.phil ? 1 : 0), ckey + Math.pow(6, o.v - 1));
      }
    };
    rec(0, 0, 0, 0, 0);
    if (!best) return null;
    best.assignment = assign(best.values, comps);
    return best;
  }

  // Veilstones collected from dice alone (used for display only).
  function bestVeilFromDice(dice) { return sixGroups(dice, (1 << dice.length) - 1).n; }

  return { solve, satisfies, groupInfo, assign, bestVeilFromDice };
});
