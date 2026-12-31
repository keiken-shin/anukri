/**
 * Where `words` stand in `root`, however they are broken into lines and parts:
 * spaces do not count, and neither do the signs of a Markdown heading.
 */
export function findWords(root: Node, words: string): Range | null {
  const wanted = words.replace(/^#+ /gm, '').replace(/\s+/g, '');
  if (!wanted) return null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let all = '';
  const from: number[] = [];
  const nodes: Text[] = [];
  while (walk.nextNode()) {
    const node = walk.currentNode as Text;
    from.push(all.length);
    nodes.push(node);
    all += node.data.replace(/\s+/g, '');
  }
  const at = all.indexOf(wanted);
  if (at < 0) return null;
  /** The place of the n-th letter that is no space. */
  const place = (n: number): [Text, number] => {
    let i = from.length - 1;
    while (from[i] > n) i--;
    let left = n - from[i];
    const { data } = nodes[i];
    for (let k = 0; k < data.length; k++) if (!/\s/.test(data[k]) && left-- === 0) return [nodes[i], k];
    return [nodes[i], data.length];
  };
  const range = document.createRange();
  range.setStart(...place(at));
  const [node, k] = place(at + wanted.length - 1);
  range.setEnd(node, k + 1);
  return range;
}
