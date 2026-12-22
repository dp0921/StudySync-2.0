/**
 * StudySync — diagramCode.js
 * Eraser-style Diagram-as-Code parser and layered layout generator.
 * Emits standard whiteboard stroke primitives (card-*, arrow) compatible with backend persistence.
 */

const TYPE_COLORS = {
  client: '#2866df',
  gateway: '#7a5af8',
  service: '#c14d93',
  cache: '#cf741a',
  database: '#1a8a5b'
};

const VALID_TYPES = new Set(Object.keys(TYPE_COLORS));

const CARD_W = 194;
const CARD_H = 66;
const COL_GAP = 64;
const ROW_GAP = 76;

export const DIAGRAM_TEMPLATES = [
  {
    id: 'architecture',
    label: 'Web Stack',
    code: [
      'client Web Client',
      'gateway API Gateway',
      'service Core Service',
      'cache Redis Cache',
      'database MongoDB',
      '',
      'Web Client -> API Gateway',
      'API Gateway -> Core Service',
      'Core Service -> Redis Cache',
      'Core Service -> MongoDB'
    ].join('\n')
  },
  {
    id: 'auth',
    label: 'Auth Flow',
    code: [
      'client Browser App',
      'gateway Auth Proxy',
      'service JWT Issuer',
      'cache Token Store',
      'database User DB',
      '',
      'Browser App -> Auth Proxy',
      'Auth Proxy -> JWT Issuer',
      'JWT Issuer -> Token Store',
      'JWT Issuer -> User DB'
    ].join('\n')
  },
  {
    id: 'study',
    label: 'Study Loop',
    code: [
      'client Lecture Notes',
      'service Key Concepts',
      'cache Flashcards',
      'database Mock Exam',
      '',
      'Lecture Notes -> Key Concepts',
      'Key Concepts -> Flashcards',
      'Key Concepts -> Mock Exam'
    ].join('\n')
  },
  {
    id: 'microservices',
    label: 'Microservices',
    code: [
      'client Mobile + Web',
      'gateway Edge Router',
      'service Users API',
      'service Realtime Sync',
      'cache Redis PubSub',
      'database Atlas Cluster',
      '',
      'Mobile + Web -> Edge Router',
      'Edge Router -> Users API',
      'Edge Router -> Realtime Sync',
      'Users API -> Atlas Cluster',
      'Realtime Sync -> Redis PubSub',
      'Realtime Sync -> Atlas Cluster'
    ].join('\n')
  }
];

function inferNodeType(label) {
  const low = label.toLowerCase();
  if (/(db|mongo|postgres|mysql|sql|database|atlas|storage)/.test(low)) return 'database';
  if (/(redis|cache|pubsub|queue|kafka|flashcard)/.test(low)) return 'cache';
  if (/(gateway|proxy|router|balancer|cdn|edge)/.test(low)) return 'gateway';
  if (/(client|web|browser|app|mobile|user|ui|note)/.test(low)) return 'client';
  return 'service';
}

/**
 * Parse Eraser-style diagram DSL into nodes and directed edges.
 */
export function parseDiagramCode(source = '') {
  const nodes = new Map();
  const edges = [];

  const ensureNode = (label, explicitType = null) => {
    const clean = label.trim().slice(0, 60);
    if (!clean) return null;
    const key = clean.toLowerCase();
    const existing = nodes.get(key);
    if (existing) {
      if (explicitType && VALID_TYPES.has(explicitType)) {
        existing.type = explicitType;
      }
      return existing;
    }
    const type = explicitType && VALID_TYPES.has(explicitType)
      ? explicitType
      : inferNodeType(clean);
    const node = { key, label: clean, type };
    nodes.set(key, node);
    return node;
  };

  const lines = String(source).split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || line.startsWith('//')) continue;

    // Edge syntax: A -> B (or -->, =>)
    const arrowMatch = line.match(/^(.+?)\s*(?:-->|->|=>)\s*(.+)$/);
    if (arrowMatch) {
      const from = ensureNode(arrowMatch[1]);
      const to = ensureNode(arrowMatch[2]);
      if (from && to && from.key !== to.key) {
        edges.push({ from: from.key, to: to.key });
      }
      continue;
    }

    // Node declaration: "<type> <Label>" or just "<Label>"
    const parts = line.split(/\s+/);
    const maybeType = parts[0]?.toLowerCase();
    if (parts.length >= 2 && VALID_TYPES.has(maybeType)) {
      ensureNode(parts.slice(1).join(' '), maybeType);
    } else {
      ensureNode(line);
    }
  }

  return {
    nodes: Array.from(nodes.values()),
    edges
  };
}

