const ALLOWED_PROTOCOLS = new Set(['http:', 'https:']);
const BLOCKED_HOSTNAMES = new Set(['localhost', '0.0.0.0']);

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split('.');
  if (parts.length !== 4 || parts.some((part) => !/^\d+$/.test(part))) {
    return false;
  }

  const octets = parts.map(Number);
  if (octets.some((octet) => octet < 0 || octet > 255)) {
    return false;
  }

  const [first, second] = octets;

  // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8 (loopback)
  if (first === 0 || first === 10 || first === 127) {
    return true;
  }

  // 169.254.0.0/16 (link-local / cloud metadata 169.254.169.254)
  if (first === 169 && second === 254) {
    return true;
  }

  // 172.16.0.0/12
  if (first === 172 && second !== undefined && second >= 16 && second <= 31) {
    return true;
  }

  // 192.168.0.0/16
  if (first === 192 && second === 168) {
    return true;
  }

  return false;
}

function isPrivateIpv6(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();

  if (normalized === '::' || normalized === '::1') {
    return true;
  }

  // IPv4-mapped IPv6 addresses (ex: ::ffff:127.0.0.1) poderiam burlar uma checagem que olhasse só IPv4
  if (normalized.startsWith('::ffff:')) {
    const mappedIpv4 = normalized.slice('::ffff:'.length);
    return isPrivateIpv4(mappedIpv4);
  }

  // Unique local addresses (fc00::/7 -> fc.. or fd..) and link-local (fe80::/10 -> fe80..febf)
  if (
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe8') ||
    normalized.startsWith('fe9') ||
    normalized.startsWith('fea') ||
    normalized.startsWith('feb')
  ) {
    return true;
  }

  return false;
}

export function isPrivateOrLocalHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();

  if (
    BLOCKED_HOSTNAMES.has(normalized) ||
    normalized.endsWith('.localhost') ||
    normalized.endsWith('.local')
  ) {
    return true;
  }

  return isPrivateIpv4(normalized) || isPrivateIpv6(normalized);
}

/**
 * Valida uma URL externa garantindo protocolo HTTP/HTTPS e bloqueando alvos locais/privados.
 *
 * Proteção contra SSRF (Server-Side Request Forgery): impede que usuários cadastrem URLs
 * internas (ex: localhost, 169.254.169.254) para forçar o servidor a sondar a própria rede.
 *
 * @throws Error caso a URL seja malformada, use protocolo proibido ou aponte para rede interna
 */
export function validateExternalUrl(rawUrl: string): URL {
  // new URL() já faz o parse e lança TypeError nativamente se a string não for uma URL válida
  const parsedUrl = new URL(rawUrl);

  if (!ALLOWED_PROTOCOLS.has(parsedUrl.protocol)) {
    throw new Error(`Protocolo inválido: ${parsedUrl.protocol}`);
  }

  if (isPrivateOrLocalHost(parsedUrl.hostname)) {
    throw new Error(`Host local ou privado não permitido: ${parsedUrl.hostname}`);
  }

  return parsedUrl;
}
