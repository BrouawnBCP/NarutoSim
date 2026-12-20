// Toute modification de la partie passe par une action (sérialisable, envoyée sur le réseau).
// En bac à sable, les actions sont libres ; en mode assisté, rules/ les valide (docs/REGLES.md).

import type { CardId, LockedDeck, PlayerId, Settings, UndoScope, ZoneRef } from './types';

// Mode assisté : les gestes de jeu ci-dessous (normalSummon … summonEx) sont vérifiés par
// rules/index.ts et leurs mots-clés automatisés par game/effects.ts (docs/REGLES.md, section 8).

export type GameAction =
  // ---------- Mise en place ----------
  /**
   * Pose un deck sur la table : Leader, Chakra face visible, carte Apparition, deck mélangé.
   * La Vie est lue sur le Leader.
   */
  | { type: 'loadDeck'; player: PlayerId; leader: CardId; deck: CardId[]; seed: number }
  /** Partie solo / bac à sable : pioche la main de départ (taille par défaut : RULES.handSize). */
  | { type: 'setupGame'; player: PlayerId; handSize?: number }
  /** Avant-partie : le joueur verrouille son deck. */
  | { type: 'lockDeck'; player: PlayerId; locked: LockedDeck }
  /** Avant-partie : lancer de dés (tiré par l'hôte, sans égalité). Les decks sont posés, 5 cartes piochées. */
  | { type: 'rollDice'; p1: number; p2: number }
  /** Avant-partie : le gagnant des dés choisit qui commence. */
  | { type: 'chooseFirst'; player: PlayerId; first: PlayerId }
  /** Avant-partie : garder sa main ou la remplacer entière (une fois ; second joueur seulement par défaut). */
  | { type: 'mulligan'; player: PlayerId; redraw: boolean; seed: number }

  // ---------- Gestes libres (bac à sable, et corrections en mode assisté) ----------
  | { type: 'draw'; player: PlayerId; count: number }
  /** Cartes du dessus du deck à la défausse. */
  | { type: 'mill'; player: PlayerId; count: number }
  | { type: 'shuffle'; zone: ZoneRef; seed: number }
  /** Déplace une carte. `index` : position d'arrivée (absente = à la fin) ; `faceUp` : sinon selon la zone. */
  | { type: 'moveCard'; uid: string; to: ZoneRef; index?: number; faceUp?: boolean }
  | { type: 'setRested'; uid: string; rested: boolean }
  /** Retourne une carte (Chakra dépensé / disponible, Soutien révélé…). */
  | { type: 'flip'; uid: string }
  /** Retourne `count` Chakra face cachée (payer) ou face visible (récupérer). */
  | { type: 'flipChakra'; player: PlayerId; count: number; faceUp: boolean }
  /** Vie du Leader : ajoute `delta` (négatif = perte). */
  | { type: 'changeLife'; player: PlayerId; delta: number }
  | { type: 'setLife'; player: PlayerId; value: number }
  /** Dégâts posés sur un Personnage (valeur absolue, 0 = soigné). */
  | { type: 'setDamage'; uid: string; value: number }
  | { type: 'setPowerModifier'; uid: string; value: number }
  /** Redresse toutes ses cartes inclinées (Leader, Personnages, Apparition). */
  | { type: 'readyAll'; player: PlayerId }
  | { type: 'reorderHand'; player: PlayerId; uid: string; index: number }
  /** Trie sa main par type puis par code. */
  | { type: 'sortHand'; player: PlayerId }

  // ---------- Gestes de jeu (vérifiés en mode assisté) ----------
  /** Apparition normale : incliner la carte Apparition et poser ce Personnage de la main. */
  | { type: 'normalSummon'; player: PlayerId; uid: string }
  /** Poser une carte de la main face cachée en Support Area. */
  | { type: 'setSupport'; player: PlayerId; uid: string }
  /** [Recovery] du Leader : l'incliner et retourner tous ses Chakra face visible. */
  | { type: 'recovery'; player: PlayerId }
  /** Fin du tour ; en mode assisté, enchaîne Refresh et Draw du joueur suivant. `at` : horodatage. */
  | { type: 'endTurn'; player: PlayerId; at?: number }
  /**
   * Attaque : incliner `attacker` (Leader ou Personnage) et viser le Leader adverse ou un Personnage
   * adverse incliné. Effets [When Attacking], puis fenêtre de riposte du défenseur, puis dégâts.
   */
  | { type: 'declareAttack'; player: PlayerId; attacker: string; target: string }
  /**
   * Activer le Soutien imprimé sur une carte de la main ou de la Support Area : payer son coût en
   * Chakra, l'ajouter à la chaîne. `targets` : cartes choisies si le texte dit « Choose … ».
   */
  | { type: 'activateSupport'; player: PlayerId; uid: string; targets?: string[] }
  /** Ne pas répondre dans la fenêtre ouverte : la chaîne se résout, ou l'attaque passe aux dégâts. */
  | { type: 'passResponse'; player: PlayerId }
  /** Capacité [Activate: Main] d'une carte en jeu (Leader ou Personnage). */
  | { type: 'activateAbility'; player: PlayerId; uid: string; targets?: string[] }
  /** Réponse au choix demandé par un effet (`state.pending[0]`). */
  | { type: 'chooseCards'; player: PlayerId; uids: string[] }
  /** Apparition d'un Personnage EX : `sacrifices` = Personnages envoyés à la défausse ([Summon Requirements]). */
  | { type: 'summonEx'; player: PlayerId; uid: string; sacrifices: string[] }

  // ---------- Table ----------
  | { type: 'setSettings'; settings: Partial<Settings> }
  | { type: 'setName'; player: PlayerId; name: string }
  | { type: 'setSleeve'; player: PlayerId; sleeve: string }
  | { type: 'setMat'; player: PlayerId; matId: string }
  /** Montre une carte (lueur chez les deux joueurs). */
  | { type: 'ping'; player: PlayerId; uid: string; at: number }
  | { type: 'concede'; player: PlayerId }
  | { type: 'chat'; player: PlayerId; text: string; at: number; emote?: string }
  /** Annulation : demande, puis réponse de l'adversaire (l'état d'avant vient de game/history.ts). */
  | { type: 'requestUndo'; player: PlayerId; scope?: UndoScope }
  | { type: 'answerUndo'; player: PlayerId; accept: boolean };

/** Action enveloppée avec son auteur, telle qu'elle circule sur le réseau. */
export interface ActionEnvelope {
  actor: PlayerId;
  action: GameAction;
}

/** Graine aléatoire générée côté émetteur, pour que les deux joueurs mélangent pareil. */
export function newSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}
