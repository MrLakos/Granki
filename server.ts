import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import {
  DEFAULT_PROOFREAD_SETTINGS,
  GrankiProjectFile,
  ManuscriptDocument,
  ManuscriptParagraph,
  ProofreadSettings,
  createEmptyTokenUsage,
  createEmptyTypographyStats,
  stripInlineTags,
} from './src/shared/types.ts';
import {
  buildBookReportDocxBuffer,
  buildBookReportMarkdown,
  buildCorrectedDocxBuffer,
  buildStyleNotesDocxBuffer,
  buildStyleNotesMarkdown,
  createSampleManuscript,
  parseDocxBuffer,
} from './src/server/docxEngine.ts';
import {
  extractEditsFromComparison,
  mergeTypographyStats,
  typographParagraphText,
} from './src/server/typographer.ts';
import { proofreadParagraphBatch } from './src/server/proofreader.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;

interface StoredSession {
  doc: ManuscriptDocument;
  originalBuffer?: Buffer;
  updatedAt: number;
}

interface ActiveJob {
  pauseRequested: boolean;
}

const sessions = new Map<string, StoredSession>();
const activeJobs = new Map<string, ActiveJob>();

// Prune sessions older than 3 hours
setInterval(() => {
  const cutoff = Date.now() - 3 * 60 * 60 * 1000;
  for (const [id, session] of sessions.entries()) {
    if (session.updatedAt < cutoff) {
      sessions.delete(id);
    }
  }
}, 30 * 60 * 1000);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB max DOCX
  },
});

const projectUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 60 * 1024 * 1024, // 60 MB max portable project JSON
  },
});

function sanitizeSettings(raw: unknown): ProofreadSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_PROOFREAD_SETTINGS };
  const obj = raw as Partial<ProofreadSettings>;
  return {
    useAiProofread: obj.useAiProofread ?? DEFAULT_PROOFREAD_SETTINGS.useAiProofread,
    fixTypography: obj.fixTypography ?? DEFAULT_PROOFREAD_SETTINGS.fixTypography,
    fixNonBreakingSpaces:
      obj.fixNonBreakingSpaces ?? DEFAULT_PROOFREAD_SETTINGS.fixNonBreakingSpaces,
    fixFormatting: obj.fixFormatting ?? DEFAULT_PROOFREAD_SETTINGS.fixFormatting,
    restoreYo: obj.restoreYo ?? DEFAULT_PROOFREAD_SETTINGS.restoreYo,
    docxLayoutPreset:
      obj.docxLayoutPreset === 'preserve' ? 'preserve' : 'publishing',
    authorStyleNotes:
      typeof obj.authorStyleNotes === 'string' ? obj.authorStyleNotes : '',
    protectedTerms: Array.isArray(obj.protectedTerms)
      ? obj.protectedTerms.filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
      : [],
  };
}

