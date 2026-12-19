// Plateau façon tapis de jeu réel, vu depuis le joueur local. Chaque tapis :
//
//   ┌──────┬──────────────────────────────────────┐
//   │      │            Personnages               │
//   │ Vie  ├──────┬────────┬─────────┬───────────┤
//   │      │ logo │ Leader │ Terrain │   Deck    │
//   ├──────┼──────┴────────┴─────────┼───────────┤
//   │DON!! │       Zone de coût      │ Défausse  │
//   └──────┴─────────────────────────┴───────────┘
//
// Le tapis adverse est le miroir à 180°. Les mains sont affichées à part (colonne de gauche).

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type PointerEvent, type RefObject } from 'react';
import { cardImageUrl, donImageUrl, getCard } from '../cards/cardData';
import { DON_CARD_ID, type CardInstance, type GameState, type PlayerId, type ZoneId } from '../legacy-op/game/types';
import { currentCost, handCostReduction, passivePower } from '../legacy-op/rules/cardRules';
import { justPlayedNoRush } from '../legacy-op/game/reducer';
import { CardBadges } from './CardBadges';
import { sleeveBackground } from './sleeves';
import { isTouchDevice, startLongPress, startTouchDrag } from './device';
import { useCardFlights } from './useCardFlights';
import { useCombatFx } from './useCombatFx';
import { useCardFx } from './useCardFx';
import { useLeaderFloat } from './useLeaderFloat';
import { useAmbiance } from './useAmbiance';

interface BoardProps {
  state: GameState;
  me: PlayerId;
  /** Carte mise en évidence (DON!! sélectionnée). */
  selectedUid: string | string[] | null;
  onCardClick: (uid: string, zone: ZoneId) => void;
  /** Clic droit sur une carte : ouvre le menu d'options à la position de la souris. */
  onCardMenu: (uid: string, zone: ZoneId, x: number, y: number) => void;
  /** Clic sur une pile (deck, deck DON!!, défausse). */
  onPileClick: (player: PlayerId, zone: ZoneId) => void;
  /** Clic droit sur une pile : menu de la pile (piocher, mélanger…). */
  onPileMenu: (player: PlayerId, zone: ZoneId, x: number, y: number) => void;
  /** Fond CSS du tapis de chaque joueur (absent ou « transparent » : tapis par défaut). */
  matBackgrounds?: Partial<Record<PlayerId, string>>;
  /** Carte survolée (code de carte), ou null ; seulement pour les cartes visibles. */
  onCardHover: (cardId: string | null) => void;
  /** Écran tactile : appui long sur une carte (null si elle est cachée). */
  onCardPeek?: (cardId: string | null) => void;
  /** Glisser-déposer : carte en cours de déplacement, ou null. */
  dragging: DragInfo | null;
  /** Zone survolée pendant le glissement (pour la surbrillance). */
  dropZone: ZoneId | null;
  onDragCard: (drag: DragInfo | null) => void;
  onDragOverZone: (zone: ZoneId | null) => void;
  /** Mise en évidence (mode assisté) : classe CSS par carte (attaquant, cibles, combat). */
  highlights?: Record<string, string>;
  /** La carte en cours de déplacement peut-elle être posée dans cette zone ? */
  canDrop: (zone: ZoneId) => boolean;
  /**
   * Dépôt dans une de ses zones ; `targetUid` = carte sous la souris (pour attacher une DON!!),
   * `after` = lâchée sur sa moitié droite (tri de la main).
   */
  onCardDrop: (zone: ZoneId, targetUid: string | null, after?: boolean) => void;
  /** Double-clic sur une carte (DON!! : épuiser / redresser). */
  onCardDoubleClick?: (uid: string, zone: ZoneId) => void;
}

export interface DragInfo {
  uid: string;
  zone: ZoneId;
  /** Position de la souris au début du glissement (placement initial de la carte qui suit la souris). */
  x?: number;
  y?: number;
  /** Glissement au doigt : la carte suit les événements pointeur, pas `dragover`. */
  touch?: boolean;
}

/** Image vide : remplace l'aperçu grisé du navigateur pendant un glisser-déposer. */
const EMPTY_DRAG_IMAGE = (() => {
  if (typeof Image === 'undefined') return null;
  const img = new Image();
  img.src = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  return img;
})();

