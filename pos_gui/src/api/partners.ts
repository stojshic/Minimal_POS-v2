import api from "./api";

export type PartnerKind = "customers" | "suppliers" | "all";

export interface PartnerBalance {
  customer_id: number | null;
  supplier_id: number | null;
  name: string;
  pib: string;
  duguje: number;
  potrazuje: number;
  saldo: number;
}

export interface PartnerBalances {
  /** Largest debt first. */
  rows: PartnerBalance[];
  total_duguje: number;
  total_potrazuje: number;
  total_saldo: number;
}

const params = (kind: PartnerKind, includeLoyalty: boolean) => ({
  kind,
  ...(includeLoyalty ? { include_loyalty: true } : {}),
});

export const partnersApi = {
  getBalances: (kind: PartnerKind, includeLoyalty: boolean): Promise<PartnerBalances> =>
    api.get("/partner-balances", { params: params(kind, includeLoyalty) }).then((r) => r.data),

  getBalancesPdfBlob: (kind: PartnerKind, includeLoyalty: boolean): Promise<Blob> =>
    api
      .get("/partner-balances/pdf", { params: params(kind, includeLoyalty), responseType: "blob" })
      .then((r) => r.data),
};
