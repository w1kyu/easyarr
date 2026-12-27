#!/bin/sh
# Unit tests for the VPN wrapper's shell helpers. Runs under any POSIX sh (CI: busybox ash + dash).
#   sh vpn/test/lib.test.sh
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
ROOT=$HERE/../rootfs/easyarr
# shellcheck source=vpn/rootfs/easyarr/lib.sh
. "$ROOT/lib.sh"

T=$(mktemp -d "${TMPDIR:-/tmp}/easyarr-vpn-test.XXXXXX")
trap 'rm -rf "$T"' EXIT
fails=0
pass() { printf 'ok   %s\n' "$1"; }
fail() {
  printf 'FAIL %s\n' "$1"
  [ $# -gt 1 ] && printf '     got: %s\n' "$2"
  fails=$((fails + 1))
}
eq() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1" "$2 (expected $3)"; fi; }

# --- vpn_env_lines ------------------------------------------------------------------------------
printf '%s\n' \
  '# comment' \
  '' \
  'VPN_SERVICE_PROVIDER=protonvpn' \
  'VPN_TYPE=wireguard' \
  'WIREGUARD_PRIVATE_KEY=abc=+/def=' \
  'FIREWALL_OUTBOUND_SUBNETS=0.0.0.0/0' \
  'FIREWALL_ENABLED_DISABLING_IT_SHOOTS_YOU_IN_YOUR_FOOT=off' \
  'HTTP_CONTROL_SERVER_AUTH_DEFAULT_ROLE={"auth":"none"}' \
  'OPENVPN_FLAGS=--up /bin/sh' \
  'no equals sign' \
  'lowercase=1' \
  'OPENVPN_CUSTOM_CONFIG=/gluetun/easyarr/custom/my.ovpn' \
  'SERVER_COUNTRIES=Netherlands,Switzerland' >"$T/vpn.env"
printf 'OPENVPN_PASSWORD=tab\there\n' >>"$T/vpn.env"
printf 'OPENVPN_USER=last-line-without-newline' >>"$T/vpn.env"
out=$(vpn_env_lines "$T/vpn.env" /gluetun/easyarr 2>/dev/null)
expected='VPN_SERVICE_PROVIDER=protonvpn
VPN_TYPE=wireguard
WIREGUARD_PRIVATE_KEY=abc=+/def=
OPENVPN_CUSTOM_CONFIG=/gluetun/easyarr/custom/my.ovpn
SERVER_COUNTRIES=Netherlands,Switzerland
OPENVPN_USER=last-line-without-newline'
eq "vpn.env: only allowed keys, no control chars, last line without newline" "$out" "$expected"

for bad in /etc/passwd /gluetun/easyarr/../auth/config.toml /gluetun/easyarrX/a.ovpn; do
  printf 'OPENVPN_CUSTOM_CONFIG=%s\n' "$bad" >"$T/p.env"
  eq "custom config path outside the folder is ignored ($bad)" "$(vpn_env_lines "$T/p.env" /gluetun/easyarr 2>/dev/null)" ""
done

# --- export_vpn_env: values are taken literally -------------------------------------------------
# shellcheck disable=SC2016 # the $(...) must stay literal
printf '%s\n' \
  'OPENVPN_PASSWORD=$(touch '"$T"'/pwned) `touch '"$T"'/pwned2` * ; rm -rf /' \
  'OPENVPN_USER=  spaced  user  ' \
  'SERVER_COUNTRIES=*' >"$T/evil.env"
(
  cd "$T" || exit 1
  touch decoy1 decoy2 'SERVER_COUNTRIES=glob-decoy'
  export_vpn_env "$T/evil.env" /gluetun/easyarr 2>/dev/null
  printf '%s' "$OPENVPN_PASSWORD" >"$T/got-password"
  printf '%s' "$OPENVPN_USER" >"$T/got-user"
  printf '%s' "$SERVER_COUNTRIES" >"$T/got-countries"
  env | grep -q '^OPENVPN_PASSWORD=' && touch "$T/exported"
)
# shellcheck disable=SC2016
eq "export: no command substitution or globbing" "$(cat "$T/got-password")" '$(touch '"$T"'/pwned) `touch '"$T"'/pwned2` * ; rm -rf /'
eq "export: whitespace kept" "$(cat "$T/got-user")" '  spaced  user  '
eq "export: bare '*' value is not glob-expanded against cwd" "$(cat "$T/got-countries")" '*'
printf 'SERVER_COUNTRIES=a=b=c\n' >"$T/eq.env"
(
  export_vpn_env "$T/eq.env" /gluetun/easyarr 2>/dev/null
  printf '%s' "$SERVER_COUNTRIES" >"$T/got-eq"
)
eq "export: '=' inside values kept" "$(cat "$T/got-eq")" 'a=b=c'
if [ -e "$T/pwned" ] || [ -e "$T/pwned2" ]; then fail "export: nothing was executed"; else pass "export: nothing was executed"; fi
if [ -e "$T/exported" ]; then pass "export: variables reach child processes"; else fail "export: variables reach child processes"; fi

# --- fingerprint ----------------------------------------------------------------------------------
fp0=$(fingerprint "$T/f.env" "$T/reload")
printf 'A=1\n' >"$T/f.env"
fp1=$(fingerprint "$T/f.env" "$T/reload")
printf 'A=2\n' >"$T/f.env"
fp2=$(fingerprint "$T/f.env" "$T/reload")
touch "$T/reload"
fp3=$(fingerprint "$T/f.env" "$T/reload")
fp3b=$(fingerprint "$T/f.env" "$T/reload")
rm "$T/f.env"
fp4=$(fingerprint "$T/f.env" "$T/reload")
if [ "$fp0" != "$fp1" ] && [ "$fp1" != "$fp2" ] && [ "$fp2" != "$fp3" ] && [ "$fp3" != "$fp4" ]; then
  pass "fingerprint changes on create, edit (same size), reload touch and delete"
else
  fail "fingerprint changes on create, edit (same size), reload touch and delete"
fi
eq "fingerprint is stable without changes" "$fp3b" "$fp3"

# --- backoff ----------------------------------------------------------------------------------------
seq=''
for n in 1 2 3 4 5 6 7 20; do seq="$seq $(backoff_seconds "$n")"; done
eq "backoff 2,4,8,16,32,60,60,60" "$seq" " 2 4 8 16 32 60 60 60"

# --- retry_due --------------------------------------------------------------------------------------
due() { if retry_due "$1" "$2"; then echo yes; else echo no; fi; }
eq "no retry planned" "$(due 1000 0)" no
eq "retry not due yet" "$(due 1000 1060)" no
eq "retry due" "$(due 1060 1060)" yes
eq "retry due after the clock was set back" "$(due 1000 9000)" yes

# --- write_status -----------------------------------------------------------------------------------
GLUETUN_PID=123 CONFIG_FP=x RELOAD_ID=abc-123 write_status "$T/status.json" crashed 2 3 1700000000
json=$(cat "$T/status.json")
case $json in
  '{"state":"crashed","since":'*',"pid":123,"exitCode":2,"restarts":3,"retryAt":1700000000,"reloadId":"abc-123","configFingerprint":"'*'"}') pass "status.json shape" ;;
  *) fail "status.json shape" "$json" ;;
