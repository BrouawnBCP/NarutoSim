// Tests automatisés du moteur Naruto (non-régression), sans navigateur ni réseau.
//
//   npm test                 → tous les tests
//   npm test -- chakra       → seulement ceux dont le nom contient « chakra »
//
// Le code de `src/game` et `src/rules` est empaqueté à la volée avec esbuild, puis exécuté par le
// lanceur intégré de Node (`node:test`). Les cartes viennent de data/cards.json (decks de démo).
// Pour ajouter un test : une fonction `test('nom', () => { … })` ; construire la partie avec `soloGame`
// ou `roomGame`.

import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const out = join(root, 'node_modules', '.cache', 'narutosimu-tests');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'engine.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/game/catalog.ts';
      export * from './src/game/reducer.ts';
      export * from './src/game/history.ts';
      export * from './src/game/types.ts';
      export * from './src/rules/index.ts';
      export * from './src/game/effects.ts';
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

// Versions Gen Con 2026 de cartes changées à la Jump Festa 2027 : leurs formules restent automatisées
// (futures cartes), on les teste avec ces copies ajoutées au catalogue des tests.
const FILE = JSON.parse(readFileSync(join(root, 'data', 'cards.json'), 'utf8'));
const GENCON = [
  { id: 'GC-011', name: 'Ino Yamanaka', type: 'Character', dmg: 2, pow: 5, hp: 8, traits: ['Special', 'Hidden Leaf Village', 'Team 10'],
    text: ['[Activate: Main] [Once Per Turn] If you have [Shikamaru Nara] and [Choji Akimichi] on your field, this Character, [Shikamaru Nara] and [Choji Akimichi] gain [Rush] and +5 power/+1 damage during this turn.'] },
  { id: 'GC-019', name: 'Jugo', type: 'Character', dmg: 2, pow: 9, hp: 7, traits: ['Special', 'The Taka'],
    text: ['[When Attacking] Reveal the top card of your deck, and if the revealed card is [Sasuke Uchiha], or {The Taka} type card other than an EX Character, summon that card.'] },
  { id: 'GC-016', name: 'Shisui Uchiha', type: 'Character', supportCost: 1, dmg: 1, pow: 5, hp: 6, traits: ['Illusion', 'Uchiha Clan', 'Hidden Leaf Village'],
    support: { name: 'Koto Amatsukami', timing: 'supportActivated', text: "Negate that card. Then, from this turn until the end of your next turn's End Phase, you cannot turn your CHAKRA face-up." } },
  { id: 'GC-021', name: 'Suigetsu Hozuki', type: 'Character', supportCost: 1, dmg: 1, pow: 5, hp: 5, traits: ['Water', 'The Taka'],
    support: { name: 'Water Transformation Jutsu', timing: 'quick', text: "Choose 1 Character: Summon this card, and the chosen card will not be affected by your opponent's Support effects during this turn." } },
];
E.setCatalog([...FILE.cards, ...GENCON], FILE.decks);
/** Remplace la carte imprimée d'un exemplaire (pour jouer une version Gen Con). */
const retag = (s, uid, cardId) => {
  const t = structuredClone(s);
  t.cards[uid].cardId = cardId;
  return t;
};

const only = process.argv.slice(2).join(' ').toLowerCase();
const it = (name, fn) => (!only || name.toLowerCase().includes(only) ? test(name, fn) : undefined);

// ---------- Outils ----------

const apply = (s, ...actions) => actions.reduce((acc, a) => E.applyAction(acc, a), s);
const zones = (s, p) => s.players[p].zones;
const lastLog = (s) => s.log[s.log.length - 1]?.text ?? '';
const refused = (before, after) => after.log.length > before.log.length && lastLog(after).startsWith('⚠');

/** Partie solo : les deux decks de démo posés, mains piochées. `assisted` : mode assisté. */
function soloGame({ assisted = false, seed = 1, lifeBonus = 0 } = {}) {
  let s = E.createInitialState({ p1: 'Alice', p2: 'Bob' });
  // Les tests de combat comptent 15 Vies des deux côtés : bonus du second joueur coupé (testé à part).
  s = apply(s, { type: 'setSettings', settings: { rules: { secondPlayerLifeBonus: lifeBonus } } });
  if (assisted) s = apply(s, { type: 'setSettings', settings: { assisted: true } });
  const naruto = E.demoLockedDeck('demo-naruto', seed);
  const sasuke = E.demoLockedDeck('demo-sasuke', seed + 1);
  return apply(
    s,
    { type: 'loadDeck', player: 'p1', leader: naruto.leader, deck: naruto.deck, seed: naruto.seed },
    { type: 'loadDeck', player: 'p2', leader: sasuke.leader, deck: sasuke.deck, seed: sasuke.seed },
    { type: 'setupGame', player: 'p1' },
    { type: 'setupGame', player: 'p2' },
  );
}

/** Salle à deux jusqu'au choix du premier joueur (p1 gagne les dés et commence). */
function roomGame({ assisted = false } = {}) {
  let s = E.createInitialState({ p1: 'Alice', p2: 'Bob' });
  if (assisted) s = apply(s, { type: 'setSettings', settings: { assisted: true } });
  return apply(
    s,
    { type: 'lockDeck', player: 'p1', locked: E.demoLockedDeck('demo-naruto', 11) },
    { type: 'lockDeck', player: 'p2', locked: E.demoLockedDeck('demo-sasuke', 22) },
    { type: 'rollDice', p1: 6, p2: 2 },
    { type: 'chooseFirst', player: 'p1', first: 'p1' },
  );
}

/** Première carte de la main de `p` dont le type correspond. */
const inHand = (s, p, type = 'Character') => zones(s, p).hand.find((u) => E.cardDef(s.cards[u].cardId)?.type === type);

// ---------- Mise en place ----------

