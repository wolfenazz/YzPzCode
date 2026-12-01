import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/markdownDirection.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
const { applyTextDirection, containsRtl, directionOf } = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`);

/** The few DOM features applyTextDirection uses, enough to build rendered markdown by hand. */
class FakeText {
  constructor(text) {
    this.nodeType = 3;
    this.textContent = text;
  }
}

class FakeElement {
  constructor(tag, classes, kids) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.parentElement = null;
    this.attributes = new Map();
    const names = new Set(classes);
    this.classList = { contains: (name) => names.has(name), add: (name) => names.add(name) };
    this.childNodes = kids.map((kid) => {
      if (typeof kid === 'string') return new FakeText(kid);
      kid.parentElement = this;
      return kid;
    });
  }

  get children() {
    return this.childNodes.filter((node) => node.nodeType === 1);
  }

  get textContent() {
    return this.childNodes.map((node) => node.textContent).join('');
  }

  hasAttribute(name) { return this.attributes.has(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  setAttribute(name, value) { this.attributes.set(name, value); }

  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }

  querySelector(tag) {
    return this.descendants().find((element) => element.tagName === tag.toUpperCase()) ?? null;
  }

  querySelectorAll() {
    return this.descendants().filter((element) => element.tagName === 'TH' || element.tagName === 'TD');
  }
}

/** h('p', 'text', h('code', 'x')) or h('ul.md-bidi-mixed', …) */
function h(selector, ...kids) {
  const [tag, ...classes] = selector.split('.');
  return new FakeElement(tag, classes, kids);
}

test('a block takes the direction of most of its words', () => {
  // Long English names, short Arabic joining words: still an Arabic sentence.
  assert.equal(directionOf('Python و Flask و Requests و Beautiful Soup و SQLite وغيرها. لقطات من البرنامج.'), 'rtl');
  assert.equal(directionOf('الشرح بالعربية حتى تفهم الفكرة جيدًا.'), 'rtl');
  assert.equal(directionOf('Run the program yourself.'), 'ltr');
  assert.equal(directionOf('שלום עולם'), 'rtl');
  // Opens with English, but it is an Arabic sentence: dir="auto" would get this wrong.
  assert.equal(directionOf('Precision (الدقة) = TP ÷ (TP + FP) = 7 ÷ 8 = 87.5%، أي: عندما يقول فيها ثغرة، كم مرة يكون محقًا؟'), 'rtl');
  assert.equal(directionOf('Detection rules (قواعد الاكتشاف)'), 'ltr');
});

test('a sentence that starts in Arabic stays right to left, however many English terms it has', () => {
  assert.equal(directionOf('مخطط Gantt (Figure 1.1).'), 'rtl');
  assert.equal(directionOf('العلاقة Scan 1:M Scan_Result (القسم 9).'), 'rtl');
  // Starts in English, mostly English: left to right.
  assert.equal(directionOf('User Interface ← Scan Engine ↔ Explanation Engine، و Scan Engine'), 'ltr');
});

test('an English run inside an Arabic sentence is isolated', () => {
  const quote = h('em', '"No vulnerability found. This does not prove that the site is secure."');
  const term = h('strong', 'Precision (الدقة)');
  const arabicBold = h('strong', 'عولجت بأمان (handled safely)');
  const paragraph = h('p', 'إذا لم يجد شيئًا، يقول: ', quote, ' ويمكن تصدير تقرير. ', term, ' ثم ', arabicBold);
  applyTextDirection(h('article', paragraph));
  assert.equal(paragraph.getAttribute('dir'), 'rtl');
  assert.equal(quote.getAttribute('dir'), 'ltr');
  assert.equal(term.getAttribute('dir'), 'ltr');
  assert.equal(arabicBold.getAttribute('dir'), null, 'same direction as its sentence: no isolation needed');
});

test('an Arabic run inside an English sentence is isolated too', () => {
  const arabic = h('em', 'الشرح بالعربية');
  const paragraph = h('p', 'The guide gives every explanation in Arabic, marked ', arabic, ', for the student.');
  applyTextDirection(h('article', paragraph));
  assert.equal(paragraph.getAttribute('dir'), 'ltr');
  assert.equal(arabic.getAttribute('dir'), 'rtl');
});

test('number-only cells read left to right, so 3–4 is not shown as 4–3', () => {
  const range = h('td', '3–4');
  const points = h('td', '+15');
  const empty = h('td', ' ');
  const table = h('table', h('thead', h('tr', h('th', 'الشرائح'), h('th', 'النقاط'))), h('tbody', h('tr', range, points, empty)));
  applyTextDirection(h('article', table));
  assert.equal(range.getAttribute('dir'), 'ltr');
  assert.equal(points.getAttribute('dir'), 'ltr');
  assert.equal(empty.getAttribute('dir'), null);
});

test('text without letters has no direction of its own', () => {
  assert.equal(directionOf('87.5% — 7 ÷ 8'), null);
  assert.equal(directionOf(''), null);
  assert.equal(containsRtl('Plain English'), false);
  assert.equal(containsRtl('English and عربي'), true);
});

test('an English document is left untouched', () => {
  const paragraph = h('p', 'Hello ', h('strong', 'world'));
  const list = h('ul', h('li', 'One'), h('li', 'Two'));
  applyTextDirection(h('article', h('h1', 'Title'), paragraph, list));
  assert.equal(paragraph.getAttribute('dir'), null);
  assert.equal(list.getAttribute('dir'), null);
});

test('each block of a mixed document gets its own direction, ignoring code', () => {
  const arabic = h('p', 'احذف الملف ', h('code', 'Website/instance/scanner.db'), ' قبل العرض.');
  const english = h('p', h('strong', 'Project:'), ' Intelligent Explainable Web Vulnerability Scanner');
  const heading = h('h2', '0. كلمة صريحة قبل البدء');
  const quote = h('blockquote', h('p', 'The main contribution is explaining every result.'));
  const numbers = h('p', '87.5%');
  applyTextDirection(h('article', heading, arabic, english, quote, numbers));

  assert.equal(heading.getAttribute('dir'), 'rtl');
  assert.equal(arabic.getAttribute('dir'), 'rtl');
  assert.equal(english.getAttribute('dir'), 'ltr');
  assert.equal(quote.getAttribute('dir'), 'ltr');
  assert.equal(numbers.getAttribute('dir'), null, 'no letters: inherits');
});

test('code blocks are skipped', () => {
  const code = h('code', 'print("hello")');
  const wrapper = h('div.md-code-wrapper', h('pre', code));
  applyTextDirection(h('article', h('p', 'مثال'), wrapper));
  assert.equal(wrapper.getAttribute('dir'), null);
  assert.equal(code.getAttribute('dir'), null);
});

test('a list follows its items, and a list in both directions is marked', () => {
  const arabicList = h('ul', h('li', 'اقرأ التقرير'), h('li', 'تدرّب مرتين'));
  applyTextDirection(h('article', arabicList));
  assert.equal(arabicList.getAttribute('dir'), 'rtl');
  assert.equal(arabicList.classList.contains('md-bidi-mixed'), false);

  const mixed = h('ul', h('li', 'اقرأ التقرير كاملًا'), h('li', 'اكتب الملاحظات'), h('li', 'Rehearse the demo'));
  applyTextDirection(h('article', mixed));
  assert.equal(mixed.getAttribute('dir'), 'rtl');
  assert.equal(mixed.children[2].getAttribute('dir'), 'ltr');
  assert.equal(mixed.classList.contains('md-bidi-mixed'), true);
});

test('a nested list does not decide its parent item', () => {
  const nested = h('ul', h('li', 'English item one'), h('li', 'English item two'));
  const item = h('li', 'بند عربي', nested);
  applyTextDirection(h('article', h('ul', item)));
  assert.equal(item.getAttribute('dir'), 'rtl');
  assert.equal(nested.getAttribute('dir'), 'ltr');
});

test('a table follows its header row; cells keep their own direction', () => {
  const englishCell = h('td', 'Detection rules');
  const table = h('table',
    h('thead', h('tr', h('th', 'المجال'), h('th', 'عدد الاختبارات'))),
    h('tbody', h('tr', englishCell, h('td', '34'))));
  applyTextDirection(h('article', table));
  assert.equal(table.getAttribute('dir'), 'rtl');
  assert.equal(englishCell.getAttribute('dir'), 'ltr');
});

test('a direction written by the author is kept', () => {
  const paragraph = h('p', 'نص عربي');
  paragraph.setAttribute('dir', 'ltr');
  applyTextDirection(h('article', paragraph));
  assert.equal(paragraph.getAttribute('dir'), 'ltr');
});
