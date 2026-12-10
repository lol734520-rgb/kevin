import {fileLayout, slideLayout} from "./file-layout.js";
import {photosOnSlide} from "./document-images.js";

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

function previewPhoto(photo, className = "") {
  const panel = node("div", "file-slide-photo-frame");
  const image = node("img", "file-slide-image " + className);
  image.src = photo.url;
  image.alt = photo.title || "Фото для слайда";
  image.referrerPolicy = "no-referrer";
  image.decoding = "async";
  panel.append(image);
  return panel;
}

function photoCredits(frame, images) {
  if (!images.length) return frame;
  const container = node("div", "file-slide-preview");
  const details = node("details", "file-photo-credits");
  details.append(node("summary", "", "Источники фото"));
  const list = node("ul");
  for (const {photo} of images) {
    const item = node("li");
    const link = node("a", "", [photo.title, photo.author, photo.license].filter(Boolean).join(" · "));
    link.href = photo.source;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    item.append(link);
    list.append(item);
  }
  details.append(list);
  container.append(frame, details);
  return container;
}

function previewSlide(sheet, theme, index, images) {
  const frame = themed(node("article", "file-slide"), theme);
  const mainPhoto = images.find(({item}) => item === -1)?.photo;
  const itemPhotos = new Map(images.filter(({item}) => item >= 0).map(({item, photo}) => [item, photo]));
  if (mainPhoto) frame.classList.add("file-slide-has-photo");
  if (sheet.type === "cover") {
    frame.classList.add("file-slide-cover");
    const cover = node("div", "file-slide-cover-content");
    cover.append(node("h3", "", sheet.title));
    if (sheet.subtitle) cover.append(node("p", "", sheet.subtitle));
    frame.append(cover);
    if (mainPhoto) {
      const photo = previewPhoto(mainPhoto, "file-slide-cover-photo");
      photo.classList.add("file-slide-cover-frame");
      frame.append(photo);
    }
    return photoCredits(frame, images);
  }
  frame.append(node("h3", "", sheet.title));
  const body = node("div", "file-slide-body");
  let content;
  if (sheet.type === "table") {
    const table = node("table", "file-slide-table");
    const scroll = node("div", "file-slide-table-scroll");
    for (const [i, values] of sheet.rows.entries()) {
      const row = node("tr");
      for (const value of values) row.append(node(i === 0 ? "th" : "td", "", value));
      table.append(row);
    }
    scroll.append(table);
    content = scroll;
  } else {
    const group = node("ul", "file-slide-items");
    if (!mainPhoto && (sheet.type === "cards" || itemPhotos.size)) {
      frame.classList.add("file-slide-cards");
      group.classList.add("file-slide-count-" + sheet.items.length);
    }
    for (const [i, item] of sheet.items.entries()) {
      const block = node("li");
      const photo = itemPhotos.get(i);
      const caption = node("div", "file-slide-card-caption");
      if (photo) {
        block.classList.add("file-slide-card-with-photo");
        block.append(previewPhoto(photo, "file-slide-card-photo"));
      }
      if (item.label) caption.append(node("strong", "", item.label));
      if (item.text) caption.append(node("p", "", item.text));
      block.append(caption);
      group.append(block);
    }
    content = group;
  }
  const text = node("div", "file-slide-text");
  text.append(content);
  body.append(text);
  if (mainPhoto) body.append(previewPhoto(mainPhoto, "file-slide-side-photo"));
  frame.append(body);
  frame.append(node("span", "file-slide-page", String(index + 1).padStart(2, "0")));
  return photoCredits(frame, images);
}

export function createPreview(text, format, fallback, media) {
  const layout = fileLayout(text, fallback, format === "pptx");
  if (format === "pptx") {
    const slides = slideLayout(layout, media?.slideLimit);
    return {title: layout.title, count: slides.length, render(index) {
      return previewSlide(slides[index], layout.theme, index, photosOnSlide(media, index, slides[index]));
    }};
  }
  return {title: layout.title, count: 1, render() {
    const paper = themed(node("article", "file-paper"), layout.theme);
    if (!layout.heading) paper.append(node("h3", "file-paper-title", layout.title));
    for (const child of layout.body.children) paper.append(document.importNode(child, true));
    return paper;
  }};
}
