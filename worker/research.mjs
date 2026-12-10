import {webQuery} from "../docs/search-intent.mjs";
import {MAX_SEARCH_SOURCES} from "../docs/search-options.mjs";
import {searchPlan, withinSites} from "./source-policy.mjs";

const WIKI_HEADERS = {Accept: "application/json", "User-Agent": "KevinAssistant/1.0 (https://github.com/lol734520-rgb/kevin)"};
const START_OF_FACT_QUESTION = /^(?:(?:подскажи|скажи),?\s+)?(?:(?:когда|в каком году)\s+(?:(?:был[аио]?|были)\s+)?(?:созда[а-я]+|основа[а-я]+|появил[а-я]+|откры[а-я]+|запусти[а-я]+)|что такое|кто такой|кто такая)(?!\p{L})\s*/iu;
const ENGLISH_FOUNDING = /^(?:when|in what year) (?:was|were) (.+?) (?:founded|created|opened|launched)$/i;
const RELEASE_UPDATES = /what(?:['’]s| is) new|release notes|(?<!\p{L})(?:нового|изменени[а-я]+|новшеств[а-я]*)(?!\p{L})/giu;
const RELEASE_DATE = /release date|launch date|when\s+(?:will\s+.+?\s+(?:come out|be released)|is\s+.+?\s+coming out)|(?:когда\s+(?:выйдет|выходит|выш[а-я]+|будет\s+релиз)|дат[а-я]+\s+(?:выхода|релиза))(?!\p{L})/giu;
const RELEASE_DATE_STATEMENT = /\b(?:available|launch(?:es|ing)?|releas(?:es|ed|ing)?)\s+(?:on\s+)?(?:\d{1,2}\s+)?(?:january|february|march|april|may|june|july|august|september|october|november|december)(?:\s+\d{1,2}(?:st|nd|rd|th)?[,]?)?\s+20\d{2}\b/giu;

function normalizeNames(text) {
  return text.replace(/(?<![\p{L}\p{N}])ют(?:уб|ьюб|юб)(?:а|у|ом|е)?(?![\p{L}\p{N}])/giu, "YouTube")
    .replace(/(?<!\p{L})инфинити[ -]+токен[а-я]*(?!\p{L})/giu, "Infinity Token")
    .replace(/(?<!\p{L})железн[а-я]+\s+человек[а-я]*(?!\p{L})/giu, "Iron Man")
    .replace(/(?<!\p{L})марвел(?!\p{L})/giu, "Marvel");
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

async function discover(query, language) {
  const url = new URL("https://www.bing.com/search");
  const russian = language === "ru";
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

function chooseCandidates(ordered, limit) {
  const seen = new Set();
  const urls = new Set();
  const unique = ordered.filter(({url}) => {
    if (urls.has(url.href)) return false;
    urls.add(url.href);
    return true;
  });
  const diverse = unique.filter(({url: link}) => {
    const site = siteName(link);
    if (seen.has(site)) return false;
    seen.add(site);
    return true;
  });
  return [...new Set([...diverse, ...unique])].slice(0, limit);
}

async function tavily(query, key, plan) {
  const body = await fetchText("https://api.tavily.com/search", {
    headers: {Authorization: "Bearer " + key, "Content-Type": "application/json"},
    body: JSON.stringify({query, search_depth: plan.mode === "deep" ? "advanced" : "basic",
      max_results: plan.mode === "deep" ? 9 : 4, include_raw_content: "markdown",
      ...(plan.domains.length ? {include_domains: plan.domains} : {})}),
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
    .replace(RELEASE_UPDATES, "release-update")
    .replace(RELEASE_DATE, "release-date")
    .replace(RELEASE_DATE_STATEMENT, "$& release-date")
    .replace(/(?:созда[а-я]+|основа[а-я]+|появил[а-я]+|запусти[а-я]+|founded|established|created|launched)(?=$|[^\p{L}])/gu, "основан")
    .replace(/f[-‑– ]?(?:строк[а-я]*|strings?)/gu, "f-string");
  return new Set((normalized.match(/[\p{L}][\p{L}\p{N}.-]{2,}|\d+(?:\.\d+)+|\d{2,}/gu) || [])
    .map((word) => word.replace(/[.-]+$/, ""))
    .filter((word) => !/^(?:это|как|для|что|где|про|или|когда|какие|какой|почему|можно|будет|быть|найди|скажи|расскажи|проверь|только|сайт[а-я]*|интернет[а-я]*|информаци[а-я]*|официальн.*|please|the|and|for|how|what|with|about|latest|will|when|was|were)$/.test(word))
    .map((word) => /[а-я]/.test(word) && word.length > 5 ? word.slice(0, -2) : word));
}

function relevantText(content, query) {
  const blocks = decodeEntities(content).split(/\n\s*\n/).flatMap((block) => {
    const text = block.replace(/\s+/g, " ").trim();
    return text.match(/[\s\S]{1,1100}/g) || [];
  });
  const queryTerms = terms(query);
  const releaseOverview = queryTerms.has("release-update")
    ? blocks.findLastIndex((block) => /summary.{0,30}release highlights|release highlights|главные новшества|основные изменения/i.test(block)
      && block.length < 200)
    : -1;
  const ranked = blocks.map((block, index) => {
    const words = terms(block);
    const topical = [...queryTerms].filter((word) => words.has(word)).length;
    const datedRelease = queryTerms.has("release-date") && words.has("release-date") && /\b20\d{2}\b/.test(block);
    const score = topical * 10 + (datedRelease ? 8 : 0) + Math.min(block.length, 500) / 500;
    return {index, block, score};
  }).sort((a, b) => b.score - a.score || a.index - b.index);
  if (releaseOverview !== -1) {
    const overview = blocks.slice(releaseOverview + 1, releaseOverview + 26)
      .filter((block) => block.length > 30).join("\n\n").slice(0, 3600);
    if (overview.length > 180) {
      return blocks[releaseOverview] + "\n\n" + overview + "\n\n[… фрагменты страницы …]\n\n"
        + ranked.slice(0, 2).map(({block}) => block).join("\n\n");
    }
  }
  const selected = new Set(ranked.slice(0, 4).map(({index}) => index));
  for (const {index} of ranked.slice(0, 3)) {
    if (blocks[index + 1]?.length > 25) selected.add(index + 1);
    if (queryTerms.has("release-date") && /\b20\d{2}\b/.test(blocks[index - 1] || "")) selected.add(index - 1);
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
      ...(candidate.primary ? {} : {"X-Remove-Selector": "header, footer, nav, script"}),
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

export async function researchWeb(message, tavilyKey, options, translate) {
  return readSearch(searchPlan(message, options), tavilyKey, translate);
}

const WEB_LINK = /https?:\/\/[^\s<>"`]+/gi;
const TOOL_PAGE = /reverse[ -]image[ -]search|search[ -]by[ -]image|поиск по картинке|поиск похожих фото|plagiarism checker|similar[ -]images|captcha|cookie policy/iu;
const TOOL_QUERY = /поиск.{0,12}(?:картин|фото|изображен)|плагиат|(?:reverse|search by) image/iu;

function extractQuery(plan, direct) {
  const typed = plan.text.replace(WEB_LINK, " ");
  const context = normalizeNames(plan.profile?.aliases ? typed.replace(plan.profile.aliases, plan.profile.name) : typed);
  const query = direct ? context : webQuery(context);
  const topic = query.replace(START_OF_FACT_QUESTION, "").replace(ENGLISH_FOUNDING, "$1").trim() || query;
  const product = terms(plan.profile?.name || "");
  const topicTerms = terms(topic);
  const essential = [...topicTerms].filter((word) => !product.has(word));
  const latinNames = essential.filter((word) => /^[a-z][a-z.-]+$/i.test(word) && !["release-date", "release-update"].includes(word));
  const phrase = latinNames.join(" ");
  // A product name and an item name should both point to the same part of a page.
  const named = plan.profile && /[а-яё]/i.test(typed) && latinNames.length >= 2 && latinNames.length <= 4
    && topic.toLowerCase().includes(phrase) ? latinNames : [];
  return {typed, context, query, topic, essential: essential.length ? essential : [...topicTerms], named, product,
    release: topicTerms.has("release-date")};
}

function relevance(page, keywords, direct = false) {
  if (TOOL_PAGE.test(page.title + " " + page.url) && !TOOL_QUERY.test(keywords.query)) return -1;
  if (direct) return 1;
  if (keywords.topic !== keywords.query && new URL(page.url).pathname === "/") return -1;
  const title = terms(page.title);
  const exact = normalizeNames(page.title).toLowerCase().replace(/\s+[—–-]\s+википедия$/i, "").trim()
    === keywords.topic.toLowerCase();
  if (exact) return 10;
  const focus = keywords.named.length ? keywords.named : keywords.essential;
  if (!focus.length) return -1;
  const inTitle = focus.filter((word) => title.has(word)).length;
  // The chosen passages keep neighboring terms together without counting separate mentions on an entire page.
  const blocks = page.text.split(/\n\s*\n/);
  if (keywords.named.length) {
    const phrase = keywords.named.join(" ");
    const hasProduct = [...keywords.product].some((word) => title.has(word));
    const anchored = [page.title, ...blocks].some((block) => {
      const text = " " + block.toLowerCase().replace(/[^a-z0-9.]+/g, " ");
      const words = terms(block);
      return text.includes(" " + phrase) && (page.official || hasProduct || [...keywords.product].some((word) => words.has(word)));
    });
    if (!anchored) return -1;
  }
  const inPassage = Math.max(0, ...blocks.map((block) => {
    const words = terms(block);
    return focus.filter((word) => words.has(word)).length;
  }));
  const minimum = keywords.named.length || Math.min(3, Math.max(Math.min(focus.length, 2), Math.ceil(focus.length / 2)));
  if (focus.length === 1 && !inTitle && !page.official) return -1;
  if (Math.max(inTitle, inPassage) < minimum) return -1;
  return inTitle * 3 + inPassage;
}

async function officialIndex(profile, keywords) {
  if (!profile?.index) return [];
  const html = await fetchText(profile.index, {headers: {Accept: "text/html"}, limit: 1_800_000, timeout: 5000});
  const entries = new Map();
  for (const [, href] of html.matchAll(/href=["']([^"']*\/news\/[^"']+)["']/gi)) {
    const link = publicUrl(new URL(decodeEntities(href), profile.index).href);
    if (!link || !withinSites(link.hostname, profile.domains) || /\/news\/(?:tag|category)\//i.test(link.pathname)) continue;
    const title = link.pathname.split("/").filter(Boolean).at(-1).replaceAll("-", " ");
    const words = terms(title);
    if (keywords.essential.some((word) => words.has(word))) entries.set(link.href, {url: link, title});
    if (entries.size >= 6) break;
  }
  return [...entries.values()];
}

export async function readSearch(plan, tavilyKey, translate) {
  if (plan.error) return [];
  const links = [...plan.text.matchAll(WEB_LINK)];
  const given = new Map();
  const inScope = (url) => !plan.domains.length || withinSites(url.hostname, plan.domains);
  for (const [link] of links) {
    const url = publicUrl(link.replace(/[),.!?\]»]+$/, ""));
    if (url && inScope(url)) given.set(url.href, {url});
  }
  const keywords = extractQuery(plan, given.size > 0);
  const {typed, context, query, topic, essential} = keywords;
  const deep = plan.mode === "deep";
  const maxCandidates = deep ? 9 : 4;
  const maxSources = deep ? MAX_SEARCH_SOURCES : 3;
  if (links.length && !given.size) return [];
  if (!given.size && !essential.length) return [];
  const originalLanguage = /[а-яё]/i.test(typed) ? "ru" : "en";
  const otherLanguage = originalLanguage === "ru" ? "en" : "ru";
  const englishFocus = [plan.profile?.name, ...essential.map((word) => word === "release-date" ? "release date" : word)]
    .filter(Boolean).join(" ");
  const translated = !given.size && translate ? await translate(query, otherLanguage).catch(() => "") : "";
  const alternate = extractQuery({...plan, text: translated || (otherLanguage === "en" && plan.profile ? englishFocus : query)}, false);
  const queries = [{language: originalLanguage, keywords}, {language: otherLanguage, keywords: alternate}];
  const evidenceContext = translated || alternate.query !== query ? context + "\n" + alternate.context : context;
  let candidates = [...given.values()].slice(0, maxCandidates);
  const pages = new Map();
  function collect(page, primary = false) {
    const url = publicUrl(page.url);
    if (!url || !inScope(url) || pages.has(url.href)) return;
    const material = page.title + "\n" + page.text;
    if (!given.size && plan.profile?.article && !plan.profile.article.test(material)) return;
    const official = withinSites(url.hostname, plan.official);
    const enriched = {...page, url: url.href, ...(official ? {official: true} : {})};
    const originalScore = relevance(enriched, keywords, given.size > 0);
    if (keywords.named.length && originalScore < 0) return;
    const pageWords = terms(material);
    const matched = [...keywords.product].filter((word) => pageWords.has(word)).length;
    const primaryScore = primary && official && matched >= Math.min(2, keywords.product.size) ? 5 : -1;
    const score = Math.max(primaryScore, originalScore, relevance(enriched, alternate, given.size > 0));
    if (score >= 0) pages.set(url.href, {page: enriched, score: score + (official ? 7 : 0) + (primary ? 2 : 0)});
  }
  if (!given.size) {
    const variants = new Map();
    const addVariant = (search, language, domains = []) => {
      const filters = domains.map((domain) => "site:" + domain);
      const suffix = filters.length > 1 ? " (" + filters.join(" OR ") + ")" : filters.length ? " " + filters[0] : "";
      const q = search + suffix;
      variants.set(language + ":" + q, () => discover(q, language));
    };
    for (const {language, keywords: wording} of queries) addVariant(wording.query, language, plan.domains);
    if (plan.official.length && !plan.domains.length) {
      const english = queries.find(({language}) => language === "en").keywords.query;
      addVariant(english, "en", plan.official);
    }
    if (deep) {
      for (const {language, keywords: wording} of queries) {
        const focus = language === "en" ? englishFocus
          : wording.topic === wording.query ? wording.essential.join(" ") : wording.topic;
        if (focus && focus !== wording.query) addVariant(focus, language, plan.domains);
      }
    }
    const requestLimit = tavilyKey ? 5 : 6;
    const jobs = [...variants.values()];
    const wikiJobs = queries.flatMap(({language, keywords: wording}) => {
      const wikiHost = language + ".wikipedia.org";
      if (plan.domains.length && !withinSites(wikiHost, plan.domains)) return [];
      return [() => encyclopedia(wording.topic, language === "ru")];
    });
    const ordered = [...jobs.slice(0, 3), ...wikiJobs, ...jobs.slice(3)];
    if (plan.profile?.index && inScope(new URL(plan.profile.index))) {
      ordered.splice(3, 0, () => officialIndex(plan.profile, keywords));
    }
    const providerQuery = queries.find(({language}) => language === "en").keywords.query;
    const provider = tavilyKey ? tavily(providerQuery, tavilyKey, plan) : Promise.resolve([]);
    const [results, extra] = await Promise.all([
      Promise.allSettled(ordered.slice(0, requestLimit).map((lookup) => lookup())),
      provider.catch(() => []),
    ]);
    for (const page of extra) collect(page);
    const words = terms(topic);
    const years = [...words].filter((word) => /^\d{2,4}$/.test(word));
    const score = ({title}) => {
      const normalizedTitle = normalizeNames(title).toLowerCase().trim();
      return Math.max(...queries.map(({keywords: wording}) => {
        const wanted = terms(wording.topic);
        const overlap = [...terms(title)].filter((word) => wanted.has(word)).length;
        return overlap * 2 + (normalizedTitle === wording.topic.toLowerCase() ? 4 : 0);
      }));
    };
    const found = results.flatMap((result) => result.value || []).filter(({title, url}) => {
      const year = title.match(/\((\d{2,4})\)/)?.[1];
      return inScope(url) && (!year || !years.length || years.includes(year))
        && (!TOOL_PAGE.test(title + " " + url.href) || TOOL_QUERY.test(query));
    });
    if (keywords.release) {
      for (const page of plan.profile?.releasePages || []) {
        const url = new URL(page.url);
        if (inScope(url)) found.unshift({url, title: page.title, primary: true});
      }
    }
    const version = plan.profile?.name === "Python" ? query.match(/\b3\.\d{1,2}\b/)?.[0] : "";
    if (version && (terms(query).has("release-update") || /измен[а-я]*|обновлен[а-я]*|pep|f-string|f-строк/iu.test(query))) {
      const url = new URL("https://docs.python.org/" + version + "/whatsnew/" + version + ".html");
      if (inScope(url)) found.unshift({url, title: "What’s New In Python " + version});
    }
    if (!found.length && !pages.size && results.every(({status}) => status === "rejected")) {
      throw new Error("Search providers unavailable");
    }
    const priority = (candidate) => score(candidate) + (withinSites(candidate.url.hostname, plan.official) ? 5 : 0)
      + (candidate.primary ? 10 : 0);
    candidates = chooseCandidates(found.sort((a, b) => priority(b) - priority(a)), maxCandidates);
  }
  for (let offset = 0; offset < candidates.length; offset += 5) {
    const batch = candidates.slice(offset, offset + 5);
    const results = await Promise.allSettled(batch.map((candidate) => readPage(candidate, evidenceContext)));
    results.forEach((result, index) => {
      if (result.status === "fulfilled" && result.value) collect(result.value, batch[index].primary);
    });
  }
  return [...pages.values()].sort((a, b) => b.score - a.score).slice(0, maxSources).map(({page}) => page);
}
