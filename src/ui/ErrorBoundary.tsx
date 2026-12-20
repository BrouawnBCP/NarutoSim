// Écran de secours : sans lui, la moindre erreur d'affichage laisse une page blanche.

import { Component, type CSSProperties, type ReactNode } from 'react';
import { duelEnCours, oublierDuel } from '../net/Duel';
import { copyText } from './clipboard';

interface State {
  error: Error | null;
  copied: boolean;
}

const ECRAN: CSSProperties = {
  position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12,
  padding: 24, overflow: 'auto', textAlign: 'center', background: '#140e16', color: '#fff4de', fontFamily: "'Potta One', sans-serif",
};
const BOUTON: CSSProperties = { font: "13px 'Potta One', sans-serif", padding: '6px 14px', borderRadius: 9, border: '2px solid #fff4de', background: 'transparent', color: '#fff', cursor: 'pointer' };

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    // Duel gardé pour la reprise : s'il est la cause du plantage, il faut pouvoir l'abandonner.
    const saved = duelEnCours();
    const detail = `${error.message}\n${error.stack ?? ''}`;
    return (
      <div style={ECRAN} role="alert">
        <h1 style={{ margin: 0, fontWeight: 'normal' }}>Une erreur est survenue</h1>
        <p style={{ margin: 0 }}>La page n'a pas pu s'afficher. Recharge-la : un Duel en cours est gardé.</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8 }}>
          <button style={{ ...BOUTON, border: 0, background: 'linear-gradient(100deg,#c8341c,#e88a1a)' }} onClick={() => location.reload()}>
            Recharger la page
          </button>
          {saved && (
            <button
              style={BOUTON}
              onClick={() => {
                oublierDuel();
                location.assign(location.pathname);
              }}
            >
              Abandonner le Duel
            </button>
          )}
          <button style={BOUTON} onClick={() => void copyText(detail, "Copie le détail de l'erreur :").then((ok) => this.setState({ copied: ok }))}>
            {copied ? 'Détail copié' : "Copier le détail de l'erreur"}
          </button>
        </div>
        <pre translate="no" style={{ maxWidth: 'min(640px, 100%)', margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, opacity: 0.6 }}>
          {error.message}
        </pre>
      </div>
    );
  }
}
