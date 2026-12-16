import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PayOS } from "@payos/node";
import {
  isBillingManager,
  isPayOSOrderMatch,
  isPlanAllowedForOrganization,
  isValidVndAmount,
  verifiedPayOSStatus,
} from "../src/lib/billing/payos-policy.mjs";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root), "utf8");

const webhookData = {
  orderCode: 1234567890123,
  amount: 79000,
  description: "CPLPLUS",
  accountNumber: "12345678",
  reference: "PAYOS-TEST-REFERENCE",
  transactionDateTime: "2026-11-28 15:00:00",
  currency: "VND",
  paymentLinkId: "payos-test-link",
  code: "00",
  desc: "Thành công",
};

async function signedWebhook(data = webhookData) {
  const payos = new PayOS({
    clientId: "test-client",
    apiKey: "test-api",
    checksumKey: "test-checksum",
    logLevel: "off",
  });
  const signature = await payos.crypto.createSignatureFromObj(data, "test-checksum");
  return { payos, webhook: { code: "00", desc: "success", success: true, data, signature } };
}

test("unauthenticated requests are rejected before checkout order creation", async () => {
  const source = await read("src/app/api/billing/orders/route.ts");
  const authGuard = source.indexOf("if (authError || !user)");
  const insert = source.indexOf(".insert({");
  assert.notEqual(authGuard, -1);
  assert.ok(insert > authGuard);
  assert.match(source, /status: 401/);
});

test("only organization owners and admins can manage billing", () => {
  assert.equal(isBillingManager("owner"), true);
  assert.equal(isBillingManager("admin"), true);
  assert.equal(isBillingManager("member"), false);
  assert.equal(isBillingManager(undefined), false);
});

test("checkout ignores client-provided amounts", async () => {
  const source = await read("src/app/api/billing/orders/route.ts");
  assert.doesNotMatch(source, /body\.amount/);
  assert.match(source, /price_vnd/);
  assert.match(source, /amount_vnd: amount/);
});

test("order price comes from the plan catalog", async () => {
  const source = await read("src/app/api/billing/orders/route.ts");
  assert.match(source, /\.from\("plan_catalog"\)/);
  assert.match(source, /const amount = Number\(plan\.price_vnd\)/);
  assert.equal(isValidVndAmount(79000), true);
  assert.equal(isValidVndAmount(0), false);
});

test("unknown plans cannot create checkout links", async () => {
  const source = await read("src/app/api/billing/orders/route.ts");
  assert.match(source, /if \(planError \|\| !plan\)/);
  assert.match(source, /Plan not found/);
  assert.equal(isPlanAllowedForOrganization("personal", "unknown"), false);
});

test("PayOS SDK verifies signed webhook data and rejects a bad signature", async () => {
  const { payos, webhook } = await signedWebhook();
  const verified = await payos.webhooks.verify(webhook);
  assert.equal(verified.orderCode, webhookData.orderCode);

  await assert.rejects(
    payos.webhooks.verify({ ...webhook, signature: "invalid-signature" }),
  );
});

test("webhook amount and payment-link data must match the order", () => {
  const order = {
    orderCode: String(webhookData.orderCode),
    amount: webhookData.amount,
    paymentLinkId: webhookData.paymentLinkId,
  };
  assert.equal(isPayOSOrderMatch(order, { ...webhookData, orderCode: String(webhookData.orderCode) }), true);
  assert.equal(
    isPayOSOrderMatch(order, { ...webhookData, orderCode: String(webhookData.orderCode), amount: 10 }),
    false,
  );
  assert.equal(
    isPayOSOrderMatch(order, { ...webhookData, orderCode: "different-order" }),
    false,
  );
});

test("duplicate events and orders are made idempotent in the database", async () => {
  const sql = await read("supabase/0053_payos_checkout.sql");
  assert.match(sql, /UNIQUE \(order_code, event_key\)/);
  assert.match(sql, /ON CONFLICT \(order_code, event_key\) DO NOTHING/);
  assert.match(sql, /RETURN jsonb_build_object\('result', 'duplicate'\)/);
  assert.match(sql, /idx_payos_orders_org_idempotency/);
});

test("redirect parameters only trigger cancellation; status comes from the API", async () => {
  const resultPage = await read("src/app/dashboard/billing/result/page.tsx");
  const resultClient = await read("src/app/dashboard/billing/result/payment-result-client.tsx");
  const resultApi = await read("src/app/api/billing/orders/[orderCode]/route.ts");
  assert.match(resultPage, /params\.result === "cancelled"/);
  assert.match(resultClient, /\/api\/billing\/orders\/.*\/cancel/);
  assert.match(resultClient, /current\.order\.status !== "pending"/);
  assert.match(resultApi, /\.from\("payos_orders"\)/);
  assert.doesNotMatch(resultClient, /subscriptions"\)\s*\.update/);
});

test("a valid signed webhook activates order and subscription in one RPC", async () => {
  const webhook = await read("src/app/api/billing/payos/webhook/route.ts");
  const sql = await read("supabase/0053_payos_checkout.sql");
  assert.match(webhook, /payos\.webhooks\.verify\(payload\)/);
  assert.match(webhook, /process_payos_webhook/);
  assert.match(sql, /UPDATE public\.payos_orders/);
  assert.match(sql, /UPDATE public\.subscriptions/);
  assert.match(sql, /RAISE EXCEPTION 'Subscription could not be activated'/);
});

test("failed verified PayOS transactions never activate subscriptions", async () => {
  assert.equal(verifiedPayOSStatus("01"), "failed");
  assert.equal(verifiedPayOSStatus("00"), "paid");
  const sql = await read("supabase/0053_payos_checkout.sql");
  assert.match(sql, /IF p_transaction_status = 'failed' THEN[\s\S]*?SET status = 'failed'/);
  assert.match(sql, /IF p_transaction_status = 'failed' THEN[\s\S]*?RETURN jsonb_build_object\('result', 'failed'\);[\s\S]*?END IF;/);
});

test("webhook activates only the organization recorded on that order", async () => {
  const sql = await read("supabase/0053_payos_checkout.sql");
  assert.match(sql, /WHERE order_code = p_order_code\s+FOR UPDATE/);
  assert.match(sql, /WHERE organization_id = v_order\.organization_id/);
  assert.equal(isPlanAllowedForOrganization("personal", "team"), false);
  assert.equal(isPlanAllowedForOrganization("team", "pro"), false);
  assert.equal(isPlanAllowedForOrganization("team", "team"), true);
});
