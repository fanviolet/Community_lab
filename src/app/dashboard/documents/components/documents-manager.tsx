"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Eye,
  FileText,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import {
  PERSONAL_DOCUMENT_ACCEPT,
  PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES,
  PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES,
  PERSONAL_DOCUMENTS_BUCKET,
  formatBytes,
  getFileExtension,
  isAllowedPersonalDocument,
} from "@/lib/personal-documents/constants";
import type { PersonalDocument, StorageUsageSummary } from "@/types/personal-document";

import {
  createPersonalDocumentUploadIntent,
  deletePersonalDocument,
  finalizePersonalDocumentUpload,
  getPersonalDocumentSignedUrl,
} from "../actions";
import { DocumentPreviewDialog } from "./document-preview-dialog";
import { StorageUsageBar } from "./storage-usage-bar";

interface DocumentsManagerProps {
  initialDocuments: PersonalDocument[];
  initialUsage: StorageUsageSummary;
}

function getTypeLabel(mimeType: string, fileName: string): string {
  const ext = getFileExtension(fileName).toUpperCase();
  if (ext) return ext;
  if (mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "DOCX";
  if (mimeType === "text/plain") return "TXT";
  if (mimeType === "application/pdf") return "PDF";
  if (mimeType.startsWith("image/")) return "IMAGE";
  return "FILE";
}

function formatDate(value: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("vi-VN");
}

export function DocumentsManager({ initialDocuments, initialUsage }: DocumentsManagerProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [documents, setDocuments] = useState<PersonalDocument[]>(initialDocuments);
  const [usage, setUsage] = useState<StorageUsageSummary>(initialUsage);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [previewDoc, setPreviewDoc] = useState<PersonalDocument | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const sortedDocuments = useMemo(
    () => [...documents].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at)),
    [documents],
  );

  function syncUsage(nextDocuments: PersonalDocument[]) {
    const usedBytes = nextDocuments.reduce((sum, doc) => sum + Number(doc.file_size || 0), 0);
    setUsage({
      usedBytes,
      limitBytes: PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES,
      remainingBytes: Math.max(0, PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES - usedBytes),
    });
  }

  async function handleUpload(file: File) {
    if (!file) return;

    // Client-side validation (server also validates).
    if (file.size <= 0) {
      toast.error("Tệp không hợp lệ.");
      return;
    }
    if (file.size > PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES) {
      toast.error("Tệp vượt quá giới hạn 10 MB.");
      return;
    }
    if (!isAllowedPersonalDocument(file.name, file.type)) {
      toast.error("Định dạng không hỗ trợ. Chỉ nhận JPG, JPEG, PNG, WEBP, TXT, PDF, DOCX.");
      return;
    }
    const usedBytes = documents.reduce((sum, d) => sum + Number(d.file_size || 0), 0);
    if (usedBytes + file.size > PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES) {
      toast.error("Không đủ dung lượng lưu trữ (giới hạn 100 MB/người dùng).");
      return;
    }

    setUploading(true);
    try {
      const intent = await createPersonalDocumentUploadIntent({
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
      });
      if ("error" in intent) {
        toast.error(intent.error);
        return;
      }

      const supabase = createClient();
      const { error: uploadError } = await supabase.storage
        .from(PERSONAL_DOCUMENTS_BUCKET)
        .uploadToSignedUrl(intent.data.storagePath, intent.data.token, file, {
          contentType: file.type,
        });

      if (uploadError) {
        toast.error(`Tải lên thất bại: ${uploadError.message}`);
        return;
      }

      const finalized = await finalizePersonalDocumentUpload({
        documentId: intent.data.documentId,
        storagePath: intent.data.storagePath,
        fileName: file.name,
        fileType: file.type,
        fileSize: file.size,
      });

      if ("error" in finalized) {
        toast.error(finalized.error);
        // Best-effort cleanup of orphaned object when metadata save fails.
        await supabase.storage.from(PERSONAL_DOCUMENTS_BUCKET).remove([intent.data.storagePath]);
        return;
      }

      const next = [finalized.data, ...documents];
      setDocuments(next);
      syncUsage(next);
      toast.success("Tải tài liệu lên thành công.");
      startTransition(() => router.refresh());
    } catch (e) {
      console.error(e);
      toast.error("Có lỗi xảy ra khi tải tài liệu lên.");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDownload(doc: PersonalDocument) {
    const res = await getPersonalDocumentSignedUrl({ documentId: doc.id, mode: "download" });
    if ("error" in res) {
      toast.error(res.error);
      return;
    }
    const a = document.createElement("a");
    a.href = res.data.url;
    a.download = doc.file_name;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function handlePreview(doc: PersonalDocument) {
    setPreviewDoc(doc);
    setPreviewUrl(null);
    setPreviewError(null);
    setPreviewLoading(true);
    const res = await getPersonalDocumentSignedUrl({ documentId: doc.id, mode: "preview" });
    if ("error" in res) {
      setPreviewError(res.error ?? "Không thể tạo liên kết xem trước.");
      setPreviewLoading(false);
      return;
    }
    setPreviewUrl(res.data.url);
    setPreviewLoading(false);
  }

  async function handleDelete(doc: PersonalDocument) {
    const ok = window.confirm(`Xóa tài liệu "${doc.file_name}"? Hành động này không thể hoàn tác.`);
    if (!ok) return;
    setDeletingId(doc.id);
    try {
      const res = await deletePersonalDocument(doc.id);
      if ("error" in res) {
        toast.error(res.error);
        return;
      }
      const next = documents.filter((d) => d.id !== doc.id);
      setDocuments(next);
      syncUsage(next);
      if (previewDoc?.id === doc.id) {
        setPreviewDoc(null);
        setPreviewUrl(null);
      }
      toast.success("Đã xóa tài liệu.");
      startTransition(() => router.refresh());
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Tải lên tài liệu</CardTitle>
          <CardDescription>
            Hỗ trợ JPG, JPEG, PNG, WEBP, TXT, PDF, DOCX. Tối đa 10 MB/tệp và 100 MB/người dùng.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Input
              ref={fileInputRef}
              type="file"
              accept={PERSONAL_DOCUMENT_ACCEPT}
              disabled={uploading}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleUpload(file);
              }}
              className="max-w-md"
            />
            <Button
              type="button"
              variant="outline"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? <Loader2 className="mr-2 size-4 animate-spin" /> : <Upload className="mr-2 size-4" />}
              {uploading ? "Đang tải lên..." : "Chọn tài liệu"}
            </Button>
          </div>
          <StorageUsageBar usage={usage} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Tài liệu của tôi</CardTitle>
          <CardDescription>
            Chỉ bạn mới có thể xem và quản lý các tài liệu này.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {sortedDocuments.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border px-6 py-10 text-center">
              <div className="mx-auto mb-3 flex size-10 items-center justify-center rounded-full bg-muted">
                <FileText className="size-5 text-muted-foreground" />
              </div>
              <p className="font-medium text-foreground">Chưa có tài liệu nào</p>
              <p className="mt-1 text-sm text-muted-foreground">
                Tải lên tài liệu đầu tiên để lưu trữ cá nhân an toàn.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {sortedDocuments.map((doc) => {
                const isImage = doc.file_type.startsWith("image/");
                return (
                  <div
                    key={doc.id}
                    className="flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-start gap-3">
                      <div className="mt-0.5 rounded-md bg-muted p-2 text-muted-foreground">
                        {isImage ? <ImageIcon className="size-4" /> : <FileText className="size-4" />}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-medium text-foreground" title={doc.file_name}>
                          {doc.file_name}
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <Badge variant="outline" className="font-normal">
                            {getTypeLabel(doc.file_type, doc.file_name)}
                          </Badge>
                          <span>{formatBytes(Number(doc.file_size))}</span>
                          <span>•</span>
                          <span>{formatDate(doc.created_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handlePreview(doc)}
                        disabled={uploading || deletingId === doc.id}
                      >
                        <Eye className="mr-2 size-4" />
                        Xem
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDownload(doc)}
                        disabled={uploading || deletingId === doc.id}
                      >
                        <Download className="mr-2 size-4" />
                        Tải xuống
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void handleDelete(doc)}
                        disabled={uploading || deletingId === doc.id}
                        className="text-destructive hover:text-destructive"
                      >
                        {deletingId === doc.id ? (
                          <Loader2 className="mr-2 size-4 animate-spin" />
                        ) : (
                          <Trash2 className="mr-2 size-4" />
                        )}
                        Xóa
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <DocumentPreviewDialog
        document={previewDoc}
        signedUrl={previewUrl}
        loading={previewLoading}
        error={previewError}
        open={!!previewDoc}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewDoc(null);
            setPreviewUrl(null);
            setPreviewError(null);
          }
        }}
        onDownload={(doc) => void handleDownload(doc)}
      />

      {isPending && <span className="sr-only">Đang cập nhật...</span>}
    </div>
  );
}
