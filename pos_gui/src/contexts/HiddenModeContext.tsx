import { createContext, useContext, useEffect, useState, ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import { useFeatures } from "@/hooks/useFeatures";
import { useShortcuts } from "@/hooks/useShortcuts";

interface HiddenModeContextValue {
  /** Global keyboard switch (Ctrl+F12 by default - see ShortcutBindings'
   * reveal_hidden_mode, configurable in Settings). A single app-wide
   * listener toggles this; any screen with a hidden admin-only menu/section
   * just reads it to decide whether to show that menu - screens with
   * nothing hidden simply ignore it. Never shown, hinted at, or documented
   * anywhere in the UI for a store whose license lacks the hidden_mode
   * add-on - for one that has it, only the rebind control in Settings names
   * it, same as any other shortcut.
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
  const { token } = useAuth();
  // This provider is mounted above the Router, so it's also active on
  // /login with no session at all - these must never fire unauthenticated
  // requests there (including right as a logout is clearing the token).
  const { features } = useFeatures({ enabled: !!token });
  const { matches } = useShortcuts({ enabled: !!token });

  useEffect(() => {
    // Without the hidden_mode add-on, this listener must not even attach -
    // not just ignore the key - so there's nothing to ever accidentally
    // trigger on an unlicensed install.
    if (!features.hidden_mode) return;
    const handler = (e: KeyboardEvent) => {
      if (matches(e, "reveal_hidden_mode")) {
        e.preventDefault();
        setRevealed((r) => !r);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [features.hidden_mode, matches]);

  // Changing screens always re-hides.
  useEffect(() => {
    setRevealed(false);
  }, [location.pathname]);

  // A license downgrade mid-session must also immediately hide anything
  // already revealed, not just stop further toggles.
  useEffect(() => {
    if (!features.hidden_mode) setRevealed(false);
  }, [features.hidden_mode]);

  return (
    <HiddenModeContext.Provider value={{ revealed: features.hidden_mode && revealed, hide: () => setRevealed(false) }}>
      {children}
    </HiddenModeContext.Provider>
  );
}

export function useHiddenMode() {
  return useContext(HiddenModeContext);
}