/** Carte sous la souris lors d'un dépôt, et côté (moitié droite = après). */
function dropPoint(e: DragEvent): { target: string | null; after: boolean } {
  const el = (e.target as HTMLElement).closest('[data-uid]');
  if (!el) return { target: null, after: false };
  const rect = el.getBoundingClientRect();
  return { target: el.getAttribute('data-uid'), after: e.clientX > rect.left + rect.width / 2 };
}

/** Une carte est déplaçable si elle est à soi et n'est pas le Leader. */
function isDraggable(props: BoardProps, card: CardInstance, zone: ZoneId): boolean {
  // Mode assisté : les cartes de Vie ne se prennent pas à la main.
  if (zone === 'life' && props.state.settings?.assisted) return false;
  return card.owner === props.me && zone !== 'leader';
}

/** Gestionnaires de dépôt et classes de surbrillance d'une zone. */
interface DropHandlers {
  onDragOver?: (e: DragEvent) => void;
  onDragLeave?: (e: DragEvent) => void;
  onDrop?: (e: DragEvent) => void;
}

function dropTarget(props: BoardProps, player: PlayerId, zone: ZoneId): { className: string; handlers: DropHandlers } {
  if (player !== props.me || !props.dragging) return { className: '', handlers: {} };
  const ok = props.canDrop(zone);
  const className = ok ? (props.dropZone === zone ? ' drop-ok drop-over' : ' drop-ok') : '';
  const handlers = {
    onDragOver: (e: DragEvent) => {
      if (!ok) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (props.dropZone !== zone) props.onDragOverZone(zone);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null) && props.dropZone === zone) {
        props.onDragOverZone(null);
      }
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const { target, after } = dropPoint(e);
      props.onCardDrop(zone, target, after);
    },
  };
  return { className, handlers };
}

/** Propriétés de glissement (souris) d'une carte. */
function dragSource(props: BoardProps, card: CardInstance, zone: ZoneId) {
  // Au doigt, le glisser natif se confond avec l'appui long : voir touchSource.
  if (isTouchDevice() || !isDraggable(props, card, zone)) return {};
  return {
    draggable: true,
    onDragStart: (e: DragEvent) => {
      e.dataTransfer.setData('text/plain', card.uid);
      e.dataTransfer.effectAllowed = 'move';
      // Pas d'image fantôme du navigateur : la carte elle-même suit la souris (DragGhost).
      if (EMPTY_DRAG_IMAGE) e.dataTransfer.setDragImage(EMPTY_DRAG_IMAGE, 0, 0);
      props.onCardHover(null);
      props.onDragCard({ uid: card.uid, zone, x: e.clientX, y: e.clientY });
    },
    onDragEnd: () => props.onDragCard(null),
  };
}

/** Tri de la main au doigt : chaque main déclare comment ranger la carte lâchée sur elle. */
const handSorters = new WeakMap<Element, (x: number) => void>();

/** Mes zones sous le doigt (la carte qui le suit laisse passer les événements). */
function zoneUnder(me: PlayerId, x: number, y: number) {
  const at = document.elementFromPoint(x, y);
  const el = at?.closest<HTMLElement>(`[data-zone][data-owner="${me}"]`) ?? null;
  return { at, el, zone: (el?.dataset.zone ?? null) as ZoneId | null };
}

/**
 * Glissement au doigt d'une carte : mêmes dépôts qu'à la souris. `latest` donne les propriétés du
 * rendu en cours, car elles changent pendant le geste (carte glissée, zone survolée).
 */
function touchSource(latest: RefObject<BoardProps>, card: CardInstance, zone: ZoneId) {
  if (!isTouchDevice() || !isDraggable(latest.current!, card, zone)) return undefined;
  return (e: PointerEvent) => {
    /** DON!! : la carte qui la recevrait est entourée. */
    let aimed: HTMLElement | null = null;
    const aim = (el: HTMLElement | null) => {
      if (el === aimed) return;
      delete aimed?.dataset.dragOver;
      if (el) el.dataset.dragOver = '';
      aimed = el;
    };
    const move = (x: number, y: number) => {
      const props = latest.current!;
      const under = zoneUnder(props.me, x, y);
      const over = under.zone && props.canDrop(under.zone) ? under.zone : null;
      if (props.dropZone !== over) props.onDragOverZone(over);
      const receives = card.cardId === DON_CARD_ID && (over === 'leader' || over === 'characters');
      aim(receives ? (under.at?.closest<HTMLElement>('.card-slot[data-uid]') ?? null) : null);
    };
    return startTouchDrag(e, {
      start: (x, y) => {
        latest.current!.onCardHover(null);
        latest.current!.onDragCard({ uid: card.uid, zone, x, y, touch: true });
      },
      move,
      end: (x, y, drop) => {
        aim(null);
        const props = latest.current!;
        const under = zoneUnder(props.me, x, y);
        if (!drop || !under.zone || !under.el) return props.onDragCard(null);
        const sorter = zone === 'hand' && under.zone === 'hand' ? handSorters.get(under.el) : undefined;
        if (sorter) return sorter(x);
        const target = under.at?.closest('[data-uid]')?.getAttribute('data-uid') ?? null;
        props.onCardDrop(under.zone, target);
      },
    });
  };
}

