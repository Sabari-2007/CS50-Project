/**
 * PageWise - popup.js
 * Handles UI, extraction coordination, local summarization, notes, and history.
 *
 * Version 1: Summarization is done locally using JavaScript text processing
 * (no external AI API, no data leaves the browser).
 */

// ==============================
// State
// ==============================
const state = {
  activeTab: 'home',
  currentTabInfo: { title: '', url: '' },
  summaryLength: 'medium',
  theme: 'light',
  currentSummary: null, // { title, url, summary, keyPoints, keywords, originalWordCount, summaryWordCount, reduction, createdAt, length }
  settings: {
    summaryLength: 'medium',
    theme: 'light'
  }
};

const LENGTH_CONFIG = {
  short: { label: 'Short', maxSentences: 3, maxPoints: 3 },
  medium: { label: 'Medium', maxSentences: 5, maxPoints: 5 },
  detailed: { label: 'Detailed', maxSentences: 8, maxPoints: 7 }
};

const STORAGE_KEYS = {
  settings: 'pagewise_settings',
  notes: 'pagewise_notes',
  history: 'pagewise_history',
  lastSummary: 'pagewise_last_summary'
};

// ==============================
// Utilities
// ==============================
function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function truncate(str, max) {
  const s = String(str || '').trim();
  if (s.length <= max) return s;
  return s.slice(0, max - 1).trimEnd() + '…';
}

function normalizeWhitespace(text) {
  return String(text || '')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countWords(text) {
  const cleaned = normalizeWhitespace(text);
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).filter(Boolean).length;
}

function formatDate(isoString) {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  } catch {
    return '';
  }
}

function formatDateTime(isoString) {
  try {
    const d = new Date(isoString);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function getDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

function isRestrictedUrl(url) {
  if (!url) return true;
  const lowered = url.toLowerCase();
  return (
    lowered.startsWith('chrome://') ||
    lowered.startsWith('chrome-extension://') ||
    lowered.startsWith('edge://') ||
    lowered.startsWith('about:') ||
    lowered.startsWith('moz-extension://') ||
    lowered.startsWith('view-source:') ||
    lowered.startsWith('file://') ||
    lowered.startsWith('https://chrome.google.com/webstore') ||
    lowered.startsWith('https://chromewebstore.google.com')
  );
}

function uid(prefix = 'id') {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function estimateReadingTimeMinutes(wordCount, wpm = 220) {
  if (!wordCount || wordCount <= 0) return 0;
  return wordCount / wpm;
}

function formatReadingTime(wordCount) {
  const mins = estimateReadingTimeMinutes(wordCount);
  if (!mins) return '—';
  if (mins < 1) return '< 1 min';
  if (mins < 10) return `${mins.toFixed(1).replace(/\.0$/, '')} min`;
  return `${Math.round(mins)} min`;
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

async function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (result) => resolve(result || {}));
  });
}

async function storageSet(obj) {
  return new Promise((resolve) => {
    chrome.storage.local.set(obj, () => resolve());
  });
}

function showToast(message, type = 'default') {
  const toast = $('toast');
  toast.textContent = message;
  toast.className = `toast show ${type}`.trim();
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    toast.classList.remove('show');
  }, 2200);
}

async function copyToClipboard(text) {
  const value = String(text || '');
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    // Fallback
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

function debounce(fn, delay = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), delay);
  };
}

// ==============================
// Theme
// ==============================
function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', state.theme);
  const icon = $('themeIcon');
  if (state.theme === 'dark') {
    // Sun icon (to switch to light)
    icon.innerHTML = '<circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.22 4.22l1.77 1.77M17.01 17.01l1.77 1.77M2 12h2.5M19.5 12H22M4.22 19.78l1.77-1.77M17.01 6.99l1.77-1.77"/>';
    $('themeToggle').title = 'Switch to light mode';
    $('themeToggle').setAttribute('aria-label', 'Switch to light mode');
  } else {
    // Moon icon
    icon.innerHTML = '<path d="M21 12.79A9 9 0 1 1 11.21 3c.2 0 .4 0 .6.02A7 7 0 0 0 21 12.17c0 .21.01.41 0 .62Z"/>';
    $('themeToggle').title = 'Switch to dark mode';
    $('themeToggle').setAttribute('aria-label', 'Switch to dark mode');
  }
}

async function toggleTheme() {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  state.settings.theme = next;
  await storageSet({ [STORAGE_KEYS.settings]: state.settings });
}

