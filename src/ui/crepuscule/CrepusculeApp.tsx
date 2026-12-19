// Application « Crépuscule » : accueil (choix du mode), écrans « bientôt » et table de jeu Libre.
// La partie Libre est gardée quand on revient à l'accueil : « Libre » la reprend.

import { useState } from 'react';
import type { Session } from '../../game/history';
import { useImagesCartes } from './images';
import { Accueil, Bientot, MODES, type Mode } from './Accueil';
import { nouvellePartie, Table } from './Table';

type Ecran = { type: 'accueil' } | { type: 'bientot'; mode: Mode } | { type: 'table' };

export function CrepusculeApp() {
  // Les images des cartes en ligne arrivent après le premier affichage : tout est redessiné.
  useImagesCartes();
  const [ecran, setEcran] = useState<Ecran>({ type: 'accueil' });
  const [index, setIndex] = useState(0);
  const [session, setSessionBrute] = useState<Session | null>(null);

  const setSession = (f: (s: Session) => Session) => setSessionBrute((s) => f(s ?? nouvellePartie()));
  const accueil = () => setEcran({ type: 'accueil' });

  const choisir = (mode: Mode) => {
    setIndex(MODES.indexOf(mode));
    if (mode.id === 'libre') {
      if (!session) setSessionBrute(nouvellePartie());
      setEcran({ type: 'table' });
    } else {
      setEcran({ type: 'bientot', mode });
    }
  };

  if (ecran.type === 'table' && session) return <Table session={session} setSession={setSession} accueil={accueil} />;
  if (ecran.type === 'bientot') return <Bientot mode={ecran.mode} retour={accueil} />;
  return <Accueil index={index} setIndex={setIndex} choisir={choisir} />;
}
