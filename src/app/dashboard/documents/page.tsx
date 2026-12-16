import { redirect } from "next/navigation";

import { getAuthSession } from "@/lib/auth/server";
import { PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES } from "@/lib/personal-documents/constants";
import type { StorageUsageSummary } from "@/types/personal-document";

import { getPersonalDocuments, getPersonalDocumentUsage } from "./actions";
import { DocumentsManager } from "./components/documents-manager";

export default async function PersonalDocumentsPage() {
  const { user } = await getAuthSession();

  if (!user) {
    redirect("/login");
  }

  const [documentsResult, usageResult] = await Promise.all([
    getPersonalDocuments(),
    getPersonalDocumentUsage(),
  ]);

  const documents = "data" in documentsResult ? documentsResult.data : [];
  const usage: StorageUsageSummary =
    "data" in usageResult
      ? usageResult.data
      : {
          usedBytes: 0,
          limitBytes: PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES,
          remainingBytes: PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES,
        };

  const loadError =
    "error" in documentsResult
      ? documentsResult.error
      : "error" in usageResult
        ? usageResult.error
        : null;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">Tài liệu của tôi</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Lưu trữ và quản lý tài liệu cá nhân của bạn một cách riêng tư.
        </p>
      </div>

      {loadError && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {loadError}
        </div>
      )}

      <DocumentsManager initialDocuments={documents} initialUsage={usage} />
    </div>
  );
}
