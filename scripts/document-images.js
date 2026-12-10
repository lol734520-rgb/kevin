import {fileLayout, slideLayout} from "./file-layout.js";

const COMMONS = "https://commons.wikimedia.org/w/api.php";
const IMAGE_LIMIT = 4 * 1024 * 1024;
const MAX_SLOTS = 20;
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org"]);
const LICENSE = /^(?:public domain|cc0(?: 1\.0)?|cc by(?:-sa)? [1-4]\.0)$/iu;
const MIME = /^image\/(?:jpeg|png)$/i;
const INTIMATE = /(?:\b(?:vulv\w*|vagin\w*|genital\w*|penis|scrot\w*|clitor\w*|labia|testicl\w*|gynecolog\w*|gynaecolog\w*|breasts?|mammary|nipples?)\b|(?:вульв|влагалищ|генитали|клитор|пенис|мошонк|гинеколог|полов[а-яё]*\s+(?:орган|анатом|систем)|молочн[а-яё]*\s+желез))/iu;
const EXPLICIT = /\b(?:porn\w*|erotic\w*|nudit\w*|nudes?|sex acts?)\b|(?:порнограф|эротик|обнаж[её]н)/iu;
const STOP_WORDS = new Set("photo photos photograph photographs image images picture pictures view close closeup education educational general overview background illustration realistic editorial concept human people life everyday daily science biology file jpeg jpg png фото фотография фотографии изображение картинка общий обзор человека человек жизни биология биологии".split(" "));
const HUMAN_BIOLOGY = /(?:биолог[а-яё]*.*(?:жизн|человек)|(?:жизн|человек).*биолог|human biology|biology.*(?:human|everyday|daily)|(?:human|everyday|daily).*biology)/iu;
const PEOPLE = /\b(?:person|people|adults?|humans?|m[ae]n|wom[ae]n|children|child|bab(?:y|ies)|boys?|girls?|students?|runners?)\b/iu;
const HUMAN_TISSUE = /(?:клетк|ткан|организм|\b(?:cells?|tissue|histology)\b)/iu;

function safeUrl(value, hosts, path) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password || !hosts.has(url.hostname) || !path.test(url.pathname)) return "";
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function cleanLabel(value) {
  return String(value || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 170);
}

