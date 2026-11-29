// True when this app runs framed inside another page (e.g. the Workbench
// sidebar embed). A cross-origin `window.top` is treated as embedded too, so a
// framed app always hides its own header.
export function isEmbedded(): boolean {
  try {
    return window.top !== window;
  } catch {
    return true;
  }
}
