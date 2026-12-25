import type { ReactNode } from 'react';
import { Link, NavLink } from 'react-router';

import { POLYCHAT_CONTACT_PARTS } from 'utils';
import Wordmark from '@/components/Wordmark';

/** When the privacy and terms pages last changed. Update it with their text. */
const LAST_UPDATED = 'December 26, 2026';

const linkClass =
  'rounded-sm text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export const ExternalLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={linkClass}>
    {children}
    <span className="sr-only"> (opens in a new tab)</span>
  </a>
);

export const PageLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className={linkClass}>
    {children}
  </Link>
);

export const BackupLink = () => (
  <PageLink to="/?settings=backup">Back up everything in Settings</PageLink>
);

export const LegalSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="break-after-avoid text-lg font-semibold tracking-tight text-foreground">
      {title}
    </h2>
    {children}
  </section>
);

export const LegalList = ({ children }: { children: ReactNode }) => (
  <ul className="flex list-disc flex-col gap-2 pl-5">{children}</ul>
);

export const ContactSection = () => {
  const address = POLYCHAT_CONTACT_PARTS.join('@');
  return (
    <LegalSection title="Contact">
      <p>
        Questions or requests? Write to{' '}
        <a href={`mailto:${address}`} className={linkClass}>
          {address}
        </a>
        .
      </p>
    </LegalSection>
  );
};

interface LegalPageProps {
  title: string;
  intro: ReactNode;
  children: ReactNode;
}

const FOOTER_LINKS = [
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
  { to: '/', label: 'Open PolyChat' },
];

/** A plain page to read, without the app around it. */
const LegalPage = ({ title, intro, children }: LegalPageProps) => (
  <div className="reading-page mx-auto flex min-h-dvh w-full max-w-2xl flex-col pt-[env(safe-area-inset-top,0px)] pr-[max(1rem,env(safe-area-inset-right,0px))] pb-[env(safe-area-inset-bottom,0px)] pl-[max(1rem,env(safe-area-inset-left,0px))] select-text sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] print:max-w-none print:**:text-black">
    <header className="py-4 sm:py-6">
      <Link
        to="/"
        className="inline-flex min-h-11 items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <Wordmark />
      </Link>
    </header>
    <main className="flex flex-1 flex-col gap-8 pt-2 pb-12 text-base leading-7 wrap-anywhere text-foreground/90">
      <div className="flex flex-col gap-3">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground">Last updated {LAST_UPDATED}</p>
        <p>{intro}</p>
      </div>
      {children}
    </main>
    <footer className="border-t border-border py-4 print:hidden">
      <nav aria-label="Footer" className="-mx-3 flex flex-wrap text-sm text-muted-foreground">
        {FOOTER_LINKS.map(({ to, label }) => (
          <NavLink
            key={to}
            to={to}
            className="flex h-11 items-center rounded-md px-3 outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:text-foreground">
            {label}
          </NavLink>
        ))}
      </nav>
    </footer>
  </div>
);

export default LegalPage;
