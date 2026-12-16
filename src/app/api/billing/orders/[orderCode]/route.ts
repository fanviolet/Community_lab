import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(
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
    .select("order_code, organization_id, plan_id, amount_vnd, status, payos_status, paid_at, failed_at, created_at")
    .eq("order_code", orderCode)
    .maybeSingle();

  if (orderError) {
    return NextResponse.json({ error: "Unable to load payment status." }, { status: 500 });
  }
  if (!order) {
    return NextResponse.json({ error: "Payment order not found." }, { status: 404 });
  }

  const { data: subscription, error: subscriptionError } = await supabase
    .from("subscriptions")
    .select("plan_id, status, period_start, period_end")
    .eq("organization_id", order.organization_id)
    .maybeSingle();

  if (subscriptionError) {
    return NextResponse.json({ error: "Unable to load subscription status." }, { status: 500 });
  }

  return NextResponse.json({
    order: {
      orderCode: order.order_code,
      planId: order.plan_id,
      amountVnd: order.amount_vnd,
      status: order.status,
      payosStatus: order.payos_status,
      paidAt: order.paid_at,
      failedAt: order.failed_at,
      createdAt: order.created_at,
    },
    subscription,
  });
}
