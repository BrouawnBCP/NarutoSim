// Recherche de nuit pour l'IA difficile (chantier E) : essaie sans fin des variantes (poids du
// jugement ET réglages de la recherche : mondes possibles, plans, profondeur, réponses adverses,
// mulligan), les fait jouer contre le champion du moment sur tous les cœurs du processeur, et garde
// le meilleur. Tourne seul, sans surveillance ; le champion est enregistré à chaque progrès.
//
//   node scripts/nuit-ia.mjs [heures=7] [msMax=60]
//
// Résultats : node_modules/.cache/narutosimu-tests/nuit-ia.log et nuit-ia-champion.json
// (à recopier dans PROFIL_DIFFICILE et RECHERCHE_DIFFICILE de src/ai/ia.ts).

import { build } from 'esbuild';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

// ------------------------------------------------------------------------------------------------
// Travailleur : joue les parties qu'on lui envoie.

if (!isMainThread) {
  const E = await import(workerData.bundle);
  const FILE = JSON.parse(readFileSync(workerData.cards, 'utf8'));
  E.setCatalog(FILE.cards, FILE.decks);
  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  parentPort.on('message', ({ id, seed, decks, cfg }) => {
    try {
      const hasard = rng(seed);
      let s = E.createInitialState({ p1: 'A', p2: 'B' });
      s = E.applyAction(s, { type: 'setSettings', settings: { assisted: true } });
      s = E.applyAction(s, { type: 'lockDeck', player: 'p1', locked: E.demoLockedDeck(decks[0], seed * 7 + 1) });
      s = E.applyAction(s, { type: 'lockDeck', player: 'p2', locked: E.demoLockedDeck(decks[1], seed * 7 + 2) });
      s = E.applyAction(s, { type: 'rollDice', p1: seed % 2 ? 6 : 1, p2: seed % 2 ? 1 : 6 });
      const ms = { p1: 0, p2: 0 };
      const n = { p1: 0, p2: 0 };
      for (let i = 0; i < 3000 && !s.gameOver; i++) {
        let a = null;
        for (const p of ['p1', 'p2']) {
          const t = performance.now();
          a = E.choisirAction(s, p, 'difficile', hasard, cfg[p]);
          ms[p] += performance.now() - t;
          if (a) {
            n[p]++;
            break;
          }
        }
        if (!a) break;
        s = E.applyAction(s, a);
      }
      parentPort.postMessage({ id, winner: s.gameOver?.winner ?? null, ms: { p1: ms.p1 / Math.max(1, n.p1), p2: ms.p2 / Math.max(1, n.p2) } });
    } catch (e) {
      parentPort.postMessage({ id, winner: null, ms: { p1: 0, p2: 0 }, error: String(e) });
    }
  });
} else {
  await principal();
}

// ------------------------------------------------------------------------------------------------
// Chef d'orchestre.

