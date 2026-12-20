// Tutoriel (chantier F) : les leçons. Chaque étape a une bulle (texte, *mots mis en avant*), vise
// des éléments de la vraie table (sélecteurs CSS ou « titre:… » / « bouton:… », voir Tutoriel.tsx)
// et attend un vrai geste : une action envoyée au moteur (acceptée, ou refusée quand la leçon
// montre une règle), un clic sur la table, un état du moteur ou « Annuler ».

import type { GameAction } from '../game/actions';
import type { GameState, PlayerId, ZoneId } from '../game/types';
import { arranger, avantPartie, LUI, MOI } from './scenario';

export interface Ctx {
  s: GameState;
  /** UID d'un exemplaire : joueur, identifiant imprimé, zone (facultative). */
  u: (p: PlayerId, cardId: string, zone?: ZoneId) => string | undefined;
  leader: (p: PlayerId) => string;
}

export type Geste = 'click' | 'dblclick' | 'contextmenu';

export interface Etape {
  texte: string;
  /** Éléments mis en évidence. */
  vise?: (c: Ctx) => (string | undefined)[];
  /** Glisser montré par une flèche animée : de → vers. */
  glisse?: (c: Ctx) => [string | undefined, string | undefined];
  /** Bouton qui valide l'étape (explication). Avec `etat`, il n'apparaît qu'une fois l'état atteint. */
  bouton?: string;
  /** Action attendue (et seule permise, sauf `permis`). */
  action?: (a: GameAction, c: Ctx) => boolean;
  /** L'action attendue doit être refusée par le moteur (la leçon montre une règle). */
  refusAttendu?: boolean;
  permis?: (a: GameAction, c: Ctx) => boolean;
  /** État attendu (le moteur ou l'adversaire avance tout seul). */
  etat?: (s: GameState) => boolean;
  /** Geste sur la table sans action du moteur : clic, double-clic, clic droit sur un élément. */
  dom?: { geste: Geste; cible: (c: Ctx) => string | undefined };
  /** Étape validée par « Annuler » ou Ctrl+Z. */
  annuler?: boolean;
  /** Indice montré quand un autre geste est bloqué. */
  indice?: string;
  /** Position imposée de la bulle (pixels de la scène). */
  ou?: { x: number; y: number };
}

export interface Lecon {
  id: string;
  titre: string;
  resume: string;
  depart: () => GameState;
  etapes: Etape[];
  /** Gestes scriptés de l'adversaire (sinon : il passe, choisit au plus simple, finit son tour). */
  adversaire?: (c: Ctx) => GameAction | null;
}

// ----- Petites aides -----

export const carte = (uid: string | undefined) => (uid ? `[data-carte="${uid}"]` : undefined);
export const zone = (p: PlayerId, z: ZoneId) => `[data-drop="${p}|${z}"]`;
const pile = (p: PlayerId, z: 'deck' | 'trash') => `[data-pile="${p}|${z}"]`;
const VIE_MOI = '.crep-vie[title^="Ta Vie"]';
const VIE_LUI = '.crep-vie[title^="Vie adverse"]';

const attaque = (a: GameAction, _c: Ctx, attaquant: string | undefined, cible?: string) =>
  a.type === 'declareAttack' && a.player === MOI && a.attacker === attaquant && (cible === undefined || a.target === cible);

const MINATO = 'N-007';
const INO = 'N-011';
const CHOJI = 'N-002';
const SHIKAMARU = 'N-008';
const KAKASHI = 'N-009';
const RASENGAN = 'N-004';
const GAMABUNTA = 'N-005';
const JIRAIYA = 'N-006';
const HINATA = 'N-018';
const ITACHI = 'N-013';
const JUGO = 'N-019';
const SHISUI = 'N-016';
const KARIN = 'N-010';

// ---------------------------------------------------------------------------------------------

