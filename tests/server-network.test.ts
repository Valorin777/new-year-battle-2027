import { describe, expect, it } from 'vitest';
import { chooseLanAddress } from '../server/network';
const ip = (address: string, internal = false) => ({ address, family: 'IPv4' as const, internal });
describe('local party address selection', () => {
  it('prefers real Wi-Fi over a VPN listed first', () => { expect(chooseLanAddress({ utun4: [ip('10.30.0.2')], en0: [ip('192.168.1.25')] })).toBe('192.168.1.25'); });
  it('prefers Ethernet over container adapters and ignores loopback/IPv6', () => { expect(chooseLanAddress({ docker0: [ip('172.17.0.1')], lo: [ip('127.0.0.1', true)], eth0: [ip('10.0.0.7')], en0: [{ address: 'fe80::1', family: 'IPv6', internal: false }] })).toBe('10.0.0.7'); });
  it('prefers a private physical address over link-local and has a loopback fallback', () => { expect(chooseLanAddress({ en0: [ip('169.254.1.5')], en1: [ip('192.168.0.8')] })).toBe('192.168.0.8'); expect(chooseLanAddress({ lo0: [ip('127.0.0.1', true)] })).toBe('127.0.0.1'); expect(chooseLanAddress({ utun4: [ip('10.30.0.2')] })).toBe('127.0.0.1'); });
});
