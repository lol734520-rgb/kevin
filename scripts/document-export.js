import {Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType} from "docx";
import PptxGenJS from "pptxgenjs";
import {renderMarkdown} from "./markdown.js";

const page = (text) => new DOMParser().parseFromString(renderMarkdown(text), "text/html").body;
const titleOf = (body, fallback) => body.querySelector("h1, h2")?.textContent.trim().slice(0, 100) || fallback;

function docRuns(node) {
  const runs = [];
  function visit(item, options = {}) {
    if (item.nodeType === Node.TEXT_NODE) {
      if (item.textContent) runs.push(new TextRun({text: item.textContent, ...options}));
      return;
    }
    if (item.nodeName === "BR") {
      runs.push(new TextRun({break: 1}));
      return;
    }
    const style = {...options, ...(item.nodeName === "STRONG" ? {bold: true} : {}),
      ...(item.nodeName === "EM" ? {italics: true} : {}),
      ...(item.nodeName === "CODE" ? {font: "Consolas"} : {})};
    for (const child of item.childNodes) visit(child, style);
  }
  visit(node);
  return runs;
}

function word(body, title) {
  const children = [...body.children].flatMap((element) => {
    switch (element.tagName) {
      case "H1": return [new Paragraph({heading: HeadingLevel.TITLE, children: docRuns(element)})];
      case "H2": return [new Paragraph({heading: HeadingLevel.HEADING_1, children: docRuns(element)})];
      case "H3": case "H4": case "H5": case "H6":
        return [new Paragraph({heading: HeadingLevel.HEADING_2, children: docRuns(element)})];
      case "UL": case "OL": return [...element.children].map((item, index) => new Paragraph({
        children: [...(element.tagName === "OL" ? [new TextRun((index + 1) + ". ")] : []), ...docRuns(item)],
        ...(element.tagName === "UL" ? {bullet: {level: 0}} : {}),
      }));
      case "TABLE": {
        const rows = [...element.rows].map((row) => new TableRow({
          children: [...row.cells].map((cell) => new TableCell({children: [new Paragraph({children: docRuns(cell)})]})),
        }));
        return rows.length ? [new Table({rows, width: {size: 100, type: WidthType.PERCENTAGE}})] : [];
      }
      case "PRE": return element.textContent.trimEnd().split("\n").map((line) =>
        new Paragraph({children: [new TextRun({text: line, font: "Consolas", size: 20})]}));
      case "HR": return [];
      default: return [new Paragraph({children: docRuns(element), spacing: {after: 120}})];
    }
  });
  if (!children.length) children.push(new Paragraph({text: title, heading: HeadingLevel.TITLE}));
  return Packer.toBlob(new Document({title, sections: [{children}]}));
}

function powerpoint(body, title) {
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = title;
  const sections = [];
  let section = {title, items: []};
  for (const element of body.children) {
    if (/^H[1-6]$/.test(element.tagName)) {
      if (section.items.length) sections.push(section);
      section = {title: element.textContent.trim().slice(0, 120) || title, items: []};
    } else {
      const entries = ["UL", "OL"].includes(element.tagName) ? [...element.children] : [element];
      for (const item of entries) {
        const text = item.textContent.replace(/\s+/g, " ").trim();
        if (text) section.items.push(...(text.match(/.{1,190}(?:\s|$)|.{1,190}/g) || []).map((part) => part.trim()));
      }
    }
  }
  if (section.items.length || !sections.length) sections.push(section);
  for (const {title: heading, items} of sections) {
    for (let offset = 0; offset < Math.max(items.length, 1); offset += 6) {
      const slide = deck.addSlide();
      slide.background = {color: "172130"};
      slide.addText(heading, {x: 0.7, y: 0.55, w: 11.9, h: 1.15,
        fontFace: "Calibri", fontSize: 28, bold: true, color: "9FE5D0", fit: "shrink", margin: 0});
      const group = items.slice(offset, offset + 6);
      if (group.length) {
        slide.addText(group.map((text) => ({text, options: {bullet: true, breakLine: true}})),
          {x: 0.8, y: 1.85, w: 11.7, h: 4.9, fontFace: "Calibri", fontSize: 21,
            color: "F3F5FC", fit: "shrink", paraSpaceAfter: 8, valign: "top"});
      }
    }
  }
  return deck.write({outputType: "blob"});
}

function csv(body) {
  const table = body.querySelector("table");
  if (!table) throw new Error("В ответе нет оформленной таблицы для CSV.");
  const cell = (value) => {
    let text = value.trim();
    if (/^[=+@\-\t\r]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return "\ufeff" + [...table.rows].map((row) => [...row.cells].map((item) => cell(item.textContent)).join(",")).join("\r\n");
}

export async function makeDownload(text, format, fallback) {
  const body = page(text);
  const title = titleOf(body, fallback);
  const filename = title.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\.+$/, "").slice(0, 80) || "Кевин";
  const blob = format === "docx" ? await word(body, title)
    : format === "pptx" ? await powerpoint(body, title)
    : format === "csv" ? new Blob([csv(body)], {type: "text/csv;charset=utf-8"})
    : new Blob([format === "md" ? text : [...body.children].map((node) => node.innerText || node.textContent).join("\n\n")],
      {type: "text/plain;charset=utf-8"});
  return {blob, name: filename + "." + format};
}
