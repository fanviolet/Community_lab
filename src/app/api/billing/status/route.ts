import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getEntitlementContext, getPersonalOrganizationId } from "@/lib/billing/entitlement";

export async function GET(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  const requestedOrganizationId =
    new URL(request.url).searchParams.get("organizationId") || undefined;

  try {
    const personalOrganizationId = await getPersonalOrganizationId(supabase, user.id);
    const { data: memberships, error: membershipsError } = await supabase
      .from("billing_org_members")
      .select("organization_id, role")
      .eq("user_id", user.id);

    if (membershipsError) {
      return NextResponse.json({ error: "Unable to load organizations." }, { status: 500 });
    }

    const organizationIds = memberships?.map((membership) => membership.organization_id) ?? [];
    const { data: organizationRows, error: organizationsError } = await supabase
      .from("billing_organizations")
      .select("id, name, type")
      .in("id", organizationIds);

    if (organizationsError) {
      return NextResponse.json({ error: "Unable to load organizations." }, { status: 500 });
    }

    const context = await getEntitlementContext(
      supabase,
      user.id,
      requestedOrganizationId || personalOrganizationId,
    );

    const periodStart = context.periodStart;
    const { data: usageRows } = await supabase
      .from("ai_usage")
      .select("usage_type, used, status")
      .eq("organization_id", context.organizationId)
      .eq("period_start", periodStart)
      .in("status", ["reserved", "success"]);

    const used = (type: "pitch" | "insights" | "workflow") =>
      usageRows
        ?.filter((row) => row.usage_type === type)
        .reduce((sum, row) => sum + Number(row.used), 0) ?? 0;

    const aiQuota = {
      pitch: { used: used("pitch"), limit: Number(context.entitlements.ai_pitch || 0) },
      insights: { used: used("insights"), limit: Number(context.entitlements.ai_insights || 0) },
      workflow: { used: used("workflow"), limit: Number(context.entitlements.ai_workflow || 0) },
    };

    const { count: projectCount } = await supabase
      .from("projects")
      .select("id", { count: "exact", head: true })
      .eq("billing_org_id", context.organizationId)
      .eq("status", "active");

    const { data: storage } = await supabase
      .from("storage_usage")
      .select("used_bytes")
      .eq("organization_id", context.organizationId)
      .maybeSingle();

    const { data: members } = await supabase
      .from("billing_org_members")
      .select("user_id, role")
      .eq("organization_id", context.organizationId);

    const { data: orders } = await supabase
      .from("payos_orders")
      .select("id, order_code, plan_id, amount_vnd, status, plan_snapshot, paid_at, created_at")
      .eq("organization_id", context.organizationId)
      .order("created_at", { ascending: false })
      .limit(20);

    const { data: plans } = await supabase
      .from("plan_catalog")
      .select("id, display_name, price_vnd, entitlements")
      .order("price_vnd", { ascending: true });

    return NextResponse.json({
      organization: {
        id: context.organizationId,
        name: organizationRows?.find((row) => row.id === context.organizationId)?.name ?? "Organization",
        type: context.organizationType,
        planId: context.planId,
        subscriptionStatus: context.subscriptionStatus,
        periodStart: context.periodStart,
        periodEnd: context.periodEnd,
      },
      organizations: (organizationRows ?? []).map((organization) => ({
        ...organization,
        role: memberships?.find((membership) => membership.organization_id === organization.id)?.role ?? "member",
      })),
      canManageBilling: ["owner", "admin"].includes(
        memberships?.find((membership) => membership.organization_id === context.organizationId)?.role ?? "",
      ),
      entitlements: context.entitlements,
      aiQuota,
      projectUsage: {
        used: projectCount ?? 0,
        limit: Number(context.entitlements.active_projects || 0),
      },
      storageUsage: {
        usedBytes: storage?.used_bytes ?? 0,
        limitBytes: Number(context.entitlements.storage_mb || 0) * 1024 * 1024,
      },
      seats: {
        used: members?.length ?? 0,
        limit: Number(context.entitlements.seats || 1),
        members: members ?? [],
      },
      orders: orders ?? [],
      plans: plans ?? [],
    });
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Unable to load billing status." },
      { status: 403 },
    );
  }
}
