import { KitchenLogRow } from "@/api/reports";

export interface KitchenLine {
  row: KitchenLogRow;
  storno: boolean;
}

export interface KitchenTicket {
  key: string;
  /** Items in printed order, each followed by its stornos. Never empty. */
  lines: KitchenLine[];
}

interface OrderedItem {
  row: KitchenLogRow;
  remaining: number;
  stornos: KitchenLogRow[];
}

const byId = (a: KitchenLogRow, b: KitchenLogRow) => a.id - b.id;

/** One ticket per kitchen order, newest first, with every storno placed
 * right after the item it voids.
 *
 * Rows of one order are logged together, so they share the exact time,
 * table and cashier. A storno isn't linked to its order in the log: it goes
 * to the latest earlier order of that item on that table that isn't fully
 * voided yet. If there is none (ordered before the selected period), it
 * stands as a ticket of its own. */
export function groupKitchenTickets(orders: KitchenLogRow[], stornos: KitchenLogRow[]): KitchenTicket[] {
  const items: OrderedItem[] = [...orders].sort(byId).map((row) => ({ row, remaining: row.quantity, stornos: [] }));
  const unmatched: KitchenLogRow[] = [];

  for (const storno of [...stornos].sort(byId)) {
    const candidates = items
      .filter(({ row }) => row.id < storno.id && row.table_name === storno.table_name && row.item === storno.item)
      .reverse();
    const target = candidates.find((c) => c.remaining > 0) ?? candidates[0];
    if (!target) {
      unmatched.push(storno);
      continue;
    }
    target.stornos.push(storno);
    target.remaining -= storno.quantity;
  }

  const tickets = new Map<string, KitchenTicket>();
  for (const { row, stornos: voided } of items) {
    const key = [row.created_at, row.table_name, row.user_name].join("|");
    const lines = [{ row, storno: false }, ...voided.map((v) => ({ row: v, storno: true }))];
    tickets.set(key, { key, lines: [...(tickets.get(key)?.lines ?? []), ...lines] });
  }
  const standalone = unmatched.map((row) => ({ key: `storno-${row.id}`, lines: [{ row, storno: true }] }));
  return [...tickets.values(), ...standalone].sort((a, b) => b.lines[0].row.id - a.lines[0].row.id);
}
