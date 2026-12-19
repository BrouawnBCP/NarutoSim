// Base des leçons jouées au clic : table préparée d'avance et description des étapes
// (voir ui/Tutorial.tsx). Decks de démarrage ST01 (toi) et ST02 (adversaire).

import type { GameAction } from '../legacy-op/game/actions';
import { applyAction, createInitialState } from '../legacy-op/game/reducer';
import type { GameState, PlayerId, ZoneId } from '../legacy-op/game/types';

export const LEADER = { p1: 'ST01-001', p2: 'ST02-001' } as const;
/** Cartes sans [Trigger] qui complètent les decks, les mains et les Vies. */
export const FILLER = { p1: 'ST01-003', p2: 'ST02-002' } as const;

/** Gestes en cours, pas encore envoyés au moteur. */
export interface TutorialUi {
  attackFrom: string | null;
  /** Cible choisie, en attente de confirmation. */
  attackTo: string | null;
  selectedDon: string | null;
  /** Cartes de Contre choisies. */
  picked: string[];
  /** Carte de la main en attente de confirmation (« Jouer … ? »). */
  confirmPlay: string | null;
  /** Menu du clic droit ouvert. */
  menu: boolean;
}

/** Gestes qui ne changent pas la partie mais terminent une étape. */
export type Gesture = 'openTrash' | 'closeTrash' | 'table';

/** Où cliquer : une carte (par identifiant) ou un élément (sélecteur CSS). */
export type Target = { card: string } | { css: string };

export interface TutorialStep {
  /** Ce que dit la mascotte. */
  say: string | ((ui: TutorialUi) => string);
  /** Texte sur téléphone, quand le geste ou la place des choses diffère. */
  phoneSay?: string | ((ui: TutorialUi) => string);
  /** Actions jouées toutes seules (adversaire, règles), peu après l'arrivée sur l'étape. */
  auto?: GameAction[];
  /** Élément à mettre en évidence ; les autres cartes ne réagissent pas. */
  target?: (ui: TutorialUi) => Target | null;
  /** Étape à jouer : action attendue du joueur. Sans elle (ni `gesture`), « Suite » est proposé. */
  accept?: (action: GameAction, state: GameState) => boolean;
  /** L'étape à jouer est finie (par défaut : dès la première action acceptée). */
  done?: (state: GameState) => boolean;
  /** Étape terminée par un geste (ouvrir une pile…). */
  gesture?: Gesture;
  /** Voile montré par-dessus la table pendant l'étape. */
  overlay?: 'reconnect';
}

export interface TutorialLesson {
  id: string;
  title: string;
  start: GameState;
  steps: TutorialStep[];
  /** Salle à deux : chat, emotes et bulles à la place du journal. */
  chat?: boolean;
}

export interface Setup {
  /** Joueur dont c'est le tour. */
  turn: PlayerId;
  characters?: string[];
  oppCharacters?: string[];
  /** Personnages adverses épuisés dès le départ. */
  oppRested?: string[];
  hand?: string[];
  trash?: string[];
  oppTrash?: string[];
  /** Cartes du dessus de ton deck, la première tout en haut. */
  deckTop?: string[];
  /** Carte du dessus de tes Vies. */
  topLife?: string;
  /** Tes DON!! en zone de coût (3 par défaut). */
  don?: number;
}

export type Take = (player: PlayerId, cardId: string) => string;

