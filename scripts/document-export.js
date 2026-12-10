import {AlignmentType, BorderStyle, Document, Footer, HeadingLevel, Packer, PageNumber, Paragraph, Table, TableCell, TableRow, TextRun, WidthType} from "docx";
import PptxGenJS from "pptxgenjs";
import {fileLayout, slideLayout} from "./file-layout.js";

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

function word({body, heading, title, theme}) {
  const rule = {style: BorderStyle.SINGLE, size: 12, color: theme.accent, space: 9};
  const titleParagraph = () => new Paragraph({heading: HeadingLevel.TITLE, text: title, border: {bottom: rule}});
  const children = [...body.children].flatMap((element) => {
    switch (element.tagName) {
      case "H1": return [element === heading ? titleParagraph()
        : new Paragraph({heading: HeadingLevel.HEADING_1, children: docRuns(element)})];
      case "H2": return [new Paragraph({heading: HeadingLevel.HEADING_1, children: docRuns(element)})];
      case "H3": case "H4": case "H5": case "H6":
        return [new Paragraph({heading: HeadingLevel.HEADING_2, children: docRuns(element)})];
      case "UL": case "OL": return [...element.children].map((item, index) => new Paragraph({
        children: [...(element.tagName === "OL" ? [new TextRun((index + 1) + ". ")] : []), ...docRuns(item)],
        ...(element.tagName === "UL" ? {bullet: {level: 0}} : {}),
      }));
      case "TABLE": {
        const rows = [...element.rows].map((row, index) => new TableRow({
          tableHeader: index === 0,
          children: [...row.cells].map((cell) => new TableCell({
            shading: {fill: index === 0 ? theme.dark : index % 2 ? theme.paper : "FFFFFF"},
            margins: {top: 110, bottom: 110, left: 140, right: 140},
            children: [new Paragraph({children: index === 0
              ? [new TextRun({text: cell.textContent, bold: true, color: "FFFFFF"})] : docRuns(cell)})],
          })),
        }));
        return rows.length ? [new Table({rows, width: {size: 100, type: WidthType.PERCENTAGE}})] : [];
      }
      case "PRE": return element.textContent.trimEnd().split("\n").map((line) =>
        new Paragraph({shading: {fill: theme.paper}, children: [new TextRun({text: line, font: "Consolas", size: 20})]}));
      case "HR": return [];
      default: return [new Paragraph({children: docRuns(element), spacing: {after: 120}})];
    }
  });
  if (!heading) children.unshift(titleParagraph());
  const styles = {default: {
    document: {run: {font: "Calibri", size: 23, color: theme.ink}, paragraph: {spacing: {line: 310, after: 125}}},
    title: {run: {font: "Calibri", size: 54, bold: true, color: theme.dark}, paragraph: {spacing: {before: 90, after: 430}, keepNext: true}},
    heading1: {run: {font: "Calibri", size: 32, bold: true, color: theme.accent}, paragraph: {spacing: {before: 300, after: 120}, keepNext: true}},
    heading2: {run: {font: "Calibri", size: 26, bold: true, color: theme.ink}, paragraph: {spacing: {before: 210, after: 95}, keepNext: true}},
  }};
  const footer = new Footer({children: [new Paragraph({alignment: AlignmentType.RIGHT, children: [
    new TextRun({children: [PageNumber.CURRENT], color: theme.muted, size: 19}),
  ]})]});
  return Packer.toBlob(new Document({title, styles, sections: [{
    properties: {page: {size: {width: 11906, height: 16838}, margin: {top: 1260, bottom: 1230, left: 1340, right: 1340}}},
    footers: {default: footer}, children,
  }]}));
}

