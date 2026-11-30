const { solve } = require('../public/shared/solver.js');
let fails = 0;
function t(name, opts, expectOk, expectNet) {
  const r = solve(opts);
  const pass = r.ok === expectOk && (expectNet === undefined || (r.ok && r.plan.net === expectNet));
  if (!pass) fails++;
  console.log((pass ? 'PASS ' : 'FAIL ') + name, r.ok ? 'net=' + r.plan.net + ' shifts=' + r.plan.shiftCost + ' gen=' + r.plan.generated : r.error,
    r.ok ? r.plan.dice.map(d => `${d.orig}->${d.final}${d.role === 'cost' ? '[' + d.comp + ']' : d.role === 'veilstone' ? '[V]' : ''}`).join(' ') : '');
}
// Rulebook p.6 Veilstone Example: Metallic Dragon with 2 3 5 6 and two Veilstones -> exactly enough
t('Metallic Dragon 2356 v2', { dice: [2, 3, 5, 6], veil: 2, selection: ['metallic_dragon'] }, true, 0);
t('Metallic Dragon 2356 v1 (not enough)', { dice: [2, 3, 5, 6], veil: 1, selection: ['metallic_dragon'] }, false);
// p.6: roll 2 2 4 6, use the 6 as a Veilstone to shift a 2 to a 3 -> Crystal for Pyrite Golem
t('Pyrite Golem 2246 v0', { dice: [2, 2, 4, 6], veil: 0, selection: ['pyrite_golem'] }, true, 0);
// p.8 Forge Roll Example
t('Chaos Ring 2345', { dice: [2, 3, 4, 5], veil: 0, selection: ['chaos_ring'] }, true);
t('Wall of Stone 2355', { dice: [2, 3, 5, 5], veil: 0, selection: ['wall_of_stone'] }, true);
t('Oakenshield 2355 (no)', { dice: [2, 3, 5, 5], veil: 0, selection: ['oakenshield'] }, false);
t('Oakenshield 2155', { dice: [2, 1, 5, 5], veil: 0, selection: ['oakenshield'] }, true);
// p.8 with Veilstones
t('Manticore 1225 v1', { dice: [1, 2, 2, 5], veil: 1, selection: ['malachite_manticore'] }, true);
t('Drain Life 1235 v1', { dice: [1, 2, 3, 5], veil: 1, selection: ['drain_life'] }, true);
t('Airship 1235 v1 (no)', { dice: [1, 2, 3, 5], veil: 1, selection: ['airship'] }, false);
for (const x of [1, 3, 4, 5, 6]) t('Airship 1 3 5 +' + x + ' v1', { dice: [1, 3, 5, x], veil: 1, selection: ['airship'] }, true);
t('Airship 1 3 5 +2 v1 (no)', { dice: [1, 3, 5, 2], veil: 1, selection: ['airship'] }, false);
// p.10 Fireball: 1 2 6 6 + 1 Veilstone, empower 3 -> 12 damage
t('Fireball 1266 v1 emp3', { dice: [1, 2, 6, 6], veil: 1, selection: ['fireball'], empower: [3] }, true, 0);
t('Fireball 1266 v1 emp4 (no)', { dice: [1, 2, 6, 6], veil: 1, selection: ['fireball'], empower: [4] }, false);
// Jade Clover cost (Earth + Light) p.7
t('Jade Clover 5 2 6 5', { dice: [5, 2, 6, 5], veil: 0, selection: ['jade_clover'] }, true);
// Godstone
t('Divine Wrath 3333', { dice: [3, 3, 3, 3], veil: 0, selection: ['divine_wrath'] }, true);
t('Divine Wrath 3313', { dice: [3, 3, 1, 3], veil: 0, selection: ['divine_wrath'] }, true);
t('Divine Wrath 3343 v1', { dice: [3, 3, 4, 3], veil: 1, selection: ['divine_wrath'] }, true, 0);
t('Divine Wrath 3353 v1 (no)', { dice: [3, 3, 5, 3], veil: 1, selection: ['divine_wrath'] }, false);
t('Divine Wrath 3353 v1 harp', { dice: [3, 3, 5, 3], veil: 1, harp: true, selection: ['divine_wrath'] }, true, 0);
t('Divine Wrath 3353 v0 jade', { dice: [3, 3, 5, 3], veil: 0, jade: true, selection: ['divine_wrath'] }, true, 0);
t('Divine Wrath 2356 v0 phil (no)', { dice: [2, 3, 5, 6], veil: 0, phil: true, selection: ['divine_wrath'] }, false);
// Two cards: Spawn of Flame lets you play another
t('Spawn + Chaos Ring 2 2 3 6', { dice: [2, 2, 3, 6], veil: 0, selection: ['spawn_of_flame', 'chaos_ring'] }, true, 1);
t('Two cards without permission (no)', { dice: [2, 2, 3, 6], veil: 0, selection: ['chaos_ring', 'fireball'] }, false);
// Dimension Door frees two non-Godstone cards
t('DD + Wall + Leviathan', { dice: [4, 4, 4, 4], veil: 3, selection: ['dimension_door', 'wall_of_stone', 'leviathan'] }, true, 0);
t('DD + Titan (titan cannot be free)', { dice: [4, 4, 4, 4], veil: 3, selection: ['dimension_door', 'apocalypse_titan'] }, false);
// Titan at low life only costs a Veilstone
t('Titan low life', { dice: [2, 3, 5, 6], veil: 1, lowLife: true, selection: ['apocalypse_titan'] }, true);
// Elemental storm even empower
t('Elemental Storm odd empower (no)', { dice: [2, 3, 4, 5], veil: 5, selection: ['elemental_storm'], empower: [3] }, false);
t('Elemental Storm emp 2', { dice: [2, 3, 4, 5], veil: 5, selection: ['elemental_storm'], empower: [2] }, true, 3);
// Veilstone from leftover dice: 3+3 = six
t('Chaos ring 2 3 3 3 gets a V? 2,3 + leftover 3,3', { dice: [2, 3, 3, 3], veil: 0, selection: ['chaos_ring'] }, true, 1);
// Shifts can't make a 1
t('Fire from 3 needs a Veilstone (none)', { dice: [3, 4, 4, 4], veil: 0, selection: ['spawn_of_flame'] }, false);
t('Fire from 3 with one Veilstone', { dice: [3, 4, 4, 4], veil: 1, selection: ['spawn_of_flame'] }, true, 0);
console.log(fails ? fails + ' FAILED' : 'ALL PASSED');
