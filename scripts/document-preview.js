import {fileLayout, slideLayout} from "./file-layout.js";

function node(tag, className = "", text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function themed(element, theme) {
  for (const [name, value] of Object.entries(theme)) element.style.setProperty("--file-" + name, "#" + value);
  return element;
}

function previewSlide(sheet, theme, index) {
  const frame = themed(node("article", "file-slide file-slide-" + sheet.type), theme);
  if (sheet.type === "cover") {
    const cover = node("div", "file-slide-cover-content");
    cover.append(node("h3", "", sheet.title));
    if (sheet.subtitle) cover.append(node("p", "", sheet.subtitle));
    frame.append(cover);
    return frame;
  }
  frame.append(node("h3", "", sheet.title));
  if (sheet.type === "table") {
    const table = node("table", "file-slide-table");
    const scroll = node("div", "file-slide-table-scroll");
    for (const [i, values] of sheet.rows.entries()) {
      const row = node("tr");
      for (const value of values) row.append(node(i === 0 ? "th" : "td", "", value));
      table.append(row);
    }
    scroll.append(table);
    frame.append(scroll);
  } else {
    const group = node("ul", "file-slide-items");
    if (sheet.type === "cards") group.classList.add("file-slide-count-" + sheet.items.length);
    for (const item of sheet.items) {
      const block = node("li");
      if (item.label) block.append(node("strong", "", item.label));
      if (item.text) block.append(node("p", "", item.text));
      group.append(block);
    }
    frame.append(group);
  }
  frame.append(node("span", "file-slide-page", String(index + 1).padStart(2, "0")));
  return frame;
}

export function createPreview(text, format, fallback) {
  const layout = fileLayout(text, fallback);
  if (format === "pptx") {
    const slides = slideLayout(layout);
    return {title: layout.title, count: slides.length, render(index) {
      return previewSlide(slides[index], layout.theme, index);
    }};
  }
  return {title: layout.title, count: 1, render() {
    const paper = themed(node("article", "file-paper"), layout.theme);
    if (!layout.heading) paper.append(node("h3", "file-paper-title", layout.title));
    for (const child of layout.body.children) paper.append(document.importNode(child, true));
    return paper;
  }};
}
