// Opens a PDF fetched via axios (so the request carries the JWT, unlike a
// plain window.open on the raw API URL) in a new tab.
export async function openPdfBlob(fetchBlob: () => Promise<Blob>): Promise<void> {
  const blob = await fetchBlob();
  const url = URL.createObjectURL(blob);
  if ("__MINIMALPOS_DESKTOP__" in window) {
    // The desktop window has no tabs: it saves a download and opens it in the
    // PC's PDF viewer (see handle_download in desktop/src/main.rs).
    const link = document.createElement("a");
    link.href = url;
    link.download = "MinimalPOS.pdf";
    link.click();
  } else {
    window.open(url, "_blank");
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
