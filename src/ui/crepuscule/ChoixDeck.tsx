// Choix du deck de départ (chantier D, partagé par le Duel et le mode Libre). Decks de démo de
// data/cards.json pour l'instant ; les decks construits viendront du chantier C.

import { useEffect, useState } from 'react';
import { demoDecks } from '../../game/catalog';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, EventailDos, FOND_ACCUEIL } from './Accueil';
import { couleurCarte, defDe, nomAffiche } from './cartes';
import { Scene } from './Scene';
import { Parchemin } from './Visuels';

/** `moi` : ton deck (Duel et Libre) ; `adversaire` : le deck d'en face en Libre. */
type Place = 'moi' | 'adversaire';
const CLES: Record<Place, string> = { moi: 'narutosimu.deck', adversaire: 'narutosimu.deck-adverse' };

/** Dernier deck choisi sur cet ordinateur (sinon le premier, ou le second pour l'adversaire). */
export function deckRetenu(place: Place): string {
  const decks = demoDecks();
  const id = localStorage.getItem(CLES[place]);
  return decks.find((d) => d.id === id)?.id ?? decks[place === 'moi' ? 0 : Math.min(1, decks.length - 1)]?.id ?? '';
}

export function retenirDeck(place: Place, id: string): void {
  localStorage.setItem(CLES[place], id);
}

export function ChoixDeck({ deck, setDeck, titre = 'Ton deck' }: { deck: string; setDeck: (id: string) => void; titre?: string }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ fontSize: 12 }}>{titre}</div>
      <div role="radiogroup" aria-label={titre} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        {demoDecks().map((d) => {
          const leader = defDe(d.leader);
          const choisi = d.id === deck;
          const total = Object.values(d.cards).reduce((a, n) => a + n, 0);
          return (
            <button
              key={d.id}
              type="button"
              role="radio"
              aria-checked={choisi}
              onClick={() => setDeck(d.id)}
              style={{
                font: 'inherit', cursor: 'pointer', textAlign: 'left', padding: '8px 12px', borderRadius: 8, minWidth: 180,
                border: `3px solid ${choisi ? '#d8541c' : 'rgba(107,58,42,.35)'}`,
                background: choisi ? 'rgba(240,138,44,.15)' : 'transparent', color: '#3a2218',
                display: 'flex', alignItems: 'center', gap: 10,
              }}
            >
              <span style={{ width: 14, height: 40, borderRadius: 4, background: couleurCarte(leader), flex: 'none' }} />
              <span>
                <span style={{ display: 'block', fontSize: 15 }}>{nomAffiche(leader)}</span>
                <span style={{ display: 'block', fontSize: 11, opacity: 0.75 }}>{d.name} · {total} cartes</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Mode Libre : choisir ton deck et celui d'en face avant d'ouvrir la table. */
export function ChoixLibre({ jouer, retour }: { jouer: (moi: string, adversaire: string) => void; retour: () => void }) {
  const [moi, setMoi] = useState(() => deckRetenu('moi'));
  const [lui, setLui] = useState(() => deckRetenu('adversaire'));
  const lancer = () => {
    retenirDeck('moi', moi);
    retenirDeck('adversaire', lui);
    jouer(moi, lui);
  };

  useEffect(() => {
    const surTouche = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        retour();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        lancer();
      }
    };
    window.addEventListener('keydown', surTouche);
    return () => window.removeEventListener('keydown', surTouche);
  });

  return (
    <Scene fond={FOND_ACCUEIL}>
      <div className="crep-ecran" style={{ background: FOND_ACCUEIL }}>
        <DecorAccueil />
        <EventailDos />
        <BandeauEncre titre="Libre" />
        <Parchemin style={{ left: 100, top: 160, width: 680, zIndex: 5 }} papier={{ padding: '16px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Choix des decks</div>
          <ChoixDeck deck={moi} setDeck={setMoi} titre="Ton deck (en bas)" />
          <ChoixDeck deck={lui} setDeck={setLui} titre="Deck adverse (en haut)" />
          <div style={{ display: 'flex', gap: 12 }}>
            <button style={bouton(true)} onClick={lancer}>Jouer</button>
            <button style={bouton(false)} onClick={retour}>Retour</button>
          </div>
        </Parchemin>
        <BandeauBas texte="Tu joues les deux côtés ; règles auto (pioche, phases), bac à sable dans le menu de la partie." />
        <AideClavier touches={[{ touche: 'Entrée', libelle: 'Jouer', action: lancer }, { touche: 'Échap', libelle: 'Retour', action: retour }]} />
      </div>
    </Scene>
  );
}

function bouton(principal: boolean) {
  return {
    font: 'inherit', fontSize: 15, padding: '8px 18px', borderRadius: 8, cursor: 'pointer',
    border: principal ? '2px solid #b8461c' : '2px solid #6b3a2a',
    background: principal ? 'linear-gradient(180deg,#f08a2c,#d8541c)' : 'transparent',
    color: principal ? '#fff' : '#4a2a1e',
  } as const;
}
