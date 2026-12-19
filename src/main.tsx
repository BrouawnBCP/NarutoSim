import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installImageFallback } from './cards/cardData';
import { isAllowedHost, OFFICIAL_URL } from './domainLock';
import { startTranslation } from './i18n';
import './assets/polices/polices.css';
import './styles.css';
import './horizon.css';
import './horizon-site.css';
import './builder.css';
import './mobile.css';
import { RotatePrompt } from './ui/RotatePrompt';
import { lockPageScroll, watchNotchSide } from './ui/device';
import './ui/siteBackground';
import { ErrorBoundary } from './ui/ErrorBoundary';

// Une illustration alternative introuvable (image pas encore publiée) affiche l'illustration de base.
installImageFallback();
// Téléphone : page immobile sous le doigt, et côté de l'encoche.
lockPageScroll();
watchNotchSide();
// Affiche la page dans la langue choisie (traduction visuelle seulement).
startTranslation();

// Le serveur de développement reste utilisable depuis n'importe quelle adresse (réseau local).
const allowed = !import.meta.env.PROD || isAllowedHost(window.location.hostname);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {allowed ? (
      <>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
        <RotatePrompt />
      </>
    ) : (
      <p style={{ padding: '2rem', textAlign: 'center' }}>
        Cette copie n'est pas autorisée. Le site officiel : <a href={OFFICIAL_URL}>{OFFICIAL_URL}</a>
      </p>
    )}
  </StrictMode>,
);
