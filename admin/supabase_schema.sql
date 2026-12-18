-- ══════════════════════════════════════════════════════════════════════════════
-- MinimalPOS · Licensing Supabase Schema
-- Run this in the Supabase SQL Editor (Dashboard → SQL Editor → New query)
--
-- Model: a license is keyed on the store's own PIB (tax ID) - not a separate
-- license key - since every store already has one and it's already in
-- config.py's STORE_CONFIG. The app checks in at most once per calendar day
-- (see LicenseService in pos_business_logic.py); when invalid/expired it
-- keeps working but falls back to Serbia's "Training" (non-fiscal) receipt
-- mode instead of blocking the sale.
-- ══════════════════════════════════════════════════════════════════════════════

-- ── CUSTOMERS (stores) ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS customers (
  id         UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  name       TEXT        NOT NULL,
  email      TEXT        UNIQUE NOT NULL,
  company    TEXT,
  pib        TEXT,
  phone      TEXT,
  notes      TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ── LICENSES ──────────────────────────────────────────────────────────────────
-- You create/renew a row here when a store pays. The app checks it in by PIB.
CREATE TABLE IF NOT EXISTS licenses (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  pib         TEXT        UNIQUE NOT NULL,   -- the store's PIB (config.py STORE_CONFIG.pib)
  customer_id UUID        REFERENCES customers(id) ON DELETE SET NULL,
  type        TEXT        NOT NULL DEFAULT 'monthly' CHECK (type IN ('monthly','yearly')),
  expires_at  TIMESTAMPTZ,
  active      BOOLEAN     NOT NULL DEFAULT TRUE,
  -- Paid add-ons for this store, on top of the base POS. Keys the app looks
  -- at: quantities, tables, multi_cashier, b2b, hidden_mode. Missing/false =
  -- not included (an existing license with no features set defaults to the
  -- base tier).
  features    JSONB       NOT NULL DEFAULT '{}'::jsonb,
  -- Which product the store bought - decided here, not editable by the
  -- store itself (config.py's own store_type is only a local fallback, used
  -- when this check hasn't run yet/fails - see check_license() below and
  -- GET /api/settings in pos_api.py).
  store_type  TEXT        NOT NULL DEFAULT 'shop' CHECK (store_type IN ('shop','restaurant')),
  notes       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe to re-run on a project that already has this table from before
-- store_type existed - CREATE TABLE above is a no-op there, this adds the
-- missing column (existing rows default to 'shop').
ALTER TABLE licenses ADD COLUMN IF NOT EXISTS store_type TEXT NOT NULL DEFAULT 'shop' CHECK (store_type IN ('shop','restaurant'));

-- ── CHECK LOG ─────────────────────────────────────────────────────────────────
-- One row per daily check-in (not per sale) - lets you see which stores are
-- actively running MinimalPOS and when each last checked in.
CREATE TABLE IF NOT EXISTS license_checks (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  pib         TEXT        NOT NULL REFERENCES licenses(pib) ON DELETE CASCADE,
  checked_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  app_version TEXT
);

-- ── UPDATED_AT TRIGGER ────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

CREATE OR REPLACE TRIGGER licenses_updated_at
  BEFORE UPDATE ON licenses
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ── ROW LEVEL SECURITY ────────────────────────────────────────────────────────
ALTER TABLE customers       ENABLE ROW LEVEL SECURITY;
ALTER TABLE licenses        ENABLE ROW LEVEL SECURITY;
ALTER TABLE license_checks  ENABLE ROW LEVEL SECURITY;

-- Admin (authenticated, via the admin/ panel) has full access to everything.
-- CREATE POLICY has no IF NOT EXISTS - drop-then-create so re-running this
-- file on a project that already ran it (e.g. for a later schema update)
-- doesn't fail with "policy already exists".
DROP POLICY IF EXISTS "admin_customers" ON customers;
DROP POLICY IF EXISTS "admin_licenses"  ON licenses;
DROP POLICY IF EXISTS "admin_checks"    ON license_checks;
CREATE POLICY "admin_customers" ON customers      FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "admin_licenses"  ON licenses       FOR ALL TO authenticated USING (true) WITH CHECK (true);
CREATE POLICY "admin_checks"    ON license_checks FOR ALL TO authenticated USING (true) WITH CHECK (true);

-- Anon (the MinimalPOS app itself) can only call the RPC below - no direct table access

-- ── RPC: check_license ────────────────────────────────────────────────────────
-- Called by LicenseService at most once per calendar day. Validates the PIB
-- and logs the check-in as a side effect, in one round trip.
-- Returns { valid:true, type, expires_at, customer, features, store_type } or { valid:false, reason }
CREATE OR REPLACE FUNCTION check_license(pib_in TEXT, app_ver TEXT DEFAULT NULL)
RETURNS JSON LANGUAGE plpgsql SECURITY DEFINER AS $$
DECLARE
  lic RECORD;
  result JSON;
BEGIN
  SELECT l.type, l.expires_at, l.active, l.features, l.store_type,
         c.name AS customer_name, c.company AS customer_company
  INTO   lic
  FROM   licenses l
  LEFT JOIN customers c ON c.id = l.customer_id
  WHERE  l.pib = pib_in;

  IF NOT FOUND THEN
    RETURN '{"valid":false,"reason":"not_found"}'::JSON;
  END IF;

  INSERT INTO license_checks (pib, app_version) VALUES (pib_in, app_ver);

  IF NOT lic.active THEN
    RETURN '{"valid":false,"reason":"inactive"}'::JSON;
  END IF;

  IF lic.expires_at IS NOT NULL AND lic.expires_at < NOW() THEN
    RETURN '{"valid":false,"reason":"expired"}'::JSON;
  END IF;

  RETURN json_build_object(
    'valid',      true,
    'type',       lic.type,
    'expires_at', lic.expires_at,
    'customer',   COALESCE(lic.customer_company, lic.customer_name),
    'features',   COALESCE(lic.features, '{}'::jsonb),
    'store_type', lic.store_type
  );
END;
$$;

-- Allow anon (the app, authenticated only by already knowing its own PIB) to call it
GRANT EXECUTE ON FUNCTION check_license(TEXT, TEXT) TO anon;
