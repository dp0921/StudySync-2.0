import { parseDiagramCode, buildDiagramMarks, DIAGRAM_TEMPLATES } from './diagramCode';

describe('diagramCode DSL', () => {
  test('parses explicit node types and directed edges', () => {
    const input = `
      # Comment
      client Web App
      gateway API Gateway
      database MongoDB
      Web App -> API Gateway
      API Gateway -> MongoDB
    `;
    const parsed = parseDiagramCode(input);
    expect(parsed.nodes).toHaveLength(3);
    expect(parsed.nodes[0]).toEqual({ key: 'web app', label: 'Web App', type: 'client' });
    expect(parsed.nodes[2]).toEqual({ key: 'mongodb', label: 'MongoDB', type: 'database' });
    expect(parsed.edges).toEqual([
      { from: 'web app', to: 'api gateway' },
      { from: 'api gateway', to: 'mongodb' }
    ]);
  });

  test('infers node types when omitted and generates valid strokes', () => {
    const { marks, nodeCount, edgeCount } = buildDiagramMarks('Browser -> Redis -> Postgres');
    // Only single arrow per line splits cleanly; multi-node single edge test:
    const built = buildDiagramMarks('Browser -> Redis\nRedis -> Postgres');
    expect(built.nodeCount).toBe(3);
    expect(built.edgeCount).toBe(2);
    expect(built.marks.filter((m) => m.type === 'arrow')).toHaveLength(2);
    expect(built.marks.some((m) => m.type === 'card-client')).toBe(true);
    expect(built.marks.some((m) => m.type === 'card-cache')).toBe(true);
    expect(built.marks.some((m) => m.type === 'card-database')).toBe(true);
    expect(nodeCount).toBe(2);
    expect(edgeCount).toBe(1);
    expect(marks.length).toBeGreaterThan(0);
  });

  test('all built-in templates produce valid marks', () => {
    for (const tpl of DIAGRAM_TEMPLATES) {
      const result = buildDiagramMarks(tpl.code);
      expect(result.nodeCount).toBeGreaterThan(0);
      expect(result.marks.length).toBeGreaterThan(0);
    }
  });
});