function terms(value) {
  return String(value || "").replace(/[^\p{L}\p{N}\s-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120);
}

function keywords(value) {
  const words = terms(value).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return [...new Set(words.filter((word) => word.length >= 3 && !STOP_WORDS.has(word))
    .map((word) => /^[а-яё]{6,}$/u.test(word) ? word.slice(0, 5) : word.replace(/([a-z]{3,})s$/u, "$1")))];
}

function isRelevantPhoto(photo, metadata, subject) {
  const labels = [photo.title, metadata];
  try { labels.push(decodeURIComponent(new URL(photo.source).pathname).replaceAll("_", " ")); } catch {}
  const text = labels.join(" ");
  return !EXPLICIT.test(text) && (!INTIMATE.test(text) || INTIMATE.test(subject));
}

function checkedPhoto(value) {
  const url = safeUrl(value?.url, IMAGE_HOSTS, /^\/wikipedia\/commons\//);
  const source = safeUrl(value?.source, new Set(["commons.wikimedia.org"]), /^\/wiki\/File:/i);
  const license = cleanLabel(value?.license);
  const author = cleanLabel(value?.author);
  if (!url || !source || !LICENSE.test(license) || (/^cc by/i.test(license) && !author)) return null;
  const licenseUrl = safeUrl(value.licenseUrl, new Set(["creativecommons.org"]), /^\/(?:licenses|publicdomain)\//i);
  const width = Number(value.width), height = Number(value.height);
  if (!(width > 0) || !(height > 0) || width / height > 5 || height / width > 5) return null;
  return {url, source, license, author, licenseUrl, title: cleanLabel(value.title), width, height};
}

function candidate(page) {
  const info = page?.imageinfo?.[0];
  if (!info || !MIME.test(info.thumbmime || "") || Math.max(info.thumbwidth, info.thumbheight) < 720
      || Math.min(info.thumbwidth, info.thumbheight) < 440) return null;
  const meta = info.extmetadata;
  const name = page.title?.replace(/^File:/i, "") || "";
  const photo = checkedPhoto({url: info.thumburl, source: info.descriptionurl, title: meta?.ObjectName?.value || name,
    license: meta?.LicenseShortName?.value, author: meta?.Artist?.value || meta?.Credit?.value,
    licenseUrl: meta?.LicenseUrl?.value, width: info.thumbwidth, height: info.thumbheight});
  if (!photo || photo.width / photo.height > 3.2 || photo.height / photo.width > 2.4) return null;
  const description = String(meta?.ImageDescription?.value || "").replace(/<[^>]*>/g, " ").slice(0, 1000);
  const categories = (page.categories || []).map(({title}) => title.replace(/^Category:/i, "")).join(" ");
  return {photo, name, description, categories, rank: page.index ?? 999};
}

function deadline(signal, timeout) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener("abort", cancel, {once: true});
  const timer = setTimeout(cancel, timeout);
  return {signal: controller.signal, finish() {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }};
}

async function findCommons(query, signal) {
  const phrase = terms(query);
  if (!phrase) return [];
  const endpoint = new URL(COMMONS);
  endpoint.search = new URLSearchParams({action: "query", generator: "search", gsrnamespace: "6",
    gsrsearch: phrase + " filetype:bitmap", gsrlimit: "16", prop: "imageinfo|categories", clshow: "!hidden", cllimit: "16",
    iiprop: "url|extmetadata|thumbmime", iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Credit|ObjectName|ImageDescription", iiurlwidth: "1280",
    format: "json", formatversion: "2", origin: "*"});
  const timer = deadline(signal, 7000);
  try {
    const response = await fetch(endpoint, {signal: timer.signal, headers: {
      "Api-User-Agent": "KevinAssistant/1.0 (https://github.com/lol734520-rgb/kevin)",
    }});
    if (!response.ok) return [];
    const data = await response.json();
    return (data.query?.pages || []).map(candidate).filter(Boolean);
  } catch {
    return [];
  } finally {
    timer.finish();
  }
}

function rankedPhotos(candidates, query, subject, targetRatio, requireHuman) {
  const wanted = keywords(query);
  const context = keywords(subject);
  return candidates.flatMap(({photo, name, description, categories, rank}) => {
    const metadata = [name, description, categories].join(" ");
    if (!isRelevantPhoto(photo, metadata, subject)) return [];
    if (/\b(?:person|people|adults?|children|child|m[ae]n|wom[ae]n)\b/iu.test(query) && !PEOPLE.test(metadata)) return [];
    if (requireHuman && !/\b(?:humans?|homo sapiens|he ?la cells?)\b|(?:человеч|человек)/iu.test(metadata)) return [];
    const strong = new Set(keywords(photo.title + " " + name));
    const detail = new Set([...keywords(description), ...keywords(categories)]);
    const has = (word) => strong.has(word) || detail.has(word);
    const matched = wanted.filter(has);
    if (matched.length < Math.max(1, Math.ceil(wanted.length / 2))) return [];
    const topic = matched.reduce((score, word) => score + (strong.has(word) ? 4 : 2), 0);
    const framing = Math.abs(Math.log((photo.width / photo.height) / targetRatio));
    const quality = Math.min(photo.width, photo.height) / 1000;
    return [{photo, score: topic + context.filter(has).length * 2 + quality - framing - Math.min(rank, 20) / 20}];
  }).sort((a, b) => b.score - a.score).map(({photo}) => photo);
}

function queriesFor(hint, subject, cover) {
  const hints = String(hint || "").split("|").slice(0, 2).map(terms)
    .filter((query) => query && (!INTIMATE.test(query) || INTIMATE.test(subject)) && !EXPLICIT.test(query));
  // An overview of human biology needs an overview visual even if the model suggests a narrow body part.
  if (cover && HUMAN_BIOLOGY.test(subject)) {
    return ["biology laboratory microscope", "human skeleton educational model", ...hints];
  }
  return [...new Set([...hints, terms(subject)].filter(Boolean))];
}

function tasksFor(slides, title, mode) {
  return slides.flatMap((slide, index) => {
    if (mode === "items" && slide.items?.length) {
      return slide.items.map((item, itemIndex) => {
        const subject = item.label || item.text.split(/\s+/u).slice(0, 6).join(" ");
        return {index, item: itemIndex, subject, queries: queriesFor(item.photoQuery, subject), ratio: 1.15};
      });
    }
    const subject = index === 0 ? title : slide.title;
    const requireHuman = index > 0 && HUMAN_BIOLOGY.test(title) && HUMAN_TISSUE.test(subject);
    const queries = queriesFor(slide.photoQuery, subject, index === 0)
      .filter((query) => !requireHuman || !/\b(?:animals?|fish)\b/iu.test(query) || /\bhuman\b/iu.test(query));
    if (requireHuman) {
      if (/клетк|cells?/iu.test(subject)) queries.push("human epithelial cells microscope");
      if (/ткан|tissue/iu.test(subject)) queries.push("human tissue histology");
    }
    return [{index, item: -1, subject, queries, requireHuman, ratio: index === 0 ? 1 : 1.2}];
  });
}

export async function collectPresentationPhotos(text, fallback, mode, signal, slideLimit) {
  const layout = fileLayout(text, fallback, true);
  const tasks = tasksFor(slideLayout(layout, slideLimit), layout.title, mode);
  const result = {requested: tasks.length, entries: [], slideLimit};
  const used = new Set();
  const matches = new Map();
  const total = deadline(signal, 38000);
  const search = (query) => {
    const key = query.toLowerCase();
    if (!matches.has(key)) matches.set(key, findCommons(query, total.signal));
    return matches.get(key);
  };
  try {
    for (let offset = 0; offset < Math.min(tasks.length, MAX_SLOTS) && !total.signal.aborted; offset += 4) {
      const batch = tasks.slice(offset, Math.min(offset + 4, MAX_SLOTS));
      const results = await Promise.all(batch.map(async ({queries, subject, ratio, requireHuman}) => {
        for (const query of queries) {
          if (total.signal.aborted) break;
          const photos = rankedPhotos(await search(query), query, subject, ratio, requireHuman);
          if (photos.length) return photos;
        }
        return [];
      }));
      results.forEach((photos, index) => {
        const photo = photos.find(({url}) => !used.has(url)) || photos[0];
        if (!photo) return;
        const {index: slide, item} = batch[index];
        result.entries.push({slide, item, photo});
        used.add(photo.url);
      });
    }
  } finally {
    total.finish();
  }
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  return result;
}

export function photosOnSlide(media, slide, sheet) {
  if (!Array.isArray(media?.entries)) return [];
  return media.entries.slice(0, MAX_SLOTS).flatMap((record) => {
    if (record?.slide !== slide || !Number.isInteger(record.item) || record.item < -1 || record.item > 3) return [];
    const photo = checkedPhoto(record.photo);
    const subject = record.item < 0 ? sheet.title : sheet.items?.[record.item]?.label || "";
    return photo && isRelevantPhoto(photo, "", subject) ? [{item: record.item, photo}] : [];
  });
}

async function loadPhoto(photo) {
  const timer = deadline(null, 8000);
  try {
    const response = await fetch(photo.url, {signal: timer.signal, redirect: "error", referrerPolicy: "no-referrer"});
    if (!response.ok || !response.body || !MIME.test(response.headers.get("Content-Type")?.split(";", 1)[0] || "")
        || Number(response.headers.get("Content-Length")) > IMAGE_LIMIT) return "";
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const {done, value} = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > IMAGE_LIMIT) return "";
        chunks.push(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    if (!size) return "";
    return await new Promise((resolve) => {
      const file = new FileReader();
      file.onload = () => resolve(file.result);
      file.onerror = () => resolve("");
      file.readAsDataURL(new Blob(chunks, {type: response.headers.get("Content-Type")}));
    });
  } catch {
    return "";
  } finally {
    timer.finish();
  }
}

export async function embedPhotos(media, slides) {
  const photos = new Map();
  for (const [slide, sheet] of slides.entries()) {
    for (const {photo} of photosOnSlide(media, slide, sheet)) photos.set(photo.url, photo);
  }
  const queue = [...photos.values()];
  const data = new Map();
  for (let index = 0; index < queue.length; index += 4) {
    await Promise.all(queue.slice(index, index + 4).map(async (photo) => {
      const image = await loadPhoto(photo);
      if (image) data.set(photo.url, image);
    }));
  }
  return data;
}
