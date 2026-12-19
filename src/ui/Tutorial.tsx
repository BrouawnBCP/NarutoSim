// Page « Tutoriel » : le sommaire des chapitres, puis des leçons jouées sur le plateau
// (TutorialBoard) ou des visites guidées des autres écrans (GuidedTour).

import { useMemo, useState, type ReactNode } from 'react';
import { applyAction } from '../legacy-op/game/reducer';
import type { ReplayData } from '../legacy-op/game/replay';
import type { ReplayRow } from '../net/replays';
import { CHAPTERS, type Chapter, type TourId } from '../tutorial/chapters';
import { combatLessons } from '../tutorial/combat';
import { SAMPLE_ACCOUNT, SAMPLE_DECK, SAMPLE_FRIENDS, SAMPLE_TOURNAMENTS } from '../tutorial/samples';
import { DECK_TEST_TOUR, DECK_TOUR, FRIENDS_TOUR, HOME_TOUR, REPLAY_TOUR, TOURNAMENT_TOUR } from '../tutorial/tours';
import { DeckBuilder } from './DeckBuilder';
import { FriendsDialog, InviteCard } from './Friends';
import { GuidedTour } from './GuidedTour';
import { Home } from './Home';
import { ReplayViewer } from './Replays';
import { SiteNav } from './SiteNav';
import { Tournaments } from './Tournaments';
import { TutorialBoard } from './TutorialBoard';
import { TutorialGuide } from './TutorialGuide';

const noop = () => undefined;
/** Menu des visites guidées : rien ne mène ailleurs. */
const SAMPLE_MENU = { account: SAMPLE_ACCOUNT, accountsEnabled: true, friendRequests: 0, onFriends: noop, onNavigate: noop };

/** Replay d'exemple : la première leçon de combat, jouée d'un trait. */
function sampleReplay(): { row: ReplayRow; data: ReplayData } {
  const { start } = combatLessons()[0];
  const don = start.players.p1.zones.cost[0];
  const attacker = start.players.p1.zones.characters[0];
  const target = start.players.p2.zones.leader[0];
  const actions = [
    { type: 'attachDon', donUid: don, targetUid: attacker },
    { type: 'declareAttack', player: 'p1', attacker, target },
    { type: 'endCounters', player: 'p2' },
    { type: 'endTurn', player: 'p1' },
  ] as const;
  // Les actions impossibles seraient simplement sans effet : vérifiées ici une fois pour toutes.
  actions.reduce(applyAction, start);
  const row = { id: 'tutorial', me: 'p1', p1_name: 'Toi', p2_name: 'Adversaire', share_id: null, created_at: new Date().toISOString() };
  return { row: row as unknown as ReplayRow, data: { v: 1, start, frames: actions.map((a) => ({ a })) } };
}

/** Accueil sans action réelle ; avec un compte d'exemple, le bouton « Amis » apparaît. */
function DemoHome({ onFriends }: { onFriends?: () => void }) {
  const menu = onFriends ? { ...SAMPLE_MENU, friendRequests: SAMPLE_FRIENDS.incoming.length, onFriends } : { ...SAMPLE_MENU, account: null };
  return (
    <Home
      initialName={onFriends ? SAMPLE_ACCOUNT.pseudo : ''}
      busy={false}
      error={null}
      onHost={noop}
      onJoin={noop}
      onSolo={noop}
      onAi={noop}
      menu={menu}
      nav={<SiteNav current="home" menu={menu} onSignIn={noop} />}
      onRanked={noop}
      localDeckCount={0}
      onAccount={noop}
      onSignOut={noop}
      onMoveDecks={noop}
      onDeleteAccount={async () => undefined}
    />
  );
}

