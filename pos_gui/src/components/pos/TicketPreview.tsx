interface TicketPreviewProps {
  text: string;
  /** Whether the printer enlarges it - see ThermalPrinter._enlarge, which this mirrors. */
  large?: boolean;
}

const isRule = (line: string | undefined, chars = /^[=-]+$/) => line !== undefined && chars.test(line);
const DOUBLE_RULE = /^=+$/;

/** A ticket on screen the way it comes out of the printer. */
export function TicketPreview({ text, large = false }: TicketPreviewProps) {
  const className = "flex-1 overflow-auto p-4 text-xs font-mono text-foreground";
  if (!large) return <pre className={`${className} whitespace-pre-wrap`}>{text}</pre>;

  const lines = text.split("\n");
  const columns = Math.max(...lines.map((line) => line.length));
  const isTitle = (i: number) =>
    !!lines[i]?.trim() && !isRule(lines[i]) && isRule(lines[i - 1], DOUBLE_RULE) && isRule(lines[i + 1], DOUBLE_RULE);

  return (
    <pre className={className}>
      {lines.map((line, i) => {
        if (isTitle(i + 1)) return null; // the printer leaves out the rule above the title
        if (!line.trim() || isRule(line)) return <div key={i}>{line || " "}</div>;
        const wide = isTitle(i) && line.trim().length <= columns / 2;
        return (
          <div key={i} style={{ height: "2.7em", width: `${columns}ch`, textAlign: wide ? "center" : undefined }}>
            <span
              data-size={wide ? "title" : "large"}
              className="inline-block font-bold"
              style={{ transform: wide ? "scale(2)" : "scaleY(2)", transformOrigin: wide ? "top center" : "top left" }}
            >
              {wide ? line.trim() : line}
            </span>
          </div>
        );
      })}
    </pre>
  );
}
