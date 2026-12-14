import { useEffect, useRef } from 'react';
import type { AnalyticsChoice } from '../lib/analytics.ts';

const BUTTON_CLASS = 'flex-1 sm:flex-none min-h-[44px] px-5 text-sm font-semibold rounded-lg text-white bg-[#222736] border border-white/25 hover:bg-[#2D3446] transition-colors cursor-pointer';

/** `reopened` is set when the visitor asked for it, so keyboards and screen readers are taken there. */
export function AnalyticsBanner({ reopened, onChoose }: { reopened: boolean; onChoose: (choice: AnalyticsChoice) => void }) {
  const banner = useRef<HTMLElement>(null);

  useEffect(() => {
    const element = banner.current;
    if (!element) return;
    if (reopened) element.focus();
    // Messages and the chat button move up by this much.
    const root = document.documentElement;
    const observer = new ResizeObserver(() => root.style.setProperty('--banner-height', `${element.offsetHeight}px`));
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--banner-height');
    };
  }, [reopened]);

  return (
    <section
      ref={banner}
      tabIndex={-1}
      aria-label="Visitor statistics"
      className="fixed inset-x-0 bottom-0 z-[46] bg-[#131720] border-t border-white/15 shadow-2xl outline-none"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-8 py-4 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-8">
        <p className="flex-1 text-sm text-[#D4D4D8] leading-relaxed">
          May we use Google Analytics to see which pages are popular? It stores cookies in your browser. Nothing is
          sent unless you accept, and you can change your mind at the bottom of any page.
        </p>
        {/* Both answers look the same on purpose. */}
        <div className="flex gap-3 shrink-0">
          <button type="button" className={BUTTON_CLASS} onClick={() => onChoose('declined')}>Decline</button>
          <button type="button" className={BUTTON_CLASS} onClick={() => onChoose('accepted')}>Accept</button>
        </div>
      </div>
    </section>
  );
}