function table(setup: Setup): { state: GameState; uid: Take } {
  let state = createInitialState({ p1: 'Toi', p2: 'Adversaire' });
  const wanted: Record<PlayerId, string[]> = {
    p1: [
      ...(setup.characters ?? []),
      ...(setup.hand ?? []),
      ...(setup.trash ?? []),
      ...(setup.deckTop ?? []),
      ...(setup.topLife ? [setup.topLife] : []),
    ],
    p2: [...(setup.oppCharacters ?? []), ...(setup.oppTrash ?? [])],
  };
  for (const player of ['p1', 'p2'] as const) {
    const deck = [...wanted[player], ...Array<string>(50 - wanted[player].length).fill(FILLER[player])];
    state = applyAction(state, { type: 'loadDeck', player, leader: LEADER[player], deck, seed: 7 });
  }

  const placed = new Map<string, string>();
  /** Sort du deck un exemplaire de la carte et le pose dans la zone voulue. */
  const put = (player: PlayerId, cardId: string, zone: ZoneId, index?: number) => {
    const uid = state.players[player].zones.deck.find((u) => state.cards[u].cardId === cardId);
    if (!uid) throw new Error(`Tutoriel : carte ${cardId} introuvable`);
    state = applyAction(state, { type: 'moveCard', uid, to: { player, zone }, index, faceUp: zone === 'deck' ? false : undefined });
    placed.set(`${player}:${cardId}`, uid);
  };

  for (const id of setup.characters ?? []) put('p1', id, 'characters');
  for (const id of setup.oppCharacters ?? []) put('p2', id, 'characters');
  for (const id of setup.hand ?? []) put('p1', id, 'hand');
  for (const id of setup.trash ?? []) put('p1', id, 'trash');
  for (const id of setup.oppTrash ?? []) put('p2', id, 'trash');
  if (setup.topLife) put('p1', setup.topLife, 'life');
  for (const player of ['p1', 'p2'] as const) {
    // Vies et mains complétées avec les cartes de remplissage (pas avec les cartes voulues).
    while (state.players[player].zones.life.length < 5) put(player, FILLER[player], 'life');
    while (state.players[player].zones.hand.length < 3) put(player, FILLER[player], 'hand');
    state = applyAction(state, { type: 'addDon', player, count: player === 'p1' ? (setup.don ?? 3) : 3 });
  }
  for (const [i, id] of (setup.deckTop ?? []).entries()) put('p1', id, 'deck', i);
  for (const id of setup.oppRested ?? []) state = applyAction(state, { type: 'setRested', uid: placed.get(`p2:${id}`)!, rested: true });

  // Partie en cours, au-delà des premiers tours (on peut attaquer), règles automatiques.
  state.settings = { ...state.settings, assisted: true };
  state.turn = { number: setup.turn === 'p1' ? 3 : 4, activePlayer: setup.turn, firstPlayer: 'p1', phase: 'main' };
  state.log = [];

  const uid: Take = (player, cardId) => {
    const found = cardId === LEADER[player] ? state.players[player].zones.leader[0] : placed.get(`${player}:${cardId}`);
    if (!found) throw new Error(`Tutoriel : carte ${cardId} non posée`);
    return found;
  };
  return { state, uid };
}

export function lesson(id: string, title: string, setup: Setup, script: (uid: Take, state: GameState) => TutorialStep[]): TutorialLesson {
  const { state, uid } = table(setup);
  return { id, title, start: state, steps: script(uid, state) };
}

/** Jouer une carte de sa main : un clic sur la carte, puis « Confirmer ». */
export const playStep = (uid: string, first: string, second = 'Une fenêtre confirme le coût : clique sur « Confirmer » !'): TutorialStep => ({
  say: (ui) => (ui.confirmPlay ? second : first),
  target: (ui) => (ui.confirmPlay ? { css: '.tutorial .modal-actions .lobby-lock' } : { card: uid }),
  accept: (a) => a.type === 'playCard' && a.uid === uid,
});

/**
 * Effet à une cible : la désigner sur le tapis, puis « Valider » dans le bandeau ; l'effet se ferme
 * seul (sinon « Terminer l’effet »). `cardId` : code de la carte cible ; `applied` : effet fait.
 */
export const targetStep = (say: string, uid: string, cardName: string, applied: (state: GameState) => boolean): TutorialStep => {
  const open = `.tutorial:has(.effect-bar)`;
  const picked = `:has([data-target='picked'], .effect-bar .rules-thumb.selected)`;
  return {
    say,
    target: () => ({
      css: [
        `${open}:not(${picked}) .card-slot[data-uid="${uid}"] > .card:not([data-tuto-done])`,
        `${open}:not(${picked}) .effect-bar .rules-thumb:not(.on-board)[title^="${cardName}"]`,
        `${open}${picked} .effect-bar button:not([class])`,
        `.tutorial .effect-bar[data-tuto-ready] .lobby-lock`,
      ].join(', '),
    }),
    accept: (a, s) => a.type === 'ping' || (a.type === 'applyEffect' && !applied(s)) || (a.type === 'finishEffect' && applied(s)),
    done: (s) => s.pending.length === 0,
  };
};
