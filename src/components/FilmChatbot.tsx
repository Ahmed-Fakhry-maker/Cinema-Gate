import { MessageCircle, RotateCcw, Send, Star, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.ts';
import type { FilmChatResponse } from '../types/cinema.ts';

type Message = { id: number; role: 'user'; text: string } |
  { id: number; role: 'assistant'; response: FilmChatResponse };

const INTRO: Message = {
  id: 0,
  role: 'assistant',
  response: {
    reply: 'Hi, I’m Marquee. What are you in the mood for? Ask for the top five films in a category, or explore five picks in every category. I use the same TMDB catalog as Cinema Gate.',
    genres: [],
    groups: [],
  },
};

function MarqueeWordmark() {
  return <span className="font-display whitespace-nowrap text-white"><span className="text-[#E5A00D]">M</span>arquee</span>;
}

export default function FilmChatbot({ genres, onOpenFilm }: {
  genres: string[];
  onOpenFilm: (slug: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [tucked, setTucked] = useState(false);
  const [messages, setMessages] = useState<Message[]>([INTRO]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastRequest, setLastRequest] = useState('');
  const [chatGenres, setChatGenres] = useState<string[]>([]);
  const launcher = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLInputElement>(null);
  const transcript = useRef<HTMLDivElement>(null);
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(1);
  const availableGenres = chatGenres.length ? chatGenres : genres;

  useEffect(() => () => controller.current?.abort(), []);

  // Pages without the film list don't know the categories yet. The chat's own help answer names them.
  useEffect(() => {
    if (!open || availableGenres.length) return;
    const request = new AbortController();
    api.chat('help', request.signal).then(({ genres }) => setChatGenres(genres)).catch(() => undefined);
    return () => request.abort();
  }, [open, availableGenres.length]);

  // On phones the button covers films, so it steps aside while scrolling down and returns on the way up.
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const now = window.scrollY;
      if (Math.abs(now - last) < 12) return;
      const atEnd = now + window.innerHeight >= document.documentElement.scrollHeight - 80;
      setTucked(now > last && now > 80 && !atEnd);
      last = now;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (open) composer.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open && transcript.current) {
      // Keep the start of a long response visible, including an all-category answer.
      const latest = transcript.current.lastElementChild;
      if (latest instanceof HTMLElement) transcript.current.scrollTop = latest.offsetTop - transcript.current.offsetTop;
    }
  }, [messages, loading, error, open]);

  const close = () => {
    setOpen(false);
    launcher.current?.focus();
  };

  async function send(message: string, retry = false) {
    const text = message.trim();
    if (!text || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setLoading(true);
    setError(null);
    setLastRequest(text);
    setInput('');
    if (!retry) setMessages((previous) => [...previous.slice(-18), { id: nextId.current++, role: 'user', text }]);
    try {
      const response = await api.chat(text, AbortSignal.any([request.signal, AbortSignal.timeout(45_000)]));
      if (request.signal.aborted) return;
      setChatGenres(response.genres);
      setMessages((previous) => [...previous, { id: nextId.current++, role: 'assistant', response }]);
    } catch {
      if (!request.signal.aborted) {
        setError('I couldn’t load film suggestions. Please try again in a moment.');
      }
    } finally {
      if (!request.signal.aborted) {
        controller.current = null;
        setLoading(false);
      }
    }
  }

  return (
    <div className="film-chat">
      {open ? (
        <aside
          id="film-chat-panel"
          aria-labelledby="film-chat-title"
          className="film-chat-panel"
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }}
        >
          <header className="film-chat-header">
            <div>
              <h2 id="film-chat-title" className="font-display text-xl font-semibold" aria-label="Marquee"><MarqueeWordmark /></h2>
              <p className="mt-1 text-xs text-[#A1A1AA]">Five films. Any category.</p>
            </div>
            <div className="flex gap-1">
              <button type="button" className="film-chat-icon" aria-label="Start a new film chat" disabled={loading}
                onClick={() => { setMessages([INTRO]); setError(null); setInput(''); composer.current?.focus(); }}>
                <RotateCcw size={18} aria-hidden="true" />
              </button>
              <button type="button" className="film-chat-icon" aria-label="Close Marquee" onClick={close}>
                <X size={20} aria-hidden="true" />
              </button>
            </div>
          </header>

          <div ref={transcript} role="log" aria-label="Marquee conversation" aria-live="polite" aria-relevant="additions"
            className="film-chat-transcript" tabIndex={0}>
            {messages.map((message) => message.role === 'user' ? (
              <p key={message.id} className="film-chat-user"><span className="sr-only">You: </span>{message.text}</p>
            ) : (
              <div key={message.id} className="film-chat-answer">
                <p className="text-sm leading-relaxed text-[#D4D4D8]"><span className="sr-only">Marquee: </span>{message.response.reply}</p>
                {message.response.groups.map((group) => (
                  <section key={group.category} className="mt-5" aria-label={`${group.category} recommendations`}>
                    <h3 className="font-display text-lg font-semibold text-white">{group.category}</h3>
                    {group.films.length > 0 && group.films.length < 5 ? (
                      <p className="mt-1 text-xs text-[#A1A1AA]">Only {group.films.length} rated {group.films.length === 1 ? 'film is' : 'films are'} available right now.</p>
                    ) : null}
                    {group.films.length ? (
                      <ol className="mt-2 divide-y divide-white/10">
                        {group.films.map((film, index) => (
                          <li key={film.tmdbId}>
                            <a href={`/films/${encodeURIComponent(film.slug)}`} className="film-chat-pick"
                              onClick={(event) => {
                                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                                event.preventDefault();
                                onOpenFilm(film.slug);
                                close();
                              }}>
                              <span className="text-sm text-[#A1A1AA] tabular-nums pt-0.5" aria-hidden="true">{index + 1}</span>
                              <span className="min-w-0">
                                <span className="block font-semibold text-sm text-white">{film.title}</span>
                                <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#A1A1AA]">
                                  {film.releaseYear > 0 ? <span>{film.releaseYear}</span> : null}
                                  {film.tmdbRating !== null ? <span className="inline-flex items-center gap-1 text-[#F5B82E]">
                                    <Star size={12} aria-hidden="true" />{film.tmdbRating.toFixed(1)}<span className="text-[#A1A1AA]">TMDB</span>
                                  </span> : null}
                                </span>
                                <span className="mt-2 text-xs leading-relaxed text-[#A1A1AA] line-clamp-2">{film.plotBrief}</span>
                              </span>
                            </a>
                          </li>
                        ))}
                      </ol>
                    ) : <p className="mt-2 text-sm text-[#A1A1AA]">No rated films are available in this category right now. Try another category.</p>}
                  </section>
                ))}
              </div>
            ))}
            {loading ? <p role="status" className="text-sm text-[#A1A1AA]">Finding top-rated films…</p> : null}
            {error ? <div role="alert" className="text-sm text-[#F5B82E]">
              <p>{error}</p>
              <button type="button" className="mt-1 min-h-11 underline underline-offset-4 cursor-pointer"
                onClick={() => void send(lastRequest, true)}>Try again</button>
            </div> : null}
          </div>

          <div className="film-chat-composer">
            <div className="flex flex-wrap gap-2 mb-3">
              <label className="sr-only" htmlFor="film-chat-category">Get top five films by category</label>
              <select id="film-chat-category" className="film-chat-category" value="" disabled={loading || !availableGenres.length}
                onChange={(event) => { if (event.target.value) void send(`Top 5 ${event.target.value} films`); }}>
                <option value="">Choose a category</option>
                {availableGenres.map((genre) => <option key={genre} value={genre}>{genre}</option>)}
              </select>
              <button type="button" className="film-chat-category" disabled={loading}
                onClick={() => void send('Top 5 in every category')}>Every category</button>
            </div>
            <form onSubmit={(event) => { event.preventDefault(); void send(input); }} className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <label htmlFor="film-chat-input" className="block text-xs text-[#A1A1AA] mb-2">Ask for film suggestions</label>
                <input id="film-chat-input" ref={composer} type="text" value={input} maxLength={500}
                  onChange={(event) => setInput(event.target.value)} placeholder="Try “top 5 sci-fi films”" autoComplete="off"
                  className="film-chat-input" />
              </div>
              <button type="submit" aria-label="Send film request" disabled={loading || !input.trim()} className="film-chat-send">
                <Send size={18} aria-hidden="true" />
              </button>
            </form>
            <p className="mt-2 text-[11px] text-[#A1A1AA]">Ranked by TMDB rating · Open a title to explore</p>
          </div>
        </aside>
      ) : null}
      <button ref={launcher} type="button" onClick={() => open ? close() : setOpen(true)}
        aria-label={open ? 'Close Marquee' : 'Ask Marquee'}
        aria-expanded={open} aria-controls={open ? 'film-chat-panel' : undefined} className="film-chat-launcher"
        data-tucked={tucked && !open}>
        <MessageCircle size={20} aria-hidden="true" />
        <span className={open ? undefined : 'hidden sm:inline'}>{open ? 'Close ' : 'Ask '}<MarqueeWordmark /></span>
      </button>
    </div>
  );
}
