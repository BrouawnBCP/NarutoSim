// Emotes en partie : icônes dans l'en-tête du chat, bulle près de la plaque de celui qui parle.

import { useEffect, useRef, useState } from 'react';
import { EMOTE_COOLDOWN, EMOTES, findEmote } from '../game/emotes';
import type { ChatMessage, PlayerId } from '../legacy-op/game/types';
import { sfxEmote } from './sfx';

const MUTE_KEY = 'opsimu.emotesMuted';
/** Durée d'affichage d'une bulle (ms). */
const SHOWN_FOR = 3500;

/** « Masquer les emotes adverses », retenu d'une partie à l'autre. */
export function useEmoteMute(): [boolean, (muted: boolean) => void] {
  const [muted, setMuted] = useState(() => localStorage.getItem(MUTE_KEY) === '1');
  return [
    muted,
    (value) => {
      localStorage.setItem(MUTE_KEY, value ? '1' : '0');
      setMuted(value);
    },
  ];
}

/** Bulle de la dernière emote d'un joueur, avec un petit son. */
export function EmoteBubble({ chat, player }: { chat: ChatMessage[] | undefined; player: PlayerId }) {
  const last = [...(chat ?? [])].reverse().find((m) => m.player === player && m.emote);
  // Emote déjà là à l'arrivée (reprise après F5) : pas de bulle.
  const seen = useRef(last?.at);
  const [shown, setShown] = useState<{ id: string; at: number } | null>(null);

  useEffect(() => {
    if (!last?.emote || last.at === seen.current) return;
    seen.current = last.at;
    setShown({ id: last.emote, at: last.at });
    sfxEmote();
  }, [last?.at]); // eslint-disable-line react-hooks/exhaustive-deps

  // Minuteur à part : un autre message de chat ne doit pas relancer ni bloquer la disparition.
  useEffect(() => {
    if (!shown) return;
    const hide = setTimeout(() => setShown(null), SHOWN_FOR);
    return () => clearTimeout(hide);
  }, [shown]);

  const emote = shown && findEmote(shown.id);
  if (!emote) return null;
  return (
    <span key={shown.at} className="emote-bubble" role="status">
      <i aria-hidden="true">{emote.icon}</i>
      {emote.text}
    </span>
  );
}

/** Une icône par message rapide : un clic l'envoie. */
export function EmoteBar({ onSend }: { onSend: (id: string) => void }) {
  const [resting, setResting] = useState(false);

  useEffect(() => {
    if (!resting) return;
    const done = setTimeout(() => setResting(false), EMOTE_COOLDOWN);
    return () => clearTimeout(done);
  }, [resting]);

  return (
    <div className="emote-bar" role="group" aria-label="Messages rapides">
      {EMOTES.map((e) => (
        <button
          key={e.id}
          type="button"
          data-shortcut={`emote:${e.id}`}
          disabled={resting}
          title={e.text}
          aria-label={e.text}
          onClick={(event) => {
            // Sans le focus : la barre d'espace reste le raccourci de fin de tour.
            event.currentTarget.blur();
            onSend(e.id);
            setResting(true);
          }}
        >
          {e.icon}
        </button>
      ))}
    </div>
  );
}
