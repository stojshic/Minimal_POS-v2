import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TicketPreview } from "@/components/pos/TicketPreview";

const rule = "=".repeat(32);
const ticket = [rule, "            KUHINJA", rule, "", "2x Burger", "-".repeat(32), "       Ukupno stavki: 1", rule].join("\n");
const sizes = (root: HTMLElement) =>
  [...root.querySelectorAll("[data-size]")].map((e) => [e.getAttribute("data-size"), e.textContent?.trim()]);

describe("ticket preview", () => {
  it("shows the title and text enlarged, without the rule above the title", () => {
    const { container } = render(<TicketPreview text={ticket} large />);
    expect(sizes(container)).toEqual([["title", "KUHINJA"], ["large", "2x Burger"], ["large", "Ukupno stavki: 1"]]);
    expect(container.textContent?.split(rule).length).toBe(3); // two of the three rules left
  });

  it("finds the title of each ticket when a storno shows two", () => {
    const { container } = render(<TicketPreview text={`${ticket}\n\n${ticket}`} large />);
    expect(sizes(container).filter(([size]) => size === "title")).toHaveLength(2);
  });

  it("leaves a ticket for the fiscal device as it is", () => {
    const { container } = render(<TicketPreview text={ticket} />);
    expect(container.textContent).toBe(ticket);
  });
});
