"use server";

import { randomUUID } from "crypto";
import { revalidatePath } from "next/cache";

import { createClient } from "@/lib/supabase/server";
import {
  ALLOWED_PERSONAL_DOCUMENT_TYPES,
  PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES,
  PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES,
  PERSONAL_DOCUMENTS_BUCKET,
  getFileExtension,
  isAllowedPersonalDocument,
  sanitizeFileName,
} from "@/lib/personal-documents/constants";
import type {
  PersonalDocument,
  StorageUsageSummary,
} from "@/types/personal-document";

type ActionError = { error: string };
type ActionOk<T> = { data: T; error?: undefined };
type RequireUserResult =
  | { ok: true; supabase: Awaited<ReturnType<typeof createClient>>; user: { id: string } }
  | { ok: false; error: string };

async function requireUser(): Promise<RequireUserResult> {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { ok: false, error: "Bạn cần đăng nhập để thực hiện thao tác này." };
  }

  return { ok: true, supabase, user };
}

export async function getPersonalDocuments(): Promise<ActionOk<PersonalDocument[]> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const { data, error } = await supabase
    .from("personal_documents")
    .select("id, user_id, file_name, file_type, file_size, storage_path, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  if (error) {
    return { error: `Không thể tải danh sách tài liệu: ${error.message}` };
  }

  return { data: (data ?? []) as PersonalDocument[] };
}

export async function getPersonalDocumentUsage(): Promise<ActionOk<StorageUsageSummary> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const { data, error } = await supabase
    .from("personal_documents")
    .select("file_size")
    .eq("user_id", user.id);

  if (error) {
    return { error: `Không thể tải dung lượng lưu trữ: ${error.message}` };
  }

  const usedBytes = (data ?? []).reduce((sum, row) => sum + Number(row.file_size || 0), 0);
  const limitBytes = PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES;
  return {
    data: {
      usedBytes,
      limitBytes,
      remainingBytes: Math.max(0, limitBytes - usedBytes),
    },
  };
}

export interface UploadIntentInput {
  fileName: string;
  fileType: string;
  fileSize: number;
}

export interface UploadIntentResult {
  documentId: string;
  storagePath: string;
  token: string;
  signedUploadUrl: string; // not used by client directly but handy for debug/fallback
}

export async function createPersonalDocumentUploadIntent(
  input: UploadIntentInput,
): Promise<ActionOk<UploadIntentResult> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const rawName = input.fileName ?? "";
  const fileName = sanitizeFileName(rawName);
  const fileType = (input.fileType ?? "").toLowerCase();
  const fileSize = Number(input.fileSize);

  if (!fileName) return { error: "Tên tệp không hợp lệ." };
  if (!Number.isFinite(fileSize) || fileSize <= 0) {
    return { error: "Kích thước tệp không hợp lệ." };
  }
  if (fileSize > PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES) {
    return { error: "Tệp vượt quá giới hạn 10 MB." };
  }

  const ext = getFileExtension(fileName);
  const rule = ALLOWED_PERSONAL_DOCUMENT_TYPES[fileType];
  if (!rule || !isAllowedPersonalDocument(fileName, fileType)) {
    return {
      error:
        "Định dạng tệp không được hỗ trợ. Chỉ chấp nhận JPG, JPEG, PNG, WEBP, TXT, PDF, DOCX.",
    };
  }
  // extra extension guard
  if (!ext || !rule.extensions.includes(ext)) {
    return { error: "Phần mở rộng tệp không hợp lệ." };
  }

  // Quota check (server-side)
  const { data: rows, error: usageError } = await supabase
    .from("personal_documents")
    .select("file_size")
    .eq("user_id", user.id);

  if (usageError) {
    return { error: `Không thể kiểm tra dung lượng: ${usageError.message}` };
  }

  const usedBytes = (rows ?? []).reduce((sum, row) => sum + Number(row.file_size || 0), 0);
  if (usedBytes + fileSize > PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES) {
    return {
      error: "Không đủ dung lượng lưu trữ (giới hạn 100 MB/người dùng).",
    };
  }

  const documentId = randomUUID();
  const storagePath = `${user.id}/${documentId}/${fileName}`;

  const { data: uploadData, error: uploadError } = await supabase.storage
    .from(PERSONAL_DOCUMENTS_BUCKET)
    .createSignedUploadUrl(storagePath);

  if (uploadError || !uploadData?.token) {
    return {
      error: `Không thể tạo phiên tải lên: ${uploadError?.message ?? "unknown error"}`,
    };
  }

  // Supabase returns signedUrl and token; signedUrl may be relative in some setups.
  const signedUploadUrl = uploadData.signedUrl ?? "";

  return {
    data: {
      documentId,
      storagePath,
      token: uploadData.token,
      signedUploadUrl,
    },
  };
}

