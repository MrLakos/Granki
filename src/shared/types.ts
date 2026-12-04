export type ParagraphRole =
  | 'title'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'epigraph'
  | 'dialogue'
  | 'scene_break'
  | 'list_item'
  | 'body'
  | 'empty';

export type EditCategory =
  | 'orthography'
  | 'punctuation'
  | 'grammar'
  | 'typography'
  | 'formatting';

export interface EditItem {
  id: string;
  paragraphId: string;
  category: EditCategory;
  before: string;
  after: string;
  reason: string;
  source: 'typographer' | 'ai';
  status: 'accepted' | 'rejected';
}

export type StyleNoteKind =
  | 'character_speech'
  | 'author_neologism'
  | 'expressive_syntax'
  | 'dialect_archaic';

export interface PreservedStyleNote {
  id: string;
  paragraphId: string;
  fragment: string;
  explanation: string;
  kind: StyleNoteKind;
}

export interface TypographyStats {
  quotesFixed: number;
  emDashesFixed: number;
  enDashesFixed: number;
  hyphensFixed: number;
  ellipsisAndSymbols: number;
  nonBreakingSpaces: number;
  spacingAndIndents: number;
  emptyParagraphsRemoved: number;
  sceneBreaksNormalized: number;
}

export interface ProofreadSettings {
  useAiProofread: boolean;
  fixTypography: boolean;
  fixNonBreakingSpaces: boolean;
  fixFormatting: boolean;
  restoreYo: boolean;
  docxLayoutPreset: 'preserve' | 'publishing';
  authorStyleNotes: string;
  protectedTerms: string[];
}

export interface ManuscriptParagraph {
  id: string;
  index: number;
  role: ParagraphRole;
  styleId?: string;
  alignment?: string;
  hasMixedInlineFormatting: boolean;
  isBlankRedundant: boolean;
  hasLeadingManualIndent: boolean;
  originalText: string;
  typographedText: string;
  aiCorrectedText: string;
  finalText: string;
  manuallyEdited?: boolean;
  edits: EditItem[];
  preservedStyleNotes: PreservedStyleNote[];
  status: 'pending' | 'typographed' | 'proofreading' | 'done' | 'error';
}

export interface TokenUsageStats {
  promptTokens: number;
  outputTokens: number;
  thinkingTokens: number;
  totalTokens: number;
  requestsCount: number;
}

export interface ManuscriptDocument {
  sessionId: string;
  fileName: string;
  uploadedAt: string;
  totalParagraphs: number;
  wordCount: number;
  charCount: number;
  paragraphs: ManuscriptParagraph[];
  typographyStats: TypographyStats;
  tokenUsage: TokenUsageStats;
  proofreadingElapsedMs: number;
  settings: ProofreadSettings;
  isSample?: boolean;
  proofreadCompleted?: boolean;
}

export interface GrankiProjectFile {
  format: 'granki-project-v1';
  savedAt: string;
  doc: ManuscriptDocument;
  originalDocxBase64?: string;
}

export const DEFAULT_PROOFREAD_SETTINGS: ProofreadSettings = {
  useAiProofread: true,
  fixTypography: true,
  fixNonBreakingSpaces: true,
  fixFormatting: true,
  restoreYo: false,
  docxLayoutPreset: 'publishing',
  authorStyleNotes: '',
  protectedTerms: [],
};

export function createEmptyTypographyStats(): TypographyStats {
  return {
    quotesFixed: 0,
    emDashesFixed: 0,
    enDashesFixed: 0,
    hyphensFixed: 0,
    ellipsisAndSymbols: 0,
    nonBreakingSpaces: 0,
    spacingAndIndents: 0,
    emptyParagraphsRemoved: 0,
    sceneBreaksNormalized: 0,
  };
}

export function createEmptyTokenUsage(): TokenUsageStats {
  return {
    promptTokens: 0,
    outputTokens: 0,
    thinkingTokens: 0,
    totalTokens: 0,
    requestsCount: 0,
  };
}

export function stripInlineTags(text: string): string {
  return text.replace(/<\/?(?:b|i|u)>/g, '');
}