async function principal() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const out = join(root, 'node_modules', '.cache', 'narutosimu-tests');
  mkdirSync(out, { recursive: true });
  const bundle = join(out, 'nuit-ia-bundle.mjs');
  await build({
    stdin: {
      contents: `
        export * from './src/game/catalog.ts';
        export * from './src/game/reducer.ts';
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

  const HEURES = process.argv[2] === 'comparer' ? 0 : +(process.argv[2] ?? 7);
  const MS_MAX = +(process.argv[3] ?? 60);
  const fin = Date.now() + HEURES * 3600e3;
  const journal = join(out, 'nuit-ia.log');
  const fichierChampion = join(out, 'nuit-ia-champion.json');
  const log = (t) => {
    const ligne = `[${new Date().toLocaleTimeString('fr-FR')}] ${t}`;
    console.log(ligne);
    appendFileSync(journal, ligne + '\n');
  };
  if (process.argv[2] !== 'comparer') writeFileSync(journal, '');

  const nb = Math.max(1, availableParallelism() - 1);
  const travailleurs = Array.from({ length: nb }, () => new Worker(fileURLToPath(import.meta.url), { workerData: { bundle: pathToFileURL(bundle).href, cards: join(root, 'data', 'cards.json') } }));
  const libres = [...travailleurs];
  const attente = [];
  const rappels = new Map();
  let prochainId = 0;
  for (const w of travailleurs) {
    w.on('message', (m) => {
      rappels.get(m.id)?.(m);
      rappels.delete(m.id);
      const suivant = attente.shift();
      if (suivant) suivant(w);
      else libres.push(w);
    });
  }
  const jouer = (tache) =>
    new Promise((resolve) => {
      const id = prochainId++;
      rappels.set(id, resolve);
      const envoyer = (w) => w.postMessage({ id, ...tache });
      const w = libres.pop();
      if (w) envoyer(w);
      else attente.push(envoyer);
    });

  // GRAINE=<n> : d'autres parties, pour confirmer un réglage choisi sur les parties habituelles.
  let graine = +(process.env.GRAINE ?? 10000);
  /** Parties A contre B : mêmes graines, chacun des deux côtés, les deux decks. */
  async function serie(a, b, parties) {
    const taches = [];
    for (let k = 0; k < parties; k++) {
      const seed = graine + Math.floor(k / 4);
      const decks = k % 4 < 2 ? ['demo-naruto', 'demo-sasuke'] : ['demo-sasuke', 'demo-naruto'];
      const aEnP1 = k % 2 === 0;
      taches.push(jouer({ seed, decks, cfg: aEnP1 ? { p1: a, p2: b } : { p1: b, p2: a } }).then((r) => ({ r, aEnP1 })));
    }
    graine += Math.ceil(parties / 4) + 1;
    const res = await Promise.all(taches);
    let g = 0;
    let n = 0;
    let ms = 0;
    for (const { r, aEnP1 } of res) {
      ms += aEnP1 ? r.ms.p1 : r.ms.p2;
      if (!r.winner) continue;
      n++;
      if ((r.winner === 'p1') === aEnP1) g++;
    }
    return { g, n, ms: ms / res.length };
  }

  // ----- Variantes -----
  const depart = { profil: { ...E.PROFIL_DIFFICILE }, recherche: { ...E.RECHERCHE_DIFFICILE } };
  let champion = structuredClone(depart);
  const tirage = (() => {
    let a = Date.now() >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  })();
  // Mode comparaison : `node scripts/nuit-ia.mjs comparer '<json>' [parties] ['<json actuel>']` joue le Difficile actuel
  // contre lui-même modifié par <json> ({ profil?: {...}, recherche?: {...} }), puis s'arrête.
  if (process.argv[2] === 'comparer') {
    const mod = JSON.parse(process.argv[3] ?? '{}');
    const autre = { profil: { ...depart.profil, ...mod.profil }, recherche: { ...depart.recherche, ...mod.recherche } };
    // 5e argument facultatif : modifie aussi le camp « actuel ».
    const modA = JSON.parse(process.argv[5] ?? '{}');
    const actuel = { profil: { ...depart.profil, ...modA.profil }, recherche: { ...depart.recherche, ...modA.recherche } };
    const r = await serie(actuel, autre, +(process.argv[4] ?? 200));
    log(`Comparaison : actuel ${process.argv[5] ?? ''} contre ${process.argv[3]} : ${r.g}/${r.n} (${((100 * r.g) / Math.max(1, r.n)).toFixed(0)} %), ${r.ms.toFixed(0)} ms par geste`);
    for (const w of travailleurs) await w.terminate();
    return;
  }
  const CLES = Object.keys(depart.profil).filter((k) => k !== 'risqueIncline');
  const borne = (v, a, b) => Math.max(a, Math.min(b, v));
  function muter(c) {
    const v = structuredClone(c);
    const changes = [];
    if (tirage() < 0.35) {
      const r = v.recherche;
      const quoi = ['mondes', 'plans', 'profondeurTour', 'poidsCourant', 'reponsesAdverses', 'mulliganMin'][Math.floor(tirage() * 6)];
      const pm = tirage() < 0.5 ? -1 : 1;
      if (quoi === 'mondes') r.mondes = borne(r.mondes + pm, 1, 4);
      if (quoi === 'plans') r.plans = borne(r.plans + pm, 0, 6);
      if (quoi === 'profondeurTour') r.profondeurTour = borne(r.profondeurTour + pm, 1, 8);
      if (quoi === 'poidsCourant') r.poidsCourant = Math.round(borne(r.poidsCourant * Math.exp((tirage() - 0.5) * 1.2) + (r.poidsCourant === 0 ? 0.1 : 0), 0, 2) * 1000) / 1000;
      if (quoi === 'reponsesAdverses') r.reponsesAdverses = !r.reponsesAdverses;
      if (quoi === 'mulliganMin') r.mulliganMin = borne(r.mulliganMin + pm, 1, 3);
      changes.push(`${quoi} ${c.recherche[quoi]} → ${r[quoi]}`);
    } else {
      const n = 1 + Math.floor(tirage() * 3);
      for (let i = 0; i < n; i++) {
        const cle = CLES[Math.floor(tirage() * CLES.length)];
        v.profil[cle] = Math.round(v.profil[cle] * Math.exp((tirage() - 0.5) * 1.2) * 1000) / 1000;
        changes.push(`${cle} ${c.profil[cle]} → ${v.profil[cle]}`);
      }
    }
    return { v, changes };
  }

  log(`Recherche de nuit : ${HEURES} h, ${nb} travailleurs, ${MS_MAX} ms par geste au plus.`);
  let essais = 0;
  let progres = 0;
  while (Date.now() < fin) {
    essais++;
    const { v, changes } = muter(champion);
    // Test séquentiel : 48 parties, puis 48 de plus si c'est prometteur.
    let { g, n, ms } = await serie(v, champion, 48);
    let verdict = 'rejeté';
    if (ms > MS_MAX) verdict = `trop lent (${ms.toFixed(0)} ms)`;
    else if (n && g / n >= 0.52) {
      const suite = await serie(v, champion, 48);
      g += suite.g;
      n += suite.n;
      if (n && g / n >= 0.56) {
        champion = v;
        progres++;
        verdict = 'NOUVEAU CHAMPION';
        writeFileSync(fichierChampion, JSON.stringify(champion, null, 2));
      }
    }
    log(`#${essais} ${g}/${n} (${n ? ((100 * g) / n).toFixed(0) : 0} %, ${ms.toFixed(0)} ms) ${verdict} : ${changes.join(', ')}`);
  }

  // ----- Bilan : champion contre le réglage de départ -----
  const bilan = await serie(champion, depart, 200);
  log(`Bilan : ${progres} progrès en ${essais} essais ; champion contre départ : ${bilan.g}/${bilan.n} (${((100 * bilan.g) / Math.max(1, bilan.n)).toFixed(0)} %), ${bilan.ms.toFixed(0)} ms par geste`);
  log(`Champion : ${JSON.stringify(champion)}`);
  writeFileSync(fichierChampion, JSON.stringify({ ...champion, bilan: { gagnees: bilan.g, parties: bilan.n, ms: bilan.ms } }, null, 2));
  for (const w of travailleurs) await w.terminate();
}
