-- Migration: CPL SaaS billing, organizations, quotas, and PayOS order snapshots

CREATE TABLE IF NOT EXISTS public.plan_catalog (
  id text PRIMARY KEY CHECK (id IN ('free', 'plus', 'pro', 'team')),
  display_name text NOT NULL,
  price_vnd bigint NOT NULL DEFAULT 0,
  entitlements jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.plan_catalog (id, display_name, price_vnd, entitlements)
VALUES
  ('free', 'Free', 0, '{"seats":1,"active_projects":3,"ai_pitch":5,"ai_insights":10,"ai_workflow":0,"storage_mb":500,"features":["community","basic_projects","public_knowledge","basic_tasks","ai_pitch","ai_insights"]}'::jsonb),
  ('plus', 'Plus', 79000, '{"seats":1,"active_projects":10,"ai_pitch":100,"ai_insights":200,"ai_workflow":20,"storage_mb":10240,"features":["community","basic_projects","advanced_projects","public_knowledge","personal_knowledge","reports","ai_pitch","ai_insights","ai_workflow"]}'::jsonb),
  ('pro', 'Pro', 149000, '{"seats":1,"active_projects":50,"ai_pitch":500,"ai_insights":1000,"ai_workflow":100,"storage_mb":51200,"features":["community","basic_projects","advanced_projects","many_projects","public_knowledge","personal_knowledge","advanced_reports","ai_pitch","ai_insights","ai_workflow"]}'::jsonb),
  ('team', 'Team', 499000, '{"seats":10,"active_projects":10,"ai_pitch":100,"ai_insights":200,"ai_workflow":20,"storage_mb":10240,"features":["community","team_projects","shared_knowledge","member_management","organization_reports","ai_pitch","ai_insights","ai_workflow"]}'::jsonb)
ON CONFLICT (id) DO UPDATE
SET display_name = EXCLUDED.display_name,
    price_vnd = EXCLUDED.price_vnd,
    entitlements = EXCLUDED.entitlements,
    updated_at = now();

CREATE TABLE IF NOT EXISTS public.billing_organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('personal', 'team')),
  owner_id uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
  group_id uuid REFERENCES public.groups(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'restricted')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_org_personal_owner
  ON public.billing_organizations(owner_id)
  WHERE type = 'personal';

