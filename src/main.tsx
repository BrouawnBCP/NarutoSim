import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// Police unique de l'interface « Crépuscule » : Potta One (licence OFL), servie avec le site.
import '@fontsource/potta-one';
import { isAllowedHost, OFFICIAL_URL } from './domainLock';
import './crepuscule.css';
import { NarutoApp } from './ui/crepuscule/NarutoApp';
import { lockPageScroll } from './ui/device';
import { ErrorBoundary } from './ui/ErrorBoundary';

// L'ancienne interface d'OPSimu (App.tsx et ses feuilles de style) n'est plus montée : la nouvelle
// interface « Crépuscule » (src/ui/crepuscule/) la remplace écran par écran. Voir docs/ORGANISATION.md.

// Téléphone : page immobile sous le doigt.
lockPageScroll();

// Le serveur de développement reste utilisable depuis n'importe quelle adresse (réseau local).
const allowed = !import.meta.env.PROD || isAllowedHost(window.location.hostname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {allowed ? (
      <ErrorBoundary>
        <NarutoApp />
      </ErrorBoundary>
    ) : (
      <p style={{ padding: '2rem', textAlign: 'center', color: '#fff' }}>
        Cette copie n'est pas autorisée. Le site officiel : <a href={OFFICIAL_URL}>{OFFICIAL_URL}</a>
      </p>
    )}
  </StrictMode>,
);