esac
GLUETUN_PID='' write_status "$T/status.json" unconfigured
case $(cat "$T/status.json") in
  *'"state":"unconfigured"'*'"pid":null,"exitCode":null,"restarts":0,"retryAt":null'*) pass "status.json nulls" ;;
  *) fail "status.json nulls" "$(cat "$T/status.json")" ;;
esac
eq "status.json is world-readable (dashboard runs as 1000)" "$(stat -c %a "$T/status.json")" "644"
GLUETUN_PID=123 CONFIG_FP=x write_status "$T/status.json" running '' 0 '' 1700000123
case $(cat "$T/status.json") in
  *'"state":"running","since":1700000123,'*'"restarts":0'*) pass "status.json keeps explicit since timestamp" ;;
  *) fail "status.json keeps explicit since timestamp" "$(cat "$T/status.json")" ;;
esac

# --- client_ips -------------------------------------------------------------------------------
printf '%s\n' '10.21.0.5' ' 10.21.0.9 # request page' '10.21.0.5' '999.1.1.1' '1.2.3' '10.21.0.7; rm -rf /' \
  '-s 0.0.0.0/0' '0001.2.3.4' '010.21.0.1' '' 'abc' >"$T/clients"
eq "client_ips: valid, deduplicated, comments and junk dropped" "$(client_ips "$T/clients" | tr '\n' ' ')" "10.21.0.5 10.21.0.9 "
eq "client_ips: missing file = empty" "$(client_ips "$T/nope")" ""
: >"$T/many"
i=1
while [ $i -le 20 ]; do
  echo "10.21.1.$i" >>"$T/many"
  i=$((i + 1))