it('mise en place : Leader, 5 Chakra visibles, carte Apparition, deck de 30, Vie 15', () => {
  const s = soloGame();
  for (const p of ['p1', 'p2']) {
    const z = zones(s, p);
    assert.equal(z.leader.length, 1);
    assert.equal(E.cardDef(s.cards[z.leader[0]].cardId).type, 'Leader');
    assert.equal(z.chakra.length, 5);
    assert.ok(z.chakra.every((u) => s.cards[u].faceUp && s.cards[u].cardId === E.CHAKRA_CARD_ID));
    assert.equal(z.summon.length, 1);
    assert.equal(s.cards[z.summon[0]].rested, false);
    assert.equal(z.hand.length, 5);
    assert.equal(z.deck.length, 25);
    assert.equal(z.support.length + z.characters.length + z.trash.length + z.exclusion.length, 0);
    assert.equal(s.players[p].life, 15);
    assert.equal(s.players[p].lifeMax, 15);
  }
  assert.equal(s.turn.number, 1);
  assert.equal(s.turn.firstPlayer, 'p1');
});

it('mélange : dépend de la graine ; le moteur ne modifie pas l\'état reçu', () => {
  const a = soloGame({ seed: 1 });
  const b = soloGame({ seed: 1 });
  const c = soloGame({ seed: 99 });
  assert.deepEqual(zones(a, 'p1').deck.map((u) => a.cards[u].cardId), zones(b, 'p1').deck.map((u) => b.cards[u].cardId));
  assert.notDeepEqual(zones(a, 'p1').deck.map((u) => a.cards[u].cardId), zones(c, 'p1').deck.map((u) => c.cards[u].cardId));
  const frozen = JSON.stringify(a);
  E.applyAction(a, { type: 'draw', player: 'p1', count: 3 });
  assert.equal(JSON.stringify(a), frozen);
});

it('RULES : réglages par défaut de docs/REGLES.md, surchargeables par table', () => {
  assert.equal(E.RULES.handSize, 5);
  assert.equal(E.RULES.drawPerTurn, 2);
  assert.deepEqual(E.RULES.firstTurnDraw, { first: 1, second: 2 });
  assert.equal(E.RULES.mulligan, 'both');
  assert.equal(E.RULES.copyLimit, 4);
  assert.equal(E.RULES.secondPlayerLifeBonus, 2);
  assert.equal(E.RULES_RELIABILITY.supportFromFieldCharacter, '?');
  assert.throws(() => { E.RULES.handSize = 7; });
  let s = E.createInitialState({ p1: 'A', p2: 'B' });
  s = apply(s, { type: 'setSettings', settings: { rules: { handSize: 6 } } });
  const d = E.demoLockedDeck('demo-naruto', 3);
  s = apply(s, { type: 'loadDeck', player: 'p1', leader: d.leader, deck: d.deck, seed: 3 }, { type: 'setupGame', player: 'p1' });
  assert.equal(zones(s, 'p1').hand.length, 6);
});

// ---------- Avant-partie ----------

it('avant-partie : dés, 5 cartes chacun, mulligan pour les deux joueurs, +2 Vies au second', () => {
  let s = roomGame();
  assert.equal(zones(s, 'p1').hand.length, 5);
  assert.equal(zones(s, 'p2').hand.length, 5);
  assert.equal(s.lobby.mulligan.p1, undefined, 'le premier joueur décide aussi');
  assert.ok(E.notStarted(s));
  const before = s;
  s = apply(s, { type: 'mulligan', player: 'p1', redraw: false, seed: 5 });
  assert.equal(s.lobby.mulligan.p1, 'kept');
  assert.ok(E.notStarted(s));
  const oldHand = [...zones(s, 'p2').hand];
  s = apply(s, { type: 'mulligan', player: 'p2', redraw: true, seed: 5 });
  assert.equal(s.lobby.mulligan.p2, 'redrawn');
  assert.equal(zones(s, 'p2').hand.length, 5);
  assert.equal(zones(s, 'p2').deck.length, 25);
  assert.notDeepEqual(zones(s, 'p2').hand, oldHand);
  assert.ok(!E.notStarted(s));
  assert.equal(s.turn.firstPlayer, 'p1');
  assert.equal(s.turn.number, 1);
  assert.equal(s.players.p1.life, 15);
  assert.equal(s.players.p2.life, 17, 'le second joueur commence avec +2 Vies');
  assert.ok(before.log.length > 0);
});

it('avant-partie : une seule décision de mulligan', () => {
  let s = apply(roomGame(), { type: 'mulligan', player: 'p2', redraw: false, seed: 1 });
  const hand = [...zones(s, 'p2').hand];
  s = apply(s, { type: 'mulligan', player: 'p2', redraw: true, seed: 2 });
  assert.deepEqual(zones(s, 'p2').hand, hand);
});

// ---------- Pioche et tours (mode assisté) ----------

it('pioche : premier joueur 1 carte à son premier tour, second 2, puis 2 par tour', () => {
  let s = apply(roomGame({ assisted: true }), { type: 'mulligan', player: 'p1', redraw: false, seed: 1 }, { type: 'mulligan', player: 'p2', redraw: false, seed: 1 });
  assert.equal(s.turn.phase, 'main');
  assert.equal(zones(s, 'p1').hand.length, 6, 'premier tour du premier joueur : +1');
  s = apply(s, { type: 'endTurn', player: 'p1' });
  assert.equal(s.turn.activePlayer, 'p2');
  assert.equal(s.turn.number, 2);
  assert.equal(zones(s, 'p2').hand.length, 7, 'premier tour du second joueur : +2');
  s = apply(s, { type: 'endTurn', player: 'p2' });
  assert.equal(zones(s, 'p1').hand.length, 8, 'tours suivants : +2');
});

it('pioche manuelle (bac à sable) et fin de tour de l\'autre refusée en mode assisté', () => {
  let s = soloGame();
  s = apply(s, { type: 'draw', player: 'p1', count: 2 });
  assert.equal(zones(s, 'p1').hand.length, 7);
  assert.equal(zones(s, 'p1').deck.length, 23);
  const a = soloGame({ assisted: true });
  const b = apply(a, { type: 'endTurn', player: 'p2' });
  assert.ok(refused(a, b));
  assert.equal(b.turn.activePlayer, 'p1');
});

