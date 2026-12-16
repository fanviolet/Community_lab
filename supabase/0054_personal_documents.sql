-- ============================================================================
-- 0054_personal_documents.sql
-- Personal document storage module (MVP)
-- - New isolated table: public.personal_documents
-- - New private bucket: personal-documents
-- - RLS for table + storage.objects
-- ============================================================================

-- ----------------------------------------------------------------------------
-- Table
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.personal_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  file_type TEXT NOT NULL,
  file_size BIGINT NOT NULL CHECK (file_size > 0),
  storage_path TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT personal_documents_file_name_length CHECK (char_length(file_name) BETWEEN 1 AND 255),
  CONSTRAINT personal_documents_storage_path_not_empty CHECK (char_length(storage_path) > 0)
);

CREATE INDEX IF NOT EXISTS personal_documents_user_id_created_at_idx
  ON public.personal_documents (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS personal_documents_user_id_idx
  ON public.personal_documents (user_id);

ALTER TABLE public.personal_documents ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- Table RLS (owner only)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can view own personal documents" ON public.personal_documents;
CREATE POLICY "Users can view own personal documents"
  ON public.personal_documents
  FOR SELECT
  TO authenticated
  USING (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can insert own personal documents" ON public.personal_documents;
CREATE POLICY "Users can insert own personal documents"
  ON public.personal_documents
  FOR INSERT
  TO authenticated
  WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "Users can delete own personal documents" ON public.personal_documents;
CREATE POLICY "Users can delete own personal documents"
  ON public.personal_documents
  FOR DELETE
  TO authenticated
  USING (user_id = auth.uid());

-- No UPDATE policy in MVP (no edit/rename feature).

-- ----------------------------------------------------------------------------
-- Private storage bucket
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('personal-documents', 'personal-documents', false, 10485760)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit;

-- ----------------------------------------------------------------------------
-- Storage RLS (owner folder only: <user_id>/...)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users can read own personal documents objects" ON storage.objects;
CREATE POLICY "Users can read own personal documents objects"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'personal-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users can upload own personal documents objects" ON storage.objects;
CREATE POLICY "Users can upload own personal documents objects"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'personal-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS "Users can delete own personal documents objects" ON storage.objects;
CREATE POLICY "Users can delete own personal documents objects"
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'personal-documents'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );
