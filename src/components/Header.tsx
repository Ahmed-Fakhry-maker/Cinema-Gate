import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext.tsx';
import { AccountMenu } from './AccountMenu.tsx';
import { AppLink } from './AppLink.tsx';

export type ActiveRoute = 'home' | 'catalogue' | 'top-rated' | 'watchlist' | 'film' | 'none';

const LINKS: Array<{ label: string; path: string; routes: ActiveRoute[] }> = [
  { label: 'Home', path: '/', routes: ['home'] },
  { label: 'Browse', path: '/browse', routes: ['catalogue', 'film'] },
  { label: 'Top Rated', path: '/browse?sort=rating', routes: ['top-rated'] },
  { label: 'Watchlist', path: '/watchlist', routes: ['watchlist'] },
];

interface HeaderProps {
  activeRoute: ActiveRoute;
  animateLogo: boolean;
  onNavigate: (path: string) => void;
}

export function Header({ activeRoute, animateLogo, onNavigate }: HeaderProps) {
  const { user, openAuthModal } = useAuth();
  const logoRef = useRef<HTMLAnchorElement>(null);

  // Loop: C and G slide together (rest of the name hidden), then part to reveal it. Deliberately ignores prefers-reduced-motion (requested).
  useEffect(() => {
    if (!animateLogo) return;
    let ctx: { revert: () => void } | undefined;
    let cancelled = false;
    void import('gsap').then(({ default: gsap }) => {
      if (cancelled) return;
      ctx = gsap.context(() => {
        const q = gsap.utils.selector(logoRef);
        const [c, g, rest] = [q('.logo-c'), q('.logo-g'), q('.logo-rest')];
        // Half the gap between C and G: each letter moves this far to touch the other.
        const half = () => {
          const [ce, ge] = [c[0] as HTMLElement, g[0] as HTMLElement];
          return (ge.offsetLeft - ce.offsetLeft - ce.offsetWidth) / 2;
        };
        const tl = gsap.timeline({ repeat: -1 });
        tl.fromTo(c, { x: half }, { x: 0, duration: 1.2, ease: 'power3.inOut' }, 0.4)
          .fromTo(g, { x: () => -half() }, { x: 0, duration: 1.2, ease: 'power3.inOut' }, 0.4)
          .fromTo(rest, { opacity: 0 }, { opacity: 1, duration: 0.7 }, 0.8)
          .to(c, { x: half, duration: 1.2, ease: 'power3.inOut' }, '+=3')
          .to(g, { x: () => -half(), duration: 1.2, ease: 'power3.inOut' }, '<')
          .to(rest, { opacity: 0, duration: 0.6 }, '<');
        // The full name is already on screen, so start from there.
        tl.seek(1.6);
        // Fonts load late and change the gap; re-measure on any size change.
        const ro = new ResizeObserver(() => tl.invalidate());
        ro.observe(logoRef.current!);
        return () => ro.disconnect();
      }, logoRef);
    }).catch(() => {
      // The name simply stays still.
    });
    return () => {
      cancelled = true;
      ctx?.revert();
    };
  }, [animateLogo]);

  return (
    // On phones the logo row (56px) scrolls away and the links stay; keyboard focus brings it back.
    <header className="sticky -top-14 has-[:focus-visible]:top-0 sm:top-0 z-30 bg-[#0B0D11]/88 backdrop-blur-md border-b border-white/10">
      <div className="max-w-7xl mx-auto px-4 sm:px-8 sm:h-16 flex flex-wrap sm:flex-nowrap items-center justify-between sm:gap-8">
        {/* Single text element wordmark */}
        <AppLink
          ref={logoRef}
          href="/"
          onNavigate={() => onNavigate('/')}
          aria-label="Cinema Gate"
          className="font-display text-xl sm:text-2xl font-bold tracking-tight text-white whitespace-pre shrink-0 h-14 sm:h-auto inline-flex items-center focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#E5A00D]"
        >
          <span aria-hidden="true">
            <span className="logo-c inline-block text-[#E5A00D]">C</span>
            <span className="logo-rest inline-block">inema </span>
            <span className="logo-g inline-block text-[#E5A00D]">G</span>
            <span className="logo-rest inline-block">ate</span>
          </span>
        </AppLink>

        {/* Navigation links, on their own row on phones */}
        <nav
          className="order-last sm:order-none w-full sm:w-auto flex items-center justify-between sm:justify-start gap-5 sm:gap-8 text-sm font-medium text-[#A1A1AA]"
          aria-label="Primary navigation"
        >
          {LINKS.map(({ label, path, routes }) => {
            const active = routes.includes(activeRoute);
            return (
              <AppLink
                key={path}
                href={path}
                onNavigate={() => onNavigate(path)}
                aria-current={activeRoute === routes[0] ? 'page' : undefined}
                className="group min-h-[44px] min-w-[44px] flex-1 sm:flex-none inline-flex items-center justify-center whitespace-nowrap"
              >
                <span
                  className={`py-1 border-b-2 transition-colors duration-150 ${
                    active
                      ? 'text-white border-[#E5A00D]'
                      : 'border-transparent group-hover:text-white group-hover:border-white/30'
                  }`}
                >
                  {label}
                </span>
              </AppLink>
            );
          })}
        </nav>

        {/* Single primary action */}
        <div className="shrink-0">
          {user ? (
            <AccountMenu user={user} onNavigate={onNavigate} />
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal('login')}
              className="min-h-[44px] px-4 py-2 text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#E5A00D]"
            >
              Sign In
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
