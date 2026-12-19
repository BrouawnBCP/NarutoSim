// Interface du mode assisté : combat partagé, choix en attente (Trigger, limite de Personnages),
// assistant d'effets, fin de partie et demande d'annulation.

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { autoMove } from '../legacy-op/rules/autoResolve';
import { cardImageUrl, donImageUrl, getCard } from '../cards/cardData';
import type { EffectOp, GameAction } from '../legacy-op/game/actions';
import { availableBlockers, opponentAttackEffects } from '../legacy-op/game/reducer';
import { DON_CARD_ID, type GameState, type PlayerId } from '../legacy-op/game/types';
import type { PileMode } from './PileBrowser';
import { isTouchDevice, startLongPress } from './device';
import { checkCondition } from '../legacy-op/rules/passives';
import {
  counterValue,
  currentCost,
  currentPower,
  describeStep,
  liveStep,
  stepNote,
  effectText,
  hasTiming,
  matchesFilter,
  parseChoice,
  parseEffect,
  parseRevealFromHand,
  parseRevealTop,
  replacementsFor,
  damageReplacements,
  timingRestriction,
  type EffectChoice,
  type EffectStep,
} from '../legacy-op/rules/cardRules';
import { fitsBanner, defaultReturnDon, effectParts, mustDo, onTable, resolvingText, returnDonGroups, stepBlock, stepChoices, targetsOnTable, unfinished } from '../legacy-op/rules/stepChoices';

interface RulesProps {
  state: GameState;
  me: PlayerId;
  dispatch: (action: GameAction) => void;
  onHover: (cardId: string | null) => void;
  /** Salle à deux : l'annulation demande l'accord de l'adversaire. */
  online?: boolean;
  /** Ouvre la fenêtre du dessus du deck (`count` cartes), de recherche dans le deck ou de la défausse. */
  onOpenPile?: (mode: PileMode, count?: number) => void;
  /** Étapes sans choix appliquées toutes seules (au tutoriel : quand la leçon attend un geste). */
  auto?: boolean;
}

/** Courte annonce de ce que l'automatisme vient de faire : une étape, ou pourquoi l'effet se ferme. */
interface Notice {
  name: string;
  text: string;
}

/** Gestes automatiques : sans délai visible (juste de quoi laisser l'état s'afficher). */
const AUTO_DELAY = 50;
/** Carte révélée, tout étant fait : temps pour la voir avant que l'effet se ferme. */
const SHOW_DELAY = 3000;
const NOTICE_TIME = 2500;
const NOTICE_FADE = 300;

const opponentOf = (p: PlayerId): PlayerId => (p === 'p1' ? 'p2' : 'p1');

/**
 * Survol d'une miniature de ciblage : la carte correspondante sur le tapis s'illumine (utile quand deux
 * exemplaires de la même carte sont en jeu avec des états différents).
 */
function glowOnBoard(uid: string, on: boolean): void {
  for (const el of document.querySelectorAll('.target-glow')) el.classList.remove('target-glow');
  const id = CSS.escape(uid);
  if (on) document.querySelector(`.card-slot[data-uid="${id}"] > .card, .playmat [data-don="${id}"]`)?.classList.add('target-glow');
}

/** Vrai dans les fenêtres d'effet et de choix : leurs miniatures désignent aussi les cartes sur la table. */
const TargetContext = createContext(false);

/**
 * Une carte proposée par un effet et visible sur le tapis (ou dans ma main) s'y illumine, et un clic
 * dessus vaut un clic sur sa miniature. Attributs `data-target` : React ne les gère pas, ils survivent
 * aux rendus de la carte.
 */
function useBoardTarget(uid: string, onClick: (() => void) | undefined, selected: boolean | undefined) {
  const enabled = useContext(TargetContext) && !!onClick;
  /** La carte est sur la table : sa miniature devient inutile (fenêtre plus petite). */
  const [onBoard, setOnBoard] = useState(false);
  useEffect(() => {
    // Les DON!! aussi : dans la zone de coût, ou données à une carte (la bande qui dépasse sous elle).
    const id = CSS.escape(uid);
    const el = enabled
      ? document.querySelector<HTMLElement>(
          [
            ...['.playmat .zone-characters', '.playmat .zone-leader', '.playmat .zone-stage', '.playmat .zone-cost', '.hand.mine'].map(
              (zone) => `${zone} [data-uid="${id}"] > .card`,
            ),
            `.playmat [data-don="${id}"]`,
          ].join(),
        )
      : null;
    setOnBoard(!!el);
    if (!el) return;
    el.dataset.target = selected ? 'picked' : 'on';
    const click = (e: Event) => {
      e.stopPropagation();
      e.preventDefault();
      onClick?.();
    };
    // Arrêtés avant React : le clic ne sélectionne pas la DON!! pour l'attacher, le double-clic ne l'épuise pas.
    const swallow = (e: Event) => e.stopPropagation();
    el.addEventListener('click', click);
    el.addEventListener('dblclick', swallow);
    return () => {
      delete el.dataset.target;
      el.removeEventListener('click', click);
      el.removeEventListener('dblclick', swallow);
    };
  });
  return onBoard;
}

/** Cible du tapis sans miniature (DON!! d'un « DON!! −X », comptées par endroit dans la fenêtre). */
function BoardPick({ uid, selected, onClick }: { uid: string; selected: boolean; onClick: () => void }) {
  useBoardTarget(uid, onClick, selected);
  return null;
}

/** Carte à laquelle une DON!! est donnée, ou undefined (zone de coût). */
const donHost = (state: GameState, don: string) => Object.values(state.cards).find((c) => c.attachedDon.includes(don));

/** DON!! désignées sur le tapis : combien, et sur quelles cartes elles sont prises. */
function DonSummary({ state, picked, max, mixed }: { state: GameState; picked: string[]; max: number; mixed: boolean }) {
  const places = new Map<string, number>();
  for (const uid of picked.filter((u) => state.cards[u]?.cardId === DON_CARD_ID)) {
    const key = donHost(state, uid)?.uid ?? '';
    places.set(key, (places.get(key) ?? 0) + 1);
  }
  return (
    <div className="don-summary">
      <p className="battle-info">
        {mixed ? 'Clique les cartes ou les DON!! sur le tapis.' : 'Clique les DON!! sur le tapis.'} Choix : {picked.length}/{max}.
      </p>
      {[...places].map(([key, n]) => (
        <small key={key || 'cost'} onMouseEnter={() => key && glowOnBoard(key, true)} onMouseLeave={() => glowOnBoard(key, false)}>
          {key ? <>{getCard(state.cards[key].cardId)?.name} : {n} DON!!</> : <>Zone de coût : {n} DON!!</>}
        </small>
      ))}
    </div>
  );
}

/** Miniature d'une carte (avec son illustration), cliquable. */
export function Thumb({
  state,
  uid,
  selected,
  onClick,
  onHover,
  label,
  disabled,
  onLongPress,
}: {
  state: GameState;
  uid: string;
  selected?: boolean;
  onClick?: () => void;
  onHover: (cardId: string | null) => void;
  label?: string;
  disabled?: boolean;
  /** Écran tactile : appui long sur la miniature. */
  onLongPress?: () => void;
}) {
  // Miniature retirée pendant le survol (choix validé) : la lueur s'éteint.
  useEffect(() => () => glowOnBoard(uid, false), [uid]);
  const card = state.cards[uid];
  const data = getCard(card?.cardId ?? '');
  // Pas d'attribut `disabled` : un bouton désactivé ne reçoit plus le survol (pas d'aperçu en grand).
  const inactive = disabled ?? !onClick;
  const onBoard = useBoardTarget(uid, inactive ? undefined : onClick, selected);
  // Carte DON!! (pas de fiche) : illustration choisie par son propriétaire.
  if (card?.cardId === DON_CARD_ID) {
    const src = donImageUrl(state.players[card.owner].donArt);
    return (
      <button
        className={`rules-thumb${selected ? ' selected' : ''}${inactive ? ' inactive' : ''}${onBoard ? ' on-board' : ''}`}
        onClick={inactive ? undefined : onClick}
        aria-disabled={inactive || undefined}
        title={`DON!!${card.rested ? ' (épuisée)' : ''}`}
        onMouseEnter={() => glowOnBoard(uid, true)}
        onMouseLeave={() => glowOnBoard(uid, false)}
      >
        {src ? <img src={src} alt="DON!!" draggable={false} /> : <span>DON!!</span>}
        {label && <span className="rules-thumb-label">{label}</span>}
      </button>
    );
  }
  if (!card || !data) return null;
  return (
    <button
      className={`rules-thumb${selected ? ' selected' : ''}${inactive ? ' inactive' : ''}${onBoard ? ' on-board' : ''}`}
      onClick={inactive ? undefined : onClick}
      aria-disabled={inactive || undefined}
      onPointerDown={onLongPress && ((e) => startLongPress(e, onLongPress))}
      onContextMenu={onLongPress && ((e) => e.preventDefault())}
      onMouseEnter={() => {
        onHover(card.cardId);
        glowOnBoard(uid, true);
      }}
      onMouseLeave={() => {
        onHover(null);
        glowOnBoard(uid, false);
      }}
      title={`${data.name} (${data.id})`}
    >
      <img src={cardImageUrl(data, state.players[card.owner].arts?.[data.id])} alt={data.name} draggable={false} />
      {label && <span className="rules-thumb-label">{label}</span>}
    </button>
  );
}

// ---------- Combat ----------

/** Cartes que le défenseur peut utiliser maintenant dans le combat (cliquables sur le tapis et en main). */
export function battleChoices(state: GameState, me: PlayerId) {
  const none = { defending: false, blockers: [] as string[], counters: [] as string[], events: [] as string[] };
  const battle = state.battle;
  if (!battle || state.pending.length > 0 || state.cards[battle.target].owner !== me) return none;
  if (battle.step === 'block') return { ...none, defending: true, blockers: availableBlockers(state, me) };
  const hand = state.players[me].zones.hand;
  const counters = hand.filter((uid) => counterValue(state, state.cards[uid]) > 0);
  const events = hand.filter((uid) => !counters.includes(uid) && hasTiming(getCard(state.cards[uid].cardId), 'Counter'));
  return { ...none, defending: true, counters, events };
}

/** Place de la ligne d'horizon (entre les deux tapis), pour y poser les bandeaux de combat et de ciblage. */
function useHorizon(active: boolean) {
  const [place, setPlace] = useState<{ top: number; left: number; right: number; width: number } | null>(null);
  useEffect(() => {
    if (!active) return;
    const measure = () => {
      const mat = document.querySelector('.playmat .mat.theirs')?.getBoundingClientRect();
      const mine = document.querySelector('.playmat .mat.mine')?.getBoundingClientRect();
      if (!mat || !mine) return;
      // Au milieu de l'écart entre les deux tapis.
      const next = {
        top: Math.round((mat.bottom + mine.top) / 2),
        left: Math.round(mat.left),
        right: Math.round(window.innerWidth - mat.right),
        width: Math.round(mat.width),
      };
      setPlace((old) => (old && old.top === next.top && old.left === next.left && old.right === next.right && old.width === next.width ? old : next));
    };
    measure();
    // Minuteur plutôt que requestAnimationFrame (suspendu en arrière-plan) : suit aussi les changements de taille.
    const timer = window.setInterval(measure, 300);
    window.addEventListener('resize', measure);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', measure);
    };
  }, [active]);
  return active ? place : null;
}

/**
 * PC : le bandeau de ciblage tient dans l'écart entre les deux tapis, sans couvrir de carte. Sur
 * téléphone (pas d'écart), sa place vient de mobile.css.
 */
function useTargetingPlace(targeting: boolean): React.CSSProperties | undefined {
  const place = useHorizon(targeting && !isTouchDevice());
  // `--mat-half` : pour se caler à gauche pendant un combat (horizon-site.css).
  return place ? { top: place.top, left: place.left + place.width / 2, maxWidth: place.width } : undefined;
}

