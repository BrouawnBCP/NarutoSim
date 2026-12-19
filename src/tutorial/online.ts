// Chapitre « Jouer à deux » : messages rapides, sons et reconnexion.

import type { GameAction } from '../legacy-op/game/actions';
import { lesson, type TutorialLesson } from './shared';

const reply: GameAction = { type: 'chat', player: 'p2', text: '', emote: 'luck', at: 1 };

export function onlineLessons(): TutorialLesson[] {
  return [
    {
      ...lesson('emotes', 'Les messages rapides', { turn: 'p1' }, () => [
        {
          say: 'En salle à deux, un chat s’ouvre à droite. Ses icônes envoient un message en un clic : essaie 👋 !',
          phoneSay: 'En salle à deux, le chat est dans le volet « Journal ». Ses icônes envoient un message en un clic : essaie 👋 !',
          target: () => ({ css: '.tutorial .emote-bar button:first-child' }),
          accept: (a) => a.type === 'chat' && a.emote === 'hello',
        },
        { say: 'Une bulle apparaît près de ton nom. Ton adversaire la voit aussi, et te répond…', auto: [reply] },
        {
          say: 'Tu peux aussi écrire dans le chat. Les emotes t’agacent ? « Réglages » → « Masquer les emotes adverses ».',
          target: () => ({ css: '.tutorial .chat-panel' }),
        },
      ]),
      chat: true,
    },
    lesson('sounds', 'Ne rien manquer', { turn: 'p1' }, () => [
      { say: 'Chaque action a son propre son : tu suis la partie même sans regarder le journal.' },
      { say: 'Un signal retentit quand c’est à toi : début de ton tour, choix demandé par l’adversaire ou demande d’annulation.' },
      { say: 'Et si tu fermes la page par erreur en pleine partie, le navigateur te demande d’abord confirmation.' },
    ]),
    lesson('reconnect', 'Coupure et reconnexion', { turn: 'p1' }, () => [
      { say: 'Connexion perdue en pleine partie ? Pas de panique, la table vous attend.' },
      { say: 'Cet écran s’affiche avec un compte à rebours : l’adversaire a 90 secondes pour revenir.', overlay: 'reconnect' },
      {
        say: 'F5 par erreur ? Reste dans le même onglet : la partie reprend. En classé ou en tournoi, « Quitter » compte comme une défaite.',
        overlay: 'reconnect',
      },
      { say: 'De retour ! La partie continue exactement là où elle s’était arrêtée.' },
    ]),
  ];
}