export interface FinalizeDocumentInput {
  documentId: string;
  storagePath: string;
  fileName: string;
  fileType: string;
  fileSize: number;
}

export async function finalizePersonalDocumentUpload(
  input: FinalizeDocumentInput,
): Promise<ActionOk<PersonalDocument> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const fileName = sanitizeFileName(input.fileName ?? "");
  const fileType = (input.fileType ?? "").toLowerCase();
  const fileSize = Number(input.fileSize);
  const storagePath = String(input.storagePath ?? "");
  const documentId = String(input.documentId ?? "");

  if (!documentId || !storagePath || !fileName) {
    return { error: "Thiếu thông tin tài liệu để lưu." };
  }
  if (!storagePath.startsWith(`${user.id}/`)) {
    return { error: "Đường dẫn lưu trữ không hợp lệ." };
  }
  if (!isAllowedPersonalDocument(fileName, fileType) || fileSize <= 0 || fileSize > PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES) {
    return { error: "Thông tin tệp không hợp lệ." };
  }

  // Re-check quota at finalize time (best-effort race-condition guard).
  const { data: rows, error: usageError } = await supabase
    .from("personal_documents")
    .select("file_size")
    .eq("user_id", user.id);
  if (usageError) {
    return { error: `Không thể kiểm tra dung lượng: ${usageError.message}` };
  }
  const usedBytes = (rows ?? []).reduce((sum, row) => sum + Number(row.file_size || 0), 0);
  if (usedBytes + fileSize > PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES) {
    // Attempt cleanup of orphaned uploaded object.
    await supabase.storage.from(PERSONAL_DOCUMENTS_BUCKET).remove([storagePath]);
    return { error: "Không đủ dung lượng lưu trữ (giới hạn 100 MB/người dùng)." };
  }

  const { data, error } = await supabase
    .from("personal_documents")
    .insert({
      id: documentId,
      user_id: user.id,
      file_name: fileName,
      file_type: fileType,
      file_size: fileSize,
      storage_path: storagePath,
    })
    .select("id, user_id, file_name, file_type, file_size, storage_path, created_at")
    .single();

  if (error) {
    // Cleanup uploaded object if metadata insert fails.
    await supabase.storage.from(PERSONAL_DOCUMENTS_BUCKET).remove([storagePath]);
    return { error: `Không thể lưu metadata tài liệu: ${error.message}` };
  }

  revalidatePath("/dashboard/documents");
  return { data: data as PersonalDocument };
}

export async function getPersonalDocumentSignedUrl(input: {
  documentId: string;
  mode: "preview" | "download";
}): Promise<ActionOk<{ url: string; fileName: string; fileType: string }> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const { data: doc, error } = await supabase
    .from("personal_documents")
    .select("id, user_id, file_name, file_type, storage_path")
    .eq("id", input.documentId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (error || !doc) {
    return { error: "Không tìm thấy tài liệu hoặc bạn không có quyền truy cập." };
  }

  const { data: signed, error: signedError } = await supabase.storage
    .from(PERSONAL_DOCUMENTS_BUCKET)
    .createSignedUrl(doc.storage_path, 60 * 10, {
      download: input.mode === "download" ? doc.file_name : false,
    });

  if (signedError || !signed?.signedUrl) {
    return { error: `Không thể tạo liên kết truy cập: ${signedError?.message ?? "unknown error"}` };
  }

  return { data: { url: signed.signedUrl, fileName: doc.file_name, fileType: doc.file_type } };
}

export async function deletePersonalDocument(
  documentId: string,
): Promise<ActionOk<{ id: string }> | ActionError> {
  const auth = await requireUser();
  if (!auth.ok) return { error: auth.error };
  const { supabase, user } = auth;

  const { data: doc, error: findError } = await supabase
    .from("personal_documents")
    .select("id, user_id, storage_path")
    .eq("id", documentId)
    .eq("user_id", user.id)
    .maybeSingle();

  if (findError || !doc) {
    return { error: "Không tìm thấy tài liệu hoặc bạn không có quyền truy cập." };
  }

  const { error: storageError } = await supabase.storage
    .from(PERSONAL_DOCUMENTS_BUCKET)
    .remove([doc.storage_path]);

  if (storageError) {
    return { error: `Không thể xóa tệp trong kho lưu trữ: ${storageError.message}` };
  }

  const { error: deleteError } = await supabase
    .from("personal_documents")
    .delete()
    .eq("id", documentId)
    .eq("user_id", user.id);

  if (deleteError) {
    return { error: `Đã xóa tệp nhưng không thể xóa metadata: ${deleteError.message}` };
  }

  revalidatePath("/dashboard/documents");
  return { data: { id: documentId } };
}
