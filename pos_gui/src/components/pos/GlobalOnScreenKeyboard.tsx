import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { settingsApi } from "@/api/settings";
import { OnScreenKeyboard } from "./OnScreenKeyboard";

const TEXT_INPUT_TYPES = new Set(["text", "search", "tel", "email", "password", "number", "url"]);

type ManagedField = HTMLInputElement | HTMLTextAreaElement;

function isManagedField(el: EventTarget | null): el is ManagedField {
  if (!(el instanceof HTMLElement)) return false;
  // Fields that already have their own dedicated on-screen-keyboard wiring
  // (e.g. the shop/table search box) opt out, so they don't get a second,
  // competing keyboard stacked underneath this global one.
  if (el.hasAttribute("data-osk-managed")) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const type = (el.getAttribute("type") || "text").toLowerCase();
    return TEXT_INPUT_TYPES.has(type) && !el.readOnly && !el.disabled;
  }
  return false;
}

function setNativeValue(el: ManagedField, value: string) {
  const prototype = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(el, value);
  // React tracks the native setter to tell a "real" change from a
  // programmatic one - dispatching this makes the field's own onChange
  // fire exactly as if the user had typed it.
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function dispatchEnter(el: ManagedField) {
  const opts = { key: "Enter", code: "Enter", bubbles: true, cancelable: true };
  el.dispatchEvent(new KeyboardEvent("keydown", opts));
  el.dispatchEvent(new KeyboardEvent("keyup", opts));
}

// Mounted once near the app root. Tracks whichever text input/textarea
// currently has focus anywhere in the app and shows a touch keyboard for
// it automatically, instead of each screen having to wire one up by hand -
// see OnScreenKeyboard for the key layout itself. Respects the
// Podešavanja on_screen_keyboard setting as the global on/off switch.
export function GlobalOnScreenKeyboard() {
  // Query may 401 before a session exists (e.g. on the login screen,
  // before kioskLogin/a real login has run) - default to showing the
  // keyboard in that case rather than treating "not loaded yet" as "off".
  const { data: settings } = useQuery({
    queryKey: ["settings"],
    queryFn: () => settingsApi.get(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const [activeField, setActiveField] = useState<ManagedField | null>(null);
  // The field's value as of the last keystroke - tracked separately from
  // activeField because this component only re-renders when the focused
  // *element* changes, not on every keystroke. Reading activeField.value
  // directly at render time would stay frozen at whatever it was when focus
  // landed, so each tap would compute onChange(stale value + char) and
  // overwrite the field instead of appending to it.
  const [fieldValue, setFieldValue] = useState("");
  const activeFieldRef = useRef<ManagedField | null>(null);

  useEffect(() => {
    function onFocusIn(e: FocusEvent) {
      const field = isManagedField(e.target) ? e.target : null;
      activeFieldRef.current = field;
      setActiveField(field);
      setFieldValue(field?.value ?? "");
    }
    function onFocusOut(e: FocusEvent) {
      // A tap on a keyboard key never reaches here - its buttons call
      // preventDefault() on mousedown (see OnScreenKeyboard's keepFocus),
      // so the tracked field never actually loses focus from one.
      if (e.target === activeFieldRef.current) {
        activeFieldRef.current = null;
        setActiveField(null);
      }
    }
    function onInput(e: Event) {
      if (e.target === activeFieldRef.current) {
        setFieldValue((e.target as ManagedField).value);
      }
    }
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    document.addEventListener("input", onInput);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
      document.removeEventListener("input", onInput);
    };
  }, []);

  if (settings?.on_screen_keyboard === "off" || !activeField) return null;

  return (
    <div className="fixed inset-x-0 bottom-0 z-[100] p-2 pointer-events-none">
      <div className="mx-auto max-w-2xl pointer-events-auto">
        <OnScreenKeyboard
          value={fieldValue}
          onChange={(v) => setNativeValue(activeField, v)}
          onEnter={() => dispatchEnter(activeField)}
        />
      </div>
    </div>
  );
}