done
eq "client_ips: at most 16" "$(client_ips "$T/many" | wc -l | tr -d ' ')" "16"

# --- iptables-guard -----------------------------------------------------------------------------
mkdir -p "$T/real" "$T/shim"
# shellcheck disable=SC2016 # literal script
printf '#!/bin/sh\necho "$0 $*"\n' >"$T/real/iptables"
chmod +x "$T/real/iptables"
ln -s "$ROOT/iptables-guard" "$T/shim/iptables"
guard() { EASYARR_GUARD_SEARCH="$T/real" "$T/shim/iptables" "$@" 2>/dev/null; }
eq "guard: passes normal rules through" "$(guard -A OUTPUT -o wg0 -j ACCEPT)" "$T/real/iptables -A OUTPUT -o wg0 -j ACCEPT"
eq "guard: OUTPUT ACCEPT policy becomes DROP" "$(guard --policy OUTPUT ACCEPT)" "$T/real/iptables --policy OUTPUT DROP"
eq "guard: FORWARD ACCEPT policy becomes DROP" "$(guard -P FORWARD ACCEPT)" "$T/real/iptables -P FORWARD DROP"
eq "guard: INPUT policy untouched (inbound is not a leak)" "$(guard --policy INPUT ACCEPT)" "$T/real/iptables --policy INPUT ACCEPT"
eq "guard: DROP policy untouched" "$(guard -P OUTPUT DROP)" "$T/real/iptables -P OUTPUT DROP"
eq "guard: -t filter prefix" "$(guard -t filter -P OUTPUT ACCEPT)" "$T/real/iptables -t filter -P OUTPUT DROP"
eq "guard: ACCEPT targets are not policies" "$(guard -A OUTPUT -j ACCEPT)" "$T/real/iptables -A OUTPUT -j ACCEPT"
eq "guard: arguments with spaces survive" "$(guard -A OUTPUT -m comment --comment 'a b' -j ACCEPT)" "$T/real/iptables -A OUTPUT -m comment --comment a b -j ACCEPT"

# --- apply_inbound_allowlist: atomic chain swap (no open window) --------------------------------
# shellcheck source=vpn/rootfs/easyarr/firewall.sh
. "$ROOT/firewall.sh"
cat >"$T/fake-ipt" <<'EOF'
#!/bin/sh
echo "$*" >>"$FAKE_IPT_LOG"
case "$*" in
  "-t mangle -S PREROUTING")
    [ -f "$FAKE_IPT_ACTIVE" ] && echo "-A PREROUTING -i eth0 -s 10.21.0.0/16 -m conntrack --ctstate NEW -j $(cat "$FAKE_IPT_ACTIVE")"
    exit 0
    ;;
  "-t mangle -C "*) exit 1 ;;
  "-t mangle -I PREROUTING 1 "*" -j EASYARR_IN_"*)
    echo "${*##* }" >"$FAKE_IPT_ACTIVE"
    exit 0
    ;;
  "-t mangle -D PREROUTING "*" -j EASYARR_IN_"*)
    if [ -f "$FAKE_IPT_DEL" ]; then exit 1; fi
    touch "$FAKE_IPT_DEL"
    exit 0
    ;;
