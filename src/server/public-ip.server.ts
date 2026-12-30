import { isIP, BlockList } from 'node:net'

const privateIPs = new BlockList()
for (const [ip, mask] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
  ['0.0.0.0', 8],
] as const)
  privateIPs.addSubnet(ip, mask)
privateIPs.addAddress('::1', 'ipv6')
privateIPs.addSubnet('fc00::', 7, 'ipv6')
privateIPs.addSubnet('fe80::', 10, 'ipv6')
export function publicIP(ip: string) {
  return !!isIP(ip) && !privateIPs.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}
