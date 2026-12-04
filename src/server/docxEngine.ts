import JSZip from 'jszip';
import {
  DOMParser,
  XMLSerializer,
  type Document as XmlDocument,
  type Element as XmlElement,
} from '@xmldom/xmldom';
import {
  AlignmentType,
  Document as DocxDocument,
  HeadingLevel,
  Packer,
  Paragraph,
  TextRun,
} from 'docx';
import {
  EditCategory,
  ManuscriptDocument,
  ManuscriptParagraph,
  ParagraphRole,
  ProofreadSettings,
  StyleNoteKind,
  createEmptyTokenUsage,
  createEmptyTypographyStats,
  stripInlineTags,
} from '../shared/types.ts';
import {
  detectParagraphRole,
  extractEditsFromComparison,
  mergeTypographyStats,
  typographParagraphText,
} from './typographer.ts';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

interface ParsedXmlParagraph {
  xmlIndex: number;
  rawText: string;
  styleId?: string;
  alignment?: string;
  hasMixedInlineFormatting: boolean;
  hasLeadingManualIndent: boolean;
}

function getDirectChildrenByTagNameNS(parent: XmlElement, ns: string, localName: string): XmlElement[] {
  const result: XmlElement[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i];
    if (node.nodeType === 1) {
      const el = node as XmlElement;
      if (el.localName === localName && (!el.namespaceURI || el.namespaceURI === ns)) {
        result.push(el);
      }
    }
  }
  return result;
}

function getFirstDescendantNS(parent: XmlElement, localName: string): XmlElement | null {
  const list = parent.getElementsByTagNameNS(W_NS, localName);
  if (list && list.length > 0) return list[0];
  const fallback = parent.getElementsByTagName(`w:${localName}`);
  return fallback && fallback.length > 0 ? fallback[0] : null;
}

function extractRunStyleFlags(rEl: XmlElement): { bold: boolean; italic: boolean; underline: boolean } {
  const rPr = getDirectChildrenByTagNameNS(rEl, W_NS, 'rPr')[0];
  if (!rPr) return { bold: false, italic: false, underline: false };

  const bEl = getDirectChildrenByTagNameNS(rPr, W_NS, 'b')[0];
  const iEl = getDirectChildrenByTagNameNS(rPr, W_NS, 'i')[0];
  const uEl = getDirectChildrenByTagNameNS(rPr, W_NS, 'u')[0];

  const isEnabled = (el: XmlElement | undefined): boolean => {
    if (!el) return false;
    const val = el.getAttribute('w:val') || el.getAttribute('val');
    if (val === '0' || val === 'false' || val === 'none') return false;
    return true;
  };

  return {
    bold: isEnabled(bEl),
    italic: isEnabled(iEl),
    underline: isEnabled(uEl),
  };
}

function extractRunText(rEl: XmlElement): string {
  let out = '';
  for (let i = 0; i < rEl.childNodes.length; i++) {
    const child = rEl.childNodes[i];
    if (child.nodeType !== 1) continue;
    const el = child as XmlElement;
    if (el.localName === 't') {
      out += el.textContent || '';
    } else if (el.localName === 'tab') {
      out += '\t';
    } else if (el.localName === 'br' || el.localName === 'cr') {
      out += '\n';
    }
  }
  return out;
}

function collectParagraphSegments(pEl: XmlElement): {
  rawText: string;
  hasMixedInlineFormatting: boolean;
} {
  interface Seg {
    text: string;
    bold: boolean;
    italic: boolean;
    underline: boolean;
  }
  const segs: Seg[] = [];

  for (let i = 0; i < pEl.childNodes.length; i++) {
    const child = pEl.childNodes[i];
    if (child.nodeType !== 1) continue;
    const el = child as XmlElement;

    if (el.localName === 'r') {
      const txt = extractRunText(el);
      if (txt) {
        const flags = extractRunStyleFlags(el);
        segs.push({ text: txt, ...flags });
      }
    } else if (el.localName === 'hyperlink') {
      const innerRuns = getDirectChildrenByTagNameNS(el, W_NS, 'r');
      for (const r of innerRuns) {
        const txt = extractRunText(r);
        if (txt) {
          const flags = extractRunStyleFlags(r);
          segs.push({ text: txt, ...flags });
        }
      }
    }
  }

  if (segs.length === 0) {
    return { rawText: '', hasMixedInlineFormatting: false };
  }

  const first = segs[0];
  const hasMixed = segs.some(
    (s) =>
      s.bold !== first.bold ||
      s.italic !== first.italic ||
      s.underline !== first.underline
  );

  // Only emit <b>, <i>, <u> tags if inline formatting varies within the paragraph
  if (!hasMixed) {
    return {
      rawText: segs.map((s) => s.text).join(''),
      hasMixedInlineFormatting: false,
    };
  }

  const tagged = segs
    .map((s) => {
      let chunk = s.text;
      if (s.underline) chunk = `<u>${chunk}</u>`;
      if (s.italic) chunk = `<i>${chunk}</i>`;
      if (s.bold) chunk = `<b>${chunk}</b>`;
      return chunk;
    })
    .join('')
    .replace(/<\/b><b>/g, '')
    .replace(/<\/i><i>/g, '')
    .replace(/<\/u><u>/g, '');

  return { rawText: tagged, hasMixedInlineFormatting: true };
}

