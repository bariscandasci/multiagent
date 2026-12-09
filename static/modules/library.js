// Ofis kütüphanesi: dünya klasiklerinden başlangıç bölümleri, küçük sürüklenebilir okuma penceresi.
// openLibrary(bookId?) — pencere açıksa kapatır (aç/kapa). Konum ve yazı boyutu localStorage'da saklanır.
import { BOOKS } from "/static/modules/books_data.js?v=20261209-1";

const KEY = "bcd-library";
const PAGE_CHARS = 1250;
const VERSE_LINES = 22;
let panel = null;

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch (error) { return {}; }
}
function write(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (error) { /* depolama kapalı */ }
}

// Kitabı sayfalara böler: düzyazı paragraf paragraf (~PAGE_CHARS), şiir dize dize.
function paginate(book) {
  const pages = [];
  if (book.verse) {
    const lines = book.paras.join("\n\n").split("\n");
    for (let i = 0; i < lines.length; i += VERSE_LINES) pages.push([{ verse: lines.slice(i, i + VERSE_LINES).join("\n") }]);
    return pages;
  }
  let page = [];
  let size = 0;
  book.paras.forEach((text) => {
    const heading = /^CHAPTER\b/i.test(text) && text.length < 90;
    if (page.length && (size + text.length > PAGE_CHARS || (heading && size > 300))) {
      pages.push(page);
      page = [];
      size = 0;
    }
    page.push({ text, heading });
    size += text.length;
  });
  if (page.length) pages.push(page);
  return pages;
}

const cache = new Map();
const pagesOf = (book) => {
  if (!cache.has(book.id)) cache.set(book.id, paginate(book));
  return cache.get(book.id);
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function closeLibrary() {
  if (!panel) return;
  panel.remove();
  panel = null;
}

export function isLibraryOpen() {
  return Boolean(panel);
}

export function openLibrary(bookId) {
  if (panel && !bookId) { closeLibrary(); return; }
  closeLibrary();
  const saved = read();
  const state = {
    book: BOOKS.some((item) => item.id === (bookId || saved.book)) ? (bookId || saved.book) : BOOKS[0].id,
    pages: saved.pages || {},
    font: Math.min(1.5, Math.max(0.85, Number(saved.font) || 1)),
  };
  const host = document.getElementById("office-floor") || document.body;
  panel = el("section", "lib");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", "Kütüphane");
  const head = el("header", "lib-head");
  const title = el("strong", "lib-title", "📚 Kütüphane");
  const close = el("button", "lib-close", "✕");
  close.type = "button";
  close.setAttribute("aria-label", "Kapat");
  close.addEventListener("click", closeLibrary);
  head.append(title, close);
  const shelf = el("nav", "lib-shelf");
  const article = el("article", "lib-page");
  const foot = el("footer", "lib-foot");
  const prev = el("button", "lib-nav", "‹ Önceki");
  const next = el("button", "lib-nav", "Sonraki ›");
  prev.type = next.type = "button";
  const progress = el("span", "lib-progress");
  const smaller = el("button", "lib-font", "A−");
  const larger = el("button", "lib-font", "A+");
  smaller.type = larger.type = "button";
  smaller.setAttribute("aria-label", "Yazıyı küçült");
  larger.setAttribute("aria-label", "Yazıyı büyüt");
  foot.append(prev, progress, next, smaller, larger);
  panel.append(head, shelf, article, foot);
  host.appendChild(panel);

  const current = () => BOOKS.find((item) => item.id === state.book) || BOOKS[0];
  const persist = () => write({ book: state.book, pages: state.pages, font: state.font });

  function paint() {
    const book = current();
    const pages = pagesOf(book);
    const index = Math.min(pages.length - 1, Math.max(0, state.pages[book.id] || 0));
    state.pages[book.id] = index;
    shelf.replaceChildren(...BOOKS.map((item) => {
      const spine = el("button", "lib-spine" + (item.id === book.id ? " is-on" : ""));
      spine.type = "button";
      spine.style.setProperty("--spine", item.color);
      spine.title = item.original + " — " + item.author;
      spine.append(el("b", "", item.title), el("small", "", item.author));
      spine.addEventListener("click", () => { state.book = item.id; persist(); paint(); });
      return spine;
    }));
    article.style.fontSize = (1 * state.font).toFixed(2) + "rem";
    const meta = el("p", "lib-meta", book.original + " · " + book.author + " · " + book.year + " · " + book.lang);
    const body = el("div", "lib-body" + (book.verse ? " is-verse" : ""));
    pages[index].forEach((part) => {
      if (part.verse) body.append(el("pre", "lib-verse", part.verse));
      else body.append(el(part.heading ? "h3" : "p", part.heading ? "lib-chapter" : "", part.text));
    });
    article.replaceChildren(meta, body);
    if (index === pages.length - 1) {
      article.append(el("p", "lib-end", "Bu bölüm burada bitiyor (" + book.note + "). Metin kamu malıdır; tamamı Project Gutenberg'de."));
    }
    article.scrollTop = 0;
    progress.textContent = (index + 1) + " / " + pages.length;
    prev.disabled = index === 0;
    next.disabled = index === pages.length - 1;
    persist();
  }

  prev.addEventListener("click", () => { state.pages[state.book] = (state.pages[state.book] || 0) - 1; paint(); });
  next.addEventListener("click", () => { state.pages[state.book] = (state.pages[state.book] || 0) + 1; paint(); });
  smaller.addEventListener("click", () => { state.font = Math.max(0.85, +(state.font - 0.1).toFixed(2)); paint(); });
  larger.addEventListener("click", () => { state.font = Math.min(1.5, +(state.font + 0.1).toFixed(2)); paint(); });

  // Başlıktan sürükle (masaüstü); dar ekranda alt sayfa olarak sabit.
  let drag = null;
  head.addEventListener("pointerdown", (event) => {
    if (event.target.closest("button") || window.matchMedia("(max-width: 760px)").matches) return;
    const rect = panel.getBoundingClientRect();
    const hostRect = host.getBoundingClientRect();
    drag = { dx: event.clientX - rect.left, dy: event.clientY - rect.top, left: hostRect.left, top: hostRect.top };
    head.setPointerCapture(event.pointerId);
  });
  head.addEventListener("pointermove", (event) => {
    if (!drag) return;
    panel.style.right = "auto";
    panel.style.bottom = "auto";
    panel.style.left = Math.max(0, event.clientX - drag.dx - drag.left) + "px";
    panel.style.top = Math.max(0, event.clientY - drag.dy - drag.top) + "px";
  });
  head.addEventListener("pointerup", () => { drag = null; });
  panel.addEventListener("keydown", (event) => { if (event.key === "Escape") closeLibrary(); });
  paint();
}
