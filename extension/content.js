const API_URL = 'http://127.0.0.1:8000';

let activeSeconds = 0;
let activeStart = Date.now();
let isVisible = document.visibilityState === 'visible';
let finishSent = false;

function isWikipediaArticleUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.endsWith('.wikipedia.org')
      && parsed.pathname.startsWith('/wiki/')
      && !parsed.pathname.startsWith('/wiki/Special:')
      && !parsed.pathname.startsWith('/wiki/Talk:')
      && !parsed.pathname.startsWith('/wiki/File:')
      && !parsed.pathname.startsWith('/wiki/Category:')
      && !parsed.pathname.startsWith('/wiki/Template:')
      && !parsed.pathname.startsWith('/wiki/Help:')
      && !parsed.pathname.startsWith('/wiki/Wikipedia:')
      && parsed.search === '';
  } catch {
    return false;
  }
}

function getScrollPercentage() {
  const scrollHeight = document.documentElement.scrollHeight - window.innerHeight;
  if (scrollHeight <= 0) return 100;
  return Math.max(0, Math.min(100, (window.scrollY / scrollHeight) * 100));
}

function updateActiveTime() {
  const now = Date.now();
  if (isVisible && document.hasFocus()) {
    activeSeconds += (now - activeStart) / 1000;
  }
  activeStart = now;
}

function getArticleTitle() {
  return document.querySelector('#firstHeading')?.textContent?.trim()
    || document.querySelector('h1')?.textContent?.trim()
    || document.title;
}

function announcePageReady() {
  if (!isWikipediaArticleUrl(window.location.href)) return;

  chrome.runtime.sendMessage({
    type: 'wikiMindPageReady',
    title: getArticleTitle(),
    url: window.location.href,
    activeSeconds,
    scrollPercentage: getScrollPercentage(),
  });
}

function finishVisit() {
  updateActiveTime();
  if (!isWikipediaArticleUrl(window.location.href) || finishSent) return;

  finishSent = true;
  chrome.runtime.sendMessage({
    type: 'wikiMindFinishVisit',
    url: window.location.href,
    activeSeconds,
    scrollPercentage: getScrollPercentage(),
  });
}

document.addEventListener('visibilitychange', () => {
  updateActiveTime();
  isVisible = document.visibilityState === 'visible';
  if (!isVisible) finishVisit();
});

window.addEventListener('blur', () => {
  updateActiveTime();
  isVisible = false;
});

window.addEventListener('focus', () => {
  activeStart = Date.now();
  isVisible = document.visibilityState === 'visible';
  finishSent = false;
});

window.addEventListener('beforeunload', finishVisit);

announcePageReady();