export async function parseDocxBuffer(
  buffer: Buffer,
  fileName: string,
  sessionId: string,
  settings: ProofreadSettings
): Promise<ManuscriptDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Файл не содержит word/document.xml. Проверьте, что это корректный документ DOCX.');
  }

  const xmlStr = await docXmlFile.async('string');
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlStr, 'text/xml');
  const rootEl = xmlDoc.documentElement;
  const body = rootEl ? getFirstDescendantNS(rootEl, 'body') : null;
  if (!body) {
    throw new Error('Не удалось прочитать структуру документа (отсутствует w:body).');
  }

  // Extract all paragraphs in document order (direct children of w:body plus table cells if any)
  const pElements = Array.from(body.getElementsByTagNameNS(W_NS, 'p'));
  const parsed: ParsedXmlParagraph[] = pElements.map((pEl, idx) => {
    const pPr = getDirectChildrenByTagNameNS(pEl, W_NS, 'pPr')[0];
    const pStyle = pPr ? getDirectChildrenByTagNameNS(pPr, W_NS, 'pStyle')[0] : undefined;
    const jc = pPr ? getDirectChildrenByTagNameNS(pPr, W_NS, 'jc')[0] : undefined;

    const styleId = pStyle?.getAttribute('w:val') || pStyle?.getAttribute('val') || undefined;
    const alignment = jc?.getAttribute('w:val') || jc?.getAttribute('val') || undefined;

    const { rawText, hasMixedInlineFormatting } = collectParagraphSegments(pEl);
    const hasLeadingManualIndent = /^[ \t\u00A0]+/.test(stripInlineTags(rawText));

    return {
      xmlIndex: idx,
      rawText,
      styleId,
      alignment,
      hasMixedInlineFormatting,
      hasLeadingManualIndent,
    };
  });

  return buildManuscriptFromParsed(parsed, fileName, sessionId, settings, false);
}

export function buildManuscriptFromParsed(
  parsed: ParsedXmlParagraph[],
  fileName: string,
  sessionId: string,
  settings: ProofreadSettings,
  isSample = false
): ManuscriptDocument {
  let aggregateStats = createEmptyTypographyStats();
  let previousWasBlank = false;
  let totalWords = 0;
  let totalChars = 0;

  const paragraphs: ManuscriptParagraph[] = parsed.map((item, idx) => {
    const role = detectParagraphRole(item.rawText, item.styleId, item.alignment, idx);
    const isBlank = role === 'empty';
    const isBlankRedundant = isBlank && previousWasBlank;
    previousWasBlank = isBlank;

    if (isBlankRedundant && settings.fixFormatting) {
      aggregateStats.emptyParagraphsRemoved++;
    }

    const { text: typographedText, stats } = typographParagraphText(item.rawText, role, settings);
    aggregateStats = mergeTypographyStats(aggregateStats, stats);

    const edits = extractEditsFromComparison(
      `p-${idx}`,
      item.rawText,
      typographedText,
      'typographer',
      'typography'
    );

    const plain = stripInlineTags(typographedText).trim();
    if (plain) {
      totalWords += plain.split(/\s+/).length;
      totalChars += plain.length;
    }

    return {
      id: `p-${idx}`,
      index: idx,
      role,
      styleId: item.styleId,
      alignment: item.alignment,
      hasMixedInlineFormatting: item.hasMixedInlineFormatting,
      isBlankRedundant,
      hasLeadingManualIndent: item.hasLeadingManualIndent,
      originalText: item.rawText,
      typographedText,
      aiCorrectedText: typographedText,
      finalText: typographedText,
      edits,
      preservedStyleNotes: [],
      status: isBlank || role === 'scene_break' ? 'done' : 'typographed',
    };
  });

  return {
    sessionId,
    fileName,
    uploadedAt: new Date().toISOString(),
    totalParagraphs: paragraphs.length,
    wordCount: totalWords,
    charCount: totalChars,
    paragraphs,
    typographyStats: aggregateStats,
    tokenUsage: createEmptyTokenUsage(),
    proofreadingElapsedMs: 0,
    settings,
    isSample,
  };
}

