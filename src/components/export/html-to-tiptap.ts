/**
 * Read the HTML the Studio editor shows into Tiptap JSON, without a DOM, so the
 * server can hand it to the same Word converter that /editor uses.
 *
 * It understands both `editor.getHTML()` and the live page inside
 * `.ProseMirror`, where citations and the bibliography are drawn by React.
 */
import type { JSONContent } from "@tiptap/core";

interface HtmlElement {
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}
type HtmlNode = HtmlElement | string;
type Mark = NonNullable<JSONContent["marks"]>[number];

export interface ParsedHtml {
  content: JSONContent;
  /** Reference list drawn on the page, one string per entry. */
  bibliography: string[];
}

// ---------------------------------------------------------------------------
// HTML → tree
// ---------------------------------------------------------------------------

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta",
  "source", "track", "wbr",
]);
const SKIPPED_TAGS = new Set([
  "script", "style", "head", "title", "template", "colgroup", "button",
  "textarea", "select", "input", "label", "svg", "iframe", "object",
]);

const TOKEN =
  /<!--[^]*?-->|<!\[CDATA\[[^]*?\]\]>|<![^>]*>|<(\/?)([a-zA-Z][\w:-]*)((?:"[^"]*"|'[^']*'|[^<>"'])*)>|[^<]+|</g;
const ATTRIBUTE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseTree(html: string): HtmlElement {
  const root: HtmlElement = { tag: "#root", attrs: {}, children: [] };
  const open: HtmlElement[] = [root];
  const top = () => open[open.length - 1];

  for (const match of html.matchAll(TOKEN)) {
    const [token, slash, name, rawAttrs] = match;
    if (!name) {
      if (token === "<" || !token.startsWith("<")) {
        top().children.push(decodeEntities(token));
      }
      continue;
    }
    const tag = name.toLowerCase();
    if (slash) {
      const at = open.findLastIndex((element) => element.tag === tag);
      if (at > 0) open.length = at;
      continue;
    }
    // <p> and <li> may be left unclosed in hand-written HTML.
    if (tag === "p" && top().tag === "p") open.pop();
    if (tag === "li" && top().tag === "p") open.pop();
    if (tag === "li" && top().tag === "li") open.pop();

    const element: HtmlElement = { tag, attrs: parseAttributes(rawAttrs), children: [] };
    top().children.push(element);
    if (!VOID_TAGS.has(tag) && !/\/\s*$/.test(rawAttrs)) open.push(element);
  }
  return root;
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [, name, double, single, bare] of raw.matchAll(ATTRIBUTE)) {
    attrs[name.toLowerCase()] = decodeEntities(double ?? single ?? bare ?? "");
  }
  return attrs;
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0",
  plusmn: "±", times: "×", divide: "÷", minus: "−", le: "≤", ge: "≥", ne: "≠",
  asymp: "≈", deg: "°", micro: "µ", middot: "·", bull: "•", hellip: "…",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  dagger: "†", Dagger: "‡", sect: "§", para: "¶", copy: "©", reg: "®",
  trade: "™", sup1: "¹", sup2: "²", sup3: "³", frac12: "½", frac14: "¼",
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", chi: "χ", kappa: "κ",
  lambda: "λ", mu: "μ", rho: "ρ", sigma: "σ", tau: "τ", Delta: "Δ",
  thinsp: "\u2009", ensp: "\u2002", emsp: "\u2003", zwj: "\u200d", shy: "\u00ad",
  eacute: "é", egrave: "è", uuml: "ü", ouml: "ö", auml: "ä", ntilde: "ñ",
  ccedil: "ç", pound: "£", euro: "€", rarr: "→", larr: "←", infin: "∞",
};

