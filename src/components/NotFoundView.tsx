import { AppLink } from './AppLink.tsx';

export function NotFoundView({ onBrowse }: { onBrowse: () => void }) {
  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-8 py-20 sm:py-28 text-center">
      <p className="font-mono text-sm text-[#E5A00D]">404</p>
      <h1 className="mt-3 font-display text-4xl sm:text-5xl font-bold text-white">Page not found</h1>
      <p className="mt-4 text-sm sm:text-base text-[#A1A1AA]">
        This address doesn’t match anything on Cinema Gate. Check it for typos, or browse the films instead.
      </p>
      <AppLink
        href="/browse"
        onNavigate={onBrowse}
        className="mt-8 min-h-[44px] px-5 inline-flex items-center text-sm font-semibold text-[#0B0D11] bg-[#E5A00D] rounded-lg hover:bg-[#F5B82E] transition-colors"
      >
        Browse Movies
      </AppLink>
    </main>
  );
}