interface InlineRunChunk {
  text: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

export function parseInlineMarkupToChunks(input: string): InlineRunChunk[] {
  const chunks: InlineRunChunk[] = [];
  const tokenRegex = /(<\/?(?:b|i|u)>)/g;
  let bold = false;
  let italic = false;
  let underline = false;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      chunks.push({
        text: input.slice(lastIndex, match.index),
        bold,
        italic,
        underline,
      });
    }
    const tag = match[1];
    if (tag === '<b>') bold = true;
    else if (tag === '</b>') bold = false;
    else if (tag === '<i>') italic = true;
    else if (tag === '</i>') italic = false;
    else if (tag === '<u>') underline = true;
    else if (tag === '</u>') underline = false;
    lastIndex = tokenRegex.lastIndex;
  }

  if (lastIndex < input.length) {
    chunks.push({
      text: input.slice(lastIndex),
      bold,
      italic,
      underline,
    });
  }

  return chunks.filter((c) => c.text.length > 0);
}

function createRunElement(
  xmlDoc: XmlDocument,
  chunk: InlineRunChunk,
  baseRPr: XmlElement | null
): XmlElement {
  const rEl = xmlDoc.createElementNS(W_NS, 'w:r');
  if (baseRPr || chunk.bold || chunk.italic || chunk.underline) {
    const rPr = baseRPr
      ? (baseRPr.cloneNode(true) as XmlElement)
      : xmlDoc.createElementNS(W_NS, 'w:rPr');

    const ensureFlag = (tag: string, enabled: boolean) => {
      const existing = getDirectChildrenByTagNameNS(rPr, W_NS, tag)[0];
      if (enabled) {
        if (!existing) {
          const flagEl = xmlDoc.createElementNS(W_NS, `w:${tag}`);
          if (tag === 'u') flagEl.setAttribute('w:val', 'single');
          rPr.appendChild(flagEl);
        }
      } else if (existing) {
        rPr.removeChild(existing);
      }
    };

    if (chunk.bold || chunk.italic || chunk.underline) {
      ensureFlag('b', chunk.bold);
      ensureFlag('i', chunk.italic);
      ensureFlag('u', chunk.underline);
    }

    if (rPr.childNodes.length > 0) {
      rEl.appendChild(rPr);
    }
  }

  const parts = chunk.text.split('\n');
  parts.forEach((part, idx) => {
    if (idx > 0) {
      rEl.appendChild(xmlDoc.createElementNS(W_NS, 'w:br'));
    }
    const tEl = xmlDoc.createElementNS(W_NS, 'w:t');
    tEl.setAttribute('xml:space', 'preserve');
    tEl.appendChild(xmlDoc.createTextNode(part));
    rEl.appendChild(tEl);
  });

  return rEl;
}

