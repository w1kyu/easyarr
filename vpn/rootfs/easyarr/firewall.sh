# shellcheck shell=sh
# EasyArr VPN wrapper — kill switch (SPEC §5.2). Sourced by wrapper.sh and healthcheck.sh.
#
# While Gluetun isn't running, these rules allow only loopback and the Docker network
# (FIREWALL_OUTBOUND_SUBNETS): the dashboard can always reach the services, nothing reaches the
# internet. When Gluetun starts it appends its own rules (it never flushes on start), and every rule
# here is a subset of what Gluetun allows anyway, so both rule sets coexist (D-040).

RUN_DIR=${RUN_DIR:-/run/easyarr}
FW_ENV=$RUN_DIR/firewall.env
RESOLV_CONF=${RESOLV_CONF:-/etc/resolv.conf}
WG_TABLE=51820 # Gluetun's WireGuard fwmark + routing table
DOCKER_DNS=127.0.0.11 # Docker's embedded DNS server inside every container

# Real binaries, skipping the guard shims in /usr/local/sbin.
real_bin() {
  for _d in /usr/sbin /sbin /usr/bin /bin; do
    if [ -x "$_d/$1" ]; then
      echo "$_d/$1"
      return 0
    fi
  done
  return 1
}

# Same choice and order as Gluetun (internal/firewall/support.go): the first variant that can add and
# delete a rule and list INPUT. Using the same backend matters: rules in the other backend would
# still apply and could block the tunnel.
detect_iptables() {
  for _name in "$1" "$1-nft" "$1-legacy"; do
    _bin=$(real_bin "$_name") || continue
    _t="easyarrt$$"
    if "$_bin" -A OUTPUT -o "$_t" -j DROP 2>/dev/null; then
      "$_bin" -D OUTPUT -o "$_t" -j DROP 2>/dev/null || return 1
      if "$_bin" -nL INPUT >/dev/null 2>&1; then
        echo "$_bin"
        return 0
      fi
    fi
  done
  return 1
}

# Called once at start: pick backends, find the Docker-network interface, remember it all.
firewall_init() {
  mkdir -p "$RUN_DIR"
  IPT4=$(detect_iptables iptables) || {
    log "no working iptables found (is NET_ADMIN set?)"
    return 1
  }
  IPT6=$(detect_iptables ip6tables) || IPT6=''
  NET_IF=$(ip -4 route show default 2>/dev/null | awk '{for (i = 1; i < NF; i++) if ($i == "dev") { print $(i + 1); exit }}')
  [ -n "$NET_IF" ] || NET_IF=eth0
  NET_IP=$(ip -4 -o addr show dev "$NET_IF" 2>/dev/null | awk '{split($4, a, "/"); print a[1]; exit}')
  if [ -z "$NET_IP" ]; then
    log "no IPv4 address on $NET_IF"
    return 1
  fi
  OUTBOUND_SUBNETS=$(printf '%s' "${FIREWALL_OUTBOUND_SUBNETS:-}" | tr ',' ' ')
  {
    echo "IPT4='$IPT4'"
    echo "IPT6='$IPT6'"
    echo "NET_IF='$NET_IF'"
    echo "NET_IP='$NET_IP'"
  } >"$FW_ENV"
  log "firewall: $IPT4${IPT6:+ + $IPT6}, network interface $NET_IF ($NET_IP), local subnets: ${OUTBOUND_SUBNETS:-none}"
}

_ipt() {
  "$IPT4" "$@" || log "iptables $* failed"
}

_ip6t() {
  [ -n "$IPT6" ] || return 0
  "$IPT6" "$@" 2>/dev/null || log "ip6tables $* failed"
}

# Guard: packets that leave the Docker interface must carry its own address. This drops packets of
# connections that were opened through the tunnel and would otherwise be routed out unencrypted when
# the tunnel goes away (Gluetun accepts ESTABLISHED traffic on every interface).
# It lives in the mangle table (POSTROUTING sees the final interface and source), which Gluetun never
# reads or changes. In the filter table it broke Gluetun: Gluetun parses `iptables -L` to delete its
# own outdated rules and can't read a negated address ("!10.21.0.16"), so old VPN-server rules piled
# up on every reconnect (D-044). Rule set here = only what Gluetun's parser understands.
apply_guard() {
  "$IPT4" -t mangle -C POSTROUTING -o "$NET_IF" ! -s "$NET_IP" -j DROP 2>/dev/null ||
    _ipt -t mangle -I POSTROUTING 1 -o "$NET_IF" ! -s "$NET_IP" -j DROP
}

