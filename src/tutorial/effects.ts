// Chapitre « Résolution d'effets » : [On Play], [Activate: Main], Événement, recherche dans le deck.

import { LEADER, lesson, playStep, targetStep, type TutorialLesson } from './shared';

const ROBIN = 'ST01-008';
const PISTOL = 'ST01-015'; // Événement [Main] : K.O. d'un Personnage de 6000 ou moins
const NAMI = 'OP01-016'; // [On Play] regarde 5 cartes, prend un {Straw Hat Crew}
const CHOPPER = 'ST01-006';
const KILLER = 'ST02-005';
const KOBY = 'ST02-006';

export function effectLessons(): TutorialLesson[] {
  return [
    lesson('main', 'Effet [Activate: Main]', { turn: 'p1', characters: [ROBIN] }, (uid, state) => {
      const leader = uid('p1', LEADER.p1);
      const robin = uid('p1', ROBIN);
      // Une DON!! épuisée à donner.
      state.cards[state.players.p1.zones.cost[0]].rested = true;
      const given = targetStep(
        'Un bandeau d’effet est ouvert. Clique sur Nico Robin, puis sur « Valider » !',
        robin,
        'Nico Robin',
        (s) => s.cards[robin].attachedDon.length > 0,
      );
      return [
        {
          say: (ui) => (ui.menu ? 'Choisis « Effet [Activate: Main]… » dans le menu !' : 'Ton Leader a un effet à activer. Fais un clic droit sur lui !'),
          phoneSay: (ui) => (ui.menu ? 'Choisis « Effet [Activate: Main]… » dans le menu !' : 'Ton Leader a un effet à activer. Reste appuyé sur lui !'),
          target: (ui) =>
            ui.menu ? { css: '.context-menu button[role="menuitem"]:first-of-type, .card-sheet-actions button[role="menuitem"]:first-of-type' } : { card: leader },
          accept: (a) => a.type === 'activateEffect' && a.uid === leader,
        },
        given,
        { say: 'Nico Robin a reçu une DON!! épuisée : +1000. Cet effet est [Once Per Turn] : une fois par tour.' },
      ];
    }),
    lesson('onplay', 'Effet [On Play]', { turn: 'p1', hand: [PISTOL], oppCharacters: [KOBY], don: 4 }, (uid) => {
      const pistol = uid('p1', PISTOL);
      const koby = uid('p2', KOBY);
      return [
        playStep(pistol, 'Un Événement fait son effet puis part à la défausse. Clique sur Gum-Gum Jet Pistol !'),
        targetStep(
          'Le simulateur lit la carte et allume les cibles permises. Clique sur Koby, puis « Valider » !',
          koby,
          'Koby',
          (s) => !s.players.p2.zones.characters.includes(koby),
        ),
        { say: 'K.O. ! Les effets [On Play] des Personnages s’ouvrent de la même façon quand tu les joues.' },
      ];
    }),
    lesson('search', 'Chercher dans le deck', { turn: 'p1', hand: [NAMI], deckTop: [CHOPPER] }, (uid) => {
      const nami = uid('p1', NAMI);
      return [
        playStep(nami, 'Nami regarde les 5 cartes du dessus de ton deck. Joue-la !'),
        {
          say: 'Choisis Tony Tony.Chopper, clique sur « Prendre en main », puis « Valider » pour ranger le reste sous le deck.',
          target: () => ({
            css: [
              `.tutorial:not(:has(.effect-bar .rules-thumb.selected)) .effect-bar .rules-thumb:not(.inactive)[title^="Tony Tony.Chopper"]`,
              `.tutorial:has(.effect-bar .rules-thumb.selected) .effect-bar .drawer-actions .drawer-main`,
              // Plus de Chopper dans la fenêtre : il reste à ranger les autres cartes.
              `.tutorial:not(:has(.effect-bar .rules-thumb[title^="Tony Tony.Chopper"])) .effect-bar .drawer-actions .drawer-main`,
              // Tout est rangé : il ne reste qu'à fermer la fenêtre.
              `.tutorial .effect-bar:not(:has(.search-drawer)) .lobby-lock`,
            ].join(', '),
          }),
          accept: (a) => a.type === 'applyEffect' || a.type === 'finishEffect' || a.type === 'ping',
          done: (s) => s.pending.length === 0,
        },
        { say: 'La carte choisie rejoint ta main (montrée à l’adversaire), le reste passe sous le deck.' },
      ];
    }),
    lesson('opponent', 'Effet adverse', { turn: 'p2', characters: [CHOPPER] }, (uid, state) => {
      const chopper = uid('p1', CHOPPER);
      state.cards[chopper].rested = true;
      // Killer est posé par l'adversaire pendant la leçon.
      const killer = state.players.p2.zones.hand[0];
      state.cards[killer].cardId = KILLER;
      return [
        {
          say: 'C’est au tour de l’adversaire : il joue Killer. Regarde la fenêtre qui s’ouvre…',
          auto: [{ type: 'playCard', player: 'p2', uid: killer }],
        },
        {
          say: 'Tu vois en direct la carte et son effet pendant qu’il choisit. Il vise ton Chopper épuisé !',
          auto: [
            { type: 'applyEffect', player: 'p2', op: { op: 'ko', uids: [chopper] } },
            { type: 'finishEffect', player: 'p2' },
          ],
        },
        { say: 'Chopper est K.O. Garde l’œil sur le journal à droite pour relire ce qui s’est passé.', phoneSay: 'Chopper est K.O. Le bouton « Journal » permet de relire ce qui s’est passé.' },
      ];
    }),
  ];
}