export async function buildCorrectedDocxBuffer(
  manuscript: ManuscriptDocument,
  originalBuffer?: Buffer
): Promise<Buffer> {
  const usePublishingLayout =
    manuscript.settings.docxLayoutPreset === 'publishing' || !originalBuffer;

  if (!usePublishingLayout && originalBuffer) {
    // Surgical XML update on original DOCX zip
    const zip = await JSZip.loadAsync(originalBuffer);
    const docXmlFile = zip.file('word/document.xml');
    if (docXmlFile) {
      const xmlStr = await docXmlFile.async('string');
      const parser = new DOMParser();
      const xmlDoc = parser.parseFromString(xmlStr, 'text/xml');
      const rootEl = xmlDoc.documentElement;
      const body = rootEl ? getFirstDescendantNS(rootEl, 'body') : null;

      if (body) {
        const pElements = Array.from(body.getElementsByTagNameNS(W_NS, 'p'));
        const toRemove: XmlElement[] = [];

        pElements.forEach((pEl, idx) => {
          const para = manuscript.paragraphs[idx];
          if (!para) return;

          if (manuscript.settings.fixFormatting && para.isBlankRedundant && pEl.parentNode === body) {
            toRemove.push(pEl);
            return;
          }

          if (para.role === 'empty') return;

          // Find template rPr from the first text run in this paragraph
          const existingRuns = getDirectChildrenByTagNameNS(pEl, W_NS, 'r');
          const firstRPr =
            existingRuns.length > 0
              ? getDirectChildrenByTagNameNS(existingRuns[0], W_NS, 'rPr')[0] || null
              : null;

          // Only replace runs if there are no embedded drawings/objects we might lose
          const hasDrawingOrField =
            pEl.getElementsByTagNameNS(W_NS, 'drawing').length > 0 ||
            pEl.getElementsByTagNameNS(W_NS, 'pict').length > 0 ||
            pEl.getElementsByTagNameNS(W_NS, 'fldChar').length > 0;

          if (hasDrawingOrField) return;

          for (const r of existingRuns) {
            pEl.removeChild(r);
          }

          // Remove direct hyperlinks if we replaced text, or keep if empty
          const chunks = parseInlineMarkupToChunks(para.finalText);
          if (chunks.length === 0) {
            const emptyRun = createRunElement(
              xmlDoc,
              { text: stripInlineTags(para.finalText), bold: false, italic: false, underline: false },
              firstRPr
            );
            pEl.appendChild(emptyRun);
          } else {
            for (const chunk of chunks) {
              // If paragraph wasn't mixed formatting, preserve base rPr flags
              const runEl = createRunElement(
                xmlDoc,
                para.hasMixedInlineFormatting
                  ? chunk
                  : { text: chunk.text, bold: false, italic: false, underline: false },
                firstRPr
              );
              pEl.appendChild(runEl);
            }
          }

          // If fixFormatting is enabled, normalize scene_break alignment to center
          if (manuscript.settings.fixFormatting && para.role === 'scene_break') {
            let pPr = getDirectChildrenByTagNameNS(pEl, W_NS, 'pPr')[0];
            if (!pPr) {
              pPr = xmlDoc.createElementNS(W_NS, 'w:pPr');
              pEl.insertBefore(pPr, pEl.firstChild);
            }
            let jc = getDirectChildrenByTagNameNS(pPr, W_NS, 'jc')[0];
            if (!jc) {
              jc = xmlDoc.createElementNS(W_NS, 'w:jc');
              pPr.appendChild(jc);
            }
            jc.setAttribute('w:val', 'center');
          }
        });

        for (const el of toRemove) {
          body.removeChild(el);
        }

        const serializer = new XMLSerializer();
        const updatedXml = serializer.serializeToString(xmlDoc);
        zip.file('word/document.xml', updatedXml);
        return await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      }
    }
  }

  // Publishing-grade clean DOCX generation
  return generatePublishingDocx(manuscript);
}

async function generatePublishingDocx(manuscript: ManuscriptDocument): Promise<Buffer> {
  const children: Paragraph[] = [];

  for (const para of manuscript.paragraphs) {
    if (manuscript.settings.fixFormatting && para.isBlankRedundant) {
      continue;
    }

    if (para.role === 'empty') {
      children.push(
        new Paragraph({
          spacing: { after: 120, line: 360 },
        })
      );
      continue;
    }

    const chunks = parseInlineMarkupToChunks(para.finalText);
    const buildRuns = (overrideSizeHalfPt?: number, overrideBold?: boolean, overrideItalic?: boolean) =>
      (chunks.length > 0
        ? chunks
        : [{ text: stripInlineTags(para.finalText), bold: false, italic: false, underline: false }]
      ).map(
        (chunk) =>
          new TextRun({
            text: chunk.text,
            bold: overrideBold ?? chunk.bold,
            italics: overrideItalic ?? chunk.italic,
            underline: chunk.underline ? {} : undefined,
            font: 'Georgia',
            size: overrideSizeHalfPt ?? 24, // 12pt
            color: '14181F',
          })
      );

    if (para.role === 'title') {
      children.push(
        new Paragraph({
          heading: HeadingLevel.TITLE,
          alignment: AlignmentType.CENTER,
          spacing: { before: 240, after: 360, line: 320 },
          keepNext: true,
          children: buildRuns(36, true),
        })
      );
    } else if (para.role === 'heading1') {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_1,
          alignment: AlignmentType.CENTER,
          spacing: { before: 420, after: 240, line: 320 },
          keepNext: true,
          children: buildRuns(30, true),
        })
      );
    } else if (para.role === 'heading2' || para.role === 'heading3') {
      children.push(
        new Paragraph({
          heading: para.role === 'heading2' ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3,
          alignment: AlignmentType.CENTER,
          spacing: { before: 320, after: 180, line: 320 },
          keepNext: true,
          children: buildRuns(26, true),
        })
      );
    } else if (para.role === 'scene_break') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.CENTER,
          spacing: { before: 240, after: 240, line: 360 },
          children: [
            new TextRun({
              text: '* * *',
              font: 'Georgia',
              size: 24,
              color: '14181F',
            }),
          ],
        })
      );
    } else if (para.role === 'epigraph') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.RIGHT,
          indent: { left: 3400 },
          spacing: { before: 120, after: 200, line: 300 },
          children: buildRuns(22, false, true),
        })
      );
    } else if (para.role === 'list_item') {
      children.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          indent: { left: 567, hanging: 284 },
          spacing: { after: 80, line: 340 },
          widowControl: true,
          children: buildRuns(24),
        })
      );
    } else {
      // Body and dialogue paragraphs: Russian literary red-line indent (1.25 cm = 709 twips), 1.5 line spacing, justified
      children.push(
        new Paragraph({
          alignment: AlignmentType.JUSTIFIED,
          indent: { firstLine: 709 },
          spacing: { after: 0, line: 360 },
          widowControl: true,
          children: buildRuns(24),
        })
      );
    }
  }

  const doc = new DocxDocument({
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1134, // 20mm
              bottom: 1134,
              left: 1417, // 25mm
              right: 1134,
            },
          },
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