it('deck vide : perdu dès que le deck tombe à 0 en mode assisté, pas en bac à sable', () => {
  let sandbox = soloGame();
  sandbox = apply(sandbox, { type: 'draw', player: 'p1', count: 40 });
  assert.equal(sandbox.gameOver, undefined);
  assert.equal(zones(sandbox, 'p1').deck.length, 0);
  let s = soloGame({ assisted: true });
  s = apply(s, { type: 'mill', player: 'p2', count: 24 });
  assert.equal(s.gameOver, undefined);
  s = apply(s, { type: 'mill', player: 'p2', count: 1 });
  assert.equal(s.gameOver?.winner, 'p1', 'deck à 0 : défaite immédiate');
  let o = apply(soloGame({ assisted: true }), { type: 'setSettings', settings: { rules: { deckOut: 'drawFromEmpty' } } });
  o = apply(o, { type: 'mill', player: 'p2', count: 25 });
  assert.equal(o.gameOver, undefined);
  o = apply(o, { type: 'endTurn', player: 'p1' });
  assert.equal(o.gameOver?.winner, 'p1', 'ancien réglage : défaite en piochant dans un deck vide');
});

// ---------- Chakra ----------

it('chakra : payer retourne face cachée, [Recovery] les retourne tous face visible', () => {
  let s = soloGame({ assisted: true });
  s = apply(s, { type: 'flipChakra', player: 'p1', count: 2, faceUp: false });
  assert.equal(E.availableChakra(s, 'p1'), 3);
  s = apply(s, { type: 'flip', uid: zones(s, 'p1').chakra[4] });
  assert.equal(E.availableChakra(s, 'p1'), 2);
  // Le Refresh ne retourne pas les Chakra.
  s = apply(s, { type: 'endTurn', player: 'p1' }, { type: 'endTurn', player: 'p2' });
  assert.equal(E.availableChakra(s, 'p1'), 2);
  // [Recovery] : à partir de son deuxième tour (c'est le cas ici : tour 3, deuxième tour de p1).
  s = apply(s, { type: 'recovery', player: 'p1' });
  assert.equal(E.availableChakra(s, 'p1'), 5);
  assert.equal(s.cards[zones(s, 'p1').leader[0]].rested, true);
});

it('chakra : [Recovery] refusée pendant son premier tour (mode assisté)', () => {
  const s = apply(soloGame({ assisted: true }), { type: 'flipChakra', player: 'p1', count: 3, faceUp: false });
  const t = apply(s, { type: 'recovery', player: 'p1' });
  assert.ok(refused(s, t));
  assert.equal(E.availableChakra(t, 'p1'), 2);
});

// ---------- Apparition ----------

it('apparition : la carte Apparition s\'incline, une seule apparition normale par tour', () => {
  let s = soloGame({ assisted: true });
  const uid = inHand(s, 'p1');
  assert.ok(uid, 'un Personnage en main');
  s = apply(s, { type: 'normalSummon', player: 'p1', uid });
  assert.deepEqual(zones(s, 'p1').characters, [uid]);
  assert.equal(s.cards[zones(s, 'p1').summon[0]].rested, true);
  assert.equal(s.cards[uid].playedTurn, s.turn.number);
  const other = inHand(s, 'p1');
  const t = apply(s, { type: 'normalSummon', player: 'p1', uid: other });
  assert.ok(refused(s, t), 'deuxième apparition normale refusée');
  assert.equal(zones(t, 'p1').characters.length, 1);
  // Le Refresh du tour suivant redresse la carte Apparition.
  s = apply(s, { type: 'endTurn', player: 'p1' }, { type: 'endTurn', player: 'p2' });
  assert.equal(s.cards[zones(s, 'p1').summon[0]].rested, false);
});

it('apparition : libre en bac à sable, EX refusé en mode assisté', () => {
  let s = soloGame();
  const hand = zones(s, 'p1').hand.filter((u) => E.cardDef(s.cards[u].cardId).type === 'Character');
  s = apply(s, ...hand.slice(0, 2).map((uid) => ({ type: 'normalSummon', player: 'p1', uid })));
  assert.equal(zones(s, 'p1').characters.length, 2);
  // Personnage EX dans la main du mode assisté.
  let a = soloGame({ assisted: true });
  const ex = zones(a, 'p1').deck.find((u) => E.cardDef(a.cards[u].cardId).type === 'EX Character');
  a = apply(a, { type: 'moveCard', uid: ex, to: { player: 'p1', zone: 'hand' } });
  const b = apply(a, { type: 'normalSummon', player: 'p1', uid: ex });
  assert.ok(refused(a, b));
  assert.ok(zones(b, 'p1').hand.includes(ex));
});

// ---------- Support Area, déplacements ----------

it('support : posé face cachée depuis la main, 5 au plus en mode assisté', () => {
  let s = soloGame({ assisted: true });
  s = apply(s, { type: 'draw', player: 'p1', count: 3 });
  const hand = [...zones(s, 'p1').hand];
  for (const uid of hand.slice(0, 5)) s = apply(s, { type: 'setSupport', player: 'p1', uid });
  assert.equal(zones(s, 'p1').support.length, 5);
  assert.ok(zones(s, 'p1').support.every((u) => !s.cards[u].faceUp));
  const t = apply(s, { type: 'setSupport', player: 'p1', uid: hand[5] });
  assert.ok(refused(s, t));
  assert.equal(zones(t, 'p1').support.length, 5);
});

