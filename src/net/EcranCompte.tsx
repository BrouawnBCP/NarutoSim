// Écran « Profil » (chantier D) : connexion / inscription, profil du joueur (cote, rang, historique)
// et classement des parties classées.

import { useEffect, useState, type FormEvent } from 'react';
import { demoDecks } from '../game/catalog';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, EventailDos, FOND_ACCUEIL } from '../ui/crepuscule/Accueil';
import { defDe, nomAffiche } from '../ui/crepuscule/cartes';
import { Scene } from '../ui/crepuscule/Scene';
import { Parchemin } from '../ui/crepuscule/Visuels';
import { connecter, deconnecter, inscrire, lireClassement, lireProfil, useCompte, type Joueur, type LigneHistorique, type Profil } from './api';

/** Nom affiché d'un deck de démo : son Leader. */
export function nomDeck(id: string | null): string {
  const d = id ? demoDecks().find((x) => x.id === id) : undefined;
  return d ? nomAffiche(defDe(d.leader)) : '—';
}

const titre = { fontSize: 28, color: 'var(--encre-rouge)' } as const;

/** Connexion ou création de compte (pseudo + mot de passe). */
export function FormulaireCompte({ note }: { note?: string }) {
  const [creation, setCreation] = useState(false);
  const [pseudo, setPseudo] = useState('');
  const [motDePasse, setMotDePasse] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState(false);
  const { indisponible } = useCompte();

  const envoyer = (e: FormEvent) => {
    e.preventDefault();
    setErreur(null);
    setEnvoi(true);
    (creation ? inscrire : connecter)(pseudo.trim(), motDePasse)
      .catch((err: Error) => setErreur(err.message))
      .finally(() => setEnvoi(false));
  };

  return (
    <form onSubmit={envoyer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={titre}>{creation ? 'Créer un compte' : 'Connexion'}</div>
      {note && <div style={{ fontSize: 13, lineHeight: 1.5 }}>{note}</div>}
      <input
        autoFocus
        className="crep-champ"
        style={{ fontSize: 18, padding: '8px 12px' }}
        placeholder="Pseudo"
        autoComplete="username"
        value={pseudo}
        maxLength={20}
        onChange={(e) => setPseudo(e.target.value)}
      />
      <input
        className="crep-champ"
        style={{ fontSize: 18, padding: '8px 12px' }}
        type="password"
        placeholder="Mot de passe"
        autoComplete={creation ? 'new-password' : 'current-password'}
        value={motDePasse}
        onChange={(e) => setMotDePasse(e.target.value)}
      />
      {creation && <div style={{ fontSize: 11, opacity: 0.8 }}>3 à 20 lettres ou chiffres pour le pseudo, 8 caractères au moins pour le mot de passe. Pas d'adresse e-mail : note bien ton mot de passe.</div>}
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <button type="submit" className="crep-bouton-principal" disabled={envoi || !pseudo.trim() || !motDePasse}>
          {creation ? 'Créer' : 'Se connecter'}
        </button>
        <button type="button" className="crep-bouton-papier" onClick={() => (setCreation(!creation), setErreur(null))}>
          {creation ? "J'ai déjà un compte" : 'Créer un compte'}
        </button>
      </div>
      {(erreur || indisponible) && <div style={{ fontSize: 12, color: '#b3261e' }}>{erreur ?? 'Serveur des comptes injoignable pour le moment.'}</div>}
    </form>
  );
}

function LigneHisto({ p }: { p: LigneHistorique }) {
  const etat =
    p.resultat === 'victoire' ? 'Victoire' : p.resultat === 'defaite' ? 'Défaite' : p.statut === 'contestee' ? 'Contestée' : p.statut === 'abandonnee' ? 'Abandonnée' : 'En cours';
  return (
    <div style={{ display: 'flex', gap: 10, fontSize: 12, padding: '3px 0', borderBottom: '1px solid rgba(107,90,58,.25)' }}>
      <span style={{ width: 64, color: p.resultat === 'victoire' ? '#2f6b2a' : p.resultat === 'defaite' ? '#b3261e' : undefined }}>{etat}</span>
      <span style={{ width: 54, opacity: 0.75 }}>{p.mode === 'classee' ? 'Classée' : 'Classique'}</span>
      <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {nomDeck(p.deck)} contre {p.adversaire} ({nomDeck(p.deckAdverse)})
      </span>
      <span style={{ width: 34, textAlign: 'right' }}>{p.delta === null ? '' : p.delta > 0 ? `+${p.delta}` : p.delta}</span>
      <span style={{ width: 44, textAlign: 'right', opacity: 0.7 }}>{new Date(p.le).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })}</span>
    </div>
  );
}

