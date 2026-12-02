// Plays many full games with random-but-legal bots to shake out crashes, hangs and lost cards.
'use strict';
const { Game } = require('../server/engine.js');
const { solve } = require('../public/shared/solver.js');
const { BY_KEY } = require('../public/shared/cards.js');

function mulberry32(a) { return function () { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

const TIMER = !!process.env.TIMER;
function runGame(seed, nPlayers) {
  return new Promise((resolve, reject) => {
    const rnd = mulberry32(seed);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const seats = Array.from({ length: nPlayers }, (_, i) => ({ id: 'p' + i, name: 'Bot' + i }));
    let game;
    let steps = 0;
    const stats = { cardsPlayed: {}, prompts: {} };
    const act = () => {
      if (!game || game.over) return;
      for (const [pid, pe] of [...game.pending.entries()]) {
        const pr = pe.prompt;
        if (TIMER && !pe.ready) { if (pe.skipDecided === undefined) pe.skipDecided = rnd() < 0.35; if (pe.skipDecided) continue; } // let the turn timer decide
        if (pe.ready) {
          // occasionally take a ready answer back, then answer again later
          if (!game.p(pid).conceded && !pe.gate.done && rnd() < 0.05 && (stats.unready = (stats.unready || 0) + 1) < 400) { const e = game.unready(pid); if (e) return reject(new Error('unready failed: ' + e)); }
          continue;
        }
        const p = game.p(pid);
        stats.prompts[pr.type] = (stats.prompts[pr.type] || 0) + 1;
        if (seed % 4 === 0 && rnd() < 0.02 && !p.conceded) { game.concede(pid); continue; }
        if (++steps > 20000) return reject(new Error('too many steps (hang?) seed ' + seed));
        let ans;
        switch (pr.type) {
          case 'pickCards': {
            const pool = pr.cardsData ? pr.cardsData.map((c) => c.uid) : pr.cards;
            const n = Math.max(pr.min || 0, Math.floor(rnd() * ((pr.max || 0) + 1)));
            const sh = pool.slice().sort(() => rnd() - 0.5);
            ans = { uids: sh.slice(0, Math.min(n, sh.length)) };
            break;
          }
          case 'choice': ans = { value: pick(pr.options.filter((o) => !o.disabled)).value }; break;
          case 'pickCreations': {
            const n = Math.max(pr.min, Math.floor(rnd() * (pr.max + 1)));
            ans = { uids: pr.candidates.slice().sort(() => rnd() - 0.5).slice(0, n).map((c) => c.uid) };
            break;
          }
          case 'form': {
            const values = {};
            for (const f of pr.fields) values[f.key] = f.kind === 'check' ? rnd() < 0.5 : pick(f.options).value;
            ans = { values };
            break;
          }
          case 'thief': {
            const take = {}; let left = 4;
            for (const q of pr.players) { const k = Math.min(left, Math.floor(rnd() * (q.veil + 1))); take[q.id] = k; left -= k; }
            ans = { take };
            break;
          }
          case 'forge': {
            const f = game.R.forge[pid];
            while (f.rerolls > 0 && rnd() < 0.5) game.forgeAction(pid, { type: 'reroll', index: Math.floor(rnd() * f.dice.length) });
            const hand = p.hand;
            const opts = [];
            const ctx = { dice: f.dice, veil: p.veil, harp: pr.harp, jade: pr.jade, phil: pr.phil, lowLife: p.life <= 5 };
            for (const c of hand) {
              const emp = BY_KEY[c.key].type === 'spell' && ['fireball', 'earthquake', 'drain_life'].includes(c.key) ? Math.floor(rnd() * 3) : c.key === 'elemental_storm' ? 2 * Math.floor(rnd() * 2) : 0;
              if (solve(Object.assign({ selection: [c.key], empower: [emp] }, ctx)).ok) opts.push({ cards: [c.uid], empower: [emp] });
              for (const d of hand) if (d !== c) {
                if (solve(Object.assign({ selection: [c.key, d.key], empower: [0, 0] }, ctx)).ok) opts.push({ cards: [c.uid, d.uid], empower: [0, 0] });
                for (const e of hand) if (e !== c && e !== d && solve(Object.assign({ selection: [c.key, d.key, e.key], empower: [0, 0, 0] }, ctx)).ok) opts.push({ cards: [c.uid, d.uid, e.uid], empower: [0, 0, 0] });
              }
            }
            ans = opts.length && rnd() < 0.9 ? pick(opts) : { pass: true };
            if (ans.cards) for (const u of ans.cards) { const k = hand.find((c) => c.uid === u).key; stats.cardsPlayed[k] = (stats.cardsPlayed[k] || 0) + 1; }
            break;
          }
          default: return reject(new Error('unknown prompt ' + pr.type));
        }
        let err = game.answer(pid, pr.id, ans);
        if (err) {
          // forms may exceed Veilstones at random: retry with defaults
          err = game.answer(pid, pr.id, pr.type === 'form' ? { values: {} } : pr.type === 'forge' ? { pass: true } : pr.type === 'thief' ? { take: {} } : ans);
          if (err) return reject(new Error(`bot answer rejected (${pr.type}): ${err} seed ${seed}`));
        }
      }
    };
    game = new Game(seats, { onUpdate: () => setImmediate(act) }, rnd, TIMER ? { turnSeconds: 0.005 } : {});
    const origLog = game.log.bind(game);
    game.log = (t) => { if (t.includes('engine error')) reject(new Error(t)); origLog(t); };
    game.start();
    const iv = setInterval(() => {
      if (game.phase === 'error') { clearInterval(iv); reject(new Error('engine error seed ' + seed + ': ' + game.logLines.slice(-3).map((l) => l.text).join(' | '))); }
      if (game.phase === 'gameover') {
        clearInterval(iv);
        // card conservation check
        const all = [...game.deck, ...game.discard];
        for (const p of game.players) all.push(...p.hand, ...p.creations);
        for (const id of Object.keys(game.R.spells)) all.push(...game.R.spells[id].map((s) => s.card));
        const uids = new Set(all.map((c) => c.uid));
        if (all.length !== 52 || uids.size !== 52) return reject(new Error(`card count ${all.length}/${uids.size} seed ${seed}`));
        for (const p of game.players) if (p.veil < 0) return reject(new Error('negative veil seed ' + seed));
        for (const p of game.players) if (p.life > 30) return reject(new Error('life > 30 seed ' + seed));
        resolve({ rounds: game.round, winners: game.winners, stats, game });
      }
    }, 1);
  });
}

(async () => {
  const N = +process.argv[2] || 300;
  let rounds = 0; const played = {}; const prompts = {}; let unready = 0;
  const t = Date.now();
  for (let i = 0; i < N; i++) {
    const n = 2 + (i % 3);
    const r = await runGame(1000 + i, n);
    rounds += r.rounds; unready += r.stats.unready || 0;
    for (const [k, v] of Object.entries(r.stats.cardsPlayed)) played[k] = (played[k] || 0) + v;
    for (const [k, v] of Object.entries(r.stats.prompts)) prompts[k] = (prompts[k] || 0) + v;
    if (i === 0) console.log(r.game.logLines.slice(0, 60).map((l) => `[r${l.round}] ${l.text}`).join('\n'));
  }
  console.log(`\n${N} games OK, avg ${(rounds / N).toFixed(1)} rounds, ${(Date.now() - t) / 1000}s`);
  const never = Object.keys(BY_KEY).filter((k) => !played[k]);
  console.log('cards never played:', never.length ? never.join(', ') : 'none');
  console.log('prompt types seen:', JSON.stringify(prompts), 'unreadies:', unready);
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
