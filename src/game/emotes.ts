// Messages rapides (emotes) : envoyés comme des messages de chat, affichés en bulle près du joueur.

export interface Emote {
  id: string;
  icon: string;
  text: string;
}

export const EMOTES: readonly Emote[] = [
  { id: 'hello', icon: '👋', text: 'Salut !' },
  { id: 'luck', icon: '🍀', text: 'Bonne chance !' },
  { id: 'nice', icon: '👏', text: 'Bien joué !' },
  { id: 'thanks', icon: '🙏', text: 'Merci !' },
  { id: 'think', icon: '🤔', text: 'Je réfléchis…' },
  { id: 'wait', icon: '⏳', text: 'Une seconde !' },
  { id: 'wow', icon: '😮', text: 'Incroyable !' },
  { id: 'oops', icon: '😅', text: 'Oups…' },
  { id: 'sorry', icon: '🙇', text: 'Désolé !' },
  { id: 'gg', icon: '🤝', text: 'Bien joué, bonne partie !' },
];

/** Délai minimal entre deux emotes d'un même joueur (ms). */
export const EMOTE_COOLDOWN = 3000;

export const findEmote = (id: string): Emote | undefined => EMOTES.find((e) => e.id === id);
