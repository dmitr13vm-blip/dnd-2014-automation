const ROUNDING_TOLERANCE = 1e-6;

export function toSceneDistance(grid, feet) {
  const units = grid.units?.trim().toLowerCase().replace(/\.$/, "");
  if (["m", "meter", "meters", "metre", "metres", "м", "метр", "метров"].includes(units)) {
    return feet * 0.3;
  }
  return feet;
}

function uniqueBaseCells(token, position) {
  const cells = new Map();
  for (const { i, j } of token.getOccupiedGridSpaceOffsets(position)) {
    cells.set(`${i},${j}`, { i, j });
  }
  return cells.size ? [...cells.values()] : [token.parent.grid.getOffset(token.getCenterPoint(position))];
}

function basePoints(token, position) {
  const grid = token.parent.grid;
  return uniqueBaseCells(token, position).map(cell => ({ ...grid.getCenterPoint(cell), elevation: position?.elevation ?? token.elevation }));
}

function tokenRect(token, position) {
  return { x: position?.x ?? token.x, y: position?.y ?? token.y, ...token.getSize(position) };
}

function nearestAxis(aStart, aLength, bStart, bLength) {
  const aEnd = aStart + aLength;
  const bEnd = bStart + bLength;
  if (aEnd < bStart) return [aEnd, bStart];
  if (bEnd < aStart) return [aStart, bEnd];
  const shared = Math.max(aStart, bStart);
  return [shared, shared];
}

function gridlessDistance(grid, source, target, from, to) {
  const a = tokenRect(source, from);
  const b = tokenRect(target, to);
  const [ax, bx] = nearestAxis(a.x, a.width, b.x, b.width);
  const [ay, by] = nearestAxis(a.y, a.height, b.y, b.height);
  return grid.measurePath([
    { x: ax, y: ay, elevation: from?.elevation ?? source.elevation },
    { x: bx, y: by, elevation: to?.elevation ?? target.elevation }
  ]).distance;
}

export function measureDistance(source, target, { from, to }={}) {
  const grid = source.parent.grid;
  if (grid.isGridless) return gridlessDistance(grid, source, target, from, to);
  const a = basePoints(source, from);
  const b = basePoints(target, to);
  return Math.min(...a.flatMap(start => b.map(end => grid.measurePath([start, end]).distance)));
}

export function measureWithin(source, target, radiusFeet) {
  const grid = source.parent.grid;
  const max = toSceneDistance(grid, radiusFeet) + ROUNDING_TOLERANCE;
  if (grid.isGridless) return gridlessDistance(grid, source, target) <= max;

  const sources = basePoints(source);
  const targets = basePoints(target);
  return sources.some(a => targets.some(b => grid.measurePath([a, b]).distance <= max));
}

// The drawing is the horizontal slice through the source's base elevation.
export function auraFootprint(token, radiusFeet) {
  const grid = token.parent.grid;
  const distance = toSceneDistance(grid, radiusFeet);
  const padding = (distance / grid.distance) * grid.size;
  const base = tokenRect(token);
  const bounds = {
    x: base.x - padding,
    y: base.y - padding,
    width: base.width + padding * 2,
    height: base.height + padding * 2
  };
  if (grid.isGridless) return { bounds, cornerRadius: padding };

  const sources = basePoints(token);
  const [rowStart, colStart, rowEnd, colEnd] = grid.getOffsetRange(bounds);
  const polygons = [];
  for (let i = rowStart; i < rowEnd; i++) {
    for (let j = colStart; j < colEnd; j++) {
      const cell = { i, j };
      const target = { ...grid.getCenterPoint(cell), elevation: token.elevation };
      if (sources.some(point => grid.measurePath([point, target]).distance <= distance + ROUNDING_TOLERANCE)) {
        polygons.push(grid.getVertices(cell));
      }
    }
  }
  return { polygons };
}
