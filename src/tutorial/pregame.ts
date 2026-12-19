// Chapitre « Avant la partie » : lancer de dés, premier joueur, mulligan (vrais écrans).

import { applyAction, createInitialState } from '../legacy-op/game/reducer';
import type { GameState } from '../legacy-op/game/types';
import { FILLER, LEADER, type TutorialLesson } from './shared';

const DECK = ['ST01-006', 'ST01-008', 'ST01-009', 'ST01-010', 'ST01-011', 'ST01-015', 'ST01-017'];

function lobby(): GameState {
  let state = createInitialState({ p1: 'Toi', p2: 'Adversaire' });
  state.settings = { ...state.settings, assisted: true };
  for (const player of ['p1', 'p2'] as const) {
    const deck = Array.from({ length: 50 }, (_, i) => (player === 'p1' ? DECK[i % DECK.length] : FILLER.p2));
    state = applyAction(state, {
      type: 'lockDeck',
      player,
      locked: { name: 'Deck de démarrage', leader: LEADER[player], deck, seed: 11, lifeCount: 5, handSize: 5 },
    });
  }
  return applyAction(state, { type: 'rollDice', p1: 6, p2: 2 });
}

export function pregameLessons(): TutorialLesson[] {
  return [
    {
      id: 'start',
      title: 'Dés et main de départ',
      start: lobby(),
      steps: [
        {
          say: 'Les deux decks sont verrouillés, les dés roulent. Si tu gagnes, clique sur « Je commence » !',
          target: () => ({ css: '.duel .vs-choice .lobby-lock' }),
          accept: (a) => a.type === 'chooseFirst' && a.first === 'p1',
        },
        {
          say: 'Voici ta main de départ. Un seul mulligan possible : essaie, clique sur « Mulligan » !',
          target: () => ({ css: '.mulligan .vs-second' }),
          accept: (a) => a.type === 'mulligan' && a.redraw,
        },
        {
          say: '5 nouvelles cartes ! Quand les deux joueurs ont décidé, clique sur « À la table ! ».',
          auto: [{ type: 'mulligan', player: 'p2', redraw: false, seed: 3 }],
          target: () => ({ css: '.mulligan .lobby-lock' }),
          gesture: 'table',
        },
        { say: 'Les Vies sont posées et la partie commence. En salle, tu choisis ton deck juste avant les dés.' },
      ],
    },
  ];
}
