import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Krikbuzz Live · Real-Time AI Cricket Match Centre',
  description: 'Sub-second live cricket scores, ball-by-ball AI commentary, over predictions, fan chat & Ask the Match.',
  manifest: '/manifest.json',
};

export const viewport: Viewport = {
  themeColor: '#009270',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased selection:bg-emerald-500/30">{children}</body>
    </html>
  );
}
