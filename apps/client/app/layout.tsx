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
          <Toaster richColors />
          <ScrollRestoration />
          <Scripts />
        </ThemeProvider>
      </body>
    </html>
  );
};

export default Layout;
