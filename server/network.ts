import type { NetworkInterfaceInfo } from 'node:os';
import { isIP } from 'node:net';

type Interface = Pick<NetworkInterfaceInfo, 'address' | 'family' | 'internal'>;
/** Prefer a real local Wi-Fi/Ethernet address over VPN and container adapters. */
export function chooseLanAddress(interfaces: Record<string, readonly Interface[] | undefined>): string {
  const candidates = Object.entries(interfaces).flatMap(([name, entries]) => (entries || []).filter(entry => !entry.internal && entry.family === 'IPv4' && isIP(entry.address) === 4).map(entry => {
    const [a, b] = entry.address.split('.').map(Number);
    const privateAddress = a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
    const physical = /^(en\d+|en[pxs][a-z0-9]+|eth\d+|wlan\d+|wi-?fi|ethernet)$/i.test(name);
    const virtual = /^(utun|tun|tap|bridge|br-|veth|docker|vmnet|virbr|tailscale|zt|ppp|awdl|llw)/i.test(name);
    const score = (physical ? 100 : 40) + (privateAddress ? 50 : 0) - (virtual ? 150 : 0) - (a === 169 && b === 254 ? 100 : 0) + (name === 'en0' ? 3 : name === 'en1' ? 2 : 0);
    return { address: entry.address, name, score };
  }));
  const best = candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))[0];
  return best && best.score >= 0 ? best.address : '127.0.0.1';
}
