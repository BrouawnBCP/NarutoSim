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
import { mkdirSync } from 'node:fs';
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

const only = process.argv.slice(2).join(' ').toLowerCase();
const it = (name, fn) => (!only || name.toLowerCase().includes(only) ? test(name, fn) : undefined);

// ---------- Outils ----------

const apply = (s, ...actions) => actions.reduce((acc, a) => E.applyAction(acc, a), s);
const zones = (s, p) => s.players[p].zones;
const lastLog = (s) => s.log[s.log.length - 1]?.text ?? '';
const refused = (before, after) => after.log.length > before.log.length && lastLog(after).startsWith('⚠');

/** Partie solo : les deux decks de démo posés, mains piochées. `assisted` : mode assisté. */
function soloGame({ assisted = false, seed = 1 } = {}) {
  let s = E.createInitialState({ p1: 'Alice', p2: 'Bob' });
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
  assert.equal(E.RULES.mulligan, 'secondOnly');
  assert.equal(E.RULES_RELIABILITY.supportFromFieldCharacter, '?');
  assert.throws(() => { E.RULES.handSize = 7; });
  let s = E.createInitialState({ p1: 'A', p2: 'B' });
  s = apply(s, { type: 'setSettings', settings: { rules: { handSize: 6 } } });
  const d = E.demoLockedDeck('demo-naruto', 3);
  s = apply(s, { type: 'loadDeck', player: 'p1', leader: d.leader, deck: d.deck, seed: 3 }, { type: 'setupGame', player: 'p1' });
  assert.equal(zones(s, 'p1').hand.length, 6);
});

// ---------- Avant-partie ----------

it('avant-partie : dés, 5 cartes chacun, seul le second joueur peut faire un mulligan', () => {
  let s = roomGame();
  assert.equal(zones(s, 'p1').hand.length, 5);
  assert.equal(zones(s, 'p2').hand.length, 5);
  assert.equal(s.lobby.mulligan.p1, 'kept', 'le premier joueur garde sa main d\'office');
  assert.ok(E.notStarted(s));
  const before = s;
  s = apply(s, { type: 'mulligan', player: 'p1', redraw: true, seed: 5 });
  assert.equal(s.lobby.mulligan.p1, 'kept');
  const oldHand = [...zones(s, 'p2').hand];
  s = apply(s, { type: 'mulligan', player: 'p2', redraw: true, seed: 5 });
  assert.equal(s.lobby.mulligan.p2, 'redrawn');
  assert.equal(zones(s, 'p2').hand.length, 5);
  assert.equal(zones(s, 'p2').deck.length, 25);
  assert.notDeepEqual(zones(s, 'p2').hand, oldHand);
  assert.ok(!E.notStarted(s));
  assert.equal(s.turn.firstPlayer, 'p1');
  assert.equal(s.turn.number, 1);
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
  let s = apply(roomGame({ assisted: true }), { type: 'mulligan', player: 'p2', redraw: false, seed: 1 });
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

it('deck vide : piocher fait perdre en mode assisté, pas en bac à sable', () => {
  let sandbox = soloGame();
  sandbox = apply(sandbox, { type: 'draw', player: 'p1', count: 40 });
  assert.equal(sandbox.gameOver, undefined);
  assert.equal(zones(sandbox, 'p1').deck.length, 0);
  let s = soloGame({ assisted: true });
  s = apply(s, { type: 'mill', player: 'p2', count: 25 });
  s = apply(s, { type: 'endTurn', player: 'p1' });
  assert.equal(s.gameOver?.winner, 'p1');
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

it('dégâts : K.O. à HP atteints (mode assisté), effacés au Refresh', () => {
  let s = soloGame({ assisted: true });
  const uid = inHand(s, 'p1');
  const hp = E.cardDef(s.cards[uid].cardId).hp;
  s = apply(s, { type: 'normalSummon', player: 'p1', uid });
  s = apply(s, { type: 'setDamage', uid, value: hp - 1 });
  assert.equal(E.remainingHp(s, uid), 1);
  s = apply(s, { type: 'endTurn', player: 'p1' }, { type: 'endTurn', player: 'p2' });
  assert.equal(s.cards[uid].damage, 0, 'dégâts effacés au Refresh');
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
