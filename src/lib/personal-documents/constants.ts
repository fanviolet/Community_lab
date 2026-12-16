export const PERSONAL_DOCUMENTS_BUCKET = "personal-documents";

export const PERSONAL_DOCUMENT_MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB
export const PERSONAL_DOCUMENT_MAX_USER_STORAGE_BYTES = 100 * 1024 * 1024; // 100 MB

export const PERSONAL_DOCUMENT_ACCEPT =
  ".jpg,.jpeg,.png,.webp,.txt,.pdf,.docx,image/jpeg,image/png,image/webp,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export const ALLOWED_PERSONAL_DOCUMENT_TYPES: Record<
  string,
  { extensions: string[]; label: string }
> = {
  "image/jpeg": { extensions: ["jpg", "jpeg"], label: "JPG" },
  "image/png": { extensions: ["png"], label: "PNG" },
  "image/webp": { extensions: ["webp"], label: "WEBP" },
  "text/plain": { extensions: ["txt"], label: "TXT" },
  "application/pdf": { extensions: ["pdf"], label: "PDF" },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    extensions: ["docx"],
    label: "DOCX",
  },
};

export function getFileExtension(fileName: string): string {
  const parts = fileName.toLowerCase().split(".");
  return parts.length > 1 ? (parts.pop() ?? "") : "";
}

export function isAllowedPersonalDocument(fileName: string, mimeType: string): boolean {
  const ext = getFileExtension(fileName);
  const rule = ALLOWED_PERSONAL_DOCUMENT_TYPES[mimeType];
  if (!rule) return false;
  return rule.extensions.includes(ext);
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const exponent = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[exponent]}`;
}

export function sanitizeFileName(fileName: string): string {
  const trimmed = fileName.trim().replace(/[\/]/g, "-");
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._ -]/g, "_").replace(/\s+/g, " ");
  return cleaned.slice(0, 255) || "document";
}

export function isPreviewablePersonalDocument(mimeType: string, fileName: string): boolean {
  const ext = getFileExtension(fileName);
  if (mimeType.startsWith("image/")) return ["jpg", "jpeg", "png", "webp"].includes(ext);
  if (mimeType === "application/pdf") return ext === "pdf";
  if (mimeType === "text/plain") return ext === "txt";
  return false;
}

export function getPersonalDocumentKind(
  mimeType: string,
  fileName: string,
): "image" | "pdf" | "text" | "unsupported" {
  const ext = getFileExtension(fileName);
  if (mimeType.startsWith("image/") && ["jpg", "jpeg", "png", "webp"].includes(ext)) {
    return "image";
  }
  if (mimeType === "application/pdf" && ext === "pdf") return "pdf";
  if (mimeType === "text/plain" && ext === "txt") return "text";
  return "unsupported";
}
