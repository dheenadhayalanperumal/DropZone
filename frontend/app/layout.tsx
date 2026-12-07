import './globals.css';
import type { Metadata, Viewport } from 'next';
import { Sora, Plus_Jakarta_Sans, Urbanist } from 'next/font/google';

// Customer experience faces (ported from Spin-to-Win).
const display = Sora({
  subsets: ['latin'],
  weight: ['600', '700', '800'],
  variable: '--font-display',
  display: 'swap',
});
const body = Plus_Jakarta_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
});
// Admin-only face (Luma-style admin).
const admin = Urbanist({
  subsets: ['latin'],
  weight: ['300', '400', '500', '600', '700'],
  variable: '--font-admin',
  display: 'swap',
});

export const metadata: Metadata = {
  // Placeholder only — app/page.jsx swaps in the admin's brand name once config loads.
  title: 'DropZone — A new box drops every day',
  description: 'Open a box every day and win instant rewards.',
};

export const viewport: Viewport = {
  themeColor: '#07080c',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${admin.variable}`}>
      <body>{children}</body>
    </html>
  );
}
