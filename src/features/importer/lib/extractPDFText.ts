// src/features/importer/lib/extractPDFText.ts
//
// Extracts text from a PDF file page by page and inserts into note_blocks
// so the RAG indexer can embed and search it.

import { classifyPdfText, type PdfTextStatus } from "./pdfText"

async function setPdfTextStatus(noteId: string, textStatus: PdfTextStatus): Promise<void> {
  const { getDb } = await import("@/features/notes/db/client")
  const db = await getDb()
  const rows = await db.select<{ source_meta: string | null }[]>(
    `SELECT source_meta FROM notes WHERE id = $1`, [noteId]
  )
  let meta: Record<string, unknown> = {}
  try { meta = JSON.parse(rows[0]?.source_meta ?? "{}") ?? {} } catch { /* rebuilt below */ }
  await db.execute(`UPDATE notes SET source_meta = $1 WHERE id = $2`,
    [JSON.stringify({ ...meta, textStatus }), noteId])
}

export async function extractAndIndexPDF(
  noteId:      string,
  arrayBuffer: ArrayBuffer,
): Promise<void> {
  try {
    console.log("[extractPDFText] starting extraction for note:", noteId)
    const pdfjs = await import("pdfjs-dist")
    if (!pdfjs.GlobalWorkerOptions.workerSrc) {
      pdfjs.GlobalWorkerOptions.workerSrc = new URL(
        "pdfjs-dist/build/pdf.worker.mjs",
        import.meta.url
      ).href
    }


    const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise
    const total = pdf.numPages

    const { getDb } = await import("@/features/notes/db/client")
    const db = await getDb()
    const now = Date.now()

    let totalChars = 0
    let textPages = 0

    for (let i = 1; i <= total; i++) {
      const page    = await pdf.getPage(i)
      const content = await page.getTextContent()

      const pageText = content.items
        .map((item) => ("str" in item ? item.str : ""))
        .join(" ")
        .replace(/\s+/g, " ")
        .trim()

      if (!pageText) continue
      totalChars += pageText.length
      textPages++

      const blockId     = crypto.randomUUID()
      const contentHash = await hashText(pageText)

      await db.execute(
        `INSERT INTO note_blocks
           (block_id, note_id, block_type, plaintext, chunk_heading,
            chunk_index, source_type, block_created_at, block_updated_at, content_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT(block_id) DO NOTHING`,
        [
          blockId,
          noteId,
          "paragraph",
          pageText,
          `Page ${i}`,
          i - 1,
          "pdf",
          now,
          now,
          contentHash,
        ]
      )
    }

    pdf.cleanup()
    const status = classifyPdfText(totalChars, total)
    await setPdfTextStatus(noteId, status)
    console.log(`[extractPDFText] ${textPages} of ${total} pages have text (${status})`)
    if (textPages === 0) return

    const { enqueueEmbeddingJobs } = await import("@/features/notes/db/queries")
    const blocks = await db.select<{ block_id: string }[]>(
      `SELECT block_id FROM note_blocks WHERE note_id = $1 AND source_type = 'pdf'`,
      [noteId]
    )
    await enqueueEmbeddingJobs(blocks.map(b => ({ blockId: b.block_id, noteId })))

  } catch (err) {
    // Non-fatal — PDF is still viewable, just won't be RAG-searchable
    console.warn("[extractPDFText] extraction failed:", err)
    await setPdfTextStatus(noteId, "failed").catch(() => {})
  }
}

// Simple hash for content deduplication
async function hashText(text: string): Promise<string> {
  const buf    = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest("SHA-256", buf)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32)
}

// Gives every PDF a text status. PDFs that already have blocks are judged from
// them; the rest are read from disk and extracted.
export async function backfillPdfBlocks(): Promise<void> {
  const { getDb } = await import("@/features/notes/db/client")
  const db = await getDb()

  const pdfs = await db.select<{ id: string; source_file: string; source_meta: string | null; chars: number; blocks: number }[]>(
    `SELECT n.id, n.source_file, n.source_meta,
            COALESCE(SUM(LENGTH(nb.plaintext)), 0) AS chars,
            COUNT(nb.block_id) AS blocks
     FROM notes n
     LEFT JOIN note_blocks nb ON nb.note_id = n.id AND nb.source_type = 'pdf'
     WHERE n.source_type = 'pdf'
       AND n.deleted_at IS NULL
       AND n.source_file IS NOT NULL
     GROUP BY n.id`
  )

  const unchecked = pdfs.flatMap((p) => {
    let meta: { textStatus?: string; pageCount?: number } = {}
    try { meta = JSON.parse(p.source_meta ?? "{}") ?? {} } catch { /* treated as unchecked */ }
    return meta.textStatus ? [] : [{ ...p, pageCount: meta.pageCount ?? p.blocks }]
  })
  if (unchecked.length === 0) return
  console.log(`[backfillPdfBlocks] checking ${unchecked.length} PDFs`)

  const { invoke } = await import("@tauri-apps/api/core")
  const { getAppDataDir } = await import("@/lib/tauri/fs")
  const appDataDir = await getAppDataDir()
  const sep = appDataDir.includes("\\") ? "\\" : "/"

  for (const { id, source_file, chars, blocks, pageCount } of unchecked) {
    try {
      if (blocks > 0) {
        await setPdfTextStatus(id, classifyPdfText(chars, pageCount))
        continue
      }
      // A file that can't be read gets no status, so it is tried again next launch.
      const path = `${appDataDir}${sep}attachments${sep}${source_file}`
      const data = await invoke<ArrayBuffer>("read_file_bytes", { path })
      await extractAndIndexPDF(id, data)
    } catch (err) {
      console.warn(`[backfillPdfBlocks] skipped ${source_file}:`, err)
    }
  }
}
