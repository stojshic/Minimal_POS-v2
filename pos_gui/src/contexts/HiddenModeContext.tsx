import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useLocation } from "react-router-dom";

interface HiddenModeContextValue {
  /** Global Ctrl+F12 switch. A single app-wide listener toggles this; any
   * screen with a hidden admin-only menu/section just reads it to decide
   * whether to show that menu - screens with nothing hidden simply ignore
   * it. Never shown, hinted at, or documented anywhere in the UI.
   * A reveal is scoped to the current screen/action only: it auto-hides on
   * navigation, and a screen calls `hide()` itself once its hidden action
   * completes (e.g. after settling a table). It never lingers in the
   * background waiting to be noticed. */
  revealed: boolean;
  hide: () => void;
}

const HiddenModeContext = createContext<HiddenModeContextValue>({ revealed: false, hide: () => {} });

export function HiddenModeProvider({ children }: { children: ReactNode }) {
  const [revealed, setRevealed] = useState(false);
  const location = useLocation();

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.key === "F12") {
        e.preventDefault();
        setRevealed((r) => !r);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Changing screens always re-hides.
  useEffect(() => {
    setRevealed(false);
  }, [location.pathname]);

  return (
    <HiddenModeContext.Provider value={{ revealed, hide: () => setRevealed(false) }}>
      {children}
    </HiddenModeContext.Provider>
  );
}

export function useHiddenMode() {
  return useContext(HiddenModeContext);
}
