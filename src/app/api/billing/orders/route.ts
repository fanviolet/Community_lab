import { randomInt } from "node:crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  getApplicationBaseUrl,
  getBillingAdminClient,
  getPayOSClient,
} from "@/lib/billing/payos";
import {
  isBillingManager,
  isPayOSCheckoutUrl,
  isPlanAllowedForOrganization,
  isValidVndAmount,
} from "@/lib/billing/payos-policy.mjs";

type CheckoutRequest = {
  organizationId?: unknown;
  planId?: unknown;
};

export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const body = await request.json().catch(() => null) as CheckoutRequest | null;
  if (
    !body ||
    typeof body.organizationId !== "string" ||
    typeof body.planId !== "string"
  ) {
    return NextResponse.json(
      { error: "Organization and plan are required." },
      { status: 400 },
    );
  }

  const idempotencyKey =
    request.headers.get("Idempotency-Key")?.trim() || crypto.randomUUID();
  if (idempotencyKey.length > 128) {
    return NextResponse.json({ error: "Invalid idempotency key." }, { status: 400 });
  }

  const { data: organization, error: organizationError } = await supabase
    .from("billing_organizations")
    .select("id, type")
    .eq("id", body.organizationId)
    .maybeSingle();

  if (organizationError || !organization) {
    return NextResponse.json({ error: "Organization not found." }, { status: 404 });
  }

  const { data: membership, error: membershipError } = await supabase
    .from("billing_org_members")
    .select("role")
    .eq("organization_id", organization.id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (
    membershipError ||
    !membership ||
    !isBillingManager(membership.role)
  ) {
    return NextResponse.json(
      { error: "Only an organization owner or admin can purchase a plan." },
      { status: 403 },
    );
  }

  const { data: plan, error: planError } = await supabase
    .from("plan_catalog")
    .select("id, display_name, price_vnd, entitlements")
    .eq("id", body.planId)
    .maybeSingle();

  if (planError || !plan) {
    return NextResponse.json({ error: "Plan not found." }, { status: 400 });
  }

  if (!isPlanAllowedForOrganization(organization.type, plan.id)) {
    return NextResponse.json(
      { error: "This plan is not available for the selected organization." },
      { status: 400 },
    );
  }

  const amount = Number(plan.price_vnd);
  if (!isValidVndAmount(amount)) {
    return NextResponse.json({ error: "Plan price is invalid." }, { status: 500 });
  }

  let payos: ReturnType<typeof getPayOSClient>;
  let admin: ReturnType<typeof getBillingAdminClient>;
  let appBaseUrl: URL;
  try {
    payos = getPayOSClient();
    admin = getBillingAdminClient();
    appBaseUrl = getApplicationBaseUrl();
  } catch {
    return NextResponse.json(
      { error: "Checkout is not configured on the server." },
      { status: 503 },
    );
  }

  const { data: existingOrder, error: existingOrderError } = await admin
    .from("payos_orders")
    .select("order_code, plan_id, status, checkout_url, created_by")
    .eq("organization_id", organization.id)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();

  if (existingOrderError) {
    return NextResponse.json({ error: "Unable to check existing order." }, { status: 500 });
  }

  if (existingOrder) {
    if (existingOrder.created_by !== user.id || existingOrder.plan_id !== plan.id) {
      return NextResponse.json({ error: "Idempotency key has already been used." }, { status: 409 });
    }
    if (existingOrder.status !== "pending") {
      return NextResponse.json(
        { error: "This payment order is no longer pending." },
        { status: 409 },
      );
    }
    if (existingOrder.checkout_url) {
      return NextResponse.json({
        order: { orderCode: existingOrder.order_code, status: existingOrder.status },
        checkoutUrl: existingOrder.checkout_url,
      });
    }
    return NextResponse.json(
      { error: "Checkout creation is still being processed. Check payment status before retrying." },
      { status: 409 },
    );
  }

  const orderCode = String(Date.now() + randomInt(0, 100_000));
  const { data: order, error: insertError } = await admin
    .from("payos_orders")
    .insert({
      order_code: orderCode,
      organization_id: organization.id,
      plan_id: plan.id,
      amount_vnd: amount,
      status: "pending",
      plan_snapshot: {
        id: plan.id,
        display_name: plan.display_name,
        price_vnd: amount,
        entitlements: plan.entitlements,
      },
      idempotency_key: idempotencyKey,
      created_by: user.id,
    })
    .select("order_code, amount_vnd")
    .single();

  if (insertError || !order) {
    if (insertError?.code === "23505") {
      const { data: racedOrder } = await admin
        .from("payos_orders")
        .select("order_code, plan_id, status, checkout_url, created_by")
        .eq("organization_id", organization.id)
        .eq("idempotency_key", idempotencyKey)
        .maybeSingle();

      if (
        racedOrder?.created_by === user.id &&
        racedOrder.plan_id === plan.id &&
        racedOrder.status === "pending" &&
        racedOrder.checkout_url
      ) {
        return NextResponse.json({
          order: { orderCode: racedOrder.order_code, status: racedOrder.status },
          checkoutUrl: racedOrder.checkout_url,
        });
      }
      if (racedOrder) {
        return NextResponse.json({ error: "Checkout request is already being processed." }, { status: 409 });
      }
    }
    return NextResponse.json({ error: "Unable to create payment order." }, { status: 500 });
  }

  const returnUrl = new URL("/dashboard/billing/result", appBaseUrl);
  returnUrl.searchParams.set("orderCode", order.order_code);
  const cancelUrl = new URL(returnUrl);
  cancelUrl.searchParams.set("result", "cancelled");
  returnUrl.searchParams.set("result", "returned");

  try {
    const paymentLink = await payos.paymentRequests.create({
      orderCode: Number(order.order_code),
      amount: Number(order.amount_vnd),
      description: `CPL${plan.id.toUpperCase()}`,
      items: [{
        name: `CPL ${plan.display_name}`,
        quantity: 1,
        price: Number(order.amount_vnd),
      }],
      returnUrl: returnUrl.toString(),
      cancelUrl: cancelUrl.toString(),
    });

    if (!isPayOSCheckoutUrl(paymentLink.checkoutUrl)) {
      return NextResponse.json(
        { error: "PayOS returned an invalid checkout URL." },
        { status: 502 },
      );
    }

    const { error: updateError } = await admin
      .from("payos_orders")
      .update({
        checkout_url: paymentLink.checkoutUrl,
        payment_link_id: paymentLink.paymentLinkId,
        payos_status: paymentLink.status.toLowerCase(),
        updated_at: new Date().toISOString(),
      })
      .eq("order_code", order.order_code)
      .eq("status", "pending");

    if (updateError) {
      return NextResponse.json(
        { error: "Checkout was created but could not be saved. Check order status before retrying." },
        { status: 503 },
      );
    }

    return NextResponse.json({
      order: { orderCode: order.order_code, status: "pending" },
      checkoutUrl: paymentLink.checkoutUrl,
    });
  } catch {
    return NextResponse.json(
      { error: "PayOS checkout could not be created. The order remains pending; check its status before retrying." },
      { status: 502 },
    );
  }
}