CREATE TABLE IF NOT EXISTS public.billing_org_members (
  organization_id uuid NOT NULL REFERENCES public.billing_organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (organization_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL UNIQUE REFERENCES public.billing_organizations(id) ON DELETE CASCADE,
  plan_id text NOT NULL REFERENCES public.plan_catalog(id),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending', 'expired', 'cancelled', 'restricted')),
  period_start timestamptz NOT NULL DEFAULT now(),
  period_end timestamptz NOT NULL DEFAULT (now() + interval '30 days'),
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.ai_usage (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  organization_id uuid NOT NULL REFERENCES public.billing_organizations(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  usage_type text NOT NULL CHECK (usage_type IN ('pitch', 'insights', 'workflow')),
  period_start timestamptz NOT NULL,
  period_end timestamptz NOT NULL,
  used integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved', 'success', 'failed')),
  idempotency_key text,
  provider_request_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, usage_type, period_start, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_org_period ON public.ai_usage(organization_id, usage_type, period_start, period_end);

CREATE TABLE IF NOT EXISTS public.payos_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_code text NOT NULL UNIQUE,
  organization_id uuid NOT NULL REFERENCES public.billing_organizations(id) ON DELETE RESTRICT,
  plan_id text NOT NULL REFERENCES public.plan_catalog(id),
  amount_vnd bigint NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'cancelled', 'failed')),
  plan_snapshot jsonb NOT NULL,
  payos_payload jsonb,
  idempotency_key text,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.storage_usage (
  organization_id uuid PRIMARY KEY REFERENCES public.billing_organizations(id) ON DELETE CASCADE,
  used_bytes bigint NOT NULL DEFAULT 0 CHECK (used_bytes >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.projects
  ADD COLUMN IF NOT EXISTS billing_org_id uuid REFERENCES public.billing_organizations(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_projects_billing_org ON public.projects(billing_org_id);

CREATE OR REPLACE FUNCTION public.ensure_personal_billing_org(p_user_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_org_id uuid;
  v_name text;
BEGIN
  SELECT id INTO v_org_id
  FROM public.billing_organizations
  WHERE type = 'personal' AND owner_id = p_user_id;

  IF v_org_id IS NULL THEN
    SELECT COALESCE(display_name, 'Personal') INTO v_name
    FROM public.profiles
    WHERE id = p_user_id;

    INSERT INTO public.billing_organizations (name, type, owner_id)
    VALUES (COALESCE(v_name, 'Personal') || ' Personal', 'personal', p_user_id)
    RETURNING id INTO v_org_id;

    INSERT INTO public.billing_org_members (organization_id, user_id, role)
    VALUES (v_org_id, p_user_id, 'owner')
    ON CONFLICT DO NOTHING;

    INSERT INTO public.subscriptions (organization_id, plan_id, status, period_start, period_end)
    VALUES (v_org_id, 'free', 'active', now(), now() + interval '30 days')
    ON CONFLICT (organization_id) DO NOTHING;

    INSERT INTO public.storage_usage (organization_id, used_bytes)
    VALUES (v_org_id, 0)
    ON CONFLICT (organization_id) DO NOTHING;
  END IF;

  RETURN v_org_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_new_profile_billing()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public.ensure_personal_billing_org(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_profile_billing_created ON public.profiles;
CREATE TRIGGER on_profile_billing_created
AFTER INSERT ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.handle_new_profile_billing();

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT id FROM public.profiles LOOP
    PERFORM public.ensure_personal_billing_org(r.id);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.reserve_ai_quota(
  p_organization_id uuid,
  p_usage_type text,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_org public.billing_organizations%ROWTYPE;
  v_subscription public.subscriptions%ROWTYPE;
  v_plan jsonb;
  v_limit integer;
  v_used integer;
  v_period_start timestamptz;
  v_period_end timestamptz;
  v_existing public.ai_usage%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.billing_org_members
    WHERE organization_id = p_organization_id AND user_id = v_user_id
  ) THEN
    RAISE EXCEPTION 'Not a member of organization';
  END IF;

  IF p_usage_type NOT IN ('pitch', 'insights', 'workflow') THEN
    RAISE EXCEPTION 'Invalid usage type';
  END IF;

  SELECT * INTO v_org FROM public.billing_organizations WHERE id = p_organization_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization not found'; END IF;

  SELECT * INTO v_subscription
  FROM public.subscriptions
  WHERE organization_id = p_organization_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Subscription not found';
  END IF;

  IF v_subscription.status <> 'active' OR v_subscription.period_end <= now() THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'subscription_expired');
  END IF;

  SELECT entitlements INTO v_plan
  FROM public.plan_catalog
  WHERE id = v_subscription.plan_id;

  CASE p_usage_type
    WHEN 'pitch' THEN v_limit := COALESCE((v_plan->>'ai_pitch')::integer, 0);
    WHEN 'insights' THEN v_limit := COALESCE((v_plan->>'ai_insights')::integer, 0);
    WHEN 'workflow' THEN v_limit := COALESCE((v_plan->>'ai_workflow')::integer, 0);
  END CASE;

  v_period_start := v_subscription.period_start;
  v_period_end := v_subscription.period_end;

  IF p_idempotency_key IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.ai_usage
    WHERE organization_id = p_organization_id
      AND usage_type = p_usage_type
      AND idempotency_key = p_idempotency_key
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object('allowed', true, 'duplicate', true, 'period_start', v_existing.period_start, 'period_end', v_existing.period_end);
    END IF;
  END IF;

  IF v_limit <= 0 THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'plan_feature_disabled');
  END IF;

  SELECT COALESCE(SUM(used), 0) INTO v_used
  FROM public.ai_usage
  WHERE organization_id = p_organization_id
    AND usage_type = p_usage_type
    AND period_start = v_period_start
    AND status IN ('reserved', 'success');

  IF v_used >= v_limit THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'quota_exceeded', 'limit', v_limit, 'used', v_used);
  END IF;

  INSERT INTO public.ai_usage (
    organization_id, user_id, usage_type, period_start, period_end,
    used, status, idempotency_key
  )
  VALUES (
    p_organization_id, v_user_id, p_usage_type, v_period_start, v_period_end,
    1, 'reserved', p_idempotency_key
  );

  RETURN jsonb_build_object(
    'allowed', true,
    'limit', v_limit,
    'used', v_used + 1,
    'period_start', v_period_start,
    'period_end', v_period_end
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.ensure_personal_billing_org(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_quota(uuid, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.check_project_limit(p_organization_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_subscription public.subscriptions%ROWTYPE;
  v_limit integer;
  v_used integer;
BEGIN
  IF v_user_id IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.billing_org_members
    WHERE organization_id = p_organization_id AND user_id = v_user_id
  ) THEN RAISE EXCEPTION 'Not a member of organization'; END IF;

  SELECT * INTO v_subscription FROM public.subscriptions
  WHERE organization_id = p_organization_id FOR SHARE;

  SELECT COALESCE((entitlements->>'active_projects')::integer, 0)
  INTO v_limit
  FROM public.plan_catalog
  WHERE id = CASE
    WHEN v_subscription.status = 'active' AND v_subscription.period_end > now()
      THEN v_subscription.plan_id
    ELSE 'free'
  END;

  SELECT COUNT(*) INTO v_used
  FROM public.projects
  WHERE billing_org_id = p_organization_id
    AND status = 'active';

  RETURN jsonb_build_object('allowed', v_used < v_limit, 'limit', v_limit, 'used', v_used);
END;
$$;

GRANT EXECUTE ON FUNCTION public.check_project_limit(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.add_billing_org_member(
  p_organization_id uuid,
  p_user_id uuid,
  p_role text DEFAULT 'member'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor uuid := auth.uid();
  v_org public.billing_organizations%ROWTYPE;
  v_subscription public.subscriptions%ROWTYPE;
  v_member_count integer;
  v_seats integer;
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;

  SELECT * INTO v_org FROM public.billing_organizations
  WHERE id = p_organization_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Organization not found'; END IF;
  IF v_org.type = 'personal' THEN RAISE EXCEPTION 'Cannot add members to a personal organization'; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.billing_org_members
    WHERE organization_id = p_organization_id
      AND user_id = v_actor
      AND role IN ('owner', 'admin')
  ) THEN RAISE EXCEPTION 'Only owner or admin can add members'; END IF;

  SELECT * INTO v_subscription FROM public.subscriptions
  WHERE organization_id = p_organization_id;

  IF v_subscription.status <> 'active' OR v_subscription.period_end <= now() THEN
    RAISE EXCEPTION 'Team subscription is expired';
  END IF;

  IF p_role NOT IN ('member', 'admin') THEN
    RAISE EXCEPTION 'Invalid organization role';
  END IF;

  SELECT COALESCE((entitlements->>'seats')::integer, 10)
  INTO v_seats
  FROM public.plan_catalog
  WHERE id = v_subscription.plan_id;

  SELECT COUNT(*) INTO v_member_count
  FROM public.billing_org_members
  WHERE organization_id = p_organization_id;

  IF EXISTS (
    SELECT 1 FROM public.billing_org_members
    WHERE organization_id = p_organization_id AND user_id = p_user_id
  ) THEN
    RETURN jsonb_build_object('added', false, 'reason', 'already_member');
  END IF;

  IF v_member_count >= v_seats THEN
    RETURN jsonb_build_object('added', false, 'reason', 'seat_limit', 'limit', v_seats, 'used', v_member_count);
  END IF;

  INSERT INTO public.billing_org_members (organization_id, user_id, role)
  VALUES (p_organization_id, p_user_id, p_role);

  RETURN jsonb_build_object('added', true, 'limit', v_seats, 'used', v_member_count + 1);
END;
$$;

GRANT EXECUTE ON FUNCTION public.add_billing_org_member(uuid, uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.complete_ai_usage(
  p_organization_id uuid,
  p_usage_type text,
  p_idempotency_key text,
  p_status text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Authentication required'; END IF;
  IF p_status NOT IN ('success', 'failed') THEN RAISE EXCEPTION 'Invalid usage status'; END IF;

  UPDATE public.ai_usage
  SET status = p_status, updated_at = now()
  WHERE organization_id = p_organization_id
    AND usage_type = p_usage_type
    AND idempotency_key = p_idempotency_key
    AND user_id = auth.uid();
END;
$$;

GRANT EXECUTE ON FUNCTION public.complete_ai_usage(uuid, text, text, text) TO authenticated;

ALTER TABLE public.plan_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.billing_org_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payos_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.storage_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS plan_catalog_read ON public.plan_catalog;
CREATE POLICY plan_catalog_read ON public.plan_catalog
FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS billing_org_member_read ON public.billing_organizations;
CREATE POLICY billing_org_member_read ON public.billing_organizations
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = billing_organizations.id
      AND m.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS billing_members_read ON public.billing_org_members;
CREATE POLICY billing_members_read ON public.billing_org_members
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = billing_org_members.organization_id
      AND m.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS billing_subscription_member_read ON public.subscriptions;
CREATE POLICY billing_subscription_member_read ON public.subscriptions
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = subscriptions.organization_id
      AND m.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS billing_usage_member_read ON public.ai_usage;
CREATE POLICY billing_usage_member_read ON public.ai_usage
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = ai_usage.organization_id
      AND m.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS billing_orders_member_read ON public.payos_orders;
CREATE POLICY billing_orders_member_read ON public.payos_orders
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = payos_orders.organization_id
      AND m.user_id = auth.uid()
  )
);

DROP POLICY IF EXISTS billing_storage_member_read ON public.storage_usage;
CREATE POLICY billing_storage_member_read ON public.storage_usage
FOR SELECT TO authenticated USING (
  EXISTS (
    SELECT 1 FROM public.billing_org_members m
    WHERE m.organization_id = storage_usage.organization_id
      AND m.user_id = auth.uid()
  )
);
