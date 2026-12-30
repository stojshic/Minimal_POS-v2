/** "Show more" under a list loaded in parts (see usePagedCount). */
export function ShowMoreButton({ hidden, onClick }: { hidden: number; onClick: () => void }) {
  if (hidden <= 0) return null;
  return (
    <button
      onClick={onClick}
      className="my-3 w-full rounded-lg border border-border py-2.5 text-sm font-medium text-muted-foreground hover:bg-muted transition-colors touch-target"
    >
      Прикажи још ({hidden.toLocaleString("sr-RS")})
    </button>
  );
}
