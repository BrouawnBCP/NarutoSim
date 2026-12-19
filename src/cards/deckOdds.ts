// Probabilités de tirage (loi hypergéométrique) pour l'éditeur de deck.
// Les cartes posées en Vie sont prises au hasard : elles ne changent pas ces chances, et chaque Vie
// reprise en main compte comme une carte vue de plus. Effets de Leader : voir leaderOdds.ts.

/** Main de départ. */
export const HAND_SIZE = 5;

/**
 * Chance de voir au moins `min` des `copies` cartes visées parmi `seen` cartes tirées d'un deck
 * de `size` cartes.
 */
export function atLeast(size: number, copies: number, seen: number, min = 1): number {
  const n = Math.min(seen, size);
  const k = Math.min(copies, size);
  // P(exactement 0), puis chaque terme déduit du précédent ; on retranche les cas « moins de min ».
  let below = 0;
  for (let i = 0; i < min; i++) below += exactly(size, k, n, i);
  return Math.max(0, Math.min(1, 1 - below));
}

function combinations(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

function exactly(size: number, copies: number, seen: number, i: number): number {
  return (combinations(copies, i) * combinations(size - copies, seen - i)) / combinations(size, seen);
}

/** Cartes vues au tour `turn` (le sien) : le premier joueur ne pioche pas à son premier tour. */
export function seenAtTurn(turn: number, first: boolean): number {
  return HAND_SIZE + turn - (first ? 1 : 0);
}

/**
 * Chance d'avoir vu au moins `min` cartes visées après `seen` cartes (main de départ comprise).
 * Avec `mulligan`, une main de départ qui ne les contient pas est remélangée : on repart alors
 * d'un deck entier.
 */
export function drawOdds(size: number, copies: number, seen: number, min: number, mulligan: boolean): number {
  const p = atLeast(size, copies, seen, min);
  if (!mulligan) return p;
  const opening = atLeast(size, copies, HAND_SIZE, min);
  return opening + (1 - opening) * p;
}
