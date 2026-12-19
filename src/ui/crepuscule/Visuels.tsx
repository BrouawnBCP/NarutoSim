// Contenu d'une carte « Crépuscule » : recto (nom, monogramme, DMG · POW · HP) ou dos (◎).
// Si une image locale existe (voir images.ts), elle remplace le rendu HTML. Le cadre (taille,
// bordure, inclinaison, lueur) reste à la charge de l'appelant, qui doit couper le débordement.

import type { CSSProperties } from 'react';
import { couleurCarte, defDe, INK, JAUNE, monogramme, nomAffiche, VERT } from './cartes';
import { imageCarte, imageDos } from './images';

export type Taille = 'petite' | 'moyenne' | 'grande';

const TAILLES: Record<Taille, { nom: number; bande: number; glyphe: number; stats: number }> = {
  petite: { nom: 10, bande: 28, glyphe: 26, stats: 11 },
  moyenne: { nom: 10, bande: 28, glyphe: 30, stats: 12 },
  grande: { nom: 13, bande: 34, glyphe: 44, stats: 14 },
};

const IMAGE: CSSProperties = { display: 'block', width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none', flexGrow: 1, minHeight: 0 };

/** Recto d'une carte. `pow` remplace la POW imprimée (modificateurs en jeu) ; `stats: false` la cache. */
export function Recto({ cardId, taille = 'petite', pow, stats = true }: { cardId: string | undefined; taille?: Taille; pow?: number; stats?: boolean }) {
  const d = defDe(cardId);
  const img = imageCarte(cardId);
  const t = TAILLES[taille];
  if (img) {
    const modifie = pow !== undefined && d?.pow !== undefined && pow !== d.pow;
    return (
      <>
        <img src={img} alt={nomAffiche(d)} draggable={false} style={IMAGE} />
        {modifie && (
          <div style={{ position: 'absolute', left: 4, bottom: 4, padding: '1px 6px', borderRadius: 8, background: INK, color: JAUNE, fontSize: t.stats, pointerEvents: 'none' }}>
            POW {pow}
          </div>
        )}
      </>
    );
  }
  return (
    <>
      <div style={{ background: couleurCarte(d), fontSize: t.nom, lineHeight: 1.2, padding: '3px 5px', height: t.bande, boxSizing: 'border-box', overflow: 'hidden', flexShrink: 0 }}>{nomAffiche(d)}</div>
      <div style={{ flexGrow: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: t.glyphe, color: couleurCarte(d) }}>{monogramme(d)}</div>
      {stats && (
        <div style={{ display: 'flex', justifyContent: 'space-around', fontSize: t.stats, padding: '3px 0', background: INK, flexShrink: 0 }}>
          <span>{d?.dmg ?? ''}</span>
          <span style={{ color: JAUNE }}>{pow ?? d?.pow ?? ''}</span>
          <span style={{ color: VERT }}>{d?.hp ?? ''}</span>
        </div>
      )}
    </>
  );
}

/** Dos d'une carte : image dos.png, sinon le symbole ◎ teinté. */
export function Dos({ teinte, taille = 24 }: { teinte: string; taille?: number }) {
  const img = imageDos();
  if (img) return <img src={img} alt="" draggable={false} style={IMAGE} />;
  return <div style={{ flexGrow: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: taille, color: teinte }}>◎</div>;
}
