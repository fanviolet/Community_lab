import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getBillingAdminClient, getPayOSClient } from "@/lib/billing/payos";
import { isBillingManager } from "@/lib/billing/payos-policy.mjs";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ orderCode: string }> },
) {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const { orderCode } = await params;
  const { data: order, error: orderError } = await supabase
    .from("payos_orders")
    .select("order_code, organization_id, status, payment_link_id")
    .eq("order_code", orderCode)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json({ error: "Unable to load payment order." }, { status: 500 });
  }
  if (!order) {
    return NextResponse.json({ error: "Payment order not found." }, { status: 404 });
  }

  const { data: membership, error: membershipError } = await supabase
    .from("billing_org_members")
    .select("role")
    .eq("organization_id", order.organization_id)
    .eq("user_id", user.id)
    .maybeSingle();

  if (
    membershipError ||
    !membership ||
    !isBillingManager(membership.role)
  ) {
    return NextResponse.json(
      { error: "Only an organization owner or admin can cancel checkout." },
      { status: 403 },
    );
  }
  if (order.status !== "pending") {
    return NextResponse.json({ status: order.status });
  }

  try {
    const payos = getPayOSClient();
    const paymentLink = await payos.paymentRequests.cancel(
      Number(order.order_code),
      "Checkout cancelled by organization administrator",
    );

    if (paymentLink.status === "PAID" || paymentLink.amountPaid > 0) {
      return NextResponse.json({ status: "pending", paymentReceived: true });
    }
    if (paymentLink.status !== "CANCELLED") {
      return NextResponse.json({ error: "PayOS has not confirmed cancellation." }, { status: 502 });
    }

    const admin = getBillingAdminClient();
    const { error: updateError } = await admin
      .from("payos_orders")
      .update({
        status: "cancelled",
        payos_status: "cancelled",
        updated_at: new Date().toISOString(),
      })
      .eq("order_code", order.order_code)
      .eq("status", "pending");

    if (updateError) {
      return NextResponse.json({ error: "Unable to save cancellation status." }, { status: 500 });
    }

    return NextResponse.json({ status: "cancelled" });
  } catch {
    return NextResponse.json({ error: "PayOS could not confirm cancellation." }, { status: 502 });
  }
}
