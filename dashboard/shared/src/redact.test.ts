import { describe, expect, it } from 'vitest';
import {
  isSecretKey,
  leaksSecret,
  redacted,
  redactText,
  redactValue,
  typeForKey,
  type KnownValue,
} from './redact.js';

const R = redacted;

// Real-looking values (never real credentials).
const SONARR_KEY = '3f1c0b8a9d2e4f6071829a3b4c5d6e7f';
const WG_PRIVATE = 'eF3wq8m0Hk1ZgX5bQ2yP9tL7cV4nR6sD0aJ8uK2iMWg=';
const ACCOUNT_PASSWORD = 'correct-horse-battery';
const USENET_PASSWORD = 'n3wsP4ss!';
/** Letters and digits, not hex: the rule for long hex keys must not be what masks it. */
const FAKE_KEY = 'Qu0kkaFake'.repeat(3);
const known: KnownValue[] = [
  { value: SONARR_KEY, type: 'apikey' },
  { value: WG_PRIVATE, type: 'key' },
  { value: ACCOUNT_PASSWORD, type: 'password' },
  { value: USENET_PASSWORD, type: 'password' },
  { value: 'mira_k', type: 'username' },
  { value: 'usenetuser42', type: 'username' },
  { value: 'news.eweka.nl', type: 'host' },
  { value: 'api.nzbgeek.info', type: 'host' },
];

const red = (text: string, privateIps = false) => redactText(text, { known, privateIps });

describe('redactText: known values', () => {
  it('leaves the markers alone when a search site is called "Redacted"', () => {
    const text = `Redacted (Prowlarr): apikey=${R('apikey')}`;
    expect(redactText(text, { known: [{ value: 'Redacted', type: 'host' }] })).toBe(
      `${R('host')} (Prowlarr): apikey=${R('apikey')}`,
    );
  });

  it('masks every stored secret wherever it appears, with its type', () => {
    expect(red(`GET /api/v3/system/status?apikey=${SONARR_KEY} 401`)).toBe(
      `GET /api/v3/system/status?apikey=${R('apikey')} 401`,
    );
    expect(red(`login with ${ACCOUNT_PASSWORD} failed`)).toBe(`login with ${R('password')} failed`);
    expect(red(`key ${WG_PRIVATE} rejected`)).toBe(`key ${R('key')} rejected`);
  });

  it('masks usernames as whole words only, case-insensitively', () => {
    expect(red('Authentication request for "MIRA_K" has succeeded')).toBe(
      `Authentication request for "${R('username')}" has succeeded`,
    );
    // Part of a longer word: left alone.
    expect(red('mira_k-old is up')).toBe('mira_k-old is up');
  });

  it('masks stored hosts (Usenet servers, indexers)', () => {
    expect(red('Failed to connect to news.eweka.nl (timeout)')).toBe(
      `Failed to connect to ${R('host')} (timeout)`,
    );
  });

  it('skips very short secrets inside text (false positives)', () => {
    expect(redactText('a b c', { known: [{ value: 'b', type: 'password' }] })).toBe('a b c');
  });
});