export function decodeEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(/&(?:#x([\da-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[name as string] ?? whole;
    const code = hex ? parseInt(hex as string, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

// ---------------------------------------------------------------------------
// Tree → Tiptap
// ---------------------------------------------------------------------------

const BLOCK_TAGS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote",
  "pre", "hr", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "div",
  "section", "article", "header", "footer", "main", "figure", "figcaption",
  "img", "caption", "body", "html", "dl", "dt", "dd",
]);

const hasClass = (element: HtmlElement, name: string) =>
  (element.attrs.class ?? "").split(/\s+/).includes(name);

function find(
  node: HtmlElement,
  test: (element: HtmlElement) => boolean
): HtmlElement | undefined {
  for (const child of node.children) {
    if (typeof child === "string") continue;
    if (test(child)) return child;
    const inner = find(child, test);
    if (inner) return inner;
  }
  return undefined;
}

function findAll(node: HtmlElement, tag: string): HtmlElement[] {
  return node.children.flatMap((child) =>
    typeof child === "string"
      ? []
      : [...(child.tag === tag ? [child] : []), ...findAll(child, tag)]
  );
}

function plainText(node: HtmlNode): string {
  if (typeof node === "string") return node.replace(/\s+/g, " ");
  return node.children.map(plainText).join("");
}

function isBibliography(element: HtmlElement): boolean {
  return (
    hasClass(element, "node-bibliography") ||
    element.attrs["data-type"] === "bibliography"
  );
}

function containsBlock(node: HtmlNode): boolean {
  if (typeof node === "string" || SKIPPED_TAGS.has(node.tag)) return false;
  if (isBibliography(node)) return true;
  if (isInlineAtom(node)) return false;
  return BLOCK_TAGS.has(node.tag) || node.children.some(containsBlock);
}

export function htmlToTiptap(html: string): ParsedHtml {
  const bibliography: string[] = [];
  const root = parseTree(html);
  // Bare text (no tags at all) is one paragraph per line.
  const content = root.children.every((child) => typeof child === "string")
    ? root.children
        .join("")
        .split(/\n+/)
        .filter((line) => line.trim())
        .map((line) => paragraph([{ type: "text", text: line.trim() }]))
    : toBlocks(root.children, bibliography);
  return { content: { type: "doc", content }, bibliography };
}

function paragraph(content: JSONContent[], attrs?: JSONContent["attrs"]): JSONContent {
  return { type: "paragraph", ...(attrs ? { attrs } : {}), content };
}

function alignAttrs(element: HtmlElement): JSONContent["attrs"] {
  const align =
    /text-align:\s*(left|center|right|justify)/i.exec(element.attrs.style ?? "")?.[1] ??
    element.attrs.align;
  return align ? { textAlign: align.toLowerCase() } : undefined;
}

function toBlocks(nodes: HtmlNode[], bibliography: string[]): JSONContent[] {
  const blocks: JSONContent[] = [];
  let loose: HtmlNode[] = [];

  const flush = () => {
    const inline = trimInline(toInline(loose, []));
    if (inline.length > 0) blocks.push(paragraph(inline));
    loose = [];
  };

  for (const node of nodes) {
    if (typeof node === "string" || !containsBlock(node)) {
      loose.push(node);
      continue;
    }
    flush();
    blocks.push(...toBlock(node, bibliography));
  }
  flush();
  return blocks;
}

/** A text block; pictures inside it are lifted out to stand on their own. */
function textBlock(
  element: HtmlElement,
  bibliography: string[],
  make: (inline: JSONContent[]) => JSONContent
): JSONContent[] {
  if (!element.children.some(containsBlock)) {
    return [make(trimInline(toInline(element.children, [])))];
  }
  const blocks: JSONContent[] = [];
  let loose: HtmlNode[] = [];
  const flush = () => {
    const inline = trimInline(toInline(loose, []));
    if (inline.length > 0) blocks.push(make(inline));
    loose = [];
  };
  for (const child of element.children) {
    if (containsBlock(child) && typeof child !== "string") {
      flush();
      blocks.push(...toBlock(child, bibliography));
    } else {
      loose.push(child);
    }
  }
  flush();
  return blocks;
}

function toBlock(element: HtmlElement, bibliography: string[]): JSONContent[] {
  if (isBibliography(element)) {
    bibliography.push(
      ...findAll(element, "li")
        .map((item) => plainText(item).trim())
        .filter(Boolean)
    );
    return [{ type: "bibliography" }];
  }

  switch (element.tag) {
    case "p":
      return textBlock(element, bibliography, (inline) =>
        paragraph(inline, alignAttrs(element))
      );

    case "h1":
    case "h2":
    case "h3":
    case "h4":
    case "h5":
    case "h6":
      return textBlock(element, bibliography, (inline) => ({
        type: "heading",
        attrs: {
          level: Math.min(4, Number(element.tag[1])),
          ...alignAttrs(element),
        },
        content: inline,
      }));

    case "ul":
    case "ol":
      return [toList(element, bibliography)];

    case "blockquote":
      return [{ type: "blockquote", content: toBlocks(element.children, bibliography) }];

    case "pre":
      return [
        {
          type: "codeBlock",
          content: [{ type: "text", text: rawText(element) }],
        },
      ];

    case "hr":
      return [{ type: "horizontalRule" }];

    case "img":
      if (hasClass(element, "ProseMirror-separator") || !element.attrs.src) return [];
      return [
        {
          type: "image",
          attrs: {
            src: element.attrs.src,
            alt: element.attrs.alt ?? null,
            title: element.attrs.title ?? null,
            width: Number.parseFloat(element.attrs.width) || null,
            height: Number.parseFloat(element.attrs.height) || null,
          },
        },
      ];

    case "table":
      return toTable(element, bibliography);

    default:
      return toBlocks(element.children, bibliography);
  }
}

function rawText(node: HtmlNode): string {
  if (typeof node === "string") return node;
  if (node.tag === "br") return "\n";
  return node.children.map(rawText).join("");
}

function toList(element: HtmlElement, bibliography: string[]): JSONContent {
  const isTask = element.attrs["data-type"] === "taskList";
  const items = element.children.filter(
    (child): child is HtmlElement => typeof child !== "string" && child.tag === "li"
  );
  return {
    type: isTask ? "taskList" : element.tag === "ol" ? "orderedList" : "bulletList",
    ...(element.tag === "ol"
      ? { attrs: { start: Number.parseInt(element.attrs.start, 10) || 1 } }
      : {}),
    content: items.map((item) => ({
      type: isTask ? "taskItem" : "listItem",
      ...(isTask ? { attrs: { checked: item.attrs["data-checked"] === "true" } } : {}),
      content: toBlocks(item.children, bibliography),
    })),
  };
}

function toTable(element: HtmlElement, bibliography: string[]): JSONContent[] {
  const caption = element.children.find(
    (child): child is HtmlElement => typeof child !== "string" && child.tag === "caption"
  );
  const rows = tableRows(element);
  if (rows.length === 0) return [];
  return [
    ...(caption ? [paragraph(trimInline(toInline(caption.children, [])))] : []),
    {
      type: "table",
      content: rows.map((row) => ({
        type: "tableRow",
        content: row.children
          .filter(
            (cell): cell is HtmlElement =>
              typeof cell !== "string" && (cell.tag === "td" || cell.tag === "th")
          )
          .map((cell) => ({
            type: cell.tag === "th" ? "tableHeader" : "tableCell",
            attrs: {
              colspan: Number.parseInt(cell.attrs.colspan, 10) || 1,
              rowspan: Number.parseInt(cell.attrs.rowspan, 10) || 1,
              colwidth: (cell.attrs["data-colwidth"] ?? cell.attrs.colwidth)
                ?.split(",")
                .map(Number) ?? null,
              ...alignAttrs(cell),
            },
            content: toBlocks(cell.children, bibliography),
          })),
      })),
    },
  ];
}

/** Rows of this table only, not of tables inside its cells. */
function tableRows(element: HtmlElement): HtmlElement[] {
  return element.children.flatMap((child) => {
    if (typeof child === "string") return [];
    if (child.tag === "tr") return [child];
    return ["thead", "tbody", "tfoot"].includes(child.tag) ? tableRows(child) : [];
  });
}

// ---------------------------------------------------------------------------
// Inline
// ---------------------------------------------------------------------------

function isInlineAtom(element: HtmlElement): boolean {
  return (
    hasClass(element, "node-citation") ||
    hasClass(element, "node-footnote") ||
    hasClass(element, "footnote-marker-wrapper") ||
    element.attrs["data-type"] === "citation" ||
    "data-citation" in element.attrs ||
    "data-footnote-id" in element.attrs ||
    "data-hashtag" in element.attrs
  );
}

function readJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function toInlineAtom(element: HtmlElement): JSONContent[] {
  const attrs = element.attrs;
  if ("data-hashtag" in attrs) {
    return [{ type: "hashtag", attrs: { tag: attrs["data-hashtag"] } }];
  }

  const isCitation =
    hasClass(element, "node-citation") ||
    attrs["data-type"] === "citation" ||
    "data-citation" in attrs;
  if (isCitation) {
    // On the live page the chip is followed by its hover card; read only the chip.
    const chip =
      "data-citation" in attrs
        ? element
        : (find(element, (child) => "data-citation" in child.attrs) ?? element);
    const ids = readJson(attrs["data-reference-ids"]);
    const snapshots = readJson(attrs["data-reference-snapshots"]);
    const displayText = plainText(chip).trim();
    if (!Array.isArray(ids) && !displayText) return [];
    return [
      {
        type: "citation",
        attrs: {
          referenceIds: Array.isArray(ids) ? ids : [],
          referenceSnapshots: Array.isArray(snapshots) ? snapshots : [],
          displayText,
        },
      },
    ];
  }

  const marker = find(element, (child) => child.tag === "sup");
  const number = Number.parseInt(
    attrs["data-footnote-number"] ?? (marker ? plainText(marker) : ""),
    10
  );
  return [
    {
      type: "footnote",
      attrs: {
        id: attrs["data-footnote-id"] ?? null,
        text: attrs["data-footnote-text"] ?? "",
        number: Number.isFinite(number) ? number : undefined,
      },
    },
  ];
}

const MARK_TAGS: Record<string, string> = {
  strong: "bold", b: "bold", em: "italic", i: "italic", u: "underline",
  ins: "underline", s: "strike", del: "strike", strike: "strike",
  code: "code", sup: "superscript", sub: "subscript",
};

function marksOf(element: HtmlElement): Mark[] {
  const marks: Mark[] = [];
  if (MARK_TAGS[element.tag]) marks.push({ type: MARK_TAGS[element.tag] });
  if (element.tag === "a" && element.attrs.href) {
    marks.push({ type: "link", attrs: { href: element.attrs.href } });
  }
  if (element.tag === "mark") {
    marks.push({
      type: "highlight",
      attrs: { color: element.attrs["data-color"] ?? null },
    });
  }
  const style = element.attrs.style ?? "";
  const color = /(?:^|;)\s*color:\s*([^;]+)/i.exec(style)?.[1].trim();
  const fontFamily = /font-family:\s*([^;]+)/i.exec(style)?.[1].trim();
  if (element.tag === "span" && (color || fontFamily)) {
    marks.push({ type: "textStyle", attrs: { color, fontFamily } });
  }
  return marks;
}

function toInline(nodes: HtmlNode[], marks: Mark[]): JSONContent[] {
  return nodes.flatMap((node): JSONContent[] => {
    if (typeof node === "string") {
      const text = node.replace(/[\t\n\r ]+/g, (space) => (/[\n\r]/.test(space) ? " " : space));
      return text ? [{ type: "text", text, ...(marks.length ? { marks } : {}) }] : [];
    }
    if (isInlineAtom(node)) return toInlineAtom(node);
    if (SKIPPED_TAGS.has(node.tag)) return [];
    if (node.tag === "br") {
      return hasClass(node, "ProseMirror-trailingBreak") ? [] : [{ type: "hardBreak" }];
    }
    return toInline(node.children, [...marks, ...marksOf(node)]);
  });
}

/** Drop the line breaks and spaces that only separate tags in the source. */
function trimInline(content: JSONContent[]): JSONContent[] {
  const result = content.map((node) => ({ ...node }));
  while (result[0]?.type === "text") {
    result[0].text = result[0].text?.replace(/^[ \t]+/, "");
    if (result[0].text) break;
    result.shift();
  }
  for (;;) {
    const last = result.at(-1);
    if (last?.type !== "text") break;
    last.text = last.text?.replace(/[ \t]+$/, "");
    if (last.text) break;
    result.pop();
  }
  return result;
}
