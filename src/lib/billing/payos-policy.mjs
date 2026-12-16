/**
 * @param {string | null | undefined} role
 */
export function isBillingManager(role) {
  return role === "owner" || role === "admin";
}

/**
 * @param {string} organizationType
 * @param {string} planId
 */
export function isPlanAllowedForOrganization(organizationType, planId) {
  if (!["plus", "pro", "team"].includes(planId)) return false;
  return organizationType === "personal"
    ? planId === "plus" || planId === "pro"
    : organizationType === "team" && planId === "team";
}

/**
 * @param {number} amount
 */
export function isValidVndAmount(amount) {
  return Number.isSafeInteger(amount) && amount > 0;
}

/**
 * @param {string} value
 */
export function isPayOSCheckoutUrl(value) {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      (url.hostname === "payos.vn" || url.hostname.endsWith(".payos.vn"))
    );
  } catch {
    return false;
  }
}

/**
 * @param {{ orderCode: string; amount: number; paymentLinkId: string | null }} order
 * @param {{ orderCode: string; amount: number; paymentLinkId: string }} event
 */
export function isPayOSOrderMatch(order, event) {
  return (
    order.orderCode === event.orderCode &&
    order.amount === event.amount &&
    (!order.paymentLinkId || order.paymentLinkId === event.paymentLinkId)
  );
}

/**
 * Only the signed `data.code` is used; envelope fields are intentionally ignored.
 * @param {string} signedDataCode
 */
export function verifiedPayOSStatus(signedDataCode) {
  return signedDataCode === "00" ? "paid" : "failed";
}