export function createSampleManuscript(settings: ProofreadSettings): ManuscriptDocument {
  const rawParagraphs: ParsedXmlParagraph[] = [
    {
      xmlIndex: 0,
      rawText: 'Глава 1 . Снег над пристанью',
      styleId: 'Heading1',
      alignment: 'center',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 1,
      rawText: '  Старик сидел у самовара и молчал ,глядя на замерзшую реку.',
      alignment: 'right',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: true,
    },
    {
      xmlIndex: 2,
      rawText: '',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 3,
      rawText: '',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 4,
      rawText:
        '    В ноябре 1923-1924 годов пристань казалась вымершей... Вывеска "Северное пароходство" скрипела на ветру , а из-за угла выскочил матрос в распахнутом бушлате.',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: true,
    },
    {
      xmlIndex: 5,
      rawText: '- Послушай ,брат - прохрипел он , - ты пароход "Надежда" не видал ли?',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 6,
      rawText:
        '– Дак пошто ж не видать ? — прищурился дед Никанор . — Он тут ишшо с утра болтался , аккурат подле баржи №5 . А опосля туман пал , вот и сгинул вникуда .',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 7,
      rawText: '***',
      alignment: 'center',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: false,
    },
    {
      xmlIndex: 8,
      rawText:
        '    К вечеру А.С.Волков разобрал старые записи из фонда "Архив "Полярный"", поставил пометку (c) и записал :  в пути  кое - как  уцелели 10 x 15 ящиков.',
      hasMixedInlineFormatting: false,
      hasLeadingManualIndent: true,
    },
  ];

  return buildManuscriptFromParsed(
    rawParagraphs,
    'Пример_рукописи_Пристань.docx',
    'sample-manuscript',
    settings,
    true
  );
}

const STYLE_KIND_LABELS: Record<StyleNoteKind, string> = {
  character_speech: 'Речь персонажа',
  author_neologism: 'Авторский неологизм',
  expressive_syntax: 'Авторский синтаксис',
  dialect_archaic: 'Диалектизм / архаизм',
};

const EDIT_CATEGORY_LABELS: Record<EditCategory, string> = {
  orthography: 'Орфография',
  punctuation: 'Пунктуация',
  grammar: 'Грамматика',
  typography: 'Типографика',
  formatting: 'Оформление',
};

function formatDurationRu(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hours > 0) return `${hours} ч ${mins} мин ${secs} сек`;
  if (mins > 0) return `${mins} мин ${secs} сек`;
  return `${secs} сек`;
}

export function buildStyleNotesMarkdown(manuscript: ManuscriptDocument): string {
  const lines: string[] = [];
  lines.push(`# Сохранённый авторский стиль — ${manuscript.fileName}`);
  lines.push('');
  lines.push(`Дата выгрузки: ${new Date().toLocaleString('ru-RU')}`);
  lines.push('');

  if (manuscript.settings.protectedTerms.length > 0) {
    lines.push('## Защищённый словарь (имена, неологизмы, термины)');
    lines.push('');
    lines.push(manuscript.settings.protectedTerms.map((t) => `- ${t}`).join('\n'));
    lines.push('');
  }

  if (manuscript.settings.authorStyleNotes.trim()) {
    lines.push('## Примечания автора для редактора');
    lines.push('');
    lines.push(manuscript.settings.authorStyleNotes.trim());
    lines.push('');
  }

  const allNotes = manuscript.paragraphs.flatMap((p) =>
    p.preservedStyleNotes.map((note) => ({ note, paraIndex: p.index }))
  );

  lines.push(`## Зафиксированные авторские приёмы (${allNotes.length})`);
  lines.push('');

  if (allNotes.length === 0) {
    lines.push('_Пока нет зафиксированных стилевых комментариев. Запустите вычитку рукописи._');
  } else {
    for (const { note, paraIndex } of allNotes) {
      const kindLabel = STYLE_KIND_LABELS[note.kind] || 'Авторский приём';
      lines.push(`### Абзац #${paraIndex + 1} · ${kindLabel}`);
      lines.push(`**Фрагмент:** «${note.fragment}»`);
      lines.push(`**Комментарий:** ${note.explanation}`);
      lines.push('');
    }
  }

  return lines.join('\n');
}

