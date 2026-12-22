import { useQuery } from '@tanstack/react-query';
import { api } from '~/lib/api';

export const VPN_CONFIG_KEY = ['vpn-config'] as const;

export function useVpnConfig() {
  return useQuery({ queryKey: VPN_CONFIG_KEY, queryFn: api.vpnConfig });
}
