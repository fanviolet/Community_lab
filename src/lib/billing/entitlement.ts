import type { SupabaseClient } from "@supabase/supabase-js";

export type AIUsageType = "pitch" | "insights" | "workflow";

export type EntitlementContext = {
  organizationId: string;
  organizationType: "personal" | "team";
  planId: "free" | "plus" | "pro" | "team";
  subscriptionStatus: "active" | "pending" | "expired" | "cancelled" | "restricted";
  periodStart: string;
  periodEnd: string;
  entitlements: Record<string, unknown>;
};

export async function getPersonalOrganizationId(
  supabase: SupabaseClient,
  userId: string,
): Promise<string> {
  const { data, error } = await supabase.rpc("ensure_personal_billing_org", {
    p_user_id: userId,
  });

  if (error || typeof data !== "string") {
    throw new Error(error?.message || "Unable to resolve personal organization.");
  }
  return data;
}

export async function getEntitlementContext(
  supabase: SupabaseClient,
  userId: string,
  requestedOrganizationId?: string,
): Promise<EntitlementContext> {
  const personalOrganizationId = await getPersonalOrganizationId(supabase, userId);
  const organizationId = requestedOrganizationId || personalOrganizationId;

  const { data: membership, error: membershipError } = await supabase
    .from("billing_org_members")
    .select("organization_id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .maybeSingle();

  if (membershipError || !membership) {
    throw new Error("You are not a member of this organization.");
  }

  const { data: organization, error: organizationError } = await supabase
    .from("billing_organizations")
    .select("id, type")
    .eq("id", organizationId)
    .single();

  if (organizationError || !organization) {
    throw new Error("Organization not found.");
  }

  const { data: subscription, error: subscriptionError } = await supabase
    .from("subscriptions")
    .select("plan_id, status, period_start, period_end")
    .eq("organization_id", organizationId)
    .single();

  if (subscriptionError || !subscription) {
    throw new Error("Subscription not found.");
  }

  const { data: plan, error: planError } = await supabase
    .from("plan_catalog")
    .select("entitlements")
    .eq("id", subscription.plan_id)
    .single();

  if (planError || !plan) {
    throw new Error("Plan catalog entry not found.");
  }

  const expired = subscription.status !== "active" || new Date(subscription.period_end) <= new Date();
  const effectivePlanId = expired
    ? organization.type === "team"
      ? "team"
      : "free"
    : (subscription.plan_id as EntitlementContext["planId"]);

  if (expired && organization.type === "personal") {
    const { data: freePlan } = await supabase
      .from("plan_catalog")
      .select("entitlements")
      .eq("id", "free")
      .single();
    return {
      organizationId,
      organizationType: organization.type,
      planId: "free",
      subscriptionStatus: "expired",
      periodStart: subscription.period_start,
      periodEnd: subscription.period_end,
      entitlements: (freePlan?.entitlements as Record<string, unknown>) || {},
    };
  }

  if (expired && organization.type === "team") {
    const restrictedEntitlements = {
      ...(plan.entitlements as Record<string, unknown>),
      ai_pitch: 0,
      ai_insights: 0,
      ai_workflow: 0,
      active_projects: 0,
      seats: 10,
    };
    return {
      organizationId,
      organizationType: organization.type,
      planId: "team",
      subscriptionStatus: "expired",
      periodStart: subscription.period_start,
      periodEnd: subscription.period_end,
      entitlements: restrictedEntitlements,
    };
  }

  return {
    organizationId,
    organizationType: organization.type,
    planId: effectivePlanId,
    subscriptionStatus: expired ? "expired" : subscription.status,
    periodStart: subscription.period_start,
    periodEnd: subscription.period_end,
    entitlements: plan.entitlements as Record<string, unknown>,
  };
}

export async function reserveAIQuota(
  supabase: SupabaseClient,
  organizationId: string,
  usageType: AIUsageType,
  idempotencyKey?: string,
) {
  const { data, error } = await supabase.rpc("reserve_ai_quota", {
    p_organization_id: organizationId,
    p_usage_type: usageType,
    p_idempotency_key: idempotencyKey || null,
  });

  if (error) throw new Error(error.message);
  return data as Record<string, unknown>;
}

export async function completeAIUsage(
  supabase: SupabaseClient,
  organizationId: string,
  usageType: AIUsageType,
  idempotencyKey: string,
  status: "success" | "failed",
) {
  await supabase.rpc("complete_ai_usage", {
    p_organization_id: organizationId,
    p_usage_type: usageType,
    p_idempotency_key: idempotencyKey,
    p_status: status,
  });
}