const ZONE_LABELS: Record<ZoneId, string> = {
  leader: 'Leader',
  deck: 'Deck',
  hand: 'Main',
  life: 'Vie',
  donDeck: 'DON!!',
  cost: 'Zone de coût',
  characters: 'Personnages',
  stage: 'Terrain',
  trash: 'Défausse',
};

/** Zones où la puissance courante est affichée. */
const POWER_ZONES: readonly ZoneId[] = ['leader', 'characters'];

interface CardViewProps {
  state: GameState;
  card: CardInstance;
  zone: ZoneId;
  visible: boolean;
  landscape?: boolean;
  selected?: boolean;
  style?: CSSProperties;
  onClick: () => void;
  onMenu?: (x: number, y: number) => void;
  onHover: (cardId: string | null) => void;
  /** Propriétés de glissement (carte déplaçable), voir dragSource. */
  drag?: ReturnType<typeof dragSource>;
  /** Écran tactile : début d'un glissement possible, voir touchSource. */
  touchDrag?: ReturnType<typeof touchSource>;
  /** Classe de mise en évidence (mode assisté). */
  highlight?: string;
  /** Carte en cours de glissement : son emplacement d'origine s'estompe. */
  dragOrigin?: boolean;
  /** Classe ajoutée à l'emplacement (dernière carte de la main). */
  slotClass?: string;
  onDoubleClick?: () => void;
  onPeek?: (cardId: string | null) => void;
}

