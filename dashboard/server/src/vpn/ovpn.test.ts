import { describe, expect, it } from 'vitest';
import { OVPN_BLOCKED_DIRECTIVES, stripOvpnScripts } from './ovpn.js';

describe('stripOvpnScripts (D-103)', () => {
  it('removes every blocked directive, in any spelling OpenVPN accepts', () => {
    for (const d of OVPN_BLOCKED_DIRECTIVES) {
      for (const line of [
        `${d} /bin/x arg`,
        `  ${d}`,
        `--${d} y`,
        `\t${d.toUpperCase()}\tz`,
        `"${d}" /bin/x`,
        `'${d}' /bin/x`,
        `"--${d}" /bin/x`,
        `\\${d} /bin/x`,
        `${d[0]}"${d.slice(1)}" /bin/x`,
        // OpenVPN splits on NUL and isspace(): \v, \f and \r separate tokens too.
        `${d}\0/bin/x`,
        // A closing quote ends the token: `"up"/bin/x` is `up` + `/bin/x`.
        `"${d}"/bin/x`,
        `'${d}'x /bin/x`,
        `${d}\v/bin/x`,
        `\f${d}\f/bin/x`,
        `${d}\r`,
      ]) {
        const out = stripOvpnScripts(`client\n${line}\nremote 192.0.2.1 1194\n`);
        expect(out.text, line).toBe('client\nremote 192.0.2.1 1194\n');
        expect(out.removed).toEqual([d]);
      }
    }
  });

  it('keeps look-alike directives, comments and inline blocks', () => {
    const text = [
      'client',
      'up-restart',
      'down-pre',
      'route-nopull',
      'pull-filter ignore "route-ipv6"',
      '# up /etc/openvpn/update-resolv-conf',
      '; script-security 2',
      'remote up.example.org 1194',
      '<ca>',
      '-----BEGIN CERTIFICATE-----',
      'MIIBdownAAAA',
      '-----END CERTIFICATE-----',
      '</ca>',
    ].join('\r\n');
    expect(stripOvpnScripts(text)).toEqual({ text, removed: [] });
  });

  it('names each removed directive once and never its arguments', () => {
    const out = stripOvpnScripts('up /a\nup /b\nscript-security 2\nremote 192.0.2.1\n');
    expect(out.removed).toEqual(['up', 'script-security']);
    expect(out.text).toBe('remote 192.0.2.1\n');
  });
});
