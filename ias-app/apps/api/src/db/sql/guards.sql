-- Integrity guards that must hold no matter which code path writes to the
-- database. Applied after every migration run (idempotent).

-- 1. The audit log is append-only.
CREATE OR REPLACE FUNCTION ias_forbid_change() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION ias_forbid_change();

DROP TRIGGER IF EXISTS job_events_append_only ON job_events;
CREATE TRIGGER job_events_append_only BEFORE UPDATE ON job_events
  FOR EACH ROW EXECUTE FUNCTION ias_forbid_change();

-- 2. A signed (locked) estimate can't be changed or deleted. Only these
--    columns may still change: status (approved -> invoiced flows), viewed_at,
--    internal_notes, updated_at.
CREATE OR REPLACE FUNCTION ias_guard_locked_estimate() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked THEN
      RAISE EXCEPTION 'Signed estimate % cannot be deleted', OLD.number USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.locked AND (
       NEW.locked IS DISTINCT FROM OLD.locked
    OR NEW.snapshot IS DISTINCT FROM OLD.snapshot
    OR NEW.snapshot_sha256 IS DISTINCT FROM OLD.snapshot_sha256
    OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
    OR NEW.signed_by_name IS DISTINCT FROM OLD.signed_by_name
    OR NEW.signed_by_portal_user_id IS DISTINCT FROM OLD.signed_by_portal_user_id
    OR NEW.signed_via IS DISTINCT FROM OLD.signed_via
    OR NEW.signature_attachment_id IS DISTINCT FROM OLD.signature_attachment_id
    OR NEW.signer_ip IS DISTINCT FROM OLD.signer_ip
    OR NEW.signer_user_agent IS DISTINCT FROM OLD.signer_user_agent
    OR NEW.approved_option_id IS DISTINCT FROM OLD.approved_option_id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.property_id IS DISTINCT FROM OLD.property_id
    OR NEW.title IS DISTINCT FROM OLD.title
    OR NEW.message IS DISTINCT FROM OLD.message
  ) THEN
    RAISE EXCEPTION 'Signed estimate % is sealed and cannot be modified', OLD.number USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS estimates_locked_guard ON estimates;
CREATE TRIGGER estimates_locked_guard BEFORE UPDATE OR DELETE ON estimates
  FOR EACH ROW EXECUTE FUNCTION ias_guard_locked_estimate();

CREATE OR REPLACE FUNCTION ias_guard_locked_estimate_option() RETURNS trigger AS $$
DECLARE
  est_id uuid;
BEGIN
  est_id := COALESCE(NEW.estimate_id, OLD.estimate_id);
  IF EXISTS (SELECT 1 FROM estimates WHERE id = est_id AND locked) THEN
    RAISE EXCEPTION 'Options of a signed estimate cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS estimate_options_locked_guard ON estimate_options;
CREATE TRIGGER estimate_options_locked_guard BEFORE INSERT OR UPDATE OR DELETE ON estimate_options
  FOR EACH ROW EXECUTE FUNCTION ias_guard_locked_estimate_option();

CREATE OR REPLACE FUNCTION ias_guard_locked_estimate_line() RETURNS trigger AS $$
DECLARE
  opt_id uuid;
BEGIN
  opt_id := COALESCE(NEW.option_id, OLD.option_id);
  IF EXISTS (
    SELECT 1 FROM estimate_options o JOIN estimates e ON e.id = o.estimate_id
    WHERE o.id = opt_id AND e.locked
  ) THEN
    RAISE EXCEPTION 'Lines of a signed estimate cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS estimate_lines_locked_guard ON estimate_lines;
CREATE TRIGGER estimate_lines_locked_guard BEFORE INSERT OR UPDATE OR DELETE ON estimate_lines
  FOR EACH ROW EXECUTE FUNCTION ias_guard_locked_estimate_line();

-- 3. Invoice lines can only change while the invoice is a draft.
CREATE OR REPLACE FUNCTION ias_guard_invoice_line() RETURNS trigger AS $$
DECLARE
  inv_id uuid;
BEGIN
  inv_id := COALESCE(NEW.invoice_id, OLD.invoice_id);
  IF EXISTS (SELECT 1 FROM invoices WHERE id = inv_id AND status <> 'draft') THEN
    RAISE EXCEPTION 'Lines of an issued invoice cannot be changed' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS invoice_lines_guard ON invoice_lines;
CREATE TRIGGER invoice_lines_guard BEFORE INSERT OR UPDATE OR DELETE ON invoice_lines
  FOR EACH ROW EXECUTE FUNCTION ias_guard_invoice_line();

-- 4. Money columns are never negative where that makes no sense.
DO $$ BEGIN
  ALTER TABLE invoices ADD CONSTRAINT invoices_amounts_check
    CHECK (total_cents >= 0 AND amount_paid_cents >= 0 AND tax_cents >= 0 AND items_cents >= 0 AND fees_cents >= 0 AND discount_cents >= 0);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE payments ADD CONSTRAINT payments_amounts_check
    CHECK (amount_cents > 0 AND refunded_cents >= 0 AND refunded_cents <= amount_cents);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE price_book_items ADD CONSTRAINT price_book_items_amounts_check
    CHECK (unit_price_cents >= 0 AND (unit_cost_cents IS NULL OR unit_cost_cents >= 0));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
  ALTER TABLE jobs ADD CONSTRAINT jobs_window_check
    CHECK (scheduled_end IS NULL OR scheduled_start IS NULL OR scheduled_end > scheduled_start);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
