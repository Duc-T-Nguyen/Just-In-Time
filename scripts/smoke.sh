#!/usr/bin/env bash
# Phase 0/1 smoke test against a running dev server (npm run dev).
# Usage: scripts/smoke.sh [base_url]
set -euo pipefail
BASE="${1:-http://localhost:3000}"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
pass() { printf "  \033[32m✓\033[0m %s\n" "$1"; }
fail() { printf "  \033[31m✗\033[0m %s\n" "$1"; exit 1; }
expect() { [[ "$2" == "$3" ]] && pass "$1 ($3)" || fail "$1 — expected $2, got $3"; }

echo "Health"
code=$(curl -s -o /tmp/jit-health.json -w '%{http_code}' "$BASE/api/health")
expect "GET /api/health" 200 "$code"; grep -q '"database":"connected"' /tmp/jit-health.json && pass "DB connected"

echo "Unauthenticated access"
expect "GET /api/me without session" 401 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/me")"
expect "GET /api/anything-protected without session" 401 "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/conflicts")"

echo "Sign up"
HANDLE="smoke_$RANDOM$RANDOM"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/auth/signup" -H 'content-type: application/json' \
  -d "{\"email\":\"$HANDLE@utdallas.edu\",\"password\":\"Password123!\",\"displayName\":\"Smoke Test\",\"handle\":\"$HANDLE\",\"timezone\":\"America/Denver\"}")
expect "POST /api/auth/signup" 201 "$code"
code=$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/auth/signup" -H 'content-type: application/json' \
  -d "{\"email\":\"$HANDLE@utdallas.edu\",\"password\":\"Password123!\",\"displayName\":\"Dup\",\"handle\":\"${HANDLE}x\"}")
expect "Duplicate email rejected" 409 "$code"
expect "Invalid payload rejected" 400 "$(curl -s -o /dev/null -w '%{http_code}' -X POST "$BASE/api/auth/signup" -H 'content-type: application/json' -d '{"email":"bad"}')"

login() {
  : > "$JAR"
  local csrf
  csrf=$(curl -s -c "$JAR" -b "$JAR" "$BASE/api/auth/csrf" | sed -E 's/.*"csrfToken":"([^"]+)".*/\1/')
  curl -s -o /dev/null -c "$JAR" -b "$JAR" -X POST "$BASE/api/auth/callback/credentials" \
    --data-urlencode "csrfToken=$csrf" --data-urlencode "email=$1" --data-urlencode "password=$2"
}

echo "Login"
login "alex.nguyen@utdallas.edu" "wrong-password"
expect "Wrong password → still 401" 401 "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR" "$BASE/api/me")"
login "alex.nguyen@utdallas.edu" "Password123!"
code=$(curl -s -o /tmp/jit-me.json -w '%{http_code}' -b "$JAR" "$BASE/api/me")
expect "GET /api/me as seeded user" 200 "$code"
grep -q '"timezone":"America/Chicago"' /tmp/jit-me.json && pass "profile includes timezone"
grep -q 'password' /tmp/jit-me.json && fail "profile leaks password hash" || pass "no password hash in response"
login "$HANDLE@utdallas.edu" "Password123!"
curl -s -b "$JAR" "$BASE/api/me" | grep -q '"timezone":"America/Denver"' && pass "new user's timezone returned"

echo "All smoke checks passed."
