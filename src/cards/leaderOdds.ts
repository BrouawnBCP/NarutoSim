// Effets de Leader qui font passer des cartes de plus par la main, pour les probabilités de
// l'éditeur de deck. Calcul par tirages simulés (toujours les mêmes : le résultat ne bouge pas
// d'un affichage à l'autre). On suppose que le Leader sert à chaque tour où c'est possible.
// Les effets liés à ce qui arrive sur le terrain (K.O., main presque vide, gros Personnages…)
// ne sont pas comptés. Textes vérifiés sur la base de cartes.

import { HAND_SIZE } from './deckOdds';

const TRIALS = 20000;

// Une carte simulée : des drapeaux.
const TARGET = 1;
const TYPE = 2;
const SEEN = 4;

interface Sim {
  /** Dessus du deck à la fin du tableau. */
  deck: number[];
  hand: number[];
  life: number[];
  /** Cartes visées passées par la main. */
  found: number;
}

/** Moment d'un tour à soi : son numéro et les DON!! qu'on y a. */
interface Turn {
  turn: number;
  don: number;
  /** Personne n'attaque à son premier tour. */
  canAttack: boolean;
}

export interface LeaderEffect {
  /** Ce qui est supposé, affiché au joueur. */
  note: string;
  /** Type de carte dont l'effet dépend. */
  type?: string;
  /** Au début de son tour, avant la pioche. */
  start?: (s: Sim, t: Turn) => void;
  /** Pendant son tour (Activation, attaque). */
  main?: (s: Sim, t: Turn) => void;
  /** À la fin de son tour. */
  end?: (s: Sim) => void;
  /** Après un tour adverse où l'on a perdu au moins une Vie. */
  damaged?: (s: Sim) => void;
}

function toHand(s: Sim, card: number | undefined): void {
  if (card === undefined) return;
  if (card & TARGET && !(card & SEEN)) s.found++;
  s.hand.push(card | SEEN);
}

const draw = (s: Sim, n = 1) => {
  for (let i = 0; i < n; i++) toHand(s, s.deck.pop());
};
const takeLife = (s: Sim) => toHand(s, s.life.pop());

/** Carte à prendre dans une recherche : une carte visée du bon type, pas encore vue. */
const wanted = (card: number) => (card & (TARGET | TYPE | SEEN)) === (TARGET | TYPE);

const EFFECTS: Record<string, LeaderEffect> = {
  'OP17-039': {
    note: 'À chaque attaque (dès le tour 2) : la carte du dessus est révélée ; si elle est du bon type, tu pioches 2 cartes.',
    type: 'Rocks Pirates',
    main: (s, t) => {
      const top = s.deck[s.deck.length - 1];
      if (t.canAttack && top !== undefined && top & TYPE) draw(s, 2);
    },
  },
  'OP05-041': {
    note: 'À chaque tour : tu défausses 1 carte et tu en pioches 1.',
    main: (s) => draw(s),
  },
  'OP13-079': {
    note: 'À chaque tour : tu paies le coût et tu pioches 1 carte.',
    main: (s) => draw(s),
  },
  'OP08-002': {
    note: 'À chaque tour, avec 1 DON!! sur le Leader : tu pioches 1 carte (la carte remise dans le deck n’est pas une carte cherchée).',
    main: (s) => draw(s),
  },
  'OP04-001': {
    note: 'À chaque tour où tu as 2 DON!! : tu pioches 1 carte.',
    main: (s, t) => {
      if (t.don >= 2) draw(s);
    },
  },
  'ST22-001': {
    note: 'Quand tu as en main une carte du bon type : tu pioches 1 carte et tu replaces la carte révélée sur le deck.',
    type: 'Whitebeard Pirates',
    main: (s) => {
      const i = s.hand.findIndex((c) => c & TYPE);
      if (i < 0) return;
      const [shown] = s.hand.splice(i, 1);
      draw(s);
      s.deck.push(shown);
    },
  },
  'OP11-041': {
    note: 'Dès le tour 2, si une Vie part pendant ton tour (ton attaque passe) et que tu as 7 cartes ou moins : tu pioches 1 carte.',
    main: (s, t) => {
      if (t.canAttack) draw(s);
    },
  },
  'OP13-002': {
    note: 'Avec 1 DON!! sur le Leader : tu pioches 1 carte à chaque tour adverse où tu perds une Vie.',
    damaged: (s) => draw(s),
  },
  'OP02-001': {
    note: 'À la fin de chacun de tes tours, 1 carte Vie va dans ta main.',
    end: takeLife,
  },
  'OP05-060': {
    note: 'À chaque tour, tu prends 1 carte Vie en main.',
    main: takeLife,
  },
  'EB04-001': {
    note: 'À chaque tour, tant que tu as au moins 2 Vies, tu en prends 1 en main.',
    main: (s) => {
      if (s.life.length >= 2) takeLife(s);
    },
  },
  'OP04-039': {
    note: 'À chaque tour : tu regardes 2 cartes, tu en ajoutes 1 du bon type et tu défausses le reste (main de 6 cartes ou moins).',
    type: 'Dressrosa',
    main: (s) => {
      const seen = s.deck.splice(-2);
      toHand(s, seen.find(wanted));
    },
  },
  'ST11-001': {
    note: 'À chaque attaque (dès le tour 2) : la carte du dessus va en main si elle est du bon type, sinon sous le deck.',
    type: 'FILM',
    main: (s, t) => {
      if (!t.canAttack) return;
      const top = s.deck.pop();
      if (top === undefined) return;
      if (top & TYPE) toHand(s, top);
      else s.deck.unshift(top);
    },
  },
  'OP11-040': {
    note: 'Au début de tes tours à 8 DON!! ou plus : tu regardes 5 cartes, tu en ajoutes 1 du bon type et tu ranges le reste (cartes cherchées dessus).',
    type: 'Straw Hat Crew',
    start: (s, t) => {
      if (t.don < 8) return;
      const seen = s.deck.splice(-5);
      const i = seen.findIndex(wanted);
      if (i >= 0) toHand(s, seen.splice(i, 1)[0]);
      const keep = (c: number) => (c & (TARGET | SEEN)) === TARGET;
      s.deck.unshift(...seen.filter((c) => !keep(c)));
      s.deck.push(...seen.filter(keep));
    },
  },
};

