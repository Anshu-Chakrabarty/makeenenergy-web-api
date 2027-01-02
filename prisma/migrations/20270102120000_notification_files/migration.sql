-- Custom notice attachments. Kept until the notice is sent, then available to recipients and Admin.
CREATE TABLE "notification_files" (
    "id" UUID NOT NULL,
    "notification_id" UUID,
    "content" BYTEA NOT NULL,
    "file_name" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(100) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "sha256" CHAR(64) NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "uploaded_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "notification_files_size" CHECK ("size_bytes" BETWEEN 1 AND 10485760),
    CONSTRAINT "notification_files_mime" CHECK ("mime_type" IN (
      'application/pdf',
      'image/jpeg',
      'image/png',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )),
    CONSTRAINT "notification_files_sha256_hex" CHECK ("sha256" ~ '^[0-9a-f]{64}$')
);

CREATE INDEX "notification_files_notification_id_idx" ON "notification_files"("notification_id");
CREATE INDEX "notification_files_uploaded_by_id_idx" ON "notification_files"("uploaded_by_id");

ALTER TABLE "notification_files"
  ADD CONSTRAINT "notification_files_notification_id_fkey"
  FOREIGN KEY ("notification_id") REFERENCES "notifications"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