function MonProfil({ joueur }: { joueur: Joueur }) {
  const [profil, setProfil] = useState<Profil | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    lireProfil(joueur.pseudo).then(setProfil, (e: Error) => setErreur(e.message));
  }, [joueur.pseudo, joueur.cote]);
  const j = profil?.joueur ?? joueur;
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
        <div style={titre}>{j.pseudo}</div>
        <button className="crep-bouton-papier" style={{ marginLeft: 'auto' }} onClick={() => void deconnecter()}>
          Se déconnecter
        </button>
      </div>
      <div style={{ display: 'flex', gap: 22, fontSize: 14 }}>
        <span>Cote <b style={{ fontSize: 20 }}>{j.cote}</b></span>
        <span>Rang {profil?.rang ? `${profil.rang}ᵉ` : '—'}</span>
        <span>
          {j.victoires} V · {j.defaites} D en classée
        </span>
      </div>
      <div style={{ fontSize: 13, marginTop: 4 }}>Dernières parties</div>
      <div style={{ maxHeight: 250, overflowY: 'auto' }}>
        {profil?.parties.length ? profil.parties.map((p) => <LigneHisto key={p.id} p={p} />) : <div style={{ fontSize: 12, opacity: 0.75 }}>{erreur ?? (profil ? 'Aucune partie pour le moment.' : 'Chargement…')}</div>}
      </div>
    </>
  );
}

export function Classement({ moi }: { moi?: number }) {
  const [joueurs, setJoueurs] = useState<Joueur[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  useEffect(() => {
    lireClassement().then(setJoueurs, (e: Error) => setErreur(e.message));
  }, []);
  return (
    <>
      <div style={titre}>Classement</div>
      <div style={{ maxHeight: 380, overflowY: 'auto' }}>
        {joueurs?.length ? (
          joueurs.map((j, i) => (
            <div key={j.id} style={{ display: 'flex', gap: 10, fontSize: 13, padding: '3px 0', borderBottom: '1px solid rgba(107,90,58,.25)', color: j.id === moi ? 'var(--encre-rouge)' : undefined }}>
              <span style={{ width: 26, textAlign: 'right' }}>{i + 1}</span>
              <span style={{ flex: 1 }}>{j.pseudo}</span>
              <span style={{ width: 60, opacity: 0.75 }}>
                {j.victoires}-{j.defaites}
              </span>
              <span style={{ width: 40, textAlign: 'right' }}>{j.cote}</span>
            </div>
          ))
        ) : (
          <div style={{ fontSize: 12, opacity: 0.75 }}>{erreur ?? (joueurs ? 'Personne n’a encore joué de partie classée.' : 'Chargement…')}</div>
        )}
      </div>
    </>
  );
}

export function EcranCompte({ retour }: { retour: () => void }) {
  const { joueur, charge } = useCompte();
  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Escape') retour();
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  }, [retour]);

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre="Profil" />
        <Parchemin style={{ left: 60, top: 150, width: 640, zIndex: 5 }} papier={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!charge ? <div style={{ fontSize: 13 }}>Chargement…</div> : joueur ? <MonProfil joueur={joueur} /> : <FormulaireCompte note="Un compte garde ton historique de parties et ta cote en partie classée." />}
        </Parchemin>
        <Parchemin style={{ left: 740, top: 150, width: 440, zIndex: 5 }} papier={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Classement moi={joueur?.id} />
        </Parchemin>
        <BandeauBas texte="Cote Elo : elle monte quand tu gagnes une partie classée, plus vite contre un joueur mieux classé." />
        <AideClavier touches={[{ touche: 'Échap', libelle: 'Retour', action: retour }]} />
      </div>
    </Scene>
  );
}
