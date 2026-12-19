// Toute modification de la partie passe par une action.
// C'est la base de l'automatisation future : aujourd'hui les actions sont libres
// (bac à sable), demain le module rules/ pourra les valider ou en déclencher d'autres.

import type { BanKind, CardId, CardStatus, LockedDeck, PlayerId, Settings, UndoScope, ZoneRef } from './types';
import type { Duration, LifeAction } from '../rules/cardRules';

/**
 * Geste fait par l'automatisme (rules/autoResolve.ts) : l'effet visé et le nombre d'étapes déjà
 * faites, pour qu'un envoi répété soit ignoré. « Annuler » remonte alors avant la carte.
 */
export interface AutoStamp {
  uid: string;
  timing: string;
  at: number;
}

export type GameAction =
  | {
      type: 'loadDeck';
      player: PlayerId;
      leader: CardId;
      /** Les 50 cartes du deck principal (doublons inclus). */
      deck: CardId[];
      /** Graine pour le mélange initial. */
      seed: number;
      /** Illustrations choisies dans l'éditeur, par code de carte. */
      arts?: Record<string, string>;
    }
  | {
      type: 'setupGame';
      player: PlayerId;
      /** Nombre de cartes de Vie, donné par le Leader. */
      lifeCount: number;
      handSize: number;
    }
  | { type: 'draw'; player: PlayerId; count: number }
  | { type: 'shuffle'; zone: ZoneRef; seed: number }
  | {
      type: 'moveCard';
      uid: string;
      to: ZoneRef;
      /** Position dans la zone d'arrivée ; absente = à la fin. */
      index?: number;
      faceUp?: boolean;
    }
  | { type: 'setRested'; uid: string; rested: boolean }
  /** Tri manuel de sa main (glisser-déposer). */
  | { type: 'reorderHand'; player: PlayerId; uid: string; index: number }
  /** Trie sa main par coût, les exemplaires d'une même carte côte à côte. */
  | { type: 'sortHand'; player: PlayerId }
  | { type: 'flip'; uid: string }
  | { type: 'addDon'; player: PlayerId; count: number }
  | { type: 'attachDon'; donUid: string; targetUid: string }
  /** Détache des DON!! (épuisées, vers la zone de coût) : `count` d'entre elles, ou toutes. */
  | { type: 'detachAllDon'; targetUid: string; count?: number }
  | { type: 'setPowerModifier'; uid: string; value: number }
  /** Pseudo affiché du joueur. */
  | { type: 'setName'; player: PlayerId; name: string }
  /** Illustration des DON!! du joueur (cosmétique). */
  | { type: 'setDonArt'; player: PlayerId; artId: string }
  /** Sleeves du joueur (dos de ses cartes). */
  | { type: 'setSleeve'; player: PlayerId; sleeve: string }
  /** Tapis de jeu prédéfini du joueur (identifiant ; une image importée reste locale). */
  | { type: 'setMat'; player: PlayerId; matId: string }
  /** Fin du tour ; en mode assisté, enchaîne le début du tour suivant. `at` : horodatage (minuteur). */
  | { type: 'endTurn'; player: PlayerId; at?: number }
  /** Réglages de la table (mode assisté, minuteur). */
  | { type: 'setSettings'; settings: Partial<Settings> }
  /** Mode assisté : jouer une carte de sa main (coût payé en DON!!, placement selon la catégorie). */
  | { type: 'playCard'; player: PlayerId; uid: string }
  /** Limite de 5 Personnages : défausser celui-ci pour poser le nouveau. */
  | { type: 'resolveCharacterLimit'; player: PlayerId; trashUid: string }
  /** Combat : déclarer une attaque. */
  | { type: 'declareAttack'; player: PlayerId; attacker: string; target: string }
  /** Combat : bloquer avec un Bloqueur, ou ne pas bloquer (null). */
  | { type: 'block'; player: PlayerId; blocker: string | null }
  /** Combat : défausser une carte de sa main pour sa valeur de Contre. */
  | { type: 'counterCard'; player: PlayerId; uid: string }
  /** Combat : jouer un Événement [Counter] (coût payé, effet via l'assistant). */
  | { type: 'playCounterEvent'; player: PlayerId; uid: string }
  /** Combat : fin des contres, résolution des dégâts. */
  | { type: 'endCounters'; player: PlayerId }
  /** Vie avec [Trigger] : l'activer (la carte va à la défausse après l'effet) ou la prendre en main. */
  | { type: 'resolveTrigger'; player: PlayerId; activate: boolean }
  /** Effet de remplacement contre des dégâts : source utilisée, ou null pour subir le dégât. */
  | { type: 'resolveDamageReplacement'; player: PlayerId; source: string | null }
  /** Ouvre l'assistant d'effets pour une carte (ex. [Activate: Main], [When Attacking]). */
  | { type: 'activateEffect'; player: PlayerId; uid: string; timing: string }
  /** Assistant d'effets : applique une étape avec les cibles choisies. */
  | { type: 'applyEffect'; player: PlayerId; op: EffectOp; step?: number; auto?: AutoStamp }
  /** Effet à choix : choisir l'option (soi-même, ou l'adversaire quand on le lui a demandé). */
  | { type: 'chooseOption'; player: PlayerId; index: number }
  /** « Your opponent chooses one » : demande le choix à l'adversaire. */
  | { type: 'requestOptionChoice'; player: PlayerId; options: string[] }
  /** Montre une carte (lueur chez les deux joueurs, avec un bip). */
  | { type: 'ping'; player: PlayerId; uid: string; at: number }
  /** Statut posé ou retiré à la main sur une carte en jeu. */
  | { type: 'toggleStatus'; uid: string; status: CardStatus }
  /** Choix des cartes de sa main demandé par l'effet adverse (défausse ou dessous du deck). */
  | { type: 'resolveHandChoice'; player: PlayerId; uids: string[] }
  /** L'adversaire accepte de révéler sa main (« your opponent reveals their hand »). */
  | { type: 'resolveRevealHand'; player: PlayerId }
  /** Effet de remplacement : la carte qui le porte (et les cartes défaussées), ou null pour refuser. */
  | { type: 'resolveReplacement'; player: PlayerId; source: string | null; trash?: string[]; pick?: string[] }
  /** Assistant d'effets : effet terminé (ou ignoré). */
  /** `declined` : « Terminer l'effet » sans passer à la résolution manuelle. */
  | { type: 'finishEffect'; player: PlayerId; declined?: boolean; auto?: AutoStamp }
  | { type: 'concede'; player: PlayerId }
  /** Message de chat entre les joueurs. */
  | { type: 'chat'; player: PlayerId; text: string; at: number; emote?: string }
  /** Annulation de la dernière action : demande, puis réponse de l'adversaire. */
  | { type: 'requestUndo'; player: PlayerId; scope?: UndoScope }
  | { type: 'answerUndo'; player: PlayerId; accept: boolean }
  /** Avant-partie : le joueur verrouille son deck (posé sur la table au lancer de dés). */
  | { type: 'lockDeck'; player: PlayerId; locked: LockedDeck }
  /**
   * Avant-partie : lancer de dés (tiré par l'hôte, sans égalité) ; le plus haut commence.
   * Les deux decks verrouillés sont alors posés sur la table.
   */
  | { type: 'rollDice'; p1: number; p2: number }
  /** Avant-partie : le gagnant des dés choisit qui commence. */
  | { type: 'chooseFirst'; player: PlayerId; first: PlayerId }
  /**
   * Avant-partie : garder sa main de départ, ou mulligan (toute la main retourne dans le deck,
   * mélange, 5 nouvelles cartes). Une seule fois ; les cartes de Vie sont posées ensuite.
   */
  | { type: 'mulligan'; player: PlayerId; redraw: boolean; seed: number };