export async function buildStyleNotesDocxBuffer(
  manuscript: ManuscriptDocument
): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 200 },
      children: [
        new TextRun({
          text: `Карта авторского стиля: ${manuscript.fileName}`,
          font: 'Georgia',
          size: 32,
          bold: true,
          color: '14181F',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 280 },
      children: [
        new TextRun({
          text: `Сформировано ${new Date().toLocaleString('ru-RU')}`,
          font: 'Georgia',
          size: 20,
          color: '525C6B',
        }),
      ],
    }),
  ];

  if (manuscript.settings.protectedTerms.length > 0) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 200, after: 120 },
        children: [
          new TextRun({
            text: 'Защищённый словарь автора',
            font: 'Georgia',
            size: 26,
            bold: true,
            color: '14181F',
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200, line: 320 },
        children: [
          new TextRun({
            text: manuscript.settings.protectedTerms.join(', '),
            font: 'Georgia',
            size: 22,
            color: '14181F',
          }),
        ],
      })
    );
  }

  if (manuscript.settings.authorStyleNotes.trim()) {
    children.push(
      new Paragraph({
        heading: HeadingLevel.HEADING_1,
        spacing: { before: 200, after: 120 },
        children: [
          new TextRun({
            text: 'Примечания автора для редактора',
            font: 'Georgia',
            size: 26,
            bold: true,
            color: '14181F',
          }),
        ],
      }),
      new Paragraph({
        spacing: { after: 200, line: 320 },
        children: [
          new TextRun({
            text: manuscript.settings.authorStyleNotes.trim(),
            font: 'Georgia',
            size: 22,
            color: '14181F',
          }),
        ],
      })
    );
  }

  const allNotes = manuscript.paragraphs.flatMap((p) =>
    p.preservedStyleNotes.map((note) => ({ note, paraIndex: p.index }))
  );

  children.push(
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240, after: 160 },
      children: [
        new TextRun({
          text: `Сохранённые авторские приёмы (${allNotes.length})`,
          font: 'Georgia',
          size: 26,
          bold: true,
          color: '14181F',
        }),
      ],
    })
  );

  if (allNotes.length === 0) {
    children.push(
      new Paragraph({
        spacing: { after: 120 },
        children: [
          new TextRun({
            text: 'Стилевые комментарии ещё не собраны.',
            font: 'Georgia',
            size: 22,
            italics: true,
            color: '525C6B',
          }),
        ],
      })
    );
  } else {
    for (const { note, paraIndex } of allNotes) {
      const kindLabel = STYLE_KIND_LABELS[note.kind] || 'Авторский приём';
      children.push(
        new Paragraph({
          spacing: { before: 140, after: 40 },
          keepNext: true,
          children: [
            new TextRun({
              text: `#${paraIndex + 1} · ${kindLabel} — `,
              font: 'Georgia',
              size: 20,
              color: '92400E',
              bold: true,
            }),
            new TextRun({
              text: `«${note.fragment}»`,
              font: 'Georgia',
              size: 24,
              bold: true,
              color: '14181F',
            }),
          ],
        }),
        new Paragraph({
          spacing: { after: 120, line: 300 },
          indent: { left: 360 },
          children: [
            new TextRun({
              text: note.explanation,
              font: 'Georgia',
              size: 22,
              color: '374151',
            }),
          ],
        })
      );
    }
  }

  const doc = new DocxDocument({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, bottom: 1134, left: 1417, right: 1134 },
          },
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}

interface ComputedBookReport {
  totalParagraphs: number;
  nonEmptyParagraphs: number;
  doneParagraphs: number;
  wordCount: number;
  charCount: number;
  totalEdits: number;
  acceptedEdits: number;
  rejectedEdits: number;
  manualEditedParagraphs: number;
  byCategory: Record<EditCategory, number>;
  bySource: { typographer: number; ai: number };
  styleTotal: number;
  styleByKind: Record<StyleNoteKind, number>;
}

