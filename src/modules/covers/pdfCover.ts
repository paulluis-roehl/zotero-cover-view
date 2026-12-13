// One shared bitmap supports previews up to 1024 CSS px at 2x density without
// tying cache entries or PDF extraction to a particular window or pane size.
const DEFAULT_COVER_EDGE = 2048;
const MAX_CANVAS_EDGE = 4096;
const MAX_CANVAS_PIXELS = 16_777_216;
const PDFJS_MODULE_URL = "resource://zotero/reader/pdf/build/pdf.mjs";
const PDFJS_WORKER_URL = "resource://zotero/reader/pdf/build/pdf.worker.mjs";
const PDFJS_WEB_URL = "resource://zotero/reader/pdf/web/";
const XHTML_NS = "http://www.w3.org/1999/xhtml";
// PDF.js "enable": paint annotation appearances stored in the PDF itself.
const PDFJS_ANNOTATION_MODE_ENABLE = 1;
// PDFs up to the limit are read whole; larger ones in chunks, as PDF.js
// requests them.
const PDF_SMALL_FILE_LIMIT = 512 * 1024;
const PDF_RANGE_CHUNK_SIZE = 64 * 1024;

interface PDFPage {
  getViewport(options: { scale: number }): { width: number; height: number };
  render(options: {
    canvasContext: CanvasRenderingContext2D;
    viewport: { width: number; height: number };
    annotationMode: number;
  }): { promise: Promise<void> };
}

interface PDFDocument {
  getPage(index: number): Promise<PDFPage>;
}

interface PDFDataRangeTransport {
  onDataRange(begin: number, chunk: Uint8Array): void;
  requestDataRange(begin: number, end: number): void;
  abort(): void;
}

type PDFSource =
  | { data: Uint8Array }
  | {
      range: PDFDataRangeTransport;
      rangeChunkSize: number;
      disableStream: boolean;
      disableAutoFetch: boolean;
    };

interface PDFJSModule {
  GlobalWorkerOptions: { workerSrc: string };
  PDFDataRangeTransport: new (
    length: number,
    initialData: Uint8Array,
    progressiveDone: boolean,
  ) => PDFDataRangeTransport;
  getDocument(
    options: PDFSource & {
      ownerDocument: Document;
      cMapUrl: string;
      cMapPacked: boolean;
      standardFontDataUrl: string;
      iccUrl: string;
      wasmUrl: string;
      isEvalSupported: boolean;
    },
  ): {
    promise: Promise<PDFDocument>;
    destroy(): Promise<void>;
  };
}

export function isPDFAttachment(item: Zotero.Item): boolean {
  return (
    item.isFileAttachment() &&
    (item.attachmentContentType === "application/pdf" ||
      item.attachmentReaderType === "pdf")
  );
}

const diskCacheDirectory = (): string =>
  PathUtils.join(Zotero.DataDirectory.dir, "coverview", "covers");

/**
 * Each version of an item's cover gets its own file, named after the
 * signature, so that a cover URI never shows an outdated image.
 */
const diskCacheImagePath = (itemID: number, signature: string): string =>
  PathUtils.join(
    diskCacheDirectory(),
    `${itemID}-${Zotero.Utilities.Internal.md5(signature, false)}.png`,
  );

/** Whether `name` is a cached cover file of the item, of any version. */
const isDiskCacheFileOf = (itemID: number, name: string): boolean =>
  name.startsWith(`${itemID}-`) ||
  // Before covers were shown from disk: one image and its signature.
  name === `${itemID}.png` ||
  name === `${itemID}.signature`;

export async function createPDFCacheSignature(
  attachment: Zotero.Item,
  filePath: string,
): Promise<string> {
  const { size, lastModified } = await IOUtils.stat(filePath);
  return `v4:${attachment.id}:${attachment.dateModified ?? ""}:${size ?? ""}:${lastModified ?? ""}:${filePath}`;
}

/** Deletions in progress, by item: a cover must not be read or written meanwhile. */
const deletions = new Map<number, Promise<void>>();

/** The URI of the item's cover cached on disk for `signature`, if any. */
export async function getCachedPDFCover(
  itemID: number,
  signature: string,
): Promise<string | null> {
  await deletions.get(itemID);
  const path = diskCacheImagePath(itemID, signature);
  return (await IOUtils.exists(path)) ? Zotero.File.pathToFileURI(path) : null;
}

