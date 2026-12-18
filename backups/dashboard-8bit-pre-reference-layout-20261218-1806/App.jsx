import React, { useCallback, useEffect, useRef, useState } from 'react';
import cytoscape from 'cytoscape';

const API_URL = 'http://127.0.0.1:8000';

const statusColors = {
  completed: '#9B72CF',
  currently_reading: '#33CCFF',
  unfinished: '#6E7B85',
  saved_for_later: '#9B72CF',
  estimated_complete: '#9B72CF',
  estimated_unfinished: '#6E7B85',
  unknown: '#46545E',
};

function formatDuration(seconds) {
  if (!seconds) return '0m';
  if (seconds < 60) return `${Math.round(seconds)}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.round((seconds % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function App() {
  const [graph, setGraph] = useState({ nodes: [], edges: [], stats: {} });
  const [sessions, setSessions] = useState([]);
  const [sessionId, setSessionId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const cyContainer = useRef(null);
  const cyRef = useRef(null);
  const graphRequestRef = useRef(null);
  const graphSignatureRef = useRef('');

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
        if (clearSelection) setSelectedNode(null);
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
    if (!cyContainer.current) return undefined;

    cyRef.current = cytoscape({
      container: cyContainer.current,
      elements: [],
      style: [
        {
          selector: 'node',
          style: {
            shape: 'rectangle',
            'background-color': 'data(color)',
            'border-color': '#9B72CF',
            'border-width': 1,
            'border-opacity': 0.9,
            label: 'data(label)',
            color: '#D5E0E7',
            'font-family': 'monospace',
            'text-outline-color': '#080B0E',
            'text-outline-width': 2,
            'text-valign': 'bottom',
            'text-halign': 'center',
            'text-margin-y': 7,
            'font-size': 10,
            width: 'data(size)',
            height: 'data(size)',
          },
        },
        {
          selector: 'edge',
          style: {
            'line-color': '#59636D',
            'line-opacity': 0.72,
            width: 'data(width)',
            'target-arrow-color': '#33CCFF',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
          },
        },
        {
          selector: 'edge[relationshipType = "navigation_click"]',
          style: {
            'line-color': '#33CCFF',
            'line-opacity': 0.9,
            'target-arrow-color': '#33CCFF',
            'line-style': 'solid',
          },
        },
        {
          selector: 'edge[relationshipType = "navigation_sequence"]',
          style: {
            'line-color': '#9B72CF',
            'line-opacity': 0.8,
            'target-arrow-color': '#9B72CF',
            'line-style': 'dashed',
          },
        },
        {
          selector: 'edge[relationshipType = "navigation"]',
          style: {
            'line-color': '#66747E',
            'line-opacity': 0.65,
            'line-style': 'dotted',
          },
        },
        {
          selector: 'node:selected',
          style: {
            'border-color': '#33CCFF',
            'border-width': 2,
            'underlay-color': '#33CCFF',
            'underlay-opacity': 0.14,
            'underlay-padding': 3,
          },
        },
      ],
      layout: { name: 'cose', animate: true, animationDuration: 600 },
      wheelSensitivity: 0.25,
      minZoom: 0.2,
      maxZoom: 3,
    });

    cyRef.current.on('tap', 'node', (event) => {
      setSelectedNode(event.target.data());
    });

    cyRef.current.on('dbltap', 'node', (event) => {
      const url = event.target.data('url');
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
    });

    return () => {
      cyRef.current?.destroy();
    };
  }, []);

  useEffect(() => {
    if (!cyRef.current) return;

    const query = search.trim().toLowerCase();
    const filteredNodes = graph.nodes.filter((node) =>
      !query || node.label.toLowerCase().includes(query),
    );
    const allowedIds = new Set(filteredNodes.map((node) => String(node.id)));

    const elements = [
      ...filteredNodes.map((node) => {
        const size = Math.min(78, 30 + Math.sqrt(node.visitCount || 1) * 8);
        return {
          data: {
            ...node,
            id: `node-${node.id}`,
            backendId: node.id,
            color: statusColors[node.readingStatus] || statusColors.unknown,
            size,
          },
        };
      }),
      ...graph.edges
        .filter((edge) => allowedIds.has(String(edge.source)) && allowedIds.has(String(edge.target)))
        .map((edge) => ({
          data: {
            ...edge,
            id: `edge-${edge.id}`,
            backendId: edge.id,
            source: `node-${edge.source}`,
            target: `node-${edge.target}`,
            width: Math.min(2.6, 0.8 + Math.sqrt(edge.weight || 1) * 0.45),
          },
        })),
    ];

    cyRef.current.elements().remove();
    cyRef.current.add(elements);
    cyRef.current.layout({
      name: 'cose',
      animate: true,
      animationDuration: 650,
      idealEdgeLength: 95,
      nodeRepulsion: 9000,
      padding: 35,
    }).run();
  }, [graph, search]);

  const setStatus = async (status) => {
    if (!selectedNode) return;
    const response = await fetch(`${API_URL}/api/articles/${selectedNode.backendId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (response.ok) loadGraph();
  };

  const exportFile = (format) => {
    window.open(`${API_URL}/api/export/${format}`, '_blank', 'noopener,noreferrer');
  };

  const fitGraph = () => cyRef.current?.fit(undefined, 35);
  const zoomGraph = (factor) => {
    if (!cyRef.current) return;
    cyRef.current.zoom(cyRef.current.zoom() * factor);
  };

  return (
    <main className="app-shell">
      <aside className="rail">
        <button className="rail-mark" title="WikiMind" type="button">WM</button>
        <span className="rail-label">KNOWLEDGE</span>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p className="eyebrow">Personal knowledge graph</p>
            <h1>WikiMind</h1>
          </div>
          <div className="top-actions">
            <button type="button" onClick={() => exportFile('json')}>Export JSON</button>
            <button type="button" onClick={() => exportFile('csv')}>Export CSV</button>
          </div>
        </header>

        <div className="filter-row">
          <label className="search-box">
            <span>SEARCH</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Article title..."
            />
          </label>
          <label>
            <span>SESSION</span>
            <select value={sessionId} onChange={(event) => setSessionId(event.target.value)}>
              <option value="">All sessions</option>
              {sessions.map((session) => (
                <option key={session.id} value={session.id}>{session.name}</option>
              ))}
            </select>
          </label>
          <label>
            <span>STATUS</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="">Any status</option>
              <option value="completed">Completed</option>
              <option value="currently_reading">Currently reading</option>
              <option value="unfinished">Unfinished</option>
              <option value="saved_for_later">Saved for later</option>
              <option value="unknown">Unknown</option>
            </select>
          </label>
        </div>

        <section className="graph-workspace">
          <div className="graph-stage">
            {loading && <div className="stage-message">Loading graph...</div>}
            {!loading && graph.nodes.length === 0 && (
              <div className="stage-message">
                <strong>No Wikipedia activity yet</strong>
                <span>Install and open the Chrome extension, then visit Wikipedia.</span>
              </div>
            )}
            {error && <div className="stage-error">{error}</div>}
            <div ref={cyContainer} className="graph-canvas" />
            <div className="graph-tools">
              <button type="button" onClick={() => zoomGraph(1.2)} title="Zoom in">+</button>
              <button type="button" onClick={() => zoomGraph(0.8)} title="Zoom out">-</button>
              <button type="button" onClick={fitGraph} title="Fit graph">[]</button>
            </div>
          </div>

          <aside className="inspector">
            <div className="inspector-heading">
              <span>INSPECTOR</span>
              {selectedNode && <span className="node-id">#{selectedNode.backendId}</span>}
            </div>
            {selectedNode ? (
              <div className="node-details">
                <h2>{selectedNode.label}</h2>
                <dl>
                  <div><dt>Visits</dt><dd>{selectedNode.visitCount}</dd></div>
                  <div><dt>Reading time</dt><dd>{formatDuration(selectedNode.activeSeconds)}</dd></div>
                  <div><dt>Status</dt><dd>{selectedNode.readingStatus?.replaceAll('_', ' ')}</dd></div>
                </dl>
                <div className="status-actions">
                  <button type="button" onClick={() => setStatus('completed')}>Completed</button>
                  <button type="button" onClick={() => setStatus('currently_reading')}>Reading</button>
                  <button type="button" onClick={() => setStatus('unfinished')}>Unfinished</button>
                  <button type="button" onClick={() => setStatus('saved_for_later')}>Save</button>
                </div>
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
              </div>
            ) : (
              <p className="empty-inspector">Select a node to inspect the article.</p>
            )}
          </aside>
        </section>

        <footer className="statsbar">
          <div><span>ARTICLES</span><strong>{graph.stats.articles || 0}</strong></div>
          <div><span>CONNECTIONS</span><strong>{graph.stats.connections || 0}</strong></div>
          <div><span>VISITS</span><strong>{graph.stats.visits || 0}</strong></div>
          <div><span>READING TIME</span><strong>{formatDuration(graph.stats.estimatedReadingSeconds)}</strong></div>
        </footer>
      </section>
    </main>
  );
}

export default App;
