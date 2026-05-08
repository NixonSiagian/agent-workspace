interface Node {
  x: number;
  y: number;
  g: number;
  h: number;
  f: number;
  parent: Node | null;
}

function heuristic(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function findPath(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  gridWidth = 40,
  gridHeight = 25
): Array<{ x: number; y: number }> {
  const start: Node = { x: Math.floor(startX), y: Math.floor(startY), g: 0, h: 0, f: 0, parent: null };
  const end = { x: Math.floor(endX), y: Math.floor(endY) };
  start.h = heuristic(start, end);
  start.f = start.h;

  const open: Node[] = [start];
  const closed = new Set<string>();
  const key = (n: { x: number; y: number }) => `${n.x},${n.y}`;

  const dirs = [
    { x: 0, y: -1 }, { x: 0, y: 1 },
    { x: -1, y: 0 }, { x: 1, y: 0 },
    { x: -1, y: -1 }, { x: 1, y: -1 },
    { x: -1, y: 1 }, { x: 1, y: 1 },
  ];

  let iterations = 0;
  while (open.length > 0 && iterations < 500) {
    iterations++;
    open.sort((a, b) => a.f - b.f);
    const current = open.shift()!;

    if (current.x === end.x && current.y === end.y) {
      const path: Array<{ x: number; y: number }> = [];
      let node: Node | null = current;
      while (node) {
        path.unshift({ x: node.x, y: node.y });
        node = node.parent;
      }
      return path;
    }

    closed.add(key(current));

    for (const dir of dirs) {
      const nx = current.x + dir.x;
      const ny = current.y + dir.y;
      if (nx < 0 || ny < 0 || nx >= gridWidth || ny >= gridHeight) continue;
      if (closed.has(`${nx},${ny}`)) continue;

      const g = current.g + (dir.x !== 0 && dir.y !== 0 ? 1.4 : 1);
      const h = heuristic({ x: nx, y: ny }, end);
      const f = g + h;

      const existing = open.find(n => n.x === nx && n.y === ny);
      if (existing) {
        if (g < existing.g) {
          existing.g = g;
          existing.f = f;
          existing.parent = current;
        }
      } else {
        open.push({ x: nx, y: ny, g, h, f, parent: current });
      }
    }
  }

  // No path found — return direct line
  return [{ x: Math.floor(endX), y: Math.floor(endY) }];
}
