// Chapitre « Combats » : attaquer, K.O., bloquer, contrer, [Trigger].

import { LEADER, lesson, type Target, type TutorialLesson, type TutorialStep } from './shared';

const CHOPPER = 'ST01-006'; // [Blocker] 1000
const ROBIN = 'ST01-008'; // 5000, sans effet
const FRANKY = 'ST01-010'; // 6000, sans effet
const BROOK = 'ST01-011'; // Contre +2000
const PISTOL = 'ST01-015'; // [Trigger] : K.O. d'un Personnage de 6000 ou moins
const KOBY = 'ST02-006'; // 6000, sans effet

/** Attaque à jouer en trois clics : l'attaquant, la cible, puis la confirmation. */
const attackStep = (attacker: string, target: string, first: string, second: string): TutorialStep => ({
  say: (ui) => (ui.attackTo ? 'C’est la bonne cible ? Confirme avec le bouton « Attaquer » !' : ui.attackFrom ? second : first),
  target: (ui) => (ui.attackTo ? { css: '.tutorial .modal-actions .lobby-lock' } : { card: ui.attackFrom ? target : attacker }),
  accept: (a) => a.type === 'declareAttack' && a.attacker === attacker && a.target === target,
});

/** Attaque de l'adversaire, jouée toute seule. */
const enemyAttack = (attacker: string, target: string, say: string): TutorialStep => ({
  say,
  auto: [{ type: 'declareAttack', player: 'p2', attacker, target }],
});

/** Bouton « Résoudre » du bandeau de combat. */
const resolveStep = (say: string): TutorialStep => ({
  say,
  target: () => ({ css: '.battle-resolve' }),
  accept: (a) => a.type === 'endCounters',
});

const opponentResolves = (say: string): TutorialStep => ({ say, auto: [{ type: 'endCounters', player: 'p2' }] });

