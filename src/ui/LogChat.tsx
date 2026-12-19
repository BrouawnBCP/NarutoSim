// Colonne de droite : journal de la partie (coloré par type d'événement) et chat entre joueurs.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { GameState, LogEntry, PlayerId } from '../legacy-op/game/types';
import { locale } from '../i18n';

type LogKind =
  | 'turn'
  | 'end'
  | 'attack'
  | 'hit'
  | 'defense'
  | 'life'
  | 'play'
  | 'effect'
  | 'don'
  | 'draw'
  | 'setup'
  | 'win'
  | 'undo'
  | 'warn'
  | 'other';

/** Type d'une ligne du journal, reconnu à son texte, avec son icône. */
function classify(text: string): { kind: LogKind; icon: string } {
  if (text.startsWith('⚠')) return { kind: 'warn', icon: '⚠' };
  if (text.startsWith('🏆')) return { kind: 'win', icon: '🏆' };
  if (text.startsWith('↶')) return { kind: 'undo', icon: '↶' };
  if (/commence le tour/.test(text)) return { kind: 'turn', icon: '▶' };
  if (/termine son tour/.test(text)) return { kind: 'end', icon: '⏹' };
  if (text.startsWith('⚔')) return { kind: 'attack', icon: '⚔' };
  if (text.startsWith('💥')) return { kind: 'hit', icon: '💥' };
  if (text.startsWith('🛡') || /^(bloque|ne bloque pas|contre avec)/.test(text)) return { kind: 'defense', icon: '🛡' };
  if (/perd une Vie|\[Trigger\]|prend .* en main \(Trigger/.test(text)) return { kind: 'life', icon: '♥' };
  if (/^✦|\(effet\)|utilise l'effet|joue l'Événement Contre/.test(text)) return { kind: 'effect', icon: '✦' };
  if (/^joue /.test(text)) return { kind: 'play', icon: '🂠' };
  if (/DON!!/.test(text)) return { kind: 'don', icon: '◆' };
  if (/^pioche/.test(text)) return { kind: 'draw', icon: '↓' };
  if (/lancer de dés|verrouill|mulligan|garde sa main|la partie commence|choisit de commencer|laisse .* commencer|charge un deck/.test(text)) {
    return { kind: 'setup', icon: '🎲' };
  }
  return { kind: 'other', icon: '·' };
}

/** Retire l'émoji de tête (affiché à part sous forme d'icône). */
function stripIcon(text: string): string {
  return text.replace(/^(⚠|🏆|↶|⚔|💥|🛡|✦)\s*/u, '');
}

function PlayerTag({ state, me, player }: { state: GameState; me: PlayerId; player: PlayerId | null }) {
  if (!player) return null;
  return <span className={`log-player ${player === me ? 'me' : 'them'}`}>{state.players[player].name}</span>;
}

/** Journal de la partie : ordre chronologique, la dernière action en bas ; lignes colorées par type. */
export function GameLog({ state, me }: { state: GameState; me: PlayerId }) {
  const entries = state.log.map((l: LogEntry, i) => ({ ...l, key: `${l.seq}-${i}` })).slice(-80);
  const listRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const last = entries[entries.length - 1]?.key;

  // Suit les nouvelles lignes, sauf si le joueur est remonté lire le début du journal.
  useEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [last]);

  return (
    <section className="side-panel log-panel" aria-label="Journal de la partie">
      <h3>Journal</h3>
      <div
        className="log"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {entries.map((l) => {
          const { kind, icon } = classify(l.text);
          return (
            <div key={l.key} className={`log-line log-${kind}`}>
              <span className="log-icon" aria-hidden="true">
                {icon}
              </span>
              <span className="log-text">
                <PlayerTag state={state} me={me} player={l.player} /> {stripIcon(l.text)}
              </span>
            </div>
          );
        })}
        {entries.length === 0 && <p className="side-empty">La partie n'a pas encore commencé.</p>}
      </div>
    </section>
  );
}

/** Chat entre les deux joueurs de la salle. */
export function ChatBox({ state, me, onSend, tools }: { state: GameState; me: PlayerId; onSend: (text: string) => void; tools?: ReactNode }) {
  const [text, setText] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const messages = state.chat ?? [];

  // Défile jusqu'au dernier message à chaque nouveau message.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    onSend(clean);
    setText('');
  };

  return (
    <section className="side-panel chat-panel" aria-label="Chat">
      <div className="chat-head">
        <h3>Chat</h3>
        {tools}
      </div>
      <div className="chat-messages" ref={listRef} aria-live="polite">
        {messages.map((m) => (
          <div key={m.id} className={`chat-message ${m.player === me ? 'mine' : 'theirs'}`}>
            <span className="chat-meta">
              <PlayerTag state={state} me={me} player={m.player} />{' '}
              <time>{new Date(m.at).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' })}</time>
            </span>
            <span className="chat-text" translate={m.emote ? undefined : 'no'}>{m.text}</span>
          </div>
        ))}
        {messages.length === 0 && <p className="side-empty">Aucun message. Dis bonjour à ton adversaire !</p>}
      </div>
      <form className="chat-form" onSubmit={send}>
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Écrire un message…"
          aria-label="Message"
          maxLength={300}
        />
        <button type="submit" disabled={!text.trim()}>
          Envoyer
        </button>
      </form>
    </section>
  );
}
