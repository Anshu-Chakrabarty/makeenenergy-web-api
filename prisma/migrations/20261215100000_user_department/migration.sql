-- Employee Directory departments (Facility Management / Service Management / Helpdesk).
CREATE TYPE "Department" AS ENUM ('FACILITY_MANAGEMENT', 'SERVICE_MANAGEMENT', 'HELPDESK');

ALTER TABLE "users"
  ADD COLUMN "department" "Department" NOT NULL DEFAULT 'FACILITY_MANAGEMENT';

CREATE INDEX "users_department_idx" ON "users"("department");