/** Puissances du combat en cours, rappelées dans le bandeau qui prend la place du panneau de combat. */
function BattleRecap({ state }: { state: GameState }) {
  const battle = state.battle;
  if (!battle) return null;
  const atk = currentPower(state, state.cards[battle.attacker]) + battle.attackBonus;
  const def = currentPower(state, state.cards[battle.target]) + battle.defenseBonus;
  return (
    <span className="horizon-battle" translate="no">
      <b>{atk}</b> vs <b>{def}</b>
    </span>
  );
}

/** Bandeau sur l'horizon : un texte coupé s'affiche en entier dans une bulle au survol. */
function useClippedTip() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const onMouseOver = (e: React.MouseEvent) => {
    const el = (e.target as Element).closest<HTMLElement>('.on-horizon :is(.effect-text, .effect-steps li > span, p, .step-cond, .option-text)');
    if (!el || el.scrollHeight <= el.clientHeight + 1) return setTip(null);
    const box = el.getBoundingClientRect();
    setTip({ text: el.textContent ?? '', x: box.left + box.width / 2, y: box.top });
  };
  return {
    handlers: { onMouseOver, onMouseLeave: () => setTip(null) },
    bubble: tip && (
      <div className="horizon-tip" role="tooltip" style={{ left: tip.x, top: tip.y }}>
        {tip.text}
      </div>
    ),
  };
}

/**
 * Bandeau de combat posé sur l'horizon, visible par les deux joueurs. Le défenseur bloque et contre
 * en cliquant directement sur ses cartes (voir `battleChoices`) ; les Contres choisis ne partent
 * qu'à la confirmation.
 */
export function BattlePanel({
  state,
  me,
  dispatch,
  onHover,
  picked,
  onConfirm,
  onClear,
}: RulesProps & { picked: string[]; onConfirm: () => void; onClear: () => void }) {
  const battle = state.battle;
  const place = useHorizon(!!battle);
  if (!battle) return null;
  const attacker = state.cards[battle.attacker];
  const target = state.cards[battle.target];
  const atk = currentPower(state, attacker) + battle.attackBonus;
  const def = currentPower(state, target) + battle.defenseBonus;
  const iDefend = target.owner === me;
  const waitingEffect = state.pending.length > 0;
  const { blockers, counters, events } = battleChoices(state, me);
  const reactions = iDefend && !waitingEffect ? opponentAttackEffects(state, me) : [];

  const message = waitingEffect
    ? "Résolution d'un effet en cours…"
    : !iDefend
      ? battle.step === 'block'
        ? 'Ton adversaire choisit de bloquer ou non…'
        : 'Ton adversaire joue ses contres…'
      : battle.step === 'block'
        ? blockers.length
          ? 'Clique un [Blocker] en surbrillance pour bloquer'
          : 'Aucun [Blocker] disponible'
        : picked.length
          ? `${picked.length} carte${picked.length > 1 ? 's' : ''} choisie${picked.length > 1 ? 's' : ''} : confirme pour contrer`
          : counters.length + events.length
            ? 'Contre : choisis des cartes en surbrillance dans ta main'
            : 'Aucune carte de contre en main';
  // Aperçu de la sélection : valeur ajoutée si elle est confirmée (effets des Événements non comptés).
  const pickedValue = picked.filter((uid) => counters.includes(uid)).reduce((n, uid) => n + counterValue(state, state.cards[uid]), 0);
  const pickedEvents = picked.filter((uid) => events.includes(uid)).length;
  const pickedLabel = [pickedValue > 0 && `+${pickedValue}`, pickedEvents > 0 && `${pickedEvents} Év.`].filter(Boolean).join(' · ');

  const power = (uid: string, value: number, side: string) => {
    const card = state.cards[uid];
    return (
      <span
        className={`battle-power ${side}`}
        title={getCard(card.cardId)?.name}
        onMouseEnter={() => onHover(card.cardId)}
        onMouseLeave={() => onHover(null)}
      >
        {value}
      </span>
    );
  };
  const signed = (n: number) => `${n > 0 ? '+' : '−'}${Math.abs(n)}`;
  const notes = [
    battle.attackBonus !== 0 && `attaque ${signed(battle.attackBonus)}`,
    battle.defenseBonus !== 0 && `contre ${signed(battle.defenseBonus)}`,
    battle.blocker && 'Bloqueur',
  ].filter(Boolean);

  return (
    <section
      className={`battle-panel${iDefend && !waitingEffect ? ' my-move' : ''}`}
      style={place ? { top: place.top, right: place.right, maxWidth: place.width } : undefined}
      aria-label="Combat en cours"
      aria-live="polite"
    >
      <div className="battle-score">
        <div className="battle-numbers">
          {power(battle.attacker, atk, 'attack')}
          <small>vs</small>
          {power(battle.target, def, 'defense')}
          {pickedValue > 0 && <span className="battle-preview">→ {def + pickedValue}</span>}
        </div>
        <span className={`battle-verdict ${atk >= def ? 'hit' : 'safe'}`}>{atk >= def ? 'Touche' : 'Résiste'}</span>
      </div>
      <div className="battle-info">
        <span>{message}</span>
        {notes.length > 0 && <small>{notes.join(' · ')}</small>}
      </div>
      {reactions.map((uid) => (
        <button
          key={uid}
          className="battle-reaction"
          title="Effet [On Your Opponent's Attack]"
          onClick={() => dispatch({ type: 'activateEffect', player: me, uid, timing: "On Your Opponent's Attack" })}
          onMouseEnter={() => onHover(state.cards[uid].cardId)}
          onMouseLeave={() => onHover(null)}
        >
          Effet : {getCard(state.cards[uid].cardId)?.name}
        </button>
      ))}
      {/* Sélection en cours : « Résoudre » est remplacé, pour ne pas finir le combat sans l'envoyer. */}
      {picked.length > 0 ? (
        <>
          <button className="battle-clear" data-shortcut="cancel" onClick={onClear}>
            Retirer
          </button>
          <button className="battle-confirm" data-shortcut="confirm" onClick={onConfirm}>
            Contrer {pickedLabel}
          </button>
        </>
      ) : iDefend && !waitingEffect && (
        <button
          className="battle-resolve"
          data-shortcut="pass"
          onClick={() => dispatch(battle.step === 'block' ? { type: 'block', player: me, blocker: null } : { type: 'endCounters', player: me })}
        >
          {battle.step === 'block' ? 'Ne pas bloquer' : 'Résoudre'}
        </button>
      )}
    </section>
  );
}

// ---------- Choix en attente ----------

/** Choix en attente du joueur, et les annonces de l'automatisme (qui survivent à la fenêtre). */
export function PendingPrompt(props: RulesProps) {
  // Une seule ligne : les gestes d'une même carte s'y ajoutent, une autre carte la remplace.
  const [notice, setNotice] = useState<{ id: number; name: string; texts: string[] } | null>(null);
  const [leaving, setLeaving] = useState(false);
  const nextId = useRef(0);
  const timers = useRef<number[]>([]);
  const stopTimers = () => timers.current.forEach((t) => window.clearTimeout(t));
  useEffect(() => stopTimers, []);
  const announce = useCallback(({ name, text }: Notice) => {
    const id = ++nextId.current;
    stopTimers();
    setLeaving(false);
    setNotice((old) => (old?.name === name ? { ...old, texts: [...old.texts, text].slice(-4) } : { id, name, texts: [text] }));
    timers.current = [
      window.setTimeout(() => setLeaving(true), NOTICE_TIME),
      window.setTimeout(() => setNotice(null), NOTICE_TIME + NOTICE_FADE),
    ];
  }, []);
  return (
    <>
      <Prompt {...props} announce={announce} />
      {notice && (
        <div className={`auto-notices${leaving ? ' leaving' : ''}`} role="status">
          <div key={notice.id} className="auto-notice">
            ✦ <strong translate="no">{notice.name}</strong>{' '}
            {notice.texts.map((text, i) => (
              <Fragment key={i}>
                {i > 0 && ' · '}
                <span>{text}</span>
              </Fragment>
            ))}
          </div>
        </div>
      )}
    </>
  );
}

/** Choix en attente du joueur (Trigger, limite de Personnages, effet), ou bandeau d'attente. */
function Prompt(props: RulesProps & { announce: (notice: Notice) => void }) {
  const { state, me, dispatch, onHover } = props;
  const pending = state.pending[0];
  if (!pending) return null;
  // Effet de l'adversaire en cours : fenêtre avec la carte et son effet, pour suivre ce qu'il fait.
  if (pending.player !== me && pending.kind === 'effect') {
    return <OpponentEffect key={`${pending.uid}-${pending.timing}`} state={state} uid={pending.uid} timing={pending.timing} onHover={onHover} />;
  }
  if (pending.player !== me) {
    return (
      <div className="pending-banner" role="status">
        {state.players[pending.player].name}{' '}
        {pending.kind === 'trigger'
          ? 'regarde sa carte de Vie…'
          : pending.kind === 'characterLimit'
            ? 'choisit un Personnage à défausser…'
            : pending.kind === 'handChoice'
              ? `choisit ${pending.count} carte(s) de ${pending.dest === 'bounce' || pending.dest === 'fieldBottom' ? 'son terrain' : pending.pool && pending.dest !== 'play' ? 'sa défausse' : 'sa main'} à ${{ trash: 'défausser', deckBottom: 'placer sous son deck', fieldBottom: 'placer sous son deck', bounce: 'renvoyer en main', play: 'jouer' }[pending.dest]}…`
              : pending.kind === 'revealHand'
                ? 'doit accepter de révéler sa main…'
              : pending.kind === 'optionChoice'
                ? 'choisit l’option de ton effet…'
                : pending.kind === 'damageReplacement'
                  ? 'décide d’utiliser un effet de remplacement contre les dégâts…'
                : pending.kind === 'replacement'
                  ? `décide d’utiliser un effet de remplacement pour garder ${getCard(state.cards[pending.uid]?.cardId ?? '')?.name ?? 'son Personnage'}…`
                  : 'résout un effet…'}
      </div>
    );
  }

  // PC : ces décisions tiennent dans le bandeau entre les tapis (une phrase, quelques boutons).
  const banner = !isTouchDevice();
  if (pending.kind === 'handChoice') return <HandChoice key={state.pending.length} {...props} />;
  if (pending.kind === 'revealHand')
    return (
      <Dock title="Effet adverse" targeting={banner} battle={state}>
        <p className="effect-text">L'effet de {state.players[pending.by].name} t'oblige à révéler ta main ({state.players[me].zones.hand.length} carte(s)).</p>
        <div className="modal-actions">
          <button className="lobby-lock" data-shortcut="confirm" onClick={() => dispatch({ type: 'resolveRevealHand', player: me })}>
            Accepter et révéler ma main
          </button>
        </div>
      </Dock>
    );
  if (pending.kind === 'replacement') return <ReplacementChoice key={`${pending.uid}-${state.pending.length}`} {...props} />;

  // « Your opponent chooses one » : c'est à moi de choisir l'option de l'effet adverse.
  if (pending.kind === 'optionChoice') {
    return (
      <Dock title="Choisis une option" targeting={banner} battle={state}>
        <div className="effect-head">
          <Thumb state={state} uid={pending.uid} onHover={onHover} />
          <p className="effect-text">
            L'effet de <strong>{getCard(state.cards[pending.uid]?.cardId ?? '')?.name}</strong> ({state.players[pending.by].name}) te
            laisse choisir une option :
          </p>
        </div>
        <div className="option-list">
          {pending.options.map((text, i) => (
            <button key={i} className="option-button" data-shortcut={`option${i + 1}`} onClick={() => dispatch({ type: 'chooseOption', player: me, index: i })}>
              <span className="option-number">{i + 1}</span> <span className="option-text">{text}</span>
            </button>
          ))}
        </div>
      </Dock>
    );
  }

  if (pending.kind === 'trigger') {
    const data = getCard(state.cards[pending.uid].cardId);
    const triggerRestriction = timingRestriction(data, 'Trigger');
    const myTurn = state.turn.activePlayer === me;
    const triggerBlocked = (triggerRestriction === 'yourTurn' && !myTurn) || (triggerRestriction === 'opponentsTurn' && myTurn);
    return (
      <Dock title="[Trigger] !" targeting={banner} battle={state}>
        <div className="effect-head">
          <Thumb state={state} uid={pending.uid} onHover={onHover} />
          <div>
            <strong>{data?.name}</strong>
            <p className="effect-text">{effectText(data, 'Trigger')}</p>
          </div>
        </div>
        <p className="effect-note">
          Seul son effet <strong>[Trigger]</strong> peut s'activer (pas son effet [On Play]). L'adversaire ne voit la carte que si tu l'actives.
        </p>
        {triggerBlocked && (
          <p className="effect-warning">
            ⚠ Ce [Trigger] ne vaut que pendant {triggerRestriction === 'yourTurn' ? 'ton tour' : 'le tour adverse'} : tu ne peux pas
            l'activer maintenant.
          </p>
        )}
        <div className="modal-actions">
          <button
            className="lobby-lock"
            data-shortcut="triggerActivate"
            disabled={triggerBlocked}
            onClick={() => dispatch({ type: 'resolveTrigger', player: me, activate: true })}
          >
            Activer le Trigger
          </button>
          <button className="vs-second" data-shortcut="triggerHand" onClick={() => dispatch({ type: 'resolveTrigger', player: me, activate: false })}>
            Prendre la carte en main
          </button>
        </div>
      </Dock>
    );
  }

  if (pending.kind === 'damageReplacement') {
    const options = damageReplacements(state, me);
    const hits = state.pendingDamage?.hits ?? 1;
    return (
      <Dock title="Tu vas subir des dégâts" targeting={banner} battle={state}>
        <p className="effect-text">
          Ton Leader va perdre {hits > 1 ? `${hits} Vies` : 'une Vie'}. Utiliser un effet de remplacement pour éviter {hits > 1 ? 'le premier dégât' : 'ce dégât'} ?
        </p>
        {options.map((o) => (
          <div key={o.source} className="effect-head">
            <Thumb state={state} uid={o.source} onHover={onHover} />
            <button className="lobby-lock" onClick={() => dispatch({ type: 'resolveDamageReplacement', player: me, source: o.source })}>
              {getCard(state.cards[o.source].cardId)?.name} : {o.trashSelf ? 'défausser cette carte à la place' : o.instead}
            </button>
          </div>
        ))}
        <div className="modal-actions">
          <button className="vs-second" onClick={() => dispatch({ type: 'resolveDamageReplacement', player: me, source: null })}>
            Subir le dégât
          </button>
        </div>
      </Dock>
    );
  }

  if (pending.kind === 'characterLimit') return <CharacterLimit key={pending.uid} {...props} uid={pending.uid} />;

  if (pending.kind !== 'effect') return null;
  return <EffectAssistant key={`${pending.uid}-${pending.timing}`} {...props} uid={pending.uid} timing={pending.timing} />;
}

