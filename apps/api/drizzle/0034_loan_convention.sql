ALTER TABLE "accounts" ADD COLUMN "loan_convention" text DEFAULT 'monthly-12' NOT NULL;
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_loan_convention_check" CHECK ("loan_convention" IN ('monthly-12','daily-365'));
