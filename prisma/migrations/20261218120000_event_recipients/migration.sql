-- Admin can choose who receives Daily & Monthly MIS, Daily Exception, License and Audit notices.
ALTER TABLE "notification_event_config"
  ADD COLUMN "custom_recipients" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recipient_all_roles" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "recipient_role_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "recipient_user_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "include_remind_list" BOOLEAN NOT NULL DEFAULT false;