// ==============================
// Tabs
// ==============================
function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll('.tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabName);
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabName}`);
  });
}

// ==============================
// Current page
// ==============================
async function getActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (chrome.runtime.lastError) {
        resolve(null);
        return;
      }
      resolve(tabs && tabs[0] ? tabs[0] : null);
    });
  });
}

async function refreshCurrentPageInfo() {
  const tab = await getActiveTab();
  if (!tab) {
    $('currentPageTitle').textContent = 'No active page found';
    $('currentPageUrl').textContent = '—';
    state.currentTabInfo = { title: '', url: '' };
    return null;
  }

  const title = tab.title || 'Untitled page';
  const url = tab.url || '';
  state.currentTabInfo = { title, url };

  $('currentPageTitle').textContent = title;
  // Show a clean domain + path line
  if (url) {
    try {
      const u = new URL(url);
      const path = u.pathname && u.pathname !== '/' ? u.pathname : '';
      $('currentPageUrl').textContent = (u.hostname.replace(/^www\./, '') + path).slice(0, 70);
    } catch {
      $('currentPageUrl').textContent = url;
    }
  } else {
    $('currentPageUrl').textContent = '—';
  }

  // If restricted, give a gentle hint
  if (isRestrictedUrl(url)) {
    $('homeHelperNote').innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px; flex-shrink:0;"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
      <span>This page can't be summarized by Chrome extensions (browser/system pages are restricted). Open an article or blog post and try again.</span>
    `;
  } else {
    $('homeHelperNote').innerHTML = `
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="vertical-align:-2px; flex-shrink:0;"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>
      <span>Summaries are generated locally on your device using text analysis. No data leaves your browser.</span>
    `;
  }

  return tab;
}


// ==============================
// Content extraction
// ==============================
async function extractPageContent() {
  const tab = await getActiveTab();
  if (!tab || !tab.id) {
    throw new Error('No active tab found.');
  }
  if (isRestrictedUrl(tab.url || '')) {
    throw new Error('This page cannot be accessed by extensions. Try a regular webpage (article, blog, or documentation).');
  }

  // Inject content script (safe to inject multiple times; it guards itself)
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js']
    });
  } catch (err) {
    // Some pages block injection (chrome web store etc.)
    const msg = err && err.message ? err.message : '';
    if (msg.toLowerCase().includes('cannot access') || msg.toLowerCase().includes('extensions gallery')) {
      throw new Error('Chrome does not allow extensions to read this page.');
    }
    throw new Error('Could not access this page. Try refreshing the page and then summarize again.');
  }

  // Ask content script for extracted content
  const response = await new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tab.id, { type: 'PAGEWISE_EXTRACT' }, (result) => {
      if (chrome.runtime.lastError) {
        reject(new Error('Could not read the page content. Refresh the page and try again.'));
        return;
      }
      resolve(result);
    });
  });

  if (!response || !response.ok) {
    throw new Error((response && response.error) || 'No readable content was found on this page.');
  }

  return response;
}

// ==============================
// Summarization (Local / No API)
// ==============================
const STOPWORDS = new Set([
  'a','about','above','after','again','against','all','am','an','and','any','are','arent','as','at',
  'be','because','been','before','being','below','between','both','but','by',
  'can','cant','cannot','could','couldnt',
  'did','didnt','do','does','doesnt','doing','dont','down','during',
  'each','few','for','from','further',
  'had','hadnt','has','hasnt','have','havent','having','he','hed','hell','hes','her','here','heres','hers','herself','him','himself','his','how','hows',
  'i','id','ill','im','ive','if','in','into','is','isnt','it','its','itself',
  'just',
  'lets',
  'me','more','most','mustnt','my','myself',
  'no','nor','not','now',
  'of','off','on','once','only','or','other','ought','our','ours','ourselves','out','over','own',
  'same','shan','shant','she','shed','shell','shes','should','shouldnt','so','some','such',
  'than','that','thats','the','their','theirs','them','themselves','then','there','theres','these','they','theyd','theyll','theyre','theyve','this','those','through','to','too',
  'under','until','up',
  'very',
  'was','wasnt','we','wed','well','were','weve','werent','what','whats','when','whens','where','wheres','which','while','who','whos','whom','why','whys','will','with','wont','would','wouldnt',
  'you','youd','youll','youre','youve','your','yours','yourself','yourselves',
  'also','use','using','used','one','two','three','new','may','might','like','get','go','going','make','made','many','much','even','still','back','well','way','see','know'
]);

