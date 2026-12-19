/** Strips a leading "Sto"/"Сто" word (either script, any case) from a
 * table's own name, so a page that prefixes its own "Сто"/"Sto" label
 * doesn't double up when the table was itself named e.g. "Sto 16". */
export function tableDisplayNumber(tableName: string): string {
  const trimmed = tableName.trim();
  const lowered = trimmed.toLowerCase();
  for (const prefix of ["sto", "сто"]) {
    if (lowered.startsWith(prefix)) {
      const rest = trimmed.slice(prefix.length).trim();
      return rest || trimmed;
    }
  }
  return trimmed;
}
