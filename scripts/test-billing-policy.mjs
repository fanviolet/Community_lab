import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const migrationPath = new URL("../supabase/0052_saas_billing.sql", import.meta.url);

test("catalog contains the four official plans and prices", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /\('free', 'Free', 0,/);
  assert.match(sql, /\('plus', 'Plus', 79000,/);
  assert.match(sql, /\('pro', 'Pro', 149000,/);
  assert.match(sql, /\('team', 'Team', 499000,/);
});

test("catalog contains required quota limits", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /"active_projects":3/);
  assert.match(sql, /"ai_pitch":500/);
  assert.match(sql, /"ai_insights":1000/);
  assert.match(sql, /"ai_workflow":100/);
  assert.match(sql, /"storage_mb":51200/);
  assert.match(sql, /"seats":10/);
});

test("atomic quota and seat functions exist", async () => {
  const sql = await readFile(migrationPath, "utf8");
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reserve_ai_quota/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.add_billing_org_member/);
  assert.match(sql, /FOR UPDATE/);
  assert.match(sql, /v_member_count >= v_seats/);
});

test("AI routes reserve server-side quota", async () => {
  const routes = [
    "../src/app/api/pitch-ai/route.ts",
    "../src/app/api/ai-insight/route.ts",
    "../src/app/api/workflow-ai/route.ts",
  ];
  for (const route of routes) {
    const source = await readFile(new URL(route, import.meta.url), "utf8");
    assert.match(source, /reserveAIQuota/);
    assert.match(source, /Idempotency-Key/);
  }
});

test("webhook does not activate from redirect and verifies signature", async () => {
  const webhook = await readFile(
    new URL("../src/app/api/billing/payos/webhook/route.ts", import.meta.url),
    "utf8",
  );
  assert.match(webhook, /payos\.webhooks\.verify\(payload\)/);
  assert.match(webhook, /isPayOSOrderMatch/);
  assert.match(webhook, /process_payos_webhook/);
  assert.doesNotMatch(webhook, /GET:/);
});
