import { useEffect, useRef, useState } from "react";

interface GridCapacity {
  columns: number;
  rows: number;
  capacity: number;
}

/**
 * Measures a grid container and estimates how many `itemWidth x itemHeight`
 * cards fit inside it without scrolling, so a "fill the screen" grid (e.g. a
 * quick-pick/top-sellers panel) scales with resolution instead of showing a
 * fixed item count - a few on a small screen, many more on a 4K one.
 */
export function useGridCapacity(
  itemWidth = 150,
  itemHeight = 160,
  minColumns = 3,
  minRows = 4
) {
  const ref = useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = useState<GridCapacity>({
    columns: minColumns,
    rows: minRows,
    capacity: minColumns * minRows,
  });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const update = () => {
      const { width, height } = el.getBoundingClientRect();
      const columns = Math.max(minColumns, Math.floor(width / itemWidth));
      const rows = Math.max(minRows, Math.floor(height / itemHeight));
      setCapacity({ columns, rows, capacity: columns * rows });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [itemWidth, itemHeight, minColumns, minRows]);

  return { ref, ...capacity };
}