function recomputeFinalTextFromEdits(para: ManuscriptParagraph): string {
  // Start from originalText and apply accepted edits or keep finalText if manually edited
  if (para.manuallyEdited) return para.finalText;

  const typographerAccepted = para.edits
    .filter((e) => e.source === 'typographer')
    .some((e) => e.status === 'accepted');
  const aiEdits = para.edits.filter((e) => e.source === 'ai');

  // If all AI edits are accepted and typographer is accepted -> aiCorrectedText
  const allAiAccepted = aiEdits.every((e) => e.status === 'accepted');
  const allAiRejected = aiEdits.every((e) => e.status === 'rejected');
  const allTypoRejected = para.edits
    .filter((e) => e.source === 'typographer')
    .every((e) => e.status === 'rejected');

  if (para.edits.length === 0) {
    return para.aiCorrectedText;
  }

  if (allAiAccepted && (typographerAccepted || para.edits.filter((e) => e.source === 'typographer').length === 0)) {
    return para.aiCorrectedText;
  }

  if (allTypoRejected && allAiRejected) {
    return para.originalText;
  }

  if (allAiRejected) {
    return para.typographedText;
  }

  // Selective edit reconstruction on plain text (or fallback to string replacement)
  let result = para.originalText;
  // First decide base (typographed vs original)
  const typoEdits = para.edits.filter((e) => e.source === 'typographer');
  if (typoEdits.length > 0 && typoEdits.every((e) => e.status === 'accepted')) {
    result = para.typographedText;
  } else if (typoEdits.length > 0) {
    for (const edit of typoEdits) {
      if (edit.status === 'accepted' && edit.before) {
        result = result.replace(edit.before, edit.after);
      }
    }
  }

  for (const edit of aiEdits) {
    if (edit.status === 'accepted' && edit.before !== edit.after) {
      if (edit.before && result.includes(edit.before)) {
        result = result.replace(edit.before, edit.after);
      }
    }
  }

  return result;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '50mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Upload DOCX manuscript
  app.post('/api/manuscript/upload', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'Файл DOCX не передан.' });
        return;
      }

      // Decode UTF-8 filename properly if multer latin1-encoded it
      const rawName = req.file.originalname || 'manuscript.docx';
      const decodedName = Buffer.from(rawName, 'latin1').toString('utf8');
      const fileName = /[\u0400-\u04FF]/.test(decodedName) ? decodedName : rawName;

      let settings = { ...DEFAULT_PROOFREAD_SETTINGS };
      if (req.body?.settings) {
        try {
          settings = sanitizeSettings(JSON.parse(req.body.settings));
        } catch {
          // ignore malformed settings JSON
        }
      }

      const sessionId = crypto.randomUUID();
      const doc = await parseDocxBuffer(req.file.buffer, fileName, sessionId, settings);

      sessions.set(sessionId, {
        doc,
        originalBuffer: req.file.buffer,
        updatedAt: Date.now(),
      });

      res.json(doc);
    } catch (error) {
      console.error('Upload error:', error);
      res.status(400).json({
        error:
          error instanceof Error
            ? error.message
            : 'Не удалось прочитать DOCX-файл.',
      });
    }
  });

  // Load built-in sample manuscript
  app.post('/api/manuscript/sample', (req, res) => {
    const settings = sanitizeSettings(req.body?.settings);
    const sessionId = `sample-${crypto.randomUUID().slice(0, 8)}`;
    const doc = createSampleManuscript(settings);
    doc.sessionId = sessionId;

    sessions.set(sessionId, {
      doc,
      updatedAt: Date.now(),
    });

    res.json(doc);
  });

  // Re-run deterministic typography when settings change
  app.post('/api/manuscript/retypograph', (req, res) => {
    const { sessionId, settings: rawSettings } = req.body as {
      sessionId?: string;
      settings?: ProofreadSettings;
    };

    if (!sessionId || !sessions.has(sessionId)) {
      res.status(404).json({ error: 'Сессия рукописи не найдена. Загрузите файл заново.' });
      return;
    }

    const session = sessions.get(sessionId)!;
    const settings = sanitizeSettings(rawSettings);
    session.doc.settings = settings;

    let aggregateStats = createEmptyTypographyStats();
    let previousWasBlank = false;

    session.doc.paragraphs = session.doc.paragraphs.map((para) => {
      const isBlank = para.role === 'empty';
      const isBlankRedundant = isBlank && previousWasBlank;
      previousWasBlank = isBlank;

      if (isBlankRedundant && settings.fixFormatting) {
        aggregateStats.emptyParagraphsRemoved++;
      }

      const { text: typographedText, stats } = typographParagraphText(
        para.originalText,
        para.role,
        settings
      );
      aggregateStats = mergeTypographyStats(aggregateStats, stats);

      const typoEdits = extractEditsFromComparison(
        para.id,
        para.originalText,
        typographedText,
        'typographer',
        'typography'
      );

      const aiEdits = para.edits.filter((e) => e.source === 'ai');
      const nextPara: ManuscriptParagraph = {
        ...para,
        isBlankRedundant,
        typographedText,
        aiCorrectedText: aiEdits.length > 0 ? para.aiCorrectedText : typographedText,
        edits: [...typoEdits, ...aiEdits],
        status: isBlank || para.role === 'scene_break' ? 'done' : aiEdits.length > 0 ? 'done' : 'typographed',
      };
      nextPara.finalText = recomputeFinalTextFromEdits(nextPara);
      return nextPara;
    });

    session.doc.typographyStats = aggregateStats;
    session.updatedAt = Date.now();
    res.json(session.doc);
  });

  // Pause active proofreading job cleanly between batches
  app.post('/api/manuscript/:sessionId/pause', (req, res) => {
    const { sessionId } = req.params;
    const job = activeJobs.get(sessionId);
    if (job) {
      job.pauseRequested = true;
    }
    res.json({ ok: true, pausing: Boolean(job) });
  });

  // Stream Gemini literary proofreading progress (SSE) with token tracking, ETA, and pause support
  app.post('/api/manuscript/proofread', async (req, res) => {
    const {
      sessionId,
      settings: rawSettings,
      restartFromBeginning,
    } = req.body as {
      sessionId?: string;
      settings?: ProofreadSettings;
      restartFromBeginning?: boolean;
    };

    if (!sessionId || !sessions.has(sessionId)) {
      res.status(404).json({ error: 'Сессия рукописи не найдена. Загрузите файл заново.' });
      return;
    }

    const session = sessions.get(sessionId)!;
    const settings = sanitizeSettings(rawSettings);
    session.doc.settings = settings;
    if (!session.doc.tokenUsage) {
      session.doc.tokenUsage = createEmptyTokenUsage();
    }
    if (typeof session.doc.proofreadingElapsedMs !== 'number') {
      session.doc.proofreadingElapsedMs = 0;
    }
    session.updatedAt = Date.now();

    const job: ActiveJob = { pauseRequested: false };
    activeJobs.set(sessionId, job);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    res.on('close', () => {
      if (!res.writableEnded) {
        job.pauseRequested = true;
      }
    });

    const sendEvent = (event: Record<string, unknown>) => {
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      }
    };

    const runStartedAt = Date.now();
    const baseElapsedMs = session.doc.proofreadingElapsedMs;

    try {
      if (restartFromBeginning) {
        session.doc.proofreadCompleted = false;
        session.doc.proofreadingElapsedMs = 0;
        for (const p of session.doc.paragraphs) {
          if (p.role !== 'empty' && p.role !== 'scene_break') {
            p.status = 'typographed';
            p.aiCorrectedText = p.typographedText;
            p.edits = p.edits.filter((e) => e.source === 'typographer');
            p.preservedStyleNotes = [];
            p.manuallyEdited = false;
            p.finalText = recomputeFinalTextFromEdits(p);
          }
        }
      }

      const allNonEmpty = session.doc.paragraphs.filter(
        (p) =>
          p.role !== 'empty' &&
          p.role !== 'scene_break' &&
          stripInlineTags(p.typographedText).trim().length > 0
      );
      const pendingOnly = allNonEmpty.filter((p) => p.status !== 'done');
      const targetParagraphs = pendingOnly.length > 0 ? pendingOnly : allNonEmpty;
      const alreadyDoneCount = allNonEmpty.length - targetParagraphs.length;

      if (!settings.useAiProofread || targetParagraphs.length === 0) {
        for (const p of session.doc.paragraphs) {
          p.status = 'done';
          p.finalText = recomputeFinalTextFromEdits(p);
        }
        session.doc.proofreadCompleted = settings.useAiProofread;
        sendEvent({
          type: 'done',
          doc: session.doc,
        });
        res.end();
        return;
      }

      // Group into batches of up to 8 paragraphs or ~3500 chars
      const batches: ManuscriptParagraph[][] = [];
      let currentBatch: ManuscriptParagraph[] = [];
      let currentChars = 0;

      for (const p of targetParagraphs) {
        const len = p.typographedText.length;
        if (currentBatch.length >= 8 || (currentBatch.length > 0 && currentChars + len > 3500)) {
          batches.push(currentBatch);
          currentBatch = [];
          currentChars = 0;
        }
        currentBatch.push(p);
        currentChars += len;
      }
      if (currentBatch.length > 0) {
        batches.push(currentBatch);
      }

      const totalCharsInRun = targetParagraphs.reduce(
        (acc, p) => acc + stripInlineTags(p.typographedText).length,
        0
      );

      sendEvent({
        type: 'start',
        totalBatches: batches.length,
        totalParagraphs: allNonEmpty.length,
        processedCount: alreadyDoneCount,
        tokenUsage: session.doc.tokenUsage,
        elapsedMs: session.doc.proofreadingElapsedMs,
      });

      let processedInRun = 0;
      let charsDoneInRun = 0;
      let contextTail = '';

      // Restore context tail from last already-done paragraph if resuming
      if (alreadyDoneCount > 0 && targetParagraphs.length > 0) {
        const firstPendingIdx = targetParagraphs[0].index;
        const prevDone = [...session.doc.paragraphs]
          .reverse()
          .find((p) => p.index < firstPendingIdx && p.status === 'done' && p.role !== 'empty');
        if (prevDone) {
          contextTail = stripInlineTags(prevDone.aiCorrectedText).slice(-280);
        }
      }

      for (let bIdx = 0; bIdx < batches.length; bIdx++) {
        if (job.pauseRequested) {
          session.doc.proofreadingElapsedMs =
            (restartFromBeginning ? 0 : baseElapsedMs) + (Date.now() - runStartedAt);
          session.updatedAt = Date.now();
          sendEvent({
            type: 'paused',
            doc: session.doc,
          });
          res.end();
          return;
        }

        const batch = batches[bIdx];
        const batchIds = batch.map((p) => p.id);

        sendEvent({
          type: 'batch_start',
          batchIndex: bIdx,
          totalBatches: batches.length,
          paragraphIds: batchIds,
        });

        const { results, tokenUsage: batchTokens } = await proofreadParagraphBatch(
          batch,
          contextTail,
          settings
        );

        session.doc.tokenUsage = {
          promptTokens: session.doc.tokenUsage.promptTokens + batchTokens.promptTokens,
          outputTokens: session.doc.tokenUsage.outputTokens + batchTokens.outputTokens,
          thinkingTokens: session.doc.tokenUsage.thinkingTokens + batchTokens.thinkingTokens,
          totalTokens: session.doc.tokenUsage.totalTokens + batchTokens.totalTokens,
          requestsCount: session.doc.tokenUsage.requestsCount + batchTokens.requestsCount,
        };

        const runElapsedMs = Date.now() - runStartedAt;
        session.doc.proofreadingElapsedMs =
          (restartFromBeginning ? 0 : baseElapsedMs) + runElapsedMs;

        for (const result of results) {
          const target = session.doc.paragraphs.find((p) => p.id === result.id);
          if (target) {
            target.aiCorrectedText = result.correctedText;
            target.edits = result.edits;
            target.preservedStyleNotes = result.preservedStyleNotes;
            target.manuallyEdited = false;
            target.finalText = recomputeFinalTextFromEdits(target);
            target.status = 'done';
            processedInRun++;
            charsDoneInRun += stripInlineTags(target.typographedText).length;
          }
        }

        const remainingChars = Math.max(0, totalCharsInRun - charsDoneInRun);
        const estimatedRemainingMs =
          charsDoneInRun > 0 && remainingChars > 0
            ? Math.round((runElapsedMs / charsDoneInRun) * remainingChars)
            : 0;

        for (const result of results) {
          const target = session.doc.paragraphs.find((p) => p.id === result.id);
          if (target) {
            sendEvent({
              type: 'paragraph_done',
              paragraph: target,
              processedCount: alreadyDoneCount + processedInRun,
              totalParagraphs: allNonEmpty.length,
              tokenUsage: session.doc.tokenUsage,
              elapsedMs: session.doc.proofreadingElapsedMs,
              estimatedRemainingMs,
            });
          }
        }

        const lastPara = batch[batch.length - 1];
        if (lastPara) {
          contextTail = stripInlineTags(lastPara.aiCorrectedText).slice(-280);
        }

        if (job.pauseRequested) {
          session.updatedAt = Date.now();
          sendEvent({
            type: 'paused',
            doc: session.doc,
          });
          res.end();
          return;
        }
      }

      session.doc.proofreadCompleted = true;
      session.updatedAt = Date.now();
      sendEvent({
        type: 'done',
        doc: session.doc,
      });
      res.end();
    } catch (error) {
      console.error('Proofread stream error:', error);
      session.doc.proofreadingElapsedMs =
        (restartFromBeginning ? 0 : baseElapsedMs) + (Date.now() - runStartedAt);
      for (const p of session.doc.paragraphs) {
        if (p.status === 'proofreading') {
          p.status = 'typographed';
        }
      }
      sendEvent({
        type: 'error',
        error:
          error instanceof Error
            ? error.message
            : 'Произошла ошибка при корректуре рукописи.',
        doc: session.doc,
      });
      res.end();
    } finally {
      activeJobs.delete(sessionId);
    }
  });

  // Update individual edit status or manual paragraph text
  app.patch('/api/manuscript/:sessionId/paragraph/:paragraphId', (req, res) => {
    const { sessionId, paragraphId } = req.params;
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Сессия не найдена.' });
      return;
    }

    const para = session.doc.paragraphs.find((p) => p.id === paragraphId);
    if (!para) {
      res.status(404).json({ error: 'Абзац не найден.' });
      return;
    }

    const { editId, status, manualText } = req.body as {
      editId?: string;
      status?: 'accepted' | 'rejected';
      manualText?: string;
    };

    if (typeof manualText === 'string') {
      para.finalText = manualText;
      para.manuallyEdited = true;
    } else if (editId && (status === 'accepted' || status === 'rejected')) {
      para.manuallyEdited = false;
      para.edits = para.edits.map((e) => (e.id === editId ? { ...e, status } : e));
      para.finalText = recomputeFinalTextFromEdits(para);
    }

    session.updatedAt = Date.now();
    res.json({ paragraph: para });
  });

  // Bulk accept or reject edits
  app.post('/api/manuscript/:sessionId/bulk-edits', (req, res) => {
    const { sessionId } = req.params;
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Сессия не найдена.' });
      return;
    }

    const { status, source } = req.body as {
      status: 'accepted' | 'rejected';
      source?: 'all' | 'ai' | 'typographer';
    };

    for (const para of session.doc.paragraphs) {
      if (para.edits.length === 0) continue;
      para.manuallyEdited = false;
      para.edits = para.edits.map((e) => {
        if (!source || source === 'all' || e.source === source) {
          return { ...e, status };
        }
        return e;
      });
      para.finalText = recomputeFinalTextFromEdits(para);
    }

    session.updatedAt = Date.now();
    res.json({ doc: session.doc });
  });

  // Export final corrected DOCX
  app.post('/api/manuscript/:sessionId/export', async (req, res) => {
    try {
      const { sessionId } = req.params;
      const session = sessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Сессия не найдена.' });
        return;
      }

      if (req.body?.settings) {
        session.doc.settings = sanitizeSettings(req.body.settings);
      }

      const buffer = await buildCorrectedDocxBuffer(session.doc, session.originalBuffer);
      const baseName = session.doc.fileName.replace(/\.docx$/i, '');
      const suffix = session.doc.proofreadCompleted ? 'вычитано' : 'типографика';
      const outputName = `${baseName}_${suffix}.docx`;
      const encodedName = encodeURIComponent(outputName);

      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="corrected.docx"; filename*=UTF-8''${encodedName}`
      );
      res.send(buffer);
    } catch (error) {
      console.error('Export DOCX error:', error);
      res.status(500).json({
        error:
          error instanceof Error ? error.message : 'Не удалось сформировать DOCX.',
      });
    }
  });

  // Export preserved style & editorial comments (.docx or .md)
  app.get('/api/manuscript/:sessionId/style-export', async (req, res) => {
    try {
      const { sessionId } = req.params;
      const session = sessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Сессия не найдена.' });
        return;
      }

      const format = req.query.format === 'md' ? 'md' : 'docx';
      const baseName = session.doc.fileName.replace(/\.docx$/i, '');

      if (format === 'md') {
        const md = buildStyleNotesMarkdown(session.doc);
        const encodedName = encodeURIComponent(`${baseName}_стиль.md`);
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="style.md"; filename*=UTF-8''${encodedName}`
        );
        res.send(md);
      } else {
        const buffer = await buildStyleNotesDocxBuffer(session.doc);
        const encodedName = encodeURIComponent(`${baseName}_стиль.docx`);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="style.docx"; filename*=UTF-8''${encodedName}`
        );
        res.send(buffer);
      }
    } catch (error) {
      console.error('Export style error:', error);
      res.status(500).json({ error: 'Не удалось выгрузить карту стиля.' });
    }
  });

  // Export generalized book statistics report (.docx or .md)
  app.get('/api/manuscript/:sessionId/report-export', async (req, res) => {
    try {
      const { sessionId } = req.params;
      const session = sessions.get(sessionId);
      if (!session) {
        res.status(404).json({ error: 'Сессия не найдена.' });
        return;
      }

      const format = req.query.format === 'md' ? 'md' : 'docx';
      const baseName = session.doc.fileName.replace(/\.docx$/i, '');

      if (format === 'md') {
        const md = buildBookReportMarkdown(session.doc);
        const encodedName = encodeURIComponent(`${baseName}_отчет.md`);
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="report.md"; filename*=UTF-8''${encodedName}`
        );
        res.send(md);
      } else {
        const buffer = await buildBookReportDocxBuffer(session.doc);
        const encodedName = encodeURIComponent(`${baseName}_отчет.docx`);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="report.docx"; filename*=UTF-8''${encodedName}`
        );
        res.send(buffer);
      }
    } catch (error) {
      console.error('Export report error:', error);
      res.status(500).json({ error: 'Не удалось сформировать отчёт.' });
    }
  });

  // Save portable project file (.granki.json) to resume work later
  app.get('/api/manuscript/:sessionId/project', (req, res) => {
    const { sessionId } = req.params;
    const session = sessions.get(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Сессия не найдена.' });
      return;
    }

    const projectPayload: GrankiProjectFile = {
      format: 'granki-project-v1',
      savedAt: new Date().toISOString(),
      doc: session.doc,
      originalDocxBase64: session.originalBuffer
        ? session.originalBuffer.toString('base64')
        : undefined,
    };

    const baseName = session.doc.fileName.replace(/\.docx$/i, '');
    const encodedName = encodeURIComponent(`${baseName}.granki.json`);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="project.granki.json"; filename*=UTF-8''${encodedName}`
    );
    res.send(JSON.stringify(projectPayload));
  });

  // Load saved portable project (.granki.json)
  app.post(
    '/api/manuscript/project/load',
    projectUpload.single('file'),
    (req, res) => {
      try {
        let parsed: GrankiProjectFile | null = null;
        if (req.file) {
          parsed = JSON.parse(req.file.buffer.toString('utf8')) as GrankiProjectFile;
        } else if (req.body && req.body.format === 'granki-project-v1') {
          parsed = req.body as GrankiProjectFile;
        }

        if (!parsed || parsed.format !== 'granki-project-v1' || !parsed.doc) {
          res.status(400).json({
            error:
              'Неверный формат файла проекта. Выберите файл .granki.json, сохранённый в «Гранках».',
          });
          return;
        }

        const newSessionId = crypto.randomUUID();
        const restoredDoc: ManuscriptDocument = {
          ...parsed.doc,
          sessionId: newSessionId,
          tokenUsage: parsed.doc.tokenUsage ?? createEmptyTokenUsage(),
          proofreadingElapsedMs: parsed.doc.proofreadingElapsedMs ?? 0,
          settings: sanitizeSettings(parsed.doc.settings),
          paragraphs: (parsed.doc.paragraphs ?? []).map((p) => ({
            ...p,
            status: p.status === 'proofreading' ? 'typographed' : p.status,
          })),
        };

        const originalBuffer = parsed.originalDocxBase64
          ? Buffer.from(parsed.originalDocxBase64, 'base64')
          : undefined;

        sessions.set(newSessionId, {
          doc: restoredDoc,
          originalBuffer,
          updatedAt: Date.now(),
        });

        res.json(restoredDoc);
      } catch (error) {
        console.error('Project load error:', error);
        res.status(400).json({
          error: 'Не удалось прочитать файл проекта. Проверьте, что файл не повреждён.',
        });
      }
    }
  );

  // Vite middleware in dev, static dist in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Гранки server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