const REMOVAL_LABELS = {
  ko: 'mettre K.O.',
  bounce: 'renvoyer dans ta main',
  bottom: 'placer sous ton deck',
  trash: 'défausser',
  life: 'placer dans tes Vies',
  rest: 'épuiser',
} as const;

/**
 * Un effet adverse va retirer un de mes Personnages : j'ai un effet de remplacement (Kyo…).
 * Je choisis lequel utiliser (et les cartes à défausser pour le payer), ou je laisse faire.
 */
function ReplacementChoice({ state, me, dispatch, onHover }: RulesProps) {
  const pending = state.pending[0];
  const [source, setSource] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  if (pending?.kind !== 'replacement') return null;
  const options = replacementsFor(state, pending.uid, pending.removal, !!pending.attacker, pending.by === pending.player);
  const found = options.find((o) => o.source === source) ?? (options.length === 1 ? options[0] : undefined);
  const option = found;
  const mandatory = options.some((o) => o.mandatory);
  const hand = state.players[me].zones.hand;
  const eligible = option?.trash
    ? hand.filter((u) => matchesFilter(getCard(state.cards[u].cardId), option.trash!.filter))
    : option?.pick?.candidates ?? [];
  const needed = option?.trash?.count ?? option?.pick?.count ?? 0;
  const toggle = (uid: string) => setPicked((p) => (p.includes(uid) ? p.filter((u) => u !== uid) : p.length < needed ? [...p, uid] : p));
  const pickHint = option?.pick
    ? option.pick.action === 'rest'
      ? ` Choisis ${needed} carte(s) à épuiser.`
      : ` Choisis ${needed} carte(s) à placer sous le deck${option.pick.action === 'trashBottom' ? ' depuis ta défausse (dans l’ordre voulu)' : ''}.`
    : '';
  const target = getCard(state.cards[pending.uid]?.cardId ?? '')?.name;
  // PC : bandeau entre les tapis tant que rien n'est à choisir hors de la table (sinon fenêtre : défausse).
  const banner = !isTouchDevice() && (needed === 0 || onTable(state, me, eligible));
  return (
    <Dock title="Effet de remplacement" targeting={banner} battle={state}>
      <div className="effect-head">
        <Thumb state={state} uid={pending.uid} onHover={onHover} />
        <p className="effect-text">
          {pending.attacker ? 'Le combat de' : "L'effet de"} {state.players[pending.by].name} va {REMOVAL_LABELS[pending.removal]} <strong>{target}</strong>
          {mandatory ? '. Un effet obligatoire s’applique à la place :' : ". Tu peux l'en empêcher :"}
        </p>
      </div>
      {options.length > 1 && (
        <div className="option-list">
          {options.map((o) => (
            <button
              key={o.source}
              className={`option-button${o.source === option?.source ? ' selected' : ''}`}
              onClick={() => {
                setSource(o.source);
                setPicked([]);
              }}
            >
              <strong>{getCard(state.cards[o.source].cardId)?.name}</strong> : {o.instead}
            </button>
          ))}
        </div>
      )}
      {option && (
        <>
          <p className="battle-info">
            {getCard(state.cards[option.source].cardId)?.name} : « {option.instead} » à la place.
            {!option.auto && !option.trash && !option.pick && ' Applique ce coût à la main après avoir confirmé.'}
            {pickHint}
            {option.restSelf && ' La carte qui porte l’effet sera aussi épuisée.'}
          </p>
          {needed > 0 && (
            <div className="rules-thumbs">
              {eligible.map((uid) => (
                <Thumb key={uid} state={state} uid={uid} selected={picked.includes(uid)} onHover={onHover} onClick={() => toggle(uid)} />
              ))}
            </div>
          )}
        </>
      )}
      <div className="modal-actions">
        <button
          className="lobby-lock"
          data-shortcut="confirm"
          disabled={!option || picked.length < needed}
          onClick={() =>
            option && dispatch({ type: 'resolveReplacement', player: me, source: option.source, ...(option.pick ? { pick: picked } : { trash: picked }) })
          }
        >
          {option?.trash
            ? `Défausser (${picked.length}/${needed}) et garder ${target}`
            : option?.pick
              ? `${option.pick.action === 'rest' ? 'Épuiser' : 'Placer sous le deck'} (${picked.length}/${needed}) et garder ${target}`
              : `Garder ${target}`}
        </button>
        {!mandatory && (
          <button className="vs-second" data-shortcut="decline" onClick={() => dispatch({ type: 'resolveReplacement', player: me, source: null })}>
            Laisser faire
          </button>
        )}
      </div>
    </Dock>
  );
}

/** 6e Personnage : lequel défausser ? Désigné sur le tapis, puis « Valider ». */
function CharacterLimit({ state, me, dispatch, onHover, uid }: RulesProps & { uid: string }) {
  const [picked, setPicked] = useState<string | null>(null);
  return (
    <Dock title="5 Personnages maximum" targeting>
      <p className="effect-text">Choisis le Personnage à défausser pour poser {getCard(state.cards[uid].cardId)?.name} :</p>
      <div className="rules-thumbs">
        {state.players[me].zones.characters.map((u) => (
          <Thumb key={u} state={state} uid={u} selected={picked === u} onHover={onHover} onClick={() => setPicked((p) => (p === u ? null : u))} />
        ))}
      </div>
      <div className="modal-actions">
        <button
          className="lobby-lock"
          data-shortcut="confirm"
          disabled={!picked}
          onClick={() => picked && dispatch({ type: 'resolveCharacterLimit', player: me, trashUid: picked })}
        >
          Valider
        </button>
      </div>
    </Dock>
  );
}

/** L'effet adverse m'oblige à choisir des cartes de ma main (défausse ou dessous du deck). */
function HandChoice({ state, me, dispatch, onHover }: RulesProps) {
  const pending = state.pending[0];
  const [picked, setPicked] = useState<string[]>([]);
  if (pending?.kind !== 'handChoice') return null;
  const hand = pending.pool ?? state.players[me].zones.hand;
  const source = pending.dest === 'bounce' || pending.dest === 'fieldBottom' ? 'ton terrain' : pending.pool && pending.dest !== 'play' ? 'ta défausse' : 'ta main';
  const needed = Math.min(pending.count, hand.length);
  const toggle = (uid: string) =>
    setPicked((p) => (p.includes(uid) ? p.filter((u) => u !== uid) : p.length < pending.count ? [...p, uid] : p));
  const what = { trash: 'défausser', deckBottom: 'placer sous ton deck', fieldBottom: 'placer sous ton deck', bounce: 'renvoyer en main', play: 'jouer' }[pending.dest];
  const button = { trash: 'Défausser', deckBottom: 'Placer sous le deck', fieldBottom: 'Placer sous le deck', bounce: 'Renvoyer en main', play: 'Jouer' }[pending.dest];
  // Cartes toutes sur la table (main, terrain) : bandeau fin et « Valider ». Défausse : fenêtre.
  const targeting = onTable(state, me, hand);
  return (
    <Dock title="Effet adverse" targeting={targeting} battle={state}>
      <p className="effect-text">
        L'effet de {state.players[pending.by].name} {pending.dest === 'play' ? 'te permet de' : "t'oblige à"} {what} {needed} carte(s) de {source}
        {pending.optional ? ' (facultatif)' : ''}. Choisis-les :
      </p>
      <div className="rules-thumbs">
        {hand.map((uid) => (
          <Thumb key={uid} state={state} uid={uid} selected={picked.includes(uid)} onHover={onHover} onClick={() => toggle(uid)} />
        ))}
      </div>
      <div className="modal-actions">
        <button
          className="lobby-lock"
          data-shortcut="confirm"
          disabled={pending.dest === 'play' ? picked.length === 0 : picked.length !== needed}
          onClick={() => dispatch({ type: 'resolveHandChoice', player: me, uids: picked })}
        >
          {targeting ? 'Valider' : button} ({picked.length}/{needed})
        </button>
        {pending.optional && (
          <button className="vs-second" data-shortcut="decline" onClick={() => dispatch({ type: 'resolveHandChoice', player: me, uids: [] })}>
            Ne rien faire
          </button>
        )}
      </div>
    </Dock>
  );
}

/**
 * Fenêtre de résolution (choix en attente, deck, défausse…) : en bas de l'écran, sans bloquer la
 * table, comme la fenêtre d'effet. « Réduire » la replie en pastille ; le contenu reste monté
 * (les cartes déjà choisies sont gardées).
 */