function computeBookReportStats(manuscript: ManuscriptDocument): ComputedBookReport {
  const byCategory: Record<EditCategory, number> = {
    orthography: 0,
    punctuation: 0,
    grammar: 0,
    typography: 0,
    formatting: 0,
  };
  const styleByKind: Record<StyleNoteKind, number> = {
    character_speech: 0,
    author_neologism: 0,
    expressive_syntax: 0,
    dialect_archaic: 0,
  };

  let nonEmptyParagraphs = 0;
  let doneParagraphs = 0;
  let totalEdits = 0;
  let acceptedEdits = 0;
  let rejectedEdits = 0;
  let manualEditedParagraphs = 0;
  let typographerEdits = 0;
  let aiEdits = 0;
  let styleTotal = 0;

  for (const p of manuscript.paragraphs) {
    if (p.role !== 'empty' && p.role !== 'scene_break') {
      nonEmptyParagraphs++;
      if (p.status === 'done') doneParagraphs++;
    }
    if (p.manuallyEdited) manualEditedParagraphs++;
    for (const e of p.edits) {
      totalEdits++;
      if (e.status === 'accepted') acceptedEdits++;
      else rejectedEdits++;
      byCategory[e.category] = (byCategory[e.category] || 0) + 1;
      if (e.source === 'ai') aiEdits++;
      else typographerEdits++;
    }
    for (const s of p.preservedStyleNotes) {
      styleTotal++;
      if (s.kind in styleByKind) {
        styleByKind[s.kind]++;
      }
    }
  }

  return {
    totalParagraphs: manuscript.totalParagraphs,
    nonEmptyParagraphs,
    doneParagraphs,
    wordCount: manuscript.wordCount,
    charCount: manuscript.charCount,
    totalEdits,
    acceptedEdits,
    rejectedEdits,
    manualEditedParagraphs,
    byCategory,
    bySource: { typographer: typographerEdits, ai: aiEdits },
    styleTotal,
    styleByKind,
  };
}

export function buildBookReportMarkdown(manuscript: ManuscriptDocument): string {
  const r = computeBookReportStats(manuscript);
  const t = manuscript.typographyStats;
  const tok = manuscript.tokenUsage;

  const lines: string[] = [
    `# Отчёт о корректуре и типографике рукописи — ${manuscript.fileName}`,
    '',
    `Дата формирования: ${new Date().toLocaleString('ru-RU')}`,
    `Статус вычитки: ${manuscript.proofreadCompleted ? 'завершена' : `вычитано ${r.doneParagraphs} из ${r.nonEmptyParagraphs} текстовых абзацев`}`,
    '',
    '## Объём рукописи',
    `- Всего абзацев в файле: ${r.totalParagraphs}`,
    `- Текстовых абзацев: ${r.nonEmptyParagraphs}`,
    `- Слов: ${r.wordCount}`,
    `- Знаков: ${r.charCount}`,
    '',
    '## Расход токенов и время работы ИИ-корректора',
    `- Затраченное время: ${formatDurationRu(manuscript.proofreadingElapsedMs)}`,
    `- Запросов к модели: ${tok.requestsCount}`,
    `- Входные токены (prompt): ${tok.promptTokens.toLocaleString('ru-RU')}`,
    `- Выходные токены (output): ${tok.outputTokens.toLocaleString('ru-RU')}`,
    `- Токены рассуждений (thinking): ${tok.thinkingTokens.toLocaleString('ru-RU')}`,
    `- Всего токенов: ${tok.totalTokens.toLocaleString('ru-RU')}`,
    '',
    '## Автоматическая типографика и оформление',
    `- Кавычки «ёлочки» / „лапки“: ${t.quotesFixed}`,
    `- Длинные тире (—): ${t.emDashesFixed}`,
    `- Короткие тире в диапазонах (–): ${t.enDashesFixed}`,
    `- Соединительные дефисы в словах: ${t.hyphensFixed}`,
    `- Многоточия и спецсимволы (©, ®, ™, ±, ×, №): ${t.ellipsisAndSymbols}`,
    `- Неразрывные пробелы: ${t.nonBreakingSpaces}`,
    `- Чистка пробелов и ручных отступов: ${t.spacingAndIndents}`,
    `- Удалено лишних пустых абзацев: ${t.emptyParagraphsRemoved}`,
    `- Нормализовано отбивок (* * *): ${t.sceneBreaksNormalized}`,
    '',
    '## Сводка по правкам',
    `- Всего зафиксировано правок: ${r.totalEdits} (Типограф: ${r.bySource.typographer}, ИИ-корректор: ${r.bySource.ai})`,
    `- Принято: ${r.acceptedEdits}`,
    `- Отклонено: ${r.rejectedEdits}`,
    `- Отредактировано вручную пользователем (абзацев): ${r.manualEditedParagraphs}`,
    ...Object.entries(r.byCategory).map(
      ([cat, count]) => `- ${EDIT_CATEGORY_LABELS[cat as EditCategory]}: ${count}`
    ),
    '',
    '## Сохранённый авторский стиль',
    `- Всего отмеченных фрагментов: ${r.styleTotal}`,
    ...Object.entries(r.styleByKind).map(
      ([kind, count]) => `- ${STYLE_KIND_LABELS[kind as StyleNoteKind]}: ${count}`
    ),
    '',
  ];

  return lines.join('\n');
}

