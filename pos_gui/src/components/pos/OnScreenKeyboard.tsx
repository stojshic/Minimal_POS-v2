import { Delete, CornerDownLeft } from "lucide-react";

interface OnScreenKeyboardProps {
  value: string;
  onChange: (value: string) => void;
  onEnter: () => void;
}

const ROWS = ["1234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm"];

// Cross-script search folding (see pos_db_layer.py's fold_sr) already makes
// a plain Latin letter match ć/č, ž, đ, š and their Cyrillic equivalents,
// so this keyboard only needs the plain Latin rows above - no diacritic or
// Cyrillic keys to fit in.
export function OnScreenKeyboard({ value, onChange, onEnter }: OnScreenKeyboardProps) {
  // Keeps focus on the real search input instead of the tapped button, so
  // the input's caret/selection never moves and nothing blurs mid-tap.
  function keepFocus(e: React.MouseEvent) {
    e.preventDefault();
  }

  function keyClass(extra = "") {
    return `touch-target flex items-center justify-center rounded-md border border-border bg-card text-sm font-medium text-foreground hover:bg-muted active:bg-muted transition-colors ${extra}`;
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-secondary/50 p-2">
      {ROWS.map((row, i) => (
        <div key={i} className="flex gap-1.5">
          {row.split("").map((char) => (
            <button
              key={char}
              type="button"
              onMouseDown={keepFocus}
              onClick={() => onChange(value + char)}
              className={keyClass("flex-1 h-10 uppercase")}
            >
              {char}
            </button>
          ))}
          {i === ROWS.length - 1 && (
            <button
              type="button"
              onMouseDown={keepFocus}
              onClick={() => onChange(value.slice(0, -1))}
              aria-label="Backspace"
              className={keyClass("flex-[2] h-10")}
            >
              <Delete className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
      <div className="flex gap-1.5">
        <button
          type="button"
          onMouseDown={keepFocus}
          onClick={() => onChange(value + " ")}
          className={keyClass("flex-[4] h-10")}
        >
          Размак
        </button>
        <button
          type="button"
          onMouseDown={keepFocus}
          onClick={onEnter}
          aria-label="Enter"
          className={keyClass("flex-[2] h-10 bg-primary text-primary-foreground hover:bg-primary/90")}
        >
          <CornerDownLeft className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
