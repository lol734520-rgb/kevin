import {webQuery} from "../docs/search-intent.mjs";

const MAX_SOURCES = 4;
const MAX_CANDIDATES = 6;
const WIKI_HEADERS = {Accept: "application/json", "User-Agent": "KevinAssistant/1.0 (https://github.com/lol734520-rgb/kevin)"};
const START_OF_FACT_QUESTION = /^(?:(?:подскажи|скажи),?\s+)?(?:(?:когда|в каком году)\s+(?:(?:был[аио]?|были)\s+)?(?:созда[а-я]+|основа[а-я]+|появил[а-я]+|откры[а-я]+|запусти[а-я]+)|что такое|кто такой|кто такая)(?!\p{L})\s*/iu;

function normalizeNames(text) {
  return text.replace(/(?<![\p{L}\p{N}])ют(?:уб|ьюб|юб)(?:а|у|ом|е)?(?![\p{L}\p{N}])/giu, "YouTube");
}

export function publicUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.replace(/\.$/, "");
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.href.length > 1500
        || !/\.[a-z][a-z0-9-]*$/i.test(host)
        || /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|lan|home|arpa)$/i.test(host)
        || /(?:^|\.)(?:localhost|localtest\.me|nip\.io|sslip\.io)$/i.test(host)
        || [...url.searchParams.keys()].some((key) => /token|pass|secret|signature|(?:^|[_-])key$|auth|credential|session/i.test(key))) return null;
    url.hostname = host;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(?:utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    }
    return url;
  } catch {
    return null;
  }
}

export async function fetchText(url, {headers, limit, timeout, body, transform}) {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeout);
  let reader;
  try {
    let response = await fetch(url, {
      headers,
      ...(body ? {method: "POST", body} : {}),
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw new Error("Source unavailable");
    }
    if (transform) response = transform(response);
    reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = "";
    while (true) {
      const {value, done} = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new Error("Source too large");
      text += decoder.decode(value, {stream: true});
    }
  } finally {
    clearTimeout(deadline);
    await reader?.cancel().catch(() => {});
  }
}

const XML_ENTITIES = {amp: "&", lt: "<", gt: ">", quot: '"', apos: "'"};

function rssField(item, name) {
  const raw = item.match(new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">", "i"))?.[1]?.trim() || "";
  if (raw.startsWith("<![CDATA[") && raw.endsWith("]]>")) return raw.slice(9, -3);
  return decodeEntities(raw);
}

function decodeEntities(value) {
  return value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (original, entity) => {
    if (entity.toLowerCase() === "nbsp") return " ";
    if (entity[0] !== "#") return XML_ENTITIES[entity.toLowerCase()] ?? original;
    const hex = entity[1].toLowerCase() === "x";
    const code = Number.parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : original;
  });
}

function siteName(url) {
  return url.hostname.replace(/^(?:www|m)\./, "");
}

async function discover(query) {
  const url = new URL("https://www.bing.com/search");
  const russian = /[а-яё]/i.test(query);
  url.search = new URLSearchParams({q: query, format: "rss", setlang: russian ? "ru" : "en", cc: russian ? "RU" : "US"});
  const rss = await fetchText(url, {headers: {Accept: "application/rss+xml"}, limit: 196608, timeout: 8500});
  const candidates = new Map();
  for (const [, item] of rss.matchAll(/<item>([\s\S]*?)<\/item>/gi)) {
    const link = publicUrl(rssField(item, "link"));
    if (!link || candidates.has(link.href)) continue;
    candidates.set(link.href, {url: link, title: rssField(item, "title")});
  }
  return [...candidates.values()];
}

async function encyclopedia(query, russian) {
  const domain = russian ? "ru.wikipedia.org" : "en.wikipedia.org";
  const url = new URL("https://" + domain + "/w/rest.php/v1/search/page");
  url.search = new URLSearchParams({q: query, limit: "4"});
  const body = await fetchText(url, {
    headers: WIKI_HEADERS,
    limit: 98304,
    timeout: 7500,
  });
  return (JSON.parse(body).pages || []).map(({title, key}) => ({
    title, url: new URL("https://" + domain + "/wiki/" + encodeURIComponent(key)),
  }));
}

function chooseCandidates(ordered) {
  const seen = new Set();
  const diverse = ordered.filter(({url: link}) => {
    const site = siteName(link);
    if (seen.has(site)) return false;
    seen.add(site);
    return true;
  });
  return [...new Set([...diverse, ...ordered])].slice(0, MAX_CANDIDATES);
}

