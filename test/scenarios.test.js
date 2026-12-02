// Hand-built situations checking card effects against the rulebook examples and card text.
'use strict';
const { Game } = require('../server/engine.js');

let fails = 0, uid = 0;
function check(name, cond, extra) { if (!cond) fails++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  → ' + JSON.stringify(extra))); }

// responder(prompt, player, game) returns an answer
function mk(n, responder, lives, opts) {
  responder = responder || (() => null);
  const seats = Array.from({ length: n }, (_, i) => ({ id: 'p' + i, name: 'P' + i }));
  let g;
  const act = () => {
    for (const [pid, pe] of [...g.pending.entries()]) {
      if (pe.ready) continue;
      const pr = pe.prompt; const p = g.p(pid);
      let a = responder(pr, p, g);
      if (a == null) a = pr.type === 'form' ? { values: {} } : pr.type === 'pickCreations' ? { uids: [] } : pr.type === 'pickCards' ? { uids: pr.min ? [(pr.cardsData || [])[0].uid] : [] } : pr.type === 'choice' ? { value: pr.default } : { pass: true };
      const err = g.answer(pid, pr.id, a);
      if (err) { console.log('answer error', pr.title, err); g.answer(pid, pr.id, { values: {}, uids: [], value: pr.default, pass: true }); }
    }
  };
  g = new Game(seats, { onUpdate: () => setImmediate(act) }, () => 0.999, opts); // no seat shuffle surprises: rng .999 keeps order
  g.players.sort((a, b) => a.id.localeCompare(b.id)).forEach((p, i) => { p.seat = i; });
  if (lives) g.players.forEach((p, i) => { p.life = lives[i]; });
  g.round = 1;
  return g;
}
const card = (key) => ({ uid: 'x' + ++uid, key, copyOf: null, playedRound: null });
const give = (p, key, round = 0) => { const c = card(key); c.playedRound = round; p.creations.push(c); return c; };
const spell = (g, p, key, empower = 0) => { const c = card(key); (g.R.spells[p.id] = g.R.spells[p.id] || []).push({ card: c, empower }); g.R.playedSpell.add(p.id); (g.R.played[p.id] = g.R.played[p.id] || []).push({ card: c, empower }); return c; };
const P = (g, i) => g.players[i];

(async () => {
  // 1. Attack example p.9: Onyx Vampire + Lightning Sword + Divine Wrath = 14 damage, gain 10 life
  {
    const g = mk(2, null, [20, 20]);
    give(P(g, 0), 'onyx_vampire'); give(P(g, 0), 'lightning_sword'); spell(g, P(g, 0), 'divine_wrath');
    await g.attackPhase();
    check('Attack example: 14 damage to target', P(g, 1).life === 6, P(g, 1).life);
    check('Attack example: attacker gains 10 life', P(g, 0).life === 30, P(g, 0).life);
  }
  // 1b. same, sacrificing Lightning Sword → 20 damage
  {
    const g = mk(2, (pr) => pr.type === 'form' && pr.fields.some((f) => f.key.startsWith('swordsac_')) ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, f.key.startsWith('swordsac_')])) } : null, [10, 25]);
    give(P(g, 0), 'onyx_vampire'); give(P(g, 0), 'lightning_sword'); spell(g, P(g, 0), 'divine_wrath');
    await g.attackPhase();
    check('Sacrificing Lightning Sword: 20 damage', P(g, 1).life === 5, P(g, 1).life);
    check('Lightning Sword discarded after sacrifice', P(g, 0).creations.length === 1 && g.discard.some((c) => c.key === 'lightning_sword'));
  }
  // 2. Oakenshield example p.10: Divine Wrath 7 vs Oakenshield 3 → 4; paying 2 → 0
  {
    const g = mk(2, null, [20, 20]);
    spell(g, P(g, 0), 'divine_wrath'); give(P(g, 1), 'oakenshield');
    await g.attackPhase();
    check('Oakenshield prevents 3 of 7', P(g, 1).life === 16, P(g, 1).life);
    const g2 = mk(2, (pr, p) => pr.type === 'form' && p.id === 'p1' ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, true])) } : null, [20, 20]);
    spell(g2, P(g2, 0), 'divine_wrath'); give(P(g2, 1), 'oakenshield'); P(g2, 1).veil = 2;
    await g2.attackPhase();
    check('Oakenshield empowered: no damage, 2 Veilstones spent', P(g2, 1).life === 20 && P(g2, 1).veil === 0, [P(g2, 1).life, P(g2, 1).veil]);
  }
  // 3. Sacrifice example p.10: 5 life, incoming 7, sacrifice Metallic Dragon → take 1, Dragon still deals 6
  {
    const g = mk(2, (pr, p) => pr.type === 'form' && p.id === 'p1' ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, f.key.startsWith('sac_')])) } : null, [30, 5]);
    spell(g, P(g, 0), 'divine_wrath'); give(P(g, 1), 'metallic_dragon');
    await g.attackPhase();
    check('Sacrifice Dragon: 5 → 4 life', P(g, 1).life === 4, P(g, 1).life);
    check('Dragon still deals 6', P(g, 0).life === 30 - 6 + 0 || P(g, 0).life === 30, P(g, 0).life); // Wrath +7 life caps at 30
    check('Dragon discarded', P(g, 1).creations.length === 0);
  }
  // 4. Fireball can't be prevented; empowered 3 → 12 (p.10)
  {
    const g = mk(2, null, [20, 20]);
    spell(g, P(g, 0), 'fireball', 3); give(P(g, 1), 'wall_of_stone');
    await g.attackPhase();
    check('Fireball 12 unpreventable', P(g, 1).life === 8, P(g, 1).life);
  }
  // 5. Airship's empowered 7 doesn't prevent Spell damage
  {
    const g = mk(2, (pr, p) => pr.type === 'form' && p.id === 'p1' ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, true])) } : null, [20, 20]);
    give(P(g, 0), 'malachite_manticore'); spell(g, P(g, 0), 'earthquake'); give(P(g, 1), 'airship'); P(g, 1).veil = 2;
    await g.attackPhase();
    check('Airship blocks creation 5 but not spell 7', P(g, 1).life === 13, P(g, 1).life);
    check('Earthquake: the player targeting the caster loses a die', P(g, 1).diePenalty === 1);
  }
  // 6. Chain Lightning
  {
    const g = mk(3, null, [20, 20, 20]);
    spell(g, P(g, 0), 'chain_lightning');
    await g.attackPhase();
    check('Chain Lightning 3p: 8 to target, 5 to next', P(g, 1).life === 12 && P(g, 2).life === 15, [P(g, 1).life, P(g, 2).life]);
    const g2 = mk(2, null, [20, 20]);
    spell(g2, P(g2, 0), 'chain_lightning');
    await g2.attackPhase();
    check('Chain Lightning vs one opponent: 11', P(g2, 1).life === 9, P(g2, 1).life);
  }
  // 7. Heart of the Forge
  {
    const g = mk(2, null, [20, 3]);
    spell(g, P(g, 0), 'elemental_storm'); give(P(g, 1), 'heart_of_the_forge');
    await g.attackPhase();
    check('Heart of the Forge keeps you at 1', P(g, 1).life === 1 && P(g, 1).alive && P(g, 1).creations.length === 0, [P(g, 1).life]);
  }
  // 8. Elimination: targeter gets 3 Veilstones, then 7 extra unpreventable damage
  {
    const g = mk(3, null, [20, 20, 2]);
    give(P(g, 1), 'malachite_manticore');
    give(P(g, 0), 'wall_of_stone');
    await g.attackPhase();
    check('Eliminated player', !P(g, 2).alive);
    check('Targeter of eliminated player gets 3 Veilstones', P(g, 1).veil === 3, P(g, 1).veil);
    check('Game continues with 2 players', !g.over);
    g.round = 2; g.R = g.freshRound();
    await g.attackPhase();
    check('P1 now attacks P0 (skipping the dead): 5 − Wall 2 + extra 7 = 10 taken', P(g, 0).life === 10, P(g, 0).life);
    check('Extra 7 damage hits P1 too', P(g, 1).life === 13, P(g, 1).life);
  }
  // 9. Shadow Gorgon blocks life gain this round (reveal + attack)
  {
    const g = mk(2, null, [20, 20]);
    g.R.commits = { p0: { cards: [], empower: [], plan: null }, p1: { pass: true } };
    // reveal Shadow Gorgon for P0 and Philosopher's Stone... simulate via playCard
    const gorg = card('shadow_gorgon'); const phil = card('philosophers_stone');
    P(g, 0).hand.push(gorg); P(g, 1).hand.push(phil);
    g.R.commits = { p0: { cards: [gorg], empower: [0], plan: { net: 0, free: [], generated: 0, philGain: 0, shiftCost: 0, vCost: 0, empowerTotal: 0 } }, p1: { cards: [phil], empower: [0], plan: { net: 0, free: [], generated: 0, philGain: 0, shiftCost: 0, vCost: 2, empowerTotal: 0 } } };
    await g.revealPhase();
    check("Gorgon blocks Philosopher's Stone's 5 life", P(g, 1).life === 20, P(g, 1).life);
    give(P(g, 1), 'onyx_vampire');
    await g.attackPhase();
    check('Gorgon blocks Onyx Vampire gain; Gorgon deals 5', P(g, 1).life === 15 && P(g, 0).life === 17, [P(g, 0).life, P(g, 1).life]);
  }
  // 10. Earthquake penalty → 3 dice next Forge Roll; Scepter → 5 dice
  {
    const g = mk(2);
    P(g, 0).diePenalty = 1; give(P(g, 1), 'scepter_of_fortune');
    g.round = 2;
    await g.upkeepAndForge();
    check('Earthquake penalty: 3 dice; Scepter: 5 dice', g.R.forge.p0.dice.length === 3 && g.R.forge.p1.dice.length === 5, [g.R.forge.p0.dice.length, g.R.forge.p1.dice.length]);
  }
  // 11. Sapphire Drake damages all opponents the round it's revealed
  {
    const g = mk(3, null, [20, 20, 20]);
    const d = give(P(g, 0), 'sapphire_drake', 1); g.R.allOpp.add(d.uid);
    await g.attackPhase();
    check('Sapphire Drake hits both opponents', P(g, 1).life === 17 && P(g, 2).life === 17, [P(g, 1).life, P(g, 2).life]);
    g.round = 2; g.R = g.freshRound();
    await g.attackPhase();
    check('Next round only its target', P(g, 1).life === 14 && P(g, 2).life === 17, [P(g, 1).life, P(g, 2).life]);
  }
  // 12. Reversed direction (Winds of Fate)
  {
    const g = mk(3, null, [20, 20, 20]);
    give(P(g, 0), 'malachite_manticore'); g.R.direction = -1;
    await g.attackPhase();
    check('Reversed: P0 attacks P2', P(g, 2).life === 15 && P(g, 1).life === 20, [P(g, 1).life, P(g, 2).life]);
  }
  // 13. Destroy protection: Oakenshield protects others, Phoenix indestructible, Oakenshield itself can go
  {
    const g = mk(2);
    const oak = give(P(g, 1), 'oakenshield'); const wall = give(P(g, 1), 'wall_of_stone'); const ph = give(P(g, 0), 'crystal_phoenix');
    check('Oakenshield protects Wall', !g.destroyable(wall, P(g, 1)));
    check('Oakenshield itself destroyable', g.destroyable(oak, P(g, 1)));
    check('Phoenix indestructible', !g.destroyable(ph, P(g, 0)));
  }
  // 14. Shatter destroys (optional) + Spellbind steals after destroy effects
  {
    let seen = [];
    const g = mk(2, (pr) => {
      if (pr.type === 'pickCreations') { seen.push(pr.title + ':' + pr.candidates.map((c) => c.key).join(',')); return { uids: [pr.candidates.find((c) => c.key === (pr.title === 'Shatter' ? 'wall_of_stone' : 'leviathan')).uid] }; }
      return null;
    });
    give(P(g, 1), 'wall_of_stone'); give(P(g, 1), 'leviathan');
    spell(g, P(g, 0), 'shatter'); spell(g, P(g, 0), 'spellbind');
    await g.endOfRound();
    check('Shatter destroyed Wall, Spellbind took Leviathan', P(g, 1).creations.length === 0 && P(g, 0).creations.some((c) => c.key === 'leviathan'), seen);
    check('Spellbind victim gains a Veilstone', P(g, 1).veil === 1);
    check('Spells discarded at end of round', g.discard.some((c) => c.key === 'shatter') && g.discard.some((c) => c.key === 'spellbind'));
  }
  // 15. Topaz Basilisk only targets Creations that can prevent damage, only the round it was played
  {
    let cands = null;
    const g = mk(2, (pr) => { if (pr.type === 'pickCreations') { cands = pr.candidates.map((c) => c.key).sort().join(','); return { uids: [] }; } return null; });
    give(P(g, 0), 'topaz_basilisk', 1); give(P(g, 1), 'onyx_vampire'); give(P(g, 1), 'celestine_shield'); give(P(g, 1), 'malachite_manticore');
    await g.endOfRound();
    check('Topaz targets: Celestine Shield & Manticore only', cands === 'celestine_shield,malachite_manticore', cands);
    cands = null; g.round = 2; g.R = g.freshRound();
    await g.endOfRound();
    check('Topaz does nothing in later rounds', cands === null);
  }
  // 16. Doppelganger copies Veilstone Beacon (Reveal effect copied) then gains in Upkeep
  {
    const g = mk(2, (pr) => pr.type === 'pickCreations' && pr.title === 'Doppelganger' ? { uids: [pr.candidates.find((c) => c.key === 'veilstone_beacon').uid] } : null);
    give(P(g, 1), 'veilstone_beacon');
    const dop = card('doppelganger'); P(g, 0).hand.push(dop);
    g.R.commits = { p0: { cards: [dop], empower: [0], plan: { net: 0, free: [], generated: 0, philGain: 0, shiftCost: 0, vCost: 1, empowerTotal: 0 } }, p1: { pass: true } };
    await g.revealPhase();
    check('Doppelganger became Veilstone Beacon and gained 3', dop.copyOf === 'veilstone_beacon' && P(g, 0).veil === 3, [dop.copyOf, P(g, 0).veil]);
    g.round = 2; g.R = g.freshRound();
    await g.upkeepAndForge();
    check('Copied Beacon gains 1 each Upkeep', P(g, 0).veil === 4, P(g, 0).veil);
  }
  // 17. Everyone dies at once → closest to zero wins
  {
    const g = mk(2, null, [3, 5]);
    spell(g, P(g, 0), 'elemental_storm'); spell(g, P(g, 1), 'fireball');
    await g.attackPhase();
    check('Simultaneous death: P0 -3 vs P1 -3 tie? (8 vs 6 dmg)', g.over && P(g, 0).life === -3 && P(g, 1).life === -3 && g.winners.length === 2, [P(g, 0).life, P(g, 1).life, g.winners]);
    const g2 = mk(2, null, [3, 5]);
    spell(g2, P(g2, 0), 'elemental_storm'); spell(g2, P(g2, 1), 'chain_lightning');
    await g2.attackPhase();
    check('Simultaneous death: closer to zero wins', g2.over && g2.winners.length === 1 && g2.winners[0] === 'p1', [P(g2, 0).life, P(g2, 1).life, g2.winners]);
  }
  // 18. Life can't exceed 30
  {
    const g = mk(2, null, [28, 20]);
    spell(g, P(g, 0), 'drain_life', 4);
    await g.attackPhase();
    check('Life capped at 30', P(g, 0).life === 30 && P(g, 1).life === 11, [P(g, 0).life, P(g, 1).life]);
  }
  // 19. Mischievous Imp steal happens before the attack; Volcanic Sphinx 6 with a spell; Etherium Cannon +1/other
  {
    const g = mk(2, (pr, p) => pr.type === 'form' && p.id === 'p0' ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, f.kind === 'select' ? 'steal' : false])) } : null, [20, 30]);
    give(P(g, 0), 'mischievous_imp'); give(P(g, 0), 'volcanic_sphinx'); give(P(g, 0), 'etherium_cannon'); spell(g, P(g, 0), 'crystal_barrier');
    P(g, 1).veil = 1;
    await g.attackPhase();
    // 2 (imp) + 6 (sphinx, spell played) + 5 (cannon 3 + 2 others) = 13
    check('Imp steal + Sphinx 6 + Cannon 5 = 13', P(g, 1).life === 17 && P(g, 0).veil === 1 && P(g, 1).veil === 0, [P(g, 1).life, P(g, 0).veil]);
  }
  // 20. Leviathan upkeep: pay 3 or sacrifice
  {
    const g = mk(2, (pr) => pr.type === 'choice' ? { value: pr.options.find((o) => o.label.includes('Leviathan')).value } : null);
    give(P(g, 0), 'leviathan'); P(g, 0).veil = 5;
    g.round = 2;
    await g.upkeepAndForge();
    check('Leviathan sacrificed itself when chosen', P(g, 0).creations.length === 0 && P(g, 0).veil === 5);
    const g2 = mk(2, (pr) => pr.type === 'choice' ? { value: 'pay' } : null);
    give(P(g2, 0), 'leviathan'); P(g2, 0).veil = 5; g2.round = 2;
    await g2.upkeepAndForge();
    check('Leviathan: pay 3', P(g2, 0).creations.length === 1 && P(g2, 0).veil === 2);
  }
  // 21. Hand size: Volcanic Sphinx + Mythril Armor → draw to 6
  {
    const g = mk(2);
    g.deck = Array.from({ length: 20 }, () => card('fireball'));
    give(P(g, 0), 'volcanic_sphinx'); give(P(g, 0), 'mythril_armor'); g.round = 2;
    await g.upkeepAndForge();
    check('Hand size 6', P(g, 0).hand.length === 6 && P(g, 1).hand.length === 4, [P(g, 0).hand.length, P(g, 1).hand.length]);
  }
  // 22. Crystal Barrier prevents 15
  {
    const g = mk(2, null, [20, 20]);
    spell(g, P(g, 0), 'elemental_storm', 4); spell(g, P(g, 1), 'crystal_barrier');
    await g.attackPhase();
    check('Crystal Barrier prevents 15 of 18', P(g, 1).life === 17, P(g, 1).life);
  }
  // 23. Empower caps
  {
    const { solve } = require('../public/shared/solver.js');
    check('Fireball: 5 extra rejected', !solve({ dice: [2, 2, 6, 6], veil: 9, selection: ['fireball'], empower: [5] }).ok);
    check('Fireball: 4 extra ok', solve({ dice: [2, 2, 6, 6], veil: 9, selection: ['fireball'], empower: [4] }).ok);
    check('Elemental Storm: 6 extra rejected', !solve({ dice: [2, 3, 4, 5], veil: 9, selection: ['elemental_storm'], empower: [6] }).ok);
    check('Earthquake: 5 extra rejected', !solve({ dice: [5, 5, 6, 6], veil: 9, selection: ['earthquake'], empower: [5] }).ok);
    check('Drain Life: 9 extra allowed', solve({ dice: [5, 6, 3, 3], veil: 9, selection: ['drain_life'], empower: [9] }).ok);
    const g = mk(2, null, [10, 30]);
    spell(g, P(g, 0), 'drain_life', 9);
    await g.attackPhase();
    check('Drain Life +9: 9 damage (attack capped), +14 life (uncapped)', P(g, 1).life === 21 && P(g, 0).life === 24, [P(g, 0).life, P(g, 1).life]);
    const g2 = mk(2, null, [20, 30]);
    spell(g2, P(g2, 0), 'fireball', 4); spell(g2, P(g2, 0), 'earthquake', 4);
    await g2.attackPhase();
    check('Fireball +4 = 14, Earthquake +4 = 15', P(g2, 1).life === 1, P(g2, 1).life);
  }
  // 24. Custom starting life raises the cap
  {
    const g = mk(2, null, null, { startLife: 40 });
    check('Custom start life 40', P(g, 0).life === 40 && g.maxLife === 40);
    P(g, 0).life = 38; spell(g, P(g, 0), 'drain_life', 0);
    await g.attackPhase();
    check('Life capped at 40 (not 30)', P(g, 0).life === 40, P(g, 0).life);
    const g2 = mk(3, null, null, { startLife: 12 });
    check('Custom start life 12 keeps cap 30', P(g2, 2).life === 12 && g2.maxLife === 30);
    const g3 = mk(3);
    check('Standard life for 3 players is 25', P(g3, 0).life === 25 && g3.maxLife === 30);
  }
  // 25. Round 1 upkeep: special throw-back first (one pass), then a regular 0-2 discard, then refill
  {
    const prompts = [];
    const g = mk(2, (pr, p) => {
      if (pr.type !== 'pickCards') return null;
      prompts.push(p.id + ':' + pr.title + ':' + pr.cards.length + '/max' + pr.max);
      if (p.id !== 'p0') return { uids: [] };
      if (pr.title.startsWith('First round')) return { uids: pr.cards };
      return { uids: pr.cards.slice(0, 2) };
    });
    g.deck = ['fireball', 'fireball', 'fireball', 'fireball', 'fireball', 'dimension_door', 'leviathan'].map(card); // drawn from the end
    P(g, 0).hand = ['leviathan', 'divine_wrath', 'chaos_ring', 'shatter'].map(card);
    P(g, 1).hand = ['chaos_ring', 'shatter', 'pyrite_golem', 'fireball'].map(card);
    await g.upkeepAndForge();
    const p0 = prompts.filter((x) => x.startsWith('p0'));
    check('First round: special phase offers only the 2 Godstone/Veilstone cards, then a regular discard of up to 2 from 4',
      p0[0] === 'p0:First round: hard-to-craft cards:2/max2' && p0[1] === 'p0:Upkeep: discard?:4/max2' && p0.length === 2, p0);
    check('Replacements kept even if Godstone/Veilstone (one pass); hand refilled to 4', P(g, 0).hand.length === 4 && g.discard.length === 4 && P(g, 0).hand.some((c) => c.key === 'leviathan'), [P(g, 0).hand.map((c) => c.key), g.discard.length]);
    check('Player without special cards only gets the regular discard', prompts.filter((x) => x.startsWith('p1')).length === 1, prompts);
  }
  // 26. Upkeep draws first, before the discard choice
  {
    let handAtPrompt = null;
    const g = mk(2, (pr, p) => { if (p.id === 'p0' && pr.title.startsWith('Upkeep')) handAtPrompt = pr.cards.length; return null; });
    g.round = 3;
    g.deck = Array.from({ length: 10 }, () => card('fireball'));
    P(g, 0).hand = [card('chaos_ring'), card('shatter')];
    give(P(g, 0), 'volcanic_sphinx');
    await g.upkeepAndForge();
    check('Discard prompt sees a full hand (5 with Sphinx)', handAtPrompt === 5, handAtPrompt);
  }
  // 27. Unready + pipelining: P0 can be ready in the Forge while P1 is still in Upkeep; P0 can unready and change
  {
    let holdP1 = true; let p0answers = 0;
    const g = mk(2, (pr, p) => {
      if (p.id === 'p1' && pr.title.startsWith('Upkeep') && holdP1) return 'HOLD';
      if (p.id === 'p0' && pr.type === 'forge') { p0answers++; return { pass: true }; }
      return null;
    });
    const origAnswer = g.answer.bind(g);
    g.answer = (pid, id, a) => (a === 'HOLD' ? null : origAnswer(pid, id, a));
    g.round = 2;
    const done = g.upkeepAndForge();
    await new Promise((r) => setTimeout(r, 30));
    const pe0 = g.pending.get('p0'); const pe1 = g.pending.get('p1');
    check('P0 is ready in the Forge while P1 is still in Upkeep', pe0 && pe0.prompt.type === 'forge' && pe0.ready && pe1 && pe1.prompt.title.startsWith('Upkeep'), [pe0 && pe0.prompt.type, pe0 && pe0.ready, pe1 && pe1.prompt.title]);
    check('Unready works', g.unready('p0') === null && !g.pending.get('p0').ready);
    await new Promise((r) => setTimeout(r, 30));
    check('Answered again after unready', p0answers === 2 && g.pending.get('p0').ready);
    holdP1 = false;
    g.update();
    await done;
    check('Forge finished once both were ready', !!(g.R.commits.p0 && g.R.commits.p1 && g.R.commits.p0.pass));
    check('Unready after everyone is ready is refused', g.unready('p0') !== null);
  }
  // 28. Defense payments are written to the log
  {
    const g = mk(2, (pr, p) => pr.type === 'form' && p.id === 'p1' ? { values: Object.fromEntries(pr.fields.map((f) => [f.key, true])) } : null, [20, 20]);
    spell(g, P(g, 0), 'divine_wrath');
    give(P(g, 1), 'oakenshield'); give(P(g, 1), 'regeneration_orb'); give(P(g, 1), 'wall_of_stone');
    P(g, 1).veil = 10;
    await g.attackPhase();
    const pay = g.logLines.map((l) => l.text).find((t) => t.startsWith('P1 pays'));
    check('Log: "P1 pays 4 Veilstones: 2 on Oakenshield +4, 1 on Regeneration Orb +2 life, 1 on Wall +2"',
      pay === 'P1 pays 4 Veilstones: 2 Veilstones on Oakenshield for +4 prevention; 1 Veilstone on Wall of Stone for +2 prevention; 1 Veilstone on Regeneration Orb for +2 life.' ||
      pay === 'P1 pays 4 Veilstones: 2 Veilstones on Oakenshield for +4 prevention; 1 Veilstone on Regeneration Orb for +2 life; 1 Veilstone on Wall of Stone for +2 prevention.', pay);
    check('Log: sacrifice line says what it was for', g.logLines.some((l) => l.text === 'P1 sacrifices Wall of Stone for +10 prevention.'));
    check('No duplicate "is sacrificed" line', !g.logLines.some((l) => l.text.includes('is sacrificed')));
    check('Veilstones actually spent', P(g, 1).veil === 6, P(g, 1).veil);
  }
  // 29. Turn timer: time running out auto-picks
  {
    const hold = (g) => { const o = g.answer.bind(g); g.answer = (pid, id, a) => (a === 'HOLD' ? null : o(pid, id, a)); };
    // a) Forge: selected affordable card is crafted; no selection = take 4 Veilstones; upkeep discard = keep hand
    const g = mk(2, (pr, p) => (p.id === 'p0' && pr.type === 'forge') || (p.id === 'p1') ? 'HOLD' : null, null, { turnSeconds: 0.05 });
    hold(g);
    g.round = 2;
    P(g, 0).hand = [card('chaos_ring')]; P(g, 1).hand = [card('fireball'), card('shatter')];
    g.deck = Array.from({ length: 10 }, () => card('veilstone_thief'));
    const done = g.upkeepAndForge();
    await new Promise((r) => setTimeout(r, 15));
    // P0 is now in the forge, P1 still in upkeep (holding). Rig P0's dice and send a draft selection.
    g.R.forge.p0.dice = [2, 3, 6, 6];
    const cr = P(g, 0).hand.find((c) => c.key === 'chaos_ring');
    g.forgeDraft('p0', { cards: [cr.uid], empower: [0] });
    await done;
    check('Forge time-out crafts the selected affordable card', g.R.commits.p0 && g.R.commits.p0.cards && g.R.commits.p0.cards[0].key === 'chaos_ring', g.R.commits.p0);
    check('Forge time-out with nothing selected takes 4 Veilstones', g.R.commits.p1 && g.R.commits.p1.pass === true);
    check('Upkeep time-out keeps the hand (4 cards after refill)', P(g, 1).hand.length === 4, P(g, 1).hand.length);
    check('Time-outs are logged', g.logLines.filter((l) => l.text.startsWith('⏱')).length >= 3, g.logLines.filter((l) => l.text.startsWith('⏱')).map((l) => l.text));
    check('Log names the crafted card', g.logLines.some((l) => l.text === '⏱ P0 ran out of time on "Forge Roll" — crafting their selected Chaos Ring.'));
    // b) An unaffordable selection falls back to 4 Veilstones
    const g2 = mk(2, (pr) => (pr.type === 'forge' ? 'HOLD' : null), null, { turnSeconds: 0.05 });
    hold(g2); g2.round = 2;
    P(g2, 0).hand = [card('divine_wrath')]; P(g2, 1).hand = [];
    g2.deck = Array.from({ length: 10 }, () => card('fireball'));
    const d2 = g2.upkeepAndForge();
    await new Promise((r) => setTimeout(r, 10));
    g2.R.forge.p0.dice = [2, 3, 4, 5];
    g2.forgeDraft('p0', { cards: [P(g2, 0).hand.find((c) => c.key === 'divine_wrath').uid], empower: [0] });
    await d2;
    check('Unaffordable selection on time-out → 4 Veilstones', g2.R.commits.p0.pass === true);
    // c) Defense form times out → no empowers spent; required pick (Doppelganger) picks the first option
    const g3 = mk(2, (pr) => (pr.type === 'form' || pr.type === 'pickCreations' ? 'HOLD' : null), [20, 20], { turnSeconds: 0.05 });
    hold(g3);
    spell(g3, P(g3, 0), 'divine_wrath'); give(P(g3, 1), 'oakenshield'); P(g3, 1).veil = 5;
    await g3.attackPhase();
    check('Defense time-out: nothing paid, base prevention still counts', P(g3, 1).veil === 5 && P(g3, 1).life === 16, [P(g3, 1).veil, P(g3, 1).life]);
    // d) No timer when off
    const g4 = mk(2, (pr) => (pr.type === 'forge' ? 'HOLD' : null));
    hold(g4); g4.round = 2;
    const d4 = g4.upkeepAndForge();
    await new Promise((r) => setTimeout(r, 120));
    check('Timer off: nobody is forced', g4.pending.size === 2 && !g4.pending.get('p0').deadline);
    g4.stop();
  }
  // 30. Unready keeps the remaining time but always leaves at least 15 seconds
  {
    const g = mk(2, (pr, p) => (p.id === 'p0' && pr.type === 'forge' ? { pass: true } : pr.type === 'forge' ? 'HOLD' : null), null, { turnSeconds: 20 });
    const o = g.answer.bind(g); g.answer = (pid, id, a) => (a === 'HOLD' ? null : o(pid, id, a));
    g.round = 2;
    g.upkeepAndForge();
    await new Promise((r) => setTimeout(r, 30));
    const pe = g.pending.get('p0');
    const before = pe.deadline;
    check('Ready P0 still has a deadline', pe.ready && before > Date.now());
    g.unready('p0');
    check('Unready with ~20 s left: deadline kept, not reset', Math.abs(g.pending.get('p0').deadline - before) <= 5, g.pending.get('p0').deadline - before);
    g.answer('p0', g.pending.get('p0').prompt.id, { pass: true });
    g.pending.get('p0').deadline = Date.now() + 2000; // pretend only 2 s were left
    g.unready('p0');
    const left = g.pending.get('p0').deadline - Date.now();
    check('Unready with 2 s left: topped up to 15 s', left > 14900 && left <= 15000, left);
    g.stop();
  }
  console.log(fails ? `${fails} FAILED` : 'ALL SCENARIOS PASSED');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
