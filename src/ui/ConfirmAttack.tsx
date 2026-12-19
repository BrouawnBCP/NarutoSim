import { getCard } from '../cards/cardData';
import type { GameState } from '../legacy-op/game/types';
import { currentPower } from '../legacy-op/rules/cardRules';
import { isTouchDevice } from './device';
import { Dock, Thumb } from './RulesUI';

/** « Attaquer X ? » : la cible choisie doit être confirmée avant de déclarer l'attaque. */
export function ConfirmAttack({
  state,
  attacker,
  target,
  onHover,
  onConfirm,
  onCancel,
}: {
  state: GameState;
  attacker: string;
  target: string;
  onHover: (cardId: string | null) => void;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const name = (uid: string) => getCard(state.cards[uid].cardId)?.name ?? '';
  // PC : bandeau fin entre les tapis, qui laisse voir les cibles. Téléphone : fenêtre en bas.
  const banner = !isTouchDevice();
  return (
    <Dock title="Attaquer cette cible ?" targeting={banner} battle={state}>
      <div className="effect-head">
        <Thumb state={state} uid={target} onHover={onHover} />
        <div>
          {banner ? (
            <p className="effect-text" title="Clique une autre cible pour en changer.">
              {`Attaquer ${name(target)} (${currentPower(state, state.cards[attacker])} contre ${currentPower(state, state.cards[target])}) ?`}
            </p>
          ) : (
            <>
              <strong>{name(target)}</strong>
              <p className="effect-text">
                Attaquant : {name(attacker)} ({currentPower(state, state.cards[attacker])}) contre {currentPower(state, state.cards[target])}.
              </p>
              <p className="effect-text">Clique une autre cible pour en changer.</p>
            </>
          )}
        </div>
      </div>
      <div className="modal-actions">
        <button className="lobby-lock" data-shortcut="confirm" onClick={onConfirm} autoFocus>
          Attaquer
        </button>
        <button className="vs-second" data-shortcut="cancel" onClick={onCancel}>
          Annuler
        </button>
      </div>
    </Dock>
  );
}
