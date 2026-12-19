// Visites guidées des écrans hors partie (voir ui/GuidedTour.tsx).

export interface TourStep {
  say: string;
  /** Élément mis en évidence. */
  selector?: string;
  /** L'étape avance quand le joueur clique dessus (sinon : « Suite »). */
  click?: boolean;
  /** Sur téléphone, quand la disposition ou le geste diffère. */
  phone?: { say?: string; selector?: string };
}

export const HOME_TOUR: TourStep[] = [
  { say: 'Bienvenue à bord ! Je te fais visiter l’accueil. Pendant la visite, seul ce qui brille réagit.' },
  { say: 'D’abord ton pseudo : sans lui, impossible de jouer.', selector: '.home-pseudo' },
  { say: '« Créer une salle » te donne un code à envoyer à ton adversaire.', selector: '.home-host' },
  { say: 'Il t’a envoyé un code ? Tape-le ici puis « Rejoindre ».', selector: '.home-join' },
  { say: '« Solo » ouvre un bac à sable pour t’entraîner seul avec la liste de ton choix.', selector: '.home-bar > button:last-child' },
  { say: 'La « Partie classée » cherche un joueur de ton niveau. Il faut un compte.', selector: '.home-ranked' },
  { say: 'En haut : tes decks, le classement, les tournois, et ton compte (qui ajoute amis, replays et statistiques).', selector: '.home .site-nav nav' },
  { say: 'Enfin, le son se règle ici. Bonne traversée !', selector: '.home-sound' },
];

export const DECK_TOUR: TourStep[] = [
  { say: 'Voici l’éditeur de decks. On regarde, on essaie : rien n’est enregistré pendant la visite.' },
  { say: 'À droite, la recherche. Les boutons de couleur filtrent les cartes.', selector: '.ed-colors' },
  { say: 'Clique sur la première carte des résultats pour l’ajouter !', selector: '.ed-results .ed-result:first-child', click: true },
  {
    say: 'Elle arrive dans ton deck, au centre. Le Leader a sa place à part, à gauche.',
    selector: '.ed-deck-body',
    phone: { say: 'Elle arrive dans ton deck. Le Leader a sa place à part, à gauche.' },
  },
  { say: 'Le compteur doit atteindre 50 cartes, Leader non compris.', selector: '.ed-total', phone: { selector: '.ed-count' } },
  { say: 'Ici : types, courbe de coût et vérification des règles du deck.', selector: '.ed-analysis' },
  {
    say: 'À gauche, tes decks : enregistrer, importer ou exporter une liste.',
    selector: '.ed-side',
    phone: { say: 'En haut, tes decks : enregistrer, importer ou exporter une liste.' },
  },
  {
    say: 'Dans les résultats : clic pour ajouter, clic droit pour retirer ou changer d’illustration.',
    selector: '.ed-results',
    phone: { say: 'Dans les résultats : touche pour ajouter, reste appuyé pour retirer ou changer d’illustration.' },
  },
];

const TEST_ACTION = '.decktest-actions .builder-save';

export const DECK_TEST_TOUR: TourStep[] = [
  { say: 'Un deck prêt à jouer ? Mettons-le à l’épreuve avec un exemple de 50 cartes.' },
  { say: 'Clique sur « Main test » !', selector: '.ed-tools button:nth-child(1)', click: true, phone: { selector: '.ed-test' } },
  { say: 'Voici une main de départ tirée au hasard. « Mulligan » la remplace, une seule fois.', selector: '.decktest-hand' },
  { say: 'Clique sur « Garder » !', selector: TEST_ACTION, click: true },
  { say: 'Clique sur « Tour suivant » pour piocher.', selector: TEST_ACTION, click: true },
  { say: 'Ici : le tour, tes DON!!, les cartes vues et les Vies posées.', selector: '.decktest-status' },
  { say: '« Je commence » ou « Je joue second » : les pioches changent.', selector: '.decktest [role="group"]' },
  { say: 'Clique maintenant sur l’onglet « Probabilités ».', selector: '.decktest [role="tablist"] button:nth-child(2)', click: true },
  { say: 'Choisis une carte que tu veux voir arriver : clique sur la première.', selector: '.decktest-picks button:first-child', click: true },
  { say: '« Ta sélection » : tes chances au départ, aux tours 1 et 2, puis selon les Vies prises. En dessous : Contre, Blocker, coûts…', selector: '.decktest-table' },
  { say: 'Tu peux exiger plusieurs cartes, ou compter le mulligan.', selector: '.decktest-options' },
  { say: 'Referme la fenêtre avec ✕.', selector: '.decktest header > button', click: true },
  {
    say: '« Partager » copie un lien vers ton deck. Ton ami l’ouvre sans compte, puis l’enregistre ou copie la liste.',
    selector: '.ed-tools button:nth-child(2)',
    phone: { say: '« Gérer », puis « Copier le lien de partage » : ton ami ouvre ton deck sans compte, puis l’enregistre ou copie la liste.', selector: '.ed-manage' },
  },
];