/** Puissance affichée : quand elle change, le badge « pop », vire au vert / rouge et les chiffres défilent. */
function PowerBadge({ power, modified }: { power: number; modified: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef(power);
  const [shown, setShown] = useState(power);
  useEffect(() => {
    const from = prev.current;
    prev.current = power;
    if (from === power || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setShown(power);
      return;
    }
    const up = power > from;
    ref.current?.animate(
      [
        { scale: 1, backgroundColor: 'rgba(0, 0, 0, 0.75)' },
        { scale: 1.45, backgroundColor: up ? 'rgba(40, 150, 70, 0.95)' : 'rgba(190, 45, 40, 0.95)', offset: 0.3 },
        { scale: 1.15, backgroundColor: up ? 'rgba(40, 150, 70, 0.95)' : 'rgba(190, 45, 40, 0.95)', offset: 0.7 },
        { scale: 1, backgroundColor: 'rgba(0, 0, 0, 0.75)' },
      ],
      { duration: 700, easing: 'ease-out' },
    );
    const t0 = Date.now();
    const timer = window.setInterval(() => {
      const k = Math.min(1, (Date.now() - t0) / 380);
      const eased = 1 - (1 - k) * (1 - k);
      setShown(k >= 1 ? power : Math.round((from + (power - from) * eased) / 100) * 100);
      if (k >= 1) window.clearInterval(timer);
    }, 30);
    return () => window.clearInterval(timer);
  }, [power]);
  return (
    <span ref={ref} className={`power${modified ? ' modified' : ''}`}>
      {shown}
    </span>
  );
}

function CardView({ state, card, zone, visible, landscape, selected, style, onClick, onMenu, onHover, drag, touchDrag, highlight, dragOrigin, slotClass, onDoubleClick, onPeek }: CardViewProps) {
  const isDon = card.cardId === DON_CARD_ID;
  const data = visible && !isDon ? getCard(card.cardId) : undefined;
  // Les DON!! prennent l'illustration choisie par leur propriétaire.
  const donArt = state.players[card.owner].donArt;
  const imageUrl = data
    ? cardImageUrl(data, state.players[card.owner].arts?.[card.cardId])
    : isDon && visible
      ? donImageUrl(donArt)
      : undefined;
  const attached = card.attachedDon.length;
  // Effet passif rempli (mode assisté) : compté dans la puissance et signalé par une pastille ✦.
  const passive = data?.power !== undefined && POWER_ZONES.includes(zone) ? passivePower(state, card) : 0;
  // Les DON!! attachées ne donnent +1000 que pendant le tour de leur propriétaire.
  const donActive = state.turn.activePlayer === card.owner;
  // Effets temporaires (« base power becomes 0 », échanges de puissance), ajoutés aux jetons.
  const modifier = card.powerModifier + (card.powerMods?.reduce((s, m) => s + m.amount, 0) ?? 0);
  const power =
    data?.power !== undefined && POWER_ZONES.includes(zone)
      ? data.power + (donActive ? card.attachedDon.length * 1000 : 0) + modifier + passive
      : undefined;
  // Coût actuel d'un Personnage en jeu (« −2 cost during this turn », « gains +12 cost »…).
  const liveCost = zone === 'characters' && data?.cost !== undefined ? currentCost(state, card) : undefined;
  // Coût réduit d'une carte en main (effet de la carte elle-même ou d'une carte en jeu), mode assisté.
  const reduction = zone === 'hand' && data?.cost !== undefined && state.settings?.assisted ? handCostReduction(state, card) : 0;
  const handCost = reduction > 0 ? Math.max(0, (data?.cost ?? 0) - reduction) : undefined;
  const classes = [
    'card',
    card.rested && 'rested',
    // Joué ce tour sans [Rush] : ne peut pas encore attaquer (grisé jusqu'à la fin du tour).
    zone === 'characters' && visible && justPlayedNoRush(state, card) && 'just-played',
    isDon && 'don',
    !visible && 'back',
    landscape && 'landscape',
    selected && 'selected',
    highlight,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      // Carte en jeu épuisée : son emplacement s'élargit à la carte couchée (pas de chevauchement).
      className={`card-slot${card.rested && (zone === 'characters' || zone === 'leader' || zone === 'stage') ? ' is-rested' : ''}${dragOrigin ? ' drag-origin' : ''}${slotClass ? ` ${slotClass}` : ''}`}
      data-uid={card.uid}
      style={{ ...style, '--n': attached } as CSSProperties}
    >
      {/*
        DON!! attachées : glissées sous la carte en escalier, comme sur une vraie table.
        Chacune dépasse d'une bande (le bas de la DON!!, « Your Turn +1000 »).
      */}
      {card.attachedDon.map((donUid, i) => (
        <span
          key={donUid}
          // Désignable au clic quand un effet fait choisir des DON!! (voir useBoardTarget).
          data-don={donUid}
          className="attached-don"
          style={{ '--i': i + 1, zIndex: -(i + 1) } as CSSProperties}
        >
          {donImageUrl(donArt) && <img src={donImageUrl(donArt)} alt="" loading="lazy" draggable={false} />}
        </span>
      ))}
      {attached > 0 && (
        <span
          className={`don-count${donActive ? '' : ' inactive'}`}
          title={
            donActive
              ? `${attached} DON!! attachée(s) : +${attached * 1000} de puissance`
              : `${attached} DON!! attachée(s) : pas de bonus pendant le tour adverse`
          }
        >
          +{attached} DON!!
        </span>
      )}
      <button
        className={classes}
        // Dos de carte : sleeves choisies par le propriétaire (carte couchée : voir .back-face).
        style={!visible && !landscape ? { background: sleeveBackground(state.players[card.owner].sleeve) } : undefined}
        {...drag}
        onClick={onClick}
        onDoubleClick={onDoubleClick}
        onContextMenu={(e) => {
          e.preventDefault();
          // Android envoie aussi « contextmenu » à l'appui long, déjà traité ci-dessous.
          if (!isTouchDevice()) onMenu?.(e.clientX, e.clientY);
        }}
        data-touch-drag={touchDrag ? '' : undefined}
        onPointerDown={(e) => {
          const dropDrag = touchDrag?.(e);
          startLongPress(e, (x, y) => {
            dropDrag?.();
            onPeek?.(data ? card.cardId : null);
            onMenu?.(x, y);
          });
        }}
        aria-pressed={selected || undefined}
        onMouseEnter={() => onHover(data ? card.cardId : null)}
        onMouseLeave={() => onHover(null)}
        onFocus={() => onHover(data ? card.cardId : null)}
        onBlur={() => onHover(null)}
        aria-label={!visible ? 'Carte cachée' : isDon ? 'DON!!' : data ? `${data.name} (${card.cardId})` : card.cardId}
      >
        {imageUrl ? (
          <img src={imageUrl} alt="" loading="lazy" draggable={false} />
        ) : !visible && landscape ? (
          // Dos couché : dessiné au format portrait puis tourné, pour ne pas étirer ni recadrer l'image.
          <span className="back-face" style={{ background: sleeveBackground(state.players[card.owner].sleeve) }} />
        ) : (
          <span className="card-code">{visible ? (isDon ? 'DON!!' : card.cardId) : ''}</span>
        )}
      </button>
      {/* Hors du bouton : reste lisible même quand la carte est tournée (adversaire, épuisée). */}
      {power !== undefined && (
        <PowerBadge power={power} modified={!!(modifier || passive)} />
      )}
      {/* Coût modifié (effets temporaires ou permanents) : pastille sur le coût imprimé, en haut à gauche. */}
      {liveCost !== undefined && liveCost !== data?.cost && (
        <span
          className={`cost-live ${liveCost > (data?.cost ?? 0) ? 'up' : 'down'}`}
          title={`Coût ${data?.cost ?? 0} → ${liveCost} (effets en cours)`}
        >
          {liveCost}
        </span>
      )}
      {handCost !== undefined && handCost !== data?.cost && (
        <span className="cost-live down in-hand" title={`Coût ${data?.cost ?? 0} → ${handCost} pour la jouer (effet en cours)`}>
          {handCost}
        </span>
      )}
      {/* Mots-clés actifs et types d'effets, en badges sur le bord gauche de la carte. */}
      {power !== undefined && <CardBadges state={state} card={card} />}
      {power !== undefined && passive !== 0 && (
        <span className="passive-token" title={`Effet passif de la carte : ${passive > 0 ? '+' : '−'}${Math.abs(passive)} de puissance`}>
          ✦ {passive > 0 ? '+' : '−'}
          {Math.abs(passive)}
        </span>
      )}
      {/* Jeton posé sur la carte, comme les jetons « +1000 » d'une vraie table. */}
      {power !== undefined && modifier !== 0 && (
        <span className={`power-token${modifier < 0 ? ' minus' : ''}`}>
          {modifier > 0 ? '+' : '−'}
          {Math.abs(modifier)}
        </span>
      )}
    </div>
  );
}

interface ZoneProps extends BoardProps {
  player: PlayerId;
  zone: ZoneId;
}

/** DON!! en jeu d'un joueur (zone de coût + attachées), et combien sont encore actives. */
function DonTotal({ state, player }: { state: GameState; player: PlayerId }) {
  const zones = state.players[player].zones;
  const cost = zones.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID);
  const attached = [...zones.leader, ...zones.characters].reduce((n, u) => n + state.cards[u].attachedDon.length, 0);
  const active = cost.filter((u) => !state.cards[u].rested).length;
  return (
    <span className="don-total" title={`${active} active(s), ${cost.length - active} épuisée(s), ${attached} attachée(s)`}>
      <strong>{cost.length + attached}</strong> DON!! en jeu · {active} active{active > 1 ? 's' : ''}
    </span>
  );
}

