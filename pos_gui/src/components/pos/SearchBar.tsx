import { Search, X } from "lucide-react";
import { useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  inputRef?: React.RefObject<HTMLInputElement>;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  /** Lets a parent show something (e.g. an on-screen keyboard) while this
   * input has focus, without owning the focus-styling state itself. */
  onFocusChange?: (focused: boolean) => void;
}

export function SearchBar({ value, onChange, inputRef, onKeyDown, onFocusChange }: SearchBarProps) {
  const [focused, setFocused] = useState(false);

  return (
    <motion.div
      className={`relative flex items-center rounded-lg border transition-all duration-200 ${
        focused ? "border-primary glow-primary bg-secondary" : "border-border bg-card"
      }`}
      animate={{ scale: focused ? 1.01 : 1 }}
      transition={{ duration: 0.15 }}
    >
      <Search className="ml-4 h-5 w-5 text-muted-foreground" />
      <input
        ref={inputRef}
        type="text"
        data-osk-managed="true"
        placeholder="Претрага по имену или баркоду..."
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => {
          setFocused(true);
          onFocusChange?.(true);
        }}
        onBlur={() => {
          setFocused(false);
          onFocusChange?.(false);
        }}
        onKeyDown={onKeyDown}
        className="touch-target w-full bg-transparent px-3 py-3 text-foreground placeholder:text-muted-foreground focus:outline-none font-display text-base"
      />
      <AnimatePresence>
        {value && (
          <motion.button
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onChange("")}
            className="mr-3 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
          >
            <X className="h-4 w-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
