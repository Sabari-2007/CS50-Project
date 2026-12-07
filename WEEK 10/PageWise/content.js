/**
 * PageWise - content.js
 * Extracts readable content from the current webpage.
 *
 * Design goals:
 * - Prefer the main article/content area.
 * - Ignore navigation, ads, scripts, and other noisy elements.
 * - Return clean, structured text for local summarization.
 */

(() => {
  if (window.__pagewiseContentLoaded) {
    // Already loaded; just ensure listener exists.
    return;
  }
  window.__pagewiseContentLoaded = true;

  const IGNORE_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'SVG', 'CANVAS', 'IFRAME',
    'NAV', 'FOOTER', 'HEADER', 'ASIDE', 'FORM', 'BUTTON',
    'INPUT', 'SELECT', 'TEXTAREA', 'LABEL', 'IMG', 'PICTURE',
    'VIDEO', 'AUDIO', 'SOURCE', 'TRACK', 'MAP', 'OBJECT', 'EMBED'
  ]);

  const IGNORE_SELECTOR = [
    '[role="navigation"]',
    '[role="banner"]',
    '[role="contentinfo"]',
    '[role="complementary"]',
    '[role="search"]',
    '[aria-hidden="true"]',
    '.ad', '.ads', '.advert', '.advertisement', '.promo', '.sponsored',
    '.sidebar', '.menu', '.nav', '.navbar', '.footer', '.header',
    '.cookie', '.cookie-banner', '.popup', '.modal', '.subscribe',
    '.newsletter', '.social-share', '.share', '.comments', '.related',
    '.breadcrumb', '.breadcrumbs', '.pagination'
  ].join(',');

  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    // offsetParent is null for some visible elements (fixed), so also check rect
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  function shouldIgnoreElement(el) {
    if (!el || !(el instanceof Element)) return true;
    if (IGNORE_TAGS.has(el.tagName)) return true;
    if (el.closest(IGNORE_SELECTOR)) return true;
    // Skip elements that are likely hidden
    if (!isVisible(el)) return true;
    // Skip very small link-heavy containers (menus)
    return false;
  }

  function cleanText(text) {
    if (!text) return '';
    return text
      .replace(/\u00a0/g, ' ')
      .replace(/[\t\r]+/g, ' ')
      .replace(/\s+\n/g, '\n')
      .replace(/\n\s+/g, '\n')
      .replace(/ {2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function getMetaDescription() {
    const meta = document.querySelector('meta[name="description"]') ||
                 document.querySelector('meta[property="og:description"]') ||
                 document.querySelector('meta[name="twitter:description"]');
    return meta ? cleanText(meta.getAttribute('content') || '') : '';
  }

  function pickContentRoot() {
    const candidates = [
      document.querySelector('article'),
      document.querySelector('main'),
      document.querySelector('[role="main"]'),
      document.querySelector('.post-content'),
      document.querySelector('.article-content'),
      document.querySelector('.entry-content'),
      document.querySelector('.content'),
      document.querySelector('#content'),
      document.querySelector('#main')
    ].filter(Boolean);

    // Score candidates by amount of paragraph text.
    let best = null;
    let bestScore = 0;
    for (const el of candidates) {
      const text = (el.innerText || '').trim();
      const pCount = el.querySelectorAll('p').length;
      const score = text.length + pCount * 200;
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }

    // Fallback to body if no good candidate
    if (best && bestScore > 500) return best;
    return document.body;
  }

  function extractContent() {
    const root = pickContentRoot();
    const title = cleanText(document.title || '');
    const url = window.location.href;
    const description = getMetaDescription();

    const headings = [];
    const paragraphs = [];
    const listItems = [];
    const seen = new Set();

    const addUnique = (arr, value, minLen = 25) => {
      const cleaned = cleanText(value);
      if (!cleaned) return;
      if (cleaned.length < minLen) return;
      const key = cleaned.toLowerCase().replace(/\s+/g, ' ').slice(0, 160);
      if (seen.has(key)) return;
      seen.add(key);
      arr.push(cleaned);
    };

    // Headings (from whole document but filtered)
    const headingEls = root.querySelectorAll('h1, h2, h3');
    headingEls.forEach((el) => {
      if (shouldIgnoreElement(el)) return;
      const text = cleanText(el.innerText || el.textContent || '');
      if (text.length >= 5 && text.length <= 200) {
        addUnique(headings, text, 5);
      }
    });

    // Paragraphs and blockquotes
    const textEls = root.querySelectorAll('p, blockquote, td, th, dd, dt, pre');
    textEls.forEach((el) => {
      if (shouldIgnoreElement(el)) return;
      // Skip if inside a list item we'll capture separately (avoid duplication)
      if (el.closest('li')) return;
      const text = cleanText(el.innerText || el.textContent || '');
      if (text.length < 30) return;
      // Skip link-heavy tiny blocks (menus)
      const linkText = Array.from(el.querySelectorAll('a'))
        .map(a => (a.innerText || '').trim())
        .join(' ');
      if (linkText.length > text.length * 0.8 && text.length < 120) return;
      addUnique(paragraphs, text, 30);
    });

    // List items (capture meaningful ones)
    const liEls = root.querySelectorAll('li');
    liEls.forEach((el) => {
      if (shouldIgnoreElement(el)) return;
      // Avoid nav/menu lists
      if (el.closest('nav, [role="navigation"], .menu, .navbar, .breadcrumb')) return;
      const text = cleanText(el.innerText || el.textContent || '');
      if (text.length < 20 || text.length > 400) return;
      const linkText = Array.from(el.querySelectorAll('a'))
        .map(a => (a.innerText || '').trim())
        .join(' ');
      if (linkText.length > text.length * 0.9 && text.length < 80) return;
      addUnique(listItems, text, 20);
    });

    // Fallback: if we got very little, try broader text extraction
    if (paragraphs.length === 0 && listItems.length === 0) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode(node) {
          const parent = node.parentElement;
          if (!parent) return NodeFilter.FILTER_REJECT;
          if (shouldIgnoreElement(parent)) return NodeFilter.FILTER_REJECT;
          const text = (node.nodeValue || '').trim();
          if (text.length < 20) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      let node;
      while ((node = walker.nextNode())) {
        addUnique(paragraphs, node.nodeValue, 25);
        if (paragraphs.length > 80) break;
      }
    }

    // Build combined text
    const allTextParts = [...paragraphs, ...listItems];
    const fullText = allTextParts.join('\n\n');

    return {
      ok: true,
      title,
      url,
      description,
      headings: headings.slice(0, 20),
      paragraphs: paragraphs.slice(0, 120),
      listItems: listItems.slice(0, 60),
      fullText,
      wordCount: fullText ? fullText.split(/\s+/).filter(Boolean).length : 0
    };
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== 'PAGEWISE_EXTRACT') return false;
    try {
      const data = extractContent();
      sendResponse(data);
    } catch (err) {
      sendResponse({
        ok: false,
        error: err && err.message ? err.message : 'Failed to extract content.'
      });
    }
    return true; // keep channel open for async safety
  });
})();
