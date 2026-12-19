// Fenêtre pour regarder le dessus de son deck, chercher dans tout son deck ou parcourir sa
// défausse, et y déplacer des cartes (main, défausse, dessus / dessous du deck, jouer).
// Sert aux effets que l'assistant ne sait pas résoudre seul (« look at 2 cards… », recherches).

import { useState } from 'react';
import { getCard } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import type { GameState, PlayerId, ZoneId } from '../legacy-op/game/types';
import { Dock, Thumb } from './RulesUI';
import { CardSheet } from './CardSheet';
import type { MenuItem, MenuRequest } from './ContextMenu';
import { isTouchDevice } from './device';

export type PileMode = 'top' | 'deck' | 'trash';

const TITLES: Record<PileMode, string> = {
  top: 'Dessus du deck',
  deck: 'Chercher dans le deck',
  trash: 'Défausse',
};

export function PileBrowser({
  state,
  me,
  owner = me,
  mode,
  initialCount,
  dispatch,
  onHover,
  onClose,
}: {
  state: GameState;
  me: PlayerId;
  /** Joueur dont on regarde la pile : la défausse adverse se consulte sans pouvoir y toucher. */
  owner?: PlayerId;
  mode: PileMode;
  /** Dessus du deck : nombre de cartes regardées (« Look at 2 cards » → 2) ; 1 par défaut. */
  initialCount?: number;
  dispatch: (action: GameAction) => void;
  onHover: (cardId: string | null) => void;
  onClose: () => void;
}) {
  // Jamais plus de cartes que l'effet n'en montre : 1 par défaut, sinon le nombre de « Look at X cards ».
  const [count, setCount] = useState(mode === 'top' ? initialCount ?? 1 : 0);
  const [picked, setPicked] = useState<string[]>([]);
  const readOnly = owner !== me;
  const zones = state.players[owner].zones;
  const pile = mode === 'trash' ? [...zones.trash].reverse() : mode === 'top' ? zones.deck.slice(0, count) : zones.deck;
  const selected = picked.filter((u) => pile.includes(u));

  const toggle = (uid: string) => setPicked((p) => (p.includes(uid) ? p.filter((u) => u !== uid) : [...p, uid]));

  /** Carte regardée de près (appui long). */
  const [peek, setPeek] = useState<string | null>(null);

  const move = (to: ZoneId, extra: { index?: number; faceUp?: boolean } = {}, uids = selected) => {
    // Vers le dessus du deck : en ordre inverse, pour que la première carte choisie finisse en haut.
    const order = extra.index === 0 ? [...uids].reverse() : uids;
    for (const uid of order) dispatch({ type: 'moveCard', uid, to: { player: me, zone: to }, ...extra });
    // Les cartes qui quittent le dessus ne sont pas remplacées par les suivantes.
    if (mode === 'top' && !(to === 'deck' && extra.index === 0)) setCount((c) => Math.max(0, c - uids.length));
    setPicked([]);
  };

  /** « Jouer » : Personnage, Terrain, ou Événement (directement en défausse). */
  const play = (uids = selected) => {
    for (const uid of uids) {
      const category = getCard(state.cards[uid].cardId)?.category;
      const to: ZoneId = category === 'stage' ? 'stage' : category === 'event' ? 'trash' : 'characters';
      dispatch({ type: 'moveCard', uid, to: { player: me, zone: to } });
    }
    if (mode === 'top') setCount((c) => Math.max(0, c - uids.length));
    setPicked([]);
  };

  /** Montre les cartes choisies aux deux joueurs (journal, et panneau de l'effet en cours). */
  const reveal = (uids = selected) => {
    if (uids.length) dispatch({ type: 'applyEffect', player: me, op: { op: 'reveal', uids } });
  };

  /** Appui long : les mêmes actions que sous les cartes, pour la seule carte touchée. */
  const cardMenu = (uid: string): MenuRequest => {
    const one = [uid];
    const items: MenuItem[] = [
      ...(mode === 'trash'
        ? []
        : [
            { label: 'Révéler et prendre en main', onSelect: () => { reveal(one); move('hand', {}, one); } },
            { label: 'Révéler', onSelect: () => reveal(one) },
          ]),
      { label: 'En main', onSelect: () => move('hand', {}, one) },
      ...(mode === 'trash' ? [] : [{ label: 'Défausse', onSelect: () => move('trash', {}, one) }]),
      { label: 'Dessus du deck', onSelect: () => move('deck', { index: 0, faceUp: false }, one) },
      { label: 'Dessous du deck', onSelect: () => move('deck', { faceUp: false }, one) },
      { label: 'Jouer', onSelect: () => play(one) },
      { label: 'Vie', onSelect: () => move('life', { faceUp: false }, one) },
    ];
    return { x: 0, y: 0, items };
  };

  const close = (shuffle: boolean) => {
    if (shuffle) dispatch({ type: 'shuffle', zone: { player: me, zone: 'deck' }, seed: Math.floor(Math.random() * 2 ** 31) });
    onClose();
  };

  const none = selected.length === 0;
  const title = readOnly ? `Défausse de ${state.players[owner].name}` : TITLES[mode];

  return (
    <div className="pile-dock">
    <Dock wide title={`${title} (${mode === 'top' ? `${pile.length}/${zones.deck.length}` : pile.length})`}>
        {mode === 'top' && (
          <div className="pile-browser-count">
            <button onClick={() => setCount((c) => Math.max(1, c - 1))} aria-label="Une carte de moins">
              −
            </button>
            <span>
              {pile.length} carte{pile.length > 1 ? 's' : ''} du dessus
            </span>
            <button onClick={() => setCount((c) => Math.min(zones.deck.length, c + 1))} aria-label="Une carte de plus">
              +
            </button>
          </div>
        )}
        <p className="battle-info">
          {mode === 'trash' ? 'De gauche à droite : de la plus récente à la plus ancienne. ' : ''}
          {mode === 'top' ? 'De gauche à droite : du dessus vers le bas. ' : ''}
          {readOnly
            ? isTouchDevice() ? 'Appui long sur une carte pour la voir en grand.' : 'Survole une carte pour la voir en grand.'
            : 'Clique sur des cartes pour les choisir, puis sur une action.'}
        </p>
        <div className="rules-thumbs pile-cards">
          {pile.map((uid, i) => (
            <Thumb
              key={uid}
              state={state}
              uid={uid}
              selected={selected.includes(uid)}
              label={selected.includes(uid) ? `✓ ${selected.indexOf(uid) + 1}` : mode === 'top' ? `${i + 1}` : undefined}
              onHover={onHover}
              onClick={readOnly ? undefined : () => toggle(uid)}
              disabled={false}
              onLongPress={() => setPeek(uid)}
            />
          ))}
          {pile.length === 0 && <span className="battle-info">Aucune carte.</span>}
        </div>
        {!readOnly && <div className="pile-actions">
          {mode !== 'trash' && (
            <button disabled={none} onClick={() => { reveal(); move('hand'); }} title="Montre les cartes choisies à l'adversaire puis les ajoute à ta main">
              Révéler et prendre en main
            </button>
          )}
          {mode !== 'trash' && (
            <button disabled={none} onClick={() => reveal()} title="Montre les cartes choisies à l'adversaire (elles restent sélectionnées)">
              Révéler
            </button>
          )}
          <button disabled={none} onClick={() => move('hand')}>
            En main
          </button>
          {mode !== 'trash' && (
            <button disabled={none} onClick={() => move('trash')}>
              Défausse
            </button>
          )}
          <button disabled={none} onClick={() => move('deck', { index: 0, faceUp: false })}>
            Dessus du deck
          </button>
          <button disabled={none} onClick={() => move('deck', { faceUp: false })}>
            Dessous du deck
          </button>
          <button disabled={none} onClick={() => play()}>
            Jouer
          </button>
          <button disabled={none} onClick={() => move('life', { faceUp: false })}>
            Vie
          </button>
        </div>}
        <div className="modal-actions">
          {mode === 'deck' ? (
            <>
              <button className="lobby-lock" onClick={() => close(true)}>
                Mélanger et fermer
              </button>
              <button className="vs-second" onClick={() => close(false)}>
                Fermer sans mélanger
              </button>
            </>
          ) : (
            <button className="lobby-lock" data-shortcut="cancel" onClick={() => close(false)}>
              Fermer
            </button>
          )}
        </div>
    </Dock>
    {peek && pile.includes(peek) && (
      <CardSheet state={state} cardId={state.cards[peek].cardId} menu={readOnly ? null : cardMenu(peek)} onClose={() => setPeek(null)} />
    )}
    </div>
  );
}
