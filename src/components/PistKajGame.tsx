'use client';

import { useEffect, useRef } from 'react';

export function PistKajGame() {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    let cleanup: (() => void) | undefined;
    let cancelled = false;
    void import('@/main').then(({ startPistKajGame }) => {
      if (cancelled || !hostRef.current) return;
      cleanup = startPistKajGame(hostRef.current);
    });
    return () => { cancelled = true; cleanup?.(); };
  }, []);

  return <div ref={hostRef} />;
}
