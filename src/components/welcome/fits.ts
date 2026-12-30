/** Room for the chat itself, beside the model. */
const ROOM = 2_000_000_000;

interface Sized {
  bytes?: number;
}

/** Does it fit on the graphics card? Null when one of the two sizes is not known. */
export function fits(model: Sized, graphics: number): boolean | null {
  return graphics && model.bytes ? model.bytes + ROOM <= graphics : null;
}

/** The largest model that fits, or the smallest when none does. */
export function bestModel<T extends Sized>(models: T[], graphics: number): T | undefined {
  const bySize = [...models].sort((a, b) => (b.bytes ?? 0) - (a.bytes ?? 0));
  if (!graphics || !models.some((m) => m.bytes)) return models[0];
  return bySize.find((m) => fits(m, graphics)) ?? bySize[bySize.length - 1];
}
