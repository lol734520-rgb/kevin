import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({html: false, breaks: true, linkify: true});
markdown.validateLink = (value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password && (url.protocol === "https:"
      || url.origin === "http://127.0.0.1:8768");
  } catch {
    return false;
  }
};
markdown.renderer.rules.image = (tokens, index) => markdown.utils.escapeHtml(tokens[index].content);
const linkOpen = markdown.renderer.rules.link_open
  || ((tokens, index, options, env, self) => self.renderToken(tokens, index, options));
markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  tokens[index].attrSet("rel", "noopener noreferrer");
  tokens[index].attrSet("target", "_blank");
  return linkOpen(tokens, index, options, env, self);
};
markdown.inline.ruler.before("link", "kevin-reference", (state, silent) => {
  const match = /^\[(\d{1,2})\](?![([])/.exec(state.src.slice(state.pos));
  const source = match && state.env.sources?.[Number(match[1]) - 1];
  if (!source || !markdown.validateLink(source.url)) return false;
  if (!silent) {
    const token = state.push("kevin-reference", "", 0);
    token.content = match[0];
    token.meta = source.url;
  }
  state.pos += match[0].length;
  return true;
});
markdown.renderer.rules["kevin-reference"] = (tokens, index) => {
  const token = tokens[index];
  return '<a class="citation" href="' + markdown.utils.escapeHtml(token.meta)
    + '" target="_blank" rel="noopener noreferrer">' + token.content + '</a>';
};

export function renderMarkdown(text, sources = []) {
  return markdown.render(text, {sources});
}
