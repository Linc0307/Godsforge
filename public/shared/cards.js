// Card data for every card in the deck (33 Creations + 19 Spells = 52 cards).
// Shared by the server (rules engine) and the browser (card rendering).
//
// Cost components:
//   2,3,4,5            Fire, Air, Water, Earth (one die showing the number, or dice adding up to it)
//   '9+','10+','11+'   Feywood, Bloodstone, Mythril (two or more dice adding up to at least that)
//   'even2'            Light: two even dice
//   'odd2'             Shadow: two odd dice
//   'run3'             Crystal: three dice in a row
//   'kind4'            Godstone: four of a kind
//   'V'                one Veilstone
//
// Text uses {V} for the Veilstone symbol. Rules behaviour lives in server/engine.js, keyed by `key`.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GF_CARDS = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const C = (o) => Object.assign({ count: 1, attack: null, prevent: null, reveal: null, recurring: null, other: null, attackText: null }, o);

  const CARDS = [
    // ------------------------------------------------------------------ CREATIONS (33)
    C({ key: 'veilstone_beacon', name: 'Veilstone Beacon', type: 'creation', count: 2, cost: [3, 4, 5],
      reveal: 'Gain 3 {V}.', recurring: 'Each Upkeep phase, gain {V}.' }),
    C({ key: 'leviathan', name: 'Leviathan', type: 'creation', cost: [4, 4, 'V'], attack: 8,
      recurring: 'Each Upkeep phase, pay 3 {V} or sacrifice a Creation.' }),
    C({ key: 'emerald_treant', name: 'Emerald Treant', type: 'creation', cost: [4, '9+'], attack: 3,
      recurring: 'Each Upkeep phase, gain {V}.', attackText: 'Pay {V} for +2 prevention.' }),
    C({ key: 'spawn_of_flame', name: 'Spawn of Flame', type: 'creation', cost: [2], attack: 2,
      reveal: 'You may play another card this round.' }),
    C({ key: 'mischievous_imp', name: 'Mischievous Imp', type: 'creation', cost: [4, 'odd2'], attack: 4,
      attackText: '4 attack OR 2 attack and steal a {V} from your target before the attack.' }),
    C({ key: 'veil_harp', name: 'Veil Harp', type: 'creation', cost: ['9+'],
      reveal: 'Gain 3 {V}.', other: 'Your Veilstones may shift any die up or down 1 or 2.', attackText: 'Pay 3 {V} to gain 6 life.' }),
    C({ key: 'jade_clover', name: 'Jade Clover', type: 'creation', cost: [5, 'even2'],
      reveal: 'Gain 3 life and 3 {V}.', recurring: 'Each Forge Roll, you may shift one die up or down 1 or 2.', attackText: 'Pay 1 {V} for +2 prevention.' }),
    C({ key: 'topaz_basilisk', name: 'Topaz Basilisk', type: 'creation', cost: [2, 5, '10+'], attack: 3,
      other: 'At the end of the round you played this, destroy a Creation that can prevent damage.' }),
    C({ key: 'malachite_manticore', name: 'Malachite Manticore', type: 'creation', count: 2, cost: [2, 'run3'], attack: 5,
      attackText: 'Sacrifice for +5 prevention.' }),
    C({ key: 'shadow_gorgon', name: 'Shadow Gorgon', type: 'creation', cost: [4, 5, 'odd2'], attack: 5,
      reveal: 'Players cannot gain life this round.' }),
    C({ key: 'scepter_of_fortune', name: 'Scepter of Fortune', type: 'creation', cost: ['even2', '10+'], attack: 3,
      recurring: 'Roll one extra Forge Roll die.' }),
    C({ key: 'pyrite_golem', name: 'Pyrite Golem', type: 'creation', cost: ['run3'], attack: 3,
      reveal: 'Gain 3 {V}.', attackText: 'Pay {V} for +2 prevention.' }),
    C({ key: 'philosophers_stone', name: "Philosopher's Stone", type: 'creation', cost: ['V', 'V'],
      reveal: 'Gain 5 life.', recurring: 'Each Forge Roll, set one die to a specific number or gain {V}.' }),
    C({ key: 'heart_of_the_forge', name: 'Heart of the Forge', type: 'creation', cost: ['9+', '10+'],
      reveal: 'Gain 3 {V}.', other: 'If you would fall below 1 life, sacrifice this, and your life total stays at 1 for that round.' }),
    C({ key: 'volcanic_sphinx', name: 'Volcanic Sphinx', type: 'creation', count: 2, cost: [2, '10+'], attack: 3,
      other: 'Your hand size is increased by one.', attackText: '3 attack, or 6 if you played a Spell this round.' }),
    C({ key: 'airship', name: 'Airship', type: 'creation', cost: [3, 3, '9+', 'V'], attack: 3,
      attackText: 'Pay 2 {V} for +7 prevention. This does not prevent damage from Spells.' }),
    C({ key: 'metallic_dragon', name: 'Metallic Dragon', type: 'creation', cost: ['11+', 'odd2', 'V'], attack: 6,
      attackText: 'Sacrifice for +6 prevention.' }),
    C({ key: 'lightning_sword', name: 'Lightning Sword', type: 'creation', cost: [3, '11+'], attack: 4,
      attackText: 'Pay {V} for +2 prevention. Sacrifice for +6 attack.' }),
    C({ key: 'oakenshield', name: 'Oakenshield', type: 'creation', cost: ['9+', 'even2'], prevent: 3,
      other: 'Your other Creations cannot be destroyed.', attackText: 'Pay 2 {V} for +4 prevention.' }),
    C({ key: 'chaos_ring', name: 'Chaos Ring', type: 'creation', cost: [2, 3], attack: '?',
      attackText: 'Roll a die for attack value. If you roll 1, 2, or 3, gain {V}.' }),
    C({ key: 'doppelganger', name: 'Doppelganger', type: 'creation', cost: [3, 4, 4, 'V'],
      other: 'This becomes a copy of any Creation in play, even ones played this round. Reveal effects are copied.' }),
    C({ key: 'onyx_vampire', name: 'Onyx Vampire', type: 'creation', cost: [3, 5, '10+'], attack: 3,
      attackText: '3 attack and gain 3 life.' }),
    C({ key: 'sapphire_drake', name: 'Sapphire Drake', type: 'creation', cost: [2, 3, '11+', 'V'], attack: 3, prevent: 3,
      reveal: 'This damages all opponents this round.' }),
    C({ key: 'apocalypse_titan', name: 'Apocalypse Titan', type: 'creation', cost: ['kind4', 'V'], attack: 7,
      other: 'If you are at 5 or fewer life, this only costs {V}.', attackText: 'Sacrifice for +7 prevention.' }),
    C({ key: 'etherium_cannon', name: 'Etherium Cannon', type: 'creation', cost: [2, 2, '11+'], attack: 3,
      attackText: '3 attack, +1 for each other Creation you control.' }),
    C({ key: 'wall_of_stone', name: 'Wall of Stone', type: 'creation', cost: [5, 5, 5], prevent: 2,
      attackText: 'Pay {V} for +2 prevention. Sacrifice for +10 prevention.' }),
    C({ key: 'celestine_shield', name: 'Celestine Shield', type: 'creation', cost: [5, '11+'], prevent: 2,
      reveal: 'Gain {V}.', recurring: 'Each Upkeep phase, gain {V}.', attackText: 'Pay {V} for +2 prevention.' }),
    C({ key: 'regeneration_orb', name: 'Regeneration Orb', type: 'creation', cost: [4, '9+'],
      reveal: 'Gain {V}.', attackText: 'Each Attack, gain 3 life. Pay {V} to gain 2 more life.' }),
    C({ key: 'mythril_armor', name: 'Mythril Armor', type: 'creation', cost: [3, '11+'], prevent: 3,
      other: 'Your hand size is increased by one.', attackText: 'Pay {V} for +2 prevention.' }),
    C({ key: 'crystal_phoenix', name: 'Crystal Phoenix', type: 'creation', cost: ['run3'], attack: 4,
      other: 'This cannot be destroyed.', attackText: 'This damage cannot be prevented.' }),

    // ------------------------------------------------------------------ SPELLS (19)
    C({ key: 'fireball', name: 'Fireball', type: 'spell', cost: [2, 2], attack: 6,
      reveal: 'You may pay up to 4 additional {V}.', attackText: 'This damage cannot be prevented. For each extra {V} paid, +2 attack.' }),
    C({ key: 'divine_wrath', name: 'Divine Wrath', type: 'spell', cost: ['kind4'], attack: 7,
      attackText: 'Pay 3 {V} to deal this damage to all opponents. 7 attack and gain 7 life.' }),
    C({ key: 'earthquake', name: 'Earthquake', type: 'spell', cost: [5, 5], attack: 7,
      reveal: 'You may pay up to 4 additional {V}.',
      attackText: 'The player targeting you must roll one fewer die on their next Forge Roll. For each extra {V} paid, +2 attack.' }),
    C({ key: 'drain_life', name: 'Drain Life', type: 'spell', cost: ['10+', 'odd2'], attack: 5,
      reveal: 'You may pay any amount of additional {V}.', attackText: '5 attack and gain 5 life. For each extra {V} paid, gain 1 more life and +1 attack (attack bonus max +4).' }),
    C({ key: 'winds_of_fate', name: 'Winds of Fate', type: 'spell', cost: [3, 'even2', 'V'],
      reveal: "You may change the direction of everyone's attack this round. Announce now whether you are doing so. Then, draw two cards, discard one, and play the other for free (no empowers)." }),
    C({ key: 'ruination', name: 'Ruination', type: 'spell', cost: ['kind4', 'V'],
      other: 'At the end of the round, destroy two Creations.' }),
    C({ key: 'elemental_storm', name: 'Elemental Storm', type: 'spell', cost: [2, 3, 4, 5], attack: 8,
      reveal: 'You may pay an even amount of additional {V}, up to 4.', attackText: 'For each extra 2 {V} paid, +5 attack.' }),
    C({ key: 'channel_veilstones', name: 'Channel Veilstones', type: 'spell', count: 2, cost: [4],
      reveal: 'You may play another card this round. Gain 2 {V}.' }),
    C({ key: 'banish', name: 'Banish', type: 'spell', cost: ['even2', 'odd2'],
      reveal: 'Gain {V}. After the Reveal, destroy any Creation.' }),
    C({ key: 'shatter', name: 'Shatter', type: 'spell', cost: [3, 4], attack: 3,
      reveal: 'Gain 2 {V}.', other: 'At the end of the round, destroy a Creation.' }),
    C({ key: 'dimension_door', name: 'Dimension Door', type: 'spell', cost: ['kind4', 'V', 'V', 'V'],
      reveal: 'Play two cards from your hand that do not have a Godstone (four of a kind) in their cost for free.' }),
    C({ key: 'natures_revenge', name: "Nature's Revenge", type: 'spell', cost: [4, '9+'],
      reveal: 'Gain 7 life.', other: 'At the end of the round, destroy any Creation.' }),
    C({ key: 'spellbind', name: 'Spellbind', type: 'spell', cost: ['kind4', 'V'],
      other: "At the end of the round, after any destroy effects, take control of an opponent's Creation. They gain {V}." }),
    C({ key: 'crystal_barrier', name: 'Crystal Barrier', type: 'spell', count: 2, cost: ['run3'], prevent: 15,
      reveal: 'Gain 2 {V}.' }),
    C({ key: 'weal_or_woe', name: 'Weal or Woe', type: 'spell', cost: ['V'], attack: 3,
      reveal: 'You may play another card this round.', attackText: '3 attack OR gain 3 life.' }),
    C({ key: 'veilstone_thief', name: 'Veilstone Thief', type: 'spell', cost: ['odd2'], attack: 4,
      reveal: 'After the Reveal, gain 4 {V} or take up to 4 {V} from any player(s).' }),
    C({ key: 'chain_lightning', name: 'Chain Lightning', type: 'spell', cost: [2, 3, 'even2'], attack: 8,
      attackText: '8 to your target and 5 to their target. If you only have one opponent, instead deal 11.' }),
  ];

  const BY_KEY = {};
  for (const c of CARDS) BY_KEY[c.key] = c;

  // Cards whose Reveal effect lets you play another card this round.
  const PLAY_ANOTHER = new Set(['spawn_of_flame', 'channel_veilstones', 'weal_or_woe']);
  // Spells that can be empowered when played. max = most extra Veilstones you may pay (null = no limit),
  // even = must be an even number. Drain Life: pay any amount; its attack bonus is capped at +4 (engine).
  const SPELL_EMPOWER = {
    fireball: { max: 4, even: false },
    earthquake: { max: 4, even: false },
    elemental_storm: { max: 4, even: true },
    drain_life: { max: null, even: false },
  };

  const COST_LABEL = {
    2: 'Fire (2)', 3: 'Air (3)', 4: 'Water (4)', 5: 'Earth (5)',
    '9+': 'Feywood (9+)', '10+': 'Bloodstone (10+)', '11+': 'Mythril (11+)',
    even2: 'Light (two even)', odd2: 'Shadow (two odd)', run3: 'Crystal (three in a row)', kind4: 'Godstone (four of a kind)', V: 'Veilstone',
  };

  function hasGodstone(key) { return BY_KEY[key].cost.includes('kind4'); }

  return { CARDS, BY_KEY, PLAY_ANOTHER, SPELL_EMPOWER, COST_LABEL, hasGodstone };
});
