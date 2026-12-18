const API_URL = 'http://127.0.0.1:8000';
const TRACK_URL = `${API_URL}/api/visits/track`;
const SESSIONS_URL = `${API_URL}/api/sessions`;
const STORAGE_KEY = 'wikiGraphSessionId';
const LAST_TRACKED_KEY = 'wikiGraphLastTracked';

const sessionInput = document.getElementById('sessionInput');
const saveButton = document.getElementById('saveButton');
const trackButton = document.getElementById('trackButton');
const statusButton = document.getElementById('statusButton');
const statusSelect = document.getElementById('statusSelect');
const sessionList = document.getElementById('sessionList');
const pageInfo = document.getElementById('pageInfo');
const statusEl = document.getElementById('status');

let currentTab = null;
let activeSession = 'default';

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.className = `status ${isError ? 'error' : 'success'}`;
}

function isWikipediaArticleUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.endsWith('.wikipedia.org')
      && parsed.pathname.startsWith('/wiki/')
      && !parsed.pathname.startsWith('/wiki/Special:')
      && !parsed.pathname.startsWith('/wiki/Category:')
      && !parsed.pathname.startsWith('/wiki/File:')
      && !parsed.pathname.startsWith('/wiki/Talk:')
      && parsed.search === '';
  } catch {
    return false;
  }
}

function updatePageInfo(tab) {
  currentTab = tab;
  if (!tab?.url) {
    pageInfo.textContent = 'No active tab available.';
    return;
  }
  if (!isWikipediaArticleUrl(tab.url)) {
    pageInfo.textContent = 'Open a Wikipedia article to track it.';
    return;
  }
  pageInfo.textContent = `${tab.title || 'Untitled'}\n${tab.url}`;
}

async function fetchSessions() {
  try {
    const response = await fetch(SESSIONS_URL);
    if (!response.ok) return [];
    const data = await response.json();
    return data.sessions || [];
  } catch {
    return [];
  }
}

async function loadSessions() {
  const sessions = await fetchSessions();
  sessionList.innerHTML = '';
  if (sessions.length === 0) {
    sessionList.textContent = 'No sessions yet.';
    return;
  }
  sessions.forEach((session) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'session-pill';
    button.textContent = session.name;
    if (session.id === activeSession) button.classList.add('active');
    button.addEventListener('click', () => saveActiveSession(session.id));
    sessionList.appendChild(button);
  });
}

function saveActiveSession(sessionId) {
  activeSession = sessionId || 'default';
  chrome.storage.local.set({ [STORAGE_KEY]: activeSession }, () => {
    sessionInput.value = activeSession;
    setStatus(`Active session: ${activeSession}`);
    loadSessions();
  });
}

async function trackCurrentPage() {
  if (!currentTab?.url || !isWikipediaArticleUrl(currentTab.url)) {
    setStatus('This is not a Wikipedia article page.', true);
    return;
  }
  setStatus('Automatic tab tracking is active.');
}

async function applyStatus() {
  const status = statusSelect.value;
  if (!status) {
    setStatus('Choose an article status first.', true);
    return;
  }
  if (!currentTab?.id) {
    setStatus('No active tab available.', true);
    return;
  }
  const result = await chrome.runtime.sendMessage({
    type: 'wikiMindGetArticleId',
    tabId: currentTab.id,
  });
  const articleId = result?.articleId;
  if (!articleId) {
    setStatus('Track the article before applying status.', true);
    return;
  }
  try {
    const response = await fetch(`${API_URL}/api/articles/${articleId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    setStatus(`Status updated: ${status.replaceAll('_', ' ')}`);
  } catch {
    setStatus('Unable to update article status.', true);
  }
}

function initialize() {
  chrome.action.setBadgeBackgroundColor({ color: '#654c8f' });
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => updatePageInfo(tabs[0]));
  chrome.storage.local.get([STORAGE_KEY], (result) => {
    activeSession = result[STORAGE_KEY] || 'default';
    sessionInput.value = activeSession;
    loadSessions();
  });
  saveButton.addEventListener('click', () => saveActiveSession(sessionInput.value.trim()));
  trackButton.addEventListener('click', trackCurrentPage);
  statusButton.addEventListener('click', applyStatus);
}

document.addEventListener('DOMContentLoaded', initialize);
