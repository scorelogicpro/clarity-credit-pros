#!/usr/bin/env node
/**
 * Provision a real staff account — Phase 2, item 5.
 *
 * OWNER-ONLY, run from the owner's machine (never in CI, never
 * from the app): it writes one staff account to the Supabase
 * staff_accounts table (migration 0017 must be applied first).
 * The account works after the next Render restart/redeploy, when
 * the app hydrates staff_accounts at startup.
 *
 *   SUPABASE_URL=https://<project>.supabase.co \
 *   SUPABASE_SERVICE_ROLE_KEY=<service-role key> \
 *   STAFF_EMAIL=case.manager@claritycreditpros.com \
 *   STAFF_NAME="Case Manager" \
 *   STAFF_ROLE=case_manager \
 *   STAFF_PASSWORD='<at least 12 characters>' \
 *   node scripts/provision-staff.mjs
 *
 * Rules:
 * - Every input comes from the environment — never from argv, so
 *   the password never appears in a shell history or process list.
 * - The password is hashed with scrypt (N=16384, r=8, p=1,
 *   64-byte key), the same format lib/staff/accounts.ts writes
 *   and verifies, stored as scrypt:<salt-hex>:<hash-hex>. The
 *   plaintext is never printed, logged, or stored anywhere.
 * - The id is a fresh UUID v4, written as both id and app_id, so
 *   the app and the table agree.
 * - STAFF_ROLE must be case_manager, compliance_reviewer, or
 *   administrator. There is no self-registration: this script is
 *   the only way to create an account, and it needs the
 *   service-role key, which only the owner holds.
 * - The script prints the account id, email, name, and role —
 *   never the password or the hash.
 */

import { randomBytes, randomUUID, scryptSync } from "node:crypto";

const STAFF_ROLES = ["case_manager", "compliance_reviewer", "administrator"];
const MIN_PASSWORD_LENGTH = 12;

function fail(message) {
  console.error(`provision-staff: ${message}`);
  process.exit(1);
}

const supabaseUrl = process.env.SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const email = (process.env.STAFF_EMAIL ?? "").trim().toLowerCase();
const name = (process.env.STAFF_NAME ?? "").trim();
const role = (process.env.STAFF_ROLE ?? "").trim();
const password = process.env.STAFF_PASSWORD ?? "";

if (!supabaseUrl || !supabaseUrl.startsWith("https://")) {
  fail("SUPABASE_URL must be set to the Supabase project URL (https://<project>.supabase.co).");
}
if (!serviceRoleKey) fail("SUPABASE_SERVICE_ROLE_KEY must be set (the service-role key — never the anon key).");
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail("STAFF_EMAIL must be a valid email address.");
if (!name) fail("STAFF_NAME must be set.");
if (!STAFF_ROLES.includes(role)) {
  fail(`STAFF_ROLE must be one of: ${STAFF_ROLES.join(", ")}.`);
}
if (password.length < MIN_PASSWORD_LENGTH) {
  fail(`STAFF_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`);
}

const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
const passwordHash = `scrypt:${salt.toString("hex")}:${hash.toString("hex")}`;
const id = randomUUID();

const res = await fetch(`${supabaseUrl.replace(/\/$/, "")}/rest/v1/staff_accounts`, {
  method: "POST",
  headers: {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
    Prefer: "return=representation",
  },
  body: JSON.stringify({
    id,
    app_id: id,
    email,
    name,
    role,
    password_hash: passwordHash,
  }),
});

if (!res.ok) {
  const text = await res.text().catch(() => "");
  fail(
    `Supabase refused the insert (HTTP ${res.status}). ${text.slice(0, 200)} ` +
      `Check that migration 0017 is applied and the service-role key is right.`,
  );
}

console.log("Staff account provisioned:");
console.log(`  id:    ${id}`);
console.log(`  email: ${email}`);
console.log(`  name:  ${name}`);
console.log(`  role:  ${role}`);
console.log("The account works after the next Render restart/redeploy (staff_accounts hydrates at startup).");
