/**
 * Effets sonores synthétisés (Web Audio, aucun fichier à charger). Leur volume est réglé à part
 * de la musique (bouton 🔔 à côté du haut-parleur) : on peut couper l'une et garder les autres.
 */
let ctx: AudioContext | null = null;

export type SoundPrefs = { volume: number; muted: boolean };
// « .v2 » : le son est devenu coupé par défaut ; l'ancienne clé (son actif d'office) est ignorée.
const SFX_KEY = 'opsimu.sfx.v2';

export function loadSfxPrefs(): SoundPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(SFX_KEY) ?? '');
    if (typeof p.volume === 'number' && typeof p.muted === 'boolean') return p;
  } catch {
    /* préférences absentes ou invalides */
  }
  return { volume: 0.7, muted: true };
}

export function saveSfxPrefs(p: SoundPrefs): void {
  localStorage.setItem(SFX_KEY, JSON.stringify(p));
}

function level(): number {
  const p = loadSfxPrefs();
  return p.muted ? 0 : p.volume;
}

type Tone = {
  freq: number;
  /** Fréquence d'arrivée (glissando), sinon note fixe. */
  to?: number;
  type?: OscillatorType;
  start?: number;
  dur: number;
  gain: number;
  /** Montée du son (s) : plus elle est longue, plus l'attaque est douce. */
  attack?: number;
};

/**
 * Sortie commune : filtre passe-bas (rien d'aigu ni de criard) et compresseur léger, pour une
 * ambiance calme quel que soit le son.
 */
/** Les sons métalliques (épée, bouclier) passent par une sortie `bright`, moins filtrée. */
const outs: Partial<Record<'soft' | 'bright', AudioNode>> = {};
function output(c: AudioContext, bright: boolean): AudioNode {
  const bus = bright ? 'bright' : 'soft';
  const known = outs[bus];
  if (known) return known;
  const filter = c.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = bright ? 6500 : 2400;
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -24;
  comp.ratio.value = 4;
  filter.connect(comp).connect(c.destination);
  outs[bus] = filter;
  return filter;
}

/** Souffle : bruit blanc filtré (passe-bas par défaut, ou passe-bande qui peut glisser). */
type Noise = {
  start?: number;
  dur: number;
  gain: number;
  /** Fréquence du filtre. */
  freq: number;
  to?: number;
  band?: boolean;
  /** Enfle puis retombe (souffle d'une lame), au lieu de s'éteindre depuis le début. */
  swell?: boolean;
};

function play(tones: Tone[], noises: Noise[] = [], bright = false): void {
  const vol = level();
  if (vol === 0) return;
  try {
    ctx ??= new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    const dest = output(ctx, bright);
    const now = ctx.currentTime + 0.01;
    for (const t of tones) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      const s = now + (t.start ?? 0);
      const attack = t.attack ?? 0.02;
      osc.type = t.type ?? 'sine';
      osc.frequency.setValueAtTime(t.freq, s);
      if (t.to) osc.frequency.exponentialRampToValueAtTime(t.to, s + t.dur);
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(t.gain * vol, s + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, s + t.dur);
      osc.connect(g).connect(dest);
      osc.start(s);
      osc.stop(s + t.dur + 0.02);
    }
    for (const n of noises) {
      const len = Math.ceil(ctx.sampleRate * n.dur);
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (n.swell ? Math.sin((Math.PI * i) / len) : 1 - i / len);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      const s = now + (n.start ?? 0);
      const filter = ctx.createBiquadFilter();
      filter.type = n.band ? 'bandpass' : 'lowpass';
      filter.frequency.setValueAtTime(n.freq, s);
      if (n.to) filter.frequency.exponentialRampToValueAtTime(n.to, s + n.dur);
      const g = ctx.createGain();
      g.gain.value = n.gain * vol;
      src.connect(filter).connect(g).connect(dest);
      src.start(s);
    }
  } catch {
    // Audio indisponible : on joue sans son.
  }
}

/** Carte montrée à l'adversaire : deux notes douces, comme un carillon. */
export function sfxPing(): void {
  play([
    { freq: 784, dur: 0.35, gain: 0.05 },
    { freq: 1047, start: 0.12, dur: 0.45, gain: 0.045 },
  ]);
}