/** Zone étalée : Personnages, Leader, Terrain, zone de coût, Vie. */
function SpreadZone(props: ZoneProps) {
  const { state, me, player, zone, selectedUid, onCardClick, onCardMenu, onCardHover } = props;
  const zoneUids = state.players[player].zones[zone];
  // Vie : la carte du dessus (index 0, prise en premier) est affichée en bas de la colonne, par-dessus
  // les autres (côté adversaire : en haut, en miroir).
  const uids = zone === 'life' ? [...zoneUids].reverse() : zoneUids;
  const drop = dropTarget(props, player, zone);
  const latest = useRef<BoardProps>(props);
  latest.current = props;
  return (
    <div className={`zone zone-${zone}${drop.className}`} data-zone={zone} data-owner={player} {...drop.handlers}>
      {zone === 'cost' && <DonTotal state={state} player={player} />}
      <span className="zone-label">
        {ZONE_LABELS[zone]}
        {zone === 'life' || zone === 'cost' ? ` ${uids.length}` : ''}
      </span>
      <div className="cards">
        {uids.map((uid) => {
          const card = state.cards[uid];
          return (
            <CardView
              key={uid}
              state={state}
              card={card}
              zone={zone}
              visible={card.faceUp || (zone === 'hand' && card.owner === me)}
              landscape={zone === 'life'}
              selected={Array.isArray(selectedUid) ? selectedUid.includes(uid) : uid === selectedUid}
              onClick={() => onCardClick(uid, zone)}
              onDoubleClick={props.onCardDoubleClick ? () => props.onCardDoubleClick!(uid, zone) : undefined}
              onMenu={(x, y) => onCardMenu(uid, zone, x, y)}
              onHover={onCardHover}
              onPeek={props.onCardPeek}
              drag={dragSource(props, card, zone)}
              touchDrag={touchSource(latest, card, zone)}
              dragOrigin={props.dragging?.uid === uid}
              highlight={props.highlights?.[uid]}
            />
          );
        })}
      </div>
    </div>
  );
}

