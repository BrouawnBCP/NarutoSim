# NarutoSimu — mémo pour Claude

Simulateur en ligne du **NARUTO CARD GAME** de Bandai (2 joueurs, P2P), construit à partir d'OPSimu
(simulateur One Piece du même auteur, dossier `Desktop\Projet OPSimu`, à ne jamais modifier d'ici).

**Toujours répondre en français.** L'utilisateur teste en partie réelle et envoie des captures ;
il demande « commit » quand il valide.

## Avant toute tâche

1. Lire `docs/ORGANISATION.md` : le projet est découpé en **chantiers**, un par discussion.
   Ne toucher qu'aux fichiers de son chantier ; pour le reste, noter la demande dans
   `docs/ORGANISATION.md` (section « Demandes entre chantiers ») au lieu de modifier.
2. Lire `docs/REGLES.md` : spécification du jeu pour le moteur, avec la fiabilité de chaque règle.
   Une règle incertaine devient un réglage de l'objet `RULES`, jamais une constante en dur.
3. Données des cartes : `data/cards.json` (24 cartes des decks de démo + 2 decks de 30).
4. À la fin d'une session, mettre à jour l'état de son chantier dans `docs/ORGANISATION.md`.

## État du code (20 décembre 2026)

Le code One Piece d'OPSimu a été **supprimé** (ancien `App.tsx`, `src/legacy-op/`, `src/ai/`, `src/tutorial/`,
`src/cards/`, anciens écrans `src/ui/*.tsx`, anciennes feuilles de style, fichiers réseau Supabase) : le site
n'est plus que l'interface Crépuscule (`src/ui/crepuscule/`, `src/crepuscule.css`), le moteur Naruto
(`src/game/`, `src/rules/`) et le Duel en ligne (`src/net/`). Pour retrouver un ancien fichier : l'historique git
ou le dossier OPSimu. Reste d'OPSimu non converti : `src/i18n/en.json` (textes One Piece), `supabase/`.

## Stack et commandes (héritées d'OPSimu)

- Vite 5 + React 18 + TypeScript strict, PeerJS (WebRTC), Supabase (comptes, decks).
- Première fois : `npm install`.
- Node : `$env:Path = "C:\Program Files\nodejs;" + $env:Path` avant `npx` / `npm` (PowerShell).
- Vérifier : `npx tsc --noEmit -p .` puis `npm run build`.
- Serveur de dev : `npx vite --port 5191 --strictPort` (5190 reste à OPSimu), navigateur intégré
  sur http://localhost:5191.
- **Git** n'est pas dans le PATH : utiliser celui de GitHub Desktop
  `(Get-ChildItem "$env:LOCALAPPDATA\GitHubDesktop\app-*\resources\app\git\cmd\git.exe" | Select-Object -Last 1).FullName`.
  Commiter seulement les fichiers de son chantier (`git add <fichiers>`), message en français préfixé
  du chantier (ex. `[moteur] phases du tour`). Ne pas pousser : l'utilisateur fait « Push origin ».
- Ne jamais commiter `.env.local` ni utiliser une clé Supabase `service_role` / `sb_secret_`.

## Architecture visée (src/)

Mêmes principes qu'OPSimu, à garder :
- `game/types.ts`, `game/actions.ts`, `game/reducer.ts` : état sérialisable, `applyAction` pur ;
  en ligne, seul l'hôte applique les actions ; historique pour « Annuler ».
- Mode bac à sable (tout se joue à la main) et mode assisté (le moteur applique `docs/REGLES.md`).
- `net/` : salle PeerJS, reconnexion, session ; `i18n/` : le code reste en français, l'anglais n'est
  qu'un affichage (tout nouveau texte affiché va dans `src/i18n/en-extra.json`).
- Mobile paysage dans `mobile.css` (cibler `pointer: coarse`), PC inchangé.

Nouveautés Naruto à modéliser (détails dans `docs/REGLES.md`) : Vie en compteur, 5 Chakra face
visible/cachée, carte Apparition (1 apparition normale par tour), Support Area face cachée (5),
chaîne de Soutiens LIFO, combat DMG/POW/HP sans bloqueur, Personnages EX, zone d'exclusion.

## Droits et sources

- Les illustrations des cartes appartiennent à Bandai et à Masashi Kishimoto : pas d'images
  officielles dans le dépôt tant que le chantier Design n'a pas tranché ; cartes dessinées en HTML.
- Le simulateur de fans `github.com/m-ahmed-elbeskeri/naruto-card-game-sim` n'a pas de licence :
  s'en inspirer pour les règles, ne jamais recopier son code.

## Économiser la limite d'usage

- Par défaut : `npx tsc --noEmit -p .` + un test moteur. Pas de navigateur ni de capture sauf
  changement visuel (une ou deux captures au plus).
- `npm run build` seulement avant un commit.
- Lire les gros fichiers par extraits (`reducer.ts`, `cardRules.ts`, `App.tsx`, `styles.css`).
- Réponses courtes.