function splitSentences(text) {
  const cleaned = String(text || '')
    .replace(/\s+/g, ' ')
    .replace(/([.!?])\s+(?=[A-Z0-9"'\(\[])/g, '$1|')
    .replace(/([ã€‚ï¼ï¼Ÿ])\s*/g, '$1|')
    .trim();

  if (!cleaned) return [];

  return cleaned
    .split('|')
    .map(s => s.trim())
    .map(s => s.replace(/^[-â€¢*]\s+/, ''))
    .filter(s => {
      if (s.length < 35) return false;
      if (s.length > 320) return false;
      const words = s.split(/\s+/).filter(Boolean);
      if (words.length < 6) return false;
      // Skip sentences that are mostly punctuation/symbols
      const letters = (s.match(/[a-zA-Z]/g) || []).length;
      if (letters < s.length * 0.45) return false;
      // Skip likely boilerplate
      const lower = s.toLowerCase();
      const boilerplate = [
        'cookie', 'subscribe to our newsletter', 'sign up for our', 'all rights reserved',
        'privacy policy', 'terms of service', 'advertisement', 'read more', 'click here',
        'share this', 'follow us', 'copyright Â©', 'log in', 'sign in'
      ];
      if (boilerplate.some(b => lower.includes(b)) && s.length < 140) return false;
      return true;
    });
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s'-]/g, ' ')
    .split(/\s+/)
    .map(w => w.replace(/^['-]+|['-]+$/g, ''))
    .filter(w => w.length >= 3 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function buildWordFrequencies(sentences) {
  const freq = new Map();
  for (const sentence of sentences) {
    for (const token of tokenize(sentence)) {
      freq.set(token, (freq.get(token) || 0) + 1);
    }
  }
  // Normalize by max freq
  let max = 1;
  for (const v of freq.values()) if (v > max) max = v;
  const normalized = new Map();
  for (const [k, v] of freq.entries()) {
    normalized.set(k, v / max);
  }
  return normalized;
}

function scoreSentence(sentence, index, total, freqMap, headingTokens) {
  const tokens = tokenize(sentence);
  if (tokens.length === 0) return 0;

  let score = 0;

  // Word frequency score
  for (const token of tokens) {
    score += freqMap.get(token) || 0;
  }
  score = score / Math.max(tokens.length, 1);

  // Position bonus (earlier sentences often matter more)
  const positionRatio = index / Math.max(total - 1, 1);
  if (index === 0) score += 0.18;
  else if (positionRatio < 0.2) score += 0.12;
  else if (positionRatio < 0.4) score += 0.06;
  else if (positionRatio > 0.85) score -= 0.04;

  // Length bonus (prefer informative medium sentences)
  const wordCount = sentence.split(/\s+/).length;
  if (wordCount >= 10 && wordCount <= 28) score += 0.12;
  else if (wordCount >= 8 && wordCount <= 35) score += 0.06;
  else if (wordCount < 8) score -= 0.08;

  // Heading keyword overlap
  let headingHits = 0;
  for (const t of tokens) {
    if (headingTokens.has(t)) headingHits++;
  }
  if (headingHits > 0) {
    score += Math.min(0.18, headingHits * 0.03);
  }

  // Numbers/facts often indicate useful information
  if (/\d/.test(sentence)) score += 0.04;

  // Slight bonus for sentences that look explanatory
  if (/\b(is|are|means|refers to|helps|allows|enables|provides|important|key|main|primary|goal|purpose|result|shows)\b/i.test(sentence)) {
    score += 0.05;
  }

  // Penalize questions and very conversational lines
  if (/\?\s*$/.test(sentence)) score -= 0.08;
  if (/^(but|and|so|or)\b/i.test(sentence)) score -= 0.03;

  return score;
}

function extractKeywords(sentences, headings, limit = 8) {
  const freq = new Map();
  const sourceText = [...headings, ...sentences].join(' ');
  const tokens = tokenize(sourceText);

  for (const t of tokens) {
    freq.set(t, (freq.get(t) || 0) + 1);
  }

  // Boost heading tokens
  for (const heading of headings) {
    for (const t of tokenize(heading)) {
      freq.set(t, (freq.get(t) || 0) + 2);
    }
  }

  // Prefer longer, meaningful words slightly
  const scored = Array.from(freq.entries()).map(([word, count]) => {
    let score = count;
    if (word.length >= 6) score += 0.5;
    if (word.length >= 9) score += 0.4;
    return { word, score, count };
  });

  scored.sort((a, b) => b.score - a.score || b.word.length - a.word.length);

  // Deduplicate similar keywords (simple plural/stem-ish check)
  const result = [];
  for (const item of scored) {
    const w = item.word;
    const tooSimilar = result.some(r => {
      if (r === w) return true;
      if (r.startsWith(w) || w.startsWith(r)) return Math.abs(r.length - w.length) <= 2;
      return false;
    });
    if (tooSimilar) continue;
    result.push(w);
    if (result.length >= limit) break;
  }

  // Return display-friendly (capitalize)
  return result.map(w => w.length > 3 ? (w.charAt(0).toUpperCase() + w.slice(1)) : w.toUpperCase());
}

function summarizeLocally(extracted, lengthKey = 'medium') {
  const config = LENGTH_CONFIG[lengthKey] || LENGTH_CONFIG.medium;
  const title = extracted.title || 'Untitled page';
  const url = extracted.url || '';
  const description = extracted.description || '';
  const headings = Array.isArray(extracted.headings) ? extracted.headings : [];
  const paragraphs = Array.isArray(extracted.paragraphs) ? extracted.paragraphs : [];
  const listItems = Array.isArray(extracted.listItems) ? extracted.listItems : [];

  const combinedText = [description, ...paragraphs].join(' ');
  let sentences = splitSentences(combinedText);

  // If too few sentences, also try splitting paragraphs more directly
  if (sentences.length < 3) {
    const alt = paragraphs
      .flatMap(p => p.split(/(?<=[.!?])\s+/))
      .map(s => s.trim())
      .filter(s => s.length >= 35 && s.length <= 320);
    const seen = new Set(sentences.map(s => s.toLowerCase()));
    for (const s of alt) {
      const k = s.toLowerCase();
      if (!seen.has(k)) { sentences.push(s); seen.add(k); }
    }
  }

  if (sentences.length === 0 && listItems.length === 0) {
    return {
      title,
      url,
      summary: 'Not enough readable text was found on this page to generate a summary.',
      keyPoints: [],
      keywords: [],
      originalWordCount: countWords(combinedText),
      summaryWordCount: 0,
      reduction: 0,
      length: lengthKey,
      createdAt: new Date().toISOString()
    };
  }

  const headingTokens = new Set(tokenize(headings.join(' ')));
  const freqMap = buildWordFrequencies(sentences);

  const scored = sentences.map((sentence, index) => ({
    sentence,
    index,
    score: scoreSentence(sentence, index, sentences.length, freqMap, headingTokens)
  }));

  scored.sort((a, b) => b.score - a.score);

  // Pick top sentences
  const selected = [];
  const selectedKeys = new Set();
  for (const item of scored) {
    const key = item.sentence.toLowerCase().slice(0, 100);
    if (selectedKeys.has(key)) continue;
    selected.push(item);
    selectedKeys.add(key);
    if (selected.length >= config.maxSentences) break;
  }

  // Restore original order for readability
  selected.sort((a, b) => a.index - b.index);
  const summarySentences = selected.map(s => s.sentence);

  // If summary is very thin, include description as lead
  if (summarySentences.length === 0 && description) {
    summarySentences.push(description);
  }

  let summary = summarySentences.join(' ');

  // Key points: prefer meaningful list items from page, else use top scored sentences (shortened)
  let keyPoints = [];
  if (listItems.length >= 3) {
    // Score list items by keyword overlap
    const liScored = listItems.map((item, index) => {
      const tokens = tokenize(item);
      let s = 0;
      for (const t of tokens) s += freqMap.get(t) || 0;
      s = s / Math.max(tokens.length, 1);
      if (index < 8) s += 0.05;
      if (item.length >= 30 && item.length <= 160) s += 0.05;
      return { item, index, score: s };
    });
    liScored.sort((a, b) => b.score - a.score);
    const picked = [];
    const seen = new Set();
    for (const li of liScored) {
      const k = li.item.toLowerCase().slice(0, 90);
      if (seen.has(k)) continue;
      picked.push(li);
      seen.add(k);
      if (picked.length >= config.maxPoints) break;
    }
    // Keep page order for list-item points
    picked.sort((a, b) => a.index - b.index);
    keyPoints = picked.map(p => p.item);
  }

  // Fallback / supplement with sentence-based points
  if (keyPoints.length < Math.min(3, config.maxPoints)) {
    const pointCandidates = scored
      .filter(s => !summarySentences.includes(s.sentence))
      .slice(0, config.maxPoints);
    // If still not enough, use from selected too
    const pool = pointCandidates.length > 0 ? pointCandidates : scored.slice(0, config.maxPoints);
    const seen = new Set(keyPoints.map(k => k.toLowerCase().slice(0, 90)));
    for (const item of pool) {
      const point = item.sentence;
      const k = point.toLowerCase().slice(0, 90);
      if (seen.has(k)) continue;
      seen.add(k);
      keyPoints.push(point);
      if (keyPoints.length >= config.maxPoints) break;
    }
  }

  // Keep points concise
  keyPoints = keyPoints.map(p => truncate(p, 180)).slice(0, config.maxPoints);

  // Fallback for list-heavy pages: build a summary from key points if needed
  if (!summary && keyPoints.length > 0) {
    summary = keyPoints.slice(0, Math.min(4, keyPoints.length)).join(' ');
  }

  // If still empty, use description or first paragraph
  if (!summary) {
    summary = description || paragraphs[0] || '';
  }

  const keywords = extractKeywords(sentences.length ? sentences : paragraphs, headings, 8);

  const originalWordCount = extracted.wordCount || countWords(combinedText);
  const summaryWordCount = countWords(summary);
  const reduction = originalWordCount > 0
    ? Math.max(0, Math.round((1 - (summaryWordCount / originalWordCount)) * 100))
    : 0;

  return {
    title,
    url,
    summary: summary || 'No summary could be generated for this page.',
    keyPoints,
    keywords,
    originalWordCount,
    summaryWordCount,
    reduction,
    length: lengthKey,
    createdAt: new Date().toISOString()
  };
}



// ==============================
// Rendering
// ==============================
function renderSummary(summary) {
  if (!summary) {
    $('summaryEmpty').classList.remove('hidden');
    $('summaryContent').classList.add('hidden');
    return;
  }

  state.currentSummary = summary;

  $('summaryEmpty').classList.add('hidden');
  $('summaryContent').classList.remove('hidden');

  $('summaryPageTitle').textContent = summary.title || 'Untitled page';
  const urlEl = $('summaryPageUrl');
  urlEl.textContent = summary.url || 'â€”';
  urlEl.href = summary.url || '#';

  const pill = $('summaryLengthPill');
  const label = (LENGTH_CONFIG[summary.length] || LENGTH_CONFIG.medium).label;
  pill.textContent = label;

  $('metaOriginal').textContent = `${summary.originalWordCount.toLocaleString()} words`;
  $('metaSummary').textContent = `${summary.summaryWordCount.toLocaleString()} words`;
  $('metaReduction').textContent = `${summary.reduction}% shorter`;

  // Summary text (split into paragraphs for nicer reading if long)
  const summaryTextEl = $('summaryText');
  const parts = splitSummaryIntoParagraphs(summary.summary);
  summaryTextEl.innerHTML = parts.map(p => `<p>${escapeHtml(p)}</p>`).join('');

  // Key points
  const kpList = $('keyPointsList');
  kpList.innerHTML = '';
  if (summary.keyPoints && summary.keyPoints.length > 0) {
    summary.keyPoints.forEach((point) => {
      const li = document.createElement('li');
      li.textContent = point;
      kpList.appendChild(li);
    });
  } else {
    const li = document.createElement('li');
    li.textContent = 'No key points were detected for this page.';
    li.style.color = 'var(--ink-muted)';
    kpList.appendChild(li);
  }

  // Keywords
  const keywordsWrap = $('keywordsList');
  const keywordsBlock = $('keywordsBlock');
  keywordsWrap.innerHTML = '';
  if (summary.keywords && summary.keywords.length > 0) {
    keywordsBlock.classList.remove('hidden');
    summary.keywords.forEach((kw) => {
      const span = document.createElement('span');
      span.className = 'keyword-chip';
      span.textContent = kw;
      keywordsWrap.appendChild(span);
    });
  } else {
    keywordsBlock.classList.add('hidden');
  }

  // Update home stats
  $('statWords').textContent = summary.originalWordCount ? summary.originalWordCount.toLocaleString() : 'â€”';
  $('statReadTime').textContent = summary.originalWordCount ? formatReadingTime(summary.originalWordCount) : 'â€”';
  $('statReduced').textContent = summary.summaryWordCount ? `${summary.summaryWordCount} words` : 'â€”';
}

function splitSummaryIntoParagraphs(text) {
  const clean = String(text || '').trim();
  if (!clean) return ['No summary available.'];
  // Split by sentence groups for readability
  const sentences = clean.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g);
  if (!sentences || sentences.length <= 3) return [clean];
  const trimmed = sentences.map(s => s.trim()).filter(Boolean);
  const paragraphs = [];
  const chunkSize = trimmed.length > 6 ? 3 : 2;
  for (let i = 0; i < trimmed.length; i += chunkSize) {
    paragraphs.push(trimmed.slice(i, i + chunkSize).join(' '));
  }
  return paragraphs;
}

function renderHomeStatsFromSummary(summary) {
  if (!summary) {
    $('statWords').textContent = 'â€”';
    $('statReadTime').textContent = 'â€”';
    $('statReduced').textContent = 'â€”';
    return;
  }
  $('statWords').textContent = summary.originalWordCount ? summary.originalWordCount.toLocaleString() : 'â€”';
  $('statReadTime').textContent = summary.originalWordCount ? formatReadingTime(summary.originalWordCount) : 'â€”';
  $('statReduced').textContent = summary.summaryWordCount ? `${summary.summaryWordCount} words` : 'â€”';
}

// ==============================
// Notes
// ==============================
async function loadNotes() {
  const data = await storageGet([STORAGE_KEYS.notes]);
  return Array.isArray(data[STORAGE_KEYS.notes]) ? data[STORAGE_KEYS.notes] : [];
}

async function saveNotes(notes) {
  await storageSet({ [STORAGE_KEYS.notes]: notes });
}

async function addNote(text, source = {}) {
  const clean = String(text || '').trim();
  if (!clean) {
    showToast('Please write a note first.', 'error');
    return null;
  }
  if (clean.length > 1000) {
    showToast('Note is too long (max 1000 characters).', 'error');
    return null;
  }

  const notes = await loadNotes();
  const note = {
    id: uid('note'),
    text: clean,
    url: source.url || state.currentTabInfo.url || '',
    title: source.title || state.currentTabInfo.title || 'Untitled page',
    createdAt: new Date().toISOString()
  };
  notes.unshift(note);
  await saveNotes(notes);
  return note;
}

async function deleteNote(id) {
  const notes = await loadNotes();
  const next = notes.filter(n => n.id !== id);
  await saveNotes(next);
  return next;
}

async function clearAllNotes() {
  await saveNotes([]);
}

function renderNotes(notes, filter = '') {
  const list = $('notesList');
  const empty = $('notesEmpty');
  const q = normalizeWhitespace(filter).toLowerCase();

  const filtered = q
    ? notes.filter(n => {
        const hay = `${n.text} ${n.title} ${n.url}`.toLowerCase();
        return hay.includes(q);
      })
    : notes;

  list.innerHTML = '';

  if (filtered.length === 0) {
    empty.classList.remove('hidden');
    empty.querySelector('p').textContent = q
      ? 'No notes match your search.'
      : 'No notes saved yet. Add your first note above.';
    return;
  }

  empty.classList.add('hidden');

  filtered.forEach((note) => {
    const card = document.createElement('div');
    card.className = 'note-card';

    const domain = getDomain(note.url);
    const safeTitle = escapeHtml(note.title || 'Untitled page');
    const safeUrl = escapeHtml(note.url || '');
    const sourceHtml = note.url
      ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" title="${safeUrl}">${escapeHtml(domain || note.title || 'Source')}</a>`
      : `<span>${safeTitle}</span>`;

    card.innerHTML = `
      <div class="note-card-meta">
        <div class="note-source">${sourceHtml}</div>
        <div class="note-date">${escapeHtml(formatDateTime(note.createdAt))}</div>
      </div>
      <div class="note-card-text">${escapeHtml(note.text)}</div>
      <div class="note-card-actions">
        <button class="card-action-btn" data-action="copy-note" data-id="${escapeHtml(note.id)}" title="Copy note">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          <span>Copy</span>
        </button>
        ${note.url ? `
        <button class="card-action-btn" data-action="open-note-source" data-url="${safeUrl}" title="Open source page">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
          <span>Open page</span>
        </button>` : ''}
        <button class="card-action-btn danger" data-action="delete-note" data-id="${escapeHtml(note.id)}" title="Delete note">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          <span>Delete</span>
        </button>
      </div>
    `;

    list.appendChild(card);
  });
}

async function refreshNotes() {
  const notes = await loadNotes();
  renderNotes(notes, $('notesSearch').value);
}

// ==============================
// History
// ==============================
async function loadHistory() {
  const data = await storageGet([STORAGE_KEYS.history]);
  return Array.isArray(data[STORAGE_KEYS.history]) ? data[STORAGE_KEYS.history] : [];
}

async function saveHistory(items) {
  await storageSet({ [STORAGE_KEYS.history]: items });
}

async function addToHistory(summary) {
  const history = await loadHistory();
  const entry = {
    id: uid('hist'),
    title: summary.title || 'Untitled page',
    url: summary.url || '',
    summary: summary.summary || '',
    keyPoints: Array.isArray(summary.keyPoints) ? summary.keyPoints : [],
    keywords: Array.isArray(summary.keywords) ? summary.keywords : [],
    originalWordCount: summary.originalWordCount || 0,
    summaryWordCount: summary.summaryWordCount || 0,
    reduction: summary.reduction || 0,
    length: summary.length || 'medium',
    createdAt: summary.createdAt || new Date().toISOString()
  };

  // Remove previous entry for same URL (keep latest)
  const filtered = entry.url
    ? history.filter(h => h.url !== entry.url)
    : history;

  filtered.unshift(entry);
  // Cap history to 30 items
  const capped = filtered.slice(0, 30);
  await saveHistory(capped);
  return entry;
}

async function deleteHistoryItem(id) {
  const history = await loadHistory();
  const next = history.filter(h => h.id !== id);
  await saveHistory(next);
  return next;
}

async function clearAllHistory() {
  await saveHistory([]);
}

function renderHistory(items, filter = '') {
  const list = $('historyList');
  const empty = $('historyEmpty');
  const q = normalizeWhitespace(filter).toLowerCase();

  const filtered = q
    ? items.filter(item => {
        const hay = `${item.title} ${item.url} ${item.summary}`.toLowerCase();
        return hay.includes(q);
      })
    : items;

  list.innerHTML = '';

  if (filtered.length === 0) {
    empty.classList.remove('hidden');
    empty.querySelector('p').textContent = q
      ? 'No history items match your search.'
      : 'No summaries yet. Summaries you generate will appear here.';
    return;
  }

  empty.classList.add('hidden');

  filtered.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'history-card';

    const domain = getDomain(item.url);
    const lengthLabel = (LENGTH_CONFIG[item.length] || LENGTH_CONFIG.medium).label;
    const safeUrl = escapeHtml(item.url || '');

    card.innerHTML = `
      <div class="history-card-meta">
        <div class="history-source">
          ${item.url ? `<a href="${safeUrl}" target="_blank" rel="noopener noreferrer" title="${safeUrl}">${escapeHtml(domain || 'Open page')}</a>` : '<span>Unknown source</span>'}
        </div>
        <div class="history-date">${escapeHtml(formatDateTime(item.createdAt))}</div>
      </div>
      <div class="history-title">${escapeHtml(item.title || 'Untitled page')}</div>
      <div class="history-url" title="${safeUrl}">${escapeHtml(item.url || '')}</div>
      <div class="history-snippet">${escapeHtml(truncate(item.summary || '', 160))}</div>
      <div class="history-meta-line">
        <span class="history-pill">${escapeHtml(lengthLabel)}</span>
        <span class="history-pill">${Number(item.originalWordCount || 0).toLocaleString()} words</span>
        <span class="history-pill">${escapeHtml(String(item.reduction || 0))}% shorter</span>
      </div>
      <div class="history-card-actions">
        <button class="card-action-btn" data-action="open-history" data-id="${escapeHtml(item.id)}" title="View summary">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z"/><circle cx="12" cy="12" r="2.5"/></svg>
          <span>View</span>
        </button>
        ${item.url ? `
        <button class="card-action-btn" data-action="open-history-source" data-url="${safeUrl}" title="Open page">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14 21 3"/></svg>
          <span>Open page</span>
        </button>` : ''}
        <button class="card-action-btn danger" data-action="delete-history" data-id="${escapeHtml(item.id)}" title="Delete">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
          <span>Delete</span>
        </button>
      </div>
    `;

    list.appendChild(card);
  });
}

async function refreshHistory() {
  const items = await loadHistory();
  renderHistory(items, $('historySearch').value);
}



// ==============================
// Main actions
// ==============================
async function handleSummarize() {
  const btn = $('summarizeBtn');
  const originalHtml = btn.innerHTML;

  btn.disabled = true;
  btn.innerHTML = `
    <span class="btn-icon" aria-hidden="true">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="animation: spin 0.9s linear infinite;">
        <path d="M21 12a9 9 0 1 1-6.22-8.56"/>
      </svg>
    </span>
    <span class="btn-text">Summarizing...</span>
  `;

  // Add spinner keyframes once
  if (!document.getElementById('spin-style')) {
    const style = document.createElement('style');
    style.id = 'spin-style';
    style.textContent = '@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }';
    document.head.appendChild(style);
  }

  try {
    await refreshCurrentPageInfo();
    const extracted = await extractPageContent();

    // Use page title/url from tab when available (more accurate)
    if (state.currentTabInfo.title) extracted.title = state.currentTabInfo.title;
    if (state.currentTabInfo.url) extracted.url = state.currentTabInfo.url;

    const summary = summarizeLocally(extracted, state.summaryLength);

    renderSummary(summary);
    await storageSet({ [STORAGE_KEYS.lastSummary]: summary });

    // Save to history
    await addToHistory(summary);
    await refreshHistory();

    // Update home stats
    renderHomeStatsFromSummary(summary);

    switchTab('summary');
    showToast('Summary ready.', 'success');
  } catch (err) {
    console.error('[PageWise] Summarize error:', err);
    showToast(err.message || 'Could not summarize this page.', 'error');
  } finally {
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

async function handleSaveSummaryAsNote() {
  if (!state.currentSummary) {
    showToast('No summary to save yet.', 'error');
    return;
  }

  const s = state.currentSummary;
  // Build a compact note from the summary
  let noteText = `Summary (${(LENGTH_CONFIG[s.length] || LENGTH_CONFIG.medium).label}): ${s.summary}`;
  if (s.keyPoints && s.keyPoints.length > 0) {
    const points = s.keyPoints.slice(0, 3).map(p => `- ${p}`).join('\n');
    noteText += `\n\nKey points:\n${points}`;
  }
  noteText = noteText.slice(0, 1000);

  // Put into textarea for user to edit before saving (better UX)
  const input = $('noteInput');
  input.value = noteText;
  updateNoteCharCount();
  switchTab('notes');
  input.focus();
  input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  showToast('Summary copied to note editor. You can edit and save it.', 'default');
}

function updateNoteCharCount() {
  const len = ($('noteInput').value || '').length;
  $('noteCharCount').textContent = `${len} / 1000`;
}

function setSummaryLength(lengthKey) {
  state.summaryLength = LENGTH_CONFIG[lengthKey] ? lengthKey : 'medium';
  state.settings.summaryLength = state.summaryLength;
  document.querySelectorAll('.segmented-btn[data-length]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.length === state.summaryLength);
  });
  storageSet({ [STORAGE_KEYS.settings]: state.settings });
}

// ==============================
// Event wiring
// ==============================
function bindEvents() {
  // Tabs
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === 'notes') refreshNotes();
      if (btn.dataset.tab === 'history') refreshHistory();
    });
  });

  // Theme
  $('themeToggle').addEventListener('click', toggleTheme);

  // Summary length selector
  document.querySelectorAll('.segmented-btn[data-length]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setSummaryLength(btn.dataset.length);
    });
  });

  // Summarize
  $('summarizeBtn').addEventListener('click', handleSummarize);
  $('resummarizeBtn').addEventListener('click', async () => {
    // Go home and re-run (keeps same settings)
    await handleSummarize();
  });

  // Go home from summary empty state
  $('goHomeFromSummary').addEventListener('click', () => switchTab('home'));

  // Copy summary
  $('copySummaryBtn').addEventListener('click', async () => {
    if (!state.currentSummary || !state.currentSummary.summary) {
      showToast('No summary to copy.', 'error');
      return;
    }
    const ok = await copyToClipboard(state.currentSummary.summary);
    showToast(ok ? 'Summary copied.' : 'Could not copy summary.', ok ? 'success' : 'error');
  });

  // Copy key points
  $('copyPointsBtn').addEventListener('click', async () => {
    if (!state.currentSummary || !state.currentSummary.keyPoints || state.currentSummary.keyPoints.length === 0) {
      showToast('No key points to copy.', 'error');
      return;
    }
    const text = state.currentSummary.keyPoints.map(p => `â€¢ ${p}`).join('\n');
    const ok = await copyToClipboard(text);
    showToast(ok ? 'Key points copied.' : 'Could not copy key points.', ok ? 'success' : 'error');
  });

  // Save summary as note
  $('saveSummaryNoteBtn').addEventListener('click', handleSaveSummaryAsNote);

  // Notes
  $('noteInput').addEventListener('input', updateNoteCharCount);

  $('addNoteBtn').addEventListener('click', async () => {
    const text = $('noteInput').value;
    const note = await addNote(text, {
      title: state.currentSummary?.title || state.currentTabInfo.title,
      url: state.currentSummary?.url || state.currentTabInfo.url
    });
    if (note) {
      $('noteInput').value = '';
      updateNoteCharCount();
      await refreshNotes();
      showToast('Note saved.', 'success');
    }
  });

  $('notesSearch').addEventListener('input', debounce(() => {
    refreshNotes();
  }, 180));

  $('clearNotesBtn').addEventListener('click', async () => {
    const notes = await loadNotes();
    if (notes.length === 0) {
      showToast('No notes to clear.');
      return;
    }
    if (!confirm('Delete all saved notes? This cannot be undone.')) return;
    await clearAllNotes();
    await refreshNotes();
    showToast('All notes deleted.', 'success');
  });

  // Notes list actions (event delegation)
  $('notesList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'delete-note') {
      const id = btn.dataset.id;
      await deleteNote(id);
      await refreshNotes();
      showToast('Note deleted.');
    }

    if (action === 'copy-note') {
      const id = btn.dataset.id;
      const notes = await loadNotes();
      const note = notes.find(n => n.id === id);
      if (note) {
        const ok = await copyToClipboard(note.text);
        showToast(ok ? 'Note copied.' : 'Could not copy note.', ok ? 'success' : 'error');
      }
    }

    if (action === 'open-note-source') {
      const url = btn.dataset.url;
      if (url) chrome.tabs.create({ url });
    }
  });

  // History
  $('historySearch').addEventListener('input', debounce(() => {
    refreshHistory();
  }, 180));

  $('clearHistoryBtn').addEventListener('click', async () => {
    const items = await loadHistory();
    if (items.length === 0) {
      showToast('No history to clear.');
      return;
    }
    if (!confirm('Clear all summary history? This cannot be undone.')) return;
    await clearAllHistory();
    await refreshHistory();
    showToast('History cleared.', 'success');
  });

  $('historyList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'open-history') {
      const id = btn.dataset.id;
      const items = await loadHistory();
      const item = items.find(h => h.id === id);
      if (item) {
        renderSummary({
          title: item.title,
          url: item.url,
          summary: item.summary,
          keyPoints: item.keyPoints || [],
          keywords: item.keywords || [],
          originalWordCount: item.originalWordCount || 0,
          summaryWordCount: item.summaryWordCount || 0,
          reduction: item.reduction || 0,
          length: item.length || 'medium',
          createdAt: item.createdAt
        });
        renderHomeStatsFromSummary(state.currentSummary);
        await storageSet({ [STORAGE_KEYS.lastSummary]: state.currentSummary });
        switchTab('summary');
      }
    }

    if (action === 'open-history-source') {
      const url = btn.dataset.url;
      if (url) chrome.tabs.create({ url });
    }

    if (action === 'delete-history') {
      const id = btn.dataset.id;
      await deleteHistoryItem(id);
      await refreshHistory();
      showToast('History item deleted.');
    }
  });
}

// ==============================
// Init
// ==============================
async function init() {
  bindEvents();
  updateNoteCharCount();

  // Load settings
  const data = await storageGet([STORAGE_KEYS.settings, STORAGE_KEYS.lastSummary]);
  const settings = data[STORAGE_KEYS.settings] || {};
  state.settings = {
    summaryLength: settings.summaryLength || 'medium',
    theme: settings.theme || 'light'
  };

  applyTheme(state.settings.theme);
  setSummaryLength(state.settings.summaryLength);

  // Current page
  await refreshCurrentPageInfo();

  // Restore last summary
  const lastSummary = data[STORAGE_KEYS.lastSummary];
  if (lastSummary && lastSummary.summary) {
    renderSummary(lastSummary);
    renderHomeStatsFromSummary(lastSummary);
  } else {
    renderHomeStatsFromSummary(null);
  }

  // Preload lists (so they're ready when switching)
  await refreshNotes();
  await refreshHistory();

  // Set note source hint
  const domain = getDomain(state.currentTabInfo.url);
  $('noteSourceHint').textContent = domain
    ? `Notes will be linked to ${domain}.`
    : 'Note will be linked to the current page.';
}

document.addEventListener('DOMContentLoaded', init);

