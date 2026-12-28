import { Links, Meta, Scripts, ScrollRestoration } from 'react-router';

import ThemeProvider, { THEME_COLORS } from '@/components/ThemeProvider';
import { Toaster } from '@/components/ui/sonner';
import { cn } from '@/utils';

const Layout = ({ children }: { children: React.ReactNode }) => {
  return (
    <html lang="en">
      <head>
        {/* Written here, not in route meta: a route's meta replaces its parent's, which would drop
            these on every page that sets its own title. */}
        <meta charSet="utf-8" />
        <meta
          name="viewport"
          content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content"
        />
        <meta
          name="theme-color"
          media="(prefers-color-scheme: light)"
          content={THEME_COLORS.light}
        />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content={THEME_COLORS.dark} />
        <meta name="color-scheme" content="light dark" />
        <Meta />
        <Links />
      </head>
      <body className={cn('font-sans antialiased')}>
        {/* Follows the device until the visitor picks Light or Dark in Settings. */}
        <ThemeProvider attribute="class" defaultTheme="system">
          {children}
          {/* Below the navbar: at the bottom a toast covers the composer just as someone starts
              typing. On wider screens it sits to the right, off the conversation; phones get it
              full width at the top. */}
          <Toaster
            richColors
            position="top-right"
            offset={{
              top: 'calc(4rem + env(safe-area-inset-top, 0px) + var(--usage-height, 0px) + var(--notice-height, 0px))',
              right: '1rem',
            }}
            mobileOffset={{
              top: 'calc(4rem + env(safe-area-inset-top, 0px) + var(--usage-height, 0px) + var(--notice-height, 0px))',
            }}
          />
          <ScrollRestoration />
          <Scripts />
        </ThemeProvider>
      </body>
    </html>
  );
};

export default Layout;
