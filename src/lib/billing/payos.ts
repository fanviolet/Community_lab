import "server-only";
import { PayOS } from "@payos/node";
import { createClient } from "@supabase/supabase-js";

export function getPayOSClient(): PayOS {
  const clientId = process.env.PAYOS_CLIENT_ID?.trim();
  const apiKey = process.env.PAYOS_API_KEY?.trim();
  const checksumKey = process.env.PAYOS_CHECKSUM_KEY?.trim();

  if (!clientId || !apiKey || !checksumKey) {
    throw new Error("PayOS server credentials are not configured.");
  }

  return new PayOS({
    clientId,
    apiKey,
    checksumKey,
    partnerCode: process.env.PAYOS_PARTNER_CODE?.trim() || undefined,
    logLevel: "off",
    maxRetries: 0,
  });
}

export function getBillingAdminClient() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Server billing database configuration is not available.");
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

export function getApplicationBaseUrl(): URL {
  const configuredUrl = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!configuredUrl) {
    throw new Error("NEXT_PUBLIC_APP_URL is not configured.");
  }

  const baseUrl = new URL(configuredUrl);
  if (
    baseUrl.protocol !== "https:" &&
    !(process.env.NODE_ENV !== "production" && baseUrl.hostname === "localhost")
  ) {
    throw new Error("Application URL must use HTTPS.");
  }

  return baseUrl;
}
