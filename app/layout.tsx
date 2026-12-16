import type { Metadata, Viewport } from 'next';
import { API_ORIGIN } from '@/lib/env';
import { GOOGLE_FONTS_HREF } from '@/lib/designs';
import { AuthProvider } from '@/components/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import './globals.css';
import './cv.css';

export const metadata: Metadata = {
  title: { default: 'CV Engine — ATS-friendly CVs, cover letters & LinkedIn makeovers', template: '%s · CV Engine' },
  description:
    'Build ATS-friendly CVs in 468 professional designs, Europass and Canadian formats, cover letters, motivation letters, statements of purpose and LinkedIn makeover images — organised in projects, with an ATS checker and grammar checker built in.',
  applicationName: 'CV Engine',
};

export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#2349D3' };

/**
 * Security headers, as meta tags.
 *
 * GitHub Pages serves static files and cannot send headers, so the two that
 * work from a meta tag are set here.
 *
 * The referrer policy is the important one: a questionnaire link carries its
 * secret in the query string, and this page loads fonts from another origin.
 * Browsers default to strict-origin-when-cross-origin, which already keeps the
 * path out of the Referer header, but a default is not a guarantee — this says
 * it outright, and never sends a path anywhere but our own pages.
 *
 * The policy below is what the app actually needs and nothing more, so an
 * injected script would have nowhere to send what it stole. 'unsafe-inline'
 * for scripts is unavoidable: a static export hydrates from inline script
 * tags and cannot use a nonce.
 */
const CONNECT = [
  "'self'",
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/^https:/, 'wss:'),
  // Whatever the app will actually fetch — see lib/env.ts. Reading the
  // environment variable here instead once left the deployed API out of the
  // policy, and the browser refused every call to it.
  API_ORIGIN,
  'https://api.web3forms.com',
]
  .filter(Boolean)
  .join(' ');

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  `connect-src ${CONNECT}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
].join('; ');

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <head>
        <meta httpEquiv="Content-Security-Policy" content={CSP} />
        <meta name="referrer" content="strict-origin-when-cross-origin" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link rel="stylesheet" href={`${GOOGLE_FONTS_HREF}`} />
      </head>
      <body>
        <AuthProvider>
          <ToastProvider>{children}</ToastProvider>
        </AuthProvider>
      </body>
    </html>
  );
}
