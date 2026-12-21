import type { ReactNode } from 'react';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10">
      <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">{title}</h2>
      <div className="mt-3 space-y-3 text-sm sm:text-base text-[#D4D4D8] leading-relaxed">{children}</div>
    </section>
  );
}

/** Keep this in step with what the site really does: storage, outside services, and analytics. */
export default function PrivacyView({ onOpenCookieSettings }: { onOpenCookieSettings: () => void }) {
  return (
    <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12 sm:py-16">
      <h1 className="font-display text-4xl sm:text-5xl font-bold text-white">Privacy</h1>
      <p className="mt-3 text-sm text-[#A1A1AA]">Last updated December 21, 2026</p>

      <Section title="In short">
        <p>
          You can browse Cinema Gate without an account. If you create one, we keep only what’s needed to run it. We
          don’t sell your information or show ads, and you can delete your account at any time.
        </p>
      </Section>

      <Section title="What we keep">
        <ul className="list-disc pl-5 space-y-2">
          <li><strong className="text-white">Your account:</strong> your name and email address. Your password is handled by Google Firebase, and we never see it.</li>
          <li><strong className="text-white">Your watchlist:</strong> the films you saved and when. Only you can see it.</li>
          <li><strong className="text-white">Your ratings and reviews:</strong> your rating, your words, and the date. Anyone can read your reviews, along with your name. Your email address is never shown.</li>
          <li><strong className="text-white">Your public page:</strong> your name, how many films you’ve rated and since when, and your reviews together in one place. Anyone can open it from your name.</li>
          <li><strong className="text-white">Helpful votes:</strong> which reviews you marked helpful. Others see only the total.</li>
          <li><strong className="text-white">Reports you send:</strong> which review you reported and why. We never tell its author who reported it.</li>
          <li><strong className="text-white">Blocks:</strong> if a moderator stops your account from posting, that fact and the date. Only moderators can see it.</li>
        </ul>
        <p>
          Your browser also remembers that you’re signed in and your answer about analytics.
        </p>
      </Section>

      <Section title="Analytics">
        <p>
          If you accept, Google Analytics records which pages you visit, your type of device, and your rough location,
          and stores cookies in your browser. If you decline, it isn’t loaded at all.
        </p>
        <button
          type="button"
          onClick={onOpenCookieSettings}
          className="min-h-[44px] font-medium text-[#E5A00D] hover:text-[#F5B82E] hover:underline cursor-pointer"
        >
          Change your answer
        </button>
      </Section>

      <Section title="Services we rely on">
        <p>These companies help run the site. Any your browser connects to can see your internet address, as with every website.</p>
        <ul className="list-disc pl-5 space-y-2">
          <li><strong className="text-white">Vercel</strong> runs the website and keeps short-term technical logs.</li>
          <li><strong className="text-white">Google Firebase</strong> handles sign-in and stores accounts, watchlists, reviews, votes, and reports.</li>
          <li><strong className="text-white">TMDB</strong> supplies the film information and pictures. Our server sends it what you search for, but not who you are.</li>
          <li><strong className="text-white">YouTube</strong> plays trailers, and is contacted only when you open one.</li>
        </ul>
      </Section>

      <Section title="Deleting your account">
        <p>
          Sign in, open the menu with your name, and choose <strong className="text-white">Delete account</strong>. Your
          sign-in, watchlist, ratings, reviews, public page, votes, and reports are removed right away. Google may keep
          backup copies for a limited time before they are erased too.
        </p>
        <p>
          If a moderator had blocked your account, we keep a code that stands for it and the date, without your name or
          email address, so that deleting an account can’t undo a block.
        </p>
      </Section>

      <Section title="Contact">
        <p>For questions about your privacy or your information, email us.</p>
        <a
          href="mailto:ahmedfakhry260@gmail.com"
          className="inline-flex min-h-[44px] items-center font-medium text-[#E5A00D] hover:text-[#F5B82E] hover:underline"
        >
          ahmedfakhry260@gmail.com
        </a>
      </Section>
    </main>
  );
}
