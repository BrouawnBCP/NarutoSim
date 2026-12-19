// Scène fixe de 1280 × 720 (taille des maquettes), mise à l'échelle pour remplir la fenêtre en
// gardant le ratio. Les bandes autour reprennent le dégradé de fond de l'écran.

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

export const LARGEUR = 1280;
export const HAUTEUR = 720;

interface SceneInfo {
  /** Convertit des coordonnées d'écran (clientX / clientY) en pixels de la scène. */
  versScene: (x: number, y: number) => { x: number; y: number };
}

const SceneContext = createContext<SceneInfo>({ versScene: (x, y) => ({ x, y }) });

export const useScene = () => useContext(SceneContext);

function echelleFenetre(): number {
  return Math.min(window.innerWidth / LARGEUR, window.innerHeight / HAUTEUR);
}

export function Scene({ fond, children }: { fond: string; children: ReactNode }) {
  const [echelle, setEchelle] = useState(echelleFenetre);
  const scene = useRef<HTMLDivElement>(null);
  const echelleRef = useRef(echelle);
  echelleRef.current = echelle;

  useLayoutEffect(() => setEchelle(echelleFenetre()), []);
  useEffect(() => {
    const surRedimension = () => setEchelle(echelleFenetre());
    window.addEventListener('resize', surRedimension);
    window.addEventListener('orientationchange', surRedimension);
    return () => {
      window.removeEventListener('resize', surRedimension);
      window.removeEventListener('orientationchange', surRedimension);
    };
  }, []);

  const info = useRef<SceneInfo>({
    versScene: (x, y) => {
      const r = scene.current?.getBoundingClientRect();
      if (!r) return { x, y };
      return { x: (x - r.left) / echelleRef.current, y: (y - r.top) / echelleRef.current };
    },
  });

  return (
    <div className="crep-fenetre" style={{ background: fond }}>
      <div
        ref={scene}
        className="crep-scene"
        style={{ width: LARGEUR, height: HAUTEUR, transform: `translate(-50%, -50%) scale(${echelle})` }}
      >
        <SceneContext.Provider value={info.current}>{children}</SceneContext.Provider>
      </div>
    </div>
  );
}