/**
 * Convert parsed nodes + edges into positioned card-* and arrow canvas marks.
 */
export function buildDiagramMarks(source) {
  const { nodes, edges } = parseDiagramCode(source);
  if (nodes.length === 0) {
    return { marks: [], nodeCount: 0, edgeCount: 0 };
  }

  const inDegree = new Map();
  const adj = new Map();
  for (const n of nodes) {
    inDegree.set(n.key, 0);
    adj.set(n.key, []);
  }
  for (const e of edges) {
    adj.get(e.from)?.push(e.to);
    inDegree.set(e.to, (inDegree.get(e.to) || 0) + 1);
  }

  // Assign topological levels via Kahn-style relaxation (cycle-safe)
  const level = new Map();
  const queue = [];
  for (const n of nodes) {
    if (inDegree.get(n.key) === 0) {
      level.set(n.key, 0);
      queue.push(n.key);
    }
  }
  if (queue.length === 0) {
    level.set(nodes[0].key, 0);
    queue.push(nodes[0].key);
  }

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const curLvl = level.get(cur) || 0;
    for (const next of adj.get(cur) || []) {
      const nextLvl = curLvl + 1;
      if ((level.get(next) ?? -1) < nextLvl && nextLvl < nodes.length + 2) {
        level.set(next, nextLvl);
        queue.push(next);
      }
    }
  }

  for (const n of nodes) {
    if (!level.has(n.key)) level.set(n.key, 0);
  }

  const rows = new Map();
  for (const n of nodes) {
    const lvl = level.get(n.key) || 0;
    if (!rows.has(lvl)) rows.set(lvl, []);
    rows.get(lvl).push(n);
  }

  const sortedLevels = Array.from(rows.keys()).sort((a, b) => a - b);
  let maxRowWidth = 0;
  for (const lvl of sortedLevels) {
    const count = rows.get(lvl).length;
    const width = count * CARD_W + Math.max(0, count - 1) * COL_GAP;
    maxRowWidth = Math.max(maxRowWidth, width);
  }

  const positions = new Map();
  sortedLevels.forEach((lvl, rowIndex) => {
    const rowNodes = rows.get(lvl);
    const rowWidth = rowNodes.length * CARD_W + Math.max(0, rowNodes.length - 1) * COL_GAP;
    const startX = (maxRowWidth - rowWidth) / 2;
    const y = rowIndex * (CARD_H + ROW_GAP);

    rowNodes.forEach((node, colIndex) => {
      const x = startX + colIndex * (CARD_W + COL_GAP);
      positions.set(node.key, { x, y, node });
    });
  });

  const marks = [];

  for (const { from, to } of edges) {
    const src = positions.get(from);
    const dst = positions.get(to);
    if (!src || !dst) continue;

    let x0 = src.x + CARD_W / 2;
    let y0 = src.y + CARD_H;
    let x1 = dst.x + CARD_W / 2;
    let y1 = dst.y - 4;

    if (dst.y === src.y) {
      // Same row: connect horizontally
      if (dst.x > src.x) {
        x0 = src.x + CARD_W;
        x1 = dst.x - 4;
      } else {
        x0 = src.x;
        x1 = dst.x + CARD_W + 4;
      }
      y0 = src.y + CARD_H / 2;
      y1 = dst.y + CARD_H / 2;
    } else if (dst.y < src.y) {
      y0 = src.y;
      y1 = dst.y + CARD_H + 4;
    }

    marks.push({
      type: 'arrow',
      x0,
      y0,
      x1,
      y1,
      size: 2,
      color: '#878787'
    });
  }

  for (const { x, y, node } of positions.values()) {
    const color = TYPE_COLORS[node.type] || TYPE_COLORS.service;
    marks.push({
      type: `card-${node.type}`,
      text: node.label,
      color,
      size: 2,
      x0: x,
      y0: y,
      x1: x + CARD_W,
      y1: y + CARD_H
    });
  }

  return {
    marks,
    nodeCount: nodes.length,
    edgeCount: edges.length
  };
}
