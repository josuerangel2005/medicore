#!/usr/bin/env bash
set -euo pipefail

API_BASE="${1:-}"
FRONT_BASE="${2:-}"
REPORT="${3:-}"

if [ -z "$API_BASE" ] || [ -z "$FRONT_BASE" ]; then
  echo "Usage: $0 <api-base> <front-base> [report-path]" >&2
  exit 2
fi

API="${API_BASE%/}"
FRONT="${FRONT_BASE%/}"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

PASS=0
FAIL=0
SKIP=0
REQUEST_CODE=""

record() {
  local result="$1" name="$2" detail="${3:-}"
  if [ -n "$detail" ]; then
    printf '%-4s %s — %s\n' "$result" "$name" "$detail"
  else
    printf '%-4s %s\n' "$result" "$name"
  fi
}

pass() { PASS=$((PASS + 1)); record PASS "$1" "${2:-}"; }
fail() { FAIL=$((FAIL + 1)); record FAIL "$1" "${2:-}"; }
skip() { SKIP=$((SKIP + 1)); record SKIP "$1" "${2:-}"; }

request() {
  local method="$1" url="$2"
  shift 2
  REQUEST_CODE="$(curl -sS -o "$WORK/body" -D "$WORK/headers" -w '%{http_code}' \
    --max-time 20 --noproxy '*' -X "$method" "$@" "$url" 2>"$WORK/curl.err" || true)"
}

check_status() {
  local name="$1" expected="$2"
  if [ "$REQUEST_CODE" = "$expected" ]; then
    pass "$name" "HTTP $REQUEST_CODE"
  else
    fail "$name" "expected HTTP $expected, got ${REQUEST_CODE:-none}"
  fi
}

check_body() {
  local name="$1" pattern="$2"
  if grep -qE "$pattern" "$WORK/body" 2>/dev/null; then
    pass "$name"
  else
    fail "$name" "response body did not match $pattern"
  fi
}

check_header_present() {
  local name="$1" header="$2"
  if grep -qiE "^${header}:" "$WORK/headers" 2>/dev/null; then
    pass "$name"
  else
    fail "$name" "missing $header header"
  fi
}

check_header_absent() {
  local name="$1" header="$2"
  if grep -qiE "^${header}:" "$WORK/headers" 2>/dev/null; then
    fail "$name" "unexpected $header header"
  else
    pass "$name"
  fi
}

request GET "$API/api/v1/health"
check_status "api-health" 200
check_body "api-health-db" '"ok"[[:space:]]*:[[:space:]]*true'

request GET "$API/api/v1/public/branding"
check_status "public-branding" 200
check_body "public-branding-shape" '"logoUrl"'

request GET "$API/api/v1/users"
check_status "protected-users" 401

request GET "$API/api/v1/auth/me"
check_status "protected-auth-me" 401

request GET "$API/api/v1/this-route-does-not-exist"
check_status "api-unknown-route" 404

request GET "$API/api/v1/health" -H 'Origin: https://smoke.invalid'
check_status "cors-preflight-unknown-origin" 200
check_header_absent "cors-unknown-origin-not-allowed" 'Access-Control-Allow-Origin'

request GET "$FRONT/"
check_status "frontend-alive" 200
check_body "frontend-content" 'MediCore'
check_header_present "frontend-nosniff" 'X-Content-Type-Options'
check_header_present "frontend-referrer-policy" 'Referrer-Policy'

case "$FRONT" in
  https://*)
    check_header_present "frontend-hsts" 'Strict-Transport-Security'
    HOST="${FRONT#https://}"
    HOST="${HOST%%/*}"
    REDIRECT_CODE="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 20 --noproxy '*' "http://$HOST/" 2>/dev/null || true)"
    case "$REDIRECT_CODE" in
      301|302|307|308) pass "http-to-https-redirect" "HTTP $REDIRECT_CODE" ;;
      *) fail "http-to-https-redirect" "expected a 3xx redirect, got ${REDIRECT_CODE:-none}" ;;
    esac
    ;;
  *)
    skip "frontend-hsts" "front base is not https"
    skip "http-to-https-redirect" "front base is not https"
    ;;
esac

if [ -n "$REPORT" ]; then
  mkdir -p "$(dirname "$REPORT")"
  {
    echo "MediCore smoke test"
    echo "Date: $(date -u +%FT%TZ)"
    echo "API: $API"
    echo "Frontend: $FRONT"
    echo "PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
    echo
    echo "Exit status: $([ "$FAIL" -eq 0 ] && echo ok || echo failed)"
  } > "$REPORT"
fi

echo "Summary: PASS=$PASS FAIL=$FAIL SKIP=$SKIP"
[ "$FAIL" -eq 0 ]
