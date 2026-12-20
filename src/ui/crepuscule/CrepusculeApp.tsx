// Application « Crépuscule » : accueil (choix du mode), écrans « bientôt », choix des decks et table de jeu Libre.
// La partie Libre est gardée quand on revient à l'accueil : « Libre » la reprend ; « Nouvelle partie » ramène au choix des decks.

import { useState } from 'react';
import { Dojo } from '../../ai/Dojo';
import { Tutoriel } from '../../tutorial/Tutoriel';
import { Duel, duelEnCours } from '../../net/Duel';
import { EcranCompte } from '../../net/EcranCompte';
import { roomFromUrl } from '../../net/room';
import type { Session } from '../../game/history';
import { useImagesCartes } from './images';
import { Accueil, Bientot, MODES, type Mode } from './Accueil';
import { ChoixLibre } from './ChoixDeck';
import { nouvellePartie, Table } from './Table';

type Ecran = { type: 'accueil' } | { type: 'bientot'; mode: Mode } | { type: 'table' } | { type: 'duel'; classee?: boolean } | { type: 'profil' } | { type: 'dojo' } | { type: 'choixLibre' } | { type: 'tutoriel' };

export function CrepusculeApp() {
  // Les images des cartes en ligne arrivent après le premier affichage : tout est redessiné.
  useImagesCartes();
  // Lien d'invitation (?salle=CODE) ou Duel en cours (F5) : on ouvre directement le Duel (chantier D).
  const [ecran, setEcran] = useState<Ecran>(() => (roomFromUrl() || duelEnCours() ? { type: 'duel' } : { type: 'accueil' }));
  const [index, setIndex] = useState(0);
  const [session, setSessionBrute] = useState<Session | null>(null);

  const setSession = (f: (s: Session) => Session) => setSessionBrute((s) => f(s ?? nouvellePartie()));
  const accueil = () => setEcran({ type: 'accueil' });

  const choisir = (mode: Mode) => {
    setIndex(MODES.indexOf(mode));
    if (mode.id === 'libre') {
      // Partie en cours : reprise ; sinon choix des decks d'abord.
      setEcran({ type: session ? 'table' : 'choixLibre' });
    } else if (mode.id === 'duel' || mode.id === 'classe') {
      // Duel en ligne et file classée (chantier D, src/net/).
      setEcran({ type: 'duel', classee: mode.id === 'classe' });
    } else if (mode.id === 'profil') {
      setEcran({ type: 'profil' });
    } else if (mode.id === 'dojo') {
      // Partie contre l'IA (chantier E, src/ai/Dojo.tsx).
      setEcran({ type: 'dojo' });
    } else if (mode.id === 'lecon') {
      // Tutoriel animé (chantier F, src/tutorial/Tutoriel.tsx).
      setEcran({ type: 'tutoriel' });
    } else {
      setEcran({ type: 'bientot', mode });
    }
  };

  if (ecran.type === 'choixLibre') {
    const jouer = (moi: string, lui: string) => {
      setSessionBrute(nouvellePartie(moi, lui));
      setEcran({ type: 'table' });
    };
    return <ChoixLibre jouer={jouer} retour={accueil} />;
  }
  if (ecran.type === 'table' && session) {
    const nouvelle = () => {
      setSessionBrute(null);
      setEcran({ type: 'choixLibre' });
    };
    return <Table session={session} setSession={setSession} accueil={accueil} nouvelle={nouvelle} />;
  }
  if (ecran.type === 'duel') return <Duel accueil={accueil} classee={ecran.classee} />;
  if (ecran.type === 'profil') return <EcranCompte retour={accueil} />;
  if (ecran.type === 'dojo') return <Dojo accueil={accueil} />;
  if (ecran.type === 'tutoriel') return <Tutoriel accueil={accueil} dojo={() => setEcran({ type: 'dojo' })} />;
  if (ecran.type === 'bientot') return <Bientot mode={ecran.mode} retour={accueil} />;
  return <Accueil index={index} setIndex={setIndex} choisir={choisir} />;
}