async function tavily(query, key) {
  const body = await fetchText("https://api.tavily.com/search", {
    headers: {Authorization: "Bearer " + key, "Content-Type": "application/json"},
    body: JSON.stringify({query, search_depth: "advanced", max_results: MAX_CANDIDATES, include_raw_content: "markdown"}),
    limit: 2_500_000,
    timeout: 16000,
  });
  return (JSON.parse(body).results || []).flatMap((result) => {
    const url = publicUrl(result.url);
    if (!url || typeof result.raw_content !== "string" || result.raw_content.trim().length < 240) return [];
    return [{
      title: String(result.title || url.hostname).trim().slice(0, 180),
      url: url.href,
      text: relevantText(result.raw_content, query),
    }];
  });
}

function terms(text) {
  const normalized = normalizeNames(text).toLowerCase().replaceAll("ё", "е")
    .replace(/(?:созда[а-я]+|основа[а-я]+|появил[а-я]+|запусти[а-я]+|founded|established|created|launched)(?=$|[^\p{L}])/gu, "основан")
    .replace(/f[-‑– ]?(?:строк[а-я]*|strings?)/gu, "f-string");
  return new Set((normalized.match(/[\p{L}][\p{L}\p{N}.-]{2,}|\d+(?:\.\d+)+|\d{2,}/gu) || [])
    .map((word) => word.replace(/[.-]+$/, ""))
    .filter((word) => !/^(?:это|как|для|что|где|про|или|когда|какие|почему|можно|найди|скажи|расскажи|официальн.*|the|and|for|how|what|with|about|latest)$/.test(word))
    .map((word) => /[а-я]/.test(word) && word.length > 5 ? word.slice(0, -2) : word));
}

