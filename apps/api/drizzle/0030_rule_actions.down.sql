ALTER TABLE "import_rules" DROP CONSTRAINT IF EXISTS "import_rules_payee_id_fkey";
ALTER TABLE "import_rules" DROP CONSTRAINT IF EXISTS "import_rules_tag_id_fkey";
ALTER TABLE "import_rules" DROP COLUMN IF EXISTS "split_spec";
ALTER TABLE "import_rules" DROP COLUMN IF EXISTS "payee_id";
ALTER TABLE "import_rules" DROP COLUMN IF EXISTS "tag_id";
ALTER TABLE "import_rules" DROP COLUMN IF EXISTS "action";
ALTER TABLE "import_rules" ALTER COLUMN "category_id" SET NOT NULL;
