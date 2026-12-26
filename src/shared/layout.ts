// Where the page and its DevTools sit. The main process places the real views
// with this; the window uses it to draw the frame around them.
import type { Rect, ViewportWidth } from "./types.ts";

const WIDTHS: Record<ViewportWidth, number> = { mobile: 390, tablet: 768, desktop: Infinity };
const FRAME_GAP = 20;
const DEVTOOLS_SHARE = 0.45;

/** Splits the stage between the page and its DevTools. */
export function placeViews(stage: Rect, viewport: ViewportWidth, withDevTools: boolean): { page: Rect; devTools: Rect | null } {
  const toolsHeight = withDevTools ? Math.round(stage.height * DEVTOOLS_SHARE) : 0;
  const height = stage.height - toolsHeight;
  const devTools = withDevTools
    ? { x: stage.x, y: stage.y + height + 1, width: stage.width, height: toolsHeight - 1 }
    : null;
  if (viewport === "desktop") return { page: { ...stage, height }, devTools };
  const width = Math.min(WIDTHS[viewport], stage.width);
  return {
    page: {
      x: stage.x + Math.round((stage.width - width) / 2),
      y: stage.y + FRAME_GAP,
      width,
      height: Math.max(0, height - FRAME_GAP * 2),
    },
    devTools,
  };
}