export function Dock({
  title,
  children,
  wide,
  targeting,
  battle,
}: {
  title: React.ReactNode;
  children: React.ReactNode;
  wide?: boolean;
  /** Cibles toutes sur la table : bandeau fin, sans les miniatures. */
  targeting?: boolean;
  /** Partie, pour rappeler le combat en cours dans le bandeau. */
  battle?: GameState;
}) {
  const [small, setSmall] = useState(false);
  const place = useTargetingPlace(!!targeting);
  const tip = useClippedTip();
  return (
    <TargetContext.Provider value={true}>
      {place && !small && tip.bubble}
      {small && (
        <button className="opponent-effect-mini own-effect" data-shortcut="expand" onClick={() => setSmall(false)}>
          ✦ {title} — afficher
        </button>
      )}
      <section {...tip.handlers} className={`opponent-effect own-effect${wide ? ' dock-wide' : ''}${targeting ? ' targeting-dock' : ''}${place ? ' on-horizon' : ''}`} style={place} hidden={small} aria-label={typeof title === 'string' ? title : undefined}>
        <header>
          <span>
            ✦ <strong>{title}</strong>
          </span>
          <button className="link" data-shortcut="reduce" onClick={() => setSmall(true)}>
            Réduire
          </button>
        </header>
        <div className="own-effect-main">
          {place && battle && <BattleRecap state={battle} />}
          {children}
        </div>
      </section>
    </TargetContext.Provider>
  );
}

// ---------- Assistant d'effets ----------

const TIMING_LABELS: Record<string, string> = {
  Delayed: 'Effet retardé',
  'On Play': 'Quand jouée',
  'When Attacking': 'Quand elle attaque',
  'Activate: Main': 'Activation (phase principale)',
  Trigger: '[Trigger] de la carte de Vie',
  Counter: 'Contre',
  'On K.O.': 'Quand mise K.O.',
  'End of Your Turn': 'Fin de ton tour',
  "On Your Opponent's Attack": "Pendant l'attaque adverse",
  'On Block': 'Quand elle bloque',
  Main: 'Événement',
  'Start of Game': 'Début de partie',
  Reaction: 'Personnage joué depuis la défausse',
  'Reaction:donReturned': 'DON!! retournée au deck DON!!',
  'Reaction:opponentCharacterKO': 'Personnage adverse mis K.O.',
  'Reaction:characterKO': 'Personnage mis K.O.',
  'Reaction:ownCharacterKO': 'Ton Personnage a été mis K.O.',
  'Reaction:leaderBattle': 'Ton Leader attaque ou est attaqué',
  'Reaction:opponentEvent': "L'adversaire a activé un Événement",
  'Reaction:ownEvent': 'Tu as activé un Événement',
  'Reaction:selfRested': 'Cette carte vient de s’épuiser',
  'Reaction:handTrashed': 'Carte défaussée de ta main par un effet',
  'Reaction:opponentLifeRemoved': 'Carte retirée des Vies adverses',
  'Reaction:anyLifeRemoved': 'Carte de Vie retirée',
  'Reaction:drawOutside': 'Pioche hors de la phase de pioche',
  'Reaction:battleKO': 'Personnage adverse mis K.O. en combat',
  'Reaction:attackDamage': 'Son attaque a infligé des dégâts',
  'Reaction:dealDamage': 'Dégâts infligés aux Vies adverses',
};

/**
 * Assistant d'effets : le texte de la carte, et un bouton par étape reconnue
 * (piocher, ajouter une DON!!, K.O., bonus de puissance, recherche…). Les étapes sont facultatives
 * (« jusqu'à ») ; ce qui n'est pas reconnu se fait à la main, puis « Terminer l'effet ».
 */
