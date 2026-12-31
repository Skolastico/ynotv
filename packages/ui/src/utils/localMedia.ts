/** This only selects playback behaviour. It is not a network permission check. */
export function isLocalUrl(value: string) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol)) return false;
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (host.startsWith('[')) {
      return /^\[(?:::1|f[cd][0-9a-f]{2}:.*|fe[89ab][0-9a-f]:.*)\]$/.test(host);
    }
    if (!host.includes('.') || /\.(?:local|lan|home\.arpa)$/.test(host)) return true;
    if (!/^\d+(?:\.\d+){3}$/.test(host)) return false;
    const [a, b] = host.split('.').map(Number);
    return a === 10 || a === 127 || (a === 169 && b === 254) || (a === 192 && b === 168)
      || (a === 172 && b >= 16 && b <= 31);
  } catch { return false; }
}
