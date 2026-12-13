import { useState } from "react";
import { format } from "date-fns";
import { sr } from "date-fns/locale";
import { CalendarDays } from "lucide-react";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

interface DatePickerProps {
  /** ISO yyyy-MM-dd, matching the native date input's value format. */
  value: string;
  onChange: (value: string) => void;
  className?: string;
  placeholder?: string;
}

function parseIsoDate(value: string): Date | undefined {
  if (!value) return undefined;
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return undefined;
  return new Date(y, m - 1, d);
}

/** Serbian-formatted (dd.MM.yyyy., Monday-first week) replacement for the
 * native <input type="date">, whose display format/week-start otherwise
 * follows the browser's own locale (typically US) rather than this app's. */
export function DatePicker({ value, onChange, className, placeholder = "Изаберите датум" }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const selected = parseIsoDate(value);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex items-center gap-2 rounded-lg border border-border bg-card px-3 py-2.5 text-sm text-foreground hover:border-primary/50 focus:outline-none focus:border-primary transition-colors touch-target",
            className
          )}
        >
          <CalendarDays className="h-4 w-4 text-muted-foreground shrink-0" />
          {selected ? (
            <span className="font-mono">{format(selected, "dd.MM.yyyy.", { locale: sr })}</span>
          ) : (
            <span className="text-muted-foreground">{placeholder}</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="single"
          selected={selected}
          onSelect={(d) => {
            if (d) onChange(format(d, "yyyy-MM-dd"));
            setOpen(false);
          }}
          locale={sr}
          weekStartsOn={1}
          initialFocus
        />
      </PopoverContent>
    </Popover>
  );
}
