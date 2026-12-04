import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pine Circuit',
  description: 'Race a friend or chase your best lap on two arcade kart circuits.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
