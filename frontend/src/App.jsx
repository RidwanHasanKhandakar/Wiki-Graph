import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import cytoscape from 'cytoscape';

const API_URL = 'http://127.0.0.1:8000';
const GRAPH_POSITIONS_KEY = 'wikimind.graph.positions.v1';
const THEME_STORAGE_KEY = 'wikimind.theme.v1';
const ARTICLE_PREVIEW_CACHE_KEY = 'wikimind.article-previews.v1';
const ARTICLE_PREVIEW_CACHE_TTL = 24 * 60 * 60 * 1000;
const ARTICLE_PREVIEW_CACHE_LIMIT = 100;
const PREVIEW_CARD_WIDTH = 280;
const PREVIEW_CARD_HEIGHT = 258;
const DEFAULT_GRAPH_ZOOM = 1;

const statusColors = {
  completed: '#79B987',
  currently_reading: '#33CCFF',
  unfinished: '#BDA465',
  saved_for_later: '#9B72CF',
  estimated_complete: '#79B987',
  estimated_unfinished: '#BDA465',
  unknown: '#46545E',
};

const themeOptions = [
  {
    id: 'current',
    name: 'Current Theme',
    description: 'The existing cyan pixel workstation.',
  },
  {
    id: 'windows95',
    name: 'Windows 95 Workstation',
    description: 'Classic grey windows, beveled controls and navy accents.',
  },
  {
    id: 'analog',
    name: 'Analog Research Terminal',
    description: 'Dark olive panels with calm phosphor-green readouts.',
  },
];

const graphThemePalettes = {
  current: {
    nodeColors: statusColors,
    nodeBorder: '#183c4b',
    nodeLabel: '#D5E0E7',
    labelOutline: '#080B0E',
    labelBackground: '#080B0E',
    edge: '#59636D',
    confirmed: '#33CCFF',
    inferred: '#9B72CF',
    other: '#66747E',
    selected: '#33CCFF',
    font: 'VT323',
  },
  windows95: {
    nodeColors: {
      completed: '#2A663C',
      currently_reading: '#174A86',
      unfinished: '#94731D',
      saved_for_later: '#70498E',
      estimated_complete: '#2A663C',
      estimated_unfinished: '#94731D',
      unknown: '#777777',
    },
    nodeBorder: '#344967',
    nodeLabel: '#101820',
    labelOutline: '#C0C0C0',
    labelBackground: '#C0C0C0',
    edge: '#777777',
    confirmed: '#174A86',
    inferred: '#5D7692',
    other: '#808080',
    selected: '#0078D7',
    font: 'Tahoma',
  },
  analog: {
    nodeColors: {
      completed: '#88B66D',
      currently_reading: '#C3D978',
      unfinished: '#C2A15D',
      saved_for_later: '#84AE91',
      estimated_complete: '#88B66D',
      estimated_unfinished: '#C2A15D',
      unknown: '#54634A',
    },
    nodeBorder: '#62734D',
    nodeLabel: '#D8E8C1',
    labelOutline: '#10150C',
    labelBackground: '#10150C',
    edge: '#637257',
    confirmed: '#C3D978',
    inferred: '#B9A85F',
    other: '#59664F',
    selected: '#D2E98C',
    font: 'Consolas',
  },
};

function readSavedTheme() {
  try {
    const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
    return themeOptions.some((option) => option.id === savedTheme) ? savedTheme : 'current';
  } catch (error) {
    console.warn('Unable to read the saved WikiMind theme.', error);
    return 'current';
  }
}

function createCytoscapeStyles(theme) {
  const palette = graphThemePalettes[theme] || graphThemePalettes.current;
  return [
    {
      selector: 'node',
      style: {
        shape: 'rectangle',
        'background-color': 'data(color)',
        'border-color': palette.nodeBorder,
        'border-width': 2,
        'border-opacity': 1,
        label: 'data(label)',
        color: palette.nodeLabel,
        'font-family': palette.font,
        'text-outline-color': palette.labelOutline,
        'text-outline-width': 2,
        'text-wrap': 'wrap',
        'text-max-width': 96,
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 4,
        'font-size': 16,
        'text-opacity': 1,
        'text-background-color': palette.labelBackground,
        'text-background-opacity': 0.88,
        'text-background-padding': 2,
        width: 'data(size)',
        height: 'data(size)',
      },
    },
    {
      selector: 'edge',
      style: {
        'line-color': palette.edge,
        'line-opacity': 0.62,
        width: 'data(width)',
        'target-arrow-color': palette.confirmed,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.65,
        'curve-style': 'straight',
      },
    },
    {
      selector: 'edge[relationshipType = "navigation_click"]',
      style: {
        'line-color': palette.confirmed,
        'line-opacity': 0.9,
        'target-arrow-color': palette.confirmed,
        'line-style': 'solid',
      },
    },
    {
      selector: 'edge[relationshipType = "navigation_sequence"]',
      style: {
        'line-color': palette.inferred,
        'line-opacity': 0.8,
        'target-arrow-color': palette.inferred,
        'line-style': 'dashed',
      },
    },
    {
      selector: 'edge[relationshipType = "navigation"]',
      style: {
        'line-color': palette.other,
        'line-opacity': 0.65,
        'line-style': 'dotted',
      },
    },
    {
      selector: 'node:selected',
      style: {
        'border-color': palette.selected,
        'border-width': 3,
        'underlay-color': palette.selected,
        'underlay-opacity': 0.16,
        'underlay-padding': 4,
        'text-opacity': 1,
        'text-background-color': palette.labelBackground,
        'text-background-opacity': 0.98,
        'text-background-padding': 3,
        'text-border-color': palette.selected,
        'text-border-width': 1,
      },
    },
  ];
}

function getNodeTopics(node) {
  const values = [
    node.topic,
    node.category,
    node.subject,
    ...(Array.isArray(node.topics) ? node.topics : []),
    ...(Array.isArray(node.categories) ? node.categories : []),
  ];

  return [...new Set(values
    .filter((value) => typeof value === 'string' && value.trim())
    .map((value) => value.trim()))];
}

function readArticlePreviewCache() {
  try {
    const stored = window.localStorage.getItem(ARTICLE_PREVIEW_CACHE_KEY);
    if (!stored) return new Map();

    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Saved article previews are not a valid object.');
    }

    return new Map(Object.entries(parsed).filter(([, entry]) => (
      Number.isFinite(entry?.fetchedAt) && entry.data && typeof entry.data === 'object'
    )));
  } catch (error) {
    console.warn('Unable to read saved Wikipedia article previews.', error);
    return new Map();
  }
}

function saveArticlePreviewCache(cache) {
  const entries = [...cache.entries()].sort(([, a], [, b]) => a.fetchedAt - b.fetchedAt);
  while (entries.length > ARTICLE_PREVIEW_CACHE_LIMIT) {
    const [oldestKey] = entries.shift();
    cache.delete(oldestKey);
  }

  try {
    window.localStorage.setItem(ARTICLE_PREVIEW_CACHE_KEY, JSON.stringify(Object.fromEntries(cache)));
  } catch (error) {
    console.warn('Unable to save Wikipedia article previews.', error);
  }
}

