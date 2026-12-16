"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { getPersonalOrganizationId } from "@/lib/billing/entitlement";
import type { CreateProjectResult, PitchReviewResult } from "@/app/actions/project-types";

async function getSupabaseClient() {
  const supabase = await createClient();
  if (!supabase) {
    return { supabase: null, error: "Supabase is not configured." };
  }

  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) {
    return { supabase, error: error.message ?? "Unable to verify authentication." };
  }

  if (!user) {
    redirect("/login");
  }

  return { supabase, user } as const;
}

function parseDate(value: string | null) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function fetchProfileMeta(supabase: SupabaseClient, userId: string) {
  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("name,avatar_url")
      .eq("id", userId)
      .maybeSingle();

    if (error || !data) {
      return { name: null, avatar_url: null };
    }

    return {
      name: data.name ?? null,
      avatar_url: data.avatar_url ?? null,
    };
  } catch {
    return { name: null, avatar_url: null };
  }
}

export async function createProject(formData: FormData): Promise<CreateProjectResult> {
  "use server";

  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const startDateRaw = String(formData.get("startDate") ?? "").trim();
  const endDateRaw = String(formData.get("endDate") ?? "").trim();

  if (!title) {
    return { success: false, error: "Title is required." };
  }

  const startDate = parseDate(startDateRaw || null);
  const endDate = parseDate(endDateRaw || null);

  if (startDateRaw && !startDate) {
    return { success: false, error: "Start date is invalid." };
  }

  if (endDateRaw && !endDate) {
    return { success: false, error: "End date is invalid." };
  }

  if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
    return { success: false, error: "Ngày kết thúc phải bằng hoặc sau ngày bắt đầu." };
  }

  const clientResult = await getSupabaseClient();
  if (!clientResult.supabase) {
    return { success: false, error: clientResult.error };
  }

  const { supabase, user } = clientResult;
  if (!user) {
    // ❌ Thiếu field 'success'


    // ✅ Đúng — phải có đủ cả 2
    return { success: false, error: 'Không có quyền truy cập' }
  }
  const profile = await fetchProfileMeta(supabase, user.id);

  let billingOrgId: string;
  try {
    billingOrgId = await getPersonalOrganizationId(supabase, user.id);
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unable to resolve billing organization.",
    };
  }

  const { data: projectLimit, error: limitError } = await supabase.rpc(
    "check_project_limit",
    { p_organization_id: billingOrgId },
  );
  if (limitError) {
    return { success: false, error: limitError.message };
  }
  if (!projectLimit?.allowed) {
    return {
      success: false,
      error: `Project limit reached (${projectLimit?.used ?? 0}/${projectLimit?.limit ?? 0}).`,
    };
  }

  const projectRow: Record<string, unknown> = {
    title,
    description: description || null,
    status: "active",
    billing_org_id: billingOrgId,
  };

  if (startDate) {
    projectRow.start_date = startDate;
  }

  if (endDate) {
    projectRow.end_date = endDate;
  }

  const { data: project, error } = await supabase
    .from("projects")
    .insert(projectRow)
    .select()
    .single();

  if (error || !project) {
    return { success: false, error: error?.message ?? "Unable to create project." };
  }

  const memberPayload: Record<string, unknown> = {
    project_id: project.id,
    user_id: user.id,
    role: "leader",
  };

  if (profile.name) {
    memberPayload.name = profile.name;
  }

  if (profile.avatar_url) {
    memberPayload.avatar_url = profile.avatar_url;
  }

  const { error: memberError } = await supabase.from("project_members").insert(memberPayload);
  if (memberError) {
    await supabase.from("project_members").insert({
      project_id: project.id,
      user_id: user.id,
      role: "leader",
    });
  }

  revalidatePath("/dashboard/workspace");

  return { success: true, projectId: project.id };
}

export async function createProjectFromProposal(pitchId: string): Promise<PitchReviewResult> {
  const supabase = await createClient();
  if (!supabase) {
    return { success: false, error: "Supabase is not configured." };
  }

  const { data: pitch, error: pitchError } = await supabase
    .from("pitches")
    .select("id,title,description,created_by")
    .eq("id", pitchId)
    .single();

  if (pitchError || !pitch) {
    return { success: false, error: pitchError?.message ?? "Không tìm thấy đề xuất." };
  }

  const { error: updateError } = await supabase
    .from("pitches")
    .update({ status: "approved", reviewed_at: new Date().toISOString() })
    .eq("id", pitchId);

  if (updateError) {
    return { success: false, error: updateError.message };
  }

  const { data: existingProject } = await supabase
    .from("projects")
    .select("id")
    .eq("pitch_id", pitchId)
    .maybeSingle();

  if (existingProject?.id) {
    revalidatePath("/dashboard/workspace");
    return { success: true };
  }

  const profile = await fetchProfileMeta(supabase, pitch.created_by);

  const projectPayload: Record<string, unknown> = {
    title: pitch.title,
    description: pitch.description ?? null,
    status: "active",
    pitch_id: pitch.id,
  };

  const { data: newProject, error: projectError } = await supabase
    .from("projects")
    .insert(projectPayload)
    .select()
    .single();

  if (projectError || !newProject) {
    return { success: false, error: projectError?.message ?? "Unable to create project." };
  }

  const memberPayload: Record<string, unknown> = {
    project_id: newProject.id,
    user_id: pitch.created_by,
    role: "leader",
  };

  if (profile.name) {
    memberPayload.name = profile.name;
  }

  if (profile.avatar_url) {
    memberPayload.avatar_url = profile.avatar_url;
  }

  const { error: memberError } = await supabase.from("project_members").insert(memberPayload);
  if (memberError) {
    await supabase.from("project_members").insert({
      project_id: newProject.id,
      user_id: pitch.created_by,
      role: "leader",
    });
  }

  await supabase.from("activities").insert({
    project_id: newProject.id,
    description: "Project created from approved pitch",
    user_name: profile.name ?? null,
  });

  revalidatePath("/dashboard/workspace");

  return { success: true };
}
