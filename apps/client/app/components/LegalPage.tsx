import { type ReactNode, useEffect, useRef } from 'react';
import { Link } from 'react-router';

import { POLYCHAT_CONTACT_PARTS } from 'utils';
import { InlineButton } from '@/components/AppSidebar/UserSettings/BackupShared';
import useCompareWorkspace from '@/hooks/useCompareWorkspace';
import { useSettingsPanel } from '@/hooks/useUrlPanel';

/** When the privacy and terms pages last changed. Update it with their text. */
const LAST_UPDATED = 'December 25, 2026';

const linkClass =
  'rounded-sm text-primary underline underline-offset-4 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none';

export const ExternalLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={linkClass}>
    {children}
  </a>
);

export const PageLink = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className={linkClass}>
    {children}
  </Link>
);

export const BackupButton = () => {
  const { openSettings } = useSettingsPanel();
  return (
    <InlineButton onClick={() => openSettings('backup')}>
      Back up everything in Settings
    </InlineButton>
  );
};

export const LegalSection = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="flex flex-col gap-3">
    <h2 className="text-lg font-semibold tracking-tight text-foreground">{title}</h2>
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

const LegalPage = ({ title, intro, children }: LegalPageProps) => {
  // Opened directly, the sidebar and Settings still need the person's chats and settings.
  useCompareWorkspace();
  // This box scrolls, not the page, so Page Down does nothing until it has focus.
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => scrollRef.current?.focus({ preventScroll: true }), []);

  return (
    <div ref={scrollRef} tabIndex={-1} className="h-full min-h-0 overflow-y-auto outline-none">
      <article className="mx-auto flex w-full max-w-2xl flex-col gap-8 px-4 pt-6 pb-[calc(4rem+env(safe-area-inset-bottom,0px))] text-sm leading-6 wrap-anywhere text-foreground/90 sm:px-6 sm:pt-10 sm:text-base sm:leading-7">
        <header className="flex flex-col gap-3">
          <h1 className="text-2xl leading-tight font-semibold tracking-tight text-foreground sm:text-3xl">
            {title}
          </h1>
          <p className="text-sm text-muted-foreground">Last updated {LAST_UPDATED}</p>
          <p>{intro}</p>
        </header>
        {children}
      </article>
    </div>
  );
};

export default LegalPage;
