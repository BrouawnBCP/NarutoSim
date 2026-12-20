// Mode Dojo (chantier E) : partie contre l'IA sur la table Crépuscule, en mode assisté.
// Tu joues en bas (p1), l'IA en haut (p2). La table est utilisée comme en Duel (`enLigne`) : tu
// n'agis que pour ton camp, la main et les Soutiens de l'IA restent cachés ; ses gestes arrivent
// avec un petit délai pour qu'on puisse les suivre. « Annuler » revient à ton dernier geste.

import { useEffect, useRef, useState } from 'react';
import { dispatch, undo, type Session } from '../game/history';
import { applyAction } from '../game/reducer';
import type { GameAction } from '../game/actions';
import type { GameState, PlayerId } from '../game/types';
import { AideClavier, BandeauBas, BandeauEncre, DecorAccueil, EventailDos, FOND_ACCUEIL } from '../ui/crepuscule/Accueil';
import { ChoixDeck, deckRetenu, retenirDeck } from '../ui/crepuscule/ChoixDeck';
import { Scene } from '../ui/crepuscule/Scene';
import { nouvellePartie, Table, type EnLigne } from '../ui/crepuscule/Table';
import { Parchemin } from '../ui/crepuscule/Visuels';
import { choisirAction, NIVEAUX_IA, type NiveauIA } from './ia';

const MOI: PlayerId = 'p1';
const IA: PlayerId = 'p2';
const CLE_NIVEAU = 'narutosimu.dojo-niveau';

/** Délai avant chaque geste de l'IA (ms) : un peu plus long pour les gestes qui changent la table. */
function delai(a: GameAction): number {
  if (a.type === 'passResponse') return 700;
  if (a.type === 'chooseCards' || a.type === 'mulligan' || a.type === 'chooseFirst') return 900;
  return 1100;
}

/** Partie gardée quand on revient à l'accueil (reprise depuis l'écran du Dojo). */
let partieGardee: { session: Session; niveau: NiveauIA } | null = null;

function niveauRetenu(): NiveauIA {
  const v = localStorage.getItem(CLE_NIVEAU);
  return NIVEAUX_IA.some((n) => n.id === v) ? (v as NiveauIA) : 'facile';
}

export function Dojo({ accueil }: { accueil: () => void }) {
  const [partie, setPartie] = useState<{ session: Session; niveau: NiveauIA } | null>(null);
  if (!partie) {
    return (
      <ChoixDojo
        reprendre={partieGardee && !partieGardee.session.state.gameOver ? () => setPartie(partieGardee) : undefined}
        jouer={(moi, lui, niveau) => {
          let { state } = nouvellePartie(moi, lui);
          state = applyAction(state, { type: 'setName', player: IA, name: `IA (${NIVEAUX_IA.find((n) => n.id === niveau)?.libelle})` });
          setPartie({ session: { state, past: [] }, niveau });
        }}
        retour={accueil}
      />
    );
  }
  return <PartieDojo partie={partie} setPartie={setPartie} accueil={accueil} />;
}

