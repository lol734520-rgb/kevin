export const MAX_SEARCH_SITES = 4;
export const MAX_SEARCH_SOURCES = 6;

const SITE_SELECTOR = /(?:^|\s)(?:site:([^\s,;?!]*)|(?:только\s+)?(?:на\s+сайт[еах]|по\s+сайтам?)\s+([^\s,;?!]+\.[a-z][a-z0-9.-]*\/?))(?=$|[\s,;?!])/giu;

export function splitSites(text) {
  return text.trim().split(/[\s,;]+/).filter(Boolean);
}

export function normalizeSite(value) {
  if (typeof value !== "string" || value.length > 200) return "";
  const host = value.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/$/, "").replace(/\.$/, "");
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/.test(host)
      || /\.(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/.test(host)
      || /(?:^|\.)(?:localtest\.me|nip\.io|sslip\.io)$/.test(host)) return "";
  return host;
}

export function inlineSites(text) {
  return [...text.matchAll(SITE_SELECTOR)].map(([, explicit, natural]) => explicit ?? natural);
}

export function withoutInlineSites(text) {
  return text.replace(SITE_SELECTOR, " ").trim();
}