it('déplacement libre : face selon la zone, remise à neuf en quittant le terrain', () => {
  let s = soloGame();
  const uid = zones(s, 'p1').hand[0];
  s = apply(s, { type: 'moveCard', uid, to: { player: 'p1', zone: 'characters' } });
  assert.equal(s.cards[uid].faceUp, true);
  s = apply(s, { type: 'setRested', uid, rested: true }, { type: 'setDamage', uid, value: 2 }, { type: 'setPowerModifier', uid, value: 3 });
  assert.equal(E.currentPower(s, uid), E.cardDef(s.cards[uid].cardId).pow + 3);
  s = apply(s, { type: 'moveCard', uid, to: { player: 'p1', zone: 'exclusion' } });
  assert.deepEqual(zones(s, 'p1').exclusion, [uid]);
  assert.equal(s.cards[uid].rested, false);
  assert.equal(s.cards[uid].damage, 0);
  assert.equal(s.cards[uid].powerModifier, 0);
  s = apply(s, { type: 'moveCard', uid, to: { player: 'p1', zone: 'support' } });
  assert.equal(s.cards[uid].faceUp, false);
  s = apply(s, { type: 'moveCard', uid, to: { player: 'p1', zone: 'deck' }, index: 0 });
  assert.equal(zones(s, 'p1').deck[0], uid);
  s = apply(s, { type: 'shuffle', zone: { player: 'p1', zone: 'deck' }, seed: 4 });
  assert.equal(zones(s, 'p1').deck.length, 26);
});

// ---------- Vie, dégâts ----------

it('vie : compteur du Leader ; à 0 la partie se termine en mode assisté', () => {
  let s = soloGame();
  s = apply(s, { type: 'changeLife', player: 'p2', delta: -2 });
  assert.equal(s.players.p2.life, 13);
  s = apply(s, { type: 'setLife', player: 'p2', value: 0 });
  assert.equal(s.gameOver, undefined, 'bac à sable : pas de fin automatique');
  let a = soloGame({ assisted: true });
  a = apply(a, { type: 'changeLife', player: 'p2', delta: -15 });
  assert.equal(a.players.p2.life, 0);
  assert.equal(a.gameOver?.winner, 'p1');
});

it('dégâts : K.O. à HP atteints (mode assisté), effacés en fin de tour', () => {
  let s = soloGame({ assisted: true });
  const uid = inHand(s, 'p1');
  const hp = E.cardDef(s.cards[uid].cardId).hp;
  s = apply(s, { type: 'normalSummon', player: 'p1', uid });
  s = apply(s, { type: 'setDamage', uid, value: hp - 1 });
  assert.equal(E.remainingHp(s, uid), 1);
  s = apply(s, { type: 'endTurn', player: 'p1' });
  assert.equal(s.cards[uid].damage, 0, 'dégâts effacés à la fin du tour (dossier : Démo)');
  s = apply(s, { type: 'endTurn', player: 'p2' });
  s = apply(s, { type: 'setDamage', uid, value: hp });
  assert.ok(zones(s, 'p1').trash.includes(uid));
  assert.ok(!zones(s, 'p1').characters.includes(uid));
});

it('incliner / redresser : readyAll redresse Leader, Personnages et Apparition', () => {
  let s = soloGame();
  const leader = zones(s, 'p1').leader[0];
  const uid = inHand(s, 'p1');
  s = apply(s, { type: 'normalSummon', player: 'p1', uid }, { type: 'setRested', uid: leader, rested: true }, { type: 'setRested', uid, rested: true });
  s = apply(s, { type: 'readyAll', player: 'p1' });
  assert.ok([leader, uid, zones(s, 'p1').summon[0]].every((u) => !s.cards[u].rested));
});

// ---------- Historique, abandon ----------

it('historique : Annuler revient à l\'état précédent, le chat est gardé', () => {
  let session = E.createSession(soloGame());
  const before = session.state;
  session = E.dispatch(session, { type: 'draw', player: 'p1', count: 1 });
  session = E.dispatch(session, { type: 'chat', player: 'p2', text: 'salut', at: 1 });
  session = E.dispatch(session, { type: 'requestUndo', player: 'p1' });
  assert.ok(session.state.undoRequest);
  session = E.dispatch(session, { type: 'answerUndo', player: 'p2', accept: true });
  assert.deepEqual(zones(session.state, 'p1').hand, zones(before, 'p1').hand);
  assert.equal(session.state.chat.length, 1);
  assert.ok(session.state.seq > before.seq);
  assert.equal(session.state.undoRequest, undefined);
});

it('abandon : la partie est terminée et ne bouge plus', () => {
  let s = apply(soloGame(), { type: 'concede', player: 'p1' });
  assert.equal(s.gameOver?.winner, 'p2');
  const hand = zones(s, 'p2').hand.length;
  s = apply(s, { type: 'draw', player: 'p2', count: 1 });
  assert.equal(zones(s, 'p2').hand.length, hand);
});

// ---------- Mots-clés, combat, chaîne de Soutiens (mode assisté) ----------

/** Pose une carte du joueur (prise dans son deck, sa main ou sa défausse) dans une zone. */
function put(s, p, cardId, zone, index) {
  const z = zones(s, p);
  const uid = [...z.deck, ...z.hand, ...z.trash].find((u) => s.cards[u].cardId === cardId && !z[zone].includes(u));
  assert.ok(uid, `${cardId} introuvable chez ${p}`);
  return apply(s, { type: 'moveCard', uid, to: { player: p, zone }, index });
}
const uidOf = (s, p, cardId, zone) => zones(s, p)[zone].find((u) => s.cards[u].cardId === cardId);
const leaderOf = (s, p) => zones(s, p).leader[0];

/** Partie assistée (p1 Naruto, p2 Sasuke) : cartes posées au tour 1, puis `advance` fins de tour. */
function board({ p1 = {}, p2 = {}, advance = 2 } = {}) {
  let s = soloGame({ assisted: true });
  for (const [p, spec] of [['p1', p1], ['p2', p2]]) {
    for (const [zone, ids] of Object.entries(spec)) for (const id of ids) s = put(s, p, id, zone);
  }
  for (let i = 0; i < advance; i++) s = apply(s, { type: 'endTurn', player: s.turn.activePlayer });
  return s;
}