/** Accueil, fenêtre « Amis » puis carte d'invitation, comme les verrait un joueur connecté. */
function FriendsDemo() {
  const [open, setOpen] = useState(false);
  const [invited, setInvited] = useState<string | null>(null);
  return (
    <>
      <DemoHome onFriends={() => setOpen(true)} />
      {open && (
        <FriendsDialog
          friends={{ data: SAMPLE_FRIENDS, error: null, refresh: noop }}
          invited={invited}
          canInvite
          onInvite={(f) => setInvited(f.id)}
          onClose={() => setOpen(false)}
        />
      )}
      {invited && <InviteCard invite={{ id: 'me', pseudo: 'Luffy', room: '' }} warning={null} onAccept={noop} onDecline={noop} />}
    </>
  );
}

function TournamentsDemo() {
  const [openId, setOpenId] = useState<number | null>(null);
  return (
    <Tournaments
      source={SAMPLE_TOURNAMENTS}
      account={SAMPLE_ACCOUNT}
      nav={<SiteNav current="tournaments" menu={SAMPLE_MENU} onSignIn={noop} />}
      openId={openId}
      onOpen={setOpenId}
      onPlay={noop}
      connecting={false}
      error={null}
    />
  );
}

function Tour({ tour, onExit }: { tour: TourId; onExit: () => void }) {
  const replay = useMemo(() => (tour === 'replay' ? sampleReplay() : null), [tour]);
  if (tour === 'decks') {
    return (
      <GuidedTour steps={DECK_TOUR} place="left" onExit={onExit}>
        <DeckBuilder onBack={noop} storage="dans ce navigateur" />
      </GuidedTour>
    );
  }
  if (tour === 'decktest') {
    return (
      <GuidedTour steps={DECK_TEST_TOUR} place="right" onExit={onExit}>
        <DeckBuilder onBack={noop} storage="dans ce navigateur" example={SAMPLE_DECK} />
      </GuidedTour>
    );
  }
  if (tour === 'friends') {
    return (
      <GuidedTour steps={FRIENDS_TOUR} place="left" onExit={onExit}>
        <FriendsDemo />
      </GuidedTour>
    );
  }
  if (tour === 'tournaments') {
    return (
      <GuidedTour steps={TOURNAMENT_TOUR} place="right" onExit={onExit}>
        <TournamentsDemo />
      </GuidedTour>
    );
  }
  if (replay) {
    return (
      <GuidedTour steps={REPLAY_TOUR} place="right" onExit={onExit}>
        <ReplayViewer row={replay.row} data={replay.data} onBack={noop} />
      </GuidedTour>
    );
  }
  return (
    <GuidedTour steps={HOME_TOUR} place="high" onExit={onExit}>
      <DemoHome />
    </GuidedTour>
  );
}

export function Tutorial({ nav }: { nav: ReactNode }) {
  const [chapter, setChapter] = useState<Chapter | null>(null);
  const [seen, setSeen] = useState<string[]>([]);

  const open = (c: Chapter) => {
    setChapter(c);
    setSeen((s) => (s.includes(c.id) ? s : [...s, c.id]));
  };
  const close = () => setChapter(null);
  const next = () => {
    const after = chapter && CHAPTERS[CHAPTERS.indexOf(chapter) + 1];
    if (after) open(after);
    else close();
  };

  if (chapter?.kind === 'board') {
    return <TutorialBoard key={chapter.id} title={chapter.title} lessons={chapter.lessons} onMenu={close} onNextChapter={next} />;
  }
  if (chapter?.kind === 'tour') return <Tour key={chapter.id} tour={chapter.tour} onExit={close} />;

  return (
    <div className="app tutorial-menu">
      {nav}
      <h1 className="page-title">Tutoriel</h1>
      <ol>
        {CHAPTERS.map((c, i) => (
          <li key={c.id}>
            <button className={seen.includes(c.id) ? 'seen' : undefined} onClick={() => open(c)}>
              <strong>
                {i + 1}. {c.title}
              </strong>
              <span>{c.summary}</span>
            </button>
          </li>
        ))}
      </ol>
      <TutorialGuide text="Choisis un chapitre, moussaillon ! Si tu débutes, commence par le premier." />
    </div>
  );
}