function powerpoint(layout) {
  const {title, theme} = layout;
  const deck = new PptxGenJS();
  deck.layout = "LAYOUT_WIDE";
  deck.title = title;
  const slides = slideLayout(layout);
  for (const [index, sheet] of slides.entries()) {
    const slide = deck.addSlide();
    const rectangle = (x, y, w, h, color) => slide.addShape(deck.ShapeType.rect, {x, y, w, h,
      fill: {color}, line: {color, transparency: 100}});
    const label = (text, options) => slide.addText(text, {fontFace: "Calibri", fit: "shrink", margin: 0, ...options});
    if (sheet.type === "cover") {
      slide.background = {color: theme.dark};
      rectangle(9.8, 0, 3.55, 7.5, theme.darkCard);
      rectangle(10.65, 1.4, 1.72, .12, theme.lightAccent);
      rectangle(.82, 2.0, .74, .11, theme.lightAccent);
      label(sheet.title, {x: .82, y: 2.22, w: 8.8, h: 2.75, fontSize: 45, bold: true, color: "FFFFFF"});
      if (sheet.subtitle) label(sheet.subtitle, {x: .84, y: 5.13, w: 8.55, h: .83, fontSize: 21, color: theme.lightAccent});
      continue;
    }
    slide.background = {color: theme.paper};
    rectangle(.68, .68, .08, .74, theme.accent);
    label(sheet.title, {x: .9, y: .57, w: 11.4, h: .94, fontSize: 31, bold: true, color: theme.dark});
    rectangle(.68, 6.84, 11.97, .025, theme.edge);
    label(String(index + 1).padStart(2, "0"), {x: 11.95, y: 6.94, w: .65, h: .25, align: "right", fontSize: 12, color: theme.muted});
    if (sheet.type === "table") {
      slide.addTable(sheet.rows.map((row, rowIndex) => row.map((text) => ({text, options: {
        fill: {color: rowIndex === 0 ? theme.dark : rowIndex % 2 ? "FFFFFF" : theme.edge},
        color: rowIndex === 0 ? "FFFFFF" : theme.ink, bold: rowIndex === 0,
      }}))), {x: .75, y: 1.8, w: 11.8, h: 4.45, fontFace: "Calibri", fontSize: 16,
        border: {type: "solid", pt: .6, color: theme.edge}, margin: .1, autoPage: false});
    } else if (sheet.type === "cards") {
      const cardWidth = sheet.items.length === 3 ? 3.73 : 5.73;
      const columns = sheet.items.length === 3 ? 3 : 2;
      const height = sheet.items.length === 4 ? 1.95 : 3.7;
      for (const [i, item] of sheet.items.entries()) {
        const x = .75 + (i % columns) * (cardWidth + .29);
        const y = 1.82 + Math.floor(i / columns) * (height + .27);
        rectangle(x, y, cardWidth, height, "FFFFFF");
        rectangle(x + .24, y + .25, .48, .055, theme.accent);
        if (item.label) label(item.label, {x: x + .24, y: y + .45, w: cardWidth - .48, h: .43, fontSize: 21, bold: true, color: theme.dark});
        label(item.text, {x: x + .24, y: y + (item.label ? .98 : .5), w: cardWidth - .48,
          h: height - (item.label ? 1.16 : .72), fontSize: 19, valign: "top", color: theme.ink});
      }
    } else {
      for (const [i, item] of sheet.items.entries()) {
        const y = 1.85 + i * 1.13;
        rectangle(.86, y + .12, .09, .09, theme.accent);
        label([item.label, item.text].filter(Boolean).join(" — "), {x: 1.14, y, w: 11, h: .92, fontSize: 20, valign: "top", color: theme.ink});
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
  const layout = fileLayout(text, fallback);
  const {body, title} = layout;
  const filename = title.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().replace(/\.+$/, "").slice(0, 80) || "Кевин";
  const blob = format === "docx" ? await word(layout)
    : format === "pptx" ? await powerpoint(layout)
    : format === "csv" ? new Blob([csv(body)], {type: "text/csv;charset=utf-8"})
    : new Blob([format === "md" ? text : [...body.children].map((node) => node.innerText || node.textContent).join("\n\n")],
      {type: "text/plain;charset=utf-8"});
  return {blob, name: filename + "." + format};
}