/** Pile : deck, deck DON!!, défausse. Affiche la carte du dessus (face visible pour la défausse). */
function PileZone(props: ZoneProps) {
  const { state, player, zone, onPileClick, onPileMenu, onCardHover } = props;
  const uids = state.players[player].zones[zone];
  const top = zone === 'trash' ? uids[uids.length - 1] : uids[0];
  const card = top ? state.cards[top] : undefined;
  const drop = dropTarget(props, player, zone);
  const latest = useRef<BoardProps>(props);
  latest.current = props;
  return (
    <div className={`zone zone-${zone} pile${drop.className}`} data-zone={zone} data-owner={player} {...drop.handlers}>
      <span className="zone-label">{ZONE_LABELS[zone]}</span>
      {card ? (
        <CardView
          state={state}
          card={card}
          zone={zone}
          visible={card.faceUp}
          onClick={() => onPileClick(player, zone)}
          onMenu={(x, y) => onPileMenu(player, zone, x, y)}
          onHover={onCardHover}
          onPeek={props.onCardPeek}
          drag={dragSource(props, card, zone)}
          touchDrag={touchSource(latest, card, zone)}
          dragOrigin={!!props.dragging?.touch && props.dragging.uid === card.uid}
        />
      ) : (
        <div className="card-slot empty" />
      )}
      <span className="pile-count">{uids.length}</span>
    </div>
  );
}

function PlayerMat(props: BoardProps & { player: PlayerId }) {
  const { player, me, state } = props;
  const zone = (z: ZoneId) => ({ ...props, zone: z });
  // Tapis choisi par ce joueur (fond de sa moitié de table).
  const skin = props.matBackgrounds?.[player];
  const skinned = !!skin && skin !== 'transparent';
  return (
    <section
      className={`mat ${player === me ? 'mine' : 'theirs'}${skinned ? ' skinned' : ''}`}
      style={skinned ? { background: skin } : undefined}
      aria-label={`Tapis de ${state.players[player].name}`}
    >
      <SpreadZone {...zone('life')} />
      <SpreadZone {...zone('characters')} />
      <div className="mat-logo" aria-hidden="true">
        OPSimu
      </div>
      <PileZone {...zone('deck')} />
      <SpreadZone {...zone('leader')} />
      <SpreadZone {...zone('stage')} />
      <PileZone {...zone('trash')} />
      <PileZone {...zone('donDeck')} />
      <SpreadZone {...zone('cost')} />
    </section>
  );
}

