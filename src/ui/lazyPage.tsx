// Pages chargées à la demande : leur code n'est téléchargé qu'à la première ouverture.

import { lazy, Suspense, type ComponentType } from 'react';

/** Après une mise à jour du site, les anciens fichiers n'existent plus : seul un rechargement aide. */
function LoadFailed() {
  return (
    <div className="app">
      <p className="error">Cette page n'a pas pu se charger.</p>
      <button onClick={() => location.reload()}>Recharger la page</button>
    </div>
  );
}

export function lazyPage<P extends object>(load: () => Promise<ComponentType<P>>) {
  const Page = lazy(async () => ({ default: await load().catch(() => LoadFailed as ComponentType<P>) }));
  return function LazyPage(props: P) {
    return (
      <Suspense
        fallback={
          <div className="app">
            <p className="status">Chargement…</p>
          </div>
        }
      >
        {/* Types de React.lazy trop étroits pour un composant générique. */}
        <Page {...(props as any)} />
      </Suspense>
    );
  };
}