export const LECONS: Lecon[] = [
  {
    id: 'table',
    titre: 'La table de jeu',
    resume: 'Les zones, la Vie, les cartes.',
    depart: () =>
      arranger({
        tour: 1,
        moi: { main: [MINATO, INO, SHIKAMARU, CHOJI, RASENGAN, KAKASHI] },
        lui: { persos: [ITACHI], soutiens: [SHISUI, KARIN] },
      }),
    etapes: [
      {
        texte: "Bienvenue au dojo ! Je suis *Kéro*, le scribe des parchemins. Ici, tu apprends en jouant pour de vrai : chaque étape attend *ton geste* sur la table. Toi en bas, l'adversaire en haut.",
        bouton: 'Commencer',
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'Voici ton *Leader*. *Clique dessus* : son texte s’affiche dans le panneau de détail. Un clic sur n’importe quelle carte fait pareil.',
        vise: (c) => [carte(c.leader(MOI))],
        dom: { geste: 'click', cible: (c) => carte(c.leader(MOI)) },
      },
      {
        texte: 'Ta *Vie* est un compteur, pas des cartes : *15* avec ce Leader. En bas la tienne, en haut celle de l’adversaire. *À 0, la partie est perdue.*',
        vise: () => [VIE_MOI, VIE_LUI],
        bouton: 'Compris',
      },
      {
        texte: 'La zone des *Personnages* (5 au plus). Chaque Personnage a trois valeurs : *DMG* (dégâts au Leader), *POW* (puissance contre un Personnage) et *HP* (sa résistance).',
        vise: () => [zone(MOI, 'characters')],
        bouton: 'Compris',
      },
      {
        texte: 'La zone des *Soutiens* : jusqu’à 5 cartes posées *face cachée*. L’adversaire en a posé 2 : tu ne vois que leur dos. Méfiance…',
        vise: () => [zone(MOI, 'support'), zone(LUI, 'support')],
        bouton: 'Compris',
      },
      {
        texte: 'Tes 5 *Chakra* : face visible = disponible, face cachée = dépensé. Ils paient les techniques des Soutiens. *Clique sur un Chakra.*',
        vise: () => [zone(MOI, 'chakra')],
        dom: { geste: 'click', cible: () => zone(MOI, 'chakra') },
      },
      {
        texte: 'La carte *Apparition* : on l’incline pour faire apparaître un Personnage, *une fois par tour*. *Clique dessus.*',
        vise: () => [zone(MOI, 'summon')],
        dom: { geste: 'click', cible: () => zone(MOI, 'summon') },
      },
      {
        texte: 'Ton *deck* et ta *défausse*. Une zone d’*exclusion* garde les cartes retirées du jeu. *Clic droit sur ton deck* : son menu s’ouvre.',
        vise: () => [pile(MOI, 'deck'), pile(MOI, 'trash')],
        dom: { geste: 'contextmenu', cible: () => pile(MOI, 'deck') },
      },
      {
        texte: 'Et voici ta *main*, que toi seul vois. Tu connais la table : place aux règles !',
        vise: () => [zone(MOI, 'hand')],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'mise-en-place',
    titre: 'Mise en place',
    resume: 'Dés, main de départ, mulligan, +2 Vies.',
    depart: avantPartie,
    etapes: [
      {
        texte: 'Chacun pose son Leader, ses *5 Chakra face visible*, sa carte Apparition et son deck mélangé. Pour savoir qui commence (pierre-feuille-ciseaux en vrai), *lance les dés* !',
        vise: () => ['bouton:Lancer les dés'],
        action: (a) => a.type === 'rollDice',
      },
      {
        texte: 'Le gagnant choisit *qui commence*. Si c’est toi, clique un des deux boutons.',
        vise: () => ['bouton:Je commence', "bouton:L'adversaire commence"],
        permis: (a) => a.type === 'chooseFirst',
        etat: (s) => !!s.lobby.startingPlayer,
      },
      {
        texte: 'Chacun a pioché *5 cartes*. Chaque joueur a droit à *un mulligan* : toute la main repart dans le deck, 5 nouvelles cartes. *Garde ou change ta main.*',
        vise: () => ['bouton:Garder', 'bouton:Nouvelle main'],
        action: (a) => a.type === 'mulligan' && a.player === MOI,
      },
      {
        texte: 'L’adversaire décide à son tour…',
        etat: (s) => !!s.turn.firstPlayer,
      },
      {
        texte: 'La partie commence ! Le *second joueur* reçoit *+2 Vies* (17 au lieu de 15) pour compenser. Et le premier joueur ne pioche qu’*1 carte* à son premier tour.',
        vise: () => [VIE_MOI, VIE_LUI],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'tour',
    titre: 'Le tour de jeu',
    resume: 'Refresh, Draw, Main, End.',
    depart: () => arranger({ tour: 1, moi: { main: [MINATO, INO, JIRAIYA, CHOJI, KAKASHI, HINATA] } }),
    etapes: [
      {
        texte: 'Un tour suit 4 phases : *Refresh* (tu redresses tes cartes inclinées), *Draw* (tu pioches), *Main* (tu joues) et *End*. Ici, Refresh et Draw se font tout seuls.',
        vise: () => ['.crep-phase-pastille'],
        bouton: 'Compris',
        ou: { x: 450, y: 60 },
      },
      {
        texte: 'Pioche : *1 carte* au premier tour du premier joueur, *2* au premier tour du second, puis *2* à chaque tour. Les Chakra, eux, ne se redressent *jamais* au Refresh.',
        vise: () => [pile(MOI, 'deck')],
        bouton: 'Compris',
      },
      {
        texte: 'Ta phase principale est finie ? Clique *Fin du tour* (ou la pastille *Fin*).',
        vise: () => ['bouton:Fin du tour'],
        action: (a) => a.type === 'endTurn' && a.player === MOI,
        ou: { x: 760, y: 60 },
      },
      {
        texte: 'À la fin du tour, les *dégâts* posés sur les Personnages s’effacent. L’adversaire joue maintenant…',
        etat: (s) => s.turn.activePlayer === MOI && s.turn.number === 3,
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'De nouveau à toi : Refresh, puis *2 cartes* piochées. Compte ta main !',
        vise: () => [zone(MOI, 'hand')],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'apparition',
    titre: 'Faire apparaître',
    resume: 'Apparition normale et carte Apparition.',
    depart: () => arranger({ tour: 1, moi: { main: [MINATO, INO, SHIKAMARU, CHOJI, KAKASHI, RASENGAN] } }),
    etapes: [
      {
        texte: '*Glisse Minato* de ta main vers ta zone de Personnages : c’est l’*apparition normale*. Elle est gratuite.',
        glisse: (c) => [carte(c.u(MOI, MINATO, 'hand')), zone(MOI, 'characters')],
        action: (a, c) => a.type === 'normalSummon' && a.uid === c.u(MOI, MINATO, 'hand'),
        indice: 'Glisse Minato vers tes Personnages.',
      },
      {
        texte: 'Ta carte *Apparition* s’est inclinée. Essaie quand même de faire apparaître *Ino*…',
        vise: () => [zone(MOI, 'summon')],
        glisse: (c) => [carte(c.u(MOI, INO, 'hand')), zone(MOI, 'characters')],
        action: (a) => a.type === 'normalSummon',
        refusAttendu: true,
      },
      {
        texte: 'Refusé : *une seule apparition normale par tour*. La carte se redressera au prochain Refresh. Et maintenant, attaque ! *Glisse ton Leader sur le Leader adverse.*',
        glisse: (c) => [carte(c.leader(MOI)), carte(c.leader(LUI))],
        action: (a, c) => attaque(a, c, c.leader(MOI)),
        refusAttendu: true,
      },
      {
        texte: 'Refusé aussi : *personne n’attaque pendant son premier tour*, même avec [Rush]. Patience, ninja.',
        bouton: 'Terminer',
        ou: { x: 450, y: 250 },
      },
    ],
  },

  {
    id: 'combat',
    titre: 'Le combat',
    resume: 'DMG, POW, HP, cibles inclinées.',
    depart: () =>
      arranger({
        tour: 3,
        moi: { main: [CHOJI, KAKASHI, HINATA], persos: [MINATO, { id: INO, nouveau: true }] },
        lui: { persos: [{ id: JUGO, inclinee: true }, ITACHI], vie: 17 },
      }),
    etapes: [
      {
        texte: 'Ton deuxième tour : à l’attaque ! Le Leader peut attaquer aussi (DMG 1). *Glisse ton Leader sur le Leader adverse.*',
        glisse: (c) => [carte(c.leader(MOI)), carte(c.leader(LUI))],
        action: (a, c) => attaque(a, c, c.leader(MOI), c.leader(LUI)),
      },
      {
        texte: 'L’attaquant s’incline et le Leader adverse perd autant de Vies que le *DMG* : 17 → 16. Pas de bloqueur : seule la cible est touchée.',
        vise: () => [VIE_LUI],
        bouton: 'Compris',
      },
      {
        texte: 'Contre un Personnage, la cible doit être *inclinée*. Itachi est redressé : essaie quand même de l’attaquer avec *Minato*.',
        glisse: (c) => [carte(c.u(MOI, MINATO)), carte(c.u(LUI, ITACHI))],
        action: (a, c) => attaque(a, c, c.u(MOI, MINATO), c.u(LUI, ITACHI)),
        refusAttendu: true,
      },
      {
        texte: 'Refusé. *Jugo*, lui, est incliné. *Glisse Minato sur Jugo* : la cible reçoit autant de dégâts que la *POW* (8), K.O. quand ils atteignent ses *HP* (7).',
        glisse: (c) => [carte(c.u(MOI, MINATO)), carte(c.u(LUI, JUGO))],
        action: (a, c) => attaque(a, c, c.u(MOI, MINATO), c.u(LUI, JUGO)),
      },
      {
        texte: 'K.O. : Jugo part à la défausse ! *Ino* vient d’arriver ce tour : essaie de l’envoyer sur le Leader adverse.',
        glisse: (c) => [carte(c.u(MOI, INO)), carte(c.leader(LUI))],
        action: (a, c) => attaque(a, c, c.u(MOI, INO)),
        refusAttendu: true,
      },
      {
        texte: 'Refusé : un Personnage *n’attaque pas le tour de son arrivée*, sauf avec *[Rush]*. Les dégâts d’un Personnage survivant s’effacent en fin de tour.',
        bouton: 'Terminer',
        ou: { x: 450, y: 250 },
      },
    ],
  },

  {
    id: 'rush',
    titre: '[Rush] et capacités',
    resume: '[Activate: Main], le panneau Choisis.',
    depart: () => arranger({ tour: 3, moi: { main: [MINATO, INO, CHOJI, KAKASHI, JIRAIYA] }, lui: { persos: [ITACHI], vie: 17 } }),
    etapes: [
      {
        texte: 'Minato : « *[Your Turn]* avec 10 POW ou plus, il gagne [Rush] ». Il n’a que 8 POW… Commence par le *faire apparaître*.',
        glisse: (c) => [carte(c.u(MOI, MINATO, 'hand')), zone(MOI, 'characters')],
        action: (a, c) => a.type === 'normalSummon' && a.uid === c.u(MOI, MINATO, 'hand'),
      },
      {
        texte: 'Ton Leader a une capacité *[Activate: Main]* : retourne 1 Chakra, un Personnage gagne *+3 POW* ce tour. *Clic droit sur ton Leader* → « Activer [Activate: Main] », puis choisis *Minato* dans le panneau *Choisis*.',
        vise: (c) => [carte(c.leader(MOI))],
        action: (a, c) => a.type === 'activateAbility' && a.uid === c.leader(MOI) && !!a.targets?.includes(c.u(MOI, MINATO) ?? '-'),
        indice: 'Choisis Minato comme cible.',
      },
      {
        texte: 'Minato a *11 POW* : il gagne *[Rush]* et peut attaquer dès son arrivée ! *Glisse-le sur le Leader adverse.*',
        glisse: (c) => [carte(c.u(MOI, MINATO)), carte(c.leader(LUI))],
        action: (a, c) => attaque(a, c, c.u(MOI, MINATO), c.leader(LUI)),
      },
      {
        texte: '17 → 15 : Minato a DMG 2. Les EX *Naruto* et *Sasuke* ont [Rush] imprimé. Les bonus « during this turn » tombent à la fin du tour.',
        vise: () => [VIE_LUI],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'soutiens',
    titre: 'Chakra et Soutiens',
    resume: 'Poser face cachée, activer, les moments.',
    depart: () => arranger({ tour: 3, moi: { main: [SHIKAMARU, CHOJI, INO, KAKASHI], persos: [MINATO] }, lui: { persos: [ITACHI, JUGO] } }),
    etapes: [
      {
        texte: 'Un Personnage marqué *[SUPPORT]* porte une technique. Tu peux le *poser face cachée* pour plus tard : *glisse Shikamaru vers tes Soutiens*. Gratuit, sans limite par tour (5 au plus).',
        glisse: (c) => [carte(c.u(MOI, SHIKAMARU, 'hand')), zone(MOI, 'support')],
        action: (a, c) => a.type === 'setSupport' && a.uid === c.u(MOI, SHIKAMARU, 'hand'),
      },
      {
        texte: 'On peut aussi activer une technique *depuis la main*, pendant son tour. *Clic droit sur Choji* → « Activer le Soutien », puis choisis *Minato*.',
        vise: (c) => [carte(c.u(MOI, CHOJI, 'hand'))],
        action: (a, c) => a.type === 'activateSupport' && a.uid === c.u(MOI, CHOJI, 'hand') && !!a.targets?.includes(c.u(MOI, MINATO) ?? '-'),
        indice: 'Clic droit sur Choji, puis choisis Minato.',
      },
      {
        texte: 'Coût payé : *1 Chakra* retourné face cachée. « Summon this card » : Choji apparaît *sans* la carte Apparition, et Minato a doublé sa POW (16) ce tour.',
        vise: (c) => [zone(MOI, 'chakra'), carte(c.u(MOI, CHOJI))],
        bouton: 'Compris',
      },
      {
        texte: 'Les *moments* : *During Your Main* (ton tour), *Opponent’s Attack* (riposte), *Support Activated* (réponse à un Soutien), *Quick* (toute fenêtre ; au tour adverse, seulement depuis tes Soutiens). Un Soutien sans « Summon » part à la défausse.',
        bouton: 'Compris',
        ou: { x: 450, y: 230 },
      },
      {
        texte: 'Les Chakra dépensés *ne remontent pas tout seuls* : seulement par *[Recovery]* ou un effet. Garde-en pour le tour adverse !',
        vise: () => [zone(MOI, 'chakra')],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'riposte',
    titre: 'Riposter',
    resume: 'Le panneau « Riposte ! » pendant une attaque.',
    depart: () =>
      arranger({
        tour: 4,
        moi: { main: [INO, CHOJI, HINATA], persos: [MINATO], soutiens: [SHIKAMARU, INO] },
        lui: { persos: [ITACHI, JUGO], vie: 17 },
      }),
    adversaire: (c) => {
      const s = c.s;
      const itachi = c.u(LUI, ITACHI, 'characters');
      if (s.turn.activePlayer === LUI && !s.battle && !s.window && !s.chain.length && itachi && !s.cards[itachi].rested) {
        return { type: 'declareAttack', player: LUI, attacker: itachi, target: c.leader(MOI) };
      }
      return null;
    },
    etapes: [
      {
        texte: 'C’est le tour de l’adversaire. Tu as posé 2 Soutiens face cachée… Il prépare une attaque !',
        etat: (s) => s.window?.player === MOI && s.window.kind === 'attack',
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'Itachi attaque ton Leader ! Le panneau *Riposte !* propose tes Soutiens qui conviennent. Choisis *Shikamaru* : « Summon this card and interrupt that attack » (1 Chakra).',
        vise: () => ['titre:Riposte !'],
        action: (a, c) => a.type === 'activateSupport' && a.uid === c.u(MOI, SHIKAMARU, 'support'),
        indice: 'Choisis Shikamaru dans le panneau Riposte !',
      },
      {
        texte: 'L’adversaire peut encore répondre…',
        etat: (s) => !s.chain.length && !s.battle,
        permis: (a) => a.type === 'passResponse',
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'Attaque *interrompue* : aucun dégât, et Shikamaru est apparu ! Sans riposte utile, on clique *Passer* (ou Espace) et les dégâts tombent. Ino, sans technique, n’était qu’un *leurre*.',
        vise: (c) => [carte(c.u(MOI, SHIKAMARU)), VIE_MOI],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'chaine',
    titre: 'La chaîne',
    resume: 'Réponse ? et résolution du dernier au premier.',
    depart: () =>
      arranger({
        tour: 3,
        moi: { main: [RASENGAN, MINATO, INO], soutiens: [KAKASHI], persos: [CHOJI] },
        lui: { persos: [ITACHI, JUGO], soutiens: [SHISUI] },
      }),
    adversaire: (c) => {
      const s = c.s;
      const shisui = c.u(LUI, SHISUI, 'support');
      if (s.window?.player === LUI && s.window.kind === 'support' && shisui && !s.cards[shisui].faceUp && s.chain.length === 1) {
        return { type: 'activateSupport', player: LUI, uid: shisui };
      }
      return null;
    },
    etapes: [
      {
        texte: 'Le *Rasengan* de Naruto : « K.O. all Characters » (2 Chakra). *Clic droit sur Naruto* dans ta main → « Activer le Soutien ».',
        vise: (c) => [carte(c.u(MOI, RASENGAN, 'hand'))],
        action: (a, c) => a.type === 'activateSupport' && a.uid === c.u(MOI, RASENGAN, 'hand'),
      },
      {
        texte: 'Ton Soutien entre dans la *chaîne*. L’adversaire a un Soutien face cachée : il peut répondre…',
        etat: (s) => s.window?.player === MOI && s.window.kind === 'support',
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'Il a révélé *Shisui* : « Negate that card » annulerait ton Rasengan ! Le panneau *Réponse ?* s’ouvre : réponds avec *Kakashi* (Support Activated), posé dans tes Soutiens.',
        vise: () => ['titre:Réponse ?'],
        action: (a, c) => a.type === 'activateSupport' && a.uid === c.u(MOI, KAKASHI, 'support'),
        indice: 'Choisis Kakashi dans le panneau Réponse ?',
      },
      {
        texte: 'Résolution de la chaîne…',
        etat: (s) => !s.chain.length && !s.window,
        permis: (a) => a.type === 'passResponse',
        ou: { x: 450, y: 250 },
      },
      {
        texte: 'La chaîne se résout *du dernier au premier* : Kakashi annule Shisui (tu perds 2 Vies), puis Rasengan met K.O. *tous* les Personnages, les tiens compris !',
        vise: () => [pile(MOI, 'trash'), pile(LUI, 'trash'), VIE_MOI],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'ex',
    titre: 'EX et [Recovery]',
    resume: 'Summon Requirements, [On Summon], Recovery.',
    depart: () => arranger({ tour: 5, moi: { main: [GAMABUNTA, INO, KAKASHI], persos: [MINATO], chakraCaches: 3 }, lui: { persos: [ITACHI] } }),
    etapes: [
      {
        texte: '*Gamabunta* est un Personnage *EX* : pas d’apparition normale. Ses *[Summon Requirements]* : défausser 1 de tes Personnages à *10 POW ou plus*. Minato n’a que 8 : *clic droit sur ton Leader* → [Activate: Main] sur Minato.',
        vise: (c) => [carte(c.u(MOI, GAMABUNTA, 'hand')), carte(c.leader(MOI))],
        action: (a, c) => a.type === 'activateAbility' && a.uid === c.leader(MOI) && !!a.targets?.includes(c.u(MOI, MINATO) ?? '-'),
        indice: 'Clic droit sur ton Leader, puis choisis Minato.',
      },
      {
        texte: 'Minato a 11 POW. *Clic droit sur Gamabunta* → « Apparition EX », puis choisis *Minato* comme sacrifice.',
        vise: (c) => [carte(c.u(MOI, GAMABUNTA, 'hand'))],
        action: (a, c) => a.type === 'summonEx' && a.uid === c.u(MOI, GAMABUNTA, 'hand'),
      },
      {
        texte: '*[On Summon]* de Gamabunta : un *Jiraiya* de ton deck ou de ta défausse apparaît. Le panneau *Choisis* attend : choisis un Jiraiya et valide.',
        vise: () => ['.crep-panneau'],
        action: (a) => a.type === 'chooseCards' && a.player === MOI,
      },
      {
        texte: 'Une apparition EX *n’utilise pas* la carte Apparition (toujours redressée) et n’a pas de limite par tour.',
        vise: () => [zone(MOI, 'summon')],
        bouton: 'Compris',
      },
      {
        texte: 'Plus qu’1 Chakra… *[Recovery]* (dès ton 2e tour) : incline ton Leader et retourne *tous* tes Chakra face visible. *Clic droit sur ton Leader* → « [Récupération] ».',
        vise: (c) => [carte(c.leader(MOI)), zone(MOI, 'chakra')],
        action: (a) => a.type === 'recovery' && a.player === MOI,
      },
      {
        texte: 'Chakra rechargés ! Mais ton Leader incliné *ne peut plus attaquer* ce tour-ci : choisis bien ton moment.',
        vise: () => [zone(MOI, 'chakra')],
        bouton: 'Terminer',
      },
    ],
  },

  {
    id: 'outils',
    titre: 'Les outils',
    resume: 'Double-clic, Annuler, journal, menus.',
    depart: () => arranger({ tour: 3, moi: { main: [INO, CHOJI, KAKASHI], persos: [MINATO] } }),
    etapes: [
      {
        texte: 'Le *double-clic* incline ou redresse une carte : une correction à la main, notée au journal. *Double-clique sur Minato.*',
        vise: (c) => [carte(c.u(MOI, MINATO))],
        action: (a, c) => a.type === 'setRested' && a.uid === c.u(MOI, MINATO),
      },
      {
        texte: 'Oups ! Clique *Annuler* (ou *Ctrl+Z*) : ta dernière action est défaite.',
        vise: () => ['button[title^="Annuler"]'],
        annuler: true,
        ou: { x: 640, y: 60 },
      },
      {
        texte: 'Le *journal* raconte tout ce que fait le moteur : pioches, dégâts, refus « ⚠ ». *Clique sur son titre* pour le replier ou le déplier.',
        vise: () => ['[title$="le journal"]'],
        dom: { geste: 'click', cible: () => '[title$="le journal"]' },
      },
      {
        texte: 'Le *clic droit* ouvre le menu d’une carte : Soutien, capacité, EX, et déplacements à la main. *Clic droit sur Minato.*',
        vise: (c) => [carte(c.u(MOI, MINATO))],
        dom: { geste: 'contextmenu', cible: (c) => carte(c.u(MOI, MINATO)) },
      },
      {
        texte: 'En haut à gauche, le *menu de la partie* : règles auto ou bac à sable, accueil… *Clique dessus.*',
        vise: () => ['[title="Menu de la partie"]'],
        dom: { geste: 'click', cible: () => '[title="Menu de la partie"]' },
        ou: { x: 300, y: 60 },
      },
      {
        texte: 'Enfin : *Espace* passe une fenêtre de réponse, *Échap* annule un choix ou une attaque en cours.',
        bouton: 'Terminer',
        ou: { x: 450, y: 250 },
      },
    ],
  },

  {
    id: 'fin',
    titre: 'Fin de partie',
    resume: 'Vie à 0, deck à 0. Le coup final !',
    depart: () => arranger({ tour: 5, moi: { main: [INO, KAKASHI], persos: [MINATO] }, lui: { vie: 2, persos: [ITACHI] } }),
    etapes: [
      {
        texte: 'Deux façons de perdre : ta *Vie à 0*, ou ton *deck à 0 carte*. Surveille-le : on pioche 2 cartes par tour !',
        vise: () => [pile(MOI, 'deck'), VIE_MOI],
        bouton: 'Compris',
      },
      {
        texte: 'L’adversaire n’a plus que *2 Vies* et Minato a DMG 2. *Porte le coup final !*',
        glisse: (c) => [carte(c.u(MOI, MINATO)), carte(c.leader(LUI))],
        action: (a, c) => attaque(a, c, c.u(MOI, MINATO), c.leader(LUI)),
      },
      {
        texte: 'Victoire ! Tu connais les règles et les gestes du simulateur. Va affronter l’IA au *Dojo* !',
        etat: (s) => !!s.gameOver,
        bouton: 'Terminer',
        ou: { x: 450, y: 250 },
      },
    ],
  },
];