/** Étape d'effet concrète, avec les cibles choisies par le joueur. */
export type EffectOp =
  /** `opponent` : c'est l'adversaire qui pioche. */
  | { op: 'draw'; count: number; opponent?: boolean }
  /** Coût « DON!! −N » : N DON!! du terrain retournent dans le deck DON!! (`opponent` : celles de l'adversaire). */
  | { op: 'returnDon'; count: number; uids?: string[]; opponent?: boolean }
  | { op: 'trash'; uids: string[] }
  | { op: 'addDon'; count: number; rested: boolean; opponent?: boolean }
  /** `count` DON!! épuisées à `target`, ou à chacune de `targets` si présent. */
  /** `active` : des DON!! actives (coût « give 2 active DON!! cards to … »). */
  | { op: 'giveDon'; target: string; count: number; targets?: string[]; active?: boolean }
  /** Mots-clés gagnés jusqu'à la fin du tour en cours (`turns` 0) ou du suivant (`turns` 1). */
  /** `battle` : seulement pendant ce combat ; `attribute` : attribut gagné en même temps. */
  | { op: 'keyword'; uids: string[]; keywords: string[]; turns: number; battle?: boolean; attribute?: string }
  | { op: 'ko'; uids: string[] }
  | { op: 'rest'; uids: string[] }
  /** Statut « ne se redresse pas » (retiré à la prochaine phase de Redressement du propriétaire). */
  | { op: 'noRefresh'; uids: string[] }
  | { op: 'bounce'; uids: string[] }
  /**
   * `uids` : plusieurs cartes à la fois (« your Leader and all of your Characters ») ;
   * `duration` : bonus qui dure au-delà du tour (« until the start of your next turn »).
   */
  | { op: 'power'; uid: string; amount: number; battle: boolean; uids?: string[]; duration?: Duration }
  /**
   * `bottom` : ordre choisi pour le reste sous le deck (la première va juste sous le deck actuel) ;
   * `dest` 'play' : les cartes prises sont jouées ; `rest` 'trash' : le reste est défaussé ;
   * `rest` 'topOrBottom' : `top` (dans l'ordre) retourne dessus, le reste dessous.
   */
  | { op: 'search'; take: string[]; look: number; bottom?: string[]; dest?: 'hand' | 'play' | 'life' | 'trash'; rest?: 'bottom' | 'trash' | 'topOrBottom'; top?: string[]; rested?: boolean; faceUp?: boolean; reveal?: boolean }
  | { op: 'trashFaceUpLife' }
  | { op: 'oppLifeToBottom'; count: number }
  | { op: 'moveDon'; target: string; count: number }
  | { op: 'discount'; filter: import('../rules/cardRules').SearchFilter; minCost: number; amount: number }
  | { op: 'playPair'; uids: string[]; rested?: string }
  /** Cartes de la main ou de la défausse posées sur ses Vies. */
  | { op: 'toLife'; uids: string[]; faceUp?: boolean }
  /** Cartes Vie placées sur le dessus du deck. */
  | { op: 'lifeToDeck'; uids: string[] }
  | { op: 'lifeFlip'; uid: string; faceUp: boolean }
  /** Carte révélée (dessus du deck ou des Vies) jouée. */
  | { op: 'playRevealed'; uid: string; rested?: boolean }
  | { op: 'extraTurn' }
  | { op: 'searchDeck'; uids: string[] }
  | { op: 'costMod'; uids: string[]; amount: number; duration: Duration }
  /** Cartes du dessus de son deck défaussées. */
  | { op: 'mill'; count: number }
  | { op: 'status'; uids: string[]; statuses: CardStatus[]; duration: Duration; battle?: boolean }
  | { op: 'restOpponentDon'; count: number }
  /** Personnages (adverses) placés sur (`top`) ou sous leurs Vies, face visible ou non. */
  | { op: 'fieldToLife'; uids: string[]; top: boolean; faceUp: boolean }
  | { op: 'noPlayCharacters'; minCost: number }
  | { op: 'noBlocker'; maxPower?: number; maxCost?: number; minPower?: number }
  /** Cartes de sa défausse remises dans son deck : mélangées (`seed`) ou sous le deck, dans l'ordre. */
  | { op: 'trashToDeck'; uids: string[]; seed?: number }
  | { op: 'opponentHandToDeck'; seed: number }
  | { op: 'swapPower'; uids: [string, string]; battle?: boolean }
  | { op: 'giveOppDon'; target: string; count: number; rested?: boolean }
  /** Événement de la main activé par un effet (sans coût). */
  | { op: 'activateEvent'; uid: string }
  | { op: 'selfBan'; ban: BanKind }
  | { op: 'restDonNext'; count: number }
  | { op: 'revealTrigger'; uid: string }
  | { op: 'koShield'; count: number }
  | { op: 'winGame' }
  /** « Your opponent's [On Play] effects are negated until … ». */
  | { op: 'negateOnPlay' }
  /** Effet retardé à la fin du tour ou du combat. */
  | { op: 'delay'; when: 'turn' | 'battle'; text: string }
  | { op: 'shuffle'; seed: number }
  /** Cartes en jeu défaussées (pas un K.O. : pas d'effet [On K.O.]). */
  | { op: 'trashField'; uids: string[] }
  /** Joue des cartes choisies dans le deck (sans coût), puis mélange le deck. */
  | { op: 'playFromDeck'; uids: string[]; seed: number; from?: 'deck' | 'trash' | 'hand' | 'deckOrTrash' | 'handOrTrash'; rested?: boolean }
  /** « Play this card » : la carte de l'effet est jouée (depuis la défausse, la main, la Vie…). */
  | { op: 'playSelf'; uid: string; rested?: boolean }
  /** Coût « rest N of your DON!! cards ». */
  | { op: 'restDon'; count: number }
  | { op: 'setActive'; uids: string[] }
  /** Cartes de Vie : `uids` pour « from your hand » ; `bottom` pour prendre la Vie du dessous. */
  | { op: 'life'; action: LifeAction; count: number; uids?: string[]; bottom?: boolean; faceUp?: boolean; reveal?: boolean }
  /** Vie du dessus de `owner` laissée dessus ou mise dessous (« look at up to 1 card from the top of … Life cards »). */
  | { op: 'lifePeek'; owner: PlayerId; toBottom: boolean }
  /** Vies de `owner` remises dans l'ordre `order` (index 0 = dessus). */
  | { op: 'lifeOrder'; owner: PlayerId; order: string[] }
  | { op: 'lifeFaceDown' }
  /** Nouvelle cible du combat en cours. */
  | { op: 'changeTarget'; uid: string }
  /** Puissance de base fixée à `value` (écart avec la puissance imprimée, retiré à la fin de `duration`). */
  | { op: 'basePower'; uid: string; value: number; duration: Duration }
  /** Cartes de sa défausse reprises en main. */
  | { op: 'fromTrash'; uids: string[] }
  /**
   * Cartes montrées à l'adversaire, qui restent où elles sont : `uids` de la main (« reveal 1 {X}
   * type card from your hand »), ou les `top` cartes du dessus du deck (« reveal 1 card from the top »).
   */
  /** `opponentHand` : « your opponent reveals their hand » (toute la main adverse). */
  | { op: 'reveal'; uids?: string[]; top?: number; opponent?: boolean; opponentHand?: boolean; life?: boolean; random?: { count: number; seed: number } }
  /** L'adversaire doit placer des cartes de sa défausse sous son deck (il les choisit). */
  | { op: 'opponentTrashToDeck'; count: number; category?: 'character' | 'event' | 'stage' }
  | { op: 'handRedraw'; seed?: number }
  /** DON!! données à ses cartes, remises épuisées dans la zone de coût. */
  | { op: 'returnGivenDon'; uids: string[] }
  /** Cartes de la main (choisies, dans l'ordre : la première finit au-dessus) sur ou sous le deck ; `self` : la carte de l'effet avec elles. */
  | { op: 'handToDeck'; uids: string[]; top?: boolean; self?: string }
  /** L'adversaire choisit parmi ces cartes : Personnages à renvoyer en main, ou cartes de sa main à jouer. */
  | { op: 'opponentChoice'; count: number; dest: 'bounce' | 'fieldBottom' | 'play'; uids: string[] }
  /** Regarder la carte du dessus du deck adverse (seul le journal le dit). */
  | { op: 'peekDeck' }
  /** Cartes de la défausse adverse, choisies par le joueur, placées sous le deck adverse. */
  | { op: 'pickOpponentTrash'; uids: string[] }
  /** « Choose a cost » : coût retenu par l'effet en cours. */
  | { op: 'chooseCost'; cost: number }
  /**
   * Main adverse : cartes défaussées / placées sous le deck, au hasard (main cachée : « trash 2 cards
   * from your opponent's hand ») ou choisies par l'adversaire (« your opponent trashes 1 card… »).
   */
  | { op: 'opponentHand'; count: number; dest: 'trash' | 'deckBottom'; chooser: 'random' | 'opponent'; seed: number; optional?: boolean; own?: boolean }
  /** Personnages placés sous le deck de leur propriétaire. */
  | { op: 'bottomDeck'; uids: string[] }
  | { op: 'topBottom'; top: string[]; bottom: string[] };

/** Action enveloppée avec son auteur, telle qu'elle circule sur le réseau. */
export interface ActionEnvelope {
  actor: PlayerId;
  action: GameAction;
}

/** Graine aléatoire générée côté émetteur, pour que les deux joueurs mélangent pareil. */
export function newSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}
