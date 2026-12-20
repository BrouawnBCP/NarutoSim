// Test du tutoriel (chantier F) : chaque leçon jouée jusqu'au bout avec les gestes attendus,
// contre l'adversaire scripté, sur le vrai moteur. Lancer : node src/tutorial/test-tuto.mjs

import { build } from 'esbuild';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'node_modules', '.cache', 'narutosimu-tests');
mkdirSync(out, { recursive: true });
const bundle = join(out, 'tuto.mjs');
await build({
  stdin: {
    contents: `export * from './src/tutorial/lecons.ts'; export * from './src/tutorial/moteur.ts'; export * from './src/tutorial/scenario.ts';`,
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
const T = await import(pathToFileURL(bundle).href);
const { MOI, LUI } = T;

// Geste du joueur pour chaque étape : 'ok' (bouton ou clic sur la table), 'annuler', ou une action.
const atk = (c, attaquant, cible) => ({ type: 'declareAttack', player: MOI, attacker: attaquant, target: cible });
const SOLUTIONS = {
  table: [],
  'mise-en-place': [
    () => ({ type: 'rollDice', p1: 2, p2: 6 }),
    null,
    () => ({ type: 'mulligan', player: MOI, redraw: true, seed: 3 }),
  ],
  tour: [null, null, () => ({ type: 'endTurn', player: MOI })],
  apparition: [
    (c) => ({ type: 'normalSummon', player: MOI, uid: c.u(MOI, 'N-007', 'hand') }),
    (c) => ({ type: 'normalSummon', player: MOI, uid: c.u(MOI, 'N-011', 'hand') }),
    (c) => atk(c, c.leader(MOI), c.leader(LUI)),
  ],
  combat: [
    (c) => atk(c, c.leader(MOI), c.leader(LUI)),
    null,
    (c) => atk(c, c.u(MOI, 'N-007'), c.u(LUI, 'N-013')),
    (c) => atk(c, c.u(MOI, 'N-007'), c.u(LUI, 'N-019')),
    (c) => atk(c, c.u(MOI, 'N-011'), c.leader(LUI)),
  ],
  rush: [
    (c) => ({ type: 'normalSummon', player: MOI, uid: c.u(MOI, 'N-007', 'hand') }),
    (c) => ({ type: 'activateAbility', player: MOI, uid: c.leader(MOI), targets: [c.u(MOI, 'N-007')] }),
    (c) => atk(c, c.u(MOI, 'N-007'), c.leader(LUI)),
  ],
  soutiens: [
    (c) => ({ type: 'setSupport', player: MOI, uid: c.u(MOI, 'N-008', 'hand') }),
    (c) => ({ type: 'activateSupport', player: MOI, uid: c.u(MOI, 'N-002', 'hand'), targets: [c.u(MOI, 'N-007')] }),
  ],
  riposte: [null, (c) => ({ type: 'activateSupport', player: MOI, uid: c.u(MOI, 'N-008', 'support') })],
  chaine: [
    (c) => ({ type: 'activateSupport', player: MOI, uid: c.u(MOI, 'N-004', 'hand') }),
    null,
    (c) => ({ type: 'activateSupport', player: MOI, uid: c.u(MOI, 'N-009', 'support') }),
  ],
  ex: [
    (c) => ({ type: 'activateAbility', player: MOI, uid: c.leader(MOI), targets: [c.u(MOI, 'N-007')] }),
    (c) => ({ type: 'summonEx', player: MOI, uid: c.u(MOI, 'N-005', 'hand'), sacrifices: [c.u(MOI, 'N-007')] }),
    (c) => ({ type: 'chooseCards', player: MOI, uids: [c.s.pending[0].candidates[0]] }),
    null,
    () => ({ type: 'recovery', player: MOI }),
  ],
  outils: [(c) => ({ type: 'setRested', uid: c.u(MOI, 'N-007'), rested: true }), 'annuler'],
  fin: [null, (c) => atk(c, c.u(MOI, 'N-007'), c.leader(LUI))],
};

let echecs = 0;
for (const lecon of T.LECONS) {
  let p = T.debut(lecon);
  const traces = [];
  try {
    for (let garde = 0; garde < 200 && !T.finie(lecon, p); garde++) {
      // L'adversaire joue tant qu'il a quelque chose à faire.
      const adv = T.actionAdverse(lecon, p.session.state);
      if (adv) {
        traces.push(`adv ${adv.type}`);
        p = T.jouerAdverse(lecon, p, adv);
        continue;
      }
      const e = T.etapeDe(lecon, p);
      const sol = SOLUTIONS[lecon.id]?.[p.n];
      const n0 = p.n;
      if (sol === 'annuler') p = T.annuler(lecon, p);
      else if (typeof sol === 'function') {
        const a = sol(T.ctxDe(p.session.state));
        const r = T.jouer(lecon, p, a);
        assert.ok(!r.bloque, `étape ${p.n} : ${a.type} bloqué`);
        p = r.p;
        traces.push(`moi ${a.type} → ${p.session.state.log.at(-1)?.text}`);
      } else if (e.bouton || e.dom) {
        assert.ok(T.boutonPret(e, p.session.state) || e.dom, `étape ${p.n} : bouton pas prêt`);
        p = T.avancer(lecon, p);
      } else assert.fail(`étape ${p.n} bloquée (${e.texte.slice(0, 50)})`);
      assert.ok(p.n > n0 || T.etapeDe(lecon, p)?.etat, `étape ${n0} n'avance pas : ${p.session.state.log.at(-1)?.text}`);
    }
    assert.ok(T.finie(lecon, p), 'leçon pas finie');
    console.log(`ok  ${lecon.id}`);
  } catch (err) {
    echecs++;
    console.log(`ÉCHEC ${lecon.id} : ${err.message}\n   ${traces.slice(-6).join('\n   ')}`);
  }
}
process.exit(echecs ? 1 : 0);
