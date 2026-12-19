-- Store uploaded file bytes in Postgres. Older rows keep storage_key so they can still be read
-- from the previous object store until those bytes are copied into this column.
ALTER TABLE "attachments" ADD COLUMN "content" BYTEA;