export function combatLessons(): TutorialLesson[] {
  return [
    lesson('leader', 'Attaquer le Leader', { turn: 'p1', characters: [ROBIN] }, (uid, state) => {
      const robin = uid('p1', ROBIN);
      const foe = uid('p2', LEADER.p2);
      const don = state.players.p1.zones.cost[2];
      return [
        { say: 'Salut, moi c’est Filou ! C’est ton tour : on va cogner leur Leader avec Nico Robin. Suis ce qui brille !', target: () => ({ card: robin }) },
        {
          say: (ui) =>
            ui.selectedDon
              ? 'Maintenant clique sur Nico Robin pour la lui donner !'
              : 'D’abord un petit coup de boost ! Clique sur une DON!! en bas du tapis. (Tu peux aussi la glisser.)',
          phoneSay: (ui) => (ui.selectedDon ? 'Maintenant clique sur Nico Robin pour la lui donner !' : 'D’abord un petit coup de boost ! Touche une DON!! en bas du tapis. (Tu peux aussi la glisser.)'),
          target: (ui) => ({ card: ui.selectedDon ? robin : don }),
          accept: (a) => a.type === 'attachDon' && a.targetUid === robin,
        },
        attackStep(robin, foe, 'Elle est passée à 6000 ! Pour attaquer, clique sur Nico Robin.', 'La cible maintenant : clique sur le Leader adverse !'),
        opponentResolves('L’adversaire ne bloque pas et ne contre pas…'),
        { say: '6000 contre 5000 : touché ! À puissance égale ou plus, ton attaque passe. Il prend une carte Vie en main.' },
      ];
    }),
    lesson('ko', 'Mettre K.O. un Personnage', { turn: 'p1', characters: [FRANKY], oppCharacters: [KOBY], oppRested: [KOBY] }, (uid) => {
      const franky = uid('p1', FRANKY);
      const koby = uid('p2', KOBY);
      return [
        { say: 'Tu peux aussi attaquer un Personnage, mais seulement s’il est épuisé (couché). Comme Koby, là !', target: () => ({ card: koby }) },
        attackStep(franky, koby, 'Clique sur Franky pour attaquer !', 'Et maintenant clique sur Koby !'),
        opponentResolves('Voyons comment il se défend…'),
        { say: 'K.O. ! 6000 contre 6000 : l’égalité suffit à l’attaquant. Koby file à la défausse.' },
      ];
    }),
    lesson('blocker', 'Bloquer', { turn: 'p2', characters: [CHOPPER], oppCharacters: [KOBY] }, (uid) => {
      const chopper = uid('p1', CHOPPER);
      const koby = uid('p2', KOBY);
      const me = uid('p1', LEADER.p1);
      return [
        enemyAttack(koby, me, 'Attention, c’est le tour adverse : Koby fonce sur ton Leader !'),
        {
          say: 'Chopper a [Blocker] : il peut prendre le coup à ta place. Clique sur lui !',
          target: () => ({ card: chopper }),
          accept: (a) => a.type === 'block' && a.blocker === chopper,
        },
        resolveStep('Chopper encaisse. On n’ajoute pas de Contre : clique sur « Résoudre » !'),
        { say: 'Chopper est K.O., mais tu n’as perdu aucune Vie. Un Bloqueur, ça sauve la mise !' },
      ];
    }),
    lesson('counter', 'Contrer', { turn: 'p2', oppCharacters: [KOBY], hand: [BROOK] }, (uid) => {
      const koby = uid('p2', KOBY);
      const me = uid('p1', LEADER.p1);
      const brook = uid('p1', BROOK);
      return [
        enemyAttack(koby, me, 'Koby t’attaque : 6000 contre les 5000 de ton Leader. Ça sent le roussi…'),
        // Deux clics : choisir la carte, puis confirmer (c'est la confirmation qui finit l'étape).
        {
          say: (ui) =>
            ui.picked.length
              ? 'Bien visé ! Confirme avec le bouton « Contrer +2000 » !'
              : 'Ici, on passe à la phase de Contre du combat. Clique sur Brook dans ta main pour contrer !',
          target: (ui) => (ui.picked.length ? { css: '.battle-confirm' } : ({ card: brook } as Target)),
          accept: (a) => a.type === 'counterCard' && a.uid === brook,
        },
        resolveStep('Ton Leader monte à 7000 ! Clique sur « Résoudre » pour terminer le combat.'),
        { say: 'Attaque repoussée ! La carte jouée en Contre part à la défausse, mais ta Vie est intacte.' },
      ];
    }),
    lesson('trigger', 'Le [Trigger]', { turn: 'p2', oppCharacters: [KOBY], topLife: PISTOL }, (uid) => {
      const koby = uid('p2', KOBY);
      const me = uid('p1', LEADER.p1);
      return [
        enemyAttack(koby, me, 'Koby attaque encore ! Cette fois on le laisse passer… j’ai un plan.'),
        resolveStep('Ne contre pas : clique sur « Résoudre » et encaisse le coup !'),
        {
          say: 'Ta carte Vie a un [Trigger] ! Clique sur « Activer le Trigger » !',
          target: () => ({ css: '.tutorial .modal-actions .lobby-lock' }),
          accept: (a) => a.type === 'resolveTrigger' && a.activate,
        },
        {
          say: 'Gum-Gum Jet Pistol, feu ! Clique sur Koby, puis sur « Valider » pour le mettre K.O.',
          // Un seul élément à la fois : Koby, puis « Valider », puis « Terminer l’effet » s’il reste ouvert.
          target: () => {
            const alive = `.tutorial:has(.zone-characters [data-uid="${koby}"])`;
            return {
              css: [
                `${alive}:not(:has([data-target='picked'])) [data-uid="${koby}"] > .card`,
                `${alive}:has([data-target='picked']) .effect-bar button:not([class])`,
                `.tutorial:not(:has(.zone-characters [data-uid="${koby}"])) .effect-bar .lobby-lock`,
              ].join(', '),
            };
          },
          accept: (a, s) =>
            (a.type === 'applyEffect' && a.op.op === 'ko' && a.op.uids.includes(koby)) ||
            // L'effet ne se termine qu'une fois Koby K.O.
            (a.type === 'finishEffect' && !s.players.p2.zones.characters.includes(koby)) ||
            a.type === 'ping',
          done: (s) => s.pending.length === 0,
        },
        { say: 'Yo-ho ! Tu as perdu une Vie, mais Koby est K.O. Les combats n’ont plus de secret pour toi !' },
      ];
    }),
  ];
}