/**
 * Cache `png` on disk as the item's cover for `signature` and return its URI.
 * With `replace`, other versions of the item's cover are deleted.
 */
export async function cachePDFCover(
  itemID: number,
  signature: string,
  png: Uint8Array,
  { replace = true }: { replace?: boolean } = {},
): Promise<string> {
  await deletions.get(itemID);
  const path = diskCacheImagePath(itemID, signature);
  await IOUtils.makeDirectory(diskCacheDirectory(), { createAncestors: true });
  await IOUtils.write(path, png, { tmpPath: `${path}.tmp` });
  if (replace) await deleteCachedPDFCover(itemID, path);
  return Zotero.File.pathToFileURI(path);
}

/** Delete all cached versions of the item's cover, except at `keep`. */
export function deleteCachedPDFCover(
  itemID: number,
  keep?: string,
): Promise<void> {
  const deletion = (deletions.get(itemID) ?? Promise.resolve())
    .then(() => deleteCachedFiles(itemID, keep))
    .finally(() => {
      if (deletions.get(itemID) === deletion) deletions.delete(itemID);
    });
  deletions.set(itemID, deletion);
  return deletion;
}

async function deleteCachedFiles(itemID: number, keep?: string): Promise<void> {
  const directory = diskCacheDirectory();
  let children: string[];
  try {
    children = await IOUtils.getChildren(directory, { ignoreAbsent: true });
  } catch {
    return;
  }
  await Promise.all(
    children
      .filter(
        (path) =>
          path !== keep && isDiskCacheFileOf(itemID, PathUtils.filename(path)),
      )
      .map((path) =>
        IOUtils.remove(path, { ignoreAbsent: true }).catch(() => {}),
      ),
  );
}

/**
 * Render the first page as PNG, with the same PDF.js engine and decoder
 * assets as Zotero's reader.
 *
 * Range reads and their failure handling are adapted from `localPDFSource`
 * and `renderPDF` in ZoteroThumbLibrary 0.1.10
 * (https://github.com/gchapron/ZoteroThumbLibrary), by Guillaume Chapron,
 * AGPL-3.0-or-later.
 */
export async function renderPDFCover(
  filePath: string,
  targetWidth?: number,
): Promise<Uint8Array> {
  if (
    targetWidth !== undefined &&
    (!Number.isFinite(targetWidth) || targetWidth <= 0)
  ) {
    throw new Error("PDF cover width must be a positive number");
  }

  const win = Zotero.getMainWindow();
  if (!win) throw new Error("Cannot render PDF cover without a Zotero window");
  // Import in the window realm: Zotero's sandbox freezes Map.prototype, while
  // the reader's PDF.js module installs a Map polyfill during initialization.
  const pdfjs = (await win.eval(
    `import("${PDFJS_MODULE_URL}")`,
  )) as PDFJSModule;
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  // PDF.js waits forever for a range that never arrives; fail the render instead.
  let failRead!: (error: unknown) => void;
  const readFailure = new Promise<never>((_, reject) => (failRead = reject));
  const { source, abort } = await localPDFSource(pdfjs, filePath, failRead);
  let task: ReturnType<PDFJSModule["getDocument"]> | undefined;
  const { frame, document: renderDocument } = createRenderFrame(win);
  try {
    const ownerDocument = await renderDocument;
    task = pdfjs.getDocument({
      ...source,
      ownerDocument,
      // Zotero's bundled resources only: local resource:// URLs, no network.
      cMapUrl: `${PDFJS_WEB_URL}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${PDFJS_WEB_URL}standard_fonts/`,
      iccUrl: `${PDFJS_WEB_URL}iccs/`,
      wasmUrl: `${PDFJS_WEB_URL}wasm/`,
      // Defence in depth: PDF.js 5 never evaluates PDF code when rendering and
      // ignores this option; PDF.js 4 and earlier honour it.
      isEvalSupported: false,
    });
    return await Promise.race([
      readFailure,
      task.promise.then((document) =>
        renderFirstPage(ownerDocument, document, targetWidth),
      ),
    ]);
  } finally {
    abort();
    // A failed cleanup must not replace the cover or the original error.
    await task?.destroy().catch(() => {});
    frame.remove();
  }
}

