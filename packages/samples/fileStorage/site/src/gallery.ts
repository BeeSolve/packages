import { getDownloadUrl, getFileUrl, listFiles } from "./api.ts";
import type { FileSummary, FileUrl } from "./api.ts";
import { element } from "./dom.ts";

const thumbnailWidth = 200;
const largeWidth = 1200;
const croppedSourceWidth = 400;

export function createGallery(): { element: HTMLElement; refresh: () => Promise<void> } {
  const list = element("div", { id: "gallery", class: "stack" });
  startCountdown(list);

  return {
    element: element("section", { class: "stack" }, element("h2", {}, "Your files"), list),
    refresh: async () => {
      const files = await listFiles();
      const cards = await Promise.all(files.map(renderFile));
      list.replaceChildren(...cards);
    },
  };
}

async function renderFile(file: FileSummary): Promise<HTMLElement> {
  const crop = centerCrop(file);
  const [plain, thumbnail, large, cropped] = await Promise.all([
    getFileUrl({ identifier: file.identifier }),
    file.optimizable
      ? getFileUrl({ identifier: file.identifier, width: thumbnailWidth })
      : undefined,
    file.optimizable ? getFileUrl({ identifier: file.identifier, width: largeWidth }) : undefined,
    crop == null
      ? undefined
      : getFileUrl({ identifier: file.identifier, width: croppedSourceWidth, crop }),
  ]);

  const download = element("button", { type: "button", class: "download" }, "Download");
  const openDownload = async (): Promise<void> => {
    window.location.href = await getDownloadUrl(file.identifier);
  };
  download.addEventListener("click", () => void openDownload());

  const links = element(
    "div",
    { class: "cluster" },
    element("a", { href: (large ?? plain).url, target: "_blank", rel: "noopener" }, "Open"),
    download,
  );

  const header = element(
    "div",
    { class: "cluster" },
    element("strong", {}, file.filename),
    element("span", { class: "tag" }, file.access),
    element("span", { class: "tag" }, file.status),
  );

  const card = element("article", { class: "card", "data-identifier": file.identifier }, header);
  if (thumbnail != null) card.append(thumbnailImage({ file, thumbnail }));
  if (cropped != null && crop != null) {
    card.append(
      element("img", {
        src: cropped.url,
        alt: `${file.filename} (centre crop)`,
        width: String(crop.width),
        class: "cropped",
        loading: "lazy",
      }),
    );
  }
  card.append(links);
  const expiry = expiryLabel(plain, thumbnail ?? large, cropped);
  if (expiry != null) card.append(expiry);
  return card;
}

function centerCrop(
  file: FileSummary,
): { x: number; y: number; width: number; height: number } | undefined {
  if (!file.optimizable || file.width == null || file.height == null) return undefined;
  const resizedWidth = Math.min(croppedSourceWidth, file.width);
  const resizedHeight = Math.round((file.height * resizedWidth) / file.width);
  const width = Math.floor(resizedWidth / 2);
  const height = Math.floor(resizedHeight / 2);
  if (width < 1 || height < 1) return undefined;
  return { x: Math.floor(resizedWidth / 4), y: Math.floor(resizedHeight / 4), width, height };
}

function thumbnailImage(props: { file: FileSummary; thumbnail: FileUrl }): HTMLImageElement {
  return element("img", {
    src: props.thumbnail.url,
    alt: props.file.filename,
    width: String(thumbnailWidth),
    loading: "lazy",
  });
}

function expiryLabel(...urls: Array<FileUrl | undefined>): HTMLElement | undefined {
  const expiresAt = urls.find((url) => url?.expiresAt != null)?.expiresAt;
  if (expiresAt == null) return undefined;
  return element("small", { class: "expires", "data-expires-at": expiresAt });
}

function startCountdown(list: HTMLElement): void {
  const tick = (): void => {
    for (const label of list.querySelectorAll<HTMLElement>("[data-expires-at]")) {
      const seconds = Math.round((Date.parse(label.dataset.expiresAt ?? "") - Date.now()) / 1000);
      label.textContent =
        seconds > 0 ? `signed link expires in ${seconds}s` : "signed link expired";
    }
  };
  setInterval(tick, 1000);
}
