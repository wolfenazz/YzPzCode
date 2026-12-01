/**
 * Per-block text direction for the markdown preview, so documents that mix a
 * right-to-left language (Arabic, Hebrew…) with English read correctly.
 *
 * The browser's own `dir="auto"` uses only the first strong character, which
 * picks the wrong side for an Arabic sentence that opens with an English term
 * ("**Precision (الدقة)** = …"). Here a block is right-to-left when it starts
 * in that script or when most of its letters are in it. Code is ignored, since
 * it is almost always Latin. Inline runs in the other language are isolated so
 * their punctuation stays with them.
 */

export type TextDirection = 'ltr' | 'rtl';

const RTL_LETTER =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Samaritan}\p{Script=Mandaic}\p{Script=Adlam}]/u;

export function containsRtl(text: string): boolean {
  return RTL_LETTER.test(text);
}

const WORD = /[\p{L}\p{M}]+/gu;

/**
 * Direction of `text`, or null when it has no words (numbers, punctuation,
 * emoji). Right-to-left when the first word is right-to-left, or when most
 * words are. Words, not letters, are counted: an Arabic sentence that names
 * products ("Python و Flask و SQLite وغيرها") has short Arabic joining words
 * and long English names, but it is still an Arabic sentence. A tie goes to
 * the first word: "Detection rules (قواعد الاكتشاف)" is an English label.
 */
export function directionOf(text: string): TextDirection | null {
  let rtl = 0;
  let ltr = 0;
  let first: TextDirection | null = null;
  for (const [word] of text.matchAll(WORD)) {
    const isRtl = RTL_LETTER.test(word[0]);
    first ??= isRtl ? 'rtl' : 'ltr';
    if (isRtl) rtl += 1;
    else ltr += 1;
  }
  if (first === null) return null;
  return first === 'rtl' || rtl > ltr ? 'rtl' : 'ltr';
}

/** Elements whose text never decides a block's direction. */
const SKIPPED_TAGS = new Set(['PRE', 'CODE', 'KBD', 'SAMP', 'SCRIPT', 'STYLE', 'SVG', 'MATH']);
/** Blocks that are measured separately, so a parent ignores their text. */
const NESTED_BLOCK_TAGS = new Set(['UL', 'OL', 'TABLE']);
/** Blocks that receive a `dir` attribute. */
const DIRECTED_TAGS = new Set([
  'P', 'LI', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'TH', 'TD', 'DT', 'DD',
  'FIGCAPTION', 'SUMMARY', 'UL', 'OL', 'TABLE',
]);

/** Inline runs that are isolated when their language differs from the block's. */
const INLINE_TAGS = new Set([
  'A', 'B', 'CITE', 'DEL', 'EM', 'I', 'INS', 'MARK', 'Q', 'S', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'U',
]);
/** Cells that hold only numbers read left to right ("3–4", "+15"), not "4–3". */
const CELL_TAGS = new Set(['TH', 'TD']);

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;

/** The text of `element` that decides its direction: no code, no nested lists or tables. */
export function readableText(element: Element): string {
  let text = '';
  element.childNodes.forEach((node) => {
    if (node.nodeType === TEXT_NODE) {
      text += node.textContent ?? '';
      return;
    }
    if (node.nodeType !== ELEMENT_NODE) return;
    const child = node as Element;
    const tag = child.tagName.toUpperCase();
    if (SKIPPED_TAGS.has(tag) || NESTED_BLOCK_TAGS.has(tag)) return;
    if (child.classList.contains('md-code-wrapper')) return;
    text += readableText(child);
  });
  return text;
}

function textForDirection(element: Element): string {
  const tag = element.tagName.toUpperCase();
  if (tag === 'UL' || tag === 'OL') {
    // A list follows its items, so the bullets and indent land on one side.
    return Array.from(element.children)
      .filter((child) => child.tagName.toUpperCase() === 'LI')
      .map(readableText)
      .join(' ');
  }
  if (tag === 'TABLE') {
    // Column order follows the header row; fall back to the whole table.
    const head = element.querySelector('thead');
    const headText = head ? readableText(head) : '';
    if (directionOf(headText)) return headText;
    return Array.from(element.querySelectorAll('th, td')).map(readableText).join(' ');
  }
  return readableText(element);
}

/**
 * Sets `dir` on each block of a rendered markdown article. Does nothing for a
 * document without right-to-left text, so English documents are untouched.
 * Author-written `dir` attributes (raw HTML) are kept.
 */
export function applyTextDirection(root: Element): void {
  if (!containsRtl(root.textContent ?? '')) return;

  /** `inherited` is the direction of the nearest block around `element`. */
  const visit = (element: Element, inherited: TextDirection): void => {
    const tag = element.tagName.toUpperCase();
    if (SKIPPED_TAGS.has(tag) || element.classList.contains('md-code-wrapper')) return;

    if (!element.hasAttribute('dir')) {
      if (DIRECTED_TAGS.has(tag)) {
        const text = textForDirection(element);
        const direction = directionOf(text) ?? (CELL_TAGS.has(tag) && text.trim() ? 'ltr' : null);
        if (direction) element.setAttribute('dir', direction);
      } else if (INLINE_TAGS.has(tag)) {
        // A `dir` on an inline element isolates it, so an English quotation in
        // an Arabic sentence keeps its full stop and quote marks in place.
        const direction = directionOf(readableText(element));
        if (direction && direction !== inherited) element.setAttribute('dir', direction);
      }
    }

    // An item that runs the other way needs room for its bullet on both sides.
    if (tag === 'LI') {
      const list = element.parentElement;
      const own = element.getAttribute('dir');
      const listDirection = list?.getAttribute('dir');
      if (list && own && listDirection && own !== listDirection) list.classList.add('md-bidi-mixed');
    }

    const own = element.getAttribute('dir');
    const next: TextDirection = own === 'rtl' || own === 'ltr' ? own : inherited;
    Array.from(element.children).forEach((child) => visit(child, next));
  };

  const rootDirection = root.getAttribute('dir') === 'rtl' ? 'rtl' : 'ltr';
  Array.from(root.children).forEach((child) => visit(child, rootDirection));
}
