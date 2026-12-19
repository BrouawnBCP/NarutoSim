// Modèle de l'état d'une partie de One Piece Card Game.
// L'état est une simple donnée sérialisable (JSON) : il peut être envoyé tel quel
// à l'autre joueur et rejoué action par action.

export type PlayerId = 'p1' | 'p2';

export const PLAYER_IDS: readonly PlayerId[] = ['p1', 'p2'];

/** Zones de jeu d'un joueur. */
export type ZoneId =
  | 'leader'
  | 'deck'
  | 'hand'
  | 'life'
  | 'donDeck'
  | 'cost' // DON!! posées dans la zone de coût
  | 'characters' // 5 emplacements max (règle non imposée en mode bac à sable)
  | 'stage'
  | 'trash';

export const ZONE_IDS: readonly ZoneId[] = [
  'leader',
  'deck',
  'hand',
  'life',
  'donDeck',
  'cost',
  'characters',
  'stage',
  'trash',
];

/** Identifiant de carte imprimée, ex. "OP01-001". Les DON!! utilisent DON_CARD_ID. */
export type CardId = string;
export const DON_CARD_ID: CardId = 'DON';

/** Un exemplaire physique de carte sur la table. */
export interface CardInstance {
  /** Identifiant unique de l'exemplaire dans la partie. */
  uid: string;
  cardId: CardId;
  owner: PlayerId;
  faceUp: boolean;
  /** Carte épuisée (inclinée). */
  rested: boolean;
  /** UIDs des DON!! attachées à cette carte (Leader ou Personnage). */
  attachedDon: string[];
  /** Modificateur de puissance (jetons, effets « pendant ce tour » ; remis à 0 en fin de tour en mode assisté). */
  powerModifier: number;
  /** Tour où la carte a été jouée (un Personnage ne peut pas attaquer ce tour-là, sauf [Rush]). */
  playedTurn?: number;
  /** Tour où sa réaction [Once Per Turn] a déjà été utilisée. */
  reactedTurn?: number;
  /** Effets [Once Per Turn] utilisés : moment → numéro du tour (oublié quand la carte est rejouée). */
  usedOnce?: Record<string, number>;
  /** Statuts posés à la main (clic droit) : ne peut pas attaquer, bloquer, être K.O.… */
  statuses?: CardStatus[];
  /**
   * Mots-clés gagnés par un effet (« gains [Double Attack] during this turn ») : retirés à la fin
   * du tour numéro `until` (le tour en cours, ou le suivant pour « until the end of your opponent's next turn »).
   */
  gainedKeywords?: { keyword: string; until: number }[];
  /** Attributs gagnés par un effet (« gains the "Slash" attribute during this turn »). */
  gainedAttributes?: { attribute: string; until: number }[];
  /**
   * Bonus / malus de puissance qui durent au-delà du tour (« until the start of your next turn »,
   * « until the end of your opponent's next turn ») : retirés à la fin du tour numéro `until`.
   */
  powerMods?: { amount: number; until: number }[];
  /** Modificateurs de coût (« give … −4 cost during this turn ») : retirés à la fin du tour `until`. */
  costMods?: { amount: number; until: number }[];
  /** Statuts posés par un effet, avec leur fin : statut → numéro du tour à la fin duquel il tombe. */
  statusUntil?: Partial<Record<CardStatus, number>>;
  /** Effets annulés par un effet permanent (le statut tombe quand la carte qui l'impose part). */
  negatedByAura?: boolean;
  /** Dernier tour où la carte a combattu un Personnage adverse (« battles your opponent's Character during this turn »). */
  battledCharacterTurn?: number;
}

/** Statuts manuels d'une carte en jeu (badges ; certains sont appliqués par le mode assisté). */
/** `noKOBattle` : « cannot be K.O.'d in battle » ; `noKOEffect` : « … by your opponent's effects ». */
export type CardStatus = 'noAttack' | 'noBlock' | 'noKO' | 'noKOBattle' | 'noKOEffect' | 'unblockable' | 'noRefresh' | 'noRest' | 'negated' | 'attackActive' | 'attackTax';

/**
 * Ce qu'un effet interdit à son joueur : ajouter ses Vies à sa main par ses effets, redresser des DON!!
 * par un effet de Personnage, attaquer un Leader, piocher par ses effets, jouer des cartes de sa main.
 */
export type BanKind = 'lifeToHand' | 'activeDon' | 'attackLeader' | 'draw' | 'playFromHand' | 'leaderAttackSmall' | 'onPlay';

