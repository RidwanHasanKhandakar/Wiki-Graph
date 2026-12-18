import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import './theme-preview.css';

const themes = [
  {
    id: 'A',
    name: 'Obsidian-inspired',
    note: 'Quiet charcoal, luminous connections, and the graph in command.',
    traits: ['Graph-first', 'Purple + cyan', 'Minimal chrome'],
  },
  {
    id: 'B',
    name: 'Retro computing',
    note: 'A dark workstation with phosphor green, crisp borders, and terminal cues.',
    traits: ['Phosphor green', 'Monospace', 'Workstation panels'],
  },
  {
    id: 'C',
    name: 'Modern research lab',
    note: 'A refined research surface with soft depth and carefully spaced detail.',
    traits: ['Midnight blue', 'Soft depth', 'Editorial cards'],
  },
  {
    id: 'D',
    name: 'Hybrid',
    note: 'An Obsidian-like graph with retro instrumentation and modern panels.',
    traits: ['Purple + cyan', 'Instrument details', 'Balanced chrome'],
  },
];

const graphNodes = [
  { id: 'knowledge', label: 'Knowledge', x: 320, y: 143, r: 22, kind: 'core' },
  { id: 'philosophy', label: 'Philosophy', x: 169, y: 94, r: 15 },
  { id: 'epistemology', label: 'Epistemology', x: 253, y: 62, r: 12 },
  { id: 'rationalism', label: 'Rationalism', x: 427, y: 84, r: 15 },
  { id: 'empiricism', label: 'Empiricism', x: 487, y: 168, r: 13 },
  { id: 'logic', label: 'Logic', x: 371, y: 229, r: 13 },
  { id: 'language', label: 'Language', x: 205, y: 225, r: 12 },
  { id: 'metaphysics', label: 'Metaphysics', x: 91, y: 164, r: 11 },
];

const graphEdges = [
  ['philosophy', 'epistemology'],
  ['epistemology', 'knowledge'],
  ['knowledge', 'rationalism'],
  ['knowledge', 'empiricism'],
  ['knowledge', 'logic'],
  ['knowledge', 'language'],
  ['philosophy', 'metaphysics'],
];