/** Main du joueur local en éventail, ou dos de cartes pour l'adversaire. */
export function Hand(props: BoardProps & { player: PlayerId }) {
  const { state, me, player, onCardClick, onCardMenu, onCardHover } = props;
  const uids = state.players[player].zones.hand;
  const handKey = uids.join();
  const mine = player === me;
  const mid = (uids.length - 1) / 2;
  const drop = dropTarget(props, player, 'hand');
  const ref = useRef<HTMLDivElement>(null);
  const sorting = mine && props.dragging?.zone === 'hand';
  const dragUid = sorting ? props.dragging!.uid : null;
  const latest = useRef<BoardProps>(props);
  latest.current = props;
  // Tri de la main : place actuelle de la carte glissée, la main se réordonne en direct.
  const [preview, setPreview] = useState<number | null>(null);
  // Après un dépôt, l'ordre affiché est gardé jusqu'à la mise à jour de la main (invité en ligne).
  const dropped = useRef(false);
  useEffect(() => setPreview(null), [handKey]);
  const [previewUid, setPreviewUid] = useState<string | null>(null);

  // Mode assisté : les cartes que mes DON!! actives permettent de jouer maintenant sont mises en évidence.
  const canAct =
    mine && !!state.settings?.assisted && state.turn.activePlayer === me && state.turn.phase === 'main' && !state.battle && !state.pending.length && !state.gameOver;
  const activeDon = canAct
    ? state.players[me].zones.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID && !state.cards[u].rested).length
    : 0;
  const playable = (card: CardInstance) => {
    const cost = canAct ? getCard(card.cardId)?.cost : undefined;
    return cost !== undefined && Math.max(0, cost - handCostReduction(state, card)) <= activeDon;
  };

  const order = [...uids];
  if (preview !== null && previewUid && order.includes(previewUid)) {
    order.splice(order.indexOf(previewUid), 1);
    order.splice(preview, 0, previewUid);
  }

  /** Place visée par la souris : calculée sur les emplacements fixes, insensible aux animations. */
  const indexAt = (x: number): number => {
    const el = ref.current!;
    const lefts = Array.from(el.querySelectorAll<HTMLElement>(':scope > .card-slot'), (s) => s.offsetLeft).sort((a, b) => a - b);
    if (lefts.length < 2) return 0;
    const local = x - el.getBoundingClientRect().left - el.clientLeft;
    return Math.max(0, Math.min(lefts.length - 1, Math.floor((local - lefts[0]) / (lefts[1] - lefts[0]))));
  };

  useEffect(() => {
    if (!dragUid) return;
    dropped.current = false;
    setPreviewUid(dragUid);
    // Hors de la main, la carte reprend sa place d'origine.
    const follow = (under: Node | null, x: number) => setPreview(ref.current?.contains(under) ? indexAt(x) : null);
    const onOver = (e: globalThis.DragEvent) => follow(e.target as Node, e.clientX);
    const onFinger = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'touch' && e.isPrimary) follow(document.elementFromPoint(e.clientX, e.clientY), e.clientX);
    };
    document.addEventListener('dragover', onOver, true);
    if (latest.current.dragging?.touch) document.addEventListener('pointermove', onFinger, true);
    return () => {
      document.removeEventListener('dragover', onOver, true);
      document.removeEventListener('pointermove', onFinger, true);
      if (!dropped.current) setPreview(null);
    };
  }, [dragUid]);

  // Glissement fluide des cartes qui changent de place : chacune part de sa position affichée.
  const positions = useRef(new Map<string, number>());
  const lastOrder = useRef('');
  useLayoutEffect(() => {
    const key = order.join();
    const moved = key !== lastOrder.current;
    lastOrder.current = key;
    const next = new Map<string, number>();
    ref.current?.querySelectorAll<HTMLElement>(':scope > .card-slot').forEach((el) => {
      const uid = el.dataset.uid!;
      const left = el.offsetLeft;
      next.set(uid, left);
      const old = positions.current.get(uid);
      if (!moved || old === undefined) return;
      const current = parseFloat(getComputedStyle(el).translate) || 0;
      const dx = old + current - left;
      if (Math.abs(dx) < 0.5) return;
      el.getAnimations().forEach((a) => a.id === 'hand-slide' && a.cancel());
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      el.animate([{ translate: `${dx}px 0` }, { translate: '0px 0' }], { id: 'hand-slide', duration: 220, easing: 'cubic-bezier(0.2, 0.8, 0.3, 1)' });
    });
    positions.current = next;
  });

  /** Range la carte glissée là où elle est lâchée. */
  const sortAt = (uid: string, x: number) => {
    const index = indexAt(x);
    dropped.current = true;
    setPreview(index);
    props.onCardDrop('hand', uids[index] ?? null, index > uids.indexOf(uid));
  };
  const handlers = {
    ...drop.handlers,
    onDrop: (e: DragEvent) => {
      if (!dragUid) return drop.handlers.onDrop?.(e);
      e.preventDefault();
      sortAt(dragUid, e.clientX);
    },
  };
  useEffect(() => {
    const el = ref.current;
    if (el) handSorters.set(el, (x) => (dragUid ? sortAt(dragUid, x) : props.onDragCard(null)));
  });
  return (
    <div ref={ref} className={`hand ${mine ? 'mine' : 'theirs'}${sorting ? ' sorting' : ''}`} data-zone="hand" data-owner={player} aria-label={mine ? 'Ma main' : 'Main adverse'} {...handlers}>
      {/* Ordre du DOM fixe (la place est donnée par `order`) : déplacer un nœud relancerait son animation de pioche. */}
      {[...uids].sort().map((uid) => {
        const card = state.cards[uid];
        const i = order.indexOf(uid);
        const offset = i - mid;
        return (
          <CardView
            key={uid}
            state={state}
            card={card}
            zone="hand"
            visible={mine || card.faceUp}
            style={{ order: i, '--rot': `${offset * (mine ? 3 : -2)}deg`, '--lift': `${Math.abs(offset) * 3}px` } as CSSProperties}
            onClick={() => onCardClick(uid, 'hand')}
            onMenu={(x, y) => onCardMenu(uid, 'hand', x, y)}
            onHover={onCardHover}
            onPeek={props.onCardPeek}
            drag={dragSource(props, card, 'hand')}
            touchDrag={touchSource(latest, card, 'hand')}
            dragOrigin={props.dragging?.uid === uid}
            highlight={props.highlights?.[uid]}
            slotClass={[i === uids.length - 1 && 'last', playable(card) && 'playable'].filter(Boolean).join(' ') || undefined}
          />
        );
      })}
      {uids.length === 0 && <span className="hand-empty">{mine ? 'Main vide' : ''}</span>}
    </div>
  );
}