it('mots-clés : tous les textes des decks de démo sont automatisés', () => {
  const ids = E.demoDecks().flatMap((d) => [d.leader, ...Object.keys(d.cards)]);
  for (const id of ids) assert.deepEqual(E.cardRules(id).manual, [], `${id} : reste à la main`);
  assert.ok(E.cardRules('N-003').rush && E.cardRules('N-003').cannotNormalSummon);
  assert.equal(E.cardRules('N-007').rushAtPower, 10);
  assert.ok(E.cardRules('N-012').abilities[0].once);
  assert.deepEqual(E.cardRules('N-014').requirements, [{ count: 2, trait: undefined, minPower: undefined }]);
  assert.deepEqual(E.cardRules('N-003').requirements, [{ count: 2, trait: undefined, minPower: 10 }]);
  assert.equal(E.cardRules('N-011').abilities.length + E.cardRules('N-019').abilities.length, 0, 'Ino et Jugo sans effet (Jump Festa 2027)');
  for (const id of GENCON.map((c) => c.id)) assert.deepEqual(E.cardRules(id).manual, [], `${id} : reste à la main`);
  assert.equal(E.cardRules('N-002').support.choose.max, 1);
  assert.ok(E.cardRules('N-001').hasRecovery);
  // Une formule inconnue est signalée, pas ignorée.
  E.setCatalog([{ id: 'X-1', name: 'Test', type: 'Character', text: ['[On Summon] Do something new.'] }]);
  assert.deepEqual(E.cardRules('X-1').manual, ['Do something new.']);
  E.setCatalog([...FILE.cards, ...GENCON], FILE.decks);
});

it('attaque : Leader adverse touché du DMG, attaquant incliné ; pas pendant son premier tour', () => {
  const t1 = board({ p1: { characters: ['N-007'] }, advance: 0 });
  const minato1 = uidOf(t1, 'p1', 'N-007', 'characters');
  assert.ok(refused(t1, apply(t1, { type: 'declareAttack', player: 'p1', attacker: minato1, target: leaderOf(t1, 'p2') })));
  let s = board({ p1: { characters: ['N-007'] } });
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: leaderOf(s, 'p2') });
  assert.equal(s.players.p2.life, 13);
  assert.ok(s.cards[minato].rested);
  assert.equal(s.battle, undefined);
  assert.ok(refused(s, apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: leaderOf(s, 'p2') })), 'déjà incliné');
});

it('attaque : le Leader attaque le Leader adverse (DMG) et un Personnage incliné (POW)', () => {
  let s = board({ p2: { characters: ['N-013'] } });
  const chef = leaderOf(s, 'p1');
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: chef, target: leaderOf(s, 'p2') });
  assert.equal(s.players.p2.life, 15 - E.cardDef(s.cards[chef].cardId).dmg);
  assert.ok(s.cards[chef].rested);
});

it('attaque : Personnage posé ce tour sans [Rush] refusé ; cible redressée refusée ; K.O. aux HP', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { characters: ['N-013'] } });
  const fresh = put(s, 'p1', 'N-002', 'characters');
  const choji = uidOf(fresh, 'p1', 'N-002', 'characters');
  assert.ok(refused(fresh, apply(fresh, { type: 'declareAttack', player: 'p1', attacker: choji, target: leaderOf(s, 'p2') })));
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  const itachi = uidOf(s, 'p2', 'N-013', 'characters');
  assert.ok(refused(s, apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: itachi })));
  s = apply(s, { type: 'setRested', uid: itachi, rested: true }, { type: 'declareAttack', player: 'p1', attacker: minato, target: itachi });
  assert.ok(zones(s, 'p2').trash.includes(itachi), 'POW 8 contre HP 8');
});

it('riposte : fenêtre chez le défenseur, Sakura renvoie l\'attaquant, pas de dégâts', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-020'] } });
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  const sakura = zones(s, 'p2').support[0];
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: leaderOf(s, 'p2') });
  assert.deepEqual(s.window, { player: 'p2', kind: 'attack' });
  assert.equal(s.battle.step, 'supports');
  assert.ok(refused(s, apply(s, { type: 'endTurn', player: 'p1' })), 'fin de tour bloquée pendant l\'attaque');
  assert.ok(refused(s, apply(s, { type: 'passResponse', player: 'p1' })), 'la fenêtre est au défenseur');
  const copy = JSON.parse(JSON.stringify(s));
  assert.deepEqual([copy.battle, copy.window], [s.battle, s.window], 'attaque et fenêtre partagées par l\'état (Duel)');
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: sakura, targets: [minato] });
  assert.equal(E.availableChakra(s, 'p2'), 4);
  assert.deepEqual(s.window, { player: 'p1', kind: 'support' }, 'l\'attaquant peut répondre');
  s = apply(s, { type: 'passResponse', player: 'p1' });
  assert.ok(zones(s, 'p1').hand.includes(minato));
  assert.ok(zones(s, 'p2').trash.includes(sakura));
  assert.equal(s.players.p2.life, 15);
  assert.equal(s.battle, undefined);
  assert.equal(s.window, undefined);
});

it('chaîne LIFO : Kakashi annule Sakura (Vie −2), puis les dégâts passent', () => {
  let s = board({ p1: { characters: ['N-007'], support: ['N-009'] }, p2: { support: ['N-020'] } });
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  const kakashi = zones(s, 'p1').support[0];
  const sakura = zones(s, 'p2').support[0];
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: leaderOf(s, 'p2') });
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: sakura, targets: [minato] });
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: kakashi });
  assert.equal(s.chain.length, 0, 'p2 ne peut plus répondre : la chaîne se résout');
  assert.equal(s.players.p1.life, 13);
  assert.ok(zones(s, 'p1').characters.includes(minato), 'Sakura annulée');
  assert.ok(zones(s, 'p2').trash.includes(sakura) && zones(s, 'p1').trash.includes(kakashi));
  assert.equal(s.players.p2.life, 13, 'Minato DMG 2');
});

