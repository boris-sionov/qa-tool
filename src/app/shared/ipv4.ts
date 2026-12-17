/** A dotted-quad IPv4 address: four numbers 0-255. */
export function isIpv4(ip: string): boolean {
    const parts = ip.trim().split('.');
    return parts.length === 4 && parts.every(p => /^\d{1,3}$/.test(p) && Number(p) <= 255);
}
