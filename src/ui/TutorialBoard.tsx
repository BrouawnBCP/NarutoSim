// Leçons jouées au clic sur le vrai plateau, avec les mêmes gestes qu'en partie ; la mascotte dit
// quoi faire et où cliquer.

import { LangSwitch } from './LangSwitch';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getCard } from '../cards/cardData';
import type { GameAction } from '../legacy-op/game/actions';
import { applyAction, canAttack, canBeAttacked } from '../legacy-op/game/reducer';
import type { GameState, ZoneId } from '../legacy-op/game/types';
import { hasTiming } from '../legacy-op/rules/cardRules';
import type { Gesture, TutorialLesson, TutorialUi } from '../tutorial/shared';
import { CardSheet } from './CardSheet';
import { DragGhost, Hand, Playmat, type BoardProps, type DragInfo } from './Board';
import { CardPreview } from './CardPreview';
import { isTouchDevice, usePhoneLayout } from './device';
import { ConfirmAttack } from './ConfirmAttack';
import { ConfirmPlay } from './ConfirmPlay';
import { ContextMenu, type MenuRequest } from './ContextMenu';
import { MulliganScreen, VersusScreen } from './DeckSelect';
import { EmoteBar, EmoteBubble } from './Emotes';
import { BattleArrow, PlayerPlate, TurnCompass } from './HorizonHud';
import { ChatBox, GameLog } from './LogChat';
import { PileBrowser } from './PileBrowser';
import { playmatById } from './playmats';
import { ReconnectOverlay } from './ReconnectOverlay';
import { BattlePanel, battleChoices, PendingPrompt } from './RulesUI';
import { TutorialGuide } from './TutorialGuide';
import { DETOUR_CSS, useCoveredTarget } from './useCoveredTarget';
import { useTutoMark } from './useTutoMark';

const PRAISES = ['Super !', 'Bien !', 'Génial !', 'Trop fort !', 'Yo-ho !', 'Parfait !'];
const NO_UI: TutorialUi = { attackFrom: null, attackTo: null,selectedDon: null, picked: [], confirmPlay: null, menu: false };
/** Délai avant les actions automatiques, puis durée d'une félicitation ou d'un rappel. */
const AUTO_DELAY = 1600;
const PRAISE_MS = 1300;
const OOPS_MS = 2200;
const PHASES: Record<string, string> = { refresh: 'Redressement', draw: 'Pioche', don: 'DON!!', main: 'Phase principale', end: 'Fin' };

