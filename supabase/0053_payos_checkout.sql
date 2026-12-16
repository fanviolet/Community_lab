-- Migration: PayOS checkout persistence and atomic webhook processing.

ALTER TABLE public.payos_orders
  ADD COLUMN IF NOT EXISTS checkout_url text,
  ADD COLUMN IF NOT EXISTS payment_link_id text,
  ADD COLUMN IF NOT EXISTS payos_status text,
  ADD COLUMN IF NOT EXISTS failed_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS idx_payos_orders_org_idempotency
  ON public.payos_orders(organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.payos_webhook_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_code text NOT NULL,
  event_key text NOT NULL,
  amount_vnd bigint NOT NULL,
  transaction_status text NOT NULL CHECK (transaction_status IN ('paid', 'failed')),
  payment_link_id text,
  reference text,
  received_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (order_code, event_key)
);

GRANT SELECT ON public.plan_catalog,
  public.billing_organizations,
  public.billing_org_members,
  public.subscriptions,
  public.ai_usage,
  public.payos_orders,
  public.storage_usage
TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.payos_orders TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.payos_webhook_events TO service_role;
GRANT USAGE, SELECT ON SEQUENCE public.payos_webhook_events_id_seq TO service_role;

ALTER TABLE public.payos_webhook_events ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.is_billing_org_member(p_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.billing_org_members m
    WHERE m.organization_id = p_organization_id
      AND m.user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_billing_org_member(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_billing_org_member(uuid) TO authenticated;

DROP POLICY IF EXISTS billing_org_member_read ON public.billing_organizations;
CREATE POLICY billing_org_member_read ON public.billing_organizations
FOR SELECT TO authenticated
USING (public.is_billing_org_member(id));

DROP POLICY IF EXISTS billing_members_read ON public.billing_org_members;
CREATE POLICY billing_members_read ON public.billing_org_members
FOR SELECT TO authenticated
USING (public.is_billing_org_member(organization_id));

DROP POLICY IF EXISTS billing_subscription_member_read ON public.subscriptions;
CREATE POLICY billing_subscription_member_read ON public.subscriptions
FOR SELECT TO authenticated
USING (public.is_billing_org_member(organization_id));

DROP POLICY IF EXISTS billing_usage_member_read ON public.ai_usage;
CREATE POLICY billing_usage_member_read ON public.ai_usage
FOR SELECT TO authenticated
USING (public.is_billing_org_member(organization_id));

DROP POLICY IF EXISTS billing_orders_member_read ON public.payos_orders;
CREATE POLICY billing_orders_member_read ON public.payos_orders
FOR SELECT TO authenticated
USING (public.is_billing_org_member(organization_id));

DROP POLICY IF EXISTS billing_storage_member_read ON public.storage_usage;
CREATE POLICY billing_storage_member_read ON public.storage_usage
FOR SELECT TO authenticated
USING (public.is_billing_org_member(organization_id));

CREATE OR REPLACE FUNCTION public.process_payos_webhook(
  p_order_code text,
  p_amount_vnd bigint,
  p_transaction_status text,
  p_payment_link_id text,
  p_reference text,
  p_event_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.payos_orders%ROWTYPE;
  v_organization_type text;
  v_rows integer;
BEGIN
  IF p_transaction_status NOT IN ('paid', 'failed') THEN
    RAISE EXCEPTION 'Invalid verified transaction status';
  END IF;

  SELECT *
  INTO v_order
  FROM public.payos_orders
  WHERE order_code = p_order_code
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PayOS order not found';
  END IF;

  IF v_order.amount_vnd <> p_amount_vnd THEN
    RAISE EXCEPTION 'PayOS amount mismatch';
  END IF;

  IF v_order.payment_link_id IS NOT NULL
     AND v_order.payment_link_id <> p_payment_link_id THEN
    RAISE EXCEPTION 'PayOS payment link mismatch';
  END IF;

  INSERT INTO public.payos_webhook_events (
    order_code, event_key, amount_vnd, transaction_status,
    payment_link_id, reference
  )
  VALUES (
    p_order_code, p_event_key, p_amount_vnd, p_transaction_status,
    p_payment_link_id, NULLIF(p_reference, '')
  )
  ON CONFLICT (order_code, event_key) DO NOTHING;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows = 0 THEN
    RETURN jsonb_build_object('result', 'duplicate');
  END IF;

  IF v_order.status = 'paid' THEN
    RETURN jsonb_build_object('result', 'already_paid');
  END IF;

  IF v_order.status <> 'pending' THEN
    RETURN jsonb_build_object('result', 'order_not_pending');
  END IF;

  IF p_transaction_status = 'failed' THEN
    UPDATE public.payos_orders
    SET status = 'failed',
        payos_status = 'failed',
        payment_link_id = COALESCE(payment_link_id, p_payment_link_id),
        failed_at = now(),
        updated_at = now()
    WHERE id = v_order.id
      AND status = 'pending';

    RETURN jsonb_build_object('result', 'failed');
  END IF;

  SELECT type INTO v_organization_type
  FROM public.billing_organizations
  WHERE id = v_order.organization_id;

  IF (v_organization_type = 'personal' AND v_order.plan_id = 'team')
     OR (v_organization_type = 'team' AND v_order.plan_id <> 'team') THEN
    RAISE EXCEPTION 'Plan is not valid for this organization';
  END IF;

  UPDATE public.payos_orders
  SET status = 'paid',
      payos_status = 'paid',
      payment_link_id = COALESCE(payment_link_id, p_payment_link_id),
      paid_at = now(),
      updated_at = now()
  WHERE id = v_order.id
    AND status = 'pending';

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'PayOS order could not be completed';
  END IF;

  UPDATE public.subscriptions
  SET plan_id = v_order.plan_id,
      status = 'active',
      period_start = now(),
      period_end = now() + interval '30 days',
      cancelled_at = NULL,
      updated_at = now()
  WHERE organization_id = v_order.organization_id;

  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'Subscription could not be activated';
  END IF;

  RETURN jsonb_build_object('result', 'paid');
END;
$$;

REVOKE ALL ON FUNCTION public.process_payos_webhook(text, bigint, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.process_payos_webhook(text, bigint, text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.process_payos_webhook(text, bigint, text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.process_payos_webhook(text, bigint, text, text, text, text) TO service_role;

DROP POLICY IF EXISTS billing_webhook_events_read ON public.payos_webhook_events;
