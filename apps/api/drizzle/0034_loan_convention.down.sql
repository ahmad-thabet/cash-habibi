ALTER TABLE "accounts" DROP COLUMN "loan_convention";
ALTER TABLE "accounts" DROP CONSTRAINT IF EXISTS "accounts_loan_convention_check";
