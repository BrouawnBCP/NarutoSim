// Sons de l'accueil : « clac » au changement de mode (fichier src/assets/sons/clac.wav), double
// claquement pour valider. Tant que le fichier n'est pas décodé, un clac synthétisé le remplace.

import urlClac from '../../assets/sons/clac.wav';

let ctx: AudioContext | null = null;
let echantillon: AudioBuffer | null = null;
let chargement: Promise<void> | null = null;

function charger(a: AudioContext) {
  chargement ??= fetch(urlClac)
    .then((r) => r.arrayBuffer())
    .then((b) => a.decodeAudioData(b))
    .then((buf) => {
      echantillon = buf;
    })
    .catch(() => undefined);
}

/** Joue le fichier ; renvoie false s'il n'est pas encore prêt. */
function jouer(a: AudioContext, t: number, vitesse: number, force: number): boolean {
  if (!echantillon) return false;
  const src = a.createBufferSource();
  src.buffer = echantillon;
  src.playbackRate.value = vitesse;
  const g = a.createGain();
  g.gain.value = force;
  src.connect(g).connect(a.destination);
  src.start(t);
  return true;
}

function audio(): AudioContext | null {
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    charger(ctx);
    return ctx;
  } catch {
    return null;
  }
}

const VOLUME = 0.5;

/** Un coup de bois sec : souffle filtré (l'attaque) + deux résonances courtes (le corps du bois). */
function coup(a: AudioContext, t: number, hauteur: number, force: number) {
  const sortie = a.createGain();
  sortie.gain.value = VOLUME * force;
  sortie.connect(a.destination);

  // Attaque : bruit blanc très bref passé dans un passe-bande aigu.
  const n = Math.floor(a.sampleRate * 0.03);
  const tampon = a.createBuffer(1, n, a.sampleRate);
  const d = tampon.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 4);
  const bruit = a.createBufferSource();
  bruit.buffer = tampon;
  const filtre = a.createBiquadFilter();
  filtre.type = 'bandpass';
  filtre.frequency.value = 2600 * hauteur;
  filtre.Q.value = 1.2;
  const gBruit = a.createGain();
  gBruit.gain.value = 0.9;
  bruit.connect(filtre).connect(gBruit).connect(sortie);
  bruit.start(t);

  // Corps : résonances du bois, qui s'éteignent en quelques dizaines de millisecondes.
  for (const [f, g, duree] of [[1180, 0.55, 0.07], [2950, 0.25, 0.04]] as const) {
    const osc = a.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f * hauteur * 1.04, t);
    osc.frequency.exponentialRampToValueAtTime(f * hauteur, t + 0.02);
    const env = a.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(g, t + 0.002);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duree);
    osc.connect(env).connect(sortie);
    osc.start(t);
    osc.stop(t + duree + 0.02);
  }
}

/** À appeler tôt (premier geste) pour que le premier clac soit déjà le fichier. */
export function prechargerSons(): void {
  audio();
}

/** Changement de mode : un « clac ». Légère variation de hauteur pour ne pas lasser. */
export function clac(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.005;
  if (!jouer(a, t, 0.98 + Math.random() * 0.04, 1)) coup(a, t, 0.97 + Math.random() * 0.06, 1);
}

/** Validation : « clac-clac » des claquoirs, le second plus fort. */
export function clacValider(): void {
  const a = audio();
  if (!a) return;
  const t = a.currentTime + 0.005;
  if (jouer(a, t, 1, 0.8)) {
    jouer(a, t + 0.09, 1.08, 1);
    return;
  }
  coup(a, t, 1, 0.8);
  coup(a, t + 0.09, 1.08, 1.1);
}
