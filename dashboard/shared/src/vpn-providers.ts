import { GLUETUN_SERVERS } from './vpn-servers.generated.js';

/**
 * VPN provider catalog (SPEC §9.2). Every provider Gluetun supports, grouped for beginners, with the
 * fields each provider + protocol needs. The server builds Gluetun's settings from it
 * (`buildVpnEnv`), the wizard builds its form from it. Checked against Gluetun's own lists in
 * vpn-providers.test.ts (D-042).
 */

export const VPN_PROTOCOLS = ['wireguard', 'openvpn'] as const;
export type VpnProtocol = (typeof VPN_PROTOCOLS)[number];
export type VpnGroup = 'recommended' | 'works' | 'custom';
/** auto = Gluetun asks the provider for a port; static = the user reserves one in the provider's panel. */
export type PortForwardingSupport = 'auto' | 'static' | 'none';

export type VpnFieldId =
  | 'wgPrivateKey'
  | 'wgPresharedKey'
  | 'wgAddresses'
  | 'username'
  | 'password'
  | 'clientCert'
  | 'clientKey'
  | 'encryptedKey'
  | 'keyPassphrase'
  | 'wgConfig'
  | 'ovpnConfig';

export interface VpnFieldRef {
  id: VpnFieldId;
  required: boolean;
}

export interface VpnProvider {
  /** Our id (URL-safe). */
  id: string;
  /** Product name (not translated). */
  name: string;
  /** VPN_SERVICE_PROVIDER value. */
  gluetun: string;
  group: VpnGroup;
  protocols: Partial<Record<VpnProtocol, { fields: readonly VpnFieldRef[] }>>;
  portForwarding: PortForwardingSupport;
  /** Offers "I use the free plan" (Gluetun's FREE_ONLY filter). */
  freePlan?: boolean;
  signupUrl?: string;
  /** Docs page slug: a full guide (`vpn/<id>`) or the generic one. */
  tutorial: string;
}

const req = (id: VpnFieldId): VpnFieldRef => ({ id, required: true });
const opt = (id: VpnFieldId): VpnFieldRef => ({ id, required: false });
const USER_PASS = { fields: [req('username'), req('password')] };
const WG_KEY_ADDR = { fields: [req('wgPrivateKey'), req('wgAddresses')] };

/**
 * Notes on choices (verified against Gluetun v3.41.3 source + wiki, see PROGRESS.md):
 * - Port forwarding in Gluetun: Perfect Privacy, PIA, PrivateVPN, ProtonVPN (auto); AirVPN uses
 *   ports reserved in its client area (static).
 * - WireGuard in Gluetun: AirVPN, FastestVPN, IVPN, Mullvad, NordVPN, ProtonVPN, Surfshark, Windscribe.
 * - Mullvad removed OpenVPN on 2026-01-15 → WireGuard only, although Gluetun still lists servers.
 * - ProtonVPN and NordVPN WireGuard addresses have Gluetun defaults → only the key is needed.
 */