function GraphSketch({ themeId }) {
  const nodeById = Object.fromEntries(graphNodes.map((node) => [node.id, node]));

  return (
    <svg
      className="theme-graph-sketch"
      viewBox="0 0 580 280"
      role="img"
      aria-label="Sample knowledge graph with eight connected articles"
    >
      {graphEdges.map(([source, target]) => {
        const from = nodeById[source];
        const to = nodeById[target];
        return (
          <line
            key={`${source}-${target}`}
            className={`sample-edge edge-${themeId}`}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
          />
        );
      })}
      {graphNodes.map((node) => (
        <g key={node.id} className={`sample-node ${node.kind || ''}`}>
          {themeId === 'B' ? (
            <rect
              x={node.x - node.r}
              y={node.y - node.r}
              width={node.r * 2}
              height={node.r * 2}
            />
          ) : (
            <circle cx={node.x} cy={node.y} r={node.r} />
          )}
          <text x={node.x} y={node.y + node.r + 15} textAnchor="middle">
            {node.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

function ThemeMock({ theme }) {
  return (
    <section className={`concept-window concept-${theme.id.toLowerCase()}`}>
      <header className="concept-titlebar">
        <span className="concept-mark">W</span>
        <span className="concept-title">WIKIMIND <i>/</i> PERSONAL GRAPH</span>
        <span className="window-lights" aria-hidden="true"><b /><b /><b /></span>
      </header>

      <div className="concept-toolbar">
        <span className="concept-location">LIBRARY <b>/</b> KNOWLEDGE GRAPH</span>
        <span className="concept-live"><i /> LOCAL / LIVE</span>
      </div>

      <div className="concept-body">
        <nav className="concept-rail" aria-label="Preview navigation">
          <span className="rail-active">G</span>
          <span>S</span>
          <span>R</span>
          <span>A</span>
        </nav>

        <div className="concept-canvas">
          <div className="canvas-heading">
            <div>
              <span className="canvas-kicker">01 / EXPLORATION MAP</span>
              <strong>Ideas, connected.</strong>
            </div>
            <span className="canvas-count">08 NODES / 07 LINKS</span>
          </div>
          <GraphSketch themeId={theme.id} />
          <div className="canvas-hint"><span>DRAG TO EXPLORE</span><span>SCROLL TO ZOOM</span></div>
        </div>

        <aside className="concept-inspector">
          <div className="inspector-cap"><span>ARTICLE / 0042</span><b>...</b></div>
          <span className="inspector-label">SELECTED ARTICLE</span>
          <h3>Epistemology</h3>
          <p className="inspector-description">
            The branch of philosophy concerned with knowledge and justified belief.
          </p>
          <div className="inspector-rule" />
          <div className="inspector-pair"><span>VISITS</span><b>06</b></div>
          <div className="inspector-pair"><span>READ TIME</span><b>18 MIN</b></div>
          <div className="inspector-pair"><span>STATUS</span><b className="status-reading">READING</b></div>
          <div className="inspector-topic">PHILOSOPHY <i>&gt;</i></div>
        </aside>
      </div>

      <footer className="concept-statusbar">
        <span>* PRIVATE / STORED LOCALLY</span>
        <span>ARTICLES <b>128</b></span>
        <span>CONNECTIONS <b>214</b></span>
        <span>SYNC <b>READY</b></span>
      </footer>
    </section>
  );
}

function ThemeCard({ theme, onFocus }) {
  return (
    <article className={`theme-card theme-card-${theme.id.toLowerCase()}`}>
      <div className="theme-card-copy">
        <div>
          <span className="theme-letter">THEME {theme.id}</span>
          <h2>{theme.name}</h2>
          <p>{theme.note}</p>
        </div>
        <button type="button" onClick={() => onFocus(theme.id)}>Focus &gt;</button>
      </div>
      <div className="theme-traits">
        {theme.traits.map((trait) => <span key={trait}>{trait}</span>)}
      </div>
      <ThemeMock theme={theme} />
    </article>
  );
}

function ThemePreview() {
  const [focusedTheme, setFocusedTheme] = useState(null);
  const visibleThemes = focusedTheme
    ? themes.filter((theme) => theme.id === focusedTheme)
    : themes;

  return (
    <main className="theme-lab">
      <header className="lab-header">
        <a className="lab-brand" href="/" aria-label="Return to WikiMind dashboard">
          <span>WM</span>
          <span>WIKIMIND <small>DESIGN LAB</small></span>
        </a>
        <span className="lab-local">CONCEPT PREVIEWS / SAMPLE DATA</span>
      </header>

      <section className="lab-intro">
        <div>
          <p className="lab-eyebrow">VISUAL EXPLORATION / 01-04</p>
          <h1>Choose a visual direction.</h1>
          <p className="lab-description">
            Four treatments of the same graph workspace. Compare the mood, contrast,
            and interface character before choosing a direction.
          </p>
        </div>
        <button
          className="compare-button"
          type="button"
          onClick={() => setFocusedTheme(null)}
          aria-pressed={!focusedTheme}
        >
          {focusedTheme ? 'Compare all themes' : 'Showing all four'}
        </button>
      </section>

      {focusedTheme && (
        <nav className="theme-tabs" aria-label="Choose a theme preview">
          {themes.map((theme) => (
            <button
              key={theme.id}
              type="button"
              className={focusedTheme === theme.id ? 'active' : ''}
              onClick={() => setFocusedTheme(theme.id)}
            >
              <span>{theme.id}</span>{theme.name}
            </button>
          ))}
        </nav>
      )}

      <section className={`theme-grid ${focusedTheme ? 'is-focused' : ''}`}>
        {visibleThemes.map((theme) => (
          <ThemeCard key={theme.id} theme={theme} onFocus={setFocusedTheme} />
        ))}
      </section>

      <footer className="lab-footer">
        <span>PREVIEW ONLY / NO PRODUCTION THEME CHANGES</span>
        <a href="/">Return to current WikiMind</a>
      </footer>
    </main>
  );
}

createRoot(document.getElementById('theme-preview-root')).render(<ThemePreview />);
