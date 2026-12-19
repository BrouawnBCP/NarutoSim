// Allure de Filou selon la distance : un pas de côté, la marche, ou la course suivie de son arrivée
// (relâchement, quelques pas, arrêt ; repères d'animations.json).

import ANIMATIONS from '../assets/mascotte/animations.json';
import { ART } from './guidePlacement';

export type Side = 'droite' | 'gauche';

/** Allures, en pixels du dessin par seconde (accordées à la foulée des planches). */
const WALK_SPEED = 160;
const RUN_SPEED = 430;
/** Au-delà de cette distance (pixels du dessin), il court. */
const RUN_FROM = 270;
/** Élan au départ d'une course (ms). */
const START_MS = 200;
/** Cycles de course au plus : au-delà, il court plus vite plutôt que plus longtemps. */
const MAX_CYCLES = 3;
/** Demi-cycle de marche : il s'arrête un pied posé. */
const STEP_MS = ANIMATIONS['marche-droite'].dureesMs.reduce((a, b) => a + b, 0) / 2;

export const RUN_CYCLE_MS = ANIMATIONS['course-droite'].dureesMs.reduce((a, b) => a + b, 0);

export interface Trip {
  side: Side;
  run: boolean;
  /** Course : moment où commence l'animation d'arrivée. */
  releaseMs: number;
  /** Fin de l'animation : l'action suivante peut commencer. */
  ms: number;
  /** Part du chemin parcourue au fil du temps (`offset` et `done` de 0 à 1). */
  path: { offset: number; done: number }[];
}

/** `distance` à l'écran, `height` du cadre de la mascotte, `side` : sens du déplacement. */
export function planTrip(distance: number, height: number, side: Side): Trip {
  const length = distance / (height / ART.crop.height);
  if (length <= RUN_FROM) {
    const ms = Math.max(1, Math.round(((length / WALK_SPEED) * 1000) / STEP_MS)) * STEP_MS;
    return { side, run: false, releaseMs: ms, ms, path: [{ offset: 0, done: 0 }, { offset: 1, done: 1 }] };
  }

  const marks = ANIMATIONS[`arrivee-${side}`];
  const release = (marks.debutMarcheMs - marks.debutRelachementMs) / 1000;
  const walking = (marks.debutArretMs - marks.debutMarcheMs) / 1000;
  const tailLength = ((RUN_SPEED + WALK_SPEED) / 2) * release + WALK_SPEED * walking;
  const cycles = Math.min(MAX_CYCLES, Math.max(1, Math.round((length - tailLength) / ((RUN_SPEED * RUN_CYCLE_MS) / 1000))));
  const run = (cycles * RUN_CYCLE_MS) / 1000;
  const start = START_MS / 1000;
  // Vitesse de course qui fait tomber juste : seule la marche d'arrivée garde la sienne.
  const speed = Math.max(WALK_SPEED, (length - WALK_SPEED * (start / 2 + release / 2 + walking)) / (run - start / 2 + release / 2));

  const releaseMs = cycles * RUN_CYCLE_MS;
  const stopMs = releaseMs + marks.debutArretMs - marks.debutRelachementMs;
  const ms = releaseMs + marks.actionSuivanteMs - marks.debutRelachementMs;
  /** Vitesse à l'instant t (ms) : élan, course, ralentissement, marche, arrêt. */
  const at = (t: number) => {
    const slowing = t - releaseMs;
    if (t < START_MS) return WALK_SPEED + (speed - WALK_SPEED) * (t / START_MS);
    if (slowing < 0) return speed;
    if (slowing < release * 1000) return speed + (WALK_SPEED - speed) * (slowing / (release * 1000));
    return t < stopMs ? WALK_SPEED : 0;
  };
  const STEP = 20;
  const travelled = [0];
  for (let t = 0; t < ms; t += STEP) travelled.push(travelled[travelled.length - 1] + at(t + STEP / 2) * Math.min(STEP, ms - t));
  const total = travelled[travelled.length - 1];
  const path = travelled.map((d, i) => ({ offset: Math.min(1, (i * STEP) / ms), done: d / total }));
  return { side, run: true, releaseMs, ms, path };
}
