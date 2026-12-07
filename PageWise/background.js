/**
 * PageWise - background.js
 * Service worker for lightweight lifecycle tasks.
 * The main summarization work happens in popup.js + content.js.
 */

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') {
    // Seed default settings on first install.
    chrome.storage.local.set({
      pagewise_settings: {
        summaryLength: 'medium', // 'short' | 'medium' | 'detailed'
        theme: 'light'
      },
      pagewise_notes: [],
      pagewise_history: []
    });

    console.log('[PageWise] Installed successfully.');
  } else if (details.reason === 'update') {
    console.log('[PageWise] Updated to version', chrome.runtime.getManifest().version);
  }
});

// Keep the service worker alive-friendly: respond to simple pings if needed.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message && message.type === 'PAGEWISE_PING') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
  }
  return false;
});
