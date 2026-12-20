# Règles du NARUTO CARD GAME — spécification pour le moteur

Mise à jour : 20 décembre 2026. Aucun livret officiel n'existe encore (sortie mondiale le 26 juin 2027).
Le dossier de recherche complet, avec les sources : https://claude.ai/artifact/JcvzSvfneU5MtwMsruCQCp
Règles de la démo Jump Festa 2027 (photos des écrans d'explication du stand Bandai, version de développement) :
https://narukama.jp/demo-rules-walkthrough/ (19/12/2026) et https://narukama.jp/rules-how-to-play/ ; comparées le 20/12,
écarts appliqués (marqués **[JF]**, comptés comme [D]) : 4 exemplaires, +2 Vies au second joueur, mulligan pour les deux,
défaite quand le deck tombe à 0.

Fiabilité notée entre crochets :
- **[O]** officiel (site Bandai, bande-annonce, texte imprimé sur les cartes ou sur le tapis de la Gen Con) ;
- **[D]** observé aux démos, plusieurs sources concordantes ;
- **[C]** règles communautaires de The Lookout (Google Doc « Naruto TCG comprehensive rules ») ;
- **[?]** inconnu : c'est un réglage du moteur (`RULES`), à corriger quand le livret sortira.

Le texte d'une carte prime toujours sur ces règles.

## 1. Matériel

- 1 Leader, un deck de 50 cartes (Personnages et Personnages EX), 5 cartes Chakra, 1 carte Apparition (« Summon card ») [O].
- Tous les Personnages ont la couleur du Leader [O]. Au plus 4 exemplaires d'un même numéro de carte [JF] (3 selon The Lookout).
- Mode démo : decks de 30 cartes, 10 cartes × 3 (`data/cards.json`, `decks`) [D].
- Vie du Leader : lue sur la carte (15 sur les deux Leaders connus) [O]. La Vie est un compteur, pas des cartes.

## 2. Zones (par joueur) [O, tapis]

| Zone | Contenu | Règle |
| --- | --- | --- |
| Leader | 1 carte | Peut être incliné (attaque, Recovery) |
| Character Area | Personnages en jeu | 5 au plus [C] ; « Characters cannot attack on the turn they were played » [O] |
| Support Area | Cartes face cachée | 5 au plus, imprimé [O] |
| Chakra Area | 5 Chakra | Face visible = disponible, face cachée = dépensé |
| Summon Card | 1 carte Apparition | Inclinée = apparition normale déjà faite |
| Deck, Trash | Pioche, défausse | |
| Exclusion Area | Cartes retirées du jeu | Aucune carte connue ne l'utilise |

## 3. Mise en place

1. Mélanger, poser Leader, Chakra (face visible) et carte Apparition.
2. Désigner le premier joueur : pierre-feuille-ciseaux, le gagnant choisit [JF] (dés dans le simulateur, même effet).
3. Chacun pioche 5 cartes [D][C].
4. Chaque joueur peut faire un mulligan, une fois : toute la main remélangée dans le deck, 5 nouvelles cartes [JF]
   (le texte ne restreint pas au second joueur ; The Lookout disait « second joueur seulement »).
5. Le second joueur commence avec **+2 Vies** (17 avec un Leader à 15) [JF].

## 4. Tour : Refresh → Draw → Main → End [O, tapis]

1. **Refresh** : redresser ses cartes inclinées (Personnages, Leader, Apparition). Les Chakra ne se retournent **pas** [O][C].
   (Les dégâts des Personnages se sont effacés à la fin du tour précédent, voir End.)
2. **Draw** : 1 carte pour le premier joueur à son premier tour, 2 pour le second à son premier tour, puis 2 pour tous [C], confirmé par la démo [JF].
3. **Main**, dans l'ordre voulu :
   - une apparition normale par tour : incliner la carte Apparition, poser un Personnage de la main (gratuit) [O] ;
   - poser des cartes face cachée en Support Area (pas de limite par tour hors le plafond de 5) [C] ;
   - activer des Soutiens (section 6), des capacités [Activate: Main], la Recovery du Leader ;
   - faire apparaître des EX (section 7) ;
   - attaquer (section 5). Il n'y a pas de phase de combat séparée [O][C].
4. **End** : les dégâts des Personnages s'effacent [D] et les effets « during this turn » tombent.

Aucun joueur n'attaque pendant son propre premier tour, même avec [Rush] [D][C].

## 5. Combat [O][D][C]

- Attaquant : un Personnage ou le Leader redressé ; on l'incline. Un Personnage ne peut pas attaquer le tour de son arrivée, sauf [Rush].
- Cibles : le Leader adverse (redressé ou non) ou un Personnage adverse **incliné**.
- Séquence, dans cet ordre : 1) déclaration, 2) effets déclenchés ([When Attacking]…), 3) Soutiens en réponse (chaîne), 4) dégâts.
- Contre le Leader : il perd des Vies égales au **DMG** de l'attaquant (bande-annonce : Itachi DMG 2, 15 → 13) [O].
- Contre un Personnage : la cible reçoit des dégâts égaux à la **POW** de l'attaquant ; K.O. (défausse) quand les dégâts cumulés du tour atteignent ses HP.
- Seule la cible prend des dégâts. Pas de bloqueurs.
- Le Leader porte DMG 1 / POW 3 sur les cartes connues.

