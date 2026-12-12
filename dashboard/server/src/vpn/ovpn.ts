/**
 * OpenVPN directives that run a program, load a plugin, choose the binary OpenVPN calls, include
 * another file from the container, write container files or open a management socket. In a custom
 * .ovpn file they run as root in the VPN container and could bypass the kill-switch guard (D-040)
 * or read/overwrite container files, so EasyArr removes them before Gluetun sees the file (D-103).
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
  'tls-crypt-v2-verify',
  'auth-user-pass-verify',
  'client-connect',
  'client-disconnect',
  'learn-address',
  'plugin',
  'iproute',
  'config',
  'management',
  'management-client',
  'management-user-pass',
  'management-hold',
  'management-query-passwords',
  'management-signal',
  'management-forget-disconnect',
  'log',
  'log-append',
  'status',
  'writepid',
] as const;

const BLOCKED = new Set<string>(OVPN_BLOCKED_DIRECTIVES);

/**
 * Parses the first token of a config line the way OpenVPN's `parse_line()` does (handles leading
 * `--`, single/double quotes and backslash escapes so `"up" /bin/sh` or `\up` cannot slip past).
 */
function directiveOf(line: string): string | null {
  let i = 0;
  // OpenVPN's space() is `c == '\0' || isspace(c)` (also \v, \f, \r).
  while (i < line.length && /[\s\0]/.test(line[i] as string)) i++;
  if (i >= line.length || line[i] === '#' || line[i] === ';') return null;
  let token = '';
  let quote: '"' | "'" | null = null;
  for (; i < line.length; i++) {
    const ch = line[i] as string;
    // Like OpenVPN, a closing quote ends the token.
    if (quote === "'") {
      if (ch === "'") break;
      else token += ch;
    } else if (quote === '"') {
      if (ch === '"') break;
      else if (ch === '\\' && i + 1 < line.length) token += line[++i] as string;
      else token += ch;
    } else if (/[\s\0]/.test(ch) || ch === '#' || ch === ';') {
      break;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\' && i + 1 < line.length) {
      token += line[++i] as string;
    } else {
      token += ch;
    }
  }
  const stripped = token.startsWith('--') ? token.slice(2) : token;
  return /^[A-Za-z][A-Za-z0-9-]*$/.test(stripped) ? stripped.toLowerCase() : null;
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
