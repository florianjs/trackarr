-- Address whose ban an account's ban created: unban no longer depends on
-- users.last_ip, which STORE_LAST_LOGIN_IP=false clears on the next sign-in
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "banned_ip" text;

-- Existing bans: keep the address on the account while last_ip is still there
UPDATE "users" u
SET "banned_ip" = u."last_ip"
FROM "banned_ips" b
WHERE u."is_banned" = true
  AND u."banned_ip" IS NULL
  AND u."last_ip" = b."ip";

-- Accounts seen sharing the address when an account was put on hold: staff
-- keep the shared-IP context after users.last_ip is cleared
CREATE TABLE IF NOT EXISTS "ip_hold_peers" (
  "held_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "peer_user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamp DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ip_hold_peers_pk" ON "ip_hold_peers" ("held_user_id", "peer_user_id");
CREATE INDEX IF NOT EXISTS "ip_hold_peers_peer_idx" ON "ip_hold_peers" ("peer_user_id");

-- Existing holds: record the peers currently seen on the held address
INSERT INTO "ip_hold_peers" ("held_user_id", "peer_user_id")
SELECT h."id", p."id"
FROM "users" h
JOIN "users" p ON p."last_ip" = h."last_ip" AND p."id" <> h."id" AND p."ip_hold" = false
WHERE h."ip_hold" = true AND h."last_ip" IS NOT NULL
ON CONFLICT DO NOTHING;
