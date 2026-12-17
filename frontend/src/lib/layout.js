// Evaluate on demand so keyboard and pointer actions follow window resizing.
export function isDesktop() {
  return window.matchMedia('(min-width: 801px)').matches;
}