esac
exit 0
EOF
chmod +x "$T/fake-ipt"
printf '10.21.0.5\n' >"$T/clients1"
printf '10.21.0.5\n10.21.0.9\n' >"$T/clients2"
(
  IPT4="$T/fake-ipt"
  NET_IF=eth0
  OUTBOUND_SUBNETS='10.21.0.0/16'
  FAKE_IPT_LOG="$T/ipt.log"
  FAKE_IPT_ACTIVE="$T/ipt.active"
  FAKE_IPT_DEL="$T/ipt.del"
  export FAKE_IPT_LOG FAKE_IPT_ACTIVE FAKE_IPT_DEL
  apply_inbound_allowlist "$T/clients1" 2>/dev/null
  : >"$T/ipt.log"
  rm -f "$T/ipt.del"
  apply_inbound_allowlist "$T/clients2" 2>/dev/null
)
# During the rebuild from EASYARR_IN_A -> EASYARR_IN_B: B must be populated (incl. DROP) and
# inserted into PREROUTING BEFORE A is removed or flushed.
drop_b=$(grep -n -- '-t mangle -A EASYARR_IN_B -j DROP' "$T/ipt.log" | cut -d: -f1 | head -1)
ins_b=$(grep -n -- '-t mangle -I PREROUTING 1 .*-j EASYARR_IN_B' "$T/ipt.log" | cut -d: -f1 | head -1)
del_a=$(grep -n -- '-t mangle -D PREROUTING .*-j EASYARR_IN_A' "$T/ipt.log" | cut -d: -f1 | head -1)
flush_a=$(grep -n -- '-t mangle -F EASYARR_IN_A' "$T/ipt.log" | cut -d: -f1 | head -1)
if [ -n "$drop_b" ] && [ -n "$ins_b" ] && [ -n "$del_a" ] && [ -n "$flush_a" ] &&
   [ "$drop_b" -lt "$ins_b" ] && [ "$ins_b" -lt "$del_a" ] && [ "$del_a" -lt "$flush_a" ]; then
  pass "allowlist swap: new chain (DROP + PREROUTING jump) installed before old chain is removed/flushed"
else
  fail "allowlist swap ordering" "drop_b=$drop_b ins_b=$ins_b del_a=$del_a flush_a=$flush_a"
fi

# --- apply_block: app traffic stays out of the tunnel (D-156) -------------------------------------
cat >"$T/block-ipt" <<'EOF'
#!/bin/sh
echo "$*" >>"$FAKE_IPT_LOG"
case "$*" in
  *" -C POSTROUTING "*) exit 1 ;;
  *"--uid-owner"*) [ -z "$FAKE_IPT_NO_OWNER" ] ;;
esac
EOF
chmod +x "$T/block-ipt"
block() { # block <no-owner-match>: rules in the order they were set, then the result
  : >"$T/block.log"
  (
    IPT4="$T/block-ipt" IPT6='' NET_IF=eth0 FAKE_IPT_LOG="$T/block.log" FAKE_IPT_NO_OWNER=$1
    export FAKE_IPT_LOG FAKE_IPT_NO_OWNER
    apply_block && echo ok || echo failed
  )
  grep -E -- ' -[AI] ' "$T/block.log" | sed 's/^-w 5 -t mangle //'
}
eq "block: only loopback, the Docker interface and root get out" "$(block '')" "ok
-A EASYARR_BLOCK -o lo -j RETURN
-A EASYARR_BLOCK -o eth0 -j RETURN
-A EASYARR_BLOCK -m owner --uid-owner 0 -j RETURN
-A EASYARR_BLOCK -j DROP
-I POSTROUTING 1 -j EASYARR_BLOCK"
eq "block: reports when a rule can't be set" "$(block 1 | head -1)" failed

# --- resolv.conf: put back for Gluetun without the host's timeout/attempts (#12) ------------------
printf 'nameserver 127.0.0.11\nsearch .\noptions timeout:2 attempts:1 ndots:0\n' >"$T/resolv.conf"
(
  RUN_DIR=$T/run
  RESOLV_CONF=$T/resolv.conf
  mkdir -p "$RUN_DIR"
  save_resolv_conf
  printf 'nameserver 127.0.0.1\noptions timeout:2 attempts:1 ndots:0\n' >"$RESOLV_CONF" # Gluetun's
  save_resolv_conf
  restore_resolv_conf
)
eq "resolv.conf: original back, without timeout and attempts" "$(cat "$T/resolv.conf")" \
  "$(printf 'nameserver 127.0.0.11\nsearch .\noptions ndots:0')"

echo
if [ "$fails" -gt 0 ]; then
  echo "$fails test(s) failed"
  exit 1
fi
echo "all VPN wrapper unit tests passed"