export interface PlayerState {
  id: PlayerId;
  name: string;
  /** Pour chaque zone, la liste ordonnée des UIDs (index 0 = dessus du deck). */
  zones: Record<ZoneId, string[]>;
  /** Illustration choisie pour ses DON!! (identifiant optcgapi) ; absente = illustration de base. */
  donArt?: string;
  /** Illustrations choisies dans l'éditeur, par code de carte (absente = illustration de base). */
  arts?: Record<string, string>;
  /** Tapis de jeu prédéfini du joueur (sa moitié de table), vu aussi par l'adversaire. */
  mat?: string;
  /** Sleeves (dos de ses cartes), voir ui/sleeves.ts. */
  sleeve?: string;
  /**
   * « You cannot play Character cards (with a base cost of N or more) during this turn » :
   * jusqu'à la fin du tour `until`, coût minimal visé (0 = tous).
   */
  noPlayCharacters?: { until: number; minCost: number };
  /** Réduction pour la prochaine carte jouée qui correspond (« the next time you play … »). */
  /** Dernier tour où un de ses Personnages a été mis K.O. */
  characterKoTurn?: number;
  discount?: { until: number; minCost: number; amount: number; filter: import('../rules/cardRules').SearchFilter };
  /** Autres interdictions « Then, you cannot … during this turn » : numéro du dernier tour visé. */
  bans?: Partial<Record<BanKind, number>>;
  /** Événements activés pendant le tour `turn` (« you have activated an Event … during this turn »). */
  eventsActivated?: { turn: number; cardIds: string[] };
  /** DON!! actives à épuiser au début de sa prochaine Main Phase (PRB02-005). */
  restDonNext?: number;
  /** « If any of your Characters would be K.O.'d in battle during this turn, … instead » (EB02-030). */
  koShield?: { turn: number; source: string; count: number };
  /** Dernier tour où une carte de sa main a été défaussée par un effet (Borsalino ST33-004). */
  handTrashedTurn?: number;
}

export type Phase = 'setup' | 'refresh' | 'draw' | 'don' | 'main' | 'end';

export interface TurnState {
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
  /** Mode assisté : le jeu applique les règles (tour, coûts, combat, Vie). Sinon, bac à sable. */
  assisted: boolean;
  /** Minuteur de tour en secondes (0 = désactivé). Indicatif : il ne termine pas le tour. */
  turnTimer: number;
}

/** Combat en cours (mode assisté), visible par les deux joueurs. */
export interface Battle {
  attacker: string;
  /** Cible actuelle (peut changer si un Bloqueur intervient). */
  target: string;
  /** Cible d'origine, avant un éventuel blocage. */
  originalTarget: string;
  /** Étape : le défenseur peut bloquer, puis jouer ses contres. */
  step: 'block' | 'counter';
  /** Bonus de puissance de la cible pendant ce combat (contres, effets). */
  defenseBonus: number;
  /** Bonus de puissance de l'attaquant pendant ce combat. */
  /** Mots-clés gagnés « during this battle », retirés à la fin du combat. */
  keywords?: { uid: string; keyword: string }[];
  /** Montants « during this battle » posés sur des cartes hors du combat. */
  mods?: { uid: string; amount: number }[];
  attackBonus: number;
  blocker?: string;
  /** Cartes du défenseur dont l'effet [On Your Opponent's Attack] a été utilisé pendant ce combat. */
  reacted?: string[];
  /**
   * Le défenseur a bloqué, renoncé à bloquer ou commencé à contrer : l'étape d'attaque est finie,
   * plus aucun effet [On Your Opponent's Attack] ne peut être activé pendant ce combat.
   */
  attackStepOver?: boolean;
  /**
   * « Your opponent cannot activate [Blocker] during this battle » : le défenseur ne peut pas bloquer
   * (`noBlockerMaxPower` absent = aucun Bloqueur ; sinon ceux de cette puissance ou moins seulement).
   */
  noBlocker?: boolean;
  noBlockerMaxPower?: number;
  noBlockerMaxCost?: number;
  noBlockerMinPower?: number;
  /** Statuts posés « during this battle », retirés une fois le combat résolu. */
  statuses?: { uid: string; status: CardStatus }[];
}

