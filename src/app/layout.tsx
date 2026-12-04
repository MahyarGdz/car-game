import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Pine Circuit',
  description: 'An arcade kart time trial through a woodland circuit.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}
