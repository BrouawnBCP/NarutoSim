// Sommaire du tutoriel, dans l'ordre conseillé.

import { combatLessons } from './combat';
import { effectLessons } from './effects';
import { onlineLessons } from './online';
import { pregameLessons } from './pregame';
import type { TutorialLesson } from './shared';
import { toolLessons, turnLessons } from './turn';

export type Chapter = { id: string; title: string; summary: string } & (
  | { kind: 'board'; lessons: () => TutorialLesson[] }
  | { kind: 'tour'; tour: TourId }
);

export type TourId = 'home' | 'decks' | 'decktest' | 'friends' | 'tournaments' | 'replay';

export const CHAPTERS: Chapter[] = [
  { id: 'home', title: 'Démarrer', summary: 'Pseudo, salles, solo, classé et compte.', kind: 'tour', tour: 'home' },
  { id: 'pregame', title: 'Avant la partie', summary: 'Dés, premier joueur et mulligan.', kind: 'board', lessons: pregameLessons },
  { id: 'turn', title: 'Un tour de jeu', summary: 'Jouer ses cartes et finir son tour.', kind: 'board', lessons: turnLessons },
  { id: 'combat', title: 'Les combats', summary: 'Attaque, K.O., Bloqueur, Contre et Trigger.', kind: 'board', lessons: combatLessons },
  { id: 'effects', title: 'Les effets', summary: 'Activation, ciblage, recherche et effets adverses.', kind: 'board', lessons: effectLessons },
  { id: 'tools', title: 'Outils en partie', summary: 'Défausse, signaler une carte, tri et annulation.', kind: 'board', lessons: toolLessons },
  { id: 'online', title: 'Jouer à deux', summary: 'Emotes, sons et reconnexion.', kind: 'board', lessons: onlineLessons },
  { id: 'friends', title: 'Les amis', summary: 'Code ami, présence et invitations.', kind: 'tour', tour: 'friends' },
  { id: 'decks', title: 'Éditeur de decks', summary: 'Recherche, construction et vérification.', kind: 'tour', tour: 'decks' },
  { id: 'decktest', title: 'Tester et partager', summary: 'Main test, probabilités et lien de partage.', kind: 'tour', tour: 'decktest' },
  { id: 'tournaments', title: 'Les tournois', summary: 'Inscription, rondes et classement.', kind: 'tour', tour: 'tournaments' },
  { id: 'after', title: 'Après la partie', summary: 'Replays, statistiques et classement.', kind: 'tour', tour: 'replay' },
];
