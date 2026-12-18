import { useQuery } from "@tanstack/react-query";
import { settingsApi, ShortcutBindings, DEFAULT_SHORTCUTS } from "@/api/settings";

export function useShortcuts() {
  const { data } = useQuery({
    queryKey: ["shortcuts"],
    queryFn: () => settingsApi.getShortcuts(),
    staleTime: 5 * 60_000,
  });
  const bindings = data ?? DEFAULT_SHORTCUTS;

  function matches(e: KeyboardEvent | React.KeyboardEvent, action: keyof ShortcutBindings): boolean {
    return e.code === bindings[action];
  }

  return { bindings, matches };
}
