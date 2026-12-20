// Réglages des règles du NARUTO CARD GAME (docs/REGLES.md, section 10).
//
// Toute règle incertaine est un réglage ici, jamais une constante en dur dans le moteur : quand le
// livret officiel sortira, on corrige la valeur par défaut. Une table peut aussi surcharger un réglage
// (`settings.rules`), ce qui reste sérialisable et identique chez les deux joueurs.

import type { SupportTiming } from '../game/catalog';

/** Fiabilité d'une règle : officiel, démos, règles communautaires, inconnu. */
export type Reliability = 'O' | 'D' | 'C' | '?';

export interface RulesConfig {
  /** Taille du deck principal (hors Leader, Chakra et Apparition). */
  deckSize: number;
  /** Taille des decks de démo. */
  demoDeckSize: number;
  copyLimit: number;
  /** Main de départ. */
  handSize: number;
  /** Qui peut faire un mulligan (toute la main, une fois). */
  mulligan: 'secondOnly' | 'both' | 'none';
  /** Pioche du premier tour de chaque joueur. */
  firstTurnDraw: { first: number; second: number };
  /** Pioche des tours suivants. */
  drawPerTurn: number;
  /** Attaque possible pendant son propre premier tour. */
  firstTurnAttack: boolean;
  characterLimit: number;
  supportLimit: number;
  /** Nombre de cartes Chakra posées en début de partie. */
  chakraCount: number;
  /** Apparitions normales (carte Apparition) par tour. */
  normalSummonsPerTurn: number;
  /** Moment où les dégâts des Personnages s'effacent. */
  damageClearsAt: 'refresh' | 'endOfTurn' | 'never';
  /** [Recovery] du Leader : à partir de ce tour du joueur (1 = son premier tour). */
  recoveryFromTurn: number;
  /** [Recovery] seulement pendant son propre tour (« If it is your second turn… ») ; le livret communautaire dit « à tout moment ». */
  recoveryOwnTurnOnly: boolean;
  /** Soutien activé depuis la main : seulement pendant son tour, avec ces moments. */
  supportFromHand: { ownTurnOnly: boolean; timings: SupportTiming[] };
  /** Un Personnage déjà en jeu peut-il activer son Soutien ? */
  supportFromFieldCharacter: boolean;
  /** Une apparition EX consomme-t-elle la carte Apparition ? */
  exUsesSummonCard: boolean;
  /**
   * Défaite par deck vide : dès que son deck tombe à 0 carte (`emptyDeck`, Jump Festa 2027), en piochant
   * dans un deck vide (`drawFromEmpty`, comme OPSimu) ou jamais (`off`).
   */
  deckOut: 'emptyDeck' | 'drawFromEmpty' | 'off';
  /** Vies ajoutées à celles du Leader du second joueur au début de la partie (Jump Festa 2027 : +2). */
  secondPlayerLifeBonus: number;
  /** Vie d'un Leader dont la carte n'indique rien. */
  defaultLife: number;
  /** Un gain de Vie (Karin) ne dépasse pas la Vie de départ. */
  lifeCapAtStart: boolean;
  /** La cible d'une attaque contre un Personnage doit être inclinée. */
  attackRestedOnly: boolean;
}

export const RULES: Readonly<RulesConfig> = Object.freeze<RulesConfig>({
  deckSize: 50,
  demoDeckSize: 30,
  copyLimit: 4,
  handSize: 5,
  mulligan: 'both',
  firstTurnDraw: { first: 1, second: 2 },
  drawPerTurn: 2,
  firstTurnAttack: false,
  characterLimit: 5,
  supportLimit: 5,
  chakraCount: 5,
  normalSummonsPerTurn: 1,
  damageClearsAt: 'endOfTurn',
  recoveryFromTurn: 2,
  recoveryOwnTurnOnly: true,
  // Pendant son tour, la main répond aussi à un Soutien adverse (précision de l'utilisateur, 21/12).
  supportFromHand: { ownTurnOnly: true, timings: ['yourMain', 'quick', 'supportActivated'] },
  supportFromFieldCharacter: false,
  exUsesSummonCard: false,
  deckOut: 'emptyDeck',
  secondPlayerLifeBonus: 2,
  defaultLife: 15,
  lifeCapAtStart: false,
  attackRestedOnly: true,
});

/** Fiabilité de chaque réglage (affichable dans l'interface, et rappel pour le jour du livret). */
export const RULES_RELIABILITY: Readonly<Record<keyof RulesConfig, Reliability>> = Object.freeze({
  deckSize: 'O',
  demoDeckSize: 'D',
  copyLimit: 'D',
  handSize: 'D',
  mulligan: 'D',
  firstTurnDraw: 'C',
  drawPerTurn: 'D',
  firstTurnAttack: 'D',
  characterLimit: 'C',
  supportLimit: 'O',
  chakraCount: 'O',
  normalSummonsPerTurn: 'O',
  damageClearsAt: 'D',
  recoveryFromTurn: 'O',
  recoveryOwnTurnOnly: '?',
  supportFromHand: 'C',
  supportFromFieldCharacter: '?',
  exUsesSummonCard: 'C',
  deckOut: 'D',
  secondPlayerLifeBonus: 'D',
  defaultLife: '?',
  lifeCapAtStart: '?',
  attackRestedOnly: 'D',
});

/** Réglages effectifs : les valeurs par défaut, surchargées par celles de la table. */
export function resolveRules(overrides?: Partial<RulesConfig>): RulesConfig {
  return { ...RULES, ...overrides };
}