function EffectAssistant({
  state, me, dispatch, onHover, uid, timing, online, onOpenPile, auto, announce,
}: RulesProps & { uid: string; timing: string; announce: (notice: Notice) => void }) {
  const card = state.cards[uid];
  const data = getCard(card.cardId);
  const queued = state.pending.find((p) => p.kind === 'effect' && p.uid === uid && p.timing === timing);
  const text = (queued?.kind === 'effect' ? queued.text : undefined) ?? resolvingText(card.cardId, timing);
  const [small, setSmall] = useState(false);
  const [forceManual, setForceManual] = useState(false);
  /** Dernier affichage montré au joueur (rien tant que tout s'applique seul). */
  const view = useRef<React.ReactElement | null>(null);
  /** Barre compacte : texte complet et outils manuels seulement à la demande. */
  const [more, setMore] = useState(false);
  // Effet à choix : les étapes communes, puis celles de l'option choisie seulement.
  const choice = useMemo(() => parseChoice(text ?? ''), [text]);
  const baseSteps = useMemo(() => parseEffect(choice ? choice.before : text ?? ''), [choice, text]);
  // Étapes faites : gardées dans l'état de la partie (elles survivent à un choix demandé à l'adversaire).
  const current = state.pending.find((p) => p.kind === 'effect' && p.uid === uid && p.timing === timing);
  const done = current?.kind === 'effect' ? current.done ?? [] : [];
  const chosen = current?.kind === 'effect' ? current.choice : undefined;
  const optionSteps = useMemo(
    () => (choice && chosen !== undefined ? parseEffect(choice.options[chosen] ?? '') : []),
    [choice, chosen],
  );
  // « Then, … » écrit après les options : fait une fois l'option choisie.
  const afterSteps = useMemo(() => (choice?.after ? parseEffect(choice.after.replace(/^Then,\s*/i, '')) : []), [choice]);
  // « Look at 2 cards » : la fenêtre du dessus du deck s'ouvre sur ce nombre de cartes.
  const lookCount = Number(/Look at (\d+) cards?/i.exec(text ?? '')?.[1] ?? 0) || undefined;
  // « Reveal 1 {X} type card from your hand » : bouton « Révéler » dans les outils.
  const reveal = useMemo(() => parseRevealFromHand(text ?? ''), [text]);
  // « Reveal 1 card from the top of your deck » : bouton « Révéler le dessus du deck » (sauf si c'est
  // déjà une étape de l'assistant).
  const revealTop = baseSteps.some((s) => s.kind === 'revealTop') ? 0 : parseRevealTop(text ?? '');
  // [Your Turn] / [Opponent's Turn] : prévenir si l'effet ne vaut pas pendant ce tour.
  const restriction = timingRestriction(data, timing);
  const ownersTurn = state.turn.activePlayer === me;
  const blocked = (restriction === 'yourTurn' && !ownersTurn) || (restriction === 'opponentsTurn' && ownersTurn);

  const apply = (i: number, op: EffectOp) => dispatch({ type: 'applyEffect', player: me, op, step: i });
  // Les étapes se font dans l'ordre du texte, coût payé et condition remplie (rules/stepChoices.ts) ;
  // une étape facultative peut être passée pour atteindre la suivante.
  const [skipped, setSkipped] = useState<number[]>([]);
  const effect = current?.kind === 'effect' ? current : undefined;
  const lead = effect ? effectParts(state, effect).lead : undefined;
  // Étapes obligatoires sans choix et fermeture de l'effet (rules/autoResolve.ts).
  const next = auto && effect && !forceManual && !blocked ? autoMove(state, effect, skipped) : null;
  const playNext = useRef(() => {});
  playNext.current = () => {
    if (!next || !effect) return;
    if (next.type === 'skip') {
      setSkipped((s) => [...s, next.index]);
      return;
    }
    const name = data?.name ?? '';
    const stamp = { uid, timing, at: done.length };
    if (next.type === 'apply') {
      next.ops.forEach((op, k) => dispatch({ type: 'applyEffect', player: me, op, step: next.index, auto: { ...stamp, at: stamp.at + k } }));
      announce({ name, text: describeStep(next.step) });
      return;
    }
    dispatch({ type: 'finishEffect', player: me, declined: done.length === 0, auto: stamp });
    if (next.reason === 'noTarget') announce({ name, text: 'Effet fermé : aucune cible possible' });
    if (next.reason === 'cost') announce({ name, text: 'Effet fermé : coût impossible à payer' });
    if (next.reason === 'condition') announce({ name, text: 'Effet fermé : condition non remplie' });
  };
  // Fermeture avec une carte révélée à l'écran : la fenêtre reste le temps de la voir. Tout autre
  // geste automatique est immédiat, et la fenêtre ne change pas pendant ce temps (voir `view`).
  const showing = next?.type === 'finish' && !!next.shows;
  const instant = !!next && !showing;
  useEffect(() => {
    if (!instant) return;
    const timer = window.setTimeout(() => playNext.current(), AUTO_DELAY);
    return () => window.clearTimeout(timer);
  }, [instant, state, skipped]);
  // « Plus » ouvert : le joueur lit, on ne ferme pas sous ses yeux.
  useEffect(() => {
    if (!showing || more) return;
    const timer = window.setTimeout(() => playNext.current(), SHOW_DELAY);
    return () => window.clearTimeout(timer);
  }, [showing, more]);
  // « Résoudre manuellement » : on laisse l'automatisation de côté et on applique l'effet à la main.
  const manual = forceManual || (!steps0(baseSteps, choice) && !blocked);
  const revealed = current?.kind === 'effect' ? current.revealed ?? [] : [];
  const counts = effect ? { trashed: effect.trashed, ko: effect.ko, placed: effect.placed, rested: effect.restedDon } : {};
  // Bandeau fin (même contenu que la fenêtre : la sélection reste avec « Plus ») quand il suffit de
  // désigner des cartes sur la table : une seule étape à jouer après le coût, ou, sur PC, le coût
  // (une étape à la fois).
  const banner = ((): { index: number; cost: boolean; position: string | null } | null => {
    if (!effect || manual || blocked || (choice && chosen === undefined) || (revealed.length && isTouchDevice())) return null;
    const { steps, costSteps } = effectParts(state, effect);
    // Coût d'un [On Your Opponent's Attack] : la carte a été épuisée à l'activation.
    const paid = (s: EffectStep) => timing === "On Your Opponent's Attack" && card.rested && s.kind === 'restOwn' && !!s.self;
    const open = steps.filter(
      ({ index, step }) =>
        !done.includes(index) && !skipped.includes(index) && !(index < costSteps && paid(step)) && stepBlock(state, effect, index, skipped) === null,
    );
    const position = (s: (typeof steps)[number]) => (steps.length > 1 ? `${steps.indexOf(s) + 1}/${steps.length}` : null);
    // Carte révélée (PC) : montrée dans le bandeau avec l'étape qui la suit, même interdite par sa
    // condition ; sans étape restante, la carte seule.
    if (revealed.length) {
      if (open.length > 1) return null;
      const after = open[0] ?? steps.find(({ index }) => index >= costSteps && !done.includes(index) && !skipped.includes(index));
      if (after && open.length && !fitsBanner(state, me, uid, liveStep(after.step, state, me, counts))) return null;
      return { index: after?.index ?? -1, cost: false, position: after ? position(after) : null };
    }
    const first = open[0];
    if (!first) return null;
    const cost = first.index < costSteps;
    const step = liveStep(first.step, state, me, counts);
    if (cost ? isTouchDevice() || !fitsBanner(state, me, uid, step) : open.length !== 1 || !targetsOnTable(state, me, uid, step)) return null;
    return { index: first.index, cost, position: position(first) };
  })();
  const shownBanner = !more && !manual ? banner : null;
  const targeting = !!shownBanner;
  const targetIndex = banner?.index ?? null;
  const horizon = useTargetingPlace(targeting);
  const tip = useClippedTip();
  const renderSteps = (steps: EffectStep[], offset: number) =>
    steps.map((raw, k) => {
      const i = offset + k;
      const step = liveStep(raw, state, me, counts);
      const note = stepNote(raw, counts);
      const finished = done.includes(i);
      const block = effect ? stepBlock(state, effect, i, skipped) : null;
      // Condition « If … » de la phrase, ou de tout l'effet : montrée, vérifiée quand elle est comprise.
      // (La condition de tout l'effet ne se relit plus une fois l'effet commencé.)
      const started = done.length > 0 && (step.cond ?? lead) === lead;
      const cond = started ? undefined : step.cond ?? lead;
      const met = block === 'condition' ? false : cond ? checkCondition(cond, state, card) : true;
      // « Passer » seulement si une étape suivante attend et que celle-ci n'est pas obligatoire.
      const skippable =
        !finished && !block && !!effect && !skipped.includes(i) && !mustDo(state, effect, raw) &&
        effectParts(state, effect).steps.some((s) => s.index > i && stepBlock(state, effect, s.index, skipped) === 'previous');
      return (
        <li key={i} className={i === targetIndex ? 'target-step' : finished ? 'done' : block === 'condition' ? 'cond-false' : block ? 'waiting' : undefined}>
          {i === targetIndex && targeting && (shownBanner!.cost || shownBanner!.position) && (
            <b className="step-tag">
              {shownBanner!.cost && <span>Coût</span>}
              {shownBanner!.position && <small translate="no">{shownBanner!.position}</small>}
            </b>
          )}
          <span>{describeStep(step)}</span>
          {note && !finished && <small className="step-cond unknown">{note}</small>}
          {/* La condition de tout l'effet n'est écrite qu'une fois. */}
          {cond && !finished && (cond !== lead || i === 0) && (
            <small className={`step-cond ${met === true ? 'ok' : met === false ? 'ko' : 'unknown'}`}>
              {/* Une phrase entière : sinon elle reste en français dans l'affichage anglais. */}
              {met === true ? `✓ Condition remplie : « ${cond} »` : met === false ? `✗ Condition non remplie : « ${cond} »` : `? Condition à vérifier : « ${cond} »`}
            </small>
          )}
          {block === 'cost' && <small className="step-cond unknown">Paie d'abord le coût ci-dessus.</small>}
          {block === 'previous' && <small className="step-cond unknown">Résous d'abord l'étape précédente.</small>}
          {block === 'order' && <small className="step-cond unknown">Étape passée.</small>}
          {finished ? (
            <em>fait</em>
          ) : // Bandeau, étape interdite par sa condition : sa raison suffit, sans bouton éteint.
          targeting && i === targetIndex && block === 'condition' ? null : (
            <div className="step-controls">
              {block ? (
                <button disabled>Appliquer</button>
              ) : (
                <StepControl
                  state={state}
                  me={me}
                  uid={uid}
                  step={step}
                  onApply={(op) => apply(i, op)}
                  onHover={onHover}
                  board={targeting && i === targetIndex}
                  paying={targeting && i === targetIndex && shownBanner!.cost}
                />
              )}
              {skippable && (
                <button className="link" data-shortcut="skip" onClick={() => setSkipped((s) => [...s, i])}>
                  Passer
                </button>
              )}
            </div>
          )}
        </li>
      );
    });
  const tools = onOpenPile && (
    <div className="effect-tools">
      <span>À la main :</span>
      <button onClick={() => onOpenPile('top', lookCount)}>Regarder le dessus du deck{lookCount ? ` (${lookCount})` : ''}</button>
      <button onClick={() => onOpenPile('deck')}>Chercher dans le deck</button>
      <button onClick={() => onOpenPile('trash')}>Défausse</button>
      {revealTop > 0 && (
        <button onClick={() => dispatch({ type: 'applyEffect', player: me, op: { op: 'reveal', top: revealTop } })}>
          Révéler {revealTop > 1 ? `les ${revealTop} cartes` : 'la carte'} du dessus du deck
        </button>
      )}
      {reveal && (
        <RevealTool
          state={state}
          me={me}
          reveal={reveal}
          onHover={onHover}
          onReveal={(uids) => dispatch({ type: 'applyEffect', player: me, op: { op: 'reveal', uids } })}
        />
      )}
      <DrawTool onDraw={(count) => dispatch({ type: 'applyEffect', player: me, op: { op: 'draw', count } })} />
    </div>
  );
  // Raccourci « Refuser » sur un effet pas commencé : seulement s'il a un coût (facultatif) ou
  // aucune étape obligatoire.
  const declinable = ((): boolean => {
    if (manual || !effect || choice) return false;
    const { steps, costSteps } = effectParts(state, effect);
    return costSteps > 0 || !steps.some((s) => mustDo(state, effect, s.step));
  })();
  const actions = (
    <div className="modal-actions">
      {/* Raccourci « Valider » : pas avant qu'une étape soit faite, pour ne pas passer un effet par erreur. */}
      <button
        className="lobby-lock"
        data-shortcut={done.length > 0 ? 'finish decline' : manual ? 'finish' : declinable ? 'decline' : undefined}
        // Effet entamé : ce qui est obligatoire (défausser après avoir pioché…) se termine d'abord.
        disabled={!manual && !blocked && !!effect && unfinished(state, effect)}
        title={!manual && !blocked && !!effect && unfinished(state, effect) ? "Résous d'abord les étapes obligatoires" : undefined}
        onClick={() => dispatch({ type: 'finishEffect', player: me, declined: steps0(baseSteps, choice) && !forceManual })}
      >
        {/* Coût en bandeau, rien de payé : fermer l'effet, c'est refuser. */}
        {shownBanner?.cost && done.length === 0 ? 'Refuser' : steps0(baseSteps, choice) ? 'Terminer l’effet' : 'Effet résolu'}
      </button>
      {/* Retour à l'état d'avant l'action qui a déclenché l'effet (ex. la carte jouée revient en main). */}
      <button
        className="vs-second"
        disabled={!!state.undoRequest}
        title={online ? "Demande à l'adversaire d'annuler" : "Revient à l'état d'avant l'action qui a déclenché l'effet"}
        onClick={() => dispatch({ type: 'requestUndo', player: me, scope: 'effect' })}
      >
        {state.undoRequest?.by === me ? 'Annulation demandée…' : '↶ Annuler'}
      </button>
    </div>
  );

  // Même fenêtre que chez l'adversaire : en bas, sans bloquer la table, réductible.
  // Réduite, la fenêtre reste montée (cachée) : les cartes visées restent cliquables sur la table.
  const output = (
    <TargetContext.Provider value={true}>
    {small && (
      <button className="opponent-effect-mini own-effect" data-shortcut="expand" onClick={() => setSmall(false)}>
        ✦ Effet de {data?.name} en cours — afficher
      </button>
    )}
    {horizon && !small && tip.bubble}
    <section
      {...tip.handlers}
      className={`opponent-effect own-effect effect-bar${more ? ' expanded' : ''}${targeting ? ' targeting' : ''}${horizon ? ' on-horizon' : ''}`}
      style={horizon}
      hidden={small}
      aria-label="Effet en cours de résolution"
    >
      <div className="effect-source" title={text || undefined}>
        <Thumb state={state} uid={uid} onHover={onHover} />
        <div>
          <span>{TIMING_LABELS[timing] ?? timing}</span>
          <strong>{data?.name}</strong>
        </div>
      </div>
      {horizon && <BattleRecap state={state} />}
      <div className="effect-content">
        {(more || manual) && <p className="effect-text">{text || 'Effet à résoudre à la main.'}</p>}
        <RevealedCards state={state} uids={revealed} onHover={onHover} />
        {manual ? (
          <p className="battle-info">Effet à appliquer à la main sur la table, puis « Effet résolu ».</p>
        ) : (
          <>
      {blocked && (
        <p className="effect-warning">
          ⚠ Cet effet ne vaut que pendant {restriction === 'yourTurn' ? 'ton tour' : 'le tour adverse'} ([
          {restriction === 'yourTurn' ? 'Your Turn' : "Opponent's Turn"}]) : il ne s'active pas maintenant.
        </p>
      )}
      {!blocked && baseSteps.length > 0 && <ol className="effect-steps">{renderSteps(baseSteps, 0)}</ol>}
      {!blocked && choice && (
        <div className="effect-choice">
          {chosen === undefined ? (
            choice.chooser === 'self' ? (
              <div className="option-list">
                {choice.options.map((o, i) => (
                  <button key={i} className="option-button" data-shortcut={`option${i + 1}`} onClick={() => dispatch({ type: 'chooseOption', player: me, index: i })}>
                    <span className="option-number">{i + 1}</span> {o}
                  </button>
                ))}
              </div>
            ) : (
              <>
                <p className="battle-info">C'est ton adversaire qui choisit l'option :</p>
                <ol className="option-preview">
                  {choice.options.map((o, i) => (
                    <li key={i}>{o}</li>
                  ))}
                </ol>
                <button className="lobby-lock" onClick={() => dispatch({ type: 'requestOptionChoice', player: me, options: choice.options })}>
                  Demander le choix à l'adversaire
                </button>
              </>
            )
          ) : (
            <>
              <p className="battle-info">
                Option {chosen + 1} choisie{choice.chooser === 'opponent' ? ' par ton adversaire' : ''} : « {choice.options[chosen]} »
              </p>
              {optionSteps.length > 0 ? (
                <ol className="effect-steps">{renderSteps(optionSteps, 100)}</ol>
              ) : (
                <p className="battle-info">Cette option se résout à la main.</p>
              )}
              {choice.after && (
                <>
                  <p className="battle-info">Puis : « {choice.after.replace(/^Then,\s*/i, '')} »</p>
                  {afterSteps.length > 0 && <ol className="effect-steps">{renderSteps(afterSteps, 200)}</ol>}
                </>
              )}
            </>
          )}
        </div>
      )}
          </>
        )}
        {(more || manual) && tools}
        {more && !manual && (
          <button className="link manual-toggle" onClick={() => setForceManual(true)}>
            Résoudre manuellement
          </button>
        )}
        {forceManual && (
          <button className="link manual-toggle" onClick={() => setForceManual(false)}>
            ↩ Revenir à l’assistant
          </button>
        )}
      </div>
      <div className="effect-side">
        {actions}
        <div className="effect-toggles">
          <button className="link" onClick={() => setMore((m) => !m)} aria-expanded={more} title="Texte de la carte et outils à la main">
            {more ? 'Moins' : 'Plus'}
          </button>
          <button className="link" data-shortcut="reduce" onClick={() => setSmall(true)}>
            Réduire
          </button>
        </div>
      </div>
    </section>
    </TargetContext.Provider>
  );
  // Pendant un geste immédiat, on garde le dernier affichage : la fenêtre n'apparaît ou ne change
  // que quand le joueur a quelque chose à faire ou à voir.
  if (!instant) view.current = output;
  return view.current;
}

/**
 * Chez l'adversaire : la carte dont l'effet est en cours de résolution, son texte et l'avancement
 * (option choisie, étapes faites). Ne bloque pas la table ; peut être réduite.
 */
function OpponentEffect({ state, uid, timing, onHover }: { state: GameState; uid: string; timing: string; onHover: (cardId: string | null) => void }) {
  const [small, setSmall] = useState(false);
  const card = state.cards[uid];
  const data = getCard(card?.cardId ?? '');
  const pending = state.pending.find((p) => p.kind === 'effect' && p.uid === uid && p.timing === timing);
  if (!card || !data || pending?.kind !== 'effect') return null;
  const text = pending.text ?? resolvingText(card.cardId, timing);
  const choice = parseChoice(text ?? '');
  const owner = state.players[pending.player].name;
  if (small) {
    return (
      <button className="opponent-effect-mini" data-shortcut="expand" onClick={() => setSmall(false)}>
        ✦ {owner} résout l'effet de {data.name} — afficher
      </button>
    );
  }
  return (
    <section className="opponent-effect" aria-live="polite" aria-label="Effet adverse en cours">
      <header>
        <span>
          ✦ {owner} résout un effet : <strong>{TIMING_LABELS[timing] ?? timing}</strong>
        </span>
        <button className="link" data-shortcut="reduce" onClick={() => setSmall(true)}>
          Réduire
        </button>
      </header>
      <div className="opponent-effect-body">
        <Thumb state={state} uid={uid} onHover={onHover} />
        <div>
          <strong>{data.name}</strong>
          <p className="effect-text">{text || 'Effet résolu à la main.'}</p>
          <RevealedCards state={state} uids={pending.revealed ?? []} onHover={onHover} />
          {choice && pending.choice !== undefined && (
            <p className="battle-info">
              Option choisie : « {choice.options[pending.choice]} »
            </p>
          )}
          {(pending.done?.length ?? 0) > 0 && <p className="battle-info">{pending.done!.length} étape(s) appliquée(s) — voir le journal.</p>}
        </div>
      </div>
    </section>
  );
}

/**
 * Replays : les mêmes fenêtres qu'en partie, vues en spectateur (effet en cours de résolution,
 * [Trigger] et autres choix en attente).
 */
export function SpectatorPending({ state, onHover }: { state: GameState; onHover: (cardId: string | null) => void }) {
  const pending = state.pending[0];
  if (!pending) return null;
  if (pending.kind === 'effect') {
    return <OpponentEffect key={`${pending.uid}-${pending.timing}`} state={state} uid={pending.uid} timing={pending.timing} onHover={onHover} />;
  }
  const name = state.players[pending.player].name;
  const what =
    pending.kind === 'trigger'
      ? 'regarde sa carte de Vie…'
      : pending.kind === 'characterLimit'
        ? 'choisit un Personnage à défausser…'
        : pending.kind === 'handChoice'
          ? `choisit ${pending.count} carte(s) de ${pending.dest === 'bounce' || pending.dest === 'fieldBottom' ? 'son terrain' : pending.pool && pending.dest !== 'play' ? 'sa défausse' : 'sa main'} à ${{ trash: 'défausser', deckBottom: 'placer sous son deck', fieldBottom: 'placer sous son deck', bounce: 'renvoyer en main', play: 'jouer' }[pending.dest]}…`
          : pending.kind === 'revealHand'
            ? 'doit accepter de révéler sa main…'
          : pending.kind === 'optionChoice'
            ? 'choisit l’option de l’effet adverse…'
            : pending.kind === 'replacement'
              ? 'décide d’utiliser un effet de remplacement…'
              : 'fait un choix…';
  return (
    <div className="pending-banner" role="status">
      {name} {what}
    </div>
  );
}

/** Y a-t-il quelque chose d'automatisé (étapes reconnues ou choix d'option) ? */
function steps0(steps: EffectStep[], choice: EffectChoice | null): boolean {
  return steps.length > 0 || choice !== null;
}

/**
 * Coût « DON!! −X » : le joueur choisit quelles DON!! renvoyer dans son deck DON!! — actives ou
 * épuisées de la zone de coût, ou attachées à tel Leader / Personnage.
 */
function ReturnDonPicker({
  state,
  me,
  count,
  activeOnly,
  orMore,
  onApply,
  board,
  paying,
}: {
  /** Bandeau : les DON!! se désignent sur le tapis, sans les réglages par endroit. */
  board?: boolean;
  paying?: boolean;
  state: GameState;
  me: PlayerId;
  count: number;
  /** « return 2 of your active DON!! cards » : seulement les actives de la zone de coût. */
  activeOnly?: boolean;
  /** « 1 or more » : `count` est un minimum. */
  orMore?: boolean;
  onApply: (op: EffectOp) => void;
}) {
  const groups = returnDonGroups(state, me)
    .filter((g) => !activeOnly || g.key === 'active')
    .map((g) => ({
    ...g,
    label:
      g.key === 'active'
        ? 'Actives (zone de coût)'
        : g.key === 'rested'
          ? 'Épuisées (zone de coût)'
          : `Attachées à ${getCard(state.cards[g.key].cardId)?.name ?? '?'}`,
  }));
  // Par défaut : les épuisées d'abord, puis les actives, puis les attachées.
  const initial = () => {
    const picks = defaultReturnDon(groups, count);
    return groups.flatMap((g) => g.uids.slice(0, picks[g.key] ?? 0));
  };
  const [selected, setSelected] = useState<string[]>(initial);
  const all = groups.flatMap((g) => g.uids);
  const uids = selected.filter((u) => all.includes(u));
  const total = uids.length;
  const available = all.length;
  /** Clic sur une DON!! du tapis ; sélection complète : la plus ancienne choisie lui laisse sa place. */
  const toggle = (uid: string) =>
    setSelected((s) => {
      const kept = s.filter((u) => all.includes(u));
      if (kept.includes(uid)) return kept.filter((u) => u !== uid);
      return [...(!orMore && kept.length >= count ? kept.slice(1) : kept), uid];
    });
  const add = (group: string[]) => {
    const free = group.find((u) => !uids.includes(u));
    if (free && (orMore || total < count)) setSelected([...uids, free]);
  };
  const remove = (group: string[]) => {
    const last = [...uids].reverse().find((u) => group.includes(u));
    if (last) setSelected(uids.filter((u) => u !== last));
  };
  if (available < count) return <span className="battle-info">Pas assez de DON!! sur ton terrain ({available}).</span>;
  const targets = all.map((u) => <BoardPick key={u} uid={u} selected={uids.includes(u)} onClick={() => toggle(u)} />);
  const ready = orMore ? total >= count : total === count;
  const apply = () => onApply({ op: 'returnDon', count: orMore ? total : count, uids });
  if (board)
    return (
      <div>
        {targets}
        <p className="battle-info target-count">
          Clique les DON!! sur le tapis. Choix : {total}/{count}.
        </p>
        <button disabled={!ready} data-shortcut="confirm" onClick={apply}>
          {paying ? 'Payer' : 'Valider'}
        </button>
      </div>
    );
  return (
    <div className="return-don-picker">
      <p className="battle-info">Clique les DON!! sur le tapis, ou règle les nombres.</p>
      {targets}
      {groups.map((g) => (
        <div
          key={g.key}
          className="return-don-row"
          onMouseEnter={() => g.key !== 'active' && g.key !== 'rested' && glowOnBoard(g.key, true)}
          onMouseLeave={() => glowOnBoard(g.key, false)}
        >
          <span>
            {g.label} <small>({g.uids.length})</small>
          </span>
          <span className="draw-tool">
            <button onClick={() => remove(g.uids)} aria-label={`Une DON!! de moins : ${g.label}`}>
              −
            </button>
            <button className="draw-tool-main" disabled>
              {g.uids.filter((u) => uids.includes(u)).length}
            </button>
            <button onClick={() => add(g.uids)} aria-label={`Une DON!! de plus : ${g.label}`}>
              +
            </button>
          </span>
        </div>
      ))}
      <button disabled={!ready} onClick={apply}>
        {orMore ? <>Renvoyer {total} DON!!</> : <>Renvoyer {total}/{count} DON!!</>}
      </button>
    </div>
  );
}

/** Outil « Piocher X » de l'assistant, pour les pioches qu'il n'a pas reconnues. */
function DrawTool({ onDraw }: { onDraw: (count: number) => void }) {
  const [count, setCount] = useState(1);
  return (
    <span className="draw-tool">
      <button onClick={() => setCount((c) => Math.max(1, c - 1))} aria-label="Une carte de moins">
        −
      </button>
      <button className="draw-tool-main" onClick={() => onDraw(count)}>
        Piocher {count}
      </button>
      <button onClick={() => setCount((c) => Math.min(10, c + 1))} aria-label="Une carte de plus">
        +
      </button>
    </span>
  );
}

/** « Any number » : choisir une quantité de 1 à `max`. */
function AmountPicker({ max, label, unit, onPick }: { max: number; label: string; unit: string; onPick: (count: number) => void }) {
  const [count, setCount] = useState(1);
  const value = Math.min(count, max);
  return (
    <span className="draw-tool">
      <button onClick={() => setCount(Math.max(1, value - 1))} aria-label="Un de moins">
        −
      </button>
      <button className="draw-tool-main" disabled={max === 0} onClick={() => onPick(value)}>
        {label} {value} {unit}
      </button>
      <button onClick={() => setCount(Math.min(max, value + 1))} aria-label="Un de plus">
        +
      </button>
    </span>
  );
}

/** « Choose a cost » : un coût de 0 à 10, retenu par l'effet. */
function CostPicker({ onPick }: { onPick: (cost: number) => void }) {
  const [cost, setCost] = useState(0);
  return (
    <span className="draw-tool">
      <button onClick={() => setCost((c) => Math.max(0, c - 1))} aria-label="Coût −1">
        −
      </button>
      <button className="draw-tool-main" onClick={() => onPick(cost)}>
        Choisir le coût {cost}
      </button>
      <button onClick={() => setCost((c) => Math.min(10, c + 1))} aria-label="Coût +1">
        +
      </button>
    </span>
  );
}

/**
 * Outil « Révéler X » : choisir dans sa main les cartes qui correspondent à l'effet
 * (« reveal 1 {X} type card from your hand »), montrées ensuite aux deux joueurs.
 */
function RevealTool({
  state,
  me,
  reveal,
  onHover,
  onReveal,
}: {
  state: GameState;
  me: PlayerId;
  reveal: NonNullable<ReturnType<typeof parseRevealFromHand>>;
  onHover: (cardId: string | null) => void;
  onReveal: (uids: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const matching = state.players[me].zones.hand.filter((u) => matchesFilter(getCard(state.cards[u].cardId), reveal.filter));
  const toggle = (u: string) =>
    setPicked((p) => (p.includes(u) ? p.filter((x) => x !== u) : [...p, u].slice(-reveal.count)));
  return (
    <>
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {reveal.label}
      </button>
      {open && (
        <div className="reveal-tool">
          <div className="rules-thumbs small">
            {matching.map((u) => (
              <Thumb key={u} state={state} uid={u} selected={picked.includes(u)} onHover={onHover} onClick={() => toggle(u)} />
            ))}
            {matching.length === 0 && <span className="battle-info">Aucune carte de ta main ne correspond.</span>}
          </div>
          <button
            disabled={picked.length === 0}
            onClick={() => {
              onReveal(picked);
              setPicked([]);
              setOpen(false);
            }}
          >
            Révéler
          </button>
        </div>
      )}
    </>
  );
}

/** Cartes révélées pendant l'effet, visibles par les deux joueurs (et dans les replays). */
function RevealedCards({ state, uids, onHover }: { state: GameState; uids: string[]; onHover: (cardId: string | null) => void }) {
  if (uids.length === 0) return null;
  return (
    <div className="revealed-cards">
      <span className="battle-info">Carte(s) révélée(s) :</span>
      <div className="rules-thumbs small">
        {uids.map((u) => (
          <Thumb key={u} state={state} uid={u} onHover={onHover} />
        ))}
      </div>
    </div>
  );
}

/**
 * Contrôles d'une étape : sélection des cibles, puis « Appliquer ». Les cartes proposées et les
 * opérations viennent de `stepChoices` (rules/stepChoices.ts, partagé avec l'IA) ; ici, l'affichage.
 */
function StepControl({
  state,
  me,
  uid,
  step,
  onApply,
  onHover,
  board,
  paying,
}: {
  state: GameState;
  me: PlayerId;
  /** Carte dont l'effet est résolu (pour « play this card »). */
  uid: string;
  step: EffectStep;
  onApply: (op: EffectOp) => void;
  onHover: (cardId: string | null) => void;
  /** Bandeau de ciblage : cartes désignées sur le tapis, validées par « Valider ». */
  board?: boolean;
  /** Bandeau d'un coût : le bouton unique s'appelle « Payer ». */
  paying?: boolean;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [bottom, setBottom] = useState<string[]>([]);
  /** Recherche en deux temps : choisir la carte, puis ranger les autres (même tiroir). */
  const [ordering, setOrdering] = useState(false);
  // Vies : camp regardé (« your or your opponent's Life cards ») et ordre choisi (« in any order »).
  const [lifeSide, setLifeSide] = useState<PlayerId>(step.kind === 'lifePeek' && !step.own ? opponentOf(me) : step.kind === 'lifeOrder' && step.opponent ? opponentOf(me) : me);
  const [order, setOrder] = useState<string[] | null>(null);
  const mine = state.players[me].zones;
  const theirs = state.players[opponentOf(me)].zones;
  const toggle = (uid: string, max: number) =>
    setPicked((p) => (p.includes(uid) ? p.filter((u) => u !== uid) : p.length < max ? [...p, uid] : max === 1 ? [uid] : p));

  const choicesWith = (extra: { amount?: number; cost?: number }) =>
    stepChoices(state, me, uid, step, { picked, bottom, lifeSide, order, seed: Math.floor(Math.random() * 2 ** 31), ...extra });
  const choices = choicesWith({});
  const found = (id: string) => choices.moves.find((m) => m.id === id);
  const can = (id: string) => !!found(id)?.enabled;
  const run = (id: string, from = choices) => from.moves.find((m) => m.id === id)?.ops.forEach(onApply);
  /** Dans le bandeau, un coup unique s'appelle « Valider » ; plusieurs gardent leur nom. */
  // Un bouton sans carte à désigner (« Piocher ») garde le sien aussi.
  const single = !!board && choices.moves.length === 1 && (!!paying || choices.max > 0 || step.kind === 'returnDon');
  const moveButton = (label: React.ReactNode, id = 'apply', title?: string) => (
    <button disabled={!can(id)} title={title} data-shortcut={single ? 'confirm' : undefined} onClick={() => run(id)}>
      {single ? (paying ? 'Payer' : 'Valider') : label}
    </button>
  );

  const dons = choices.pool.filter((u) => state.cards[u]?.cardId === DON_CARD_ID).length;
  const pickList = (label?: (uid: string) => string) => (
    <>
    {dons > 0 && <DonSummary state={state} picked={picked} max={choices.max} mixed={dons < choices.pool.length} />}
    {board && dons === 0 && (
      <p className="battle-info target-count">
        Clique les cartes en surbrillance : {picked.length}/{choices.max}
      </p>
    )}
    <div className="rules-thumbs small">
      {choices.pool.map((u) => {
        const ok = choices.canPick(u);
        return (
          <Thumb
            key={u}
            state={state}
            uid={u}
            selected={picked.includes(u)}
            onHover={onHover}
            label={ok ? label?.(u) : '✗'}
            disabled={!ok}
            onClick={ok ? () => toggle(u, choices.max) : undefined}
          />
        );
      })}
      {choices.pool.length === 0 && <span className="battle-info">Aucune cible possible.</span>}
    </div>
    </>
  );
  /** Liste de cartes puis un bouton. */
  const pickThen = (text: React.ReactNode, label?: (uid: string) => string) => (
    <div>
      {pickList(label)}
      {moveButton(text)}
    </div>
  );
  const owner = (u: string) => (state.cards[u].owner === me ? 'à toi' : 'adverse');
  const powerLabel = (u: string) => `${currentPower(state, state.cards[u])}`;
  const zoneLabel = (first: 'deck' | 'hand', name: string) => (u: string) => (mine[first].includes(u) ? name : 'défausse');

  switch (step.kind) {
    case 'returnDon':
      if (step.opponent) return moveButton(<>Renvoyer {step.count} DON!! adverse(s)</>);
      return <ReturnDonPicker state={state} me={me} count={step.count} activeOnly={step.active} orMore={step.orMore} onApply={onApply} board={board} paying={paying} />;
    case 'returnGivenDon':
      return pickThen(<>Remettre {picked.length}/{step.count} DON!!</>);
    case 'draw':
      return moveButton(step.opponent ? "Faire piocher l'adversaire" : 'Piocher');
    case 'addDon':
      return moveButton(step.opponent ? "Ajouter à l'adversaire (s'il accepte)" : 'Ajouter');
    case 'trashFromHand':
      if (step.orDon)
        return (
          <div>
            {pickList()}
            {moveButton('Défausser')}
            {moveButton(<>Épuiser {step.orDon} DON!!</>, 'other')}
          </div>
        );
      return pickThen('Défausser');
    case 'handToDeck':
      return (
        <div>
          {step.count > 1 && <p className="battle-info">Choisis dans l'ordre : la première carte sera au-dessus des autres.</p>}
          {pickList((u) => (picked.includes(u) ? `${picked.indexOf(u) + 1}` : ''))}
          {/* Sans miniatures, l'ordre choisi s'écrit. */}
          {board && step.count > 1 && picked.length > 0 && (
            <p className="battle-info">{picked.map((u, i) => `${i + 1}. ${getCard(state.cards[u].cardId)?.name}`).join(' · ')}</p>
          )}
          {step.where === 'topOrBottom' && moveButton('Placer sur le deck', 'top')}
          {moveButton(step.where === 'top' ? 'Placer sur le deck' : 'Placer sous le deck')}
        </div>
      );
    case 'weakenLeader':
      return moveButton(<>Appliquer −{step.amount} à ton Leader</>);
    case 'giveDon':
      if (step.self) return moveButton('Donner à cette carte');
      return (
        <div>
          {pickList()}
          {!step.quota && choices.max > 1 && choices.pool.length > 0 && picked.length < choices.pool.length && (
            <button onClick={() => setPicked(choices.pool.slice(0, choices.max))}>Tout sélectionner</button>
          )}
          {moveButton('Donner')}
        </div>
      );
    case 'keywordOwn':
      return (
        <div>
          {pickList()}
          {(step.choice ? step.keywords.map((k) => [k]) : [step.keywords]).map((keywords, i) => (
            <button key={keywords.join()} disabled={!can(`keyword-${i}`)} data-shortcut={single ? 'confirm' : undefined} onClick={() => run(`keyword-${i}`)}>
              {single ? 'Valider' : <>Donner [{keywords.join('] [')}]</>}
            </button>
          ))}
        </div>
      );
    case 'koOpponent':
    case 'restOpponent':
    case 'noRefreshOpponent':
    case 'bounceOpponent': {
      if (step.kind === 'bounceOpponent' && step.self) return moveButton('Renvoyer en main');
      // « all » et « return all of your [X] and [Y] Characters » : toutes les cartes visées d'un coup.
      const count = choices.pool.length;
      if (step.kind === 'bounceOpponent' && step.names) return moveButton(<>Renvoyer en main ({count})</>);
      if (step.kind === 'koOpponent' && step.all) return moveButton(<>K.O. ({count})</>);
      if (step.kind === 'noRefreshOpponent' && step.all) return moveButton(<>Ne se redresseront pas ({count})</>);
      if (step.kind === 'restOpponent' && step.all) return moveButton(<>Épuiser ({count})</>);
      if (found('other'))
        return (
          <div>
            {pickList(step.kind === 'bounceOpponent' && step.any ? owner : undefined)}
            {moveButton(step.kind === 'koOpponent' ? 'Mettre K.O.' : 'Renvoyer en main')}
            {moveButton(step.kind !== 'koOpponent' ? 'Placer sous le deck' : step.or === 'rest' ? 'Épuiser' : 'Renvoyer en main', 'other')}
          </div>
        );
      return pickThen('Appliquer', step.kind === 'bounceOpponent' && step.any ? owner : undefined);
    }
    case 'trashCharacter':
      if (step.all) return moveButton(<>Défausser ({choices.pool.length})</>);
      return pickThen('Défausser');
    case 'trashSelf':
      return moveButton('Défausser cette carte');
    case 'restOwn':
      if (step.self) return state.cards[uid]?.rested ? <em>déjà épuisée</em> : moveButton('Épuiser cette carte');
      return pickThen('Épuiser');
    case 'koOwn':
      return pickThen('Mettre K.O.');
    case 'restOpponentDon': {
      const active = theirs.cost.filter((u) => !state.cards[u].rested).length;
      return moveButton(<>Épuiser {Math.min(active, step.count)} DON!! adverse(s)</>);
    }
    case 'costMod':
      if (step.all) return moveButton(<>Appliquer à tous ({choices.pool.length})</>);
      return pickThen('Appliquer', (u) => `coût ${currentCost(state, state.cards[u])}`);
    case 'millSelf':
      return moveButton(<>Défausser {Math.min(step.count, mine.deck.length)} carte(s)</>);
    case 'lifePeek': {
      const life = state.players[lifeSide].zones.life;
      const top = life[0] ? state.cards[life[0]] : undefined;
      const name = top ? getCard(top.cardId)?.name ?? top.cardId : null;
      return (
        <div>
          {step.own && step.opponent && (
            <div className="effect-tools">
              <button className={lifeSide === me ? 'selected' : undefined} onClick={() => setLifeSide(me)}>
                Mes Vies
              </button>
              <button className={lifeSide !== me ? 'selected' : undefined} onClick={() => setLifeSide(opponentOf(me))}>
                Vies adverses
              </button>
            </div>
          )}
          <p className="battle-info" onMouseEnter={() => top && onHover(top.cardId)} onMouseLeave={() => onHover(null)}>
            {name ? `Dessus : ${name}` : 'Aucune carte Vie.'}
          </p>
          {moveButton('Laisser dessus', 'top')}
          {moveButton('Mettre dessous', 'bottom')}
        </div>
      );
    }
    case 'lifeOrder': {
      const list = choices.pool;
      const swap = (i: number, d: number) => {
        const next = [...list];
        [next[i], next[i + d]] = [next[i + d], next[i]];
        setOrder(next);
      };
      return (
        <div>
          <ol className="life-order">
            {list.map((u, i) => (
              <li key={u} onMouseEnter={() => onHover(state.cards[u].cardId)} onMouseLeave={() => onHover(null)}>
                {i === 0 ? 'Dessus — ' : ''}
                {getCard(state.cards[u].cardId)?.name ?? u}{' '}
                <button disabled={i === 0} onClick={() => swap(i, -1)} aria-label="Monter">
                  ↑
                </button>
                <button disabled={i === list.length - 1} onClick={() => swap(i, 1)} aria-label="Descendre">
                  ↓
                </button>
              </li>
            ))}
          </ol>
          {moveButton("Valider l'ordre")}
        </div>
      );
    }
    case 'lifeFaceDown':
      return moveButton('Retourner face cachée');
    case 'changeTarget':
      return (
        <div>
          {!state.battle && <p className="battle-info">Aucun combat en cours.</p>}
          {pickList()}
          {moveButton('Changer la cible')}
        </div>
      );
    case 'basePower':
      if (step.target === 'opponent' || step.target === 'chosen') return pickThen(<>Puissance de base {step.value}</>, powerLabel);
      if (step.target === 'named') return moveButton(<>Puissance de base {step.value} ({choices.pool.length})</>);
      return moveButton(<>Puissance de base {choices.value ?? '?'}</>);
    case 'copyPower':
      return pickThen('Copier la puissance', powerLabel);
    case 'swapPower':
      return pickThen('Échanger', (u) => `${getCard(state.cards[u].cardId)?.power ?? 0}`);
    case 'giveOppDon': {
      const available = theirs.cost.filter((u) => state.cards[u].cardId === DON_CARD_ID && (!step.rested || state.cards[u].rested)).length;
      return pickThen(<>Donner {Math.min(step.count, available)} DON!!</>);
    }
    case 'revealTop':
      return moveButton(<>Révéler {step.count > 1 ? `les ${step.count} cartes` : 'la carte'} du dessus{step.life ? ' de tes Vies' : ''}</>);
    case 'revealHand':
      return pickThen('Révéler');
    case 'revealOpponentHand':
      return moveButton(step.count ? `Révéler ${step.count} carte(s) au hasard` : `Révéler la main adverse (${theirs.hand.length})`);
    case 'chooseCost':
      return <CostPicker onPick={(cost) => run('apply', choicesWith({ cost }))} />;
    case 'revealedToBottom':
      return moveButton('Placer sous le deck');
    case 'status':
      if (step.self) return moveButton('Appliquer à cette carte');
      if (step.all) return moveButton(<>Appliquer à tous ({choices.pool.length})</>);
      return pickThen('Appliquer');
    case 'onTargets': {
      if (step.then === 'koSelf') return moveButton('Mettre K.O. cette carte');
      const valid = choices.fixed;
      if (!valid) return pickThen('Appliquer');
      if (valid.length === 0) return <span className="battle-info">La carte choisie ne remplit pas la condition.</span>;
      return moveButton(<>Appliquer à {valid.map((u) => getCard(state.cards[u].cardId)?.name ?? '?').join(', ')}</>);
    }
    case 'fieldToLife':
      return (
        <div>
          {pickList(owner)}
          {moveButton('Sur les Vies', 'top')}
          {!step.topOnly && moveButton('Sous les Vies', 'bottom')}
        </div>
      );
    case 'powerZero':
      return pickThen('Ramener à 0', powerLabel);
    case 'selfToHand':
      return moveButton('Prendre en main', 'apply', mine.trash.includes(uid) ? undefined : "La carte n'est pas dans ta défausse");
    case 'noPlayCharacters':
    case 'selfBan':
    case 'koShield':
    case 'negateOnPlay':
      return moveButton('Appliquer');
    case 'restDonNext':
    case 'delayed':
      return moveButton('Programmer');
    case 'revealTrigger':
      return (
        <div>
          {pickList()}
          {choices.pool.length === 0 && <span className="battle-info">Aucune carte avec [Trigger] qui convienne en main.</span>}
          {moveButton('Révéler et activer')}
        </div>
      );
    case 'unblockableSelect':
      return pickThen('Appliquer');
    case 'winGame':
      return moveButton('Remporter la partie');
    case 'noBlocker':
      return moveButton('Appliquer', 'apply', state.battle ? undefined : 'Aucun combat en cours');
    case 'shuffleDeck':
      return moveButton('Mélanger');
    case 'powerOwn':
    case 'powerOpponent':
      // « Your Leader and all of your Characters » : un seul bouton, appliqué à toutes les cartes visées.
      if (step.all) return moveButton(<>Appliquer à tous ({choices.pool.length})</>);
      return pickThen(<>Appliquer{choices.max > 1 ? ` (${picked.length}/${choices.max})` : ''}</>, powerLabel);
    case 'search': {
      const rest = choices.pool.filter((u) => !picked.includes(u));
      const placed = bottom.filter((u) => rest.includes(u));
      const toggleOrder = (u: string) => setBottom((b) => (b.includes(u) ? b.filter((x) => x !== u) : [...b, u]));
      const play = step.dest === 'play';
      const restMode = step.rest ?? 'bottom';
      const [action, doIt, none] = {
        hand: ['prendre en main', 'Prendre en main', 'Ne rien prendre'],
        play: ['jouer', 'Jouer', 'Ne rien jouer'],
        life: ['placer sur tes Vies', 'Placer sur les Vies', 'Ne rien placer'],
        trash: ['défausser', 'Défausser', 'Ne rien défausser'],
      }[step.dest ?? 'hand'];
      // Second temps : ranger les cartes restantes (« top or bottom », ou ordre sous le deck).
      const topOrBottom = restMode === 'topOrBottom';
      const second = topOrBottom ? rest.length > 0 : !play && restMode === 'bottom' && rest.length > 1;
      const finalLabel = `${picked.length ? doIt : none}${restMode === 'trash' ? ' (reste défaussé)' : topOrBottom || play ? '' : ' (reste dessous)'}`;
      if (second && ordering) {
        return (
          <div className="search-drawer">
            <p className="battle-info">
              {topOrBottom
                ? "Clique les cartes à placer dessous (les autres reviennent dessus, dans l'ordre affiché)."
                : 'Ordre sous le deck : clique dans l’ordre voulu (1 = juste sous le deck). Sans numéro : à la suite.'}
            </p>
            <div className="rules-thumbs">
              {rest.map((u) => (
                <Thumb
                  key={u}
                  state={state}
                  uid={u}
                  selected={placed.includes(u)}
                  label={topOrBottom ? (placed.includes(u) ? 'dessous' : 'dessus') : placed.includes(u) ? `${placed.indexOf(u) + 1}` : undefined}
                  onHover={onHover}
                  onClick={() => toggleOrder(u)}
                />
              ))}
            </div>
            <div className="drawer-actions">
              <button className="drawer-main" data-shortcut="confirm" onClick={() => run('apply')}>
                Valider
              </button>
              <button onClick={() => setOrdering(false)}>Retour</button>
            </div>
          </div>
        );
      }
      return (
        <div className="search-drawer">
          <p className="drawer-label">
            {step.take > 1 ? `Jusqu'à ${step.take} cartes` : 'Jusqu’à 1 carte'} à {action}
          </p>
          <div className="rules-thumbs" aria-label={`Choisis la carte à ${action}`}>
            {choices.pool.map((u) => {
              const ok = choices.canPick(u);
              return (
                <Thumb
                  key={u}
                  state={state}
                  uid={u}
                  selected={picked.includes(u)}
                  disabled={!ok}
                  onHover={onHover}
                  onClick={ok ? () => toggle(u, step.take) : undefined}
                />
              );
            })}
          </div>
          <div className="drawer-actions">
            <button className="drawer-main" data-shortcut="confirm" onClick={() => (second ? setOrdering(true) : run('apply'))}>
              {second ? `${picked.length ? doIt : none} →` : finalLabel}
            </button>
          </div>
        </div>
      );
    }
    case 'playFromDeck': {
      const from = step.from ?? 'deck';
      const play = from.startsWith('deck') ? (picked.length ? 'Jouer (puis mélanger)' : 'Ne rien jouer (mélanger)') : 'Jouer';
      const zone = from === 'deckOrTrash' ? zoneLabel('deck', 'deck') : from === 'handOrTrash' ? zoneLabel('hand', 'main') : undefined;
      if (!step.orLife) return pickThen(play, zone);
      return (
        <div>
          {pickList(zone)}
          {moveButton(play)}
          {moveButton('Sur les Vies, face visible', 'life')}
        </div>
      );
    }
    case 'playSelf':
      return moveButton('Jouer cette carte', 'apply', can('apply') ? undefined : 'La carte est déjà en jeu');
    case 'restDon': {
      if (step.upTo) return <AmountPicker max={choices.pool.length} label="Épuiser" unit="DON!!" onPick={(amount) => run('apply', choicesWith({ amount }))} />;
      return moveButton(<>Épuiser {step.count} DON!!</>, 'apply', can('apply') ? undefined : 'Pas assez de DON!! actives');
    }
    case 'setActive': {
      const nothing = can('apply') ? undefined : 'Rien à redresser';
      if (step.orSelf) return pickThen('Redresser');
      if (step.self || step.don) return moveButton(step.self ? 'Redresser cette carte' : `Redresser ${choices.pool.length} DON!!`, 'apply', nothing);
      if (step.all || step.leader) return moveButton(<>Redresser ({choices.pool.length})</>, 'apply', nothing);
      return pickThen('Redresser');
    }
    case 'life': {
      if (step.action === 'handToLife') {
        return (
          <div>
            {pickList()}
            {moveButton(step.bottomAllowed ? 'Dessus de la Vie' : 'Placer sur la Vie')}
            {step.bottomAllowed && moveButton('Dessous de la Vie', 'bottom')}
          </div>
        );
      }
      const twoSides = (step.action === 'lifeToHand' || step.action === 'lifeTrash') && step.bottomAllowed;
      return (
        <div>
          {moveButton(twoSides ? 'Vie du dessus' : 'Appliquer')}
          {twoSides && moveButton('Vie du dessous', 'bottom')}
        </div>
      );
    }
    case 'opponentHand': {
      const size = (step.own ? mine : theirs).hand.length;
      return (
        <div>
          <p className="battle-info">{step.own ? 'Ta main' : 'Main adverse'} : {size} carte(s).</p>
          {moveButton(step.chooser === 'random' ? 'Tirer au hasard' : "Faire choisir l'adversaire")}
        </div>
      );
    }
    case 'opponentTrashToDeck':
    case 'opponentReturns':
    case 'opponentPlays':
      return moveButton("Faire choisir l'adversaire");
    case 'oppLifeToBottom':
      return moveButton('Placer sous son deck');
    case 'moveDon':
      return pickThen('Déplacer les DON!!');
    case 'giveAnyDon':
      return pickThen('Donner', owner);
    case 'peekOpponentDeck': {
      const top = choices.pool[0] ? state.cards[choices.pool[0]] : undefined;
      return (
        <div>
          <p className="battle-info" onMouseEnter={() => top && onHover(top.cardId)} onMouseLeave={() => onHover(null)}>
            {top ? `Dessus : ${getCard(top.cardId)?.name ?? top.cardId}` : 'Deck vide.'}
          </p>
          {moveButton('Vu')}
        </div>
      );
    }
    case 'costZero':
      return pickThen('Coût 0');
    case 'discount':
      return moveButton('Activer la réduction');
    case 'playPair':
      return (
        <div>
          {pickList()}
          {choices.moves.map((m) => (
            <button key={m.id} onClick={() => run(m.id)}>
              {m.id === 'apply' ? 'Jouer' : <>Jouer ({getCard(state.cards[m.id.slice('rested:'.length)].cardId)?.name} épuisée)</>}
            </button>
          ))}
        </div>
      );
    case 'trashFaceUpLife':
      return moveButton(<>Défausser {choices.pool.length} Vie(s) visible(s)</>);
    case 'toLife':
      return pickThen('Placer sur les Vies', zoneLabel('hand', 'main'));
    case 'lifeToDeck':
      return (
        <div>
          <p className="battle-info">Tes Vies, du dessus au dessous :</p>
          {pickList()}
          {moveButton('Placer sur le deck')}
        </div>
      );
    case 'lifeFlip':
      if (step.where === 'any') return pickThen('Retourner');
      return (
        <div>
          {moveButton('Vie du dessus', 'top')}
          {step.where === 'topOrBottom' && moveButton('Vie du dessous', 'bottom')}
        </div>
      );
    case 'playRevealed': {
      const subject = choices.subject;
      if (!subject) return <span className="battle-info">Révèle d'abord la carte.</span>;
      if (!matchesFilter(getCard(state.cards[subject].cardId), step.filter)) return <span className="battle-info">La carte révélée ne correspond pas.</span>;
      return moveButton(<>Jouer {getCard(state.cards[subject].cardId)?.name}</>);
    }
    case 'bottomOwn':
      return moveButton(<>Placer sous le deck ({choices.pool.length})</>);
    case 'extraTurn':
      return moveButton('Prendre un tour supplémentaire');
    case 'searchDeck':
      return pickThen('Prendre en main');
    case 'handRedraw':
      return moveButton(<>Remettre et repiocher {mine.hand.length} carte(s)</>);
    case 'pickOpponentTrash':
      return pickThen('Placer sous son deck');
    case 'trashToDeck':
      return pickThen(<>Remettre {picked.length}{step.upTo ? '' : `/${step.count}`} dans le deck</>);
    case 'opponentHandToDeck':
      return moveButton(<>Appliquer ({theirs.hand.length} carte(s))</>);
    case 'activateEvent':
      return pickThen('Activer');
    case 'fromTrash':
      return pickThen('Prendre en main');
    case 'bottomDeck':
      if (step.self) return moveButton('Placer cette carte sous le deck');
      if (step.all) return moveButton(<>Placer sous le deck ({choices.pool.length})</>);
      return pickThen('Placer sous le deck', owner);
    case 'lookTopOrBottom':
      return (
        <div>
          <p className="battle-info">Clique sur une carte pour l'envoyer dessous (ordre gardé).</p>
          <div className="rules-thumbs small">
            {choices.pool.map((u) => (
              <Thumb
                key={u}
                state={state}
                uid={u}
                selected={bottom.includes(u)}
                label={bottom.includes(u) ? 'dessous' : 'dessus'}
                onHover={onHover}
                onClick={() => setBottom((b) => (b.includes(u) ? b.filter((x) => x !== u) : [...b, u]))}
              />
            ))}
          </div>
          {moveButton('Replacer')}
        </div>
      );
  }
}

// ---------- Annulation (l'écran de fin de partie est dans GameOverVersus.tsx) ----------

export function UndoPrompt({ state, me, dispatch }: Omit<RulesProps, 'onHover'>) {
  const request = state.undoRequest;
  if (!request || request.by === me) return null;
  return (
    <div className="pending-banner undo">
      {state.players[request.by].name}{' '}
      {request.scope === 'effect' ? "demande d'annuler la carte jouée et son effet." : "demande d'annuler la dernière action."}
      <button data-shortcut="undoAccept" onClick={() => dispatch({ type: 'answerUndo', player: me, accept: true })}>Accepter</button>
      <button data-shortcut="undoRefuse" onClick={() => dispatch({ type: 'answerUndo', player: me, accept: false })}>Refuser</button>
    </div>
  );
}