it('Soutien depuis la main en réponse pendant son tour (Kakashi) ; refusé pendant le tour adverse', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-020'] } });
  s = put(s, 'p1', 'N-009', 'hand');
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  const kakashi = uidOf(s, 'p1', 'N-009', 'hand');
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: minato, target: leaderOf(s, 'p2') });
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: zones(s, 'p2').support[0], targets: [minato] });
  assert.equal(s.window?.player, 'p1', 'fenêtre de réponse chez le joueur actif (main non vide)');
  assert.equal(E.supportRefusal(s, 'p1', kakashi), null);
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: kakashi });
  assert.ok(zones(s, 'p1').characters.includes(minato), 'Sakura annulée depuis la main');
  let t = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-020'] }, advance: 3 });
  t = put(t, 'p1', 'N-009', 'hand');
  assert.match(E.supportRefusal(t, 'p1', uidOf(t, 'p1', 'N-009', 'hand')), /pendant ton tour|fenêtre/);
});

it('Soutiens : Shikamaru interrompt l\'attaque, Karin apparaît et rend 2 Vies', () => {
  let s = board({ p1: { support: ['N-008'] }, p2: { characters: ['N-013'] }, advance: 3 });
  assert.equal(s.turn.activePlayer, 'p2');
  const itachi = uidOf(s, 'p2', 'N-013', 'characters');
  const shika = zones(s, 'p1').support[0];
  s = apply(s, { type: 'declareAttack', player: 'p2', attacker: itachi, target: leaderOf(s, 'p1') });
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: shika }, { type: 'passResponse', player: 'p2' });
  assert.ok(zones(s, 'p1').characters.includes(shika));
  assert.equal(s.players.p1.life, 15);
  assert.equal(s.battle, undefined);

  let k = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-010'] } });
  const karin = zones(k, 'p2').support[0];
  k = apply(k, { type: 'declareAttack', player: 'p1', attacker: uidOf(k, 'p1', 'N-007', 'characters'), target: leaderOf(k, 'p2') });
  k = apply(k, { type: 'activateSupport', player: 'p2', uid: karin }, { type: 'passResponse', player: 'p1' });
  assert.ok(zones(k, 'p2').characters.includes(karin));
  assert.equal(k.players.p2.life, 15, '15 + 2 − 2');
});

it('Soutiens : Rasengan depuis la main K.O. tout, sauf le Personnage protégé (Suigetsu Gen Con)', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { characters: ['N-013', 'N-019'], support: ['N-021'] } });
  s = put(s, 'p1', 'N-004', 'hand');
  const naruto = uidOf(s, 'p1', 'N-004', 'hand');
  const itachi = uidOf(s, 'p2', 'N-013', 'characters');
  const sui = zones(s, 'p2').support[0];
  s = retag(s, sui, 'GC-021');
  assert.ok(refused(s, apply(s, { type: 'activateSupport', player: 'p1', uid: naruto, targets: [itachi] })), 'Rasengan ne choisit pas');
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: naruto });
  assert.deepEqual(s.window, { player: 'p2', kind: 'support' });
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: sui, targets: [itachi] }, { type: 'passResponse', player: 'p1' });
  assert.deepEqual(zones(s, 'p2').characters, [itachi]);
  assert.equal(zones(s, 'p1').characters.length, 0);
  assert.ok(zones(s, 'p1').trash.includes(naruto));
  assert.ok(zones(s, 'p2').trash.includes(sui), 'Suigetsu est apparu puis a été K.O.');
});

it('Soutiens : moments respectés (opponentAttack hors attaque, depuis la main pendant le tour adverse)', () => {
  let s = board({ p2: { support: ['N-017'] } });
  const oro = zones(s, 'p2').support[0];
  assert.ok(refused(s, apply(s, { type: 'activateSupport', player: 'p2', uid: oro, targets: [] })), 'pas de fenêtre');
  s = put(s, 'p1', 'N-006', 'hand');
  const jiraiya = uidOf(s, 'p1', 'N-006', 'hand');
  assert.ok(refused(s, apply(s, { type: 'activateSupport', player: 'p1', uid: jiraiya, targets: [] })), 'opponentAttack pendant son tour');
});

it('[Activate: Main] Leader Naruto : 1 Chakra, +3 POW ; Minato à 10 POW gagne [Rush]', () => {
  let s = board({ p1: { characters: ['N-007'] } });
  const minato = uidOf(s, 'p1', 'N-007', 'characters');
  s = apply(s, { type: 'activateAbility', player: 'p1', uid: leaderOf(s, 'p1'), targets: [minato] });
  assert.equal(E.currentPower(s, minato), 11);
  assert.equal(E.availableChakra(s, 'p1'), 4);
  assert.ok(E.hasRush(s, minato));
  s = apply(s, { type: 'endTurn', player: 'p1' });
  assert.equal(E.currentPower(s, minato), 8, 'le bonus tombe en fin de tour');
});

it('[Activate: Main] [Once Per Turn] Leader Sasuke : pioche 1, choix de la carte remise sur le deck', () => {
  let s = board({ advance: 1 });
  const hand = zones(s, 'p2').hand.length;
  s = apply(s, { type: 'activateAbility', player: 'p2', uid: leaderOf(s, 'p2') });
  assert.equal(zones(s, 'p2').hand.length, hand + 1);
  assert.equal(s.pending[0].player, 'p2');
  assert.ok(refused(s, apply(s, { type: 'endTurn', player: 'p2' })), 'choix en attente');
  const back = zones(s, 'p2').hand[0];
  s = apply(s, { type: 'chooseCards', player: 'p2', uids: [back] });
  assert.equal(zones(s, 'p2').deck[0], back);
  assert.equal(s.pending, undefined);
  assert.ok(refused(s, apply(s, { type: 'activateAbility', player: 'p2', uid: leaderOf(s, 'p2') })));
});