function getWikipediaArticleRequest(article) {
  const articleTitle = String(article.label || 'Wikipedia article').trim();
  let host = 'en.wikipedia.org';
  let title = articleTitle;

  if (article.url) {
    try {
      const articleUrl = new URL(article.url);
      const hostMatch = articleUrl.hostname.match(/^([a-z0-9-]+)(?:\.m)?\.wikipedia\.org$/i);
      const titleMatch = articleUrl.pathname.match(/^\/wiki\/(.+)$/);
      if (hostMatch && titleMatch) {
        host = `${hostMatch[1]}.wikipedia.org`;
        title = decodeURIComponent(titleMatch[1]).replaceAll('_', ' ');
      } else {
        console.warn('Article URL is not a supported Wikipedia page; using its title for preview.', article.url);
      }
    } catch (error) {
      console.warn('Unable to parse Wikipedia article URL for preview.', error);
    }
  }

  const cacheKey = `${host}/${title.normalize('NFC').toLocaleLowerCase()}`;
  const apiUrl = new URL(`https://${host}/w/api.php`);
  Object.entries({
    action: 'query',
    format: 'json',
    formatversion: '2',
    origin: '*',
    redirects: '1',
    prop: 'pageimages|extracts|categories',
    piprop: 'thumbnail',
    pithumbsize: '320',
    exintro: '1',
    explaintext: '1',
    cllimit: '5',
    clshow: '!hidden',
    titles: title,
  }).forEach(([key, value]) => apiUrl.searchParams.set(key, value));

  return { cacheKey, url: apiUrl.toString(), title };
}

async function fetchWikipediaArticlePreview(request, signal) {
  const response = await fetch(request.url, { signal });
  if (!response.ok) {
    throw new Error(`Wikipedia API returned HTTP ${response.status}.`);
  }

  const payload = await response.json();
  if (payload.error) {
    throw new Error(payload.error.info || 'Wikipedia API returned an error.');
  }

  const page = payload.query?.pages?.[0];
  if (!page) throw new Error('Wikipedia API did not return article data.');

  return {
    title: page.title || request.title,
    missing: page.missing === true,
    pageId: Number.isInteger(page.pageid) ? page.pageid : null,
    thumbnailUrl: page.thumbnail?.source || null,
    extract: page.extract || '',
    categories: (page.categories || []).map((category) => category.title),
  };
}

function getPreviewCategories(article, preview) {
  const maintenanceCategory = /^(main topic articles|articles with short description|short description is different from wikidata|all articles|wikipedia articles|cs1|webarchive|pages with|use (dmy|mdy) dates)/i;
  return [...new Set([
    ...getNodeTopics(article),
    ...(preview?.categories || []).map((category) => category.replace(/^Category:/i, '')),
  ].filter((category) => !maintenanceCategory.test(category)))];
}

function getPreviewCategory(article, preview) {
  return getPreviewCategories(article, preview)[0] || '';
}

function isArticlePreviewCacheFresh(entry) {
  return Boolean(
    entry
    && Date.now() - entry.fetchedAt < ARTICLE_PREVIEW_CACHE_TTL
    && Object.prototype.hasOwnProperty.call(entry.data, 'pageId')
  );
}