/**
 * Carte qui suit la souris pendant un glisser-déposer (à la place de l'aperçu grisé du navigateur),
 * légèrement inclinée selon la vitesse. Déplacée directement dans le DOM : aucun rendu React par mouvement.
 */
export function DragGhost({ state, drag }: { state: GameState; drag: DragInfo }) {
  const ref = useRef<HTMLDivElement>(null);
  const card = state.cards[drag.uid];
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastX = drag.x ?? -500;
    let tilt = 0;
    const place = (x: number, y: number) => {
      tilt = Math.max(-18, Math.min(18, tilt * 0.6 + (x - lastX) * 0.9));
      lastX = x;
      el.style.translate = `${x}px ${y}px`;
      el.style.rotate = `${tilt}deg`;
    };
    place(drag.x ?? -500, drag.y ?? -500);
    // `dragover` arrive en continu (même immobile) ; `drag` donne parfois (0, 0) en fin de glissement.
    const onOver = (e: globalThis.DragEvent) => {
      if (e.clientX || e.clientY) place(e.clientX, e.clientY);
    };
    const onFinger = (e: globalThis.PointerEvent) => {
      if (e.pointerType === 'touch' && e.isPrimary) place(e.clientX, e.clientY);
    };
    document.addEventListener('dragover', onOver, true);
    if (drag.touch) document.addEventListener('pointermove', onFinger, true);
    return () => {
      document.removeEventListener('dragover', onOver, true);
      document.removeEventListener('pointermove', onFinger, true);
    };
  }, [drag]);
  if (!card) return null;
  // Carte face cachée (dessus du deck, Vie) : on voit son dos, pas son illustration.
  const hidden = !card.faceUp && drag.zone !== 'hand';
  const isDon = card.cardId === DON_CARD_ID;
  const data = isDon || hidden ? undefined : getCard(card.cardId);
  const src = hidden ? undefined : isDon ? donImageUrl(state.players[card.owner].donArt) : data ? cardImageUrl(data, state.players[card.owner].arts?.[card.cardId]) : undefined;
  if (hidden) return <div ref={ref} className="drag-ghost" aria-hidden="true" style={{ background: sleeveBackground(state.players[card.owner].sleeve) }} />;
  return (
    <div ref={ref} className="drag-ghost" aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : <span className="card-code">{card.cardId}</span>}
    </div>
  );
}

export type { BoardProps };

export function opponentOf(me: PlayerId): PlayerId {
  return me === 'p1' ? 'p2' : 'p1';
}

/** Les deux tapis face à face : l'adversaire en haut, le joueur local en bas. */
export function Playmat(props: BoardProps) {
  useCombatFx(props.state);
  useCardFlights(props.state);
  useCardFx(props.state);
  useAmbiance(props.state, props.me);
  useLeaderFloat();
  return (
    <main className="playmat">
      <PlayerMat {...props} player={opponentOf(props.me)} />
      <PlayerMat {...props} player={props.me} />
    </main>
  );
}

