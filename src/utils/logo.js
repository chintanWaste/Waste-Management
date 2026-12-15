/**
 * The Chintan logo for jsPDF, as a data URL.
 *
 * The logo ships with the app rather than being pulled from the website.
 * chintan-india.org serves its uploads without an Access-Control-Allow-Origin
 * header, so the browser blocks a cross-origin fetch of it and jsPDF is left
 * with nothing to draw — which is why the exports and certificates came out
 * with no logo on them. A bundled asset is same-origin, so it always loads,
 * and it works offline as well.
 *
 * A URL in VITE_LOGO_URL is still honoured, for a different logo or a newer
 * one: it is tried first and the bundled file is the fallback when it cannot
 * be read.
 */

import logoAsset from "../assets/chintan-logo.jpg";

/** Cached per URL — one export can draw the logo on several documents. */
const cache = new Map();

async function fetchDataUrl(url) {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    if (!blob.size) return null;
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function loadLogo(url) {
  const key = url || logoAsset;
  if (cache.has(key)) return cache.get(key);

  const pending = (async () =>
    (await fetchDataUrl(key)) ||
    (key === logoAsset ? null : await fetchDataUrl(logoAsset)))();

  cache.set(key, pending);
  return pending;
}

/** jsPDF wants the format named; a data URL carries its own MIME type. */
export function logoFormat(dataUrl) {
  const mime = /^data:image\/([a-z+]+);/i.exec(String(dataUrl || ""))?.[1] || "";
  if (mime === "png") return "PNG";
  if (mime === "webp") return "WEBP";
  return "JPEG";
}

/**
 * Draw the logo into a box, keeping its proportions.
 *
 * The mark is a wide wordmark, not a square, so fitting it to a square box
 * stretches it out of shape. This scales it to whichever of the two limits it
 * reaches first and returns the width actually used, so the caller knows where
 * the text beside it can start.
 */
export function drawLogo(doc, dataUrl, { x, y, maxWidth, maxHeight }) {
  if (!dataUrl) return 0;
  try {
    const props = doc.getImageProperties(dataUrl);
    const scale = Math.min(maxWidth / props.width, maxHeight / props.height);
    const width = props.width * scale;
    const height = props.height * scale;
    // Centred vertically in the box, so a short wide logo still looks placed.
    doc.addImage(dataUrl, logoFormat(dataUrl), x, y + (maxHeight - height) / 2, width, height);
    return width;
  } catch {
    return 0; // an unreadable image must never stop the document
  }
}
