// Tests automatisés du moteur (non-régression), sans navigateur ni réseau.
//
//   npm test                 → tous les tests
//   npm test -- combat       → seulement ceux dont le nom contient « combat »
//
// Le code de `src/` est empaqueté à la volée avec esbuild (comme scripts/coverage.mjs), puis exécuté
// par le lanceur intégré de Node (`node:test`). La base de cartes est remplacée par quelques fausses
// cartes (`setCardDatabase`) : les tests ne dépendent ni d'optcgapi ni d'une version de carte.
// Pour ajouter un test : une fonction `test('nom', () => { … })` ; construire la partie avec `newGame`.

import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => void store.set(k, String(v)),
  removeItem: (k) => void store.delete(k),
};
globalThis.Image = class {
  set src(_) {
    setTimeout(() => this.onload?.(), 0);
  }
};

const out = join(root, 'node_modules', '.cache', 'opsimu-tests');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'engine.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/cards/cardData.ts';
      export * from './src/rules/cardRules.ts';
      export * from './src/game/reducer.ts';
      export * from './src/game/types.ts';
    `,
    resolveDir: root,
    loader: 'ts',
  },
  outfile: bundle,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'error',
  define: { 'import.meta.env': '{}' },
});
const E = await import(pathToFileURL(bundle).href);

// ---------- Fausses cartes ----------

const card = (id, over) => ({
  id,
  name: id,
  category: 'character',
  colors: ['Red'],
  cost: 1,
  power: 3000,
  counter: 0,
  text: '',
  subTypes: '',
  attribute: 'Strike',
  imageId: id,
  ...over,
});

E.setCardDatabase([
  card('T-LEADER', { category: 'leader', cost: undefined, power: 5000, life: 4 }),
  card('T-VANILLA', { cost: 2, power: 4000 }),
  card('T-BIG', { cost: 5, power: 7000 }),
  card('T-COUNTER', { cost: 1, power: 2000, counter: 2000 }),
  card('T-DRAW', { cost: 1, power: 1000, text: '[On Play] Draw 2 cards.' }),
  card('T-BLOCKER', { cost: 2, power: 3000, text: '[Blocker] (After your opponent declares an attack, you may rest this card to redirect the attack to it.)' }),
  card('T-RUSH', { cost: 3, power: 4000, text: '[Rush] (This card can attack on the turn in which it is played.)' }),
]);

// ---------- Aides ----------

const FILLER = ['T-VANILLA', 'T-BIG', 'T-COUNTER', 'T-DRAW', 'T-BLOCKER', 'T-RUSH'];

/** Deck de 50 cartes : `first` en tête puis des cartes variées. */
const deckOf = (first = []) => {
  const deck = [...first];
  for (let i = 0; deck.length < 50; i++) deck.push(FILLER[i % FILLER.length]);
  return deck;
};

/** Partie en mode assisté, decks chargés, mains et Vies posées ; p1 commence (tour 1). */
function newGame({ deck1 = deckOf(), deck2 = deckOf() } = {}) {
  let s = E.createInitialState({ p1: 'Alice', p2: 'Bob' });
  s = E.applyAction(s, { type: 'loadDeck', player: 'p1', leader: 'T-LEADER', deck: deck1, seed: 1 });
  s = E.applyAction(s, { type: 'loadDeck', player: 'p2', leader: 'T-LEADER', deck: deck2, seed: 2 });
  s = E.applyAction(s, { type: 'setSettings', settings: { assisted: true } });
  s = E.applyAction(s, { type: 'setupGame', player: 'p1', lifeCount: 4, handSize: 5 });
  s = E.applyAction(s, { type: 'setupGame', player: 'p2', lifeCount: 4, handSize: 5 });
  return s;
}

const act = (s, action) => E.applyAction(s, action);
const zone = (s, player, z) => s.players[player].zones[z];
const idOf = (s, uid) => s.cards[uid].cardId;
const lastLog = (s) => s.log[s.log.length - 1]?.text ?? '';

/** Met la première carte `cardId` (deck ou main de `player`) dans la zone voulue ; renvoie [état, uid]. */
function put(s, player, cardId, to) {
  const z = s.players[player].zones;
  const uid = [...z.hand, ...z.deck].find((u) => s.cards[u].cardId === cardId);
  assert.ok(uid, `${cardId} introuvable chez ${player}`);
  return [act(s, { type: 'moveCard', uid, to: { player, zone: to } }), uid];
}

// ---------- Mise en place et tours ----------

test('mise en place : main, Vie, deck DON!!', () => {
  const s = newGame();
  assert.equal(zone(s, 'p1', 'hand').length, 5 + (s.turn.number === 1 ? 0 : 1));
  assert.equal(zone(s, 'p1', 'life').length, 4);
  assert.equal(zone(s, 'p2', 'hand').length, 5);
  assert.equal(zone(s, 'p2', 'life').length, 4);
  assert.equal(zone(s, 'p1', 'leader').length, 1);
  assert.equal(s.turn.phase, 'main');
  assert.equal(s.turn.activePlayer, 'p1');
});

test('le mélange dépend de la graine et le moteur ne modifie pas l\'état reçu', () => {
  const a = E.createInitialState({ p1: 'A', p2: 'B' });
  const load = (seed) => act(a, { type: 'loadDeck', player: 'p1', leader: 'T-LEADER', deck: deckOf(), seed });
  assert.deepEqual(zone(load(7), 'p1', 'deck'), zone(load(7), 'p1', 'deck'));
  assert.notDeepEqual(zone(load(7), 'p1', 'deck'), zone(load(8), 'p1', 'deck'));
  assert.equal(zone(a, 'p1', 'deck').length, 0, "l'état d'origine ne bouge pas");
});

test('tour : le premier joueur reçoit 1 DON!! et ne pioche pas, le suivant pioche et en reçoit 2', () => {
  let s = newGame();
  const handBefore = zone(s, 'p1', 'hand').length;
  assert.equal(zone(s, 'p1', 'cost').length, 1, 'p1 : 1 DON!! au premier tour');
  assert.equal(zone(s, 'p1', 'hand').length, handBefore);
  s = act(s, { type: 'endTurn', player: 'p1', at: 1 });
  assert.equal(s.turn.activePlayer, 'p2');
  assert.equal(s.turn.number, 2);
  assert.equal(zone(s, 'p2', 'hand').length, 6, 'p2 pioche');
  assert.equal(zone(s, 'p2', 'cost').length, 2, 'p2 : 2 DON!!');
});

test('on ne peut pas finir le tour de l\'autre', () => {
  const s = newGame();
  const after = act(s, { type: 'endTurn', player: 'p2', at: 1 });
  assert.equal(after.turn.activePlayer, 'p1');
  assert.match(lastLog(after), /^⚠/);
});

// ---------- Jouer une carte ----------

test('jouer un Personnage paie son coût en DON!! (refusé sans DON!! suffisantes)', () => {
  let s = newGame();
  let uid;
  [s, uid] = put(s, 'p1', 'T-BIG', 'hand');
  const refused = act(s, { type: 'playCard', player: 'p1', uid });
  assert.match(lastLog(refused), /^⚠/);
  assert.ok(zone(refused, 'p1', 'hand').includes(uid), 'la carte reste en main');
});

test('jouer un Personnage de coût 1 : il arrive sur le terrain, une DON!! est épuisée', () => {
  let s = newGame();
  let uid;
  [s, uid] = put(s, 'p1', 'T-VANILLA', 'hand'); // coût 2 → refusé avec 1 DON!!
  [s, uid] = put(s, 'p1', 'T-COUNTER', 'hand'); // coût 1
  s = act(s, { type: 'playCard', player: 'p1', uid });
  assert.ok(zone(s, 'p1', 'characters').includes(uid));
  const rested = zone(s, 'p1', 'cost').filter((d) => s.cards[d].rested).length;
  assert.equal(rested, 1);
});

test('limite de 5 Personnages : le 6e demande d\'en défausser un', () => {
  let s = newGame();
  const uids = [];
  for (let i = 0; i < 5; i++) {
    let uid;
    [s, uid] = put(s, 'p1', 'T-COUNTER', 'characters');
    uids.push(uid);
  }
  assert.equal(zone(s, 'p1', 'characters').length, 5);
  let sixth;
  [s, sixth] = put(s, 'p1', 'T-COUNTER', 'hand');
  s = act(s, { type: 'playCard', player: 'p1', uid: sixth });
  assert.equal(s.pending[0]?.kind, 'characterLimit');
  s = act(s, { type: 'resolveCharacterLimit', player: 'p1', trashUid: uids[0] });
  assert.equal(s.pending.length, 0);
  assert.ok(zone(s, 'p1', 'characters').includes(sixth));
  assert.ok(zone(s, 'p1', 'trash').includes(uids[0]));
});

// ---------- Combat ----------

/** p1 a un Personnage prêt à attaquer (posé au tour précédent), c'est le tour 3 de p1. */
function attackReady() {
  let s = newGame();
  let atk;
  [s, atk] = put(s, 'p1', 'T-VANILLA', 'characters');
  s = act(s, { type: 'endTurn', player: 'p1', at: 1 });
  s = act(s, { type: 'endTurn', player: 'p2', at: 2 });
  return [s, atk];
}

test('combat : une attaque non contrée sur le Leader fait perdre une Vie', () => {
  let [s, atk] = attackReady();
  s = act(s, { type: 'setPowerModifier', uid: atk, value: 2000 }); // 6000 contre 5000
  const leader = zone(s, 'p2', 'leader')[0];
  const life = zone(s, 'p2', 'life').length;
  s = act(s, { type: 'declareAttack', player: 'p1', attacker: atk, target: leader });
  assert.ok(s.battle, 'un combat est ouvert');
  s = act(s, { type: 'block', player: 'p2', blocker: null });
  s = act(s, { type: 'endCounters', player: 'p2' });
  if (s.pending[0]?.kind === 'trigger') s = act(s, { type: 'resolveTrigger', player: 'p2', activate: false });
  assert.equal(zone(s, 'p2', 'life').length, life - 1);
  assert.equal(s.battle, undefined);
});

test('combat : puissance inférieure au Leader → aucun dégât', () => {
  let [s, atk] = attackReady();
  s = act(s, { type: 'setPowerModifier', uid: atk, value: -3000 }); // 1000 contre 5000
  const leader = zone(s, 'p2', 'leader')[0];
  const life = zone(s, 'p2', 'life').length;
  s = act(s, { type: 'declareAttack', player: 'p1', attacker: atk, target: leader });
  s = act(s, { type: 'block', player: 'p2', blocker: null });
  s = act(s, { type: 'endCounters', player: 'p2' });
  assert.equal(zone(s, 'p2', 'life').length, life);
});

test('combat : un Contre défaussé de la main ajoute sa valeur et peut sauver la Vie', () => {
  let [s, atk] = attackReady();
  s = act(s, { type: 'setPowerModifier', uid: atk, value: 0 });
  // 4000 contre un Leader à 5000 : pas de dégât même sans contre ; on monte à 6000 puis on contre à +2000 ×2.
  s = act(s, { type: 'setPowerModifier', uid: atk, value: 2000 });
  let c1, c2;
  [s, c1] = put(s, 'p2', 'T-COUNTER', 'hand');
  [s, c2] = put(s, 'p2', 'T-COUNTER', 'hand');
  const leader = zone(s, 'p2', 'leader')[0];
  const life = zone(s, 'p2', 'life').length;
  s = act(s, { type: 'declareAttack', player: 'p1', attacker: atk, target: leader });
  s = act(s, { type: 'block', player: 'p2', blocker: null });
  s = act(s, { type: 'counterCard', player: 'p2', uid: c1 });
  assert.ok(zone(s, 'p2', 'trash').includes(c1));
  s = act(s, { type: 'endCounters', player: 'p2' });
  assert.equal(zone(s, 'p2', 'life').length, life, '5000 + 2000 ≥ 6000 : le coup est paré');
  assert.ok(zone(s, 'p2', 'hand').includes(c2));
});

test('combat : un Personnage posé ce tour ne peut pas attaquer (sauf [Rush])', () => {
  let s = newGame();
  let uid;
  [s, uid] = put(s, 'p1', 'T-VANILLA', 'hand');
  s = act(s, { type: 'addDon', player: 'p1', count: 2 });
  s = act(s, { type: 'playCard', player: 'p1', uid });
  assert.ok(zone(s, 'p1', 'characters').includes(uid));
  assert.notEqual(E.canAttack(s, 'p1', uid), null, 'refusé : posé ce tour');
});

test('lecture des mots-clés : [Blocker] et [Rush]', () => {
  let s = newGame();
  let b, r, v;
  [s, b] = put(s, 'p1', 'T-BLOCKER', 'characters');
  [s, r] = put(s, 'p1', 'T-RUSH', 'characters');
  [s, v] = put(s, 'p1', 'T-VANILLA', 'characters');
  assert.equal(E.hasKeyword(s, s.cards[b], 'Blocker'), true);
  assert.equal(E.hasKeyword(s, s.cards[r], 'Rush'), true);
  assert.equal(E.hasKeyword(s, s.cards[v], 'Blocker'), false);
});

// ---------- Annulation de la partie, abandon ----------

test('abandon : la partie est terminée et ne bouge plus', () => {
  let s = newGame();
  s = act(s, { type: 'concede', player: 'p1' });
  assert.ok(s.gameOver);
  assert.equal(s.gameOver.winner, 'p2');
  const after = act(s, { type: 'endTurn', player: 'p1', at: 1 });
  assert.equal(after.turn.number, s.turn.number);
});

// ---------- Lecture des textes de cartes (cardRules) ----------

const kinds = (text) => E.parseEffect(text).map((st) => st.kind ?? st.op ?? st.type);

test('parseEffect : une phrase simple donne au moins une étape', () => {
  for (const text of [
    'Draw 2 cards.',
    'Draw 1 card and trash 1 card from your hand.',
    'K.O. up to 1 of your opponent\'s Characters with a cost of 3 or less.',
    'Give up to 1 of your opponent\'s Characters -2000 power during this turn.',
    'Look at 5 cards from the top of your deck; reveal up to 1 {Straw Hat Crew} type card and add it to your hand. Then, place the rest at the bottom of your deck in any order.',
    'Add up to 1 card from the top of your deck to the top of your Life cards.',
    'Rest up to 1 of your opponent\'s Characters.',
    'Set up to 2 of your DON!! cards as active.',
  ]) {
    assert.ok(E.parseEffect(text).length > 0, `aucune étape lue : « ${text} »`);
  }
});

test('parseEffect : la lecture est stable (même texte → mêmes étapes)', () => {
  const t = 'Draw 2 cards and trash 1 card from your hand.';
  assert.deepEqual(E.parseEffect(t), E.parseEffect(t));
});

test('parseEffect : « Draw 2 cards » pioche bien 2 cartes', () => {
  const steps = E.parseEffect('Draw 2 cards.');
  assert.equal(steps.length, 1);
  assert.match(JSON.stringify(steps[0]), /"count":2/);
});

test('parseFilter / matchesFilter : types, coût et nom', () => {
  const data = card('X', { name: 'Zoro', cost: 3, subTypes: 'Straw Hat Crew', power: 5000 });
  const f = (t) => E.parseFilter(t);
  assert.equal(E.matchesFilter(data, f('{Straw Hat Crew} type Character card with a cost of 4 or less')), true);
  assert.equal(E.matchesFilter(data, f('{Straw Hat Crew} type Character card with a cost of 2 or less')), false);
  assert.equal(E.matchesFilter(data, f('{Navy} type card')), false);
});

test('effectText : le moment est lu en début de capacité seulement', () => {
  const c = card('Y', { text: '[On Play] Draw 1 card. [When Attacking] Draw 2 cards.' });
  assert.match(E.effectText(c, 'On Play') ?? '', /Draw 1/);
  assert.match(E.effectText(c, 'When Attacking') ?? '', /Draw 2/);
  assert.equal(E.effectText(c, 'Activate: Main'), null);
});

test('assistant : [On Play] « Draw 2 cards » pioche 2 cartes via activateEffect/applyEffect', () => {
  let s = newGame();
  let uid;
  [s, uid] = put(s, 'p1', 'T-DRAW', 'characters');
  const hand = zone(s, 'p1', 'hand').length;
  s = act(s, { type: 'activateEffect', player: 'p1', uid, timing: 'On Play' });
  assert.equal(s.pending[0]?.kind, 'effect');
  s = act(s, { type: 'applyEffect', player: 'p1', op: { op: 'draw', count: 2 }, step: 0 });
  assert.deepEqual(s.pending[0].done, [0]);
  assert.equal(zone(s, 'p1', 'hand').length, hand + 2);
  s = act(s, { type: 'finishEffect', player: 'p1' });
  assert.equal(s.pending.length, 0, 'l\'effet se ferme');
});