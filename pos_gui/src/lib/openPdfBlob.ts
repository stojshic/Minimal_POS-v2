// Opens a PDF fetched via axios (so the request carries the JWT, unlike a
// plain window.open on the raw API URL) in a new tab.
export async function openPdfBlob(fetchBlob: () => Promise<Blob>): Promise<void> {
  const blob = await fetchBlob();
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
