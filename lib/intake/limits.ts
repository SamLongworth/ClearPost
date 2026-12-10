// What Clearpost accepts as an invoice file. The same limits apply to uploads and to forwarded email.

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // matches the storage bucket limit
export const MIN_IMAGE_BYTES = 10 * 1024; // smaller images are signatures and logos
export const MIN_IMAGE_SIDE_PX = 300; // an image whose longest side is shorter is a logo, not a document
export const MAX_PDF_PAGES = 15;
export const MAX_FILES_PER_BATCH = 10;

export const ACCEPTED_MIME = ["application/pdf", "image/png", "image/jpeg"] as const;
export type AcceptedMime = (typeof ACCEPTED_MIME)[number];

export const LIMITS_TEXT = "PDF, PNG or JPEG, up to 10 MB each. PDFs can have up to 15 pages.";
