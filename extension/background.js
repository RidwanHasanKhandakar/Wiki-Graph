const API_URL = 'http://127.0.0.1:8000';
const SESSION_KEY = 'wikiGraphSessionId';
const TAB_STATE_PREFIX = 'wikiMindTabState:';

function canonicalWikipediaArticleUrl(url) {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.endsWith('.wikipedia.org')) return null;
    if (!parsed.pathname.startsWith('/wiki/')) return null;
    if (parsed.pathname.startsWith('/wiki/Special:')) return null;
    if (parsed.pathname.startsWith('/wiki/Talk:')) return null;
    if (parsed.pathname.startsWith('/wiki/File:')) return null;
    if (parsed.pathname.startsWith('/wiki/Category:')) return null;
    if (parsed.pathname.startsWith('/wiki/Template:')) return null;
    if (parsed.pathname.startsWith('/wiki/Help:')) return null;
    if (parsed.pathname.startsWith('/wiki/Wikipedia:')) return null;
    parsed.hash = '';
    parsed.search = '';
    return parsed.href;
  } catch {
    return null;
  }
}

function titleFromUrl(url) {
  try {
    const parsed = new URL(url);
    const segment = parsed.pathname.split('/wiki/')[1] || 'Wikipedia article';
    return decodeURIComponent(segment).replaceAll('_', ' ');
  } catch {
    return 'Wikipedia article';
  }
}

function getStorage(keys) {
  return chrome.storage.local.get(keys);
}

async function getSessionId() {
  const result = await getStorage([SESSION_KEY]);
  return result[SESSION_KEY] || 'default';
}

async function getTabState(tabId) {
  const key = `${TAB_STATE_PREFIX}${tabId}`;
  const result = await chrome.storage.session.get([key]);
  return result[key] || null;
}

async function setTabState(tabId, state) {
  const key = `${TAB_STATE_PREFIX}${tabId}`;
  await chrome.storage.session.set({ [key]: state });
}

async function clearTabState(tabId) {
  const key = `${TAB_STATE_PREFIX}${tabId}`;
  await chrome.storage.session.remove([key]);
}

async function trackCommittedArticle(details) {
  if (details.frameId !== 0) return;

  const destinationUrl = canonicalWikipediaArticleUrl(details.url);
  if (!destinationUrl) return;

  const tabId = details.tabId;
  const tabState = await getTabState(tabId);
  const previousArticleUrl = tabState?.lastArticleUrl || null;
  const qualifierList = Array.isArray(details.transitionQualifiers)
    ? details.transitionQualifiers
    : [];
  const isLinkNavigation = details.transitionType === 'link'
    && !qualifierList.includes('client_redirect')
    && previousArticleUrl
    && previousArticleUrl !== destinationUrl;
  const navigationType = isLinkNavigation
    ? 'navigation_click'
    : previousArticleUrl && previousArticleUrl !== destinationUrl
      ? 'navigation_sequence'
      : null;

  const eventId = details.documentId
    ? `${tabId}:${details.documentId}`
    : `${tabId}:${destinationUrl}:${details.timeStamp || Date.now()}`;

  const sessionId = await getSessionId();

  try {
    const response = await fetch(`${API_URL}/api/visits/track`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        tabId,
        title: titleFromUrl(destinationUrl),
        url: destinationUrl,
        previousArticleUrl,
        navigationType,
        eventId,
        activeSeconds: 0,
        scrollPercentage: 0,
      }),
    });

    if (!response.ok) return;
    const data = await response.json();
    await setTabState(tabId, {
      lastArticleUrl: destinationUrl,
      lastVisitId: data.visit_id,
      articleId: data.article_id,
      sessionId,
    });
    await chrome.storage.local.set({
      wikiGraphLastTracked: {
        title: data.title,
        url: data.url,
        sessionId,
        articleId: data.article_id,
        visitId: data.visit_id,
      },
    });
  } catch {
    // The backend may be offline; no tab state is advanced if tracking fails.
  }
}

chrome.webNavigation.onCommitted.addListener(trackCommittedArticle);

chrome.tabs.onRemoved.addListener((tabId) => {
  clearTabState(tabId).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'wikiMindGetArticleId') {
    getTabState(message.tabId).then((tabState) => {
      sendResponse({ articleId: tabState?.articleId || null });
    });
    return true;
  }

  if (message?.type === 'wikiMindPageReady') {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ ok: false });
      return false;
    }

    getTabState(tabId).then(async (tabState) => {
      if (!tabState?.lastVisitId) {
        sendResponse({ ok: false });
        return;
      }
      try {
        if (tabState.articleId) {
          await fetch(`${API_URL}/api/articles/${tabState.articleId}/title`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: message.title }),
          });
        }
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    });
    return true;
  }

  if (message?.type === 'wikiMindFinishVisit') {
    const tabId = sender.tab?.id;
    if (tabId == null) {
      sendResponse({ ok: false });
      return false;
    }

    getTabState(tabId).then(async (tabState) => {
      if (!tabState?.lastVisitId) {
        sendResponse({ ok: false });
        return;
      }
      try {
        await fetch(`${API_URL}/api/visits/${tabState.lastVisitId}/finish?activeSeconds=${encodeURIComponent(message.activeSeconds || 0)}&scrollPercentage=${encodeURIComponent(message.scrollPercentage || 0)}`, {
          method: 'POST',
          keepalive: true,
        });
        sendResponse({ ok: true });
      } catch {
        sendResponse({ ok: false });
      }
    });
    return true;
  }

  return false;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.action.setBadgeBackgroundColor({ color: '#654c8f' });
});