/** Choix en attente d'un joueur (mode assisté). */
export type Pending =
  /** Le Leader a perdu une Vie qui a un [Trigger] : l'activer ou prendre la carte en main. */
  | { kind: 'trigger'; player: PlayerId; uid: string }
  /** 6ᵉ Personnage : choisir lequel défausser pour faire de la place. */
  | { kind: 'characterLimit'; player: PlayerId; uid: string; rested?: boolean; fromTrash?: boolean }
  /** « If you would take damage, you may … instead » (Gloriosa) : l'utiliser ou subir le dégât (pendingDamage). */
  | { kind: 'damageReplacement'; player: PlayerId }
  /** Effet à résoudre avec l'assistant (texte de la carte + étapes reconnues). */
  /** `revealed` : cartes de la main révélées pendant l'effet (montrées aux deux joueurs). */
  /**
   * `subject` : dernière carte révélée du dessus d'un deck ou défaussée du dessus du deck (« If the
   * revealed card / that card / the trashed card … ») ; `chosenCost` : « Choose a cost ».
   */
  | {
      kind: 'effect';
      player: PlayerId;
      uid: string;
      timing: string;
      done?: number[];
      choice?: number;
      revealed?: string[];
      subject?: string;
      chosenCost?: number;
      /** Cartes de la main défaussées par cet effet (« for every card trashed »). */
      trashed?: number;
      /** Personnages renvoyés en main par cet effet. */
      returned?: number;
      /** Dernières cartes défaussées de la main (« the same card name as the trashed card »). */
      trashedCards?: string[];
      /** Personnages K.O., cartes replacées sous le deck et DON!! épuisées par cet effet (« for every … »). */
      ko?: number;
      placed?: number;
      restedDon?: number;
      /** Cartes visées par la dernière étape appliquée (« That Character gains … »). */
      targets?: string[];
      /** Le joueur a agi pendant l'effet (étape, outil, carte déplacée) : il compte comme utilisé. */
      touched?: boolean;
      /** Résolu en partie à la main (carte déplacée, outil) : plus rien ne s'applique tout seul. */
      byHand?: boolean;
      /** Texte à résoudre quand il ne se lit pas sur la carte (effet retardé, timing « Delayed »). */
      text?: string;
    }
  /** « Your opponent chooses one: … » : l'adversaire (`player`) choisit l'option de l'effet de `by`. */
  | { kind: 'optionChoice'; player: PlayerId; by: PlayerId; uid: string; options: string[] }
  /**
   * L'effet d'un joueur oblige son adversaire (`player`) à choisir des cartes de sa main :
   * « your opponent trashes 1 card from their hand », « … places 1 card … at the bottom of their deck ».
   */
  /** `pool` : cartes proposées quand ce ne sont pas celles de la main (défausse → sous le deck). */
  | { kind: 'handChoice'; player: PlayerId; by: PlayerId; count: number; dest: 'trash' | 'deckBottom' | 'bounce' | 'fieldBottom' | 'play'; optional?: boolean; pool?: string[] }
  /** « your opponent reveals their hand » : `player` (l'adversaire) valide la révélation de sa main. */
  | { kind: 'revealHand'; player: PlayerId; by: PlayerId }
  /**
   * L'effet de `by` va retirer `uid` du terrain ; son propriétaire (`player`) a un effet de
   * remplacement (« If … would be removed from the field …, you may … instead ») : l'utiliser ou non.
   */
  | { kind: 'replacement'; player: PlayerId; by: PlayerId; uid: string; removal: 'ko' | 'bounce' | 'bottom' | 'trash' | 'life' | 'rest'; attacker?: string };

/**
 * Portée d'une annulation : la dernière action, ou tout l'effet en cours (retour à l'état
 * d'avant l'action qui l'a déclenché, ex. la carte jouée revient en main).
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
 * Avant-partie d'une salle à deux : chaque joueur choisit et verrouille son deck,
 * puis l'hôte lance les dés pour désigner le premier joueur.
 */
export interface LobbyState {
  /**
   * Deck verrouillé par chaque joueur. Il n'est posé sur la table (et montré à l'adversaire)
   * qu'au lancer de dés, une fois les deux decks verrouillés.
   */
  decks: Partial<Record<PlayerId, LockedDeck>>;
  /** Résultat du lancer de dés ; `first` est le gagnant, qui choisit qui commence. */
  dice?: { p1: number; p2: number; first: PlayerId };
  /** Joueur qui commence la partie, choisi par le gagnant des dés. */
  startingPlayer?: PlayerId;
  /** Décision de mulligan de chaque joueur (une seule par partie, avant de poser la Vie). */
  mulligan?: Partial<Record<PlayerId, 'kept' | 'redrawn'>>;
}

/** Deck verrouillé en avant-partie, en attente d'être posé sur la table. */
export interface LockedDeck {
  name: string;
  leader: CardId;
  deck: CardId[];
  arts?: Record<string, string>;
  /** Graine du mélange initial (tirée par le joueur qui verrouille). */
  seed: number;
  lifeCount: number;
  handSize: number;
  donArt?: string;
  sleeve?: string;
}

export interface GameState {
  /** Nombre d'actions appliquées ; sert à détecter les désynchronisations. */
  seq: number;
  lobby: LobbyState;
  settings: Settings;
  battle?: Battle;
  /**
   * Issue du dernier combat résolu (animation de fin de combat chez les deux joueurs).
   * `seq` : numéro de l'action qui l'a résolu, pour ne l'animer qu'une fois.
   */
  lastBattle?: { seq: number; attacker: string; target: string; atk: number; def: number; attackerWins: boolean };
  /** File des choix en attente, le premier est en cours. */
  pending: Pending[];
  gameOver?: GameOver;
  /** « Take an extra turn after this one » : ce joueur rejoue à la fin de son tour. */
  extraTurn?: PlayerId;
  /** Effets « … at the end of this turn / battle » programmés, proposés le moment venu. */
  /** `targets` : cartes retenues pour la phrase retardée (« the Character played by this effect »). */
  delayed?: { when: 'turn' | 'battle'; player: PlayerId; uid: string; text: string; targets?: string[] }[];
  /** Messages échangés entre les joueurs (chat de la salle). */
  chat?: ChatMessage[];
  /** Dégâts restants (Double Attack) suspendus le temps de résoudre un [Trigger]. */
  pendingDamage?: { player: PlayerId; hits: number; banish: boolean };
  /** Demande d'annulation de la dernière action, en attente de l'accord de l'adversaire. */
  undoRequest?: { by: PlayerId; scope: UndoScope };
  /** Dernière carte montrée / ciblée par un joueur (lueur + bip chez les deux joueurs). */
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
