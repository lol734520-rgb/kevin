import {fileLayout, slideLayout} from "./file-layout.js";

const COMMONS = "https://commons.wikimedia.org/w/api.php";
const IMAGE_LIMIT = 2 * 1024 * 1024;
const MAX_SLOTS = 20;
const IMAGE_HOSTS = new Set(["upload.wikimedia.org", "thumb.wikimedia.org"]);
const LICENSE = /^(?:public domain|cc0(?: 1\.0)?|cc by(?:-sa)? [1-4]\.0)$/iu;
const MIME = /^image\/(?:jpeg|png)$/i;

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
  if (!info || !MIME.test(info.thumbmime || "") || !(info.thumbwidth >= 280)) return null;
  const meta = info.extmetadata;
  return checkedPhoto({url: info.thumburl, source: info.descriptionurl, title: meta?.ObjectName?.value || page.title?.replace(/^File:/i, ""),
    license: meta?.LicenseShortName?.value, author: meta?.Artist?.value || meta?.Credit?.value,
    licenseUrl: meta?.LicenseUrl?.value, width: info.thumbwidth, height: info.thumbheight});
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
    gsrsearch: phrase + " filetype:bitmap", gsrlimit: "8", prop: "imageinfo", iiprop: "url|extmetadata|thumbmime",
    iiextmetadatafilter: "LicenseShortName|LicenseUrl|Artist|Credit|ObjectName", iiurlwidth: "850",
    format: "json", formatversion: "2", origin: "*"});
  const timer = deadline(signal, 7000);
  try {
    const response = await fetch(endpoint, {signal: timer.signal, headers: {
      "Api-User-Agent": "KevinAssistant/1.0 (https://github.com/lol734520-rgb/kevin)",
    }});
    if (!response.ok) return [];
    const data = await response.json();
    return (data.query?.pages || []).sort((a, b) => (a.index ?? 999) - (b.index ?? 999)).map(candidate).filter(Boolean);
  } catch {
    return [];
  } finally {
    timer.finish();
  }
}

function tasksFor(slides, title, mode) {
  return slides.flatMap((slide, index) => {
    if (mode === "items" && slide.items?.length) {
      return slide.items.map((item, itemIndex) => ({index, item: itemIndex,
        query: item.photoQuery || [item.label || item.text.split(/\s+/u).slice(0, 5).join(" "), title].join(" ")}));
    }
    return [{index, item: -1, query: slide.photoQuery || (index === 0 ? title : slide.title + " " + title)}];
  });
}

export async function collectPresentationPhotos(text, fallback, mode, signal) {
  const layout = fileLayout(text, fallback, true);
  const tasks = tasksFor(slideLayout(layout), layout.title, mode);
  const result = {requested: tasks.length, entries: []};
  const used = new Set();
  const matches = new Map();
  const total = deadline(signal, 24000);
  try {
    for (let offset = 0; offset < Math.min(tasks.length, MAX_SLOTS) && !total.signal.aborted; offset += 4) {
      const batch = tasks.slice(offset, Math.min(offset + 4, MAX_SLOTS));
      const results = await Promise.all(batch.map(({query}) => {
        const key = terms(query).toLowerCase();
        if (!matches.has(key)) matches.set(key, findCommons(query, total.signal));
        return matches.get(key);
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

export function photosOnSlide(media, slide) {
  if (!Array.isArray(media?.entries)) return [];
  return media.entries.slice(0, MAX_SLOTS).flatMap((record) => {
    if (record?.slide !== slide || !Number.isInteger(record.item) || record.item < -1 || record.item > 3) return [];
    const photo = checkedPhoto(record.photo);
    return photo ? [{item: record.item, photo}] : [];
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

export async function embedPhotos(media, slideCount) {
  const photos = new Map();
  for (let slide = 0; slide < slideCount; slide++) {
    for (const {photo} of photosOnSlide(media, slide)) photos.set(photo.url, photo);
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
