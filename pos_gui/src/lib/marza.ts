/** Маржа in Пријем: a percentage of the purchase value, before VAT. The
 * purchase side is without VAT and the selling side includes it, so
 * 100 at 20% -> 120, + 20% VAT -> 144. In dinars it is the printed
 * Kalkulacija's "Razlika u ceni" (pdf_kalkulacija.py). VAT rate in percent. */
export function prodajnaVrednostFromMarza(nabavnaVrednost: number, marza: number, vatRate: number): number {
  return (nabavnaVrednost * (100 + marza) * (100 + vatRate)) / 10000;
}

/** 0 when there is no purchase value yet - a percentage of nothing. */
export function marzaFromProdajnaVrednost(prodajnaVrednost: number, nabavnaVrednost: number, vatRate: number): number {
  if (!nabavnaVrednost) return 0;
  const withoutVat = (prodajnaVrednost * 100) / (100 + vatRate);
  return ((withoutVat - nabavnaVrednost) / nabavnaVrednost) * 100;
}
