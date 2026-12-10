import {inlineSites, MAX_SEARCH_SITES, normalizeSite, withoutInlineSites} from "../docs/search-options.mjs";

const OFFICIAL = [
  {pattern: /avengers.?\s+doomsday|мстител[ьяеи][^\n]{0,40}(?:доктор\s+дум|судн[а-я]+\s+день)/iu,
    name: "Avengers Doomsday", domains: ["disney.com", "marvel.com", "disney.co.uk"],
    releasePages: [{url: "https://movies.disney.com/avengers-doomsday", title: "Avengers: Doomsday — Disney Movies"}]},
  {pattern: /^(?=[\s\S]*(?:игр[а-я]*|\bgame\b|\bmotive\b))(?=[\s\S]*(?:железн[а-я]+\s+человек|iron\s+man))/iu,
    name: "Marvel Iron Man", domains: ["ea.com", "marvel.com"],
    article: /marvel(?:['’]s)?\s+iron man(?!\s+vr)|(?:motive|electronic arts)[\s\S]{0,500}\biron man|\biron man[\s\S]{0,500}(?:motive|electronic arts)/iu,
    releasePages: [
      {url: "https://www.ea.com/games/marvel/iron-man", title: "Marvel’s Iron Man — EA"},
      {url: "https://www.ea.com/games/coming-soon?isLocalized=true", title: "Marvel’s Iron Man — список будущих игр EA"},
    ]},
  {pattern: /\bfable\b|ф[эе]йб[лль]/iu, domains: ["xbox.com", "fablethegame.com", "playground-games.com"],
    name: "Fable", aliases: /(?<!\p{L})ф[эе]йбл[а-я]*(?!\p{L})/giu,
    releasePages: [
      {url: "https://www.xbox.com/en-US/games/fable", title: "Fable — дата выхода на Xbox"},
      {url: "https://www.fablethegame.com/en-US/news/fable-faq", title: "Fable — ответы разработчиков"},
    ]},
  {pattern: /fortnite|фортн[аэ]йт/iu, domains: ["fortnite.com", "epicgames.com"],
    index: "https://www.fortnite.com/news?lang=en-US", name: "Fortnite", aliases: /фортн[аэ]йт[а-я]*/giu},
  {pattern: /\bepic games\b|эпик геймс/iu, domains: ["epicgames.com", "fortnite.com"], name: "Epic Games"},
  {pattern: /\bwindows\b|виндовс|microsoft|майкрософт/iu, domains: ["microsoft.com", "windows.com"], name: "Windows"},
  {pattern: /\bpython\b|питон|пайтон/iu, domains: ["python.org"], name: "Python", aliases: /(?:питон|пайтон)[а-я]*/giu},
  {pattern: /\byoutube\b|ют(?:уб|ьюб|юб)/iu, domains: ["blog.youtube", "youtube.com", "support.google.com"], name: "YouTube"},
  {pattern: /\bnasa\b|(?:^|\s)наса(?=$|[^\p{L}])/iu, domains: ["nasa.gov"], name: "NASA"},
  {pattern: /(?:банк(?:а|ом)? россии|(?:^|\s)цб рф|(?:^|\s)цбр)(?=$|[^\p{L}])|курс[^\n]{0,80}(?:доллар|евро|юан|рубл)/iu, domains: ["cbr.ru"], name: "Банк России"},
];

export function withinSites(host, domains) {
  return domains.some((domain) => host === domain || host.endsWith("." + domain));
}

export function searchPlan(message, input) {
  const mode = input?.mode === "deep" ? "deep" : "fast";
  const explicit = inlineSites(message);
  const text = withoutInlineSites(message);
  const profile = OFFICIAL.find(({pattern}) => pattern.test(text));
  const official = profile?.domains || [];
  const namedOfficial = /(?:только|лишь)\s+(?:по\s+|на\s+|с\s+)?официальн[а-я]*\s+(?:источник|сайт)/iu.test(text)
    || (/только\s+(?:на\s+|по\s+)?сайт[аеуы]?\s+/iu.test(text) && Boolean(profile));
  const scope = explicit.length || input?.scope === "selected" ? "selected"
    : input?.scope === "official" || namedOfficial ? "official" : "all";
  const chosen = Array.isArray(input?.sites) ? input.sites : [];
  if (scope === "selected") {
    const raw = explicit.length ? explicit : chosen.slice(0, MAX_SEARCH_SITES + 1);
    const domains = [...new Set(raw.map(normalizeSite))];
    if (!domains.length || domains.includes("") || domains.length > MAX_SEARCH_SITES) {
      return {error: "Укажи от одного до четырёх доменов, например fortnite.com или epicgames.com."};
    }
    if (explicit.length && input?.scope === "selected" && !domains.every((domain) => withinSites(domain, chosen.map(normalizeSite)))) {
      return {error: "Домен в сообщении не входит в список выбранных сайтов."};
    }
    if (input?.scope === "official" && !domains.every((domain) => withinSites(domain, official))) {
      return {error: "Этот домен не определён как официальный источник по теме."};
    }
    return {text, mode, scope, domains, official, profile};
  }
  if (scope === "official" && !official.length) {
    return {error: "Для этой темы я не знаю официальные сайты. Выбери «Выбранные сайты» и укажи домены."};
  }
  return {text, mode, scope, domains: scope === "official" ? official : [], official, profile};
}
