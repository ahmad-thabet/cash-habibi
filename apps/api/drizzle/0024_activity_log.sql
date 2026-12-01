CREATE TABLE "activity_log" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"action" text NOT NULL,
	"actor" text DEFAULT 'user' NOT NULL,
	"actor_ref" uuid,
	"before" jsonb,
	"after" jsonb,
	CONSTRAINT "activity_log_action_check" CHECK (action = ANY (ARRAY['create'::text, 'update'::text, 'delete'::text])),
	CONSTRAINT "activity_log_actor_check" CHECK (actor = ANY (ARRAY['user'::text, 'import'::text]))
);
--> statement-breakpoint
ALTER TABLE "activity_log" ADD CONSTRAINT "activity_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_log_user_created_idx" ON "activity_log" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_log_created_idx" ON "activity_log" USING btree ("created_at");--> statement-breakpoint
CREATE FUNCTION "ledger_activity"() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE
  entity text := TG_ARGV[0];
  skip text[] := ARRAY['created_at', 'updated_at'];
  o jsonb;
  n jsonb;
  b jsonb := '{}'::jsonb;
  a jsonb := '{}'::jsonb;
  k text;
  uid uuid;
  eid uuid;
  who text := 'user';
  ref uuid;
BEGIN
  -- A full restore wipes and reloads the user's data: it sets this flag so the log is not flooded.
  IF current_setting('ledger.skip_activity', true) = 'on' THEN
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    o := to_jsonb(OLD) - skip;
    uid := (o->>'user_id')::uuid;
    eid := (o->>'id')::uuid;
    b := o;
  ELSIF TG_OP = 'INSERT' THEN
    n := to_jsonb(NEW) - skip;
    uid := (n->>'user_id')::uuid;
    eid := (n->>'id')::uuid;
    a := n;
    IF entity = 'transaction' AND n->>'import_batch_id' IS NOT NULL THEN
      who := 'import';
      ref := (n->>'import_batch_id')::uuid;
    END IF;
  ELSE
    o := to_jsonb(OLD) - skip;
    n := to_jsonb(NEW) - skip;
    uid := (n->>'user_id')::uuid;
    eid := (n->>'id')::uuid;
    FOR k IN SELECT jsonb_object_keys(n) LOOP
      IF n->k IS DISTINCT FROM o->k THEN
        b := b || jsonb_build_object(k, o->k);
        a := a || jsonb_build_object(k, n->k);
      END IF;
    END LOOP;
    IF a = '{}'::jsonb THEN
      RETURN NEW;
    END IF;
  END IF;
  -- A user being deleted cascades to their rows: nothing to log for them.
  IF NOT EXISTS (SELECT 1 FROM "users" WHERE "id" = uid) THEN
    RETURN NULL;
  END IF;
  INSERT INTO "activity_log" ("id", "user_id", "entity_type", "entity_id", "action", "actor", "actor_ref", "before", "after")
  VALUES (
    gen_random_uuid(), uid, entity, eid,
    CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'DELETE' THEN 'delete' ELSE 'update' END,
    who, ref,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE b END,
    CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE a END
  );
  RETURN NULL;
END
$fn$;
--> statement-breakpoint
CREATE TRIGGER "transactions_activity" AFTER INSERT OR UPDATE OR DELETE ON "transactions" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('transaction');--> statement-breakpoint
CREATE TRIGGER "accounts_activity" AFTER INSERT OR UPDATE OR DELETE ON "accounts" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('account');--> statement-breakpoint
CREATE TRIGGER "categories_activity" AFTER INSERT OR UPDATE OR DELETE ON "categories" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('category');--> statement-breakpoint
CREATE TRIGGER "budgets_activity" AFTER INSERT OR UPDATE OR DELETE ON "budgets" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('budget');--> statement-breakpoint
CREATE TRIGGER "scheduled_payments_activity" AFTER INSERT OR UPDATE OR DELETE ON "scheduled_payments" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('scheduled_payment');--> statement-breakpoint
CREATE TRIGGER "investment_events_activity" AFTER INSERT OR UPDATE OR DELETE ON "investment_events" FOR EACH ROW EXECUTE FUNCTION "ledger_activity"('investment_event');