function formatDateTime(value) {
  if (!value) return 'Not recorded';
  const timestamp = typeof value === 'string' && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? `${value}Z`
    : value;
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatRelationshipType(value) {
  const labels = {
    navigation_click: 'Navigation click',
    navigation_sequence: 'Same-tab sequence',
    navigation: 'Navigation',
  };
  if (labels[value]) return labels[value];
  return String(value || 'Other').replaceAll('_', ' ');
}

function getPreviewStatusLabel(status) {
  const labels = {
    completed: 'Completed',
    estimated_complete: 'Estimated Complete',
    currently_reading: 'Currently Reading',
    unfinished: 'Unfinished',
    estimated_unfinished: 'Estimated Unfinished',
    saved_for_later: 'Saved for Later',
    unknown: 'Unknown',
  };
  return labels[status] || labels.unknown;
}

function getPreviewPosition(position, stageWidth, stageHeight) {
  const gap = 16;
  const inset = 12;
  let left = position.x + gap;
  let top = position.y + gap;

  if (left + PREVIEW_CARD_WIDTH + inset > stageWidth) left = position.x - PREVIEW_CARD_WIDTH - gap;
  if (top + PREVIEW_CARD_HEIGHT + inset > stageHeight) top = position.y - PREVIEW_CARD_HEIGHT - gap;

  return {
    x: Math.max(inset, Math.min(left, stageWidth - PREVIEW_CARD_WIDTH - inset)),
    y: Math.max(inset, Math.min(top, stageHeight - PREVIEW_CARD_HEIGHT - inset)),
  };
}

function ArticleThumbnail({ article }) {
  const [failed, setFailed] = useState(false);
  const thumbnail = article.thumbnail_url
    || article.thumbnailUrl
    || (typeof article.thumbnail === 'string' ? article.thumbnail : undefined)
    || article.thumbnail?.source
    || article.image_url
    || article.imageUrl
    || article.image?.source;

  useEffect(() => {
    setFailed(false);
  }, [thumbnail]);

  if (!thumbnail || failed) {
    return (
      <div className="article-image-placeholder" role="img" aria-label="No article image available">
        <span className="pixel-image-icon" aria-hidden="true">IMG</span>
        <span>NO LEAD IMAGE</span>
      </div>
    );
  }

  return (
    <img
      className="article-image"
      src={thumbnail}
      alt={`${article.label} lead`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function formatDuration(seconds) {
  if (!seconds) return '0m';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function readGraphPositions() {
  try {
    const stored = window.localStorage.getItem(GRAPH_POSITIONS_KEY);
    if (!stored) return new Map();

    const parsed = JSON.parse(stored);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      console.warn('Saved WikiMind graph positions are not a valid object.');
      return new Map();
    }

    return new Map(Object.entries(parsed).filter(([id, position]) => (
      id.startsWith('node-')
      && Number.isFinite(position?.x)
      && Number.isFinite(position?.y)
    )));
  } catch (error) {
    console.warn('Unable to read saved WikiMind graph positions.', error);
    return new Map();
  }
}

function saveGraphPositions(cy, positionsRef) {
  if (!positionsRef.current) return;

  let changed = false;
  cy.nodes().forEach((node) => {
    const position = node.position();
    const savedPosition = positionsRef.current.get(node.id());
    if (
      Number.isFinite(position.x)
      && Number.isFinite(position.y)
      && (!savedPosition || savedPosition.x !== position.x || savedPosition.y !== position.y)
    ) {
      positionsRef.current.set(node.id(), position);
      changed = true;
    }
  });

  if (!changed) return;

  const serialized = Object.fromEntries(positionsRef.current);
  try {
    window.localStorage.setItem(GRAPH_POSITIONS_KEY, JSON.stringify(serialized));
  } catch (error) {
    console.warn('Unable to save WikiMind graph positions.', error);
  }
}

function findAvailablePosition(cy, article, edges) {
  const backendId = String(article.id);
  const adjacentIds = new Set();
  edges.forEach((edge) => {
    if (String(edge.source) === backendId) adjacentIds.add(String(edge.target));
    if (String(edge.target) === backendId) adjacentIds.add(String(edge.source));
  });

  const neighbors = [...adjacentIds]
    .map((id) => cy.getElementById(`node-${id}`))
    .filter((node) => node.length > 0)
    .map((node) => node.position());
  const positionedNodes = cy.nodes().toArray().map((node) => ({
    position: node.position(),
    width: Math.max(node.width(), Math.min(220, String(node.data('label') || '').length * 7)),
    height: node.height() + 30,
  }));
  const viewport = cy.extent();
  const origin = neighbors.length
    ? neighbors.reduce((center, position) => ({
      x: center.x + position.x / neighbors.length,
      y: center.y + position.y / neighbors.length,
    }), { x: 0, y: 0 })
    : positionedNodes.length
      ? {
        x: positionedNodes.reduce((sum, node) => sum + node.position.x, 0) / positionedNodes.length,
        y: positionedNodes.reduce((sum, node) => sum + node.position.y, 0) / positionedNodes.length,
      }
      : { x: (viewport.x1 + viewport.x2) / 2, y: (viewport.y1 + viewport.y2) / 2 };

  const labelWidth = Math.max(54, Math.min(220, String(article.label || '').length * 7));
  const articleHeight = 60;
  const seed = [...backendId].reduce((value, character) => value + character.charCodeAt(0), 0);

  for (let ring = 0; ring < 10; ring += 1) {
    const radius = Math.max(90, labelWidth * 0.55) + ring * 38;
    for (let step = 0; step < 12; step += 1) {
      const angle = ((seed % 12) + step) * ((Math.PI * 2) / 12);
      const candidate = {
        x: origin.x + Math.cos(angle) * radius,
        y: origin.y + Math.sin(angle) * radius,
      };
      const overlaps = positionedNodes.some((node) => (
        Math.abs(candidate.x - node.position.x) < (labelWidth + node.width) / 2 + 16
        && Math.abs(candidate.y - node.position.y) < (articleHeight + node.height) / 2 + 14
      ));
      if (!overlaps) return candidate;
    }
  }

  const angle = (seed % 12) * ((Math.PI * 2) / 12);
  const radius = Math.max(500, labelWidth * 2);
  return {
    x: origin.x + Math.cos(angle) * radius,
    y: origin.y + Math.sin(angle) * radius,
  };
}

function centerGraphAtDefaultZoom(cy, elements) {
  cy.zoom(DEFAULT_GRAPH_ZOOM);
  cy.center(elements);
}

function App() {
  const [graph, setGraph] = useState({ nodes: [], edges: [], stats: {} });
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [topicFilter, setTopicFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [theme, setTheme] = useState(readSavedTheme);
  const [themeMenuOpen, setThemeMenuOpen] = useState(false);
  const [journeyExplorerOpen, setJourneyExplorerOpen] = useState(false);
  const [journeys, setJourneys] = useState([]);
  const [journeyLoading, setJourneyLoading] = useState(false);
  const [journeyError, setJourneyError] = useState('');
  const [journeySearch, setJourneySearch] = useState('');
  const [journeySessionFilter, setJourneySessionFilter] = useState('');
  const [journeyDateFilter, setJourneyDateFilter] = useState('');
  const [journeySort, setJourneySort] = useState('newest');
  const [expandedJourneys, setExpandedJourneys] = useState(() => new Set());
  const [hoverPreview, setHoverPreview] = useState(null);
  const [inspectorPreview, setInspectorPreview] = useState(null);
  const [failedPreviewImageKey, setFailedPreviewImageKey] = useState('');
  const cyContainer = useRef(null);
  const graphStageRef = useRef(null);
  const themeMenuRef = useRef(null);
  const themeRef = useRef(theme);
  const previewCardRef = useRef(null);
  const cyRef = useRef(null);
  const graphRequestRef = useRef(null);
  const journeyRequestRef = useRef(null);
  const graphSignatureRef = useRef('');
  const graphPositionsRef = useRef(null);
  const articlePreviewCacheRef = useRef(null);
  const hoverPreviewRef = useRef(null);
  const previewRequestRef = useRef(null);
  const previewHideTimerRef = useRef(null);
  const previewPointerRef = useRef(null);
  const initialLayoutDoneRef = useRef(false);
  const restoredViewRef = useRef(false);
  if (!articlePreviewCacheRef.current) {
    articlePreviewCacheRef.current = readArticlePreviewCache();
  }
  const topics = useMemo(
    () => [...new Set(graph.nodes.flatMap(getNodeTopics))].sort((a, b) => a.localeCompare(b)),
    [graph.nodes],
  );
  const visibleArticleCount = graph.nodes.filter((node) => {
    const matchesSearch = !search.trim() || node.label.toLowerCase().includes(search.trim().toLowerCase());
    const matchesTopic = !topicFilter || getNodeTopics(node).includes(topicFilter);
    return matchesSearch && matchesTopic;
  }).length;
  const selectedConnections = useMemo(() => {
    if (!selectedNode) return [];
    const selectedId = String(selectedNode.backendId);
    const articlesById = new Map(graph.nodes.map((node) => [String(node.id), node]));

    return graph.edges.flatMap((edge) => {
      const sourceIsSelected = String(edge.source) === selectedId;
      const targetIsSelected = String(edge.target) === selectedId;
      if (!sourceIsSelected && !targetIsSelected) return [];

      const direction = sourceIsSelected && targetIsSelected
        ? 'both'
        : sourceIsSelected
          ? 'outgoing'
          : 'incoming';
      const connectedId = sourceIsSelected ? edge.target : edge.source;
      const article = articlesById.get(String(connectedId));
      return article ? [{ edge, article, direction }] : [];
    });
  }, [graph.nodes, graph.edges, selectedNode?.backendId]);
  const selectedIncomingCount = selectedConnections.filter((connection) => (
    connection.direction === 'incoming' || connection.direction === 'both'
  )).length;
  const selectedOutgoingCount = selectedConnections.filter((connection) => (
    connection.direction === 'outgoing' || connection.direction === 'both'
  )).length;
  const filteredJourneys = useMemo(() => {
    const query = journeySearch.trim().toLocaleLowerCase();
    const filtered = journeys.filter((journey) => (
      (!query || journey.visits.some((visit) => visit.title.toLocaleLowerCase().includes(query)))
      && (!journeySessionFilter || journey.sessionId === journeySessionFilter)
      && (!journeyDateFilter || journey.sessionDate === journeyDateFilter)
    ));

    return filtered.sort((left, right) => {
      if (journeySort === 'articles') {
        return right.articleCount - left.articleCount
          || Date.parse(right.startedAt || '') - Date.parse(left.startedAt || '');
      }
      const timeDifference = Date.parse(right.startedAt || '') - Date.parse(left.startedAt || '');
      return journeySort === 'oldest' ? -timeDifference : timeDifference;
    });
  }, [journeys, journeySearch, journeySessionFilter, journeyDateFilter, journeySort]);

  const loadSessions = async () => {
    const response = await fetch(`${API_URL}/api/sessions`);
    if (!response.ok) throw new Error('Unable to load sessions');
    const data = await response.json();
    setSessions(data.sessions || []);
  };

  const loadGraph = useCallback(async ({ showLoading = true, clearSelection = true } = {}) => {
    if (graphRequestRef.current) return;

    if (showLoading) setLoading(true);
    const controller = new AbortController();
    graphRequestRef.current = controller;

    try {
      const params = new URLSearchParams();
      if (sessionId) params.set('session_id', sessionId);
      if (statusFilter) params.set('status', statusFilter);
      const response = await fetch(`${API_URL}/api/graph?${params}`, {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) throw new Error('Unable to load graph');
      const data = await response.json();
      const signature = JSON.stringify(data);
      if (signature !== graphSignatureRef.current) {
        graphSignatureRef.current = signature;
        setGraph(data);
        if (clearSelection) {
          setSelectedNode(null);
        } else {
          setSelectedNode((current) => {
            if (!current) return current;
            const updatedArticle = data.nodes.find(
              (node) => String(node.id) === String(current.backendId),
            );
            return updatedArticle
              ? { ...current, ...updatedArticle, id: current.id, backendId: updatedArticle.id }
              : current;
          });
        }
      }
      setError((current) => (current ? '' : current));
    } catch (loadError) {
      if (loadError.name !== 'AbortError') setError(loadError.message);
    } finally {
      if (graphRequestRef.current === controller) {
        graphRequestRef.current = null;
      }
      if (showLoading) setLoading(false);
    }
  }, [sessionId, statusFilter]);

  const updateHoverPreview = useCallback((nextPreview) => {
    hoverPreviewRef.current = nextPreview;
    setHoverPreview(nextPreview);
  }, []);

  const isPointerWithinPreview = useCallback((clientX, clientY) => {
    const rect = previewCardRef.current?.getBoundingClientRect();
    return Boolean(
      rect
      && clientX >= rect.left
      && clientX <= rect.right
      && clientY >= rect.top
      && clientY <= rect.bottom
    );
  }, []);

  const hideArticlePreview = useCallback(() => {
    if (previewHideTimerRef.current !== null) {
      window.clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }
    updateHoverPreview(null);
  }, [updateHoverPreview]);

  const schedulePreviewHide = useCallback(() => {
    if (previewHideTimerRef.current !== null) {
      window.clearTimeout(previewHideTimerRef.current);
    }
    previewHideTimerRef.current = window.setTimeout(() => {
      previewHideTimerRef.current = null;
      const pointer = previewPointerRef.current;
      if (pointer && isPointerWithinPreview(pointer.x, pointer.y)) return;
      hideArticlePreview();
    }, 180);
  }, [hideArticlePreview, isPointerWithinPreview]);

  const handleGraphPointerMove = useCallback((event) => {
    previewPointerRef.current = { x: event.clientX, y: event.clientY };
    if (isPointerWithinPreview(event.clientX, event.clientY) && previewHideTimerRef.current !== null) {
      window.clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }
  }, [isPointerWithinPreview]);

  const handleGraphPointerLeave = useCallback((event) => {
    previewPointerRef.current = { x: event.clientX, y: event.clientY };
    schedulePreviewHide();
  }, [schedulePreviewHide]);

  const showArticlePreview = useCallback((article, renderedPosition) => {
    const stage = graphStageRef.current;
    if (!stage) return;

    if (previewHideTimerRef.current !== null) {
      window.clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }

    const request = getWikipediaArticleRequest(article);
    const cachedEntry = articlePreviewCacheRef.current.get(request.cacheKey);
    const cacheIsFresh = isArticlePreviewCacheFresh(cachedEntry);
    if (cachedEntry && !cacheIsFresh) articlePreviewCacheRef.current.delete(request.cacheKey);

    const pendingRequest = previewRequestRef.current;
    if (pendingRequest && pendingRequest.cacheKey !== request.cacheKey) {
      pendingRequest.controller.abort();
      previewRequestRef.current = null;
    }

    const hasPendingRequest = previewRequestRef.current?.cacheKey === request.cacheKey;
    const nextPreview = {
      key: request.cacheKey,
      article,
      data: cacheIsFresh ? cachedEntry.data : null,
      error: '',
      loading: !cacheIsFresh,
      position: getPreviewPosition(renderedPosition, stage.clientWidth, stage.clientHeight),
    };
    updateHoverPreview(nextPreview);

    if (cacheIsFresh || hasPendingRequest) return;

    const controller = new AbortController();
    const requestState = { cacheKey: request.cacheKey, controller };
    previewRequestRef.current = requestState;

    (async () => {
      try {
        const data = await fetchWikipediaArticlePreview(request, controller.signal);
        const entry = { fetchedAt: Date.now(), data };
        articlePreviewCacheRef.current.set(request.cacheKey, entry);
        saveArticlePreviewCache(articlePreviewCacheRef.current);

        if (hoverPreviewRef.current?.key === request.cacheKey) {
          updateHoverPreview({
            ...hoverPreviewRef.current,
            data,
            loading: false,
          });
        }
      } catch (previewError) {
        if (previewError.name === 'AbortError') return;
        console.warn('Unable to load Wikipedia article preview.', previewError);
        if (hoverPreviewRef.current?.key === request.cacheKey) {
          updateHoverPreview({
            ...hoverPreviewRef.current,
            error: 'Wikipedia preview is temporarily unavailable.',
            loading: false,
          });
        }
      } finally {
        if (previewRequestRef.current === requestState) previewRequestRef.current = null;
      }
    })();
  }, [updateHoverPreview]);

  useEffect(() => {
    themeRef.current = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch (storageError) {
      console.warn('Unable to save the selected WikiMind theme.', storageError);
    }

    const cy = cyRef.current;
    if (!cy) return;
    const palette = graphThemePalettes[theme] || graphThemePalettes.current;
    cy.style().fromJson(createCytoscapeStyles(theme)).update();
    cy.nodes().forEach((node) => {
      const status = node.data('readingStatus');
      node.data('color', palette.nodeColors[status] || palette.nodeColors.unknown);
    });
  }, [theme]);

  useEffect(() => {
    if (!themeMenuOpen) return undefined;

    const closeOnOutsidePointer = (event) => {
      if (!themeMenuRef.current?.contains(event.target)) setThemeMenuOpen(false);
    };
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setThemeMenuOpen(false);
    };

    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [themeMenuOpen]);

  useEffect(() => {
    loadSessions().catch((loadError) => setError(loadError.message));
  }, []);

  useEffect(() => {
    loadGraph({ showLoading: true, clearSelection: true });
  }, [sessionId, statusFilter]);

  useEffect(() => {
    const intervalId = window.setInterval(() => {
      loadGraph({ showLoading: false, clearSelection: false });
    }, 3000);

    return () => {
      window.clearInterval(intervalId);
      graphRequestRef.current?.abort();
      graphRequestRef.current = null;
    };
  }, [loadGraph]);

  useEffect(() => {
    if (!journeyExplorerOpen) return undefined;

    const request = new AbortController();
    const params = new URLSearchParams();
    if (journeySessionFilter) params.set('session_id', journeySessionFilter);
    if (journeyDateFilter) params.set('date', journeyDateFilter);
    journeyRequestRef.current = request;
    setJourneyLoading(true);
    setJourneyError('');

    (async () => {
      try {
        const response = await fetch(`${API_URL}/api/journeys?${params}`, {
          signal: request.signal,
        });
        if (!response.ok) throw new Error(`Unable to load journeys (${response.status})`);
        const data = await response.json();
        setJourneys(Array.isArray(data.journeys) ? data.journeys : []);
      } catch (requestError) {
        if (requestError.name !== 'AbortError') setJourneyError(requestError.message);
      } finally {
        if (journeyRequestRef.current === request) {
          journeyRequestRef.current = null;
          setJourneyLoading(false);
        }
      }
    })();

    return () => {
      request.abort();
      if (journeyRequestRef.current === request) journeyRequestRef.current = null;
    };
  }, [journeyExplorerOpen, journeySessionFilter, journeyDateFilter]);

  useEffect(() => {
    if (!selectedNode) {
      setInspectorPreview(null);
      return undefined;
    }

    const request = getWikipediaArticleRequest(selectedNode);
    const cachedEntry = articlePreviewCacheRef.current.get(request.cacheKey);
    const cacheIsFresh = isArticlePreviewCacheFresh(cachedEntry);
    if (cachedEntry && !cacheIsFresh) articlePreviewCacheRef.current.delete(request.cacheKey);
    if (cacheIsFresh) {
      setInspectorPreview({
        key: request.cacheKey,
        data: cachedEntry.data,
        loading: false,
        error: '',
      });
      return undefined;
    }

    const controller = new AbortController();
    setInspectorPreview({
      key: request.cacheKey,
      data: null,
      loading: true,
      error: '',
    });

    fetchWikipediaArticlePreview(request, controller.signal)
      .then((data) => {
        const entry = { fetchedAt: Date.now(), data };
        articlePreviewCacheRef.current.set(request.cacheKey, entry);
        saveArticlePreviewCache(articlePreviewCacheRef.current);
        setInspectorPreview({
          key: request.cacheKey,
          data,
          loading: false,
          error: '',
        });
      })
      .catch((previewError) => {
        if (previewError.name === 'AbortError') return;
        console.warn('Unable to load Wikipedia article details.', previewError);
        setInspectorPreview({
          key: request.cacheKey,
          data: null,
          loading: false,
          error: 'Wikipedia details are temporarily unavailable.',
        });
      });

    return () => controller.abort();
  }, [selectedNode?.backendId, selectedNode?.label, selectedNode?.url]);

  useEffect(() => {
    if (!cyContainer.current) return undefined;

    graphPositionsRef.current = readGraphPositions();
    initialLayoutDoneRef.current = graphPositionsRef.current.size > 0;

    cyRef.current = cytoscape({
      container: cyContainer.current,
      elements: [],
      style: createCytoscapeStyles(themeRef.current),
      layout: { name: 'cose', animate: false },
      wheelSensitivity: 0.25,
      minZoom: 0.2,
      maxZoom: 3,
    });

    cyRef.current.on('mouseover', 'node', (event) => {
      const originalEvent = event.originalEvent;
      if (originalEvent) {
        previewPointerRef.current = { x: originalEvent.clientX, y: originalEvent.clientY };
        if (isPointerWithinPreview(originalEvent.clientX, originalEvent.clientY)) return;
      }
      showArticlePreview(event.target.data(), event.target.renderedPosition());
    });

    cyRef.current.on('mouseout', 'node', schedulePreviewHide);

    cyRef.current.on('tap', 'node', (event) => {
      hideArticlePreview();
      setSelectedNode(event.target.data());
    });

    cyRef.current.on('grab', 'node', hideArticlePreview);
    cyRef.current.on('zoom pan', hideArticlePreview);

    cyRef.current.on('dragfree', 'node', () => {
      saveGraphPositions(cyRef.current, graphPositionsRef);
    });

    cyRef.current.on('dbltap', 'node', (event) => {
      const url = event.target.data('url');
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
    });

    return () => {
      if (previewHideTimerRef.current !== null) {
        window.clearTimeout(previewHideTimerRef.current);
        previewHideTimerRef.current = null;
      }
      previewRequestRef.current?.controller.abort();
      previewRequestRef.current = null;
      cyRef.current?.destroy();
    };
  }, [hideArticlePreview, isPointerWithinPreview, schedulePreviewHide, showArticlePreview]);

  useEffect(() => {
    if (!cyRef.current) return;

    const cy = cyRef.current;
    const palette = graphThemePalettes[themeRef.current] || graphThemePalettes.current;
    const query = search.trim().toLowerCase();
    const visibleBackendIds = new Set(graph.nodes.filter((node) =>
      (!query || node.label.toLowerCase().includes(query))
      && (!topicFilter || getNodeTopics(node).includes(topicFilter)),
    ).map((node) => String(node.id)));
    const backendNodeIds = new Set(graph.nodes.map((node) => String(node.id)));
    const backendEdgeIds = new Set(graph.edges.map((edge) => String(edge.id)));

    graph.nodes.forEach((node) => {
      const id = `node-${node.id}`;
      const size = 44;
      const data = {
        ...node,
        id,
        backendId: node.id,
        color: palette.nodeColors[node.readingStatus] || palette.nodeColors.unknown,
        size,
      };
      const existing = cy.getElementById(id);

      if (existing.length) {
        existing.data(data);
        return;
      }

      const savedPosition = graphPositionsRef.current.get(id);
      const position = savedPosition || (initialLayoutDoneRef.current
        ? findAvailablePosition(cy, node, graph.edges)
        : undefined);
      cy.add({ data, ...(position ? { position } : {}) });
    });

    graph.edges.forEach((edge) => {
      const source = `node-${edge.source}`;
      const target = `node-${edge.target}`;
      if (!cy.getElementById(source).length || !cy.getElementById(target).length) return;

      const id = `edge-${edge.id}`;
      const data = {
        ...edge,
        id,
        backendId: edge.id,
        source,
        target,
        width: Math.min(1.7, 0.65 + Math.sqrt(edge.weight || 1) * 0.25),
      };
      const existing = cy.getElementById(id);

      if (existing.length) existing.data(data);
      else cy.add({ data });
    });

    cy.nodes().forEach((node) => {
      const backendId = String(node.data('backendId'));
      const visible = backendNodeIds.has(backendId) && visibleBackendIds.has(backendId);
      node.style('display', visible ? 'element' : 'none');
    });

    cy.edges().forEach((edge) => {
      const source = cy.getElementById(edge.data('source'));
      const target = cy.getElementById(edge.data('target'));
      const backendId = String(edge.data('backendId'));
      const visible = backendEdgeIds.has(backendId)
        && source.length > 0
        && target.length > 0
        && visibleBackendIds.has(String(source.data('backendId')))
        && visibleBackendIds.has(String(target.data('backendId')));
      edge.style('display', visible ? 'element' : 'none');
    });

    if (cy.nodes().length && !initialLayoutDoneRef.current) {
      initialLayoutDoneRef.current = true;
      const layout = cy.layout({
        name: 'cose',
        animate: false,
        fit: true,
        padding: 35,
        idealEdgeLength: 100,
        nodeRepulsion: 12000,
        nodeOverlap: 30,
        componentSpacing: 60,
        gravity: 45,
        nodeDimensionsIncludeLabels: true,
        randomize: true,
      });
      layout.one('layoutstop', () => {
        const visibleElements = cy.elements().filter((element) => element.style('display') !== 'none');
        if (visibleElements.length) centerGraphAtDefaultZoom(cy, visibleElements);
        restoredViewRef.current = true;
        saveGraphPositions(cy, graphPositionsRef);
      });
      layout.run();
    } else if (!restoredViewRef.current) {
      const visibleElements = cy.elements().filter((element) => element.style('display') !== 'none');
      if (visibleElements.length) {
        centerGraphAtDefaultZoom(cy, visibleElements);
        restoredViewRef.current = true;
      }
      saveGraphPositions(cy, graphPositionsRef);
    } else {
      saveGraphPositions(cy, graphPositionsRef);
    }
  }, [graph, search, topicFilter]);

  const setStatus = async (status) => {
    if (!selectedNode) return;
    try {
      const response = await fetch(`${API_URL}/api/articles/${selectedNode.backendId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || 'Unable to update reading status.');
      const updatedArticleId = data.id ?? selectedNode.backendId;
      const updatedStatus = data.reading_status ?? status;
      setSelectedNode((current) => (
        current && String(current.backendId) === String(updatedArticleId)
          ? { ...current, readingStatus: updatedStatus }
          : current
      ));
      await loadGraph({ showLoading: false, clearSelection: false });
    } catch (statusError) {
      setError(statusError.message);
    }
  };

  const exportFile = (format) => {
    window.open(`${API_URL}/api/export/${format}`, '_blank', 'noopener,noreferrer');
  };

  const fitGraph = () => cyRef.current?.fit(undefined, 35);
  const zoomGraph = (factor) => {
    if (!cyRef.current) return;
    cyRef.current.zoom(cyRef.current.zoom() * factor);
  };
  const selectConnectedArticle = (backendId) => {
    const cy = cyRef.current;
    const node = cy?.getElementById(`node-${backendId}`);
    if (!cy || !node?.length) return;

    hideArticlePreview();
    setSelectedNode(node.data());
    cy.nodes().unselect();
    node.select();
    if (node.style('display') !== 'none') {
      cy.animate({ center: { eles: node }, duration: 180 });
    }
  };
  const toggleJourneyExplorer = () => {
    hideArticlePreview();
    setJourneyExplorerOpen((open) => !open);
  };
  const selectJourneyArticle = (visit) => {
    const cy = cyRef.current;
    const node = cy?.getElementById(`node-${visit.articleId}`);
    const article = node?.length
      ? node.data()
      : {
        backendId: visit.articleId,
        id: visit.articleId,
        label: visit.title,
        title: visit.title,
        url: visit.url,
        visitCount: visit.visitCount,
        readingStatus: visit.readingStatus,
        firstVisited: visit.firstVisited,
        lastVisited: visit.lastVisited,
        recordedSeconds: visit.recordedSeconds,
      };

    hideArticlePreview();
    setSelectedNode({
      ...article,
      visitCount: visit.visitCount ?? article.visitCount,
      readingStatus: visit.readingStatus ?? article.readingStatus,
      firstVisited: visit.firstVisited ?? article.firstVisited,
      lastVisited: visit.lastVisited ?? article.lastVisited,
      recordedSeconds: visit.recordedSeconds ?? article.recordedSeconds,
    });
    if (cy && node?.length) {
      cy.nodes().unselect();
      node.select();
      if (node.style('display') !== 'none') {
        cy.animate({ center: { eles: node }, duration: 180 });
      }
    }
    setJourneyExplorerOpen(false);
  };
  const toggleJourneyExpanded = (journeyId) => {
    setExpandedJourneys((current) => {
      const next = new Set(current);
      if (next.has(journeyId)) next.delete(journeyId);
      else next.add(journeyId);
      return next;
    });
  };
  const selectedPreviewKey = selectedNode
    ? getWikipediaArticleRequest(selectedNode).cacheKey
    : '';
  const selectedPreview = inspectorPreview?.key === selectedPreviewKey ? inspectorPreview : null;
  const selectedPreviewData = selectedPreview?.data || null;
  const inspectorArticle = selectedNode
    ? { ...selectedNode, thumbnailUrl: selectedPreviewData?.thumbnailUrl }
    : null;
  const inspectorCategories = selectedNode
    ? getPreviewCategories(selectedNode, selectedPreviewData)
    : [];
  const activeThemeLabel = theme === 'windows95' ? 'WIN95' : theme === 'analog' ? 'ANALOG' : 'CURRENT';

  return (
    <main className="app-shell" data-theme={theme}>
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 40 36" role="presentation" shapeRendering="crispEdges">
              <path
                className="brain-pixel"
                d="M12 4h12v4h4v4h4v12h-4v4h-4v4H12v-4H8v-4H4V12h4V8h4z"
              />
              <path className="brain-cut" d="M16 8h4v8h-4zm-4 8h4v8h-4zm8 4h4v8h-4z" />
              <path className="brain-link" d="M28 8h4v4h4v4h-4v-4h-4zM28 24h4v-4h4v4h-4v4h-4z" />
              <path className="brain-node" d="M34 4h4v4h-4zM34 28h4v4h-4z" />
            </svg>
          </span>
          <div>
            <h1>WikiMind</h1>
            <p>PERSONAL KNOWLEDGE SYSTEM</p>
          </div>
        </div>
        <div className="header-tools">
          <span className="explorer-title">KNOWLEDGE GRAPH EXPLORER</span>
          <div className="theme-control" ref={themeMenuRef}>
            <button
              type="button"
              className="theme-trigger"
              aria-haspopup="dialog"
              aria-expanded={themeMenuOpen}
              aria-controls="theme-selection-panel"
              onClick={() => setThemeMenuOpen((open) => !open)}
            >
              <span className="theme-trigger-icon" aria-hidden="true"><i /><i /><i /><i /></span>
              <span>THEME</span>
              <span className="theme-trigger-current">{activeThemeLabel}</span>
              <span className="theme-trigger-caret" aria-hidden="true">▾</span>
            </button>
            {themeMenuOpen && (
              <div
                className="theme-selection-panel"
                id="theme-selection-panel"
                role="dialog"
                aria-label="Select a WikiMind theme"
              >
                <p className="theme-panel-heading">SELECT WORKSTATION THEME</p>
                <div className="theme-option-list">
                  {themeOptions.map((option) => (
                    <button
                      type="button"
                      className={`theme-option${theme === option.id ? ' is-selected' : ''}`}
                      key={option.id}
                      aria-pressed={theme === option.id}
                      onClick={() => {
                        setTheme(option.id);
                        setThemeMenuOpen(false);
                      }}
                    >
                      <span className={`theme-preview theme-preview-${option.id}`} aria-hidden="true">
                        <i className="theme-preview-title" />
                        <i className="theme-preview-line" />
                        <i className="theme-preview-block" />
                        <i className="theme-preview-node" />
                      </span>
                      <span className="theme-option-copy">
                        <strong>{option.name}</strong>
                        <small>{option.description}</small>
                      </span>
                      <span className="theme-option-check" aria-hidden="true">
                        {theme === option.id ? '✓' : ''}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <div className="export-actions" aria-label="Export reading data">
            <button type="button" onClick={() => exportFile('json')}>JSON EXPORT</button>
            <button type="button" onClick={() => exportFile('csv')}>CSV EXPORT</button>
          </div>
        </div>
      </header>

      <div className="dashboard-body">
        <aside className="sidebar">
          <section className="sidebar-section">
            <h2 className="section-heading">SEARCH ARTICLES</h2>
            <label className="control-label" htmlFor="article-search">TITLE OR KEYWORD</label>
            <div className="search-control">
              <svg viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
                <path d="M2 2h8v2H4v4H2zm8 6h2v2h-2zm2 2h2v2h-2zm-6 2h4v2H6zM4 8h4v2H4z" />
              </svg>
              <input
                id="article-search"
                className="sidebar-control search-input"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search article..."
                type="search"
              />
            </div>
          </section>

          <section className="sidebar-section">
            <h2 className="section-heading">FILTERS</h2>
            <label className="control-label" htmlFor="session-filter">READING SESSION</label>
            <select
              id="session-filter"
              className="sidebar-control"
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
            >
              <option value="">All sessions</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>{session.name}</option>
              ))}
            </select>

            <label className="control-label" htmlFor="topic-filter">TOPIC / CATEGORY</label>
            <select
              id="topic-filter"
              className="sidebar-control"
              value={topicFilter}
              onChange={(event) => setTopicFilter(event.target.value)}
              disabled={topics.length === 0}
              title={topics.length === 0 ? 'Topic metadata is not provided by the current API' : undefined}
            >
              <option value="">{topics.length ? 'All topics' : 'No topic data'}</option>
              {topics.map((topic) => <option key={topic} value={topic}>{topic}</option>)}
            </select>
            {topics.length === 0 && <p className="field-note">Topic metadata is not available yet.</p>}

            <label className="control-label" htmlFor="status-filter">READING STATUS</label>
            <select
              id="status-filter"
              className="sidebar-control"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">Any status</option>
              <option value="completed">Completed</option>
              <option value="estimated_complete">Estimated complete</option>
              <option value="currently_reading">Currently reading</option>
              <option value="unfinished">Unfinished</option>
              <option value="estimated_unfinished">Estimated unfinished</option>
              <option value="saved_for_later">Saved for later</option>
              <option value="unknown">Unknown</option>
            </select>
          </section>

          <section className="sidebar-section count-section" aria-live="polite">
            <h2 className="section-heading">ARTICLE COUNT</h2>
            <div className="article-count">
              <strong>{visibleArticleCount}</strong>
              <span>VISIBLE / {graph.stats.articles || 0} TOTAL</span>
            </div>
          </section>

          <section className="sidebar-section legend-section">
            <h2 className="section-heading">GRAPH LEGEND</h2>
            <p className="legend-subheading">READING STATUS</p>
            <div className="legend-list">
              <div><i className="legend-node legend-cyan" /><span>Currently reading</span></div>
              <div><i className="legend-node legend-green" /><span>Completed</span></div>
              <div><i className="legend-node legend-yellow" /><span>Unfinished</span></div>
              <div><i className="legend-node legend-purple" /><span>Saved for later</span></div>
            </div>
            <p className="legend-subheading relationship-heading">RELATIONSHIPS</p>
            <div className="legend-list">
              <div><i className="legend-line line-cyan" /><span>Confirmed click</span></div>
              <div><i className="legend-line line-purple" /><span>Same-tab sequence</span></div>
              <div><i className="legend-line line-muted" /><span>Other relationship</span></div>
            </div>
          </section>

          <section className="sidebar-section journey-launcher">
            <h2 className="section-heading">RABBIT HOLE</h2>
            <p className="field-note">Revisit your article paths, with confirmed clicks kept distinct from inferred sequences.</p>
            <button
              type="button"
              className="journey-launch-button"
              aria-pressed={journeyExplorerOpen}
              onClick={toggleJourneyExplorer}
            >
              {journeyExplorerOpen ? 'RETURN TO GRAPH' : 'EXPLORE JOURNEYS'}
            </button>
          </section>
        </aside>

        <section className="graph-workspace">
          <div
            ref={graphStageRef}
            className="graph-stage"
            onPointerMove={handleGraphPointerMove}
            onPointerLeave={handleGraphPointerLeave}
          >
            {loading && <div className="stage-message">Loading graph...</div>}
            {!loading && graph.nodes.length === 0 && (
              <div className="stage-message">
                <strong>No Wikipedia activity yet</strong>
                <span>Install and open the Chrome extension, then visit Wikipedia.</span>
              </div>
            )}
            {error && <div className="stage-error">{error}</div>}
            <div ref={cyContainer} className="graph-canvas" />
            {hoverPreview && (
              <div
                ref={previewCardRef}
                className="article-preview-card"
                role="tooltip"
                style={{
                  left: `${hoverPreview.position.x}px`,
                  top: `${hoverPreview.position.y}px`,
                }}
              >
                <div className="article-preview-heading">
                  <strong>{hoverPreview.data?.title || hoverPreview.article.label}</strong>
                  <span
                    className="article-preview-status"
                    data-status={hoverPreview.article.readingStatus || 'unknown'}
                  >
                    {getPreviewStatusLabel(hoverPreview.article.readingStatus)}
                  </span>
                </div>
                {hoverPreview.loading ? (
                  <p className="article-preview-message">FETCHING WIKIPEDIA PREVIEW...</p>
                ) : hoverPreview.error ? (
                  <p className="article-preview-message article-preview-error">{hoverPreview.error}</p>
                ) : (
                  <>
                    <div className="article-preview-content">
                      <div className="article-preview-image">
                        {hoverPreview.data?.thumbnailUrl
                          && failedPreviewImageKey !== `${hoverPreview.key}:${hoverPreview.data.thumbnailUrl}` ? (
                          <img
                            src={hoverPreview.data.thumbnailUrl}
                            alt={`${hoverPreview.data.title} thumbnail`}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={() => setFailedPreviewImageKey(`${hoverPreview.key}:${hoverPreview.data.thumbnailUrl}`)}
                          />
                        ) : (
                          <span>NO IMAGE</span>
                        )}
                      </div>
                      <p>
                        {hoverPreview.data?.extract
                          || (hoverPreview.data?.missing
                            ? 'No matching Wikipedia article was found.'
                            : 'No introductory extract is available.')}
                      </p>
                    </div>
                    <div className="article-preview-category">
                      <span>CATEGORY</span>
                      <strong>{getPreviewCategory(hoverPreview.article, hoverPreview.data) || 'Not available'}</strong>
                    </div>
                  </>
                )}
                <div className="article-preview-visits">
                  <span>VISITS</span>
                  <strong>{Number(hoverPreview.article.visitCount) || 0}</strong>
                </div>
              </div>
            )}
            {journeyExplorerOpen && (
              <section className="journey-explorer" aria-labelledby="journey-explorer-title">
                <header className="journey-explorer-header">
                  <div>
                    <p className="journey-eyebrow">PERSONAL WIKIPEDIA PATHS</p>
                    <h2 id="journey-explorer-title">RABBIT HOLE JOURNEYS</h2>
                    <p className="journey-summary">
                      {filteredJourneys.length} {filteredJourneys.length === 1 ? 'PATH' : 'PATHS'} SHOWN
                    </p>
                  </div>
                  <button type="button" className="journey-close-button" onClick={toggleJourneyExplorer}>
                    BACK TO GRAPH
                  </button>
                </header>

                <div className="journey-controls">
                  <label>
                    <span>SEARCH ARTICLES</span>
                    <input
                      type="search"
                      value={journeySearch}
                      onChange={(event) => setJourneySearch(event.target.value)}
                      placeholder="Filter by title..."
                    />
                  </label>
                  <label>
                    <span>SESSION</span>
                    <select
                      value={journeySessionFilter}
                      onChange={(event) => setJourneySessionFilter(event.target.value)}
                    >
                      <option value="">All sessions</option>
                      {sessions.map((session) => (
                        <option key={session.id} value={session.id}>{session.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span>DATE (UTC)</span>
                    <input
                      type="date"
                      value={journeyDateFilter}
                      onChange={(event) => setJourneyDateFilter(event.target.value)}
                    />
                  </label>
                  <label>
                    <span>SORT BY</span>
                    <select value={journeySort} onChange={(event) => setJourneySort(event.target.value)}>
                      <option value="newest">Newest first</option>
                      <option value="oldest">Oldest first</option>
                      <option value="articles">Most articles</option>
                    </select>
                  </label>
                </div>

                <p className="journey-method-note">
                  CONFIRMED LINK requires click evidence and a matching recorded relationship. Other same-tab
                  predecessor sequences are inferred; visits without tab evidence stay separate.
                </p>

                {journeyError && <p className="journey-state journey-state-error">{journeyError}</p>}
                {journeyLoading && <p className="journey-state">LOADING JOURNEY RECORDS...</p>}
                {!journeyLoading && !journeyError && filteredJourneys.length === 0 && (
                  <p className="journey-state">
                    {journeys.length ? 'NO JOURNEYS MATCH THESE FILTERS.' : 'NO RECORDED JOURNEYS FOUND.'}
                  </p>
                )}

                <div className="journey-list">
                  {filteredJourneys.map((journey) => {
                    const expanded = expandedJourneys.has(journey.id);
                    return (
                      <article
                        className={`journey-card${journey.tabScoped ? '' : ' journey-card-unscoped'}`}
                        key={journey.id}
                      >
                        <button
                          type="button"
                          className="journey-card-summary"
                          aria-expanded={expanded}
                          onClick={() => toggleJourneyExpanded(journey.id)}
                        >
                          <span className="journey-card-main">
                            <span className="journey-card-route">
                              {journey.visitEvents === 1 ? (
                                <span>{journey.startArticle}</span>
                              ) : (
                                <>
                                  <span>{journey.startArticle}</span>
                                  <i aria-hidden="true">→</i>
                                  <span>{journey.finalArticle}</span>
                                </>
                              )}
                            </span>
                            <span className="journey-card-meta">
                              <span>{journey.sessionName || journey.sessionId}</span>
                              <span>{journey.sessionDate || 'DATE UNKNOWN'}</span>
                              <span>{journey.visitEvents === 1
                                ? 'SINGLE VISIT'
                                : `${journey.articleCount} ${journey.articleCount === 1 ? 'ARTICLE' : 'ARTICLES'}`}</span>
                              <span>{journey.activeSeconds > 0
                                ? formatDuration(journey.activeSeconds)
                                : 'NO TIME RECORDED'}</span>
                            </span>
                          </span>
                          <span className={`journey-scope-tag${journey.tabScoped ? '' : ' is-unscoped'}`}>
                            {journey.tabScoped ? `TAB ${journey.tabId}` : 'UNSCOPED VISIT'}
                          </span>
                          <span className="journey-expand-label">{expanded ? 'COLLAPSE −' : 'EXPAND +'}</span>
                        </button>

                        {expanded && (
                          <ol className="journey-path">
                            {journey.visits.map((visit, index) => (
                              <li className="journey-path-item" key={visit.visitId}>
                                {index > 0 && (
                                  <div
                                    className={`journey-transition${visit.transitionType === 'confirmed_click'
                                      ? ' transition-confirmed'
                                      : ' transition-inferred'}`}
                                  >
                                    <span className="journey-transition-line" />
                                    <span>
                                      {visit.transitionType === 'confirmed_click'
                                        ? 'CONFIRMED WIKIPEDIA LINK'
                                        : 'INFERRED SAME-TAB SEQUENCE'}
                                    </span>
                                  </div>
                                )}
                                <button
                                  type="button"
                                  className="journey-visit"
                                  onClick={() => selectJourneyArticle(visit)}
                                  aria-label={`Select ${visit.title} in article inspector`}
                                >
                                  <span className="journey-visit-index">
                                    {String(index + 1).padStart(2, '0')}
                                  </span>
                                  <span className="journey-visit-detail">
                                    <strong>{visit.title}</strong>
                                    <small>{formatDateTime(visit.visitedAt)}</small>
                                  </span>
                                  <span className="journey-visit-status">
                                    {String(visit.readingStatus || 'unknown').replaceAll('_', ' ')}
                                  </span>
                                  <span className="journey-visit-open">INSPECT</span>
                                </button>
                              </li>
                            ))}
                          </ol>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            )}
            <div className="graph-tools">
              <button type="button" onClick={() => zoomGraph(1.2)} title="Zoom in" aria-label="Zoom in">
                <svg viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
                  <path d="M7 2h2v5h5v2H9v5H7V9H2V7h5z" />
                </svg>
              </button>
              <button type="button" onClick={() => zoomGraph(0.8)} title="Zoom out" aria-label="Zoom out">
                <svg viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
                  <path d="M2 7h12v2H2z" />
                </svg>
              </button>
              <button type="button" onClick={fitGraph} title="Fit graph" aria-label="Fit graph">
                <svg viewBox="0 0 16 16" aria-hidden="true" shapeRendering="crispEdges">
                  <path d="M2 2h5v2H4v3H2zm7 0h5v5h-2V4H9zM2 9h2v3h3v2H2zm10 0h2v5H9v-2h3z" />
                </svg>
              </button>
            </div>
          </div>

          <aside className="inspector">
            <div className="inspector-heading">
              <span>ARTICLE INSPECTOR</span>
              {selectedNode && <span className="node-id">#{selectedNode.backendId}</span>}
            </div>
            {selectedNode ? (
              <div className="node-details">
                <ArticleThumbnail key={selectedNode.backendId} article={inspectorArticle} />
                <p className="inspector-kicker">WIKIPEDIA ARTICLE</p>
                <h2>{selectedNode.label}</h2>
                {selectedNode.url && (
                  <a
                    className="open-link"
                    href={selectedNode.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open Wikipedia
                  </a>
                )}
                <section className="inspector-section">
                  <h3>ARTICLE DETAILS</h3>
                  <p className="article-description">
                    {selectedPreviewData?.extract
                      || selectedNode.description
                      || selectedNode.extract
                      || selectedNode.summary
                      || selectedNode.excerpt
                      || (selectedPreview?.loading
                        ? 'Loading the Wikipedia introduction...'
                        : selectedPreview?.error || 'No introductory extract is available.')}
                  </p>
                  <dl>
                    <div><dt>Article ID</dt><dd>{selectedNode.backendId}</dd></div>
                    <div>
                      <dt>Wikipedia page ID</dt>
                      <dd>{selectedPreviewData?.pageId ?? 'Not available'}</dd>
                    </div>
                  </dl>
                  <div className="inspector-category-block">
                    <span>CATEGORIES / SUBJECTS</span>
                    {inspectorCategories.length ? (
                      <div className="inspector-category-list">
                        {inspectorCategories.map((category) => (
                          <span className="inspector-category" key={category}>{category}</span>
                        ))}
                      </div>
                    ) : (
                      <p>
                        {selectedPreview?.loading
                          ? 'Loading categories...'
                          : 'No category metadata available.'}
                      </p>
                    )}
                  </div>
                </section>
                <section className="inspector-section">
                  <h3>READING ACTIVITY</h3>
                  <dl>
                    <div>
                      <dt>Reading status</dt>
                      <dd>{getPreviewStatusLabel(selectedNode.readingStatus)}</dd>
                    </div>
                    <div><dt>First visited</dt><dd>{formatDateTime(selectedNode.firstVisited)}</dd></div>
                    <div><dt>Last visited</dt><dd>{formatDateTime(selectedNode.lastVisited)}</dd></div>
                    <div><dt>Total visits</dt><dd>{Number(selectedNode.visitCount || 0).toLocaleString()}</dd></div>
                    <div>
                      <dt>Recorded time</dt>
                      <dd>{formatDuration(selectedNode.recordedSeconds || 0)}</dd>
                    </div>
                    <div><dt>Incoming links</dt><dd>{selectedIncomingCount}</dd></div>
                    <div><dt>Outgoing links</dt><dd>{selectedOutgoingCount}</dd></div>
                  </dl>
                  <div className="status-actions">
                    <button type="button" onClick={() => setStatus('completed')}>Completed</button>
                    <button type="button" onClick={() => setStatus('currently_reading')}>Reading</button>
                    <button type="button" onClick={() => setStatus('unfinished')}>Unfinished</button>
                    <button type="button" onClick={() => setStatus('saved_for_later')}>Save</button>
                  </div>
                </section>
                <section className="inspector-section">
                  <h3>CONNECTED ARTICLES</h3>
                  {selectedConnections.length ? (
                    <ul className="connection-list">
                      {selectedConnections.map(({ edge, article, direction }) => (
                        <li key={edge.id}>
                          <button
                            type="button"
                            className="connection-article"
                            aria-label={`Select connected article ${article.label}`}
                            onClick={() => selectConnectedArticle(article.id)}
                          >
                            <strong>{article.label}</strong>
                            <span className="connection-metadata">
                              <span className={`connection-direction direction-${direction}`}>
                                {direction}
                              </span>
                              <span>{formatRelationshipType(edge.relationshipType)}</span>
                              <span>Visits {Number(article.visitCount || 0).toLocaleString()}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="inspector-empty-section">No connected articles in this graph view.</p>
                  )}
                </section>
              </div>
            ) : (
              <div className="empty-inspector">
                <span className="empty-inspector-mark" aria-hidden="true">[ ]</span>
                <p>Select a graph node to inspect its article details.</p>
              </div>
            )}
          </aside>
        </section>
      </div>

      <footer className="statusbar">
        <div><span>ARTICLES</span><strong>{graph.stats.articles || 0}</strong></div>
        <div><span>CONNECTIONS</span><strong>{graph.stats.connections || 0}</strong></div>
        <div><span>VISITS</span><strong>{graph.stats.visits || 0}</strong></div>
        <div><span>EST. READING TIME</span><strong>{formatDuration(graph.stats.estimatedReadingSeconds)}</strong></div>
        <div className="version-label"><span>WIKIMIND</span><strong>V1.0.0</strong></div>
      </footer>
    </main>
  );
}

export default App;
