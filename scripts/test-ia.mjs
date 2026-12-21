// Tests de l'IA du Dojo (chantier E) : des parties IA contre IA vont jusqu'au bout, sans action
// refusée par le moteur ni boucle infinie.
//
//   node scripts/test-ia.mjs

import { build } from 'esbuild';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'node_modules', '.cache', 'narutosimu-tests');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'ia.mjs');
await build({
  stdin: {
    contents: `
      export * from './src/game/catalog.ts';
      export * from './src/game/reducer.ts';
      export * from './src/rules/index.ts';
      export * from './src/ai/ia.ts';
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
const FILE = JSON.parse(readFileSync(join(root, 'data', 'cards.json'), 'utf8'));
E.setCatalog(FILE.cards, FILE.decks);

/** Générateur pseudo-aléatoire reproductible (mulberry32). */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Nombre de coups joués par type, toutes parties confondues. */
const STATS = {};

/** Tours du Leader Sasuke (Normal et Difficile) : l'effet « pioche 1, repose 1 » doit ouvrir le tour. */
const FILTRAGE = { premier: 0, tard: 0 };
const GESTES = ['normalSummon', 'summonEx', 'setSupport', 'activateSupport', 'declareAttack', 'recovery'];
function suivreFiltrage(s, a, niveau) {
  if (niveau === 'facile' || s.turn.activePlayer !== a.player || s.turn.phase !== 'main' || s.window || s.pending?.length) return;
  const engage = dernierEngagement === `${a.player}${s.turn.number}`;
  if (a.type === 'activateAbility' && s.cards[a.uid].cardId === 'N-012') FILTRAGE[engage ? 'tard' : 'premier']++;
  else if (GESTES.includes(a.type)) dernierEngagement = `${a.player}${s.turn.number}`;
}
let dernierEngagement = '';

/** Partie complète IA contre IA ; renvoie l'état final et le nombre d'actions. */
function partie({ seed, niveaux, decks = ['demo-naruto', 'demo-sasuke'] }) {
  const hasard = rng(seed);
  let s = E.createInitialState({ p1: 'IA 1', p2: 'IA 2' });
  s = E.applyAction(s, { type: 'setSettings', settings: { assisted: true } });
  s = E.applyAction(s, { type: 'lockDeck', player: 'p1', locked: E.demoLockedDeck(decks[0], seed * 7 + 1) });
  s = E.applyAction(s, { type: 'lockDeck', player: 'p2', locked: E.demoLockedDeck(decks[1], seed * 7 + 2) });
  s = E.applyAction(s, { type: 'rollDice', p1: seed % 2 ? 6 : 1, p2: seed % 2 ? 1 : 6 });
  let actions = 0;
  dernierEngagement = '';
  for (; actions < 3000 && !s.gameOver; actions++) {
    const a = E.choisirAction(s, 'p1', niveaux.p1, hasard) ?? E.choisirAction(s, 'p2', niveaux.p2, hasard);
    assert.ok(a, `personne n'agit (tour ${s.turn.number}, phase ${s.turn.phase}) : ${s.log.slice(-3).map((e) => e.text).join(' / ')}`);
    suivreFiltrage(s, a, niveaux[a.player]);
    const avant = s.log.length;
    s = E.applyAction(s, a);
    STATS[a.type] = (STATS[a.type] ?? 0) + 1;
    const refus = s.log.slice(avant).find((e) => e.text.startsWith('⚠'));
    assert.ok(!refus, `action refusée ${JSON.stringify(a)} : ${refus?.text}`);
  }
  return { s, actions };
}

const tours = [];
for (const [nom, niveaux] of [
  ['normal contre normal', { p1: 'normal', p2: 'normal' }],
  ['facile contre normal', { p1: 'facile', p2: 'normal' }],
  ['facile contre facile', { p1: 'facile', p2: 'facile' }],
  ['difficile contre normal', { p1: 'difficile', p2: 'normal' }],
  ['normal contre difficile', { p1: 'normal', p2: 'difficile' }],
]) {
  test(`IA : ${nom}, 6 parties jusqu'au bout sans refus`, () => {
    for (let seed = 1; seed <= 6; seed++) {
      const { s, actions } = partie({ seed, niveaux, decks: seed % 3 === 0 ? ['demo-sasuke', 'demo-naruto'] : ['demo-naruto', 'demo-sasuke'] });
      assert.ok(s.gameOver, `partie ${seed} non finie après ${actions} actions`);
      tours.push(`${nom} #${seed} : ${s.gameOver.winner} gagne au tour ${s.turn.number} (${s.gameOver.reason}), ${actions} actions`);
    }
  });
}

test('IA : miroir Naruto contre Naruto', () => {
  const { s } = partie({ seed: 9, niveaux: { p1: 'normal', p2: 'normal' }, decks: ['demo-naruto', 'demo-naruto'] });
  assert.ok(s.gameOver);
});

test('IA : le niveau normal attaque et pose des cartes', () => {
  const { s } = partie({ seed: 3, niveaux: { p1: 'normal', p2: 'normal' } });
  const textes = s.log.map((e) => e.text).join('\n');
  assert.match(textes, / attaque /);
  assert.match(textes, /apparaît|apparition|fait apparaître/i);
});

test("IA : l'objectif du tour suit le danger et la course à la Vie", () => {
  const base = E.createInitialState({ p1: 'IA 1', p2: 'IA 2' });
  let s = E.applyAction(base, { type: 'lockDeck', player: 'p1', locked: E.demoLockedDeck('demo-naruto', 1) });
  s = E.applyAction(s, { type: 'lockDeck', player: 'p2', locked: E.demoLockedDeck('demo-sasuke', 2) });
  s = E.applyAction(s, { type: 'rollDice', p1: 6, p2: 1 });
  const vies = (p1, p2) => ({ ...s, players: { p1: { ...s.players.p1, life: p1 }, p2: { ...s.players.p2, life: p2 } } });
  assert.equal(E.objectifDuTour(vies(15, 1), 'p1'), 'gagner');
  assert.equal(E.objectifDuTour(vies(1, 15), 'p1'), 'defendre');
  assert.equal(E.objectifDuTour(vies(15, 15), 'p1'), 'construire');
});

test("IA : l'effet gratuit de Sasuke est utilisé avant tout autre geste du tour", () => {
  assert.ok(FILTRAGE.premier > 20, JSON.stringify(FILTRAGE));
  assert.equal(FILTRAGE.tard, 0, JSON.stringify(FILTRAGE));
});

test('IA : bilan', () => {
  console.log(tours.join('\n'));
  console.log(STATS);
  for (const t of ['normalSummon', 'setSupport', 'declareAttack', 'activateSupport', 'passResponse', 'summonEx', 'chooseCards']) {
    assert.ok(STATS[t] > 0, `l'IA ne joue jamais ${t}`);
  }
});