describe('redactText: patterns from real service logs', () => {
  it('Sonarr/Radarr/Prowlarr', () => {
    expect(
      red(
        'Unable to connect to indexer, check the log above for more details: HttpRequestException: Connection refused (api.drunkenslug.com:443)',
      ),
    ).toBe(
      `Unable to connect to indexer, check the log above for more details: HttpRequestException: Connection refused (${R('host')}:443)`,
    );
    expect(
      red(
        'HTTP request failed: [401:Unauthorized] [GET] at [https://indexer.example.org/api?t=caps&apikey=deadbeefcafe]',
      ),
    ).toBe(
      `HTTP request failed: [401:Unauthorized] [GET] at [https://${R('host')}/api?t=caps&apikey=${R('apikey')}]`,
    );
    expect(
      red(
        'Torrent https://bob:hunter2@private.tracker.cc/announce/9f8e7d6c5b4a39281706f5e4d3c2b1a0 failed',
      ),
    ).toBe(
      `Torrent https://${R('username')}:${R('password')}@${R('host')}/announce/${R('token')} failed`,
    );
    // Versions with four parts are not IP addresses; metadata hosts stay readable.
    expect(red('Sonarr 4.0.20.2900 asked https://skyhook.sonarr.tv/v1/tvdb/shows/en/81189')).toBe(
      'Sonarr 4.0.20.2900 asked https://skyhook.sonarr.tv/v1/tvdb/shows/en/81189',
    );
    expect(red('Jellyfin version 1.0.1.0')).toBe('Jellyfin version 1.0.1.0');
  });

  it('qBittorrent', () => {
    expect(
      red(
        'WebAPI login failure. Reason: invalid credentials, attempt count: 1, IP: ::ffff:85.12.34.56, username: admin',
      ),
    ).toBe(
      `WebAPI login failure. Reason: invalid credentials, attempt count: 1, IP: ::ffff:${R('ip')}, username: ${R('username')}`,
    );
    expect(red('Detected external IP. IP: "185.65.134.77"')).toBe(
      `Detected external IP. IP: "${R('ip')}"`,
    );
    expect(red('Successfully listening on IP. IP: "10.2.0.2". Port: "TCP/51413"')).toBe(
      'Successfully listening on IP. IP: "10.2.0.2". Port: "TCP/51413"',
    );
    expect(red('API key qbt_23456789ABCDEFGHJKLMNPQRSTUV rotated')).toBe(
      `API key ${R('apikey')} rotated`,
    );
  });

  it('SABnzbd', () => {
    expect(red(`Failed to connect: Server news.eweka.nl:563 requires username and password.`)).toBe(
      `Failed to connect: Server ${R('host')}:563 requires username and password.`,
    );
    expect(
      red('Server news.newshosting.com:563: authinfo user usenetuser42 / pass n3wsP4ss!'),
    ).toBe(`Server ${R('host')}:563: authinfo user ${R('username')} / pass ${R('password')}`);
    expect(red('API Key Incorrect (X-Forwarded-For: 85.1.2.3) >Mozilla/5.0')).toBe(
      `API Key Incorrect (X-Forwarded-For: ${R('ip')}) >Mozilla/5.0`,
    );
  });

  it('Gluetun / WireGuard / OpenVPN', () => {
    expect(red('2026-11-07T19:47:26Z INFO [wireguard] Connecting to 185.213.154.68:51820')).toBe(
      `2026-11-07T19:47:26Z INFO [wireguard] Connecting to ${R('ip')}:51820`,
    );
    expect(red('INFO [ip getter] Public IP address is 185.213.154.69 (Sweden, Stockholm)')).toBe(
      `INFO [ip getter] Public IP address is ${R('ip')} (Sweden, Stockholm)`,
    );
    expect(
      red(
        'ERROR [vpn] WIREGUARD_PRIVATE_KEY=Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5PT0= invalid',
      ),
    ).toContain(`WIREGUARD_PRIVATE_KEY=${R('key')} invalid`);
    // An unknown WireGuard key in free text.
    expect(red('PrivateKey yJ8sN2rQ4tV6wX8zA0bC2dE4fG6hI8jK0lM2nO4pQ0Y= bad')).toBe(
      `PrivateKey ${R('key')} bad`,
    );
    // Gluetun's own half-masked keys (gosettings.ObfuscateKey), owner test 2026-11-27.
    expect(red('|   |   ├── Private key: wOE...NA=')).toBe(`|   |   ├── Private key: ${R('key')}`);
    expect(red('├── Pre-shared key: ab...yz')).toBe(`├── Pre-shared key: ${R('key')}`);
    expect(red('├── Encrypted key: x/Q...k== (key passhrapse [set])')).toBe(
      `├── Encrypted key: ${R('key')} (key passhrapse [set])`,
    );
    expect(red('DEBUG [wireguard] Wireguard client private key: a+b...c9=')).toBe(
      `DEBUG [wireguard] Wireguard client private key: ${R('key')}`,
    );
    expect(red('├── Public IP API: ipinfo (token ab1...f9z)')).toBe(
      `├── Public IP API: ipinfo (token ${R('key')})`,
    );
    // Ordinary text with dots stays.
    expect(red('Connecting... done. Loading...')).toBe('Connecting... done. Loading...');
    expect(red('OPENVPN_PASSWORD="s3cr3t pass" OPENVPN_USER=p1234567')).toBe(
      `OPENVPN_PASSWORD="${R('password')}" OPENVPN_USER=${R('username')}`,
    );
    expect(red('Peer Connection Initiated with [AF_INET]89.38.97.130:1194')).toBe(
      `Peer Connection Initiated with [AF_INET]${R('ip')}:1194`,
    );
    const ovpn =
      'remote 1.2.3.4 1194\n<key>\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n</key>\n<ca>\nMIIB\n</ca>';
    const out = red(ovpn);
    expect(out).not.toContain('MIIEvQ');
    expect(out).toContain(`<key>${R('key')}</key>`);
    expect(red('-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN\n-----END PRIVATE KEY-----')).toBe(
      R('key'),
    );
  });

  it('Jellyfin', () => {
    expect(
      red(`X-Emby-Authorization: MediaBrowser Client="EasyArr", Token="${'a1'.repeat(16)}"`),
    ).not.toContain('a1a1a1a1');
    expect(red('Authorization: MediaBrowser Token=abc123secret')).toBe(
      `Authorization: MediaBrowser ${R('token')}`,
    );
    expect(red('User mira_k authenticated from 192.168.2.50')).toBe(
      `User ${R('username')} authenticated from 192.168.2.50`,
    );
  });

  it('Seerr / Cleanuparr', () => {
    expect(red('[Auth]: Failed sign-in attempt {"ip":"85.1.2.3","email":"me@example.com"}')).toBe(
      `[Auth]: Failed sign-in attempt {"ip":"${R('ip')}","email":"${R('email')}"}`,
    );
    expect(
      red(
        'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U',
      ),
    ).toBe(`token ${R('token')}`);
  });

  // Line shapes: Bazarr 1.6.2, Seerr 3.5.1, Cleanuparr 2.10.12 (real output or their source; docs/dev/research).
  it.each([
    // Bazarr masks only the last 8 characters of a key.
    [
      'url: /api/v3/series/?apikey=0123456789abcdef01234567xxxxxxxx (Caused by',
      `url: /api/v3/series/?apikey=${R('apikey')} (Caused by`,
    ],
    [
      "HTTPConnectionPool(host='sonarr.quokka-home.net', port=8989): Failed to resolve 'sonarr.quokka-home.net' (",
      `HTTPConnectionPool(host='${R('host')}', port=8989): Failed to resolve '${R('host')}' (`,
    ],
    ['submitting email to "smtp.quokka-home.net"', `submitting email to "${R('host')}"`],
    [
      'Failed to retrieve profiles: getaddrinfo EAI_AGAIN radarr.quokka-home.net',
      `Failed to retrieve profiles: getaddrinfo EAI_AGAIN ${R('host')}`,
    ],
    [
      "Host: media.quokka-home.net. is not in the cert's altnames: DNS:*.quokka-home.net, DNS:nas.quokka-home.net",
      `Host: ${R('host')}. is not in the cert's altnames: DNS:*.${R('host')}, DNS:${R('host')}`,
    ],
    // Notification addresses.
    [
      'Could not load Discord URL: discord://1122334455/FakeTok',
      `Could not load Discord URL: discord://${R('secret')}`,
    ],
    [
      'Unparseable URL mailtos://quokka:Mail-55@gmail.com?to=a',
      `Unparseable URL mailtos://${R('secret')}`,
    ],
    ['Unparseable URL gibberish://t...c/def', `Unparseable URL gibberish://${R('secret')}`],
    [
      'POST https://discord.com/api/webhooks/112233445566778899/FakeWebhook_Token-1 401',
      `POST https://${R('host')}/api/webhooks/${R('secret')} 401`,
    ],
    [
      'POST https://hooks.slack.com/services/T0FAKE/B0FAKE/FakeSlack 404',
      `POST https://${R('host')}/services/${R('secret')} 404`,
    ],
    [
      'POST https://notifiarr.com/api/v1/notification/passthrough/01234567-89ab-cdef-0123-456789abcdef 401',
      `POST https://${R('host')}/api/v1/notification/passthrough/${R('secret')} 401`,
    ],
    [
      'https://api.telegram.org/bot7123456789:AAHfakeTelegramBotTokenFake12345678/sendMessage',
      `https://${R('host')}/bot${R('token')}/sendMessage`,
    ],
    ['GET /x?url=a%26apikey%3Dabc123%26t%3D1 500', `GET /x?url=a%26apikey%3D${R('apikey')} 500`],
    ['next=https%3A%2F%2Fbob%3Apw%40nas.quokka.net%2Fx', `next=https%3A%2F%2F${R('secret')}`],
    // Who a notification goes to.
    [
      'A connection error occurred sending Telegram:-1001234567890 notification.',
      `A connection error occurred sending Telegram:${R('secret')} notification.`,
    ],
    [
      'A Connection error occurred sending JSON notification to hook.quokka-home.net.',
      `A Connection error occurred sending JSON notification to ${R('secret')}`,
    ],
    [
      "Failed to send ntfy notification to topic 'quokka-topic': Unauthorized, error=401.",
      `Failed to send ntfy notification to topic '${R('secret')}': Unauthorized, error=401.`,
    ],
    [
      'Dropped invalid phone # (+49 170 1234567) specified.',
      `Dropped invalid phone # ${R('secret')}`,
    ],
    // User names in sentences.
    [
      'Failed authentication from 172.21.0.1 for user Quokka Admin',
      `Failed authentication from 172.21.0.1 for user ${R('username')}`,
    ],
    [
      'Failed login attempt 1 for user quokka, locked for 2s',
      `Failed login attempt 1 for user ${R('username')}, locked for 2s`,
    ],
    [
      "Migrated Plex configuration to OAuth for user 'quokka'",
      `Migrated Plex configuration to OAuth for user ${R('username')}`,
    ],
    [
      'Plex account linked for user quokka: Quokka P.',
      `Plex account linked for user ${R('username')}`,
    ],
    [
      'User Quokka Admin logged in (2FA disabled)',
      `User ${R('username')} logged in (2FA disabled)`,
    ],
    [
      'User quokka authenticated via OIDC (subject: abc-1)',
      `User ${R('username')} authenticated via OIDC (subject: ${R('username')})`,
    ],
    [
      'User New Person has no valid email address',
      `User ${R('username')} has no valid email address`,
    ],
    ['Username changed from quokka to wombat', `Username changed from ${R('username')}`],
    [
      'OIDC account linked with subject: abc-1 by user: quokka',
      `OIDC account linked with subject: ${R('username')} by user: ${R('username')}`,
    ],
    [
      'OIDC subject mismatch. Expected: abc-1, Got: xyz-2',
      `OIDC subject mismatch. ${R('username')}`,
    ],
    [
      'Sending reset password email for quokka@quokka-home.net',
      `Sending reset password email for ${R('email')}`,
    ],
    // Cookies: every pair, not only the first.
    ['Cookie: sid=abc; PHPSESSID=def', `Cookie: ${R('token')}`],
    [
      'Generated new persistent Plex client identifier: 168e3fcb-0000',
      `Generated new persistent Plex client identifier: ${R('secret')}`,
    ],
  ])('Bazarr / Seerr / Cleanuparr: %s', (line, safe) => {
    expect(red(line)).toBe(safe);
    expect(red(safe)).toBe(safe);
  });

  // Line shapes: Jellyfin 12.4 UserManager and SessionManager (real output or their source).
  it.each([
    [
      'Authentication request for "Aunt Berta" has succeeded.',
      `Authentication request for "${R('username')}" has succeeded.`,
    ],
    [
      'Authentication request for "Aunt Berta" has been denied (IP: "172.31.0.1").',
      `Authentication request for "${R('username')}" has been denied (IP: "172.31.0.1").`,
    ],
    [
      'Authentication request for "Berta" is not allowed at this time due parental restrictions (IP: "172.31.0.1").',
      `Authentication request for "${R('username')}" is not allowed at this time due parental restrictions (IP: "172.31.0.1").`,
    ],
    [
      'Authentication request for "Berta" forbidden: remote access disabled and user not in local network (IP: "172.31.0.1").',
      `Authentication request for "${R('username')}" forbidden: remote access disabled and user not in local network (IP: "172.31.0.1").`,
    ],
    [
      'Disabling user "Aunt Berta" due to 3 unsuccessful login attempts.',
      `Disabling user ${R('username')} due to 3 unsuccessful login attempts.`,
    ],
    [
      'User "Aunt Berta" started playback of \'Sintel\' ("Jellyfin Web" "12.4.0")',
      `User ${R('username')} started playback of 'Sintel' ("Jellyfin Web" "12.4.0")`,
    ],
    [
      'User "Aunt Berta" stopped playback of \'Sintel\' at "5000"ms',
      `User ${R('username')} stopped playback of 'Sintel' at "5000"ms`,
    ],
  ])('Jellyfin: %s', (line, safe) => {
    expect(red(line)).toBe(safe);
    expect(red(safe)).toBe(safe);
  });

  // Line shapes: SABnzbd 5.1.3 urlgrabber.py, qBittorrent 5.3.0 sessionimpl.cpp, Servarr's
  // HttpException, DiskStationProxyBase, NtfyProxy and CleanseLogMessage tests, Apprise ntfy.py.
  it.each([
    [
      `Grabbing URL https://nzb.example/getnzb/abc.nzb&i=37292&r=${FAKE_KEY}`,
      `Grabbing URL https://${R('host')}/getnzb/abc.nzb&i=37292&r=${R('token')}`,
    ],
    [
      `{"value":"http://nzb.example/rss?t=-2\\u0026dl=1\\u0026r=${FAKE_KEY}\\u0026num=50"}`,
      `{"value":"http://${R('host')}/rss?t=-2\\u0026dl=1\\u0026r=${R('token')}\\u0026num=50"}`,
    ],
    [
      `https://t.example/rss/torrents?rsskey=${FAKE_KEY}&search=`,
      `https://${R('host')}/rss/torrents?rsskey=${R('key')}&search=`,
    ],
    [`{"rsskey":"${FAKE_KEY}"}`, `{"rsskey":"${R('key')}"}`],
    [
      `https://t.example/torrents.php?action=download&id=123&authkey=${FAKE_KEY}&torrent_pass=${FAKE_KEY}`,
      `https://${R('host')}/torrents.php?action=download&id=123&authkey=${R('key')}&torrent_pass=${R('password')}`,
    ],
    [
      `Added tracker to torrent. Torrent: "a". Tracker: "https://t.example/${FAKE_KEY}/announce"`,
      `Added tracker to torrent. Torrent: "a". Tracker: "https://${R('host')}/${R('token')}/announce"`,
    ],
    [
      `Removed tracker from torrent. Torrent: "a". Tracker: "https://t.example/announce/${FAKE_KEY}"`,
      `Removed tracker from torrent. Torrent: "a". Tracker: "https://${R('host')}/announce/${R('token')}"`,
    ],
    [
      `[GET] at [http://nas:5000/webapi/entry.cgi?version=1&_sid=${FAKE_KEY}]`,
      `[GET] at [http://nas:5000/webapi/entry.cgi?version=1&_sid=${R('token')}]`,
    ],
    [`QBT_SID_8080=${FAKE_KEY}; path=/`, `QBT_SID_8080=${R('token')}; path=/`],
    [`connect.sid=s%3A${FAKE_KEY}.abc`, `connect.sid=${R('token')}`],
    [`Sonarr API Key: ${FAKE_KEY}, port 8989`, `Sonarr API Key: ${R('apikey')}, port 8989`],
    [
      "Sent ntfy notification to 'https://ntfy.sh/quokka-topic'.",
      `Sent ntfy notification to '${R('secret')}'.`,
    ],
    [
      'HTTP request failed: [403:Forbidden] [POST] at [https://ntfy.sh/quokka-topic?icon=x]',
      `HTTP request failed: [403:Forbidden] [POST] at [https://${R('host')}/${R('secret')}?icon=x]`,
    ],
    [
      'Unable to send test message to quokka-topic',
      `Unable to send test message to ${R('secret')}`,
    ],
    // Prowlarr's CleanseLogMessageFixture (values made up).
    [
      'https://iptorrents.com/torrents/rss?u=1234567;tp=mySecret;l5;download',
      `https://${R('host')}/torrents/rss?u=1234567;tp=${R('token')};l5;download`,
    ],
    [
      'https://rss.omgwtfnzbs.org/rss-search.php?catid=19,20&api=mySecret&eng=1',
      `https://${R('host')}/rss-search.php?catid=19,20&api=${R('token')}&eng=1`,
    ],
    [
      'https://t.example/feeds.php?feed=torrents_tv&amp;auth=mySecret&amp;pid=mySecret',
      `https://${R('host')}/feeds.php?feed=torrents_tv&amp;auth=${R('token')}&amp;pid=${R('token')}`,
    ],
    ['see https://docs.ntfy.sh/publish/', `see https://${R('host')}/publish/`],
  ])('keys in links, sessions and topics: %s', (line, safe) => {
    expect(red(line)).toBe(safe);
    expect(red(safe)).toBe(safe);
  });

  it('stays fast on a long line without spaces (an embedded image)', () => {
    const line = `data:image/png;base64,${'aGVsbG8gd29ybGQ'.repeat(8000)}`;
    const start = performance.now();
    expect(red(line)).toBe(line);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it.each(['.', '-', 'a.', 'a-', 'a_'])('stays fast on a long run of "%s"', (unit) => {
    const line = unit.repeat(100_000 / unit.length);
    const start = performance.now();
    expect(red(line)).toBe(line);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it('e-mail addresses and IPv6', () => {
    expect(red('mail from Jane.Doe+arr@proton.me')).toBe(`mail from ${R('email')}`);
    expect(red('connect to 2a02:810d:4b3f:1200::1 failed')).toBe(`connect to ${R('ip')} failed`);
    expect(red('link-local fe80::1c2b:3a4d:5e6f:7a8b')).toBe(
      'link-local fe80::1c2b:3a4d:5e6f:7a8b',
    );
    // Times are not addresses.
    expect(red('at 12:34:56 something')).toBe('at 12:34:56 something');
  });

  it('hides private addresses only when asked', () => {
    expect(red('from 192.168.2.208 and 10.21.0.5', true)).toBe(
      `from ${R('private-ip')} and ${R('private-ip')}`,
    );
    expect(red('fd12:3456:789a::1', true)).toBe(R('private-ip'));
    // Loopback and 0.0.0.0 never identify anyone.
    expect(red('listening on 0.0.0.0 and 127.0.0.1', true)).toBe(
      'listening on 0.0.0.0 and 127.0.0.1',
    );
  });

  it('keeps things that help and identify nobody', () => {
    for (const ok of [
      'GET http://localhost:8989/apps/sonarr/api/v3/health 200',
      'http://w1kyu-easyarr_vpn_1:8080/api',
      'pulled ghcr.io/w1kyu/easyarr@sha256:1b1a69dc015ecf74c2e46bda83039efa9ee8e1fd42facfd9d34aaf2ccfb777a3',
      'Open http://umbrel.local:39000',
      'The.Show.S01E02.1080p.WEB-DL.mkv imported',
      'see https://github.com/w1kyu/easyarr/issues',
      "Failed to resolve 'api.github.com'",
      "HTTPConnectionPool(host='jellyfin', port=8096)",
      'Handled 400 during request to /api/configuration/sonarr/instances/test',
      'User settings saved',
      // Short names and words that look like the keys above.
      'TLS: Initial packet from [AF_INET]10.2.0.1:1194, sid=0f1c2d3e 4a5b6c7d',
      'inside=0123456789abc r=0123456789abc',
      'GET /avatar/quokka?d=mm&r=g&s=200 200',
      // Process ids, ciphers and Synology's API names are not tracker keys.
      'Started unrar pid=1234567 auth=password-file api=enabled-for-all tp=0123456789',
      '[openvpn] cipher=AES-256-GCM;auth=SHA256;pid=4194304',
      '[GET] at [http://nas:5000/webapi/entry.cgi?api=SYNO.DownloadStation2.Task&version=2]',
      'GET /x?auth=true&api=3&pid=42&tp=1 200',
      'Failed to decrypt API key: InvalidToken',
      'Invalid API key: You must be granted a valid key.',
      'API Key missing, please enter the api key from Config->General into your 3rd party program: 127.0.0.1',
      'https://image.tmdb.org/t/p/w500/1E5baAaEse26fej7uHcjOgEE2t2.jpg',
      'http://linuxtrackerdistribution/announce',
      'Recyclarr fetched https://raw.githubusercontent.com/TRaSH-Guides/Guides/master/x.json',
    ]) {
      expect(red(ok)).toBe(ok);
    }
  });

  it('never redacts an existing marker twice', () => {
    const once = red(`password=${ACCOUNT_PASSWORD}`);
    expect(red(once)).toBe(once);
    expect(once).toBe(`password=${R('password')}`);
  });
});

describe('redactValue', () => {
  it('replaces values of sensitive keys deeply, with typed markers', () => {
    const input = {
      apiKey: 'abc123456',
      nested: { password: 'hunter22', user: 'bob', port: 8989, list: [{ token: 'tok-123456' }] },
      WIREGUARD_PRIVATE_KEY: 'wOEI9rqq',
      nzb_key: 'nzbnzbnzb',
      email: 'me@example.com',
      note: `uses ${SONARR_KEY}`,
    };
    expect(redactValue(input, { known })).toEqual({
      apiKey: R('apikey'),
      nested: {
        password: R('password'),
        user: R('username'),
        port: 8989,
        list: [{ token: R('token') }],
      },
      WIREGUARD_PRIVATE_KEY: R('key'),
      nzb_key: R('apikey'),
      email: R('email'),
      note: `uses ${R('apikey')}`,
    });
  });

  it('never mutates its input and survives cycles and errors', () => {
    const input: Record<string, unknown> = { password: 'secret!!', ok: 1 };
    input['self'] = input;
    const out = redactValue(input) as Record<string, unknown>;
    expect(input['password']).toBe('secret!!');
    expect(out['password']).toBe(R('password'));
    expect(out['self']).toBe(out);
    const err = redactValue({ err: new Error(`bad ${SONARR_KEY}`) }, { known }) as {
      err: { message: string };
    };
    expect(err.err.message).toBe(`bad ${R('apikey')}`);
  });

  it('leaves empty values and flags alone', () => {
    expect(redactValue({ password: '', hasPassword: true })).toEqual({
      password: '',
      hasPassword: true,
    });
  });
});

describe('values with separators and camelCase names', () => {
  it.each([
    ['{"password":"ab,cd;ef gh","port":1}', `{"password":"${R('password')}","port":1}`],
    [`{'password': 'one two', 'x': 1}`, `{'password': '${R('password')}', 'x': 1}`],
    [String.raw`{"password":"ab\"cd ef"}`, `{"password":"${R('password')}"}`],
    [
      '{"plexToken":"abc123","authPass":"p&q"}',
      `{"plexToken":"${R('token')}","authPass":"${R('password')}"}`,
    ],
    // JSON inside a JSON string: the quotes have a backslash.
    [
      String.raw`{"body":"{\"password\":\"a's, b\\\"c\",\"port\":1}"}`,
      String.raw`{"body":"{\"password\":\"${R('password')}\",\"port\":1}"}`,
    ],
    // The value itself starts with a quote or a backslash.
    [String.raw`{"password":"\"ab","a":1}`, `{"password":"${R('password')}","a":1}`],
    [String.raw`{"password":"\\","a":1}`, `{"password":"${R('password')}","a":1}`],
    [String.raw`{'password':'\'ab','a':1}`, `{'password':'${R('password')}','a':1}`],
    [
      String.raw`{"body":"{\"password\":\"\\\"ab\",\"a\":1}"}`,
      String.raw`{"body":"{\"password\":\"${R('password')}\",\"a\":1}"}`,
    ],
    [
      String.raw`{"body":"{\"password\":\"\\\\\",\"a\":1}"}`,
      String.raw`{"body":"{\"password\":\"${R('password')}\",\"a\":1}"}`,
    ],
    [String.raw`{\"X-Api-Key\": \"short-1\"}`, String.raw`{\"X-Api-Key\": \"${R('apikey')}\"}`],
    [String.raw`{\"password\":\"\",\"a\":\"b\"}`, String.raw`{\"password\":\"\",\"a\":\"b\"}`],
    // No closing quote (a cut-off line): the rest of that line, and only of that line.
    ['password="cut off, x;y', `password="${R('password')}`],
    [`{'token': 'cut off\nnext line`, `{'token': '${R('token')}\nnext line`],
    [String.raw`{"password":"ab\"cd ef`, `{"password":"${R('password')}`],
    // Servarr's own environment variables have two underscores.
    [
      'SONARR__AUTH__APIKEY=abc123 _token=abc',
      `SONARR__AUTH__APIKEY=${R('apikey')} _token=${R('token')}`,
    ],
    ['password="" next "word"', 'password="" next "word"'],
  ])('%s', (line, expected) => {
    expect(redactText(line)).toBe(expected);
  });
});

describe("Servarr's settings lists", () => {
  // Shape and names from GET /indexer/schema of Prowlarr 2.7.0.
  const field = (name: string, value: unknown, privacy: string) => ({
    order: 1,
    name,
    label: 'A label',
    helpText: 'Some help, with a comma',
    value,
    type: 'textbox',
    advanced: false,
    privacy,
    isFloat: false,
  });
  const fields = [
    field('baseUrl', '/nzb', 'normal'),
    field('apiKey', 'Zq9 "x, y\\', 'apiKey'),
    field('pid', 'w7Kp2', 'password'),
    field('aPIUser', 'maria', 'userName'),
    field('minimumSeeders', 1, 'normal'),
    field('password', 'x7', 'normal'),
    field('info_password', 'Same as on the site', 'normal'),
  ];
  const masked = [
    '/nzb',
    '[REDACTED:apikey]',
    '[REDACTED:password]',
    '[REDACTED:username]',
    1,
    '[REDACTED:password]',
    'Same as on the site',
  ];

  it('masks the value of a secret setting, also in text', () => {
    const values = (v: { value?: unknown }[]) => v.map((f) => f.value);
    expect(values(redactValue(fields))).toEqual(masked);
    const once = JSON.stringify({ fields });
    expect(values(JSON.parse(redactText(once)).fields)).toEqual(masked);
    expect(values(JSON.parse(redactText(JSON.stringify({ fields }, null, 2))).fields)).toEqual(
      masked,
    );
    // The body of a request inside a JSON log line, and one level deeper.
    const twice = redactText(JSON.stringify({ body: once }));
    expect(values(JSON.parse(JSON.parse(twice).body).fields)).toEqual(masked);
    // (There, a value that ends in a backslash takes the rest of the line with it.)
    const inner = once.replace('y\\\\"', 'y"');
    const thrice = redactText(JSON.stringify({ m: JSON.stringify({ body: inner }) }));
    expect(values(JSON.parse(JSON.parse(JSON.parse(thrice).m).body).fields)).toEqual(masked);
  });

  it('keeps settings without a value, and other names', () => {
    for (const text of [
      '[{"name":"apiKey","label":"API Key"},{"name":"baseUrl","value":"/nzb"}]',
      '{"name":"apiKey","value":null}',
      '{"name":"Clean up old tokens","value":"weekly"}',
    ]) {
      expect(redactText(text)).toBe(text);
      expect(redactValue(JSON.parse(text))).toEqual(JSON.parse(text));
    }
  });
});

describe('key classification', () => {
  it('recognises sensitive keys', () => {
    for (const k of [
      'password',
      'API_KEY',
      'apikey',
      'x-api-key',
      'secret',
      'Authorization',
      'cookie',
    ]) {
      expect(isSecretKey(k)).toBe(true);
    }
    for (const k of ['port', 'host', 'name', 'urlBase']) expect(isSecretKey(k)).toBe(false);
  });

  it('types them', () => {
    expect(typeForKey('OPENVPN_PASSWORD')).toBe('password');
    expect(typeForKey('wgPrivateKey')).toBe('key');
    expect(typeForKey('wgPresharedKey')).toBe('key');
    expect(typeForKey('apiKey')).toBe('apikey');
    expect(typeForKey('rssKey')).toBe('key');
    expect(typeForKey('authkey')).toBe('key');
    expect(typeForKey('accessToken')).toBe('token');
    expect(typeForKey('username')).toBe('username');
    expect(typeForKey('email')).toBe('email');
    expect(typeForKey('port')).toBeNull();
  });
});

describe('leaksSecret', () => {
  it('finds stored secrets (plain and URL-encoded) but not usernames/hosts', () => {
    const tricky = 'p@ss+word/secret=';
    const list = [...known, { value: tricky, type: 'password' as const }];
    expect(leaksSecret(`x ${SONARR_KEY} y`, list)).toBe(true);
    expect(leaksSecret(`url?pw=${encodeURIComponent(tricky)}`, list)).toBe(true);
    expect(redactText(`url?pw=${encodeURIComponent(tricky)}`, { known: list })).not.toContain(
      encodeURIComponent(tricky),
    );
    const quoted = [{ value: 'he"llo\\wor ld1', type: 'password' as const }];
    const json = JSON.stringify({ body: quoted[0]?.value });
    expect(leaksSecret(json, quoted)).toBe(true);
    expect(redactText(json, { known: quoted })).toBe(`{"body":"${R('password')}"}`);
    expect(leaksSecret('mira_k news.eweka.nl', list)).toBe(false);
    expect(leaksSecret(red(`x ${SONARR_KEY} ${USENET_PASSWORD}`), list)).toBe(false);
  });
});
