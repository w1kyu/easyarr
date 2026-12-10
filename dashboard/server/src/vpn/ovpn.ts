/**
 * OpenVPN directives that run a program, load a plugin or choose the binary OpenVPN calls. In a
 * custom .ovpn file they would run as root in the VPN container and could change the firewall past
 * the kill-switch guard (D-040), so EasyArr removes them before Gluetun sees the file (D-103).
 * Gluetun v3.41.3 keeps them (internal/provider/custom/openvpnconf.go `modifyConfig`).
 */
export const OVPN_BLOCKED_DIRECTIVES = [
  'script-security',
  'up',
  'down',
  'route-up',
  'route-pre-down',
  'ipchange',
  'tls-verify',
  'auth-user-pass-verify',
  'client-connect',
  'client-disconnect',
  'learn-address',
  'plugin',
  'iproute',
] as const;

const BLOCKED = new Set<string>(OVPN_BLOCKED_DIRECTIVES);

/** `  --Up /x` → `up`. OpenVPN accepts a leading `--` in config files too. */
function directiveOf(line: string): string | null {
  const m = /^\s*(?:--)?([A-Za-z][A-Za-z0-9-]*)(?:\s|$)/.exec(line);
  return m?.[1] ? m[1].toLowerCase() : null;
}

/**
 * Removes the blocked directives. Returns the cleaned text and the names of the removed directives
 * (never their arguments: they can hold paths or other private text).
 */
export function stripOvpnScripts(text: string): { text: string; removed: string[] } {
  const removed = new Set<string>();
  const kept: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const directive = directiveOf(line);
    if (directive && BLOCKED.has(directive)) removed.add(directive);
    else kept.push(line);
  }
  return { text: removed.size ? kept.join('\n') : text, removed: [...removed] };
}
