# Organisation de NarutoSimu

Un **chantier** = un domaine = une discussion Claude dédiée. Chaque discussion ne modifie que les
fichiers de son chantier. Ce fichier est le point de rendez-vous : chaque chantier y tient son état à jour.

Dossier du projet : `C:\Users\Lucas\Desktop\Claude Project\NarutoSim`
Dossier de recherche (règles, cartes, sources) : https://claude.ai/artifact/JcvzSvfneU5MtwMsruCQCp

## Ordre conseillé

1. Fait : dépôt GitHub public `BrouawnBCP/NarutoSim`, cloné dans `Claude Project\NarutoSim`.
   Chaque chantier commite ses propres fichiers ; l'utilisateur pousse avec « Push origin ».
2. En parallèle tout de suite : **Moteur** (A) et **Design** (B, maquettes d'abord).
3. Dès que le moteur a un bac à sable jouable : **Données & decks** (C) et **Réseau & comptes** (D).
4. Plus tard : **IA** (E), puis **Tutoriel** (F).
5. **Coordination** (la discussion d'origine) : règles, dossier, ce fichier, arbitrages.

## Chantiers

| Chantier | Fichiers dont il est propriétaire | Livrable de la première session |
| --- | --- | --- |
| A. Moteur de règles | `src/game/*`, `src/rules/*`, `scripts/test.mjs` | Bac à sable Naruto : types, actions, reducer sans One Piece, partie jouable à la main avec les decks de démo, tests |
| B. Design & ergonomie | `src/*.css`, `src/assets/*`, `public/icons/*`, `index.html`, rendu visuel de `src/ui/*` (Board, Home, SiteNav, CardPreview…) | Direction artistique validée sur maquettes (accueil, table de jeu, carte), puis feuille de styles et composants visuels |
| C. Données & decks | `data/*`, `src/cards/*`, `src/ui/DeckBuilder.tsx`, `DeckSelect.tsx`, `DeckImport.tsx`, `DeckTest.tsx`, `SharedDeck.tsx` | Chargement de `data/cards.json` à la place d'optcgapi, éditeur de deck (Leader + 50, couleur, 3 exemplaires), decks de démo |
| D. Réseau, comptes, déploiement | `src/net/*`, `supabase/*`, `wrangler.jsonc`, `src/domainLock.ts`, `.env.example` | Nouveau projet Supabase, nouvelle adresse Cloudflare, verrou de domaine, salles en ligne qui marchent avec le nouveau moteur |
| E. IA adverse | `src/ai/*`, `src/ui/AiSetup.tsx` | IA facile qui joue les decks de démo (après A) |
| F. Tutoriel | `src/tutorial/*`, `src/ui/Tutorial*.tsx`, `GuidedTour.tsx`, `Guide*` | Leçons Naruto et nouvelle mascotte originale (après A et B) |

`src/App.tsx` est partagé : chaque chantier n'y touche que les lignes qu'il doit brancher, et le
signale ici. Les éléments One Piece sans équivalent (méta Egman, DON!!, sleeves One Piece, Luffy/Filou)
sont supprimés par le chantier propriétaire du fichier.

## Messages pour ouvrir chaque discussion

Ouvrir une nouvelle discussion dans l'application Claude de bureau, ajouter le dossier
`Claude Project\NarutoSim` (bouton « Add folder »), puis coller le message du chantier.

### A. Moteur de règles

> Chantier A (moteur de règles) du projet NarutoSimu, dossier `Desktop\Claude Project\NarutoSim`.
> Lis d'abord `CLAUDE.md`, `docs/ORGANISATION.md` et `docs/REGLES.md`. `src/` est une copie d'OPSimu
> (One Piece). Ta mission : convertir `src/game/types.ts`, `actions.ts`, `reducer.ts` et `src/rules/`
> au NARUTO CARD GAME, en commençant par un mode bac à sable jouable à la main avec les deux decks de
> démo de `data/cards.json` (zones Leader, Character, Support, Chakra, Apparition, Deck, Trash, Exclusion ;
> Vie en compteur ; Chakra face visible/cachée). Garde l'ossature d'OPSimu (applyAction pur,
> historique, mode assisté plus tard via l'objet RULES). Ajoute des tests dans `scripts/test.mjs`.
> Ne touche pas aux fichiers des autres chantiers ; note tes besoins dans `docs/ORGANISATION.md`.

### B. Design & ergonomie

> Chantier B (design et ergonomie) du projet NarutoSimu, dossier `Desktop\Claude Project\NarutoSim`.
> Lis d'abord `CLAUDE.md` et `docs/ORGANISATION.md`. Je veux une patte graphique propre au simulateur
> Naruto et une ergonomie pensée pour ce jeu, pas une copie d'OPSimu. Commence par me proposer des
> maquettes (accueil, table de jeu avec les zones Naruto, rendu d'une carte en HTML, panneau de
> réponse aux Soutiens) avant d'écrire du code, sans logos, personnages ni illustrations officiels.
> Une fois une direction choisie, applique-la dans `src/*.css` et le rendu visuel de `src/ui/`.
> Points d'ergonomie propres au jeu : voir d'un coup d'œil les Chakra disponibles, les Soutiens posés
> (les siens et le nombre chez l'adversaire), la Vie, les dégâts sur chaque Personnage, et répondre
> vite pendant une attaque adverse.

### C. Données & decks

> Chantier C (données et decks) du projet NarutoSimu, dossier `Desktop\Claude Project\NarutoSim`.
> Lis d'abord `CLAUDE.md`, `docs/ORGANISATION.md` et `docs/REGLES.md`. Remplace la base de cartes
> One Piece (`src/cards/cardData.ts`, optcgapi) par `data/cards.json`, adapte l'éditeur de deck
> (1 Leader, 50 cartes de sa couleur, 3 exemplaires au plus, mode démo à 30) et l'import/export de
> listes. Prévois l'ajout des cartes du set 1 et des decks ST01 à ST03 quand elles seront publiées.

### D. Réseau, comptes, déploiement

> Chantier D (réseau, comptes, déploiement) du projet NarutoSimu, dossier `Desktop\Claude Project\NarutoSim`.
> Lis d'abord `CLAUDE.md` et `docs/ORGANISATION.md`. Guide-moi pour créer un projet Supabase et une
> adresse Cloudflare propres à NarutoSimu (sans toucher à ceux d'OPSimu), adapte `supabase/schema.sql`,
> `wrangler.jsonc`, `src/domainLock.ts` et `src/net/`, puis vérifie qu'une partie à deux en ligne
> fonctionne avec le moteur du chantier A.

### E. IA adverse (après A)

> Chantier E (IA) du projet NarutoSimu, dossier `Desktop\Claude Project\NarutoSim`. Lis `CLAUDE.md`,
> `docs/ORGANISATION.md` et `docs/REGLES.md`. Adapte `src/ai/` au moteur Naruto : d'abord une IA
> facile capable de jouer les decks de démo (poser, attaquer, garder du Chakra pour ses Soutiens).

## État des chantiers

| Chantier | État | Dernière mise à jour |
| --- | --- | --- |
| Coordination | Dossier de recherche, `docs/REGLES.md`, `data/cards.json`, base copiée d'OPSimu, dépôt GitHub | 19/12/2026 |
| A. Moteur | Pas commencé | |
| B. Design | Pas commencé | |
| C. Données | `data/cards.json` prêt, code pas commencé | 19/12/2026 |
| D. Réseau | Pas commencé | |
| E. IA | En attente de A | |
| F. Tutoriel | En attente de A et B | |

## Demandes entre chantiers

_(Chaque chantier note ici ce qu'il attend d'un autre : « [A → B] besoin d'une classe pour une carte
épuisée », etc. Le chantier visé raye la ligne quand c'est fait.)_
