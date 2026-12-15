import { Customer } from "@/api/customers";

export function customerDisplayName(c: Customer): string {
  return c.company_name || c.name;
}

export function customerTaxId(c: Customer): { label: "ПИБ" | "ЈМБГ"; value: string } {
  return c.is_company
    ? { label: "ПИБ", value: c.pib || "" }
    : { label: "ЈМБГ", value: c.jmbg || "" };
}

export function isBudgetUser(c: Customer): boolean {
  return !!c.is_company && !!c.is_budget_user;
}

export function isLoyaltyBuyer(c: Customer): boolean {
  return !!c.is_loyalty_buyer;
}

export type SelectedBuyer =
  | { kind: "customer"; customer: Customer }
  | { kind: "one_time"; pib: string };
