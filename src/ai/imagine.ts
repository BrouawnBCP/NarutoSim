// IA Difficile : une partie « possible » à partir de ce qu'un joueur voit. Toutes les cartes cachées
// sont remplacées avant la moindre simulation : la main, les Vies et le deck adverses par des cartes
// plausibles (couleurs et types du Leader adverse, cartes déjà vues), son propre deck et ses Vies par
// les mêmes cartes dans un autre ordre. Le résultat ne dépend pas des vraies cartes cachées.

import { getCard, getCardsWhere, type CardData } from '../cards/cardData';
import { cloneData } from '../game/clone';
import { DON_CARD_ID, type GameState, type PlayerId } from '../legacy-op/game/types';
import { stepChoices } from '../legacy-op/rules/stepChoices';
import { readEffect } from './effects';

export type Random = () => number;

export function randomFrom(seed: number): Random {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle<T>(list: T[], random: Random): T[] {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const draw = <T>(list: readonly T[], random: Random): T => list[Math.floor(random() * list.length)];

// ---------- Cartes plausibles d'un adversaire ----------

/** Part de chaque Contre dans un deck ordinaire. */
const COUNTERS: readonly [number, number][] = [
  [2000, 0.18],
  [1000, 0.5],
  [0, 0.32],
];
/** Courbe de coût ordinaire, de 0 à 10. */
const CURVE = [4, 12, 10, 12, 14, 14, 10, 8, 6, 5, 5];

/** Cartes d'un Contre donné, rangées par coût ; `typed` : celles qui partagent un type avec le Leader. */
interface Bucket {
  typed: CardData[][];
  all: CardData[][];
}

const pools = new Map<string, Bucket[]>();

function poolFor(leaderId: string): Bucket[] {
  let pool = pools.get(leaderId);
  if (pool) return pool;
  const leader = getCard(leaderId);
  const types = (leader?.subTypes ?? '').split('/').filter(Boolean);
  const cards = getCardsWhere((c) => c.category !== 'leader' && c.cost !== undefined && c.colors.some((color) => leader?.colors.includes(color)));
  // Un ordre fixe : le tirage ne doit dépendre que de la graine.
  cards.sort((a, b) => a.id.localeCompare(b.id));
  pool = COUNTERS.map(([counter]) => {
    const bucket: Bucket = { typed: CURVE.map(() => []), all: CURVE.map(() => []) };
    for (const c of cards) {
      if ((c.counter ?? 0) !== counter) continue;
      const cost = Math.min(c.cost ?? 0, CURVE.length - 1);
      bucket.all[cost].push(c);
      if (types.some((t) => c.subTypes.includes(t))) bucket.typed[cost].push(c);
    }
    return bucket;
  });
  pools.set(leaderId, pool);
  return pool;
}

function plausibleCard(pool: Bucket[], random: Random): string | null {
  for (let attempt = 0; attempt < 8; attempt++) {
    let at = random();
    let k = 0;
    while (k < COUNTERS.length - 1 && at >= COUNTERS[k][1]) at -= COUNTERS[k++][1];
    let roll = random() * 100;
    let cost = 0;
    while (cost < CURVE.length - 1 && roll >= CURVE[cost]) roll -= CURVE[cost++];
    const typed = pool[k].typed[cost];
    const list = typed.length && random() < 0.75 ? typed : pool[k].all[cost];
    if (list.length) return draw(list, random).id;
  }
  return null;
}

// ---------- La partie imaginée ----------

/**
 * Cartes cachées que `me` a sous les yeux pour répondre au choix en cours (recherche, Vie révélée…) :
 * elles gardent leur identité.
 */
function inSight(state: GameState, me: PlayerId): Set<string> {
  const seen = new Set<string>();
  for (const pending of state.pending) {
    // Le [Trigger] adverse reste caché tant qu'il n'est pas activé.
    if ('uid' in pending && (pending.kind !== 'trigger' || pending.player === me)) seen.add(pending.uid);
    if (pending.kind !== 'effect') continue;
    for (const uid of pending.revealed ?? []) seen.add(uid);
    if (pending.subject) seen.add(pending.subject);
    for (const uid of pending.targets ?? []) seen.add(uid);
  }
  const effect = state.pending[0];
  if (effect?.kind === 'effect' && effect.player === me) {
    // La prochaine étape seulement : regarder plus loin, avant d'avoir payé, serait tricher.
    const { steps, costSteps } = readEffect(state, effect);
    const next = steps.find(({ index }) => !effect.done?.includes(index));
    if (next && next.index >= costSteps) {
      for (const uid of stepChoices(state, me, effect.uid, next.step, { picked: [], seed: 1, cost: 4 }).pool) {
        if (state.cards[uid].owner === me) seen.add(uid);
      }
    }
  }
  return seen;
}

/** La partie telle que `me` peut l'imaginer ; `random` décide de tout ce qu'il ne voit pas. */
export function imagine(real: GameState, me: PlayerId, random: Random): GameState {
  const state = cloneData({ ...real, log: [], chat: undefined });
  const them: PlayerId = me === 'p1' ? 'p2' : 'p1';
  // La liste verrouillée en avant-partie dirait tout du deck adverse.
  for (const locked of Object.values(state.lobby?.decks ?? {})) {
    locked.deck = [];
    locked.seed = 0;
  }
  const seen = inSight(real, me);
  /** Les cartes cachées d'un joueur, dans l'ordre des zones. */
  const hidden = (p: PlayerId) => {
    const zones = state.players[p].zones;
    const secret = (uid: string) => !seen.has(uid) && !state.cards[uid].faceUp;
    return [...(p === me ? [] : zones.hand), ...zones.life.filter(secret), ...zones.deck.filter(secret)].filter((uid) => !seen.has(uid));
  };

  // Son deck : les mêmes cartes, redistribuées.
  const mine = hidden(me);
  const ids = shuffle(mine.map((uid) => state.cards[uid].cardId).sort(), random);
  mine.forEach((uid, i) => (state.cards[uid].cardId = ids[i]));

  // Le deck adverse : rien de ce qui est caché n'est lu.
  const theirs = hidden(them);
  const secret = new Set(theirs);
  const leaderId = state.cards[state.players[them].zones.leader[0]]?.cardId ?? '';
  // Les autres exemplaires des cartes déjà vues sont les plus probables.
  const visible = new Map<string, number>();
  for (const card of Object.values(state.cards)) {
    if (card.owner !== them || card.cardId === DON_CARD_ID || secret.has(card.uid)) continue;
    if (getCard(card.cardId)?.category === 'leader') continue;
    visible.set(card.cardId, (visible.get(card.cardId) ?? 0) + 1);
  }
  const likely = [...visible.keys()].sort().flatMap((id) => Array<string>(Math.max(0, 4 - visible.get(id)!)).fill(id));
  shuffle(likely, random);
  // Au début, peu de cartes vues : leurs copies ne remplissent qu'une partie du deck.
  const share = Math.min(0.65, likely.length / Math.max(1, theirs.length));
  const pool = poolFor(leaderId);
  for (const uid of theirs) {
    const id = (likely.length && random() < share ? likely.pop() : undefined) ?? plausibleCard(pool, random) ?? likely.pop() ?? leaderId;
    state.cards[uid].cardId = id;
  }
  return state;
}
