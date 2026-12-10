import {renderMarkdown} from "./markdown.js";

const THEMES = [
  {ink: "15273E", muted: "526279", dark: "101E32", darkCard: "1A3048", accent: "37A89B", lightAccent: "97E4D7", paper: "F3F8FA", edge: "D7E5EB"},
  {ink: "302348", muted: "645574", dark: "251D3C", darkCard: "392D56", accent: "8255AD", lightAccent: "E0C1FF", paper: "F8F3FB", edge: "E7DDED"},
  {ink: "263925", muted: "556452", dark: "1B3029", darkCard: "2A4437", accent: "51844B", lightAccent: "C0E49C", paper: "F5F8F0", edge: "E1E9D7"},
];

const headingKey = (text) => text.replace(/[*_`]/gu, "").trim().toLowerCase();

export function fileLayout(text, fallback = "Кевин", presentation = false) {
  const hints = new Map();
  let name = "";
  let clean = text.replace(/^\s*Привет!\s*\n\s*\n/iu, "").trim();
  if (presentation) {
    clean = clean.split("\n").filter((line) => {
      const heading = /^#{1,6}\s+(.+)$/.exec(line);
      if (heading) name = headingKey(heading[1]);
      const hint = /^\s*@photo(?:\[(\d{1,2})\])?:\s*([^<>]+)\s*$/iu.exec(line);
      if (!hint) return true;
      if (!hints.has(name)) hints.set(name, new Map());
      hints.get(name).set(Number(hint[1] || 0), hint[2].trim().slice(0, 130));
      return false;
    }).join("\n");
  }
  const document = new DOMParser().parseFromString(renderMarkdown(clean), "text/html");
  const body = document.body;
  const heading = body.querySelector("h1");
  const title = (heading?.textContent.trim() || body.querySelector("h2")?.textContent.trim() || fallback).slice(0, 100);
  const theme = THEMES[[...title].reduce((sum, char) => sum + char.codePointAt(0), 0) % THEMES.length];
  return {body, heading, title, theme, hints};
}

function itemOf(element) {
  const lead = element.firstElementChild?.tagName === "STRONG" ? element.firstElementChild : null;
  const text = element.textContent.replace(/\s+/gu, " ").trim();
  const label = lead?.textContent.trim().replace(/[:.]+$/u, "") || "";
  return {label: label.slice(0, 60), text: lead ? text.slice(lead.textContent.length).replace(/^\s*[:–—-]?\s*/u, "").trim() : text};
}

export function slideLayout({body, heading, title, hints}, limit) {
  const sections = [];
  let subtitle = "";
  let section = {title: "Основные пункты", hints: hints.get(""), parts: [], itemCount: 0};
  for (const element of body.children) {
    if (element === heading) continue;
    if (element === heading?.nextElementSibling && element.tagName === "P"
        && (!element.nextElementSibling || element.nextElementSibling.tagName === "H2") && element.textContent.trim().length <= 180) {
      subtitle = element.textContent.trim();
      continue;
    }
    if (/^H[1-6]$/u.test(element.tagName)) {
      if (section.parts.length) sections.push(section);
      section = {title: element.textContent.trim().slice(0, 100) || title,
        hints: hints.get(headingKey(element.textContent)), parts: [], itemCount: 0};
    } else if (element.tagName === "TABLE") {
      section.parts.push({rows: [...element.rows].map((row) => [...row.cells].map((cell) => cell.textContent.trim()))});
    } else {
      const entries = ["UL", "OL"].includes(element.tagName) ? [...element.children] : [element];
      for (const entry of entries) {
        const {label, text} = itemOf(entry);
        const photoQuery = section.hints?.get(++section.itemCount);
        const parts = text.match(/.{1,190}(?:\s|$)|.{1,190}/gu) || [];
        if (!parts.length && label) section.parts.push({label, text: "", photoQuery});
        for (const [index, part] of parts.entries()) section.parts.push({label: index === 0 ? label : "",
          text: part.trim(), photoQuery: index === 0 ? photoQuery : undefined});
      }
    }
  }
  if (section.parts.length) sections.push(section);
  const slides = [{type: "cover", title, subtitle, photoQuery: hints.get(headingKey(title))?.get(0)}];
  for (const {title: name, parts, hints: sectionHints} of sections) {
    const photoQuery = sectionHints?.get(0);
    let items = [];
    const flush = () => {
      if (!items.length) return;
      const cards = items.length >= 2 && items.length <= 4 && items.every(({text}) => text.length <= 125);
      slides.push({type: cards ? "cards" : "points", title: name, items, photoQuery});
      items = [];
    };
    for (const part of parts) {
      if (part.rows) {
        flush();
        const [header, ...rows] = part.rows;
        if (!header) continue;
        for (let index = 0; index < Math.max(rows.length, 1); index += 5) {
          slides.push({type: "table", title: name, rows: [header, ...rows.slice(index, index + 5)], photoQuery});
        }
      } else {
        items.push(part);
        if (items.length === 4) flush();
      }
    }
    flush();
  }
  if (Number.isInteger(limit) && limit >= 2 && limit < slides.length) {
    // Keep the topics in order and preserve the closing slide. Drop repeated continuation titles first.
    const remaining = slides.slice(0, -1);
    const unique = remaining.filter((slide, index) => !index || slide.title !== remaining[index - 1].title);
    return [...(unique.length >= limit - 1 ? unique : remaining).slice(0, limit - 1), slides.at(-1)];
  }
  return slides;
}