it('EX : [Summon Requirements], [Rush], [On Summon] Naruto depuis la défausse, effets annulés', () => {
  let s = board({ p1: { characters: ['N-002', 'N-008'], trash: ['N-004'] } });
  s = put(s, 'p1', 'N-003', 'hand');
  const ex = uidOf(s, 'p1', 'N-003', 'hand');
  const choji = uidOf(s, 'p1', 'N-002', 'characters');
  const shika = uidOf(s, 'p1', 'N-008', 'characters');
  assert.ok(refused(s, apply(s, { type: 'normalSummon', player: 'p1', uid: ex })));
  assert.ok(refused(s, apply(s, { type: 'summonEx', player: 'p1', uid: ex, sacrifices: [choji, shika] })), 'aucun à 10 POW');
  s = apply(s, { type: 'setPowerModifier', uid: choji, value: 3 });
  assert.ok(refused(s, apply(s, { type: 'summonEx', player: 'p1', uid: ex, sacrifices: [choji, shika] })), 'il en faut 2 à 10 POW');
  s = apply(s, { type: 'setPowerModifier', uid: shika, value: 4 });
  s = apply(s, { type: 'summonEx', player: 'p1', uid: ex, sacrifices: [choji, shika] });
  assert.deepEqual(zones(s, 'p1').characters, [ex]);
  assert.ok(s.pending[0].min === 0 && s.pending[0].candidates.length > 0);
  const fromTrash = uidOf(s, 'p1', 'N-004', 'trash');
  s = apply(s, { type: 'chooseCards', player: 'p1', uids: [fromTrash] });
  assert.ok(zones(s, 'p1').characters.includes(fromTrash) && s.cards[fromTrash].negated);
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: ex, target: leaderOf(s, 'p2') });
  assert.equal(s.players.p2.life, 12, '[Rush] : attaque le tour de son arrivée, DMG 3');
});

it('Ino (Gen Con) : [Once Per Turn] avec Shikamaru et Choji, +5 POW / +1 DMG et [Rush]', () => {
  let s = board({ p1: { characters: ['N-011', 'N-008', 'N-002'] } });
  const ino = uidOf(s, 'p1', 'N-011', 'characters');
  s = retag(s, ino, 'GC-011');
  s = apply(s, { type: 'activateAbility', player: 'p1', uid: ino });
  assert.equal(E.currentPower(s, ino), 10);
  assert.ok(refused(s, apply(s, { type: 'activateAbility', player: 'p1', uid: ino })));
  s = apply(s, { type: 'declareAttack', player: 'p1', attacker: ino, target: leaderOf(s, 'p2') });
  assert.equal(s.players.p2.life, 12);
});

it('[When Attacking] Jugo (Gen Con) révèle Karin et la fait apparaître ; [On Summon] Itachi bloque une attaque', () => {
  let s = board({ p2: { characters: ['N-019'] }, advance: 3 });
  s = retag(s, uidOf(s, 'p2', 'N-019', 'characters'), 'GC-019');
  s = put(s, 'p2', 'N-010', 'deck', 0);
  const karin = zones(s, 'p2').deck[0];
  s = apply(s, { type: 'declareAttack', player: 'p2', attacker: uidOf(s, 'p2', 'GC-019', 'characters'), target: leaderOf(s, 'p1') });
  assert.ok(zones(s, 'p2').characters.includes(karin));
  assert.equal(s.players.p1.life, 13);

  let t = board({ advance: 1 });
  t = put(t, 'p2', 'N-013', 'hand');
  t = put(t, 'p2', 'N-016', 'deck', 0);
  const itachi = uidOf(t, 'p2', 'N-013', 'hand');
  t = apply(t, { type: 'normalSummon', player: 'p2', uid: itachi });
  assert.equal(t.pending[0].source, itachi);
  t = apply(t, { type: 'chooseCards', player: 'p2', uids: [leaderOf(t, 'p1')] }, { type: 'endTurn', player: 'p2' });
  assert.ok(refused(t, apply(t, { type: 'declareAttack', player: 'p1', attacker: leaderOf(t, 'p1'), target: leaderOf(t, 'p2') })));
});

it('Koto Amatsukami (Gen Con) : annule Rasengan, puis Chakra bloqués ([Recovery] refusée)', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-016'] } });
  s = put(s, 'p1', 'N-004', 'hand');
  const naruto = uidOf(s, 'p1', 'N-004', 'hand');
  s = retag(s, zones(s, 'p2').support[0], 'GC-016');
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: naruto });
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: zones(s, 'p2').support[0] }, { type: 'passResponse', player: 'p1' });
  assert.equal(zones(s, 'p1').characters.length, 1, 'Rasengan annulé');
  assert.equal(s.players.p2.chakraLockUntil, 4);
  s = apply(s, { type: 'endTurn', player: 'p1' });
  assert.ok(refused(s, apply(s, { type: 'recovery', player: 'p2' })));
});

it('règles du dossier : [Recovery] pendant son tour (réglable), carte révélée sans place laissée sur le deck', () => {
  let s = board({ advance: 3 });
  assert.equal(s.turn.activePlayer, 'p2');
  assert.ok(refused(s, apply(s, { type: 'recovery', player: 'p1' })), 'pas pendant le tour adverse');
  const libre = apply(s, { type: 'setSettings', settings: { rules: { recoveryOwnTurnOnly: false } } });
  assert.ok(!refused(libre, apply(libre, { type: 'recovery', player: 'p1' })), 'règle communautaire « à tout moment »');

  let t = board({ p2: { characters: ['N-019', 'N-013', 'N-016', 'N-017', 'N-020'] }, advance: 3 });
  t = retag(t, uidOf(t, 'p2', 'N-019', 'characters'), 'GC-019');
  t = put(t, 'p2', 'N-010', 'deck', 0);
  const karin = zones(t, 'p2').deck[0];
  t = apply(t, { type: 'declareAttack', player: 'p2', attacker: uidOf(t, 'p2', 'GC-019', 'characters'), target: leaderOf(t, 'p1') });
  assert.equal(zones(t, 'p2').deck[0], karin, '5 Personnages : Karin reste sur le deck');
  assert.equal(t.players.p1.life, 13);
});

