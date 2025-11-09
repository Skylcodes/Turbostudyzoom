-- Add parsed_text column to documents for storing extracted text
ALTER TABLE public.documents
ADD COLUMN IF NOT EXISTS parsed_text TEXT;

-- Optional: index for basic full-text search on parsed_text (safe to ignore if extension not available)
-- CREATE INDEX IF NOT EXISTS idx_documents_parsed_text ON public.documents USING GIN (to_tsvector('english', coalesce(parsed_text, '')));


