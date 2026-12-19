import { getCard } from '../cards/cardData';
import type { GameState } from '../legacy-op/game/types';
import { isTouchDevice } from './device';
import { Dock, Thumb } from './RulesUI';

/** Mode assisté : « Jouer X (coût N) ? » avant de jouer une carte de sa main. */
export function ConfirmPlay({
  state,
  uid,
  onHover,
  onConfirm,
  onCancel,
}: {
  state: GameState;
  uid: string;
  onHover: (cardId: string | null) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const data = getCard(state.cards[uid]?.cardId ?? '');
  const verb = data?.category === 'event' ? 'Activer l’Événement' : data?.category === 'stage' ? 'Jouer le Terrain' : 'Jouer le Personnage';
  // PC : bandeau fin entre les tapis (le titre y est repris dans la phrase). Téléphone : fenêtre en bas.
  const banner = !isTouchDevice();
  return (
    <Dock title={`${verb} ?`} targeting={banner} battle={state}>
      <div className="effect-head">
        <Thumb state={state} uid={uid} onHover={onHover} />
        <div>
          <strong>{data?.name}</strong>
          <p className="effect-text">
            {banner ? `${verb} ? Coût ${data?.cost ?? 0}.` : `Coût ${data?.cost ?? 0} : payé avec tes DON!! actives.`}
          </p>
        </div>
      </div>
      <div className="modal-actions">
        <button className="lobby-lock" data-shortcut="confirm" onClick={onConfirm} autoFocus>
          Confirmer
        </button>
        <button className="vs-second" data-shortcut="cancel" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </Dock>
  );
}
