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
| E. IA adverse | `src/ai/*` (dont l'écran `src/ai/Dojo.tsx`), `scripts/test-ia.mjs` | IA facile qui joue les decks de démo (après A) |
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
| A. Moteur | Moteur Naruto dans `src/game` (types, actions, reducer, catalog, history, **queries, ops, effects, combat**) et `src/rules` (`RULES`, `checkAction`). Bac à sable complet, avant-partie dés + mulligan. **Mode assisté (20/12)** : tour automatique (Refresh, Draw selon `RULES`, phase principale ; « Fin » enchaîne le tour suivant), apparition normale et **EX** (`summonEx`, [Summon Requirements] vérifiées), **combat** (`declareAttack` → [When Attacking] → fenêtre de riposte `state.window` → dégâts DMG/POW, K.O.), **chaîne de Soutiens LIFO** (`activateSupport`, `passResponse`, moments yourMain / opponentAttack / supportActivated / quick, coût payé), **[Activate: Main]** et **[Once Per Turn]** (`activateAbility`), choix demandés par les effets (`state.pending`, `chooseCards`). Textes des cartes analysés formule par formule (`game/effects.ts`, inventaire dans `docs/REGLES.md` §8) : **les 22 cartes des decks de démo (versions Jump Festa 2027) sont entièrement automatisées**, une formule inconnue est signalée « à appliquer à la main ». 38 tests (`npm test`). **Règles de la démo Jump Festa 2027 (narukama.jp, 20/12)** : 4 exemplaires, mulligan pour les deux joueurs, +2 Vies au second joueur (`secondPlayerLifeBonus`), défaite dès que le deck tombe à 0 (`deckOut: 'emptyDeck'`, remplace `deckOutLoses`). Libre et Duel en mode assisté par défaut, interrupteur dans le menu de la partie, refus affichés. Combat, riposte, chaîne, choix, [Activate: Main] et EX branchés dans `Table.tsx` (testé en Libre et en Duel à deux onglets le 20/12 : attaque → « Riposte ! » chez le défenseur seulement, l'attaquant voit « En attente… » ; Suigetsu activé → « Réponse ? » chez l'attaquant (Choji Quick proposé) → choix de la carte du dessus chez le défenseur seulement → dégâts, Vie identique des deux côtés) | 20/12/2026 |
| B. Design | **Interface Crépuscule intégrée** (19/12). Maquettes : https://claude.ai/artifact/TU95SPnkdchoAoTwhwhADp et `docs/maquettes/`. Code : `src/ui/crepuscule/` (`Scene` 1280×720 mise à l'échelle + bandes de fond, `Accueil` + écrans « bientôt », `Table`, `cartes.ts`, `CrepusculeApp`, `NarutoApp` = alias monté par `main.tsx`) et `src/crepuscule.css` ; police unique Potta One (`@fontsource/potta-one`) ; icônes originales `public/icons/`. Seul **Libre** lance une partie (demo-naruto contre demo-sasuke, nouveau moteur, Annuler + Ctrl+Z) : avant-partie (dés, premier joueur, mulligan), glisser-déposer entre zones (sur une carte adverse = attaque), clic = détail, double-clic = incliner (Chakra / Soutiens : retourner ; deck : piocher), clic droit = menus (dégâts ±, POW ±, Vie ±, Recovery, vers main / défausse / exclusion / deck), Piocher / Mélanger, pastilles de phase cliquables, visionneuse deck / défausse / exclusion, panneau « Riposte ! ». Vérifié sur une copie : tsc 0 erreur, `npm test` 19/19, build, captures. ⚠ **Deux sessions B ont tourné en même temps** : la seconde a écrasé `Accueil.tsx`, `Scene.tsx`, `Table.tsx` et `crepuscule.css` de la première (non commités) ; `Cartes.tsx` de la première reste dans le dossier, inutilisé. Textes des cartes en anglais, tels que dans les données (pas de traduction inventée). **Session du 19/12 (suite)** : animations (`ui/crepuscule/animations.ts` : glissement FLIP entre zones, pioche deck → main, départ vers deck / défausse, retournement 3D Chakra et cartes, inclinaison progressive, coupées si `prefers-reduced-motion`) ; images locales facultatives `public/cartes/<id>.png|jpg|webp`, `chakra.png`, `dos.png` (`images.ts`, `Visuels.tsx`, plugin `virtual:cartes-locales` dans `vite.config.ts`, dossier ignoré par git) ; mulligan affiché en cartes. Images pour tous les joueurs : stockage en ligne hors dépôt (`VITE_CARTES_URL` dans Cloudflare, `index.json` produit par `npm run cartes:index`). 24 images en ligne sur `narutosimu-cartes.opsimu.workers.dev` (ExBurst + lorenzone, vérifiées). **Session du 20/12** : table refaite en 3 lignes par joueur (Chakra au bord, Soutiens, Personnages près du centre ; Personnages et Soutiens 74×104, Chakra 40×56 ; Leader/Deck à hauteur des Soutiens, Apparition/Défausse à hauteur des Chakra ; Vie en pastille entre les Personnages) ; ta main en bas au centre comme OPSimu, sans jamais cacher les Chakra ; aperçu de carte au survol (fiche texte, effets mis en forme, option « grande carte » dans le menu de la partie) ; parchemin d'invocation (`Parchemin` dans `Visuels.tsx`) pour la fiche, les dés/mulligan et la visionneuse de pile (menu du clic droit et « Riposte ! » restent sombres) ; cases vides à cadre net + kanji (人 援 気) ; vrai glisser-déposer (la carte quitte sa place, retour animé si lâchée hors zone) ; scène en `overflow: clip`. Maquettes : `docs/maquettes/crepuscule-parchemin.html`, `crepuscule-cases.html`. Reste : vérifier « Riposte ! » en situation, mobile (appui long, paysage), écrans des autres modes. **Accueil animé (20/12)** : le grand mot flotte (zoom/dézoom léger en boucle, `crep-flotte`) et surgit à chaque changement (`crep-surgit`) ; « clac » de claquoirs en bois synthétisé au changement de mode, double « clac-clac » pour valider (`ui/crepuscule/sons.ts` joue `src/assets/sons/clac.wav` fourni par l'utilisateur, clac synthétisé en secours) ; molette = mode précédent / suivant ; flèches ↑ ↓ redessinées (pointe crème lumineuse), écartées et posées au-dessus du grand mot (son contour masquait la moitié de la flèche du haut). **Boutons et panneaux « Rouleau et ofuda » (20/12)** : audit « AI slop » (boutons à bord blanc arrondis, dégradés orange en pilule, panneaux sombres plats à halo et titre en dégradé, rayons 2 à 14 px), maquette de 3 directions `docs/maquettes/boutons-directions.html`, direction C choisie par l'utilisateur. Classes dans `crepuscule.css` : `crep-bouton-principal` (bande vermillon tenue par deux mini-rouleaux dorés qui s'écartent au survol, variante `petit`), `crep-bouton-ofuda` (talisman crème sur fond sombre), `crep-bouton-papier` (double filet vermillon sur papier), `crep-panneau` + `-titre` / `-note` / `-texte` (Riposte, Réponse, Choisis, En attente en parchemin roulé), `crep-option` + `crep-cout` (sceau de coût), `crep-phase-pastille`, `crep-barre`, `crep-etiquette` (journal, bandeau Duel), `crep-alerte` (bulle ⚠), `crep-choix-deck`, `crep-champ` ; angles 1-2 px, `:focus-visible` partout. Appliquées à `Table.tsx`, `ChoixDeck.tsx`, `Duel.tsx` (rendu seulement, plus de `bouton()` en ligne). Menu du clic droit resté sombre (angles 3 px). Vérifié en partie : Riposte (attaque sur le Leader, 2 Soutiens posés) et Choisis ([Activate: Main] du Leader Sasuke, sélection puis Valider). Mobile non vérifié (pas prioritaire pour l'utilisateur) | 20/12/2026 |
| C. Données | `data/cards.json` prêt, code pas commencé | 19/12/2026 |
| D. Réseau | **En ligne : https://narutosimu.opsimu.workers.dev** (Cloudflare Workers, projet `narutosimu` relié à `BrouawnBCP/NarutoSim`, branche `main` : build `npm run build`, déploiement `npx wrangler deploy`, reconstruit à chaque push ; aperçus des branches activés). Variable de build `VITE_CARTES_URL=https://narutosimu-cartes.opsimu.workers.dev`. `src/domainLock.ts` n'autorise plus que `narutosimu.opsimu.workers.dev` (et ses aperçus `<version>-narutosimu…`) + localhost ; le projet `opsimu` n'a pas été touché. Pas de Supabase pour l'instant (plan gratuit déjà à 2 projets). **Duel en ligne (20/12)** : `src/net/Duel.tsx` (écran créer / rejoindre une salle, lien `?salle=CODE`, hôte qui fait foi : l'invité envoie ses gestes, l'hôte applique le moteur et renvoie l'état ; « Annuler » = demande acceptée ou refusée par l'adversaire ; coupure : 90 s pour revenir ; F5 : partie et jeton gardés dans l'onglet, reprise automatique). `room.ts` et `reconnect.ts` rendus génériques (messages Naruto ou anciens messages One Piece), préfixe de salle `narutosimu-`. **Choix du deck** (20/12) : chaque joueur choisit le sien avant de créer ou rejoindre (decks de démo de `data/cards.json`, miroir permis, dernier choix retenu sur l'ordinateur ; même choix en Libre, voir [D → B]) ; l'invité l'annonce à l'hôte, qui crée alors la partie. Testé à deux onglets : dés, choix du premier joueur, mulligan caché, pioche, annulation, F5 de l'invité puis de l'hôte. **Comptes, parties classiques et classées (20/12)** : hébergés sur Cloudflare (choix de l'utilisateur, gratuit) : `worker/index.ts` (Worker du site : fichiers + API `/api/*`, `wrangler.jsonc` `main` + `run_worker_first`), base **D1 `narutosimu`** (id `afe268c1-…` dans `wrangler.jsonc`, schéma `migrations/0001_comptes.sql` appliqué en ligne par la console D1, avec la ligne `d1_migrations` ; migration suivante : `npx wrangler d1 migrations apply narutosimu --remote` après `npx wrangler login`). Comptes pseudo + mot de passe (PBKDF2-SHA256 100 000 tours, cookie HttpOnly `ns_session` de 30 jours dont seule l'empreinte SHA-256 est en base, contrôle d'Origin, freinage 10 échecs / 15 min par pseudo et par adresse ; pas d'e-mail ni de mot de passe oublié). Client `src/net/api.ts` (`useCompte`), écran `src/net/EcranCompte.tsx` (mode **Profil** : connexion / inscription, cote, rang, 30 dernières parties, classement top 100). Duel : **Partie rapide** (file sans cote) et mode **Classé** (file par cote, écart 100 + 50 par 5 s d'attente, tout le monde après 60 s) ; le serveur impose le code de salle et l'hôte (celui qui attendait), l'invité réessaie la connexion 15 fois ; invitation par lien enregistrée si les deux ont un compte. **Résultat validé des deux côtés** : chacun annonce le gagnant (fin de partie `gameOver`, abandon = Échap confirmé, départ ou non-retour de l'adversaire) ; concordants → compté, contraires → « contestée » sans effet, un seul rapport → compté après 5 min ; parties jamais conclues abandonnées après 6 h. Elo K=32, départ 1000, plancher 100. Dév : `npx wrangler dev --port 8787` (base locale `npx wrangler d1 migrations apply narutosimu --local`) + Vite (proxy `/api`). Testé en local à deux onglets (deux comptes) : inscription, connexion, partie rapide, classée, abandon → −16 / +16 des deux côtés, classement ; API testée par script (doublon, mauvais mot de passe, contestation, CSRF). **Pas encore testé en ligne** (après « Push origin »). Reste : panneau « Riposte ! » vu seulement par l'attaquant, decks construits (après C), mot de passe oublié (il faudrait un service d'e-mail), sanction des abandons avant le début d'une partie classée | 20/12/2026 |
| E. IA | **Dojo jouable (20/12)** : `src/ai/ia.ts` = IA du mode assisté, n'envoie que des actions acceptées par `checkAction` (avant-partie : choix du premier joueur, mulligan si moins de 2 Personnages normaux ; tour : apparitions normales et EX avec sacrifices, Soutiens posés ou activés avec cibles, [Activate: Main], attaques, [Recovery], fin de tour ; tour adverse : riposte et réponses dans la chaîne pendant `state.window`, choix de `state.pending`). Méthode : chaque coup légal est essayé sur une copie (`applyAction`), l'adversaire étant supposé ne pas répondre, puis la position est jugée (`evaluer` : Vie, Personnages, main, Soutiens cachés, Chakra, attaques encore possibles). **Plus de triche (20/12)** : tous les niveaux essaient leurs coups dans des « mondes possibles » (`monde` : ordre de son deck et cartes cachées adverses — main, Soutiens face cachée, deck — redistribués au hasard ; les cartes d'un choix en attente, vues par l'IA, restent en place). Niveaux **Facile** (jugement brouillé, finit parfois tôt, riposte une fois sur deux) **Normal** (meilleur coup immédiat ; bat Facile 6/6 dans les tests) et **Difficile** (ajouté le 20/12 : prolonge chaque geste par la suite de son tour, jusqu'à 3 gestes ; craint le tour adverse : Personnages inclinés à portée de la plus forte POW adverse, Vie en danger face au DMG total adverse ; garde Chakra et Soutiens de riposte en réserve ; bat Normal 10/12 ; 3 ms par geste en moyenne, 49 ms au pire). **Difficile renforcé (20/12)** : prévision du tour sur 5 gestes ; modèle des cartes cachées adverses tiré de sa liste de deck (publique) moins ce qui est visible, familles reconnues sur le texte analysé (`K.O. all`, K.O. de Personnages inclinés, K.O. d'un non-EX, interruption, renvoi) : risque de chaque attaque selon ses Soutiens cachés et ses Chakra, perte attendue face à un « K.O. all » probable au tour adverse ; poids regroupés dans `Profil` (`PROFIL_BASE`, `PROFIL_DIFFICILE`) et réglés par auto-jeu avec `node scripts/regler-ia.mjs [essais] [parties]` (escalade : quelques poids changés au hasard, gardés si 58 % de victoires ou plus ; à relancer quand des cartes changent). Difficile gagne 53/60 contre Normal (44/60 avant réglage), 8 ms par geste en moyenne, 135 ms au pire. Indicateur « L'IA réfléchit / pense à riposter / choisit » (trois points animés, coupés si mouvement réduit) au-dessus de sa main pendant qu'elle agit. `src/ai/Dojo.tsx` : choix des decks (`ChoixDeck`) et du niveau, table Crépuscule en mode `enLigne` (tu es p1 en bas, l'IA p2 en haut, sa main cachée), un geste de l'IA toutes les 0,7 à 1,1 s, « Annuler » défait aussi les gestes de l'IA qui ont suivi ton dernier geste, parchemin Victoire / Défaite, partie reprise depuis l'écran du Dojo. Tests : `npm run test:ia` (`scripts/test-ia.mjs`, 32 parties IA contre IA jusqu'au bout sans refus ni blocage, tous les types de gestes utilisés). Vérifié dans le navigateur : choix, dés, mulligan, premier tour de l'IA. **Pistes ajoutées (20/12)** : annulation probable de ses Soutiens par l'adversaire (famille `annulation`, suites avec et sans annulation pesées) ; au sommet, en phase principale, les 3 meilleurs plans et « finir le tour » sont prolongés par le **tour adverse entier joué dans 2 mondes possibles** (adversaire et réponses de l'IA au niveau normal) puis départagés sur la position au début de son prochain tour (`decider`, réglages `RECHERCHE`). Nouveau Difficile sans triche contre l'ancien qui trichait : 37/60 ; 3 mondes et 4 plans : 38/60 pour un temps doublé, non retenu. 27 ms par geste en moyenne, 225 ms au pire. Reste : vérifier une partie complète à la main ; réglage relancé (20/12) : les anciens poids, réglés sur l'IA qui trichait, perdaient contre `PROFIL_BASE` (33/80) ; nouveau réglage depuis la base (25 essais × 40 parties, ~1 h) : `vie` 17.4, `mainAdverse` 2.33, `inclineMenace` 0.56, `reserveRiposte` 10.5, gain modeste (65/120 contre la base) — les poids sont proches de leur optimum, les progrès viendront plutôt de la recherche. **Recherche de nuit (21/12)** : `node scripts/nuit-ia.mjs [heures] [msMax]` (11 processus en parallèle, essaie poids et réglages de `Recherche`, garde une variante à 56 % sur 96 parties) ; 598 essais en 7 h, 22 progrès, champion intégré (`PROFIL_DIFFICILE`, `RECHERCHE_DIFFICILE` : 6 plans prolongés, `poidsCourant` 0.373) : gagne 122/200 (61 %) contre le réglage précédent, ~50 ms par geste en charge. Réponses adverses simulées (`reponsesAdverses`) essayées, moins bonnes, laissées éteintes. **Ordre des gestes (21/12)** : s'informer avant de s'engager ; un filtrage gratuit (pioche N, repose N : Leader Sasuke) ouvre le tour en Normal et Difficile (`filtrageDabord`), petit bonus aux autres gestes qui piochent ou regardent (`ordreSelection`), carte reposée jugée sur la suite du tour en Difficile (`choixPrevus` ; avant, presque toujours la première carte proposée). Force inchangée en auto-jeu (286/600 contre la version précédente, dans la marge d'erreur). Essayé et écarté : `qualiteMain` à 0.15 (90/200), gardé à 0.01 pour départager. `node scripts/nuit-ia.mjs comparer '<json>' [parties]` compare deux réglages. Piste : `monde` oublie la carte que l'IA vient de reposer sur son deck. **Chemin de pensée du Difficile (21/12)**, refait avant chaque geste de son tour : s'informer ; choisir l'objectif du tour (`objectifDuTour` : gagner, défendre, avantage, construire ; ajuste les poids, `AJUSTEMENTS`) ; comparer les coups prolongés jusqu'à la fin du tour ; si une victoire est en vue, la rejouer dans 6 mondes où l'adversaire riposte et se lancer si elle tient dans la moitié (`mondesLetal`, `seuilLetal`) ; sinon départager sur le tour adverse simulé. Gagne 330/600 contre la version précédente, confirmé 323/600 sur des parties nouvelles (`GRAINE=<n>`). Garder le plan d'un geste à l'autre a été essayé et retiré : à la lettre 181/400, par simple avantage 300/600 | 21/12/2026 |
| F. Tutoriel | **Mode « Leçon » jouable (20/12)** : `src/tutorial/` = `Tutoriel.tsx` (menu des 12 leçons, coches gardées dans `localStorage`, bulle-parchemin animée, halos sur les zones visées, flèche des glisser), `Mascotte.tsx` (Kéro, crapaud scribe original en SVG), `lecons.ts` (12 leçons : table, mise en place, tour, apparition, combat, [Rush] et [Activate: Main], Soutiens, riposte, chaîne LIFO, EX et [Recovery], outils, fin de partie), `scenario.ts` (positions préparées à partir d'une vraie partie du moteur), `moteur.ts` (déroulé pur : seul le geste attendu est permis, l'étape avance sur l'action acceptée ou refusée, un clic/clic droit sur la table, un état ou « Annuler » ; adversaire scripté). Vraie `Table` en mode assisté via `enLigne`. Test : `node src/tutorial/test-tuto.mjs` (chaque leçon jouée jusqu'au bout). Textes des bulles pas encore traduits (l'i18n n'est pas branchée dans Crépuscule) ; titres et boutons dans `en-extra.json`. | 20/12/2026 |

## Demandes entre chantiers

_(Chaque chantier note ici ce qu'il attend d'un autre : « [A → B] besoin d'une classe pour une carte
épuisée », etc. Le chantier visé raye la ligne quand c'est fait.)_

- [F → B] Tutoriel branché dans `src/ui/crepuscule/CrepusculeApp.tsx` (20/12) : import de `Tutoriel`, écran `{ type: 'tutoriel' }`, mode `lecon` de `MODES` qui l'ouvre (6 lignes, rien d'autre touché). Le calque du tutoriel réutilise `Table` (`enLigne`, `children`), `Parchemin`, `DecorAccueil`, `BandeauEncre`, `BandeauBas`, `AideClavier` et les classes `crep-*` ; ses styles propres (`tuto-*`) sont dans une balise `<style>` de `Tutoriel.tsx`, que B peut déplacer dans `crepuscule.css`. Il repère les zones par `data-carte`, `data-drop`, `data-pile`, `.crep-vie[title]`, `.crep-panneau-titre`, `.crep-phase-pastille` et les `title` des boutons Annuler / journal / menu : les garder.
- [F → A] `npm test` ne couvre pas le tutoriel : si A le souhaite, ajouter `node src/tutorial/test-tuto.mjs` à `scripts/test.mjs` ou à `package.json` (`test:tuto`).
- [E → B] Dojo branché dans `src/ui/crepuscule/CrepusculeApp.tsx` (20/12) : écran `{ type: 'dojo' }` qui monte `src/ai/Dojo.tsx` (6 lignes, rien d'autre touché). Le Dojo réutilise `ChoixDeck`, `deckRetenu` / `retenirDeck`, `nouvellePartie`, `Table` (avec `enLigne`) et les classes `crep-choix-deck`, `crep-bouton-principal`, `crep-bouton-papier` ; le chantier B peut en reprendre le rendu. `package.json` : script `test:ia` ajouté.

- [A → tous] **Code One Piece supprimé le 20/12** (demande de l'utilisateur, fait par A) : `src/App.tsx`, `src/legacy-op/`, `src/ai/`
  (chantier E), `src/tutorial/` et `src/assets/mascotte/` (F), `src/cards/` et les éditeurs de decks (C), les anciens écrans `src/ui/*.tsx`
  et feuilles `styles.css`, `horizon*.css`, `builder.css`, `mobile.css`, `src/assets/polices/` (B), `net/account|friends|history|ladder|
  notifications|replays|simLogFolder|supabase|tournaments.ts` (D), scripts `coverage`, `meta`, `reports`. Liste exacte : fichiers jamais chargés
  depuis `src/main.tsx` (analyse esbuild). Adaptés : `net/room.ts` (messages génériques `{ kind }`), `net/reconnect.ts`, `net/session.ts`
  (seulement `RECONNECT_MS`), `ui/ErrorBoundary.tsx` (abandonner le Duel gardé, `oublierDuel` dans `Duel.tsx`). Gardés : `src/i18n/`,
  `supabase/`, la dépendance `@supabase/supabase-js` (comptes plus tard, chantier D). Un ancien fichier se retrouve dans l'historique git.
- ~~[A → tous] Le moteur One Piece a été déplacé tel quel dans `src/legacy-op/game/` et `src/legacy-op/rules/`.
  Pour que l'app compile, seuls les chemins d'import ont été changés (`../game/types` → `../legacy-op/game/types`, etc.)
  dans App.tsx, `src/ui/*`, `src/ai/*`, `src/net/*`, `src/tutorial/*` et `scripts/coverage.mjs`. Aucune autre ligne touchée.
  Chaque chantier migre ses fichiers vers le nouveau moteur (`src/game/*`, `src/rules/*`) ; `src/legacy-op/` sera supprimé
  quand plus personne ne l'importe. `clone.ts`, `random.ts`, `emotes.ts` restent dans `src/game/` (communs).~~
- [A → B + App] Brancher la table sur le nouveau moteur pour jouer le bac à sable à la main : `createInitialState`,
  `applyAction` (src/game/reducer.ts), session + Annuler (`createSession`, `dispatch`, `undo` dans src/game/history.ts,
  à la place de `historyRef` dans App.tsx), zones `ZONE_IDS` (leader, deck, hand, characters, support, chakra, summon,
  trash, exclusion), Vie `players[p].life / lifeMax`, dégâts `cards[uid].damage`, `currentPower` / `remainingHp`.
  Gestes à proposer : `moveCard`, `setRested`, `flip`, `flipChakra`, `changeLife`, `setDamage`, `setPowerModifier`,
  `readyAll`, `normalSummon`, `setSupport`, `recovery`, `draw`, `mill`, `shuffle`, `endTurn`. Avant-partie :
  `lockDeck` (avec `demoLockedDeck('demo-naruto' | 'demo-sasuke', seed)`), `rollDice`, `chooseFirst`, `mulligan`
  (`mayMulligan(state, p)` dit qui peut). Refus du mode assisté : entrée de journal qui commence par « ⚠ ».
- ~~[A → utilisateur] Fichiers vides à supprimer à la main (la session planifiée n'avait pas le droit d'effacer) :
  `src/game/replay.ts`, `src/game/optcgsim.ts`, `src/game/standings.ts`, `src/rules/autoResolve.ts`, `src/rules/cardRules.ts`,
  `src/rules/conditions.ts`, `src/rules/passives.ts`, `src/rules/stepChoices.ts` (leur contenu est dans `src/legacy-op/`).
  Vérification faite sur une copie du projet (pas de shell sur l'ordinateur) : `npx tsc --noEmit -p .` ne signale que les
  17 erreurs d'images manquantes déjà présentes (GuideSprite, guideMotion, TutorialGuide : chantier B), `npm test` 19/19.
  À relancer sur l'ordinateur après `npm install`, puis commit `[moteur]` (aucun commit n'a été fait).~~ Fait le 20/12 : supprimés et commités avec le moteur (`[moteur]`).
- [B → tous] **`src/main.tsx` monte `src/ui/crepuscule/NarutoApp.tsx`** (alias de `CrepusculeApp.tsx`) : l'ancien `App.tsx` d'OPSimu et ses
  feuilles de style (`styles.css`, `horizon*.css`, `builder.css`, `mobile.css`, `assets/polices/`) ne sont plus chargés, mais restent dans le dépôt.
  Pour brancher un mode (Duel → D, Dojo → E, Decks → C, Leçon → F), ajouter son écran dans `CrepusculeApp.tsx` (`choisir`), dans une `Scene`
  (1280×720), avec les composants d'`Accueil.tsx` (BandeauEncre, GrandMot, BandeauBas, AideClavier). Police : Potta One seulement.
- [B → A] La table Libre enchaîne elle-même l'attaque en bac à sable (incliner l'attaquant, panneau « Riposte ! » si le défenseur a un Soutien
  `opponentAttack` / `quick` payable en Support Area, puis `changeLife` ou `setDamage`). Quand le moteur aura `declareAttack` / `state.battle`
  et la chaîne, `Table.tsx` (`declarer`, `ripostes`, `passer`) lira `state.battle` à la place de son état local.
- ~~[B → D] Images des cartes : au moment de publier NarutoSimu sur Cloudflare, régler la variable de build `VITE_CARTES_URL=https://narutosimu-cartes.opsimu.workers.dev`. Ce site (dépôt privé `BrouawnBCP/narutosimu-cartes` = dossier `public/cartes/`, ignoré par le dépôt public) sert les 24 images des decks de démo et leur `index.json`, avec CORS ouvert.~~ Fait le 20/12 (projet Cloudflare `narutosimu`).
- [B → C] Les noms, types, Soutiens, moments et textes des cartes sont affichés **tels que dans `data/cards.json` (anglais)** : aucune
  traduction maison (demande de l'utilisateur, 19/12). Une version française ne sera ajoutée qu'à partir d'un texte officiel, dans les données.
- [B → F] `src/assets/mascotte/animations.json` est un **bouche-trou** (aucune planche d'image) pour que `npx tsc` passe : la nouvelle mascotte
  du tutoriel le remplacera.
- ~~[A → C] **N-003 (Naruto EX), [Summon Requirements] à trancher** : `data/cards.json` dit « 1 of your Characters and 1 of your Characters
  with 10 or more power », le dossier de recherche (exburst.dev) « 2 Personnages de 10+ POW ». Le moteur lit le texte des données :
  corriger le texte dans `data/cards.json` suffit, sans toucher au moteur.~~ Tranché par l'utilisateur le 20/12 : « Place 2 of your Characters with 10 or more power in your trash. », corrigé par A dans `data/cards.json` (texte + note).
- [A → C] **Cartes de démo mises à jour par A le 20/12** (demande de l'utilisateur) aux versions Jump Festa 2027 : Ino N-011, Jugo N-019,
  Gamabunta N-005, Sasuke EX N-014, Shisui N-016, Suigetsu N-021, texte de N-003 ; anciennes versions dans `notes`, détail dans
  `docs/REGLES.md` §8. À trancher : numéros de Hinata / Karin (exburst.dev : N-010 Hinata, N-018 Karin ; les images suivent nos numéros).
- [A → B] Un choix d'effet peut porter sur une carte cachée de son propre deck (Suigetsu : « look at the top card ») : dans le panneau
  « Choisis », montrer à son propriétaire les cartes de `state.pending[0].candidates` même face cachée.
- [A → C] Le moteur lit `data/cards.json` via `src/game/catalog.ts` (`cardDef`, `setCatalog`). Quand le chargeur de
  cartes de `src/cards/` sera prêt, il peut appeler `setCatalog(cartes, decks)` ; garder les champs `type`, `life`,
  `dmg`, `pow`, `hp`, `supportCost`, `support.timing` et les codes `C-001` (Chakra) / `S-001` (Apparition).
- [D → B] **Accueil et CrepusculeApp touchés par le chantier D** (20/12), lignes minimales : deux modes ajoutés à `MODES` / `ModeId` dans `Accueil.tsx` (`classe` « Classé · Ranked » après Duel, `profil` « Profil · Compte » en dernier) ; dans `CrepusculeApp.tsx`, `classe` ouvre `<Duel classee />` et `profil` ouvre `EcranCompte` (`src/net/`). `vite.config.ts` : proxy `/api` vers `wrangler dev` (port 8787).
- [D → B] **Table.tsx touché par le chantier D** (accord de l'utilisateur, 20/12), lignes minimales : constantes `MOI_LIBRE` / `LUI_LIBRE`,
  prop facultative `enLigne` (`moi`, `envoyer`, `demanderAnnulation`) et `children` (calque posé sur la table) ; dans `Plateau`, `MOI` / `LUI`
  viennent de `enLigne` ; « Nouvelle partie » masqué en ligne ; avant-partie en ligne : seul l'hôte lance les dés, seul le gagnant choisit,
  la main du mulligan adverse reste cachée ; texte des dés `lobby.dice[MOI]` (corrige l'inversion chez l'invité). `CrepusculeApp.tsx` : écran
  `duel` (lien d'invitation ou Duel en cours → ouvert directement). Le mode Libre est inchangé.
- [D → C] Le Duel propose `demoDecks()` (src/game/catalog.ts) : quand les decks construits existeront, exposer une liste
  (id, nom, Leader, cartes) que `ChoixDeck` dans `src/net/Duel.tsx` pourra afficher à la place.
- [D → B] **Libre : decks au choix** (demande de l'utilisateur, 20/12, fait par D) : nouveau fichier `src/ui/crepuscule/ChoixDeck.tsx`
  (`ChoixDeck`, partagé avec le Duel ; `ChoixLibre`, écran « Choix des decks » avant la table, derniers choix retenus dans localStorage) ;
  `nouvellePartie(deckMoi, deckLui)` dans Table.tsx ; prop `nouvelle` de `Table` (« Nouvelle partie » ramène au choix) ; `CrepusculeApp.tsx` :
  écran `choixLibre` quand aucune partie Libre n'est en cours. Le chantier B peut reprendre ce fichier à son compte (style, disposition).
- ~~[D → A / B]~~ (fait le 20/12, voir [A → B] ci-dessous) En Duel, l'état local de `Table.tsx` (attaque, panneau « Riposte ! ») n'est vu que par l'attaquant : le défenseur ne peut pas
  riposter depuis son écran tant que l'attaque n'est pas dans l'état du moteur (`state.battle`, voir [B → A]).
  **A : fait côté moteur le 20/12** (`state.battle` + `state.window`), reste le branchement de `Table.tsx` ([A → B] ci-dessous).
- ~~[A → B + D] **Mode assisté par défaut** (demande de l'utilisateur après une partie en ligne : « pas de draw automatique ») :
  `nouvellePartie` (Table.tsx) et `partieDuel` (Duel.tsx) créent la partie avec `settings.assisted: false`. Passer à `true` suffit pour
  avoir Refresh + pioche automatiques à chaque « Fin » ; prévoir un interrupteur « Règles auto / Bac à sable »
  (`{ type: 'setSettings', settings: { assisted } }`, partagé en ligne). En mode assisté, les gestes libres (glisser, menus) restent permis
  pour corriger, mais un geste refusé ne fait qu'ajouter au journal une entrée qui commence par « ⚠ » : **l'afficher** (bulle ou toast),
  sinon le refus est muet.~~ **Fait par A le 20/12 avec l'accord de l'utilisateur** : `nouvellePartie` (Table.tsx) et `partieDuel` (Duel.tsx) en `assisted: true` ;
  menu de la partie « Règles auto → passer en bac à sable » / « Bac à sable → activer les règles auto » ; « · Règles auto » / « · Bac à sable »
  dans la barre du haut ; bulle « ⚠ » de 3,5 s sous la barre (en ligne : seulement les refus de ses propres gestes) ; textes de Libre
  (Accueil.tsx, ChoixDeck.tsx) ajustés. Le chantier B peut reprendre le style.
- ~~[A → B] **Brancher le combat et la chaîne du moteur dans `Table.tsx`** (remplace `declarer` / `ripostes` / `passer` et l'état local `attaque`) :
  - Attaque : glisser un attaquant sur une cible = `{ type: 'declareAttack', player, attacker, target }` (le moteur incline, déclenche
    [When Attacking], ouvre la riposte ou inflige les dégâts). `attackRefusal(state, p, uid)` (src/rules) dit si une carte peut attaquer.
  - Riposte : afficher le panneau **chez `state.window.player` seulement** (en ligne, c'est le défenseur sur son écran ; l'autre voit
    « en attente de la riposte adverse »). `supportTimingsNow(state, moi)` donne les moments permis ; proposer ses cartes de main / Support Area
    dont `cardDef(...).support.timing` est dedans et le coût ≤ `availableChakra`. Activer = `{ type: 'activateSupport', player, uid, targets }` ;
    si `cardRules(cardId).support.choose` existe, faire choisir `min`..`max` cartes parmi `targetCandidates(state, spec)` (src/game/effects).
    Bouton « Passer » = `{ type: 'passResponse', player }`. `state.chain` = Soutiens en attente (dernier = résolu d'abord), `state.battle` = attaque en cours.
  - Soutien pendant son tour (yourMain / quick, depuis la main ou la Support Area) : même action, hors attaque.
  - [Activate: Main] (Leaders N-001, N-012, Ino N-011) : entrée de menu « Activer » = `{ type: 'activateAbility', player, uid, targets }`.
  - Choix d'un effet : quand `state.pending?.[0]?.player === moi`, panneau « Choisis » (consigne `prompt`, cartes `candidates`, `min`..`max`)
    → `{ type: 'chooseCards', player, uids }`.
  - EX : glisser un EX de la main vers les Personnages = demander les Personnages à défausser puis `{ type: 'summonEx', player, uid, sacrifices }`
    (`cardDef(id).summonRequirements` comme consigne).
  - Personnage de la main vers la zone des Personnages en mode assisté : préférer `normalSummon` (déclenche [On Summon]) à `moveCard`.~~ **Fait par A le 20/12** (« go la suite » de l'utilisateur), en mode assisté seulement
  (le bac à sable garde l'ancien panneau local) : glisser sur une carte adverse = `declareAttack` ; panneau « Riposte ! » / « Réponse ? »
  lu dans `state.window` (en ligne : chez le joueur concerné seulement, l'autre voit « En attente de la riposte adverse… ») avec les
  Soutiens activables (`supportRefusal`, src/rules) et « Passer · Espace » ; panneau « Choisis » commun aux cibles d'un effet, aux
  sacrifices d'un EX et aux choix `state.pending` (cartes montrées à celui qui choisit, même du deck) ; menus « Activer le Soutien »,
  « Activer [Activate: Main] », « Apparition EX » ; main → Personnages = `normalSummon` (ou EX), main → Soutiens = `setSupport`.
  **Journal** (20/12, demande de l'utilisateur) : encadré « Journal » à droite de la table (9 dernières entrées de `state.log`, repliable,
  état gardé dans localStorage `crep-journal`) ; en ligne, les refus « ⚠ » de l'adversaire n'y figurent pas.
  **Bandeau de début de tour** (20/12, demande de l'utilisateur) : `src/ui/crepuscule/BandeauTour.tsx`, variante B de
  `docs/maquettes/bandeau-tour.html` (parchemin des menus ouvert du milieu vers les bords par deux rouleaux, 1 s, refermé au milieu ;
  durées dans `DUREES_BANDEAU` ; fondu si mouvement réduit). En ligne : seulement à ton tour ; en Libre : à chaque tour, couleur du camp.
  Le chantier B peut reprendre le style de ces panneaux.
  Correctif provisoire (20/12, D) : en ligne, l'attaquant ne voit plus les Soutiens adverses (pas de panneau chez lui, l'attaque se
  résout ; le défenseur peut annuler et riposter à la main) et « Voir le deck » est retiré du menu du deck adverse. Session moteur lancée
  pour l'automatisation des règles et `state.battle`.
- [A → B] **Table.tsx touché par A** (demande de l'utilisateur, 21/12), 3 lignes dans `deposer` : le Leader ne se déplace plus (il ne fait
  qu'attaquer), rien ne se pose sur la zone du Leader, une carte ne va que dans les zones de son propriétaire (sinon elle revient). Vaut aussi en bac à sable.
  Panneaux « Riposte ! » / « Réponse ? » (21/12, demande de l'utilisateur) : chaque Soutien proposé montre une miniature de la carte (44×62,
  survol = fiche) avec le coût en petit sceau `crep-cout` dans le coin, à la place du sceau seul.
  Cartes qui ne peuvent pas attaquer (21/12, demande de l'utilisateur) : `etatAttaque` dans Table.tsx ; Personnage arrivé ce tour sans [Rush]
  grisé + pastille « Arrivée », Personnage ou Leader bloqué par un effet grisé + « Bloqué », arrivé ce tour avec [Rush] en couleur + pastille
  orange « Rush ». La règle « pas d'attaque à son premier tour » ne grise rien.
  Fenêtres rouleau déplaçables (21/12) : clic gauche maintenu sur un endroit vide ou sur le rouleau (`deplacable(cle)` + `decale(cle)`,
  propriété CSS `translate`) pour Riposte / Réponse / attente, Choisis, avant-partie et visionneuse de pile ; la fiche d'aperçu ne bouge pas.
  Soutiens face cachée activables (`supportRefusal` nul) : lueur cyan qui respire (`crep-activable`, style injecté dans Table.tsx), vue
  seulement par leur propriétaire ; clic gauche = activer.
  Flèche d'attaque (21/12, demande de l'utilisateur) : `src/ui/crepuscule/FlecheAttaque.tsx`, arc rouge de l'attaquant à la cible, tant que
  l'attaque attend une riposte et au moins 1,5 s (`DUREE_FLECHE`). Côté moteur, nouveau champ `GameState.lastAttack` (posé par `declareAttack`).
  Petite coquille vue au passage : « Toi commences » / « Toi choisit qui commence » dans l'avant-partie de Libre (nom « Toi » + verbe).
- [A → D] Nouvelles formes d'état et d'actions (`GameState.chain`, `players[p].life`, plus de DON!! ni de cartes de Vie) :
  `net/` et `legacy-op/game/replay.ts` seront à adapter au moment de brancher la salle sur le nouveau moteur.
- [A → utilisateur] **Deux sessions du chantier A ont tourné en même temps** le 19/12. La seconde n'a rien écrasé (protection contre les fichiers modifiés), mais elle a créé par erreur `src/game/legacy/` (10 fichiers vides) : ~~dossier à supprimer~~ supprimé le 20/12. Elle avait écrit sa propre variante du moteur, avec en plus du combat DMG/POW/HP (`declareAttack` / `resolveAttack` / `cancelAttack`), la chaîne de Soutiens LIFO (`activateSupport` / `resolveSupport`, vérification des moments yourMain / opponentAttack / supportActivated / quick), l'apparition des EX (`summonEx`) et 28 tests ; elle est gardée dans la discussion de cette session (archive `moteur-naruto-variante-B.tar.gz`) pour reprendre ces parties dans le moteur en place si tu le souhaites.