export const VPN_PROVIDERS: readonly VpnProvider[] = [
  // --- Best for torrents (port forwarding) ---------------------------------------------------------
  {
    id: 'protonvpn',
    name: 'Proton VPN',
    gluetun: 'protonvpn',
    group: 'recommended',
    protocols: { wireguard: { fields: [req('wgPrivateKey')] }, openvpn: USER_PASS },
    portForwarding: 'auto',
    freePlan: true,
    signupUrl: 'https://protonvpn.com/pricing',
    tutorial: 'vpn/protonvpn',
  },
  {
    id: 'pia',
    name: 'Private Internet Access (PIA)',
    gluetun: 'private internet access',
    group: 'recommended',
    protocols: { openvpn: USER_PASS },
    portForwarding: 'auto',
    signupUrl: 'https://www.privateinternetaccess.com/buy-vpn-online',
    tutorial: 'vpn/pia',
  },
  {
    id: 'airvpn',
    name: 'AirVPN',
    gluetun: 'airvpn',
    group: 'recommended',
    protocols: {
      wireguard: { fields: [req('wgPrivateKey'), req('wgPresharedKey'), req('wgAddresses')] },
      openvpn: { fields: [req('clientCert'), req('clientKey')] },
    },
    portForwarding: 'static',
    signupUrl: 'https://airvpn.org/buy/',
    tutorial: 'vpn/airvpn',
  },
  {
    id: 'privatevpn',
    name: 'PrivateVPN',
    gluetun: 'privatevpn',
    group: 'recommended',
    protocols: { openvpn: USER_PASS },
    portForwarding: 'auto',
    signupUrl: 'https://privatevpn.com/',
    tutorial: 'vpn/generic',
  },
  {
    id: 'perfectprivacy',
    name: 'Perfect Privacy',
    gluetun: 'perfect privacy',
    group: 'recommended',
    protocols: { openvpn: USER_PASS },
    portForwarding: 'auto',
    signupUrl: 'https://www.perfect-privacy.com/',
    tutorial: 'vpn/generic',
  },
  // --- Works (no port forwarding → torrents can be slower) -----------------------------------------
  {
    id: 'mullvad',
    name: 'Mullvad',
    gluetun: 'mullvad',
    group: 'works',
    protocols: { wireguard: WG_KEY_ADDR },
    portForwarding: 'none',
    signupUrl: 'https://mullvad.net/',
    tutorial: 'vpn/mullvad',
  },
  {
    id: 'nordvpn',
    name: 'NordVPN',
    gluetun: 'nordvpn',
    group: 'works',
    protocols: { wireguard: { fields: [req('wgPrivateKey')] }, openvpn: USER_PASS },
    portForwarding: 'none',
    signupUrl: 'https://nordvpn.com/pricing/',
    tutorial: 'vpn/nordvpn',
  },
  {
    id: 'surfshark',
    name: 'Surfshark',
    gluetun: 'surfshark',
    group: 'works',
    protocols: { wireguard: WG_KEY_ADDR, openvpn: USER_PASS },
    portForwarding: 'none',
    signupUrl: 'https://surfshark.com/pricing',
    tutorial: 'vpn/surfshark',
  },
  {
    id: 'windscribe',
    name: 'Windscribe',
    gluetun: 'windscribe',
    group: 'works',
    protocols: {
      wireguard: { fields: [req('wgPrivateKey'), req('wgPresharedKey'), req('wgAddresses')] },
      openvpn: USER_PASS,
    },
    portForwarding: 'none',
    signupUrl: 'https://windscribe.com/upgrade',
    tutorial: 'vpn/generic',
  },
  {
    id: 'ivpn',
    name: 'IVPN',
    gluetun: 'ivpn',
    group: 'works',
    protocols: {
      wireguard: WG_KEY_ADDR,
      // IVPN account IDs (i-XXXX-XXXX-XXXX) need no password.
      openvpn: { fields: [req('username'), opt('password')] },
    },
    portForwarding: 'none',
    signupUrl: 'https://www.ivpn.net/',
    tutorial: 'vpn/generic',
  },
  {
    id: 'fastestvpn',
    name: 'FastestVPN',
    gluetun: 'fastestvpn',
    group: 'works',
    protocols: { wireguard: WG_KEY_ADDR, openvpn: USER_PASS },
    portForwarding: 'none',
    tutorial: 'vpn/generic',
  },
  ...(
    [
      ['expressvpn', 'ExpressVPN', 'expressvpn'],
      ['ipvanish', 'IPVanish', 'ipvanish'],
      ['hidemyass', 'HideMyAss', 'hidemyass'],
      ['privado', 'Privado', 'privado'],
      ['purevpn', 'PureVPN', 'purevpn'],
      ['torguard', 'TorGuard', 'torguard'],
      ['vyprvpn', 'VyprVPN', 'vyprvpn'],
      ['slickvpn', 'SlickVPN', 'slickvpn'],
      ['giganews', 'Giganews', 'giganews'],
    ] as const
  ).map(([id, name, gluetun]): VpnProvider => ({
    id,
    name,
    gluetun,
    group: 'works',
    protocols: { openvpn: USER_PASS },
    portForwarding: 'none',
    tutorial: 'vpn/generic',
  })),
  {
    id: 'cyberghost',
    name: 'CyberGhost',
    gluetun: 'cyberghost',
    group: 'works',
    protocols: {
      openvpn: {
        fields: [req('username'), req('password'), req('clientCert'), req('clientKey')],
      },
    },
    portForwarding: 'none',
    tutorial: 'vpn/generic',
  },
  {
    id: 'vpnunlimited',
    name: 'VPN Unlimited',
    gluetun: 'vpn unlimited',
    group: 'works',
    protocols: {
      openvpn: {
        fields: [req('username'), req('password'), req('clientCert'), req('clientKey')],
      },
    },
    portForwarding: 'none',
    tutorial: 'vpn/generic',
  },
  {
    id: 'vpnsecure',
    name: 'VPNSecure',
    gluetun: 'vpnsecure',
    group: 'works',
    protocols: {
      openvpn: { fields: [req('clientCert'), req('encryptedKey'), req('keyPassphrase')] },
    },
    portForwarding: 'none',
    tutorial: 'vpn/generic',
  },
  // --- Anything else: the provider's own config file ------------------------------------------------
  {
    id: 'custom',
    name: 'Other / config file',
    gluetun: 'custom',
    group: 'custom',
    protocols: {
      wireguard: { fields: [req('wgConfig')] },
      openvpn: { fields: [req('ovpnConfig'), opt('username'), opt('password')] },
    },
    portForwarding: 'static',
    tutorial: 'vpn/custom',
  },
];

export function getVpnProvider(id: string): VpnProvider | undefined {
  return VPN_PROVIDERS.find((p) => p.id === id);
}

export function providerProtocols(p: VpnProvider): VpnProtocol[] {
  return VPN_PROTOCOLS.filter((proto) => p.protocols[proto]);
}

/** WireGuard first ("Recommended"): faster and simpler to set up. */
export function defaultProtocol(p: VpnProvider): VpnProtocol {
  return p.protocols.wireguard ? 'wireguard' : 'openvpn';
}

/** Locations the user can pick, per Gluetun's server list (empty = no choice offered). */
export function providerLocations(
  p: VpnProvider,
  protocol: VpnProtocol,
  opts: { portForwardOnly?: boolean; freeOnly?: boolean } = {},
): { env: string | null; values: readonly string[] } {
  const servers = GLUETUN_SERVERS[p.gluetun];
  const proto = servers?.protocols[protocol];
  if (!servers || !proto || !servers.locationEnv) return { env: null, values: [] };
  const values = opts.freeOnly
    ? proto.freeLocations
    : opts.portForwardOnly && proto.portForwardLocations.length > 0
      ? proto.portForwardLocations
      : proto.locations;
  return { env: servers.locationEnv, values };
}
