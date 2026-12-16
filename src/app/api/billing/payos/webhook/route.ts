import type { Webhook, WebhookData } from "@payos/node";
import { NextResponse } from "next/server";
import { getBillingAdminClient, getPayOSClient } from "@/lib/billing/payos";
import {
  isPayOSOrderMatch,
  isValidVndAmount,
  verifiedPayOSStatus,
} from "@/lib/billing/payos-policy.mjs";

function isWebhookPayload(value: unknown): value is Webhook {
  if (typeof value !== "object" || value === null) return false;
  const payload = value as Record<string, unknown>;
  const data = payload.data;
  if (typeof data !== "object" || data === null) return false;

  const webhookData = data as Record<string, unknown>;
  return (
    typeof payload.code === "string" &&
    typeof payload.desc === "string" &&
    typeof payload.success === "boolean" &&
    typeof payload.signature === "string" &&
    Number.isSafeInteger(webhookData.orderCode) &&
    Number(webhookData.orderCode) > 0 &&
    Number.isSafeInteger(webhookData.amount) &&
    Number(webhookData.amount) > 0 &&
    webhookData.currency === "VND" &&
    typeof webhookData.paymentLinkId === "string" &&
    webhookData.paymentLinkId.length > 0 &&
    typeof webhookData.reference === "string" &&
    typeof webhookData.code === "string"
  );
}

export async function POST(request: Request) {
  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  if (!isWebhookPayload(payload)) {
    return NextResponse.json({ error: "Invalid webhook payload." }, { status: 400 });
  }

  if (
    !process.env.PAYOS_CLIENT_ID ||
    !process.env.PAYOS_API_KEY ||
    !process.env.PAYOS_CHECKSUM_KEY
  ) {
    return NextResponse.json({ error: "PayOS webhook verification is not configured." }, { status: 503 });
  }

  let verifiedData: WebhookData;
  try {
    const payos = getPayOSClient();
    verifiedData = await payos.webhooks.verify(payload);
  } catch {
    return NextResponse.json({ error: "Webhook verification failed." }, { status: 401 });
  }

  let admin: ReturnType<typeof getBillingAdminClient>;
  try {
    admin = getBillingAdminClient();
  } catch {
    return NextResponse.json({ error: "Webhook processing is not configured." }, { status: 503 });
  }

  const orderCode = String(verifiedData.orderCode);
  const amount = verifiedData.amount;
  if (!isValidVndAmount(amount)) {
    return NextResponse.json({ error: "Invalid transaction amount." }, { status: 400 });
  }

  const { data: order, error: orderError } = await admin
    .from("payos_orders")
    .select("order_code, amount_vnd, payment_link_id, status")
    .eq("order_code", orderCode)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json({ error: "Unable to verify payment order." }, { status: 500 });
  }
  if (!order) {
    return NextResponse.json({ error: "Payment order not found." }, { status: 404 });
  }
  if (
    !isPayOSOrderMatch(
      {
        orderCode: order.order_code,
        amount: Number(order.amount_vnd),
        paymentLinkId: order.payment_link_id,
      },
      {
        orderCode,
        amount,
        paymentLinkId: verifiedData.paymentLinkId,
      },
    )
  ) {
    return NextResponse.json({ error: "Payment details do not match the order." }, { status: 400 });
  }

  const transactionStatus = verifiedPayOSStatus(verifiedData.code);
  const eventKey = [
    verifiedData.paymentLinkId,
    verifiedData.reference || verifiedData.transactionDateTime || verifiedData.code,
  ].join(":");

  const { data: result, error: processError } = await admin.rpc(
    "process_payos_webhook",
    {
      p_order_code: orderCode,
      p_amount_vnd: amount,
      p_transaction_status: transactionStatus,
      p_payment_link_id: verifiedData.paymentLinkId,
      p_reference: verifiedData.reference,
      p_event_key: eventKey,
    },
  );

  if (processError) {
    return NextResponse.json({ error: "Payment event could not be processed." }, { status: 500 });
  }

  return NextResponse.json({ received: true, result });
}
