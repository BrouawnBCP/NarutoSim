// Écran de secours : sans lui, la moindre erreur d'affichage laisse une page blanche.

import { Component, type ReactNode } from 'react';
import { clearSession, loadSession } from '../net/session';
import { copyText } from './clipboard';

interface State {
  error: Error | null;
  copied: boolean;
}

export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    // Partie gardée pour la reprise : si elle est la cause du plantage, il faut pouvoir l'abandonner.
    const saved = loadSession() !== null;
    const detail = `${error.message}\n${error.stack ?? ''}`;
    return (
      <div className="crash-screen" role="alert">
        <h1>Une erreur est survenue</h1>
        <p>La page n'a pas pu s'afficher. Recharge-la : une partie en ligne en cours est gardée.</p>
        <div className="crash-actions">
          <button className="primary" onClick={() => location.reload()}>
            Recharger la page
          </button>
          {saved && (
            <button
              onClick={() => {
                clearSession();
                location.assign(location.pathname);
              }}
            >
              Abandonner la partie
            </button>
          )}
          <button onClick={() => void copyText(detail, "Copie le détail de l'erreur :").then((ok) => this.setState({ copied: ok }))}>
            {copied ? 'Détail copié' : "Copier le détail de l'erreur"}
          </button>
        </div>
        <pre translate="no">{error.message}</pre>
      </div>
    );
  }
}
