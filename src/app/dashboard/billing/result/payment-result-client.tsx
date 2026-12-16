"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type PaymentResult = {
  order: {
    orderCode: string;
    planId: string;
    amountVnd: number;
    status: "pending" | "paid" | "failed" | "cancelled";
    paidAt: string | null;
    failedAt: string | null;
  };
  subscription: {
    plan_id: string;
    status: string;
    period_end: string;
  } | null;
};

type PaymentResultClientProps = {
  orderCode: string | null;
  returnedAsCancelled: boolean;
};

const planNames: Record<string, string> = {
  plus: "Plus",
  pro: "Pro",
  team: "Team",
};

export default function PaymentResultClient({
  orderCode,
  returnedAsCancelled,
}: PaymentResultClientProps) {
  const [payment, setPayment] = useState<PaymentResult | null>(null);
  const [loading, setLoading] = useState(orderCode !== null);
  const [error, setError] = useState("");
  const [cancelling, setCancelling] = useState(false);

  async function loadOrder(code: string): Promise<PaymentResult> {
    const response = await fetch(
      `/api/billing/orders/${encodeURIComponent(code)}`,
      { cache: "no-store" },
    );
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || "Unable to load payment status.");
    setPayment(body);
    return body;
  }

  useEffect(() => {
    if (orderCode === null) {
      return;
    }

    let active = true;
    async function checkPayment(code: string) {
      try {
        await loadOrder(code);

        if (returnedAsCancelled) {
          setCancelling(true);
          try {
            const cancelResponse = await fetch(
              `/api/billing/orders/${encodeURIComponent(code)}/cancel`,
              { method: "POST" },
            );
            if (!cancelResponse.ok) {
              const cancelBody = await cancelResponse.json();
              setError(cancelBody.error || "PayOS could not confirm cancellation.");
            }
          } finally {
            setCancelling(false);
          }
        }

        for (let attempt = 0; attempt < 20 && active; attempt += 1) {
          const current = await loadOrder(code);
          if (current.order.status !== "pending") break;
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      } catch (reason) {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Unable to load payment status.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void checkPayment(orderCode);
    return () => {
      active = false;
    };
  }, [orderCode, returnedAsCancelled]);

  const currentPayment = payment;
  const isActivated =
    currentPayment !== null &&
    currentPayment.order.status === "paid" &&
    currentPayment.subscription !== null &&
    currentPayment.subscription.plan_id === currentPayment.order.planId &&
    currentPayment.subscription.status === "active";
  const status = currentPayment?.order.status;

  return (
    <main className="mx-auto max-w-2xl space-y-5 p-6">
      <h1 className="text-2xl font-bold">Payment status</h1>
      {loading && <p>Checking payment with CPL...</p>}
      {cancelling && <p>Confirming cancellation with PayOS...</p>}
      {error && <p className="text-destructive">{error}</p>}
      {!orderCode && <p className="text-destructive">Payment order code is missing.</p>}

      {currentPayment && (
        <section className="space-y-3 rounded-lg border p-5">
          <p>
            Order <strong>{currentPayment.order.orderCode}</strong>
          </p>
          <p>
            Plan:{" "}
            <strong>{planNames[currentPayment.order.planId] || currentPayment.order.planId}</strong>
          </p>
          <p>
            Amount: {new Intl.NumberFormat("vi-VN").format(currentPayment.order.amountVnd)}đ
          </p>

          {isActivated ? (
            <p className="text-green-700">
              Payment confirmed by PayOS and the subscription is active through{" "}
              {currentPayment.subscription?.period_end
                ? new Date(currentPayment.subscription.period_end).toLocaleDateString()
                : "the current billing period"}.
            </p>
          ) : status === "failed" ? (
            <p className="text-destructive">PayOS reported that this payment failed.</p>
          ) : status === "cancelled" ? (
            <p>Checkout was cancelled. No subscription was activated.</p>
          ) : (
            <p>
              Payment has not yet been confirmed by the signed PayOS webhook.
              Returning from PayOS does not activate a plan.
            </p>
          )}
        </section>
      )}

      <div className="flex gap-3">
        <Button asChild variant="outline">
          <Link href="/dashboard/billing">Back to Billing</Link>
        </Button>
        {currentPayment?.order.status === "pending" && (
          <Button
            variant="outline"
            onClick={() => {
              const code = currentPayment.order.orderCode;
              void loadOrder(code).catch((reason) => {
                setError(reason instanceof Error ? reason.message : "Unable to refresh payment status.");
              });
            }}
          >
            Refresh status
          </Button>
        )}
      </div>
    </main>
  );
}
