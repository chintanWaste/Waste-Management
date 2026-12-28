/**
 * Helpers for Google Drive files referenced from the Sheet.
 *
 * Every file column stores a bare Drive FILE ID (e.g. "1AbC...xyz"), so that
 * preview, thumbnail and download links can all be built from the same value.
 * A column ending in _File_Ids holds several ids separated by "|".
 */

const ID_FROM_URL = /[-\w]{25,}/;

/** Accepts an id or any Drive URL and returns the bare file id. */
export function toFileId(value) {
  if (!value) return "";
  const str = String(value).trim();
  const match = str.match(ID_FROM_URL);
  return match ? match[0] : "";
}

/** Split a _File_Ids cell into an array of ids. */
export function toFileIds(value) {
  if (!value) return [];
  return String(value)
    .split(/[|,\n]/)
    .map(toFileId)
    .filter(Boolean);
}

/** Direct image URL, usable as an <img src>. */
export const imageUrl = (value, width = 800) => {
  const id = toFileId(value);
  return id ? `https://drive.google.com/thumbnail?id=${id}&sz=w${width}` : "";
};

/**
 * The same image from Google's own content host.
 *
 * Drive serves the thumbnail above from a page that sometimes answers an
 * <img> with its sign-in HTML instead of the picture; this host answers with
 * the bytes. Both need the file to be viewable by anyone with the link, so
 * this is a second attempt, not a way round the sharing.
 */
export const imageUrlAlt = (value, width = 800) => {
  const id = toFileId(value);
  return id ? `https://lh3.googleusercontent.com/d/${id}=w${width}` : "";
};

/** Opens the file in Drive itself (for the Super Admin). */
export const viewUrl = (value) => {
  const id = toFileId(value);
  return id ? `https://drive.google.com/file/d/${id}/view` : "";
};

