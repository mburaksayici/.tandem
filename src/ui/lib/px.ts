/** Screen pixels (a DOMRect, a mouse event, the window) in the page's own, for CSS: they differ when Settings makes everything larger or smaller.
 *  Engines without currentCSSZoom (older WebKit) already report rects in the page's pixels. */
export const px = (screen: number) => screen / ((document.documentElement as { currentCSSZoom?: number }).currentCSSZoom ?? 1);