const FRIEND_LIST = '.friends-dialog ul:nth-of-type(2)';

export const FRIENDS_TOUR: TourStep[] = [
  { say: 'Avec un compte, tu as une liste d’amis. Une pastille signale les demandes reçues : clique sur « Amis » !', selector: '.home .site-nav button:has(.friends-badge)', click: true },
  { say: 'Voici ton code ami. Copie-le et envoie-le à qui tu veux.', selector: '.friends-code' },
  { say: 'Pour ajouter quelqu’un, tape son code ici puis « Ajouter ».', selector: '.friends-add' },
  { say: 'Les demandes reçues attendent ta réponse : « Accepter » ou « Refuser ».', selector: '.friends-dialog ul:nth-of-type(1)' },
  { say: 'Vert : en ligne. Doré : en partie. Gris : hors ligne.', selector: FRIEND_LIST },
  { say: 'Nami est libre : clique sur « Inviter » ! Ta salle est créée toute seule, sans code à recopier.', selector: `${FRIEND_LIST} li:first-child button:not(.link)`, click: true },
  { say: 'Ton ami reçoit cette carte (ici avec le pseudo « Luffy » à la place du tien) : « Rejoindre » et vous êtes à la même table.', selector: '.invite-card' },
];

export const TOURNAMENT_TOUR: TourStep[] = [
  { say: 'Les tournois se jouent avec un compte. Voici quelques exemples : rien n’est envoyé pendant la visite.' },
  { say: 'Choisis d’abord le deck que tu veux inscrire.', selector: '.tour-deck' },
  { say: 'On t’a donné un code de tournoi ? Tape-le ici pour t’inscrire.', selector: '.tour-panel form:nth-of-type(1)' },
  { say: 'Ou organise le tien : élimination directe ou rondes suisses, privé sur code ou public, de 4 à 32 joueurs.', selector: '.tour-panel form:nth-of-type(2)' },
  { say: 'Clique sur « Voir » pour suivre la « Coupe du dimanche ».', selector: '.tour-list li:first-child button', click: true },
  { say: 'Ton match de la ronde : « Je suis prêt ». Dès que vous l’êtes tous les deux, la table s’ouvre avec le deck inscrit, verrouillé.', selector: '.tour-mine' },
  { say: 'Les rondes et leurs résultats. En cas de litige ou d’absence, l’organisateur tranche.', selector: '.tour-rounds' },
  { say: 'Le classement : victoires, puis « Adv. », la force de tes adversaires.', selector: '.ladder-table' },
  { say: 'Un empêchement ? Tu peux abandonner. Les matchs de tournoi ne changent pas ton Elo.', selector: '.tour-actions' },
];

export const REPLAY_TOUR: TourStep[] = [
  { say: 'Avec un compte, tes parties à deux sont gardées dans « Mes replays ». En voici un exemple.' },
  { say: 'Clique sur ▶ pour lancer la lecture !', selector: '.replay-play', click: true },
  { say: 'La barre permet d’aller à n’importe quel moment de la partie.', selector: '.replay-controls input[type="range"]' },
  { say: 'Tu peux régler la vitesse, changer de côté ou cacher les mains.', selector: '.replay-options' },
  { say: 'Dans la liste, « Partager » crée un lien visible sans compte.' },
  { say: '« Statistiques » résume tes résultats par deck, et « Classement » montre l’Elo des parties classées.' },
];