## 6. Chakra et Soutiens

**Chakra** [O]
- Payer N = retourner N Chakra face cachée. Aucun retour automatique. En mode assisté, les retourner face visible à la main est refusé :
  seuls [Recovery] et les effets de cartes le font (précision de l'utilisateur, 20/12).
- [Recovery] du Leader : « If it is your second turn or later, rest this card and flip all of your CHAKRA face-up. »
  Le Leader incliné ne peut plus attaquer ce tour-là. Les règles communautaires disent « à tout moment » : on garde la limite imprimée.

**Soutiens**
- Un Soutien est une technique imprimée sur un Personnage : `[SUPPORT] <nom>`, un coût en Chakra et un moment [O].
- Trois usages d'un tel Personnage : apparition normale, pose face cachée (embuscade), ou activation directe depuis la main [C].
- Depuis la main : seulement pendant son propre tour, moments `yourMain`, `quick` et `supportActivated` (en réponse à un Soutien adverse
  pendant son tour, précision de l'utilisateur le 21/12) [C].
- Pendant le tour adverse : seulement depuis la Support Area, y compris `quick` [C].
- Un Personnage déjà en jeu n'active pas son Soutien [?] (choix par défaut).
- « Summon this card » : la carte entre en jeu comme Personnage sans utiliser la carte Apparition [O]. Sinon elle part à la défausse après résolution ou annulation [C].

| Moment (`data/cards.json`) | Texte | Quand |
| --- | --- | --- |
| `yourMain` | During Your Main | Sa propre phase principale |
| `opponentAttack` | During Your Opponent's Attack | Étape 3 d'une attaque adverse |
| `supportActivated` | Support Activated | En réponse à un Soutien adverse |
| `quick` | Quick | Toute fenêtre de réponse ; tour adverse : depuis la Support Area seulement |

**Chaîne** : plusieurs Soutiens s'empilent et se résolvent du dernier au premier (LIFO) [D][C].

## 7. Personnages EX [O]

- Dans le deck de 50. « Cannot be summoned normally. »
- Apparition en payant les `summonRequirements` (envoyer ses Personnages en jeu à la défausse), pendant sa phase principale.
- Ne consomme pas la carte Apparition, pas de limite par tour [C].

## 8. Mots-clés et formules : inventaire et automatisation

Inventaire du 20/12/2026 sur les 22 cartes de `data/cards.json` (2 Leaders, 20 Personnages des decks de
démo). Principe repris d'OPSimu : **un mot-clé ou une formule = une règle du moteur ou une automatisation**.
L'analyse du texte est dans `src/game/effects.ts` (`cardRules(id)`), les vérifications dans `src/rules/index.ts`,
le combat et la chaîne dans `src/game/combat.ts`. Une formule inconnue n'est jamais ignorée : `cardRules(id).manual`
la liste et le journal dit « à appliquer à la main ». Test : aucune carte des decks de démo n'a de reste manuel.

**Mots-clés entre crochets**

| Mot-clé | Cartes | Traitement | Fiabilité |
| --- | --- | --- | --- |
| [Rush] | N-003, N-014 (imprimé), N-007 (gagné) | Règle : attaque possible le tour de l'arrivée | O |
| [On Summon] | N-003, N-005, N-013, N-014, N-022 | Déclenché à toute apparition (normale, EX, par effet) sauf effets annulés ; cibles choisies à la résolution (`state.pending`, `chooseCards`) | O (texte) |
| [When Attacking] | aucune depuis la Jump Festa (Jugo Gen Con) | Déclenché à la déclaration, avant la fenêtre de riposte | O |
| [Activate: Main] | N-001, N-012 | Action `activateAbility` : son tour, phase principale, rien en cours ; coût payé ; cibles dans l'action | O |
| [Once Per Turn] | N-012 | `usedOnce.activateMain` = numéro du tour | O |
| [Your Turn] | N-007 | Condition « pendant ton tour » (Minato : [Rush] à 10 POW ou plus) | O |
| [Recovery] | N-001, N-012 | Action `recovery` (règle, section 6) ; bloquée par Koto Amatsukami | O |
| [SUPPORT] + moment | 15 Personnages | Action `activateSupport` (section 6) ; moments yourMain / opponentAttack / supportActivated / quick | O / C |
| [Summon Requirements] | N-003, N-005, N-014, N-022 | Action `summonEx` : « Place … in your trash » analysé (nombre, {type}, « N or more power ») | O ; N-003 : 2 Personnages de 10+ POW (choix de l'utilisateur) |
| Cannot be summoned normally | EX | `normalSummon` refusé | O |
| [Nom], {Type} | conditions | Nom exact ou type dans `traits` | O |

**Formules d'effets reconnues** (texte anglais des cartes ; « chosen » = cartes choisies)

| Formule | Cartes | Automatisation | Fiabilité |
| --- | --- | --- | --- |
| Choose (up to) N (rested) (non-EX) Character / Leader or Character | Soutiens, N-001, N-013, N-014 | Cibles vérifiées (nombre, inclinée, non-EX), Leaders et Personnages des deux camps | O (texte) |
| Flip N of your CHAKRA face-down | N-001 | Coût payé à l'activation | O |
| Summon this card | N-002, N-008, N-010, N-021 | Le Soutien apparaît comme Personnage (sans carte Apparition), sinon défausse ; sans place : défausse [?] | O / C |
| (sans place, carte du deck ou de la défausse) | N-003, N-005, N-019, N-022 | Elle reste où elle est (révélée : reste sur le deck) | ? |
| interrupt that attack | N-008 | `battle.interrupted` : pas de dégâts | O |
| Negate that card | N-009, N-016 | Annule le maillon auquel il répond (défaussé sans effet) | O |
| K.O. all Characters | N-004, N-015 | Tous les Personnages des deux camps | O |
| K.O. the chosen card(s) | N-006, N-014, N-017, N-018 | Défausse | O |
| you gain N Life / reduce your life by N | N-010 / N-009, N-016 | Compteur de Vie ; plafond : réglage `lifeCapAtStart` | O / ? |
| Return the chosen card to the owner's hand | N-020 | Retour en main (attaque sans suite si c'était l'attaquant) | O |
| power is doubled / gets +N power during this turn | N-002 / N-001 | `powerModifier`, remis à 0 en fin de tour | O |
| +N power/+N damage, gain [Rush] (si [A] et [B] en jeu) | Ino Gen Con (plus utilisé) | POW, DMG et [Rush] pour le tour ; le premier exemplaire de chaque nom | O |
| not affected by your opponent's Support effects during this turn | Suigetsu Gen Con (plus utilisé) | `shield` : ignore les effets des Soutiens adverses (K.O., renvoi, bonus) | O |
| you cannot turn your CHAKRA face-up (jusqu'à la fin de ton prochain tour) | Shisui Gen Con (plus utilisé) | `chakraLockUntil` : `recovery` et `flipChakra` face visible refusés | O |
| Draw N / place N card from your hand on the top of your deck | N-012 | Pioche puis choix (`pending`) | O |
| Reveal the top card…, if … summon that card | N-022 (Jugo Gen Con) | La carte révélée apparaît si la condition est remplie, sinon reste sur le deck [?] | O / ? |
| Reveal …, the chosen card cannot attack during your opponent's next turn | N-013 | `cannotAttackTurn` = tour suivant | O |
| The chosen card cannot attack during your opponent's next turn (sans révélation) | N-014 | Idem | O |
| look at the top card of your deck and place it on the top or bottom of your deck | N-021 | Choix (`pending`) : la carte du dessus, à choisir pour la mettre dessous | O |
| card with the same name as this card | N-003 | Condition : même nom que la carte source | O |
| Summon (up to) 1 … from your deck or trash (with its effects negated) | N-003, N-005 (Jiraiya, deck ou défausse) | Choix parmi les cartes qui conviennent ; « effects negated » : ni [Rush] ni capacités tant qu'elle reste en jeu | O |

**Vérification contre le dossier de recherche (20/12/2026)** : chaque automatisation a été relue contre le dossier
(sections tour, Chakra et Soutiens, combat, EX, glossaire, 22 cartes, zones d'ombre, règles de The Lookout). Tout concorde,
après trois corrections : dégâts effacés en **fin de tour** (Démo) et non au Refresh (sans effet sur le jeu actuel) ;
[Recovery] pendant son tour devenue un réglage (`recoveryOwnTurnOnly`) ; carte révélée sans place laissée sur le deck.
**N-003 (Naruto EX)** : condition tranchée par l'utilisateur le 20/12 : « 2 Personnages de 10+ POW » (dossier, exburst.dev),
texte corrigé dans `data/cards.json`.

**Changements de cartes de la Jump Festa 2027 (19/12/2026)**, appliqués dans `data/cards.json` le 20/12 (anciens textes dans
`notes`) ; sources : exburst.dev et narutotcgcards.com (cartes « sample », pas de page officielle Bandai) :
- N-011 Ino et N-019 Jugo : 2 / 7 / 7, sans effet.
- N-005 Gamabunta : [On Summon] « Summon up to 1 [Jiraiya] Character from your deck or trash. »
- N-014 Sasuke EX : DMG 4 ; « Place 2 of your Characters in your trash. » ; [On Summon] « Choose 1 Leader or Character: The chosen card cannot attack during your opponent's next turn. »
- N-016 Shisui : « Negate that card. Then, reduce your life by 1. »
- N-021 Suigetsu : « Summon this card. Then, look at the top card of your deck and place it on the top or bottom of your deck. »
- N-003 : texte officiel « Summon up to 1 card with the same name as this card… » (même effet).
Leaders de démo N-001 et N-012 vérifiés le 20/12 : inchangés (1 / 3 / Vie 15, mêmes capacités). Les Leaders des decks de départ
(ST01-001, ST02-001 : Vie 20, [Once Per Turn] sur Naruto, autre capacité pour Sasuke) sont d'autres cartes, pas encore dans les données ;
leur [Recovery] dit « From your second turn or later », ce qui confirme `recoveryFromTurn` (2e tour du joueur).
Les formules des anciennes versions (Ino, Jugo, Shisui, Suigetsu) restent automatisées et testées (cartes `GC-…` des tests).
Numérotation : exburst.dev donne N-010 = Hinata et N-018 = Karin, l'inverse de `data/cards.json` (non changé : les images sont rangées par numéro).

**Choix faits par le moteur là où rien n'est écrit** (à corriger avec le livret)

- Les cibles d'un Soutien sont choisies à l'activation ; celles d'un [On Summon] à la résolution.
- Une carte activée depuis la main est posée face visible en Support Area le temps de la chaîne (peut dépasser 5 un instant).
- Fenêtres de réponse : après chaque Soutien, l'autre joueur peut répondre ; s'il passe, toute la chaîne se résout
  (LIFO). Pendant une attaque, le défenseur reprend ensuite la main (autre riposte ou « passer » → dégâts).
- Une fenêtre ne s'ouvre que si le joueur *pourrait* répondre d'après ce que l'adversaire voit déjà : une carte face
  cachée en Support Area, ou (pendant son tour) une main non vide. Rien ne trahit donc le contenu de sa main.
- Un choix en attente (`pending`) se fait avant la suite du combat ; pendant une chaîne, il se fait après sa résolution.

## 9. Fin de partie

- Victoire quand la Vie du Leader adverse tombe à 0 [O].
- Défaite quand son deck tombe à **0 carte** [JF] : vérifié après chaque action, en mode assisté. Moment exact non écrit.

## 10. Réglages du moteur (`RULES`)

| Clé | Défaut | Fiabilité |
| --- | --- | --- |
| `deckSize` | 50 (30 en mode démo) | O / D |
| `copyLimit` | 4 | JF |
| `handSize` | 5 | D C |
| `mulligan` | `both` (avant : `secondOnly`) | JF |
| `firstTurnDraw` | premier joueur 1, second 2 | C |
| `drawPerTurn` | 2 | D C |
| `firstTurnAttack` | `false` | D C |
| `characterLimit` / `supportLimit` | 5 / 5 | C / O |
| `damageClearsAt` | fin du tour (`endOfTurn`) | D |
| `recoveryFromTurn` | 2 (tour du joueur) | O, transcription incertaine |
| `recoveryOwnTurnOnly` | `true` (« If it is your second turn… » ; le livret communautaire dit « à tout moment ») | ? |
| `supportFromHand` | son tour, `yourMain`, `quick` et `supportActivated` | C + utilisateur |
| `supportFromFieldCharacter` | `false` | ? |
| `exUsesSummonCard` | `false` | C |
| `deckOut` | `emptyDeck` (deck à 0 ; `drawFromEmpty` = piocher dans un deck vide, `off`) | JF |
| `secondPlayerLifeBonus` | 2 | JF |
| `lifeCapAtStart` | `false` (un gain de Vie peut dépasser 15) | ? |
| `attackRestedOnly` | `true` (un Personnage adverse doit être incliné pour être attaqué) | D |
