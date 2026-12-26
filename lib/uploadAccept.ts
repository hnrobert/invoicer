/**
 * Which files the uploader takes — the one list both dropzones (the Files
 * tab and the Items tab's "add from files") filter by.
 */
export const UPLOAD_ACCEPT_RE =
  /\.(pdf|jpe?g|png|webp|bmp|gif|tiff?|xml|ofd)$/i;

/** The same as an `<input accept="…">` value. */
export const UPLOAD_ACCEPT =
  ".pdf,.jpg,.jpeg,.png,.webp,.bmp,.gif,.tif,.tiff,.xml,.ofd";

/** Keep the files the uploader can use, in the order given. */
export function pickUploads(
  files: FileList | File[] | null | undefined,
): File[] {
  if (!files) return [];
  return Array.from(files).filter((f) => UPLOAD_ACCEPT_RE.test(f.name));
}
