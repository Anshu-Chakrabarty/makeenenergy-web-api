-- Add expanded AuditFrequency enum values for the Audit form.
ALTER TYPE "AuditFrequency" ADD VALUE IF NOT EXISTS 'MONTHS_1';
ALTER TYPE "AuditFrequency" ADD VALUE IF NOT EXISTS 'MONTHS_6';
ALTER TYPE "AuditFrequency" ADD VALUE IF NOT EXISTS 'YEARS_2';
ALTER TYPE "AuditFrequency" ADD VALUE IF NOT EXISTS 'YEARS_3';
ALTER TYPE "AuditFrequency" ADD VALUE IF NOT EXISTS 'YEARS_4';
