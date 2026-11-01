import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'پیست کاج',
  description: 'A woodland tabletop arcade racing game with a slalom challenge, made with Next.js and Three.js.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
