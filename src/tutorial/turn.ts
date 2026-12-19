// Chapitres « Un tour de jeu » et « Outils en partie ».

import type { GameAction } from '../legacy-op/game/actions';
import { lesson, playStep, type TutorialLesson } from './shared';

const ROBIN = 'ST01-008'; // coût 3, sans effet
const VIVI = 'ST01-009'; // coût 2, sans effet
const SUNNY = 'ST01-017'; // Terrain, coût 2
const KOBY = 'ST02-006';

const endOpponentTurn: GameAction = { type: 'endTurn', player: 'p2' };

export function turnLessons(): TutorialLesson[] {
  return [
    lesson('play', 'Jouer un Personnage', { turn: 'p1', hand: [ROBIN] }, (uid) => {
      const robin = uid('p1', ROBIN);
      return [
        { say: 'En bas, ta main. En dessous du tapis, tes DON!! : elles servent à payer tes cartes. Les cartes jouables brillent.' },
        playStep(robin, 'Nico Robin coûte 3 et tu as 3 DON!! actives. Clique sur elle dans ta main !'),
        { say: 'La voilà sur le terrain ! Tes 3 DON!! sont épuisées. Elle pourra attaquer à partir de ton prochain tour.', target: () => ({ card: robin }) },
      ];
    }),
    lesson('stage', 'Poser un Terrain', { turn: 'p1', hand: [SUNNY] }, (uid) => {
      const sunny = uid('p1', SUNNY);
      return [
        playStep(sunny, 'Les Terrains se jouent pareil. Clique sur le Thousand Sunny dans ta main !'),
        { say: 'Il va tout seul dans la zone Terrain. Un seul Terrain à la fois : un nouveau remplace l’ancien.', target: () => ({ card: sunny }) },
      ];
    }),
    lesson('end', 'Finir son tour', { turn: 'p1', characters: [VIVI] }, () => [
      {
        say: 'Quand tu as fini, clique sur le bouton « Fin du tour » à droite (ou barre d’espace en partie).',
        target: () => ({ css: '.tutorial .end-turn' }),
        accept: (a) => a.type === 'endTurn' && a.player === 'p1',
      },
      { say: 'C’est le tour adverse. Autour du bouton, les arcs montrent la phase en cours…', auto: [endOpponentTurn] },
      {
        say: 'Ton tour revient ! Tout s’est fait tout seul : cartes redressées, une carte piochée et 2 DON!! de plus. Regarde le journal à droite.',
        phoneSay: 'Ton tour revient ! Tout s’est fait tout seul : cartes redressées, une carte piochée et 2 DON!! de plus. Le bouton « Journal » relit tout.',
        target: () => ({ css: '.tutorial .compass' }),
      },
    ]),
  ];
}

export function toolLessons(): TutorialLesson[] {
  return [
    lesson('trash', 'Consulter une défausse', { turn: 'p1', oppTrash: [KOBY] }, () => [
      {
        say: 'Tu peux fouiller les défausses, la tienne comme celle de l’adversaire. Clique sur sa défausse, en haut !',
        target: () => ({ css: '.tutorial .mat.theirs .zone-trash .card' }),
        gesture: 'openTrash',
      },
      { say: 'Toutes les cartes défaussées sont là. Referme la fenêtre avec « Fermer ».', gesture: 'closeTrash' },
      { say: 'Bien joué : connaître la défausse adverse aide à deviner ce qui lui reste.' },
    ]),
    lesson('ping', 'Montrer une carte', { turn: 'p1', oppCharacters: [KOBY] }, (uid) => {
      const koby = uid('p2', KOBY);
      return [
        {
          say: 'Pour désigner une carte adverse, clique simplement dessus. Essaie sur Koby !',
          target: () => ({ card: koby }),
          accept: (a) => a.type === 'ping' && a.uid === koby,
        },
        { say: 'Elle brille chez les deux joueurs, avec un bip. Pratique pour annoncer ta cible sans écrire.' },
      ];
    }),
    lesson('sort', 'Trier sa main', { turn: 'p1', hand: [ROBIN, SUNNY, VIVI] }, () => [
      {
        say: 'Main en désordre ? Clique sur « Trier », sous ton nom à gauche.',
        target: () => ({ css: '.tutorial .sort-hand' }),
        accept: (a) => a.type === 'sortHand',
      },
      { say: 'Triée par coût ! Tu peux aussi glisser les cartes pour les ranger à ta façon.', phoneSay: 'Triée par coût ! En partie, glisse tes cartes pour les ranger. Pour en lire une, reste appuyé dessus.' },
    ]),
    lesson('undo', 'Annuler une action', { turn: 'p1', hand: [VIVI] }, (uid) => {
      const vivi = uid('p1', VIVI);
      return [
        playStep(vivi, 'On va faire une « erreur » : joue Vivi depuis ta main.'),
        {
          say: 'Oups ! Clique sur « Annuler », en haut à droite (Ctrl+Z en partie).',
          phoneSay: 'Oups ! Touche « Annuler », sous le bouton de fin de tour.',
          target: () => ({ css: '.tutorial .undo, .tutorial .phone-undo' }),
          accept: (a) => a.type === 'requestUndo',
        },
        { say: 'Vivi est revenue en main avec tes DON!!. En salle à deux, l’adversaire doit d’abord accepter.' },
      ];
    }),
  ];
}