function PartieDojo({
  partie,
  setPartie,
  accueil,
}: {
  partie: { session: Session; niveau: NiveauIA };
  setPartie: (p: { session: Session; niveau: NiveauIA } | null) => void;
  accueil: () => void;
}) {
  const [session, setSessionBrute] = useState(partie.session);
  const setSession = (f: (s: Session) => Session) => setSessionBrute((s) => f(s));
  const state = session.state;
  const niveau = partie.niveau;
  partieGardee = { session, niveau };

  // Tour de l'IA : un geste à la fois, après un délai ; abandonné si la table a changé entre-temps.
  const enCours = useRef<GameState | null>(null);
  const [reflechit, setReflechit] = useState(false);
  useEffect(() => {
    const a = choisirAction(state, IA, niveau);
    setReflechit(!!a);
    if (!a) return;
    enCours.current = state;
    const t = window.setTimeout(() => {
      setSession((s) => (s.state === enCours.current ? dispatch(s, a) : s));
    }, delai(a));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  const enLigne: EnLigne = {
    moi: MOI,
    envoyer: (actions) => setSession((s) => actions.reduce((acc, a) => dispatch(acc, a), s)),
    // Revenir à ton dernier geste : on défait aussi les gestes de l'IA qui l'ont suivi.
    demanderAnnulation: () =>
      setSession((s) => {
        let t = undo(s);
        while (t.past.length && choisirAction(t.state, IA, 'normal', () => 0.99) !== null) t = undo(t);
        return t;
      }),
  };

  const fin = state.gameOver;
  return (
    <Table session={session} setSession={setSession} accueil={accueil} enLigne={enLigne}>
      {reflechit && !fin && <Reflexion state={state} />}
      {fin && (
        <Parchemin style={{ left: 440, top: 250, width: 400, zIndex: 40 }} papier={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ fontSize: 30, lineHeight: 1, color: 'var(--encre-rouge)' }}>{fin.winner === MOI ? 'Victoire !' : 'Défaite…'}</div>
          <div style={{ fontSize: 12, lineHeight: 1.4 }}>{fin.reason}</div>
          <div style={{ display: 'flex', gap: 12 }}>
            <button className="crep-bouton-principal" onClick={() => setPartie(null)}>
              Rejouer
            </button>
            <button className="crep-bouton-papier" onClick={accueil}>
              Accueil
            </button>
          </div>
        </Parchemin>
      )}
    </Table>
  );
}

/** Indicateur « l'IA réfléchit » (au-dessus de sa main) : ce qu'elle est en train de décider. */
function Reflexion({ state }: { state: GameState }) {
  const quoi = state.pending?.[0]?.player === IA
    ? 'choisit'
    : state.window?.player === IA
      ? state.window.kind === 'attack' ? 'pense à riposter' : 'pense à répondre'
      : state.turn.firstPlayer ? 'réfléchit' : 'se prépare';
  return (
    <div
      className="crep-etiquette"
      role="status"
      aria-live="polite"
      style={{ position: 'absolute', left: 24, top: 122, padding: '4px 10px', fontSize: 12, zIndex: 30, pointerEvents: 'none', display: 'flex', alignItems: 'center', gap: 6 }}
    >
      <style>{`
        @keyframes dojo-point { 0%, 80%, 100% { opacity: 0.25; } 40% { opacity: 1; } }
        .dojo-point { display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: #f7c21b; animation: dojo-point 1.2s infinite; }
        @media (prefers-reduced-motion: reduce) { .dojo-point { animation: none; opacity: 0.8; } }
      `}</style>
      <span>L'IA {quoi}</span>
      {[0, 1, 2].map((i) => (
        <span key={i} className="dojo-point" style={{ animationDelay: `${i * 0.2}s` }} />
      ))}
    </div>
  );
}

/** Choix des decks et du niveau avant d'entrer au Dojo. */
function ChoixDojo({
  jouer,
  retour,
  reprendre,
}: {
  jouer: (moi: string, lui: string, niveau: NiveauIA) => void;
  retour: () => void;
  reprendre?: () => void;
}) {
  const [moi, setMoi] = useState(() => deckRetenu('moi'));
  const [lui, setLui] = useState(() => deckRetenu('adversaire'));
  const [niveau, setNiveau] = useState(niveauRetenu);
  const lancer = () => {
    retenirDeck('moi', moi);
    retenirDeck('adversaire', lui);
    localStorage.setItem(CLE_NIVEAU, niveau);
    jouer(moi, lui, niveau);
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
        <BandeauEncre titre="Dojo" />
        <Parchemin style={{ left: 100, top: 130, width: 680, zIndex: 5 }} papier={{ padding: '16px 24px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ fontSize: 28, color: 'var(--encre-rouge)' }}>Contre l'IA</div>
          <ChoixDeck deck={moi} setDeck={setMoi} titre="Ton deck (en bas)" />
          <ChoixDeck deck={lui} setDeck={setLui} titre="Deck de l'IA (en haut)" />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ fontSize: 12 }}>Niveau</div>
            <div role="radiogroup" aria-label="Niveau" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {NIVEAUX_IA.map((n) => (
                <button key={n.id} type="button" role="radio" aria-checked={n.id === niveau} onClick={() => setNiveau(n.id)} className="crep-choix-deck">
                  <span>
                    <span style={{ display: 'block', fontSize: 15 }}>{n.libelle}</span>
                    <span style={{ display: 'block', fontSize: 11, opacity: 0.75 }}>{n.description}</span>
                  </span>
                </button>
              ))}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <button className="crep-bouton-principal" onClick={lancer}>
              Jouer
            </button>
            {reprendre && (
              <button className="crep-bouton-papier" onClick={reprendre}>
                Reprendre la partie
              </button>
            )}
            <button className="crep-bouton-papier" onClick={retour}>
              Retour
            </button>
          </div>
        </Parchemin>
        <BandeauBas texte="Tu joues en bas, l'IA en haut, avec les règles auto." />
        <AideClavier
          touches={[
            { touche: 'Entrée', libelle: 'Jouer', action: lancer },
            { touche: 'Échap', libelle: 'Retour', action: retour },
          ]}
        />
      </div>
    </Scene>
  );
}