export function leaderEffect(code: string): LeaderEffect | undefined {
  return EFFECTS[code];
}

export interface LeaderDeck {
  size: number;
  /** Cartes visées. */
  copies: number;
  /** Cartes du type demandé par le Leader. */
  typed: number;
  /** Cartes à la fois visées et de ce type. */
  both: number;
  life: number;
}

export interface LeaderQuery {
  first: boolean;
  /** Tour étudié (le sien). */
  turn: number;
  /** Vies prises par l'adversaire avant ce tour. */
  taken: number;
  min: number;
  mulligan: boolean;
}

/** Hasard reproductible (mulberry32). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Chances d'avoir eu en main au moins `min` cartes visées à la fin de chaque tour, du premier au
 * tour demandé (effet du Leader compris).
 */
export function leaderOdds(effect: LeaderEffect, d: LeaderDeck, q: LeaderQuery): number[] {
  const base: number[] = [];
  for (let i = 0; i < d.size; i++) {
    const target = i < d.copies;
    const type = target ? i < d.both : i - d.copies < d.typed - d.both;
    base.push((target ? TARGET : 0) | (type ? TYPE : 0));
  }
  const rand = random(1);
  const shuffle = () => {
    const a = base.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      const x = a[i];
      a[i] = a[j];
      a[j] = x;
    }
    return a;
  };
  const deal = (): Sim => {
    const s: Sim = { deck: shuffle(), hand: [], life: [], found: 0 };
    draw(s, HAND_SIZE);
    return s;
  };
  // Les Vies sont prises aux derniers tours adverses, jamais avant que l'adversaire puisse attaquer.
  const takes = Array<number>(q.turn + 1).fill(0);
  const earliest = q.first ? 3 : 2;
  for (let i = 0; i < q.taken; i++) takes[Math.min(q.turn, Math.max(earliest, q.turn - i))]++;

  const hits = Array<number>(q.turn).fill(0);
  for (let trial = 0; trial < TRIALS; trial++) {
    let s = deal();
    if (q.mulligan && s.found < q.min) s = deal();
    s.life = s.deck.splice(-d.life);
    for (let turn = 1; turn <= q.turn; turn++) {
      if (takes[turn]) {
        for (let i = 0; i < takes[turn]; i++) takeLife(s);
        effect.damaged?.(s);
      }
      const t: Turn = { turn, don: Math.min(10, 2 * turn - (q.first ? 1 : 0)), canAttack: turn > 1 };
      effect.start?.(s, t);
      if (turn > 1 || !q.first) draw(s);
      effect.main?.(s, t);
      if (s.found >= q.min) hits[turn - 1]++;
      effect.end?.(s);
    }
  }
  return hits.map((h) => h / TRIALS);
}