function relevantText(content, query) {
  const blocks = decodeEntities(content).split(/\n\s*\n/).flatMap((block) => {
    const text = block.replace(/\s+/g, " ").trim();
    return text.match(/[\s\S]{1,1100}/g) || [];
  });
  const queryTerms = terms(query);
  const ranked = blocks.map((block, index) => {
    const words = terms(block);
    const topical = [...queryTerms].filter((word) => words.has(word)).length;
    const score = topical * 10 + Math.min(block.length, 500) / 500;
    return {index, block, score};
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  const selected = new Set(ranked.slice(0, 4).map(({index}) => index));
  for (const {index} of ranked.slice(0, 3)) {
    if (blocks[index + 1]?.length > 100) selected.add(index + 1);
  }
  return [...selected].sort((a, b) => a - b)
    .map((index) => blocks[index]).join("\n\n[… фрагмент страницы …]\n\n");
}

async function wikiSummary(candidate) {
  const {url} = candidate;
  if (!/^(?:ru|en)\.wikipedia\.org$/.test(url.hostname) || !url.pathname.startsWith("/wiki/")) return null;
  const endpoint = new URL("/api/rest_v1/page/summary/" + url.pathname.slice("/wiki/".length), url.origin);
  const body = await fetchText(endpoint, {headers: WIKI_HEADERS, limit: 98304, timeout: 5000});
  const page = JSON.parse(body);
  const text = typeof page.extract === "string" ? page.extract.trim().slice(0, 4200) : "";
  if (page.type === "disambiguation" || text.length < 120) return null;
  return {title: String(page.title || candidate.title || url.hostname).trim().slice(0, 180), url: url.href, text};
}

async function readPage(candidate, query) {
  if (typeof HTMLRewriter === "function") {
    try {
      const page = await readHtml(candidate, query);
      if (page) return page;
    } catch {
      // Try the public reader when the page cannot be fetched from the Worker.
    }
  }
  try {
    const summary = await wikiSummary(candidate);
    if (summary) return summary;
  } catch {
    // Continue with the public reader if the encyclopedia API has no extract.
  }
  const body = await fetchText("https://r.jina.ai/" + candidate.url.href, {
    headers: {
      Accept: "application/json",
      "X-Timeout": "10",
      "X-Engine": "direct",
      "X-Remove-Selector": "header, footer, nav, script",
    },
    limit: 1_500_000,
    timeout: 12500,
  });
  const result = JSON.parse(body);
  const page = result.data;
  const url = publicUrl(page?.url);
  const content = typeof page?.content === "string" ? page.content.trim() : "";
  const title = String(page?.title || candidate.title || url?.hostname || "").replace(/\s+/g, " ").trim().slice(0, 180);
  if (result.code !== 200 || !url || content.length < 240
      || /^(?:just a moment|access denied|attention required|security check|page not found|verify you are human)\b/i.test(title)
      || /captcha detected|target url returned error/i.test(String(page.warning || ""))) return null;
  const date = typeof page.publishedTime === "string" ? page.publishedTime.match(/^\d{4}-\d{2}-\d{2}/)?.[0] : undefined;
  return {title, url: url.href, ...(date ? {date} : {}), text: relevantText(content, query)};
}

async function readHtml(candidate, query) {
  const parts = {body: "", main: "", article: ""};
  const capture = (name) => ({
    text(chunk) {
      if (parts[name].length < 300000) parts[name] += chunk.text;
    },
  });
  let published = "";
  let pageTitle = "";
  const rewriter = new HTMLRewriter();
  for (const selector of ["script", "style", "noscript", "svg", "nav", "footer", "aside", "[hidden]"]) {
    rewriter.on(selector, {element(element) { element.remove(); }});
  }
  for (const name of Object.keys(parts)) rewriter.on(name, capture(name));
  rewriter.on("head > title", {text(chunk) { pageTitle += chunk.text; }});
  // Preserve paragraph boundaries in the extracted text.
  for (const tag of ["p", "h1", "h2", "h3", "h4", "pre", "li", "tr", "br"]) {
    rewriter.on(tag, {
      element() {
        for (const name of ["body", "main", "article"]) {
          if (parts[name].length > 0 && parts[name].length < 300000) parts[name] += "\n\n";
        }
      },
    });
  }
  rewriter.on('meta[property="article:published_time"]', {
    element(element) { published = element.getAttribute("content") || ""; },
  });
  await fetchText(candidate.url, {
    headers: {Accept: "text/html, application/xhtml+xml", "User-Agent": "KevinAssistant/1.0 (https://github.com/lol734520-rgb/kevin)"},
    limit: 1_800_000,
    timeout: 8500,
    transform(response) {
      if (!/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get("Content-Type") || "")) {
        return new Response("");
      }
      return rewriter.transform(response);
    },
  });
  const content = [parts.main, parts.article, parts.body].map((part) => part.trim())
    .find((part) => part.length >= 240);
  const title = decodeEntities(pageTitle.trim() || candidate.title || candidate.url.hostname)
    .replace(/\s+/g, " ").slice(0, 180);
  if (!content || /^(?:just a moment|access denied|attention required|security check|page not found|verify you are human)\b/i.test(title)) return null;
  const date = published.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return {title, url: candidate.url.href, ...(date ? {date} : {}), text: relevantText(content, query)};
}

export async function researchWeb(message, tavilyKey) {
  const links = [...message.matchAll(/https?:\/\/[^\s<>"`]+/gi)];
  const given = new Map();
  for (const [link] of links) {
    const url = publicUrl(link.replace(/[),.!?\]»]+$/, ""));
    if (url) given.set(url.href, {url});
  }
  const typed = message.replace(/https?:\/\/[^\s<>"`]+/gi, " ");
  const context = normalizeNames(typed);
  const query = given.size ? context : webQuery(context);
  const topic = query.replace(START_OF_FACT_QUESTION, "").trim() || query;
  if (links.length && !given.size) return [];
  if (!given.size && !query) return [];
  if (!given.size && tavilyKey) {
    try {
      const results = await tavily(query, tavilyKey);
      if (results.length) return [...new Map(results.map((page) => [page.url, page])).values()].slice(0, MAX_SOURCES);
    } catch {
      // The public search remains available if the optional provider fails.
    }
  }
  let candidates = [...given.values()].slice(0, MAX_CANDIDATES);
  if (!given.size) {
    const russian = /[а-яё]/i.test(typed);
    const results = await Promise.allSettled([discover(query), encyclopedia(topic, russian)]);
    if (results.every(({status}) => status === "rejected")) throw new Error("Search providers unavailable");
    const [web, wiki] = results.map((result) => result.value || []);
    const words = terms(topic);
    const years = [...words].filter((word) => /^\d{2,4}$/.test(word));
    const score = ({title}) => {
      const normalizedTitle = normalizeNames(title).toLowerCase().trim();
      const overlap = [...terms(title)].filter((word) => words.has(word)).length;
      return overlap * 2 + (normalizedTitle === topic.toLowerCase() ? 4 : 0);
    };
    const matchingWiki = wiki.filter(({title}) => {
      const year = title.match(/\((\d{2,4})\)/)?.[1];
      return !year || !years.length || years.includes(year);
    });
    candidates = chooseCandidates([...web, ...matchingWiki].sort((a, b) => score(b) - score(a)));
  }
  const results = await Promise.allSettled(candidates.map((candidate) => readPage(candidate, context)));
  const pages = new Map();
  const queryTerms = terms(topic);
  for (const result of results) {
    if (result.status !== "fulfilled" || !result.value || pages.has(result.value.url)) continue;
    const page = result.value;
    const pageTerms = terms(page.title + " " + page.text);
    const overlap = [...queryTerms].filter((term) => pageTerms.has(term)).length;
    if (given.size || overlap >= Math.min(2, queryTerms.size)) pages.set(page.url, page);
  }
  return [...pages.values()].slice(0, MAX_SOURCES);
}