# Inbound allowlist (D-046): every Umbrel app shares one Docker network, and the services in here
# trust whoever reaches them (the dashboard puts them behind the Umbrel login). New connections from
# the Docker network are therefore only accepted from the addresses the dashboard lists in FILE (its
# own and the request page's). An empty or missing list allows the whole network (first start,
# before the dashboard has written it). Lives in the mangle table, next to the guard, where Gluetun
# never looks; VPN traffic arrives from outside the Docker network and is never affected.
#
# Double-buffered across EASYARR_IN_A / EASYARR_IN_B: the new chain is populated (RETURN + DROP)
# and wired into PREROUTING before the old jump is removed, so rebuilding never opens a window
# where untrusted containers can slip through.
apply_inbound_allowlist() {
  _ips=$(client_ips "$1")
  _old=''
  for _c in EASYARR_IN_A EASYARR_IN_B EASYARR_IN; do
    if "$IPT4" -t mangle -S PREROUTING 2>/dev/null | grep -q -- "-j $_c$"; then
      _old=$_c
      break
    fi
  done
  if [ "$_old" = EASYARR_IN_A ]; then _new=EASYARR_IN_B; else _new=EASYARR_IN_A; fi
  if [ -n "$_ips" ]; then
    "$IPT4" -t mangle -N "$_new" 2>/dev/null || _ipt -t mangle -F "$_new"
    for _ip in $_ips; do _ipt -t mangle -A "$_new" -s "$_ip" -j RETURN; done
    _ipt -t mangle -A "$_new" -j DROP
    for _s in $OUTBOUND_SUBNETS; do
      "$IPT4" -t mangle -C PREROUTING -i "$NET_IF" -s "$_s" -m conntrack --ctstate NEW -j "$_new" 2>/dev/null ||
        _ipt -t mangle -I PREROUTING 1 -i "$NET_IF" -s "$_s" -m conntrack --ctstate NEW -j "$_new"
    done
  fi
  if [ -n "$_old" ]; then
    for _s in $OUTBOUND_SUBNETS; do
      while "$IPT4" -t mangle -D PREROUTING -i "$NET_IF" -s "$_s" -m conntrack --ctstate NEW -j "$_old" 2>/dev/null; do :; done
    done
    _ipt -t mangle -F "$_old"
    "$IPT4" -t mangle -X "$_old" 2>/dev/null || true
  fi
  if [ -n "$_ips" ]; then
    log "inbound from the Docker network: only $(echo "$_ips" | tr '\n' ' ')"
  else
    log "inbound from the Docker network: anyone (no list yet)"
  fi
}

# A VPN test saw the home address (D-156): the tunnel works but hides nothing, so nothing the apps send
# may enter it. Only root gets through (Gluetun itself, so that the VPN can be tested again; every app
# runs as another user). What leaves the Docker interface is the encrypted tunnel and the Docker
# network, both already checked by the other rules. In the mangle table for the same reason as the
# guard, and for every packet, so that open connections stop too.
apply_block() {
  for _b in "$IPT4" $IPT6; do
    "$_b" -w 5 -t mangle -C POSTROUTING -j EASYARR_BLOCK 2>/dev/null && continue
    "$_b" -w 5 -t mangle -N EASYARR_BLOCK 2>/dev/null || "$_b" -w 5 -t mangle -F EASYARR_BLOCK || return 1
    "$_b" -w 5 -t mangle -A EASYARR_BLOCK -o lo -j RETURN || return 1
    "$_b" -w 5 -t mangle -A EASYARR_BLOCK -o "$NET_IF" -j RETURN || return 1
    "$_b" -w 5 -t mangle -A EASYARR_BLOCK -m owner --uid-owner 0 -j RETURN || return 1
    "$_b" -w 5 -t mangle -A EASYARR_BLOCK -j DROP || return 1
    "$_b" -w 5 -t mangle -I POSTROUTING 1 -j EASYARR_BLOCK || return 1
  done
}

