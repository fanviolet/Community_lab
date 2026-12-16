"use client";

import { useEffect, useState } from "react";
import { Download, FileText, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getPersonalDocumentKind } from "@/lib/personal-documents/constants";
import type { PersonalDocument } from "@/types/personal-document";

interface DocumentPreviewDialogProps {
  document: PersonalDocument | null;
  signedUrl: string | null;
  loading: boolean;
  error: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDownload: (doc: PersonalDocument) => void;
}

export function DocumentPreviewDialog({
  document: doc,
  signedUrl,
  loading,
  error,
  open,
  onOpenChange,
  onDownload,
}: DocumentPreviewDialogProps) {
  const [textContent, setTextContent] = useState<string>("");
  const [textLoading, setTextLoading] = useState(false);
  const [textError, setTextError] = useState<string | null>(null);

  const kind = doc ? getPersonalDocumentKind(doc.file_type, doc.file_name) : "unsupported";

  useEffect(() => {
    let cancelled = false;
    async function loadText() {
      if (!open || !doc || !signedUrl || kind !== "text") {
        setTextContent("");
        setTextError(null);
        setTextLoading(false);
        return;
      }
      setTextLoading(true);
      setTextError(null);
      try {
        const res = await fetch(signedUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        if (!cancelled) setTextContent(text);
      } catch (e) {
        if (!cancelled) setTextError("Không thể tải nội dung tệp văn bản.");
      } finally {
        if (!cancelled) setTextLoading(false);
      }
    }
    loadText();
    return () => {
      cancelled = true;
    };
  }, [open, doc?.id, signedUrl, kind]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        <DialogHeader>
          <DialogTitle className="pr-8 break-words">{doc?.file_name ?? "Xem tài liệu"}</DialogTitle>
          <DialogDescription>
            {doc ? "Xem trước tài liệu của bạn. Tệp riêng tư chỉ dành cho tài khoản này." : ""}
          </DialogDescription>
        </DialogHeader>

        {doc && (
          <div className="space-y-4">
            <div className="flex justify-end">
              <Button variant="outline" size="sm" onClick={() => onDownload(doc)}>
                <Download className="mr-2 size-4" />
                Tải xuống
              </Button>
            </div>

            <div className="min-h-[200px] rounded-lg border border-border bg-muted/20 p-3">
              {loading && (
                <div className="flex h-[300px] items-center justify-center text-muted-foreground">
                  <Loader2 className="mr-2 size-5 animate-spin" />
                  Đang tạo liên kết xem trước...
                </div>
              )}

              {!loading && error && (
                <div className="rounded-md border border-destructive/20 bg-destructive/10 p-4 text-sm text-destructive">
                  {error}
                </div>
              )}

              {!loading && !error && signedUrl && kind === "image" && (
                <div className="flex max-h-[70vh] items-center justify-center overflow-auto">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={signedUrl}
                    alt={doc.file_name}
                    className="max-h-[68vh] w-auto max-w-full rounded object-contain"
                  />
                </div>
              )}

              {!loading && !error && signedUrl && kind === "pdf" && (
                <iframe
                  src={signedUrl}
                  title={doc.file_name}
                  className="h-[70vh] w-full rounded border-0 bg-white"
                />
              )}

              {!loading && !error && signedUrl && kind === "text" && (
                <div className="max-h-[70vh] overflow-auto rounded bg-background p-4">
                  {textLoading ? (
                    <div className="flex items-center text-sm text-muted-foreground">
                      <Loader2 className="mr-2 size-4 animate-spin" />
                      Đang tải nội dung...
                    </div>
                  ) : textError ? (
                    <p className="text-sm text-destructive">{textError}</p>
                  ) : (
                    <pre className="whitespace-pre-wrap break-words text-sm text-foreground font-sans">
                      {textContent || "(Tệp trống)"}
                    </pre>
                  )}
                </div>
              )}

              {!loading && !error && kind === "unsupported" && (
                <div className="flex h-[260px] flex-col items-center justify-center gap-3 text-center">
                  <div className="rounded-full bg-muted p-3">
                    <FileText className="size-6 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="font-medium text-foreground">Không hỗ trợ xem trước định dạng này</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Tệp DOCX hiện chưa hỗ trợ xem trước trong trình duyệt. Vui lòng tải xuống để xem.
                    </p>
                  </div>
                  <Button variant="outline" onClick={() => onDownload(doc)}>
                    <Download className="mr-2 size-4" />
                    Tải xuống
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
