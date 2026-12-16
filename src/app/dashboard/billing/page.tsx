"use client";

import { useEffect, useRef, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

type BillingStatus = {
  organization: {
    id: string;
    name: string;
    type: "personal" | "team";
    planId: string;
    subscriptionStatus: string;
    periodStart: string;
    periodEnd: string;
  };
  entitlements: Record<string, unknown>;
  aiQuota: Record<string, { used: number; limit: number }>;
  projectUsage: { used: number; limit: number };
  storageUsage: { usedBytes: number; limitBytes: number };
  seats: { used: number; limit: number; members: Array<{ user_id: string; role: string }> };
  orders: Array<{ order_code: string; plan_id: string; amount_vnd: number; status: string; created_at: string }>;
  plans: Array<{ id: string; display_name: string; price_vnd: number; entitlements: Record<string, unknown> }>;
  organizations: Array<{ id: string; name: string; type: "personal" | "team"; role: string }>;
  canManageBilling: boolean;
};

const planNames: Record<string, string> = {
  free: "Free",
  plus: "Plus",
  pro: "Pro",
  team: "Team",
};

export default function BillingPage() {
  const [status, setStatus] = useState<BillingStatus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [selectedOrganizationId, setSelectedOrganizationId] = useState("");
  const [checkoutPlanId, setCheckoutPlanId] = useState("");
  const requestKeys = useRef<Record<string, string>>({});

  useEffect(() => {
    loadStatus();
  }, []);

  async function loadStatus(organizationId?: string) {
    setLoading(true);
    setError("");
    try {
      const query = organizationId
        ? `?organizationId=${encodeURIComponent(organizationId)}`
        : "";
      const response = await fetch(`/api/billing/status${query}`);
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to load billing.");
      setStatus(body);
      setSelectedOrganizationId(body.organization.id);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load billing.");
    } finally {
      setLoading(false);
    }
  }

  async function startCheckout(planId: string) {
    if (!status || checkoutPlanId) return;
    setCheckoutPlanId(planId);
    setError("");
    const idempotencyKey =
      requestKeys.current[planId] ||
      (requestKeys.current[planId] = crypto.randomUUID());

    try {
      const response = await fetch("/api/billing/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          organizationId: status.organization.id,
          planId,
        }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || "Unable to start checkout.");
      if (typeof body.checkoutUrl !== "string") {
        throw new Error("Checkout URL was not returned by the server.");
      }
      window.location.assign(body.checkoutUrl);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to start checkout.");
      setCheckoutPlanId("");
    }
  }

  if (loading) return <div className="p-6">Loading billing...</div>;
  if (error) return <div className="p-6 text-destructive">{error}</div>;
  if (!status) return <div className="p-6">Billing information is unavailable.</div>;

  const formatVnd = (value: number) =>
    new Intl.NumberFormat("vi-VN").format(value) + "đ";

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-2xl font-bold">Billing</h1>
        <p className="text-muted-foreground">Plan and quota usage for the current organization.</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Current plan</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          <label className="grid gap-2">
            <strong>Organization</strong>
            <select
              className="h-10 rounded-md border bg-background px-3"
              value={selectedOrganizationId}
              onChange={(event) => loadStatus(event.target.value)}
            >
              {status.organizations.map((organization) => (
                <option key={organization.id} value={organization.id}>
                  {organization.name} ({organization.type})
                </option>
              ))}
            </select>
          </label>
          <div><strong>Plan:</strong> {planNames[status.organization.planId] || status.organization.planId}</div>
          <div><strong>Status:</strong> {status.organization.subscriptionStatus}</div>
          <div><strong>Period:</strong> {new Date(status.organization.periodStart).toLocaleDateString()} - {new Date(status.organization.periodEnd).toLocaleDateString()}</div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Usage</CardTitle></CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {Object.entries(status.aiQuota).map(([name, quota]) => (
            <div key={name}>AI {name}: {quota.used} / {quota.limit}</div>
          ))}
          <div>Active projects: {status.projectUsage.used} / {status.projectUsage.limit}</div>
          <div>Storage: {Math.round(status.storageUsage.usedBytes / 1024 / 1024)} MB / {Math.round(status.storageUsage.limitBytes / 1024 / 1024)} MB</div>
          {status.organization.type === "team" && (
            <div>Seats: {status.seats.used} / {status.seats.limit}</div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Plans</CardTitle></CardHeader>
        <CardContent className="grid gap-3 md:grid-cols-4">
          {status.plans.map((plan) => (
            <div key={plan.id} className="rounded-lg border p-4">
              <div className="font-semibold">{plan.display_name}</div>
              <div>{plan.id === "free" ? "0đ" : `${formatVnd(plan.price_vnd)}/month`}</div>
              {plan.id !== "free" && (
                <Button
                  className="mt-3"
                  variant="outline"
                  disabled={
                    !status.canManageBilling ||
                    checkoutPlanId !== "" ||
                    plan.id === status.organization.planId ||
                    (status.organization.type === "personal" && plan.id === "team") ||
                    (status.organization.type === "team" && plan.id !== "team")
                  }
                  onClick={() => startCheckout(plan.id)}
                >
                  {checkoutPlanId === plan.id
                    ? "Creating checkout..."
                    : plan.id === status.organization.planId
                      ? "Current plan"
                      : status.canManageBilling
                        ? "Upgrade"
                        : "Owner/admin only"}
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Payment history</CardTitle></CardHeader>
        <CardContent>
          {status.orders.length === 0 ? (
            <p className="text-muted-foreground">No payment orders.</p>
          ) : (
            status.orders.map((order) => (
              <div key={order.order_code} className="flex justify-between border-b py-2">
                <span>{order.plan_id} - {formatVnd(order.amount_vnd)}</span>
                <span>{order.status}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
