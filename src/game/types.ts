// Modèle de l'état d'une partie de NARUTO CARD GAME.
// L'état est une simple donnée sérialisable (JSON) : il peut être envoyé tel quel à l'autre joueur
// et rejoué action par action (même ossature qu'OPSimu).

import type { RulesConfig } from '../rules/config';

export type PlayerId = 'p1' | 'p2';

export const PLAYER_IDS: readonly PlayerId[] = ['p1', 'p2'];

/** Zones de jeu d'un joueur (tapis officiel, docs/REGLES.md section 2). */
export type ZoneId =
  | 'leader'
  | 'deck'
  | 'hand'
  /** Personnages en jeu (5 au plus, imposé en mode assisté seulement). */
  | 'characters'
  /** Support Area : cartes face cachée (5 au plus). */
  | 'support'
  /** 5 cartes Chakra : face visible = disponible, face cachée = dépensé. */
  | 'chakra'
  /** Carte Apparition : inclinée = apparition normale déjà faite ce tour. */
  | 'summon'
  | 'trash'
  /** Zone d'exclusion : cartes retirées du jeu. */
  | 'exclusion';

export const ZONE_IDS: readonly ZoneId[] = [
  'leader',
  'deck',
  'hand',
  'characters',
  'support',
  'chakra',
  'summon',
  'trash',
  'exclusion',
];

/** Zones dont les cartes sont cachées par défaut (à l'adversaire, ou à tous pour le deck). */
export const HIDDEN_ZONES: readonly ZoneId[] = ['deck', 'hand', 'support'];

/** Identifiant de carte imprimée, ex. "N-001" (voir data/cards.json). */
export type CardId = string;

/** Un exemplaire physique de carte sur la table. */
export interface CardInstance {
  /** Identifiant unique de l'exemplaire dans la partie. */
  uid: string;
  cardId: CardId;
  owner: PlayerId;
  faceUp: boolean;
  /** Carte inclinée (« rest »). */
  rested: boolean;
  /** Dégâts reçus par un Personnage (K.O. quand ils atteignent ses HP). */
  damage: number;
  /** Bonus / malus de POW posé à la main ou par un effet « pendant ce tour ». */
  powerModifier: number;
  /** Tour où la carte est entrée en jeu (pas d'attaque ce tour-là, sauf [Rush]). */
  playedTurn?: number;
  /** Effets [Once Per Turn] utilisés : clé → numéro du tour. */
  usedOnce?: Record<string, number>;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  /** Pour chaque zone, la liste ordonnée des UIDs (index 0 = dessus du deck). */
  zones: Record<ZoneId, string[]>;
  /** Vie du Leader : un compteur, lu sur le Leader au chargement du deck. */
  life: number;
  /** Vie de départ (affichage « 13 / 15 »). */
  lifeMax: number;
  /** Tapis de jeu prédéfini du joueur, vu aussi par l'adversaire. */
  mat?: string;
  /** Dos de ses cartes. */
  sleeve?: string;
  /** Apparitions normales faites pendant le tour `turn`. */
  normalSummons?: { turn: number; count: number };
}

export type Phase = 'setup' | 'refresh' | 'draw' | 'main' | 'end';

export interface TurnState {
  /** Numéro global du tour (1 = premier tour du premier joueur, 2 = premier tour du second…). */
  number: number;
  activePlayer: PlayerId;
  phase: Phase;
  /** Joueur qui a commencé la partie (pour les règles du premier tour). */
  firstPlayer?: PlayerId;
  /** Début du tour (horodatage de l'hôte), pour le minuteur. */
  startedAt?: number;
}

/** Réglages de la table. */
export interface Settings {
  /** Mode assisté : le moteur applique docs/REGLES.md. Sinon, bac à sable (tout à la main). */
  assisted: boolean;
  /** Minuteur de tour en secondes (0 = désactivé). Indicatif : il ne termine pas le tour. */
  turnTimer: number;
  /** Réglages de règles propres à cette table (voir rules/config.ts). */
  rules?: Partial<RulesConfig>;
}

/**
 * Combat en cours (mode assisté, à venir) : déclaration, effets déclenchés, Soutiens en réponse
 * (chaîne), dégâts. Préparé ici pour que l'interface et le réseau connaissent déjà la forme.
 */
export interface Battle {
  attacker: string;
  target: string;
  step: 'declared' | 'triggers' | 'supports' | 'damage';
}

/** Soutien en attente de résolution dans la chaîne (dernier posé, premier résolu). */
export interface ChainLink {
  player: PlayerId;
  uid: string;
  /** D'où vient la carte : la main, ou la Support Area (face cachée). */
  from: 'hand' | 'support';
}

/**
 * Portée d'une annulation : la dernière action seulement (l'effet en cours viendra avec le mode
 * assisté).
 */
export type UndoScope = 'last' | 'effect';

export interface ChatMessage {
  id: number;
  player: PlayerId;
  text: string;
  /** Horodatage de l'envoi (ms). */
  at: number;
  /** Identifiant d'un message rapide (voir emotes.ts) : affiché aussi en bulle. */
  emote?: string;
}

export interface GameOver {
  winner: PlayerId;
  reason: string;
}

export interface LogEntry {
  seq: number;
  player: PlayerId | null;
  text: string;
}

/**
 * Avant-partie d'une salle à deux : chaque joueur verrouille son deck, l'hôte lance les dés, le
 * gagnant choisit qui commence, puis le second joueur garde sa main ou fait un mulligan.
 */
export interface LobbyState {
  decks: Partial<Record<PlayerId, LockedDeck>>;
  /** Résultat du lancer de dés ; `first` est le gagnant, qui choisit qui commence. */
  dice?: { p1: number; p2: number; first: PlayerId };
  /** Joueur qui commence la partie, choisi par le gagnant des dés. */
  startingPlayer?: PlayerId;
  /** Décision de mulligan de chaque joueur (une seule par partie). */
  mulligan?: Partial<Record<PlayerId, 'kept' | 'redrawn'>>;
}

/** Deck verrouillé en avant-partie, posé sur la table au lancer de dés. */
export interface LockedDeck {
  name: string;
  leader: CardId;
  deck: CardId[];
  /** Graine du mélange initial (tirée par le joueur qui verrouille). */
  seed: number;
  sleeve?: string;
}

export interface GameState {
  /** Nombre d'actions appliquées ; sert à détecter les désynchronisations. */
  seq: number;
  lobby: LobbyState;
  settings: Settings;
  battle?: Battle;
  /** Chaîne de Soutiens en cours (mode assisté, à venir). */
  chain: ChainLink[];
  gameOver?: GameOver;
  /** Messages échangés entre les joueurs. */
  chat?: ChatMessage[];
  /** Demande d'annulation de la dernière action, en attente de l'accord de l'adversaire. */
  undoRequest?: { by: PlayerId; scope: UndoScope };
  /** Dernière carte montrée par un joueur (lueur chez les deux joueurs). */
  ping?: { by: PlayerId; uid: string; at: number };
  players: Record<PlayerId, PlayerState>;
  cards: Record<string, CardInstance>;
  turn: TurnState;
  log: LogEntry[];
}

export interface ZoneRef {
  player: PlayerId;
  zone: ZoneId;
}
