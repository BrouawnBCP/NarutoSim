// Écran tactile : à l'appui long, la carte en grand avec son texte et, à côté, les options du
// menu (celles du clic droit sur PC).

import type { GameState } from '../legacy-op/game/types';
import { CardPreview } from './CardPreview';
import type { MenuRequest } from './ContextMenu';

export function CardSheet({
  state,
  imageId,
  cardId,
  menu,
  onClose,
}: {
  /** En partie : pour l'illustration choisie par les joueurs. */
  state?: GameState;
  /** Hors partie : illustration à montrer. */
  imageId?: string;
  cardId: string | null;
  menu: MenuRequest | null;
  onClose: () => void;
}) {
  // Illustration choisie par l'un des joueurs pour cette carte, sinon celle de base.
  const art = imageId ?? (cardId ? state?.players.p1.arts?.[cardId] ?? state?.players.p2.arts?.[cardId] : undefined);
  return (
    <div className="card-sheet" onClick={onClose} onContextMenu={(e) => e.preventDefault()}>
      {cardId && (
        // Toucher le texte (pour le faire défiler) ne ferme pas la fiche.
        <div className="card-sheet-card" onClick={(e) => e.stopPropagation()}>
          <CardPreview cardId={cardId} imageId={art} />
        </div>
      )}
      <div className="card-sheet-actions" role="menu">
        {menu?.title && <div className="context-menu-title">{menu.title}</div>}
        {menu?.items.map((item) => (
          <button
            key={item.label}
            role="menuitem"
            onClick={() => {
              onClose();
              item.onSelect();
            }}
          >
            {item.label}
          </button>
        ))}
        <button className="card-sheet-close" onClick={onClose}>
          Fermer
        </button>
      </div>
    </div>
  );
}
