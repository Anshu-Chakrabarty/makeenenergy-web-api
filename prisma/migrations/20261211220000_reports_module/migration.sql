-- AlterEnum (IF NOT EXISTS so re-applies / manual backfills are safe)
ALTER TYPE "Module" ADD VALUE IF NOT EXISTS 'REPORTS';
