import { Play, X } from 'lucide-react';
import { useId, useRef, useState } from 'react';

export function FilmTrailer({ videoKey, title }: { videoKey: string; title: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const headingId = useId();

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
        className="mt-3 w-full min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-2 rounded-lg border border-white/20 bg-[#131720] text-sm font-semibold text-white hover:border-[#E5A00D] cursor-pointer"
      >
        <Play className="w-4 h-4" aria-hidden="true" />
        Watch trailer
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={headingId}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
        className="m-auto w-[calc(100%-2rem)] max-w-4xl rounded-xl border border-white/15 bg-[#131720] p-4 text-white backdrop:bg-black/80"
      >
        <div className="mb-3 flex items-center justify-between gap-4">
          <h2 id={headingId} className="text-lg font-semibold">{title} trailer</h2>
          <button
            type="button"
            aria-label="Close trailer"
            autoFocus
            onClick={() => dialog.current?.close()}
            className="rounded-lg p-3 hover:bg-white/10 cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>
        {open && (
          <iframe
            src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoKey)}`}
            title={`${title} trailer video player`}
            className="aspect-video w-full rounded-lg bg-black"
            referrerPolicy="strict-origin-when-cross-origin"
            allow="encrypted-media; picture-in-picture"
            allowFullScreen
          />
        )}
        <a
          href={`https://www.youtube.com/watch?v=${encodeURIComponent(videoKey)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-1 min-h-[44px] inline-flex items-center text-sm text-[#F5B82E] hover:underline"
        >
          Open on YouTube
        </a>
      </dialog>
    </>
  );
}
