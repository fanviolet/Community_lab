export const PERSONAL_DOCUMENT_ALLOWED_EXTENSIONS = [
  "jpg",
  "jpeg",
  "png",
  "webp",
  "txt",
  "pdf",
  "docx",
] as const;

export type PersonalDocumentExtension =
  (typeof PERSONAL_DOCUMENT_ALLOWED_EXTENSIONS)[number];

export interface PersonalDocument {
  id: string;
  user_id: string;
  file_name: string;
  file_type: string;
  file_size: number;
  storage_path: string;
  created_at: string;
}

export type PersonalDocumentListItem = PersonalDocument;

export interface StorageUsageSummary {
  usedBytes: number;
  limitBytes: number;
  remainingBytes: number;
}