remove_block() {
  for _b in "$IPT4" $IPT6; do
    if "$_b" -w 5 -t mangle -C POSTROUTING -j EASYARR_BLOCK 2>/dev/null; then
      "$_b" -w 5 -t mangle -D POSTROUTING -j EASYARR_BLOCK || return 1
    fi
  done
}

# Default-deny egress. DROP policies come first, so there is no moment where traffic is allowed.
# Only the filter table is flushed: the nat table holds Docker's embedded-DNS rules, mangle the guard.
apply_deny() {
  for _c in INPUT FORWARD OUTPUT; do _ipt -P "$_c" DROP; done
  apply_guard
  _ipt -F
  _ipt -X
  # Docker's embedded DNS (127.0.0.11, reached over loopback) answers by asking the host's resolver,
  # i.e. outside the VPN: every name an app looks up would be visible to the internet provider. It is
  # blocked for good (D-043); with Gluetun running, apps use Gluetun's DNS on 127.0.0.1 instead.
  _ipt -A OUTPUT -d "$DOCKER_DNS" -j DROP
  _ipt -A INPUT -i lo -j ACCEPT
  _ipt -A OUTPUT -o lo -j ACCEPT
  for _s in $OUTBOUND_SUBNETS; do
    _ipt -A INPUT -i "$NET_IF" -s "$_s" -j ACCEPT
    _ipt -A OUTPUT -o "$NET_IF" -d "$_s" -j ACCEPT
  done
  for _c in INPUT FORWARD OUTPUT; do _ip6t -P "$_c" DROP; done
  _ip6t -F
  _ip6t -X
  _ip6t -A INPUT -i lo -j ACCEPT
  _ip6t -A OUTPUT -o lo -j ACCEPT
}

# Is the kill switch in place? (policy DROP on OUTPUT, the Docker-DNS block and the guard rule)
deny_is_active() {
  _rules=$("$IPT4" -S OUTPUT 2>/dev/null) || return 1
  printf '%s\n' "$_rules" | grep -qx -- '-P OUTPUT DROP' || return 1
  # Option order in `-S` output differs between iptables versions, so match each part.
  printf '%s\n' "$_rules" | grep -F -- "-d $DOCKER_DNS/32" | grep -qF -- '-j DROP' || return 1
  _rules=$("$IPT4" -t mangle -S POSTROUTING 2>/dev/null) || return 1
  printf '%s\n' "$_rules" | grep -F -- "! -s $NET_IP/32" | grep -F -- "-o $NET_IF" | grep -qF -- '-j DROP' || return 1
}

# What a crashed Gluetun can leave behind: tunnel interfaces and WireGuard policy routing.
cleanup_network() {
  for _i in wg0 tun0 ${WIREGUARD_INTERFACE:-} ${VPN_INTERFACE:-}; do
    ip link del "$_i" 2>/dev/null || true
  done
  _n=0
  while ip rule del table "$WG_TABLE" 2>/dev/null && [ $_n -lt 20 ]; do _n=$((_n + 1)); done
  _n=0
  while ip -6 rule del table "$WG_TABLE" 2>/dev/null && [ $_n -lt 20 ]; do _n=$((_n + 1)); done
  ip route flush table "$WG_TABLE" 2>/dev/null || true
  ip -6 route flush table "$WG_TABLE" 2>/dev/null || true
}

# Gluetun points /etc/resolv.conf at its own DNS server and reads the original (Docker's 127.0.0.11)
# only when it starts, to resolve container names. Keep the original and put it back in place
# (rewrite, not rename: the file is bind-mounted) before every start and after every stop.
# Without the host's timeout/attempts: umbrelOS sets timeout:2, which cuts Gluetun's 6 s startup check
# to 4 s. WireGuard repeats a lost handshake packet after 5 s, so one loss would fail every try (#12).
save_resolv_conf() {
  if grep -q '^nameserver' "$RESOLV_CONF" 2>/dev/null && ! grep -q '^nameserver 127\.0\.0\.1$' "$RESOLV_CONF"; then
    sed -E '/^options/s/[[:space:]]+(timeout|attempts):[^[:space:]]*//g' "$RESOLV_CONF" >"$RUN_DIR/resolv.conf"
  fi
}

restore_resolv_conf() {
  [ -f "$RUN_DIR/resolv.conf" ] && cat "$RUN_DIR/resolv.conf" >"$RESOLV_CONF" 2>/dev/null
  return 0
}