/** Emote reçue ou envoyée : petite bulle qui éclate. */
export function sfxEmote(): void {
  play([{ freq: 420, to: 880, dur: 0.14, gain: 0.07, attack: 0.008 }]);
}

/** Début de mon tour : trois notes montantes, brèves, distinctes du carillon d'une carte montrée. */
export function sfxYourTurn(): void {
  play([
    { freq: 587, dur: 0.22, gain: 0.07 },
    { freq: 740, start: 0.1, dur: 0.22, gain: 0.065 },
    { freq: 880, start: 0.2, dur: 0.4, gain: 0.06 },
  ]);
}

/** Un choix m'est demandé : deux petits coups, le second plus haut (comme une question). */
export function sfxChoice(): void {
  play([
    { freq: 660, type: 'triangle', dur: 0.16, gain: 0.07, attack: 0.008 },
    { freq: 988, type: 'triangle', start: 0.14, dur: 0.28, gain: 0.06, attack: 0.008 },
  ]);
}

/** Demande d'annulation : deux glissandos descendants, comme un retour en arrière. */
export function sfxUndoRequest(): void {
  play([
    { freq: 880, to: 440, type: 'triangle', dur: 0.18, gain: 0.06 },
    { freq: 740, to: 370, type: 'triangle', start: 0.17, dur: 0.24, gain: 0.055 },
  ]);
}

/** Notes métalliques : partiels non harmoniques qui résonnent ensemble. */
function metal(freqs: number[], start: number, dur: number, gain: number): Tone[] {
  return freqs.map((freq, i) => ({ freq, start, dur: dur * (1 - i * 0.12), gain: gain / (1 + i * 0.4), attack: 0.003 }));
}

/** Attaque : la lame fend l'air, puis le coup d'épée tinte. */
export function sfxAttack(): void {
  play(
    metal([1245, 1870, 2790, 4150], 0.17, 0.42, 0.06),
    [
      { dur: 0.22, gain: 0.22, freq: 500, to: 3800, band: true, swell: true },
      { start: 0.17, dur: 0.07, gain: 0.12, freq: 3500, band: true },
    ],
    true,
  );
}

/** Bloqueur : l'épée frappe un bouclier (choc sourd et métal grave qui résonne). */
export function sfxBlock(): void {
  play(
    [{ freq: 190, to: 95, dur: 0.22, gain: 0.17, attack: 0.004 }, ...metal([392, 628, 1013, 1580, 2410], 0, 0.75, 0.075)],
    [{ dur: 0.09, gain: 0.16, freq: 1800, band: true }],
    true,
  );
}

/** Contre : parade, deux tintements vifs et montants. */
export function sfxCounter(): void {
  play(
    [...metal([1568, 2350], 0, 0.18, 0.05), ...metal([2093, 3136], 0.1, 0.32, 0.05)],
    [{ dur: 0.06, gain: 0.07, freq: 3000, band: true }],
    true,
  );
}

/** [Trigger] : envolée rapide et scintillante. */
export function sfxTrigger(): void {
  play(
    [523, 784, 1047, 1319, 1568].map((freq, i) => ({ freq, type: 'triangle' as const, start: i * 0.06, dur: 0.45, gain: 0.05, attack: 0.01 })),
    [],
    true,
  );
}

/** Personnage mis K.O. : impact qui s'effondre. */
export function sfxKo(): void {
  play(
    [{ freq: 240, to: 45, type: 'triangle', dur: 0.55, gain: 0.18, attack: 0.008 }],
    [{ dur: 0.4, gain: 0.17, freq: 900, to: 150 }],
  );
}

/** Carte qui quitte le terrain pour la main ou le deck : souffle qui remonte. */
export function sfxBounce(): void {
  play([{ freq: 260, to: 620, dur: 0.28, gain: 0.035 }], [{ dur: 0.28, gain: 0.12, freq: 2400, to: 600, band: true, swell: true }]);
}