/**
 * A hidden frame to render in. PDF.js appends the SVG filters of soft masks
 * and transfer functions to `document.body`, which Zotero's main window lacks.
 * `document` resolves once the frame has loaded: it then replaces its initial
 * document, and filters added to that one would no longer apply.
 */
function createRenderFrame(win: Window): {
  frame: HTMLIFrameElement;
  document: Promise<Document>;
} {
  const frame = win.document.createElementNS(
    XHTML_NS,
    "iframe",
  ) as HTMLIFrameElement;
  Object.assign(frame.style, {
    position: "fixed",
    width: "0",
    height: "0",
    border: "0",
    visibility: "hidden",
    pointerEvents: "none",
  });
  const document = new Promise<Document>((resolve, reject) =>
    frame.addEventListener(
      "load",
      () =>
        frame.contentDocument
          ? resolve(frame.contentDocument)
          : reject(new Error("Cannot create PDF cover document")),
      { once: true, capture: true },
    ),
  );
  frame.src = "about:blank";
  win.document.documentElement!.append(frame);
  return { frame, document };
}

/**
 * The PDF at `path` as a PDF.js source. Small files are read whole; larger
 * ones are read in ranges as PDF.js requests them, reporting failed reads to
 * `onError`. `abort` ignores outstanding and further reads.
 */
async function localPDFSource(
  pdfjs: PDFJSModule,
  path: string,
  onError: (error: unknown) => void,
): Promise<{ source: PDFSource; abort(): void }> {
  const { size } = await IOUtils.stat(path);
  if (size === undefined || size <= PDF_SMALL_FILE_LIMIT) {
    return {
      source: { data: new Uint8Array(await IOUtils.read(path)) },
      abort() {},
    };
  }

  const initialData = await readRange(path, 0, PDF_RANGE_CHUNK_SIZE);
  let aborted = false;
  const range = new pdfjs.PDFDataRangeTransport(size, initialData, true);
  range.requestDataRange = (begin, end) => {
    if (aborted) return;
    readRange(path, begin, end)
      .then((bytes) => {
        if (!aborted) range.onDataRange(begin, bytes);
      })
      .catch((error) => {
        if (!aborted) onError(error);
      });
  };
  // PDF.js also calls this when the document is destroyed.
  range.abort = () => {
    aborted = true;
  };
  return {
    // Without both switches PDF.js fetches the rest of the file, although a
    // cover needs only the first page.
    source: {
      range,
      rangeChunkSize: PDF_RANGE_CHUNK_SIZE,
      disableStream: true,
      disableAutoFetch: true,
    },
    abort: () => range.abort(),
  };
}

async function readRange(
  path: string,
  begin: number,
  end: number,
): Promise<Uint8Array> {
  const bytes = await IOUtils.read(path, {
    offset: begin,
    maxBytes: end - begin,
  });
  if (bytes.length !== end - begin)
    throw new Error("PDF file changed while reading");
  return bytes;
}

async function renderFirstPage(
  ownerDocument: Document,
  document: PDFDocument,
  targetWidth?: number,
): Promise<Uint8Array> {
  const page = await document.getPage(1);
  const bounds = page.getViewport({ scale: 1 });
  const scale = Math.min(
    coverScale(bounds.width, bounds.height, targetWidth),
    Math.sqrt(MAX_CANVAS_PIXELS / (bounds.width * bounds.height)),
  );
  const viewport = page.getViewport({ scale });
  const canvas = ownerDocument.createElement("canvas");
  canvas.width = Math.ceil(Math.min(viewport.width, MAX_CANVAS_EDGE));
  canvas.height = Math.ceil(Math.min(viewport.height, MAX_CANVAS_EDGE));
  const context = canvas.getContext("2d", {
    alpha: false,
  }) as CanvasRenderingContext2D | null;
  if (!context) throw new Error("Cannot create PDF cover canvas");
  await page.render({
    canvasContext: context,
    viewport,
    annotationMode: PDFJS_ANNOTATION_MODE_ENABLE,
  }).promise;
  const png = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  if (!png) throw new Error("Cannot encode PDF cover");
  return new Uint8Array(await png.arrayBuffer());
}

function coverScale(
  width: number,
  height: number,
  targetWidth?: number,
): number {
  const edge = Math.max(width, height);
  return Math.min(
    targetWidth === undefined ? DEFAULT_COVER_EDGE / edge : targetWidth / width,
    MAX_CANVAS_EDGE / edge,
  );
}
