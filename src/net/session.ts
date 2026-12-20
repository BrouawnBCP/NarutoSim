// Délai de reprise d'une partie en ligne après une coupure (réseau, F5). La partie elle-même est
// gardée par le mode de jeu (Duel.tsx, sessionStorage de l'onglet).

/** Temps laissé à un joueur pour revenir après une coupure. */
export const RECONNECT_MS = 90000;