/** Événement joué : souffle et accord, comme un sort lancé. */
export function sfxEvent(): void {
  play(
    [440, 554, 659].map((freq) => ({ freq, start: 0.08, dur: 0.6, gain: 0.04, attack: 0.08 })),
    [{ dur: 0.35, gain: 0.1, freq: 400, to: 2200, band: true, swell: true }],
  );
}

/** Carte défaussée : froissement bref et grave. */
export function sfxDiscard(): void {
  play([{ freq: 200, to: 140, dur: 0.12, gain: 0.04 }], [{ dur: 0.18, gain: 0.1, freq: 900, to: 350 }]);
}

/** DON!! attachée : tintement de pièce. */
export function sfxDon(): void {
  play(
    [
      { freq: 988, type: 'triangle', dur: 0.1, gain: 0.05, attack: 0.003 },
      { freq: 1319, type: 'triangle', start: 0.06, dur: 0.3, gain: 0.05, attack: 0.003 },
    ],
    [],
    true,
  );
}

/** Carte piochée : glissement de papier. */
export function sfxDraw(): void {
  play([], [{ dur: 0.13, gain: 0.11, freq: 1400, to: 3200, band: true, swell: true }]);
}

/** Fin de partie : fanfare montante en cas de victoire, descente lente en cas de défaite. */
export function sfxGameOver(won: boolean): void {
  const notes = won ? [523, 659, 784, 1047] : [392, 330, 262, 196];
  const step = won ? 0.15 : 0.28;
  play(notes.map((freq, i) => ({ freq, type: 'triangle' as const, start: i * step, dur: i === 3 ? 1.1 : step + 0.2, gain: 0.07, attack: 0.02 })));
}

/** Carte posée sur la table : petit « tap » feutré, comme une carte posée sur un tapis. */
export function sfxPlayCard(): void {
  play([{ freq: 330, to: 250, dur: 0.12, gain: 0.09, attack: 0.006 }], [{ dur: 0.05, gain: 0.06, freq: 1100 }]);
}

/**
 * Son « partie trouvée » : fichier `src/assets/sfx/match-found.(mp3|ogg|m4a|wav|webm)` s'il est présent
 * (pris automatiquement), sinon l'arpège synthétisé ci-dessous.
 */
const MATCH_FOUND_FILE = Object.values(
  import.meta.glob('../assets/sfx/match-found.{mp3,ogg,m4a,wav,webm}', { eager: true, query: '?url', import: 'default' }) as Record<string, string>,
)[0];

/** Adversaire trouvé (partie classée, adversaire qui rejoint la salle). */
export function sfxMatchFound(): void {
  const vol = level();
  if (vol === 0) return;
  if (MATCH_FOUND_FILE) {
    const audio = new Audio(MATCH_FOUND_FILE);
    audio.volume = Math.min(1, vol);
    audio.play().catch(() => matchFoundChime());
    return;
  }
  matchFoundChime();
}

/** Arpège de carillon, lent et doux (son de repli). */
function matchFoundChime(): void {
  const notes = [523, 659, 784, 1047];
  play(
    notes.flatMap((freq, i) => [
      { freq, start: i * 0.16, dur: 0.9, gain: 0.06, attack: 0.03 },
      // Harmonique légère : timbre de cloche plutôt que bip.
      { freq: freq * 2, start: i * 0.16, dur: 0.5, gain: 0.012, attack: 0.03 },
    ]),
  );
}

/** Carte de Vie perdue : coup sourd et rond, sans agressivité. */
export function sfxDamage(): void {
  play(
    [
      { freq: 150, to: 85, dur: 0.38, gain: 0.16, attack: 0.015 },
      { freq: 300, to: 220, dur: 0.22, gain: 0.03, attack: 0.015 },
    ],
    [{ dur: 0.12, gain: 0.05, freq: 450 }],
  );
}

/** Fin de combat : deux notes douces, montantes si on le gagne, descendantes si on le perd. */
export function sfxBattleEnd(won: boolean): void {
  const notes = won ? [587, 784] : [494, 392];
  play(notes.map((freq, i) => ({ freq, start: i * 0.14, dur: 0.5, gain: 0.05, attack: 0.03 })));
}
