import path from 'node:path';
import { extractText, getDocumentProxy } from 'unpdf';
import type { ExtractedSection, LoadedDocument } from '../models.ts';
import { createLogger } from '../logger.ts';

const log = createLogger('loaders');

function normalizeWhitespace(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function titleFromFilename(filename: string): string {
  const base = path.basename(filename, path.extname(filename));
  return base
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

function sanitizeFilename(rawName: string): string {
  const base = path.basename(rawName || 'document.txt');
  return base.replace(/[^\w.\- ]+/g, '_').trim() || 'document.txt';
}

function loadMarkdownSections(content: string): { title?: string; sections: ExtractedSection[] } {
  const normalized = normalizeWhitespace(content);
  const lines = normalized.split('\n');
  const sections: ExtractedSection[] = [];
  let docTitle: string | undefined;
  let currentHeading = 'Introduction';
  let buffer: string[] = [];

  const flush = () => {
    const joined = buffer.join('\n').trim();
    if (joined) {
      sections.push({
        section: currentHeading,
        text: joined,
      });
    }
    buffer = [];
  };

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,4})\s+(.+?)\s*$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2].trim();
      if (level === 1 && !docTitle) {
        docTitle = headingText;
      }
      flush();
      currentHeading = headingText;
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (sections.length === 0 && normalized) {
    sections.push({ section: 'Body', text: normalized });
  }

  return { title: docTitle, sections };
}

function loadTextSections(content: string): { title?: string; sections: ExtractedSection[] } {
  const normalized = normalizeWhitespace(content);
  const lines = normalized.split('\n');
  const firstNonEmpty = lines.find((line) => line.trim().length > 0)?.trim();
  const inferredTitle =
    firstNonEmpty && firstNonEmpty.length <= 90 && !firstNonEmpty.endsWith('.')
      ? firstNonEmpty
      : undefined;

  // Detect numbered section headings in plain text (e.g., "1. Overview", "2. Escalation")
  const sections: ExtractedSection[] = [];
  let currentSection = inferredTitle ?? 'Main Content';
  let buffer: string[] = [];

  const flush = () => {
    const joined = buffer.join('\n').trim();
    if (joined) {
      sections.push({ section: currentSection, text: joined });
    }
    buffer = [];
  };

  for (const line of lines) {
    const numbered = line.match(/^(\d+(?:\.\d+)?)\.\s+([A-Z][^\n]{2,72})$/);
    if (numbered) {
      flush();
      currentSection = `${numbered[1]}. ${numbered[2].trim()}`;
      buffer.push(line);
    } else {
      buffer.push(line);
    }
  }
  flush();

  if (sections.length === 0 && normalized) {
    sections.push({ section: 'Main Content', text: normalized });
  }

  return { title: inferredTitle, sections };
}

async function loadPdfSections(buffer: Buffer): Promise<{
  pageCount: number;
  title?: string;
  sections: ExtractedSection[];
}> {
  const uint8 = new Uint8Array(buffer);
  const pdf = await getDocumentProxy(uint8);
  const extracted = await extractText(pdf, { mergePages: false });
  const pages = Array.isArray(extracted.text) ? extracted.text : [String(extracted.text ?? '')];

  let metaTitle: string | undefined;
  try {
    const metadata = await pdf.getMetadata();
    const info = metadata?.info as Record<string, unknown> | undefined;
    if (info && typeof info.Title === 'string') {
      const candidate = info.Title.trim();
      const isPlaceholder =
        !candidate || /^\(?\s*(anonymous|untitled|unknown|document|none)\s*\)?$/i.test(candidate);
      if (!isPlaceholder) {
        metaTitle = candidate;
      }
    }
  } catch {
    // Metadata extraction is optional
  }

  const sections: ExtractedSection[] = [];
  pages.forEach((rawPageText, index) => {
    const clean = normalizeWhitespace(rawPageText);
    if (clean.length > 0) {
      const firstLine = clean.split('\n')[0]?.trim();
      sections.push({
        page: index + 1,
        section: firstLine && firstLine.length <= 70 ? firstLine : `Page ${index + 1}`,
        text: clean,
      });
    }
  });

  return {
    pageCount: extracted.totalPages || pages.length,
    title: metaTitle,
    sections,
  };
}

export async function loadDocumentFromBuffer(
  rawFilename: string,
  buffer: Buffer,
  mimeType?: string,
  extraMeta: Record<string, string | number | boolean> = {},
): Promise<LoadedDocument> {
  const filename = sanitizeFilename(rawFilename);
  const extension = path.extname(filename).toLowerCase();

  if (!['.pdf', '.md', '.txt'].includes(extension)) {
    throw new Error(`Unsupported file extension "${extension || 'none'}". Allowed: .pdf, .md, .txt`);
  }

  if (extension === '.pdf') {
    log.info('Loading PDF document', { filename, bytes: buffer.byteLength });
    const { pageCount, title, sections } = await loadPdfSections(buffer);
    if (sections.length === 0) {
      throw new Error(`No extractable text found in PDF "${filename}". Scanned image PDFs require OCR.`);
    }
    return {
      title: title || titleFromFilename(filename),
      filename,
      mime_type: mimeType || 'application/pdf',
      extension,
      byte_size: buffer.byteLength,
      page_count: pageCount,
      sections,
      metadata: {
        loader: 'unpdf',
        page_count: pageCount,
        ...extraMeta,
      },
    };
  }

  const textContent = buffer.toString('utf8');
  if (!textContent.trim()) {
    throw new Error(`Document "${filename}" is empty.`);
  }

  if (extension === '.md') {
    log.info('Loading Markdown document', { filename, bytes: buffer.byteLength });
    const { title, sections } = loadMarkdownSections(textContent);
    return {
      title: title || titleFromFilename(filename),
      filename,
      mime_type: mimeType || 'text/markdown',
      extension,
      byte_size: buffer.byteLength,
      sections,
      metadata: {
        loader: 'markdown_heading_parser',
        section_count: sections.length,
        ...extraMeta,
      },
    };
  }

  log.info('Loading plain text document', { filename, bytes: buffer.byteLength });
  const { title, sections } = loadTextSections(textContent);
  return {
    title: title || titleFromFilename(filename),
    filename,
    mime_type: mimeType || 'text/plain',
    extension,
    byte_size: buffer.byteLength,
    sections,
    metadata: {
      loader: 'text_section_parser',
      section_count: sections.length,
      ...extraMeta,
    },
  };
}
