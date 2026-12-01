import { getDownloadUrl, getFileUrl, listFiles } from "./api.ts";
import type { FileSummary, FileUrl } from "./api.ts";
import { element } from "./dom.ts";

const thumbnailWidth = 200;
const largeWidth = 1200;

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
  const [plain, thumbnail, large] = await Promise.all([
    getFileUrl({ identifier: file.identifier }),
    file.optimizable
      ? getFileUrl({ identifier: file.identifier, width: thumbnailWidth })
      : undefined,
    file.optimizable ? getFileUrl({ identifier: file.identifier, width: largeWidth }) : undefined,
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
  card.append(links);
  const expiry = expiryLabel(plain, thumbnail ?? large);
  if (expiry != null) card.append(expiry);
  return card;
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
