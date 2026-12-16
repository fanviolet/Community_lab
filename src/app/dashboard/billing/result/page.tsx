import PaymentResultClient from "./payment-result-client";

type BillingResultPageProps = {
  searchParams: Promise<{ orderCode?: string; result?: string }>;
};

export default async function BillingResultPage({
  searchParams,
}: BillingResultPageProps) {
  const params = await searchParams;
  return (
    <PaymentResultClient
      orderCode={typeof params.orderCode === "string" ? params.orderCode : null}
      returnedAsCancelled={params.result === "cancelled"}
    />
  );
}
