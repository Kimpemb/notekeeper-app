// A PDF's own table of contents, with page numbers, read from the file.

export async function readPdfOutline(sourceFile: string): Promise<{ title: string; page: number | null; depth: number }[]> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { getAppDataDir } = await import("@/lib/tauri/fs");
  const dir = await getAppDataDir();
  const sep = dir.includes("\\") ? "\\" : "/";
  const data = await invoke<ArrayBuffer>("read_file_bytes", { path: `${dir}${sep}attachments${sep}${sourceFile}` });

  const pdfjs = await import("pdfjs-dist");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      "pdfjs-dist/build/pdf.worker.mjs",
      import.meta.url
    ).href
  }
  const task = pdfjs.getDocument({ data });
  const doc = await task.promise;
  const entries: { title: string; page: number | null; depth: number }[] = [];

  async function walk(items: Awaited<ReturnType<typeof doc.getOutline>>, depth: number): Promise<void> {
    for (const item of items ?? []) {
      if (entries.length >= 200) return;
      let page: number | null = null;
      try {
        const dest = typeof item.dest === "string" ? await doc.getDestination(item.dest) : item.dest;
        if (dest?.[0]) page = (await doc.getPageIndex(dest[0])) + 1;
      } catch { /* entry without a usable target */ }
      entries.push({ title: item.title, page, depth });
      if (depth < 1) await walk(item.items, depth + 1);
    }
  }

  try {
    await walk(await doc.getOutline(), 0);
  } finally {
    await task.destroy();
  }
  return entries;
}
