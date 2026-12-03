import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { setPrivacyMask } from '../money';

const KEY = 'ledger.privacy';

interface PrivacyCtx {
  /** True while amounts are hidden (#390). Persisted per device. */
  hidden: boolean;
  toggle: () => void;
}
const Ctx = createContext<PrivacyCtx>({ hidden: false, toggle: () => undefined });

/** Privacy mode (#390): hides every amount behind a mask. Per device, never sent to the server. */
export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState(() => localStorage.getItem(KEY) === '1');
  useEffect(() => {
    setPrivacyMask(hidden);
    localStorage.setItem(KEY, hidden ? '1' : '0');
  }, [hidden]);
  return (
    <Ctx.Provider value={{ hidden, toggle: () => setHidden((h) => !h) }}>
      {children}
    </Ctx.Provider>
  );
}

export const usePrivacy = () => useContext(Ctx);
