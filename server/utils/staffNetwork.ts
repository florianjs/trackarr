import { BlockList, isIP } from 'node:net';
import { normalizeIP } from './clientIp';

interface Role { isAdmin: boolean; isModerator: boolean }

// Deployment setting only. Never default to trusting proxy networks, and
// never contact an external service to identify a VPN or look up an address.
export function staffNetworkPolicy(spec: string | undefined) {
  const configured = Boolean(spec?.trim());
  const exits = new BlockList();
  const valid = !configured || (spec ?? '').split(',').every(entry => {
    const address = normalizeIP(entry);
    const family = isIP(address);
    if (!family || address.includes('%')) return false;
    exits.addAddress(address, family === 4 ? 'ipv4' : 'ipv6');
    return true;
  });
  return {
    configured,
    allows(role: Role, ip: string) {
      if (!configured || (!role.isAdmin && !role.isModerator)) return true;
      const address = normalizeIP(ip);
      const family = isIP(address);
      return valid && !!family && exits.check(address, family === 4 ? 'ipv4' : 'ipv6');
    },
  };
}

export const staffNetwork = staffNetworkPolicy(process.env.STAFF_VPN_EXITS);

export function requireStaffNetwork(role: Role, ip: string) {
  if (!staffNetwork.allows(role, ip)) {
    throw createError({ statusCode: 403, message: 'Connect to the approved staff VPN before signing in.', data: { code: 'STAFF_VPN' } });
  }
}
