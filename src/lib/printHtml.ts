/** Opens a new print-friendly popup window with safe DOM document writing. Returns false if popup blocked. */
export function openPrintHtml(html: string, windowFeatures = "width=980,height=900"): boolean {
  if (typeof window === "undefined") return false;
  const win = window.open("", "_blank", windowFeatures);
  if (!win) return false;
  try {
    win.opener = null;
  } catch {
    /* ignore */
  }
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  window.setTimeout(() => {
    try {
      win.print();
    } catch {
      /* user can print manually */
    }
  }, 250);
  return true;
}
