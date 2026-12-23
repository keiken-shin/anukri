export interface Box {
  id: string;
  /** Top left, in the graph's own measure. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** The heavier one keeps its words when two are in each other's way. */
  weight: number;
}

/**
 * Which names there is room for, when every name is drawn `grow` times its
 * size around its middle. The way a map does it: the big places first, and a
 * small one gets its name when you come closer (T8.15).
 */
export function namesThatFit(boxes: Box[], grow: number): Set<string> {
  const kept: { l: number; r: number; t: number; b: number }[] = [];
  const names = new Set<string>();
  for (const x of [...boxes].sort((a, b) => b.weight - a.weight || a.id.localeCompare(b.id))) {
    const [cx, cy] = [x.x + x.width / 2, x.y + x.height / 2];
    const [w, h] = [(x.width * grow) / 2, (x.height * grow) / 2];
    const box = { l: cx - w, r: cx + w, t: cy - h, b: cy + h };
    if (kept.some((k) => box.l < k.r && k.l < box.r && box.t < k.b && k.t < box.b)) continue;
    kept.push(box);
    names.add(x.id);
  }
  return names;
}
