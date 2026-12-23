import { useQuery } from "@tanstack/react-query";
import { settingsApi, ShortcutBindings, DEFAULT_SHORTCUTS } from "@/api/settings";

const MODIFIER_NAMES = ["Ctrl", "Alt", "Shift"] as const;
type ModifierName = (typeof MODIFIER_NAMES)[number];

const MODIFIER_KEYS: Record<ModifierName, (e: KeyboardEvent | React.KeyboardEvent) => boolean> = {
  Ctrl: (e) => e.ctrlKey,
  Alt: (e) => e.altKey,
  Shift: (e) => e.shiftKey,
};

/** Splits a stored binding like "Ctrl+Alt+Slash" into its modifiers and base
 * code ("Slash") - a binding with no modifier prefix (e.g. "F9") parses the
 * same as before this was added. */
function parseBinding(binding: string): { modifiers: ModifierName[]; code: string } {
  const parts = binding.split("+");
  const code = parts[parts.length - 1];
  const modifiers = parts.slice(0, -1).filter((p): p is ModifierName =>
    (MODIFIER_NAMES as readonly string[]).includes(p)
  );
  return { modifiers, code };
}

export function useShortcuts(options?: { enabled?: boolean }) {
  const { data } = useQuery({
    queryKey: ["shortcuts"],
    queryFn: () => settingsApi.getShortcuts(),
    staleTime: 5 * 60_000,
    enabled: options?.enabled ?? true,
  });
  const bindings = { ...DEFAULT_SHORTCUTS, ...(data ?? {}) };

  function matches(e: KeyboardEvent | React.KeyboardEvent, action: keyof ShortcutBindings): boolean {
    const { modifiers, code } = parseBinding(bindings[action]);
    if (e.code !== code) return false;
    // Exact match: every required modifier must be held, and no others -
    // otherwise a plain "Slash" binding would also fire while Ctrl is held
    // for something else, and a "Ctrl+Slash" binding couldn't be told apart
    // from a plain "Slash" one bound to a different action.
    return MODIFIER_NAMES.every((m) =>
      modifiers.includes(m) ? MODIFIER_KEYS[m](e) : !MODIFIER_KEYS[m](e)
    );
  }

  return { bindings, matches };
}
