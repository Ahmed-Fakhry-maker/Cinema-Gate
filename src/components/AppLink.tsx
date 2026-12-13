import type { AnchorHTMLAttributes, Ref } from 'react';

interface AppLinkProps extends Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href' | 'onClick'> {
  href: string;
  ref?: Ref<HTMLAnchorElement>;
  /** Handles a plain click inside the app. New tab, new window, and download clicks stay with the browser. */
  onNavigate: () => void;
}

export function AppLink({ href, onNavigate, ...props }: AppLinkProps) {
  return (
    <a
      {...props}
      href={href}
      onClick={(event) => {
        if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        onNavigate();
      }}
    />
  );
}