export async function buildBookReportDocxBuffer(
  manuscript: ManuscriptDocument
): Promise<Buffer> {
  const r = computeBookReportStats(manuscript);
  const t = manuscript.typographyStats;
  const tok = manuscript.tokenUsage;

  const sectionTitle = (title: string) =>
    new Paragraph({
      heading: HeadingLevel.HEADING_1,
      spacing: { before: 240, after: 100 },
      keepNext: true,
      children: [
        new TextRun({
          text: title,
          font: 'Georgia',
          size: 26,
          bold: true,
          color: '14181F',
        }),
      ],
    });

  const statLine = (label: string, value: string | number) =>
    new Paragraph({
      spacing: { after: 60, line: 300 },
      indent: { left: 240 },
      children: [
        new TextRun({
          text: `${label}: `,
          font: 'Georgia',
          size: 22,
          color: '525C6B',
        }),
        new TextRun({
          text: String(value),
          font: 'Georgia',
          size: 22,
          bold: true,
          color: '14181F',
        }),
      ],
    });

  const children: Paragraph[] = [
    new Paragraph({
      heading: HeadingLevel.TITLE,
      spacing: { after: 160 },
      children: [
        new TextRun({
          text: `Отчёт о работе с рукописью`,
          font: 'Georgia',
          size: 34,
          bold: true,
          color: '14181F',
        }),
      ],
    }),
    new Paragraph({
      spacing: { after: 240 },
      children: [
        new TextRun({
          text: `${manuscript.fileName} · ${new Date().toLocaleString('ru-RU')}`,
          font: 'Georgia',
          size: 22,
          color: '525C6B',
        }),
      ],
    }),

    sectionTitle('1. Объём рукописи и прогресс'),
    statLine('Всего абзацев в файле', r.totalParagraphs),
    statLine('Текстовых абзацев вычитано', `${r.doneParagraphs} из ${r.nonEmptyParagraphs}`),
    statLine('Слов', r.wordCount.toLocaleString('ru-RU')),
    statLine('Знаков', r.charCount.toLocaleString('ru-RU')),

    sectionTitle('2. Время и расход токенов'),
    statLine('Затраченное время вычитки', formatDurationRu(manuscript.proofreadingElapsedMs)),
    statLine('Запросов к ИИ-модели', tok.requestsCount),
    statLine('Входные токены (prompt)', tok.promptTokens.toLocaleString('ru-RU')),
    statLine('Выходные токены (output)', tok.outputTokens.toLocaleString('ru-RU')),
    statLine('Токены рассуждений (thinking)', tok.thinkingTokens.toLocaleString('ru-RU')),
    statLine('Всего токенов', tok.totalTokens.toLocaleString('ru-RU')),

    sectionTitle('3. Автоматическая типографика и оформление'),
    statLine('Кавычки «ёлочки» / „лапки“', t.quotesFixed),
    statLine('Длинные тире (—)', t.emDashesFixed),
    statLine('Короткие тире в диапазонах (–)', t.enDashesFixed),
    statLine('Дефисы в составных словах', t.hyphensFixed),
    statLine('Многоточия и спецсимволы (©, ®, ™, ±, ×, №)', t.ellipsisAndSymbols),
    statLine('Неразрывные пробелы', t.nonBreakingSpaces),
    statLine('Лишние пробелы и ручные отступы', t.spacingAndIndents),
    statLine('Удалено лишних пустых абзацев', t.emptyParagraphsRemoved),
    statLine('Нормализовано отбивок (* * *)', t.sceneBreaksNormalized),

    sectionTitle('4. Статистика правок'),
    statLine('Всего правок', `${r.totalEdits} (Типограф: ${r.bySource.typographer}, ИИ-корректор: ${r.bySource.ai})`),
    statLine('Принято правок', r.acceptedEdits),
    statLine('Отклонено правок', r.rejectedEdits),
    statLine('Абзацев с ручной правкой', r.manualEditedParagraphs),
    ...Object.entries(r.byCategory).map(([cat, count]) =>
      statLine(EDIT_CATEGORY_LABELS[cat as EditCategory], count)
    ),

    sectionTitle('5. Сохранённый авторский стиль'),
    statLine('Всего отмеченных приёмов', r.styleTotal),
    ...Object.entries(r.styleByKind).map(([kind, count]) =>
      statLine(STYLE_KIND_LABELS[kind as StyleNoteKind], count)
    ),
  ];

  const doc = new DocxDocument({
    sections: [
      {
        properties: {
          page: {
            margin: { top: 1134, bottom: 1134, left: 1417, right: 1134 },
          },
        },
        children,
      },
    ],
  });

  return await Packer.toBuffer(doc);
}