export function TutorialBoard({
  title,
  lessons: build,
  onMenu,
  onNextChapter,
}: {
  title: string;
  lessons: () => TutorialLesson[];
  onMenu: () => void;
  onNextChapter: () => void;
}) {
  const lessons = useMemo(build, [build]);
  const [lessonIndex, setLessonIndex] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [state, setState] = useState<GameState>(lessons[0].start);
  const [ui, setUi] = useState<TutorialUi>(NO_UI);
  const [praise, setPraise] = useState<string | null>(null);
  const [oops, setOops] = useState(0);
  /** Les actions automatiques de l'étape ne sont pas encore jouées. */
  const [waiting, setWaiting] = useState(false);
  /** Numéro de partie : change au redémarrage d'une leçon. */
  const [run, setRun] = useState(0);
  const [dragging, setDragging] = useState<DragInfo | null>(null);
  const [dropZone, setDropZone] = useState<ZoneId | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** Écran tactile : carte regardée après un appui long. */
  const [peek, setPeek] = useState<string | null>(null);
  /** Téléphone : volet ouvert (barre du haut, ou journal et chat). */
  const [panel, setPanel] = useState<'menu' | 'log' | null>(null);
  const phone = usePhoneLayout();
  const touch = isTouchDevice();
  const [trashOf, setTrashOf] = useState<'p1' | 'p2' | null>(null);
  /** Avant-partie : écran des dés puis du mulligan, jusqu'à « À la table ! ». */
  const [versusDone, setVersusDone] = useState(false);
  const [atTable, setAtTable] = useState(false);
  // Plusieurs actions peuvent arriver dans le même clic (assistant d'effets) : état lu sans délai.
  const stateRef = useRef(state);
  /** États précédents, pour « Annuler ». */
  const history = useRef<GameState[]>([]);

  const lesson = lessons[lessonIndex];
  const step = lesson.steps[stepIndex];
  const lastStep = stepIndex === lesson.steps.length - 1;
  const nextLesson = lessonIndex < lessons.length - 1;
  const interactive = !!step.accept || !!step.gesture;
  const playing = interactive && !praise && !waiting;
  const pregame = !!lesson.start.lobby?.dice && !atTable;
  /** Fin du compte à rebours de reconnexion, fixée à l'apparition du voile. */
  const reconnecting = step.overlay === 'reconnect';
  const until = useMemo(() => Date.now() + 90_000, [reconnecting, run]);
  const bubble = (player: 'p1' | 'p2') => lesson.chat && <EmoteBubble key={`${player}-${run}`} chat={state.chat} player={player} />;

  const commit = useCallback((next: GameState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const closeMenu = useCallback(() => {
    setMenu(null);
    setPeek(null);
    setUi((u) => ({ ...u, menu: false }));
  }, []);

  const resetStep = () => {
    setUi(NO_UI);
    setPraise(null);
    setOops(0);
    setMenu(null);
  };
  const openLesson = (i: number) => {
    commit(lessons[i].start);
    history.current = [];
    setLessonIndex(i);
    setStepIndex(0);
    resetStep();
    setTrashOf(null);
    setPanel(null);
    setVersusDone(false);
    setAtTable(false);
    setRun((r) => r + 1);
  };
  const nextStep = useCallback(() => {
    setStepIndex((i) => i + 1);
    setUi(NO_UI);
    setPraise(null);
    setOops(0);
    setMenu(null);
  }, []);

  // Actions de l'adversaire (ou des règles), après le temps de lire.
  useEffect(() => {
    if (!step.auto) return setWaiting(false);
    setWaiting(true);
    const t = setTimeout(() => {
      commit(step.auto!.reduce(applyAction, stateRef.current));
      setWaiting(false);
    }, AUTO_DELAY);
    return () => clearTimeout(t);
  }, [step, run, commit]);

  useEffect(() => {
    if (!praise) return;
    const t = setTimeout(nextStep, PRAISE_MS);
    return () => clearTimeout(t);
  }, [praise, nextStep]);

  useEffect(() => {
    if (!oops) return;
    const t = setTimeout(() => setOops(0), OOPS_MS);
    return () => clearTimeout(t);
  }, [oops]);

  const wrong = () => setOops((n) => n + 1);
  const succeed = () => {
    setUi(NO_UI);
    setOops(0);
    setPraise(PRAISES[Math.floor(Math.random() * PRAISES.length)]);
  };
  const gesture = (g: Gesture) => {
    if (playing && step.gesture === g) succeed();
  };

  const dispatch = (action: GameAction) => {
    if (!playing || !step.accept) return;
    if (!step.accept(action, stateRef.current)) return wrong();
    let next: GameState;
    if (action.type === 'requestUndo') next = history.current.pop() ?? lesson.start;
    else {
      history.current.push(stateRef.current);
      next = applyAction(stateRef.current, action);
    }
    commit(next);
    if (action.type === 'ping' && step.done) return;
    setOops(0);
    if (!step.done || step.done(next)) succeed();
  };

  const target = playing || !interactive ? (step.target?.(ui) ?? null) : null;
  const selector = !target ? '' : 'card' in target ? `.tutorial .card-slot[data-uid="${target.card}"] > .card` : target.css;
  const detour = useCoveredTarget(selector);
  useTutoMark(detour ? DETOUR_CSS[detour] : selector);

  // L'effet dont toutes les cibles sont traitées attend « Terminer l'effet » : repéré sur la fenêtre.
  useEffect(() => {
    const bar = document.querySelector<HTMLElement>('.tutorial .effect-bar');
    if (!bar) return;
    const ready = !!step.done && state.pending[0]?.kind === 'effect' && !!state.pending[0].done?.length;
    if (ready) bar.dataset.tutoReady = 'on';
    else delete bar.dataset.tutoReady;
  });

  const defense = battleChoices(state, 'p1');
  const expects = (uid: string) => !!target && 'card' in target && target.card === uid;

  /** Mêmes gestes qu'en partie ; seule la carte attendue réagit. */
  const onCardClick = (uid: string, zone: ZoneId) => {
    const card = state.cards[uid];
    // Pendant un effet, les clics sur les cartes sont gérés par la fenêtre d'effet.
    if (!card || !playing || state.pending.length) return;
    if (!expects(uid)) return wrong();
    if (defense.defending && card.owner === 'p1') {
      if (defense.blockers.includes(uid)) return dispatch({ type: 'block', player: 'p1', blocker: uid });
      if (defense.counters.includes(uid)) return setUi({ ...NO_UI, picked: [uid] });
    }
    if (card.owner === 'p2') {
      if (!ui.attackFrom) return dispatch({ type: 'ping', player: 'p1', uid, at: Date.now() });
      if (canBeAttacked(state, 'p1', uid, ui.attackFrom)) setUi({ ...ui, attackTo: uid });
      return;
    }
    if (zone === 'hand') return setUi({ ...NO_UI, confirmPlay: uid });
    if (zone === 'cost') return setUi({ ...NO_UI, selectedDon: uid });
    if (ui.selectedDon) return dispatch({ type: 'attachDon', donUid: ui.selectedDon, targetUid: uid });
    if (!canAttack(state, 'p1', uid)) setUi({ ...NO_UI, attackFrom: uid });
  };

  const onCardMenu = (uid: string, _zone: ZoneId, x: number, y: number) => {
    if (!playing) return;
    const data = getCard(state.cards[uid]?.cardId ?? '');
    // Au doigt, l'appui long sert aussi à lire une carte : ce n'est pas une erreur.
    if (!expects(uid) || !data || !hasTiming(data, 'Activate: Main')) return touch ? undefined : wrong();
    setUi({ ...NO_UI, menu: true });
    setMenu({
      x,
      y,
      title: data.name,
      items: [
        { label: 'Effet [Activate: Main]…', onSelect: () => dispatch({ type: 'activateEffect', player: 'p1', uid, timing: 'Activate: Main' }) },
        { label: 'Attaquer…', onSelect: wrong },
        { label: 'Épuiser', onSelect: wrong },
      ],
    });
  };

  const highlights: Record<string, string> = {};
  if (ui.attackFrom) {
    highlights[ui.attackFrom] = 'attack-source';
    for (const uid of [...state.players.p2.zones.leader, ...state.players.p2.zones.characters]) {
      if (canBeAttacked(state, 'p1', uid, ui.attackFrom)) highlights[uid] = 'attack-target';
    }
  }
  const attackPreview = ui.attackFrom && ui.attackTo ? { attacker: ui.attackFrom, target: ui.attackTo } : null;
  if (attackPreview) highlights[attackPreview.target] = 'battle-target';
  if (state.battle) {
    highlights[state.battle.attacker] = 'battle-attacker';
    highlights[state.battle.target] = 'battle-target';
    for (const uid of defense.blockers) highlights[uid] = 'battle-blocker';
    if (defense.counters.length) {
      for (const uid of state.players.p1.zones.hand) {
        highlights[uid] = ui.picked.includes(uid) ? 'battle-counter battle-picked' : defense.counters.includes(uid) ? 'battle-counter' : 'battle-dim';
      }
    }
  }
  if (state.ping) highlights[state.ping.uid] = 'pinged';

  const isDonDrop = (zone: ZoneId) => dragging?.zone === 'cost' && (zone === 'characters' || zone === 'leader');
  const boardProps: BoardProps = {
    state,
    me: 'p1',
    matBackgrounds: { p1: playmatById(state.players.p1.mat)?.background, p2: playmatById(state.players.p2.mat)?.background },
    highlights,
    selectedUid: ui.selectedDon,
    onCardClick,
    onCardMenu,
    onPileClick: (player, zone) => {
      if (!playing) return;
      if (zone !== 'trash' || step.gesture !== 'openTrash') return wrong();
      setTrashOf(player);
      gesture('openTrash');
    },
    onPileMenu: () => undefined,
    onCardHover: (id) => id && setHovered(id),
    onCardPeek: setPeek,
    dragging,
    dropZone,
    onDragCard: (drag) => {
      setDragging(drag);
      setDropZone(null);
      // Prendre une DON!! en la glissant vaut un premier clic.
      if (drag?.zone === 'cost' && playing) setUi({ ...NO_UI, selectedDon: drag.uid });
    },
    onDragOverZone: setDropZone,
    canDrop: isDonDrop,
    onCardDrop: (zone, targetUid) => {
      const drag = dragging;
      setDragging(null);
      setDropZone(null);
      if (!drag || !isDonDrop(zone) || !targetUid) return;
      dispatch({ type: 'attachDon', donUid: drag.uid, targetUid });
    },
  };

  const hover = (id: string | null) => id && setHovered(id);
  const say = (phone && step.phoneSay) || step.say;
  const hint =
    detour === 'reduce'
      ? touch
        ? 'La fenêtre cache la carte : touche « Réduire » !'
        : 'La fenêtre cache la carte : clique sur « Réduire » !'
      : detour === 'reopen'
        ? 'Bien visé ! Rouvre la fenêtre pour continuer.'
        : null;
  const text = praise ?? (oops ? 'Oups, pas là ! Clique sur ce qui brille.' : hint ?? (typeof say === 'string' ? say : say(ui)));
  // Téléphone : le volet du chat s'ouvre de lui-même quand l'étape le montre.
  const chatStep = !!lesson.chat && !!target && 'css' in target && /chat|emote/.test(target.css);
  const shownPanel = chatStep ? 'log' : panel;
  // Pendant l'écran des dés, « Suite » et les consignes restent au-dessus des fenêtres.
  const showNext = !interactive && !waiting;

  return (
    <div className={`app replay-viewer tutorial${shownPanel ? ` show-${shownPanel}` : ''}`}>
      {panel && !chatStep && <button className="phone-backdrop" aria-label="Fermer" onClick={() => setPanel(null)} />}
      <header className="topbar">
        <h1>{title}</h1>
        <nav className="tuto-lessons" aria-label="Leçons">
          {lessons.map((l, i) => (
            <button key={l.id} className={i === lessonIndex ? 'on' : undefined} aria-current={i === lessonIndex ? 'step' : undefined} onClick={() => openLesson(i)}>
              {i + 1}. {l.title}
            </button>
          ))}
        </nav>
        <div className="net">
          <LangSwitch />
          <button className="undo" data-en="Undo" onClick={() => dispatch({ type: 'requestUndo', player: 'p1' })}>
            Annuler
          </button>
          <button onClick={() => openLesson(lessonIndex)}>↺ Recommencer</button>
          <button onClick={onMenu}>☰ Chapitres</button>
        </div>
      </header>

      {pregame && !versusDone && (
        <VersusScreen
          key={`versus-${run}`}
          state={state}
          me="p1"
          onChooseFirst={(first) => dispatch({ type: 'chooseFirst', player: 'p1', first })}
          onOpening={() => undefined}
          onDone={() => setVersusDone(true)}
        />
      )}
      {pregame && versusDone && (
        <MulliganScreen
          state={state}
          me="p1"
          onDecide={(redraw) => dispatch({ type: 'mulligan', player: 'p1', redraw, seed: 23 })}
          onDone={() => {
            if (!playing || step.gesture !== 'table') return;
            setAtTable(true);
            gesture('table');
          }}
        />
      )}

      <BattleArrow key={`arrow-${run}`} state={state} preview={attackPreview} />
      {attackPreview && (
        <ConfirmAttack
          state={state}
          {...attackPreview}
          onHover={hover}
          onConfirm={() => dispatch({ type: 'declareAttack', player: 'p1', ...attackPreview })}
          onCancel={() => setUi(NO_UI)}
        />
      )}
      <BattlePanel
        key={`battle-${run}`}
        state={state}
        me="p1"
        dispatch={dispatch}
        onHover={hover}
        picked={ui.picked}
        onConfirm={() => ui.picked.forEach((uid) => dispatch({ type: 'counterCard', player: 'p1', uid }))}
        onClear={() => setUi(NO_UI)}
      />
      {ui.confirmPlay && state.players.p1.zones.hand.includes(ui.confirmPlay) && (
        <ConfirmPlay
          state={state}
          uid={ui.confirmPlay}
          onHover={hover}
          onConfirm={() => dispatch({ type: 'playCard', player: 'p1', uid: ui.confirmPlay! })}
          onCancel={() => setUi(NO_UI)}
        />
      )}
      {/* Comme en partie ; en pause pendant les félicitations, où les actions sont ignorées. */}
      <PendingPrompt key={`pending-${run}`} state={state} me="p1" dispatch={dispatch} onHover={hover} auto={playing && !!step.accept} />
      {trashOf && (
        <PileBrowser
          state={state}
          me="p1"
          owner={trashOf}
          mode="trash"
          dispatch={dispatch}
          onHover={hover}
          onClose={() => {
            setTrashOf(null);
            gesture('closeTrash');
          }}
        />
      )}
      {touch
        ? (menu || peek) && <CardSheet state={state} cardId={peek} menu={menu} onClose={closeMenu} />
        : menu && <ContextMenu menu={menu} onClose={closeMenu} />}
      {dragging && <DragGhost state={state} drag={dragging} />}

      <div className="table">
        <div className="side side-left">
          <PlayerPlate state={state} player="p2" bubble={bubble('p2')} />
          <Hand {...boardProps} player="p2" />
          <CardPreview cardId={hovered} />
          <div className="phone-tools">
            <button onClick={() => setPanel('menu')}>☰ Menu</button>
            <button onClick={() => setPanel('log')}>Journal</button>
          </div>
          <PlayerPlate state={state} player="p1" mine bubble={bubble('p1')}>
            <button className="sort-hand" onClick={() => dispatch({ type: 'sortHand', player: 'p1' })}>
              Trier
            </button>
          </PlayerPlate>
        </div>

        <div className="board-col">
          <Playmat key={run} {...boardProps} />
          <Hand key={`hand-${run}`} {...boardProps} player="p1" />
        </div>

        <div className="side side-right">
          <div className={`turn${state.turn.activePlayer === 'p1' ? ' my-turn' : ''}`}>
            <span className="turn-number">Tour {state.turn.number}</span>
            <TurnCompass
              phase={state.turn.phase}
              phaseName={PHASES[state.turn.phase] ?? state.turn.phase}
              mine={state.turn.activePlayer === 'p1'}
              disabled={state.turn.activePlayer !== 'p1' || !!state.battle || state.pending.length > 0}
              onEnd={() => dispatch({ type: 'endTurn', player: 'p1' })}
            />
          </div>
          <button className="phone-undo" data-en="Undo" onClick={() => dispatch({ type: 'requestUndo', player: 'p1' })}>
            Annuler
          </button>
          <div className={`log-chat${lesson.chat ? ' with-chat' : ''}`}>
            {lesson.chat ? (
              <ChatBox
                key={`chat-${run}`}
                state={state}
                me="p1"
                onSend={(text) => dispatch({ type: 'chat', player: 'p1', text, at: Date.now() })}
                tools={<EmoteBar onSend={(emote) => dispatch({ type: 'chat', player: 'p1', text: '', emote, at: Date.now() })} />}
              />
            ) : (
              <GameLog state={state} me="p1" />
            )}
          </div>
        </div>
      </div>

      {reconnecting && <ReconnectOverlay until={until} waitingForOpponent ranked onLeave={wrong} />}

      <TutorialGuide
        text={text}
        shout={!!praise}
        oops={!praise && oops > 0}
        pointing={!!target}
        thinking={!praise && waiting}
        tip={showNext}
      >
        {showNext && (
          <button
            className="bubble-next"
            onClick={(e) => {
              e.stopPropagation();
              if (!lastStep) nextStep();
              else if (nextLesson) openLesson(lessonIndex + 1);
              else onNextChapter();
            }}
          >
            {!lastStep ? 'Suite ▶' : nextLesson ? 'Leçon suivante ▶' : 'Chapitre suivant ▶'}
          </button>
        )}
      </TutorialGuide>
    </div>
  );
}