// ---------- Versions Jump Festa 2027 (changements du 19/12/2026) ----------

it('Jump Festa 2027 : Shisui annule puis Vie −1 ; Suigetsu apparaît et range la carte du dessus', () => {
  let s = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-016'] } });
  s = put(s, 'p1', 'N-004', 'hand');
  s = apply(s, { type: 'activateSupport', player: 'p1', uid: uidOf(s, 'p1', 'N-004', 'hand') });
  s = apply(s, { type: 'activateSupport', player: 'p2', uid: zones(s, 'p2').support[0] }, { type: 'passResponse', player: 'p1' });
  assert.equal(zones(s, 'p1').characters.length, 1, 'Rasengan annulé');
  assert.equal(s.players.p2.life, 14);
  assert.equal(s.players.p2.chakraLockUntil, undefined, 'plus de blocage des Chakra');

  let t = board({ p1: { characters: ['N-007'] }, p2: { support: ['N-021'] } });
  const sui = zones(t, 'p2').support[0];
  t = apply(t, { type: 'declareAttack', player: 'p1', attacker: uidOf(t, 'p1', 'N-007', 'characters'), target: leaderOf(t, 'p2') });
  assert.ok(refused(t, apply(t, { type: 'activateSupport', player: 'p2', uid: sui, targets: [leaderOf(t, 'p1')] })), 'plus de cible');
  t = apply(t, { type: 'activateSupport', player: 'p2', uid: sui }, { type: 'passResponse', player: 'p1' });
  assert.ok(zones(t, 'p2').characters.includes(sui));
  const top = zones(t, 'p2').deck[0];
  assert.deepEqual(t.pending[0].candidates, [top]);
  t = apply(t, { type: 'chooseCards', player: 'p2', uids: [top] });
  assert.equal(zones(t, 'p2').deck.at(-1), top, 'carte du dessus placée sous le deck');
  assert.equal(t.players.p2.life, 13, "l'attaque reprend après le choix");
});

it('Jump Festa 2027 : Sasuke EX (2 Personnages quelconques, DMG 4, bloque une attaque) ; Gamabunta cherche Jiraiya', () => {
  let s = board({ p2: { characters: ['N-013', 'N-020'] }, advance: 3 });
  s = put(s, 'p2', 'N-014', 'hand');
  const ex = uidOf(s, 'p2', 'N-014', 'hand');
  s = apply(s, { type: 'summonEx', player: 'p2', uid: ex, sacrifices: zones(s, 'p2').characters.slice() });
  assert.deepEqual(zones(s, 'p2').characters, [ex]);
  s = apply(s, { type: 'chooseCards', player: 'p2', uids: [leaderOf(s, 'p1')] });
  s = apply(s, { type: 'declareAttack', player: 'p2', attacker: ex, target: leaderOf(s, 'p1') });
  assert.equal(s.players.p1.life, 11, '[Rush], DMG 4');
  s = apply(s, { type: 'endTurn', player: 'p2' });
  assert.ok(refused(s, apply(s, { type: 'declareAttack', player: 'p1', attacker: leaderOf(s, 'p1'), target: leaderOf(s, 'p2') })));

  let g = board({ p1: { characters: ['N-002'] } });
  const choji = uidOf(g, 'p1', 'N-002', 'characters');
  g = put(g, 'p1', 'N-005', 'hand');
  g = apply(g, { type: 'setPowerModifier', uid: choji, value: 3 }, { type: 'summonEx', player: 'p1', uid: uidOf(g, 'p1', 'N-005', 'hand'), sacrifices: [choji] });
  const cands = g.pending[0].candidates;
  assert.ok(cands.length > 0 && cands.every((u) => g.cards[u].cardId === 'N-006'), 'seulement des Jiraiya (deck ou défausse)');
  assert.equal(g.pending[0].min, 0, '« up to 1 »');
  g = apply(g, { type: 'chooseCards', player: 'p1', uids: [cands[0]] });
  assert.ok(zones(g, 'p1').characters.includes(cands[0]));
});

it('Naruto EX : « same name as this card » ne propose que des Naruto Uzumaki', () => {
  let s = board({ p1: { characters: ['N-002', 'N-008'] } });
  s = put(s, 'p1', 'N-003', 'hand');
  for (const u of zones(s, 'p1').characters) s = apply(s, { type: 'setPowerModifier', uid: u, value: 5 });
  s = apply(s, { type: 'summonEx', player: 'p1', uid: uidOf(s, 'p1', 'N-003', 'hand'), sacrifices: zones(s, 'p1').characters.slice() });
  assert.ok(s.pending[0].candidates.length > 0);
  assert.ok(s.pending[0].candidates.every((u) => E.cardDef(s.cards[u].cardId).name === 'Naruto Uzumaki'));
});

it('chakra : jamais retournés face visible à la main en mode assisté (seulement [Recovery] ou un effet)', () => {
  let s = board({});
  s = apply(s, { type: 'flipChakra', player: 'p1', count: 2, faceUp: false });
  assert.equal(E.availableChakra(s, 'p1'), 3);
  assert.ok(refused(s, apply(s, { type: 'flipChakra', player: 'p1', count: 2, faceUp: true })));
  const down = zones(s, 'p1').chakra.find((u) => !s.cards[u].faceUp);
  assert.ok(refused(s, apply(s, { type: 'flip', uid: down })));
  s = apply(s, { type: 'endTurn', player: 'p1' }, { type: 'endTurn', player: 'p2' });
  assert.equal(E.availableChakra(s, 'p1'), 3, 'pas de retour au début du tour');
  s = apply(s, { type: 'recovery', player: 'p1' });
  assert.equal(E.availableChakra(s, 'p1'), 5);
  // Bac à sable : tout reste permis.
  let b = apply(soloGame(), { type: 'flipChakra', player: 'p1', count: 2, faceUp: false }, { type: 'flipChakra', player: 'p1', count: 2, faceUp: true });
  assert.equal(E.availableChakra(b, 'p1'), 5);
});
