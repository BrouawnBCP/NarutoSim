# Règles du NARUTO CARD GAME — spécification pour le moteur

Mise à jour : 19 décembre 2026. Aucun livret officiel n'existe encore (sortie mondiale le 26 juin 2027).
Le dossier de recherche complet, avec les sources : https://claude.ai/artifact/JcvzSvfneU5MtwMsruCQCp

Fiabilité notée entre crochets :
- **[O]** officiel (site Bandai, bande-annonce, texte imprimé sur les cartes ou sur le tapis de la Gen Con) ;
- **[D]** observé aux démos, plusieurs sources concordantes ;
- **[C]** règles communautaires de The Lookout (Google Doc « Naruto TCG comprehensive rules ») ;
- **[?]** inconnu : c'est un réglage du moteur (`RULES`), à corriger quand le livret sortira.

Le texte d'une carte prime toujours sur ces règles.

## 1. Matériel

- 1 Leader, un deck de 50 cartes (Personnages et Personnages EX), 5 cartes Chakra, 1 carte Apparition (« Summon card ») [O].
- Tous les Personnages ont la couleur du Leader [O]. Au plus 3 exemplaires d'une même carte [C].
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
2. Désigner le premier joueur (dés, comme OPSimu) [?].
3. Chacun pioche 5 cartes [D][C].
4. Seul le second joueur peut faire un mulligan : toute la main, une fois [D][C].

## 4. Tour : Refresh → Draw → Main → End [O, tapis]

1. **Refresh** : redresser ses cartes inclinées (Personnages, Leader, Apparition). Les Chakra ne se retournent **pas** [O][C].
   Les Personnages retrouvent tous leurs HP (les dégâts s'effacent) [C].
2. **Draw** : 1 carte pour le premier joueur à son premier tour, 2 pour le second à son premier tour, puis 2 pour tous [C].
3. **Main**, dans l'ordre voulu :
   - une apparition normale par tour : incliner la carte Apparition, poser un Personnage de la main (gratuit) [O] ;
   - poser des cartes face cachée en Support Area (pas de limite par tour hors le plafond de 5) [C] ;
   - activer des Soutiens (section 6), des capacités [Activate: Main], la Recovery du Leader ;
   - faire apparaître des EX (section 7) ;
   - attaquer (section 5). Il n'y a pas de phase de combat séparée [O][C].
4. **End** : les effets « during this turn » tombent.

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
- Payer N = retourner N Chakra face cachée. Aucun retour automatique.
- [Recovery] du Leader : « If it is your second turn or later, rest this card and flip all of your CHAKRA face-up. »
  Le Leader incliné ne peut plus attaquer ce tour-là. Les règles communautaires disent « à tout moment » : on garde la limite imprimée.

**Soutiens**
- Un Soutien est une technique imprimée sur un Personnage : `[SUPPORT] <nom>`, un coût en Chakra et un moment [O].
- Trois usages d'un tel Personnage : apparition normale, pose face cachée (embuscade), ou activation directe depuis la main [C].
- Depuis la main : seulement pendant son propre tour, moments `yourMain` et `quick` [C].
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

## 8. Mots-clés

[Rush], [On Summon], [When Attacking], [Activate: Main], [Once Per Turn], [Your Turn], [Recovery],
[Summon Requirements], [SUPPORT], plus les moments de la section 6. Types entre accolades : {The Taka}.
Noms entre crochets : [Naruto Uzumaki].

## 9. Fin de partie

- Victoire quand la Vie du Leader adverse tombe à 0 [O].
- Défaite si l'on doit piocher dans un deck vide [?] (choix par défaut, comme OPSimu).

## 10. Réglages du moteur (`RULES`)

| Clé | Défaut | Fiabilité |
| --- | --- | --- |
| `deckSize` | 50 (30 en mode démo) | O / D |
| `copyLimit` | 3 | C |
| `handSize` | 5 | D C |
| `mulligan` | `secondOnly` | D C |
| `firstTurnDraw` | premier joueur 1, second 2 | C |
| `drawPerTurn` | 2 | D C |
| `firstTurnAttack` | `false` | D C |
| `characterLimit` / `supportLimit` | 5 / 5 | C / O |
| `damageClearsAt` | début du tour (Refresh) | C |
| `recoveryFromTurn` | 2 (tour du joueur) | O, transcription incertaine |
| `supportFromHand` | son tour, `yourMain` et `quick` | C |
| `supportFromFieldCharacter` | `false` | ? |
| `exUsesSummonCard` | `false` | C |
| `deckOutLoses` | `true` | ? |
