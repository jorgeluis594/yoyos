/** What `POST /api/quotations` answers the seller for Miraflores, with one home rate per `[id, price]`. */
export const quotationBody = (...rates: readonly (readonly [string, number])[]) => ({
  id: "00000000-0000-4000-8000-0000000000f9", createdAt: "2026-10-07T00:00:00Z",
  destination: { country: "PE", districtCode: "150122", address: null, instructions: null },
  rates: rates.map(([id, amount]) => ({ id, method: "home", optionId: id, name: "Standard", zoneName: "Lima", price: { amount, currency: "PEN" }, deliveryPayment: "prepaid", extraFee: null })),
});
