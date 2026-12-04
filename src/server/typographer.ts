import { diffWordsWithSpace } from 'diff';
import {
  EditCategory,
  EditItem,
  ParagraphRole,
  ProofreadSettings,
  TypographyStats,
  createEmptyTypographyStats,
  stripInlineTags,
} from '../shared/types.ts';

interface TokenSegment {
  type: 'tag' | 'text';
  value: string;
}

const SHORT_PREPOSITIONS = new Set([
  'а', 'б', 'в', 'ж', 'з', 'и', 'к', 'о', 'с', 'у', 'я',
  'бы', 'во', 'да', 'до', 'же', 'за', 'из', 'ко', 'ли', 'ль',
  'на', 'не', 'ни', 'но', 'об', 'от', 'по', 'со', 'то', 'уж',
  'А', 'Б', 'В', 'И', 'К', 'О', 'С', 'У', 'Я',
  'Во', 'Да', 'До', 'За', 'Из', 'Ко', 'На', 'Не', 'Ни', 'Но', 'Об', 'От', 'По', 'Со', 'Уж',
]);

const POST_PARTICLES = new Set(['бы', 'б', 'же', 'ж', 'ли', 'ль']);

function splitMarkupTokens(input: string): TokenSegment[] {
  const regex = /(<\/?(?:b|i|u)>)/g;
  const parts: TokenSegment[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', value: input.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'tag', value: match[1] });
    lastIndex = regex.lastIndex;
  }
  if (lastIndex < input.length) {
    parts.push({ type: 'text', value: input.slice(lastIndex) });
  }
  return parts;
}

export function isSceneBreakText(raw: string): boolean {
  const plain = stripInlineTags(raw).trim();
  if (!plain) return false;
  return /^(?:[*＊•·\-—–~#]\s*){2,12}$/.test(plain);
}

export function detectParagraphRole(
  rawText: string,
  styleId?: string,
  alignment?: string,
  index?: number
): ParagraphRole {
  const plain = stripInlineTags(rawText).trim();
  if (!plain) return 'empty';
  if (isSceneBreakText(plain)) return 'scene_break';

  const style = (styleId || '').toLowerCase();
  if (style.includes('title') || style === 'заголовок') return 'title';
  if (style.includes('heading1') || style === '1' || style.includes('заголовок1')) return 'heading1';
  if (style.includes('heading2') || style === '2' || style.includes('заголовок2')) return 'heading2';
  if (style.includes('heading3') || style === '3' || style.includes('заголовок3')) return 'heading3';
  if (style.includes('quote') || style.includes('epigraph') || style.includes('цитата')) return 'epigraph';
  if (style.includes('list') || style.includes('список')) return 'list_item';

  // Heuristic detection for unstyled manuscripts
  if (
    index !== undefined &&
    index <= 2 &&
    plain.length <= 90 &&
    !/[.!?…]$/.test(plain) &&
    !/^[-–—]/.test(plain)
  ) {
    if (alignment === 'center' && index === 0) return 'title';
  }

  if (
    /^(?:глава|часть|пролог|эпилог|акт|действие|раздел|книга)\b/i.test(plain) &&
    plain.length <= 100 &&
    !/[;]$/.test(plain)
  ) {
    return /^часть\b|^книга\b/i.test(plain) ? 'heading1' : 'heading2';
  }

  if (alignment === 'right' && plain.length < 320 && !/^[-–—]/.test(plain)) {
    return 'epigraph';
  }

  if (/^\s*[-–—]\s+/.test(plain)) {
    return 'dialogue';
  }

  return 'body';
}

function applyQuoteRules(text: string, stats: TypographyStats): string {
  // Replace << and >> first
  let out = text.replace(/<<\s*/g, () => {
    stats.quotesFixed++;
    return '«';
  }).replace(/\s*>>/g, () => {
    stats.quotesFixed++;
    return '»';
  });

  // Track depth of quotes across straight/curly quotes to convert outer to «...» and inner to „...“
  const quoteChars = new Set(['"', '“', '”', '„']);
  let depth = 0;
  let result = '';

  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    if (ch === '«') {
      depth++;
      result += ch;
      continue;
    }
    if (ch === '»') {
      depth = Math.max(0, depth - 1);
      result += ch;
      continue;
    }
    if (!quoteChars.has(ch)) {
      result += ch;
      continue;
    }

    const prev = i > 0 ? out[i - 1] : '';
    const next = i + 1 < out.length ? out[i + 1] : '';

    // Determine whether this quote is opening or closing
    const prevIsSpaceOrStart = !prev || /[\s(\[{—–\-\n«„]/.test(prev);
    const nextIsWordOrQuote = !!next && !/[\s.,!?;:)\]}\n»“”]/.test(next);

    let isOpening: boolean;
    if (ch === '“' || ch === '„') {
      isOpening = nextIsWordOrQuote || prevIsSpaceOrStart;
    } else if (ch === '”') {
      isOpening = false;
    } else {
      // Straight "
      if (depth === 0) {
        isOpening = prevIsSpaceOrStart && nextIsWordOrQuote;
      } else {
        isOpening = prevIsSpaceOrStart && nextIsWordOrQuote;
      }
    }

    stats.quotesFixed++;
    if (isOpening) {
      if (depth === 0) {
        result += '«';
      } else {
        result += '„';
      }
      depth++;
    } else {
      depth = Math.max(0, depth - 1);
      if (depth === 0) {
        result += '»';
      } else {
        result += '“';
      }
    }
  }

  // Clean accidental space just inside chevrons: « слово » -> «слово»
  out = result
    .replace(/«\s+([^\s»])/g, '«$1')
    .replace(/([^\s«])\s+»/g, '$1»');

  return out;
}

function applySpecialSymbols(text: string, stats: TypographyStats): string {
  let out = text;

  // Copyright / Trademark / Registered / Plus-minus
  out = out.replace(/\([cсCС]\)/g, () => {
    stats.ellipsisAndSymbols++;
    return '©';
  });
  out = out.replace(/\([rR]\)/g, () => {
    stats.ellipsisAndSymbols++;
    return '®';
  });
  out = out.replace(/\([tT][mM]\)/g, () => {
    stats.ellipsisAndSymbols++;
    return '™';
  });
  out = out.replace(/\+-|-\+/g, () => {
    stats.ellipsisAndSymbols++;
    return '±';
  });

  // Ellipsis: preserve !.. and ?.. in Russian literary prose, convert ... or …. to …
  out = out.replace(/([!?])\.\.+/g, '$1..');
  out = out.replace(/(?<![!?])\.{3,}/g, () => {
    stats.ellipsisAndSymbols++;
    return '…';
  });
  out = out.replace(/…\.+/g, () => {
    stats.ellipsisAndSymbols++;
    return '…';
  });

  // Dimension multiplication sign between numbers: 10x20 or 10 x 20
  out = out.replace(/(\d)\s*[xх]\s*(\d)/gi, (_, a, b) => {
    stats.ellipsisAndSymbols++;
    return `${a}×${b}`;
  });

  // Numero sign spacing: №5 -> № 5
  out = out.replace(/№\s*(\d)/g, (_, num) => {
    stats.ellipsisAndSymbols++;
    return `№\u00A0${num}`;
  });

  return out;
}

function applyDashAndHyphenRules(
  text: string,
  role: ParagraphRole,
  useNbsp: boolean,
  stats: TypographyStats
): string {
  let out = text;
  const dashSpace = useNbsp ? '\u00A0' : ' ';

  // 1. Multiple hyphens (-- or ---) -> em-dash
  out = out.replace(/(^|\s)-{2,3}(\s|$)/g, (_, pre, post) => {
    stats.emDashesFixed++;
    return `${pre}—${post}`;
  });

  // 2. Numeric and Roman numeral ranges: 1941-1945, 10 - 15 -> 1941–1945 (en-dash)
  out = out.replace(/(\b\d{1,4})\s*[-—]\s*(\d{1,4}\b)/g, (match, a, b) => {
    // Avoid turning phone numbers with multiple groups or negative numbers; focus on pairs
    if (match.includes('–')) return match;
    stats.enDashesFixed++;
    return `${a}–${b}`;
  });
  out = out.replace(/\b([IVXLCDM]{1,6})\s*[-—]\s*([IVXLCDM]{1,6})\b/g, (_, a, b) => {
    stats.enDashesFixed++;
    return `${a}–${b}`;
  });

  // 3. Spaced hyphen inside compound Russian words: "кое - как", "по - прежнему", "кто - то", "из - за", "из - под"
  out = out.replace(
    /(^|[^а-яёА-ЯЁa-zA-Z0-9])(кое|по|из|кто|что|где|куда|откуда|как|какой|чей|сколько|когда|почему|зачем|либо|нибудь|то|таки|все|всё)\s+[-–]\s+([а-яёА-ЯЁ]{2,})(?=$|[^а-яёА-ЯЁa-zA-Z0-9])/gi,
    (_, pre, left, right) => {
      stats.hyphensFixed++;
      return `${pre}${left}-${right}`;
    }
  );
  out = out.replace(
    /(^|[^а-яёА-ЯЁa-zA-Z0-9])([а-яёА-ЯЁ]{2,})\s+[-–]\s+(то|либо|нибудь|таки|ка|де|с)(?=$|[^а-яёА-ЯЁa-zA-Z0-9])/gi,
    (_, pre, left, right) => {
      stats.hyphensFixed++;
      return `${pre}${left}-${right}`;
    }
  );

  // 4. Dialogue start at beginning of paragraph: "- Привет" or "– Привет" or "—  Привет"
  if (role === 'dialogue' || /^\s*[-–—]\s+/.test(out)) {
    out = out.replace(/^\s*[-–—]\s+/, (match) => {
      if (match !== `—${dashSpace}`) {
        stats.emDashesFixed++;
      }
      return `—${dashSpace}`;
    });
  }

  // 5. Dialogue continuation inside line: `» - сказал он` or `. — сказал` or `, - ответил`
  out = out.replace(/([».,!?…])\s+[-–—]\s+/g, (_, punct) => {
    stats.emDashesFixed++;
    return `${punct}${dashSpace}— `;
  });

  // 6. Mid-sentence spaced hyphen/en-dash -> non-breaking space + em-dash + space
  out = out.replace(/(\S)\s+[-–—]\s+(\S)/g, (_, left, right) => {
    stats.emDashesFixed++;
    return `${left}${dashSpace}— ${right}`;
  });

  // 7. Missing space around em-dash between Cyrillic/Latin words (e.g. "слово—слово" -> "слово — слово")
  out = out.replace(/([а-яёА-ЯЁa-zA-Z».,!?…])—([а-яёА-ЯЁa-zA-Z«])/g, (_, left, right) => {
    stats.emDashesFixed++;
    return `${left}${dashSpace}— ${right}`;
  });

  return out;
}

function applySpacingAndPunctuationRules(text: string, stats: TypographyStats): string {
  let out = text;

  // Strip leading manual whitespace/tabs
  if (/^[ \t\u00A0]+/.test(out)) {
    out = out.replace(/^[ \t\u00A0]+/, '');
    stats.spacingAndIndents++;
  }

  // Strip trailing whitespace
  if (/[ \t\u00A0]+$/.test(out)) {
    out = out.replace(/[ \t\u00A0]+$/, '');
    stats.spacingAndIndents++;
  }

  // Collapse multiple horizontal spaces or tabs inside line
  out = out.replace(/[ \t]{2,}/g, () => {
    stats.spacingAndIndents++;
    return ' ';
  });

  // Remove stray spaces BEFORE punctuation (except em-dash)
  out = out.replace(/\s+([,.;:!?…»)])/g, (_, p) => {
    stats.spacingAndIndents++;
    return p;
  });

  // Remove space AFTER opening parenthesis
  out = out.replace(/\(\s+/g, () => {
    stats.spacingAndIndents++;
    return '(';
  });

  // Ensure space AFTER comma, semicolon, colon (not in time like 12:30 or decimals like 3,14), !, ?, … when followed by a letter/quote
  out = out.replace(/([,;!?…])([А-ЯЁа-яёA-Za-z«„(])/g, (_, punct, next) => {
    stats.spacingAndIndents++;
    return `${punct} ${next}`;
  });

  out = out.replace(/(:)([А-ЯЁа-яёA-Za-z«„(])/g, (_, punct, next) => {
    stats.spacingAndIndents++;
    return `${punct} ${next}`;
  });

  // Period followed immediately by Cyrillic capital or lowercase word (except standard abbreviations like т.д., т.е., т.п., г.г., and domains/decimals)
  out = out.replace(/([а-яёА-ЯЁ]{2,})\.([А-ЯЁ][а-яё])/g, (_, before, after) => {
    stats.spacingAndIndents++;
    return `${before}. ${after}`;
  });

  return out;
}

function applyNonBreakingSpaces(text: string, stats: TypographyStats): string {
  let out = text;

  // Initials before surname: "А. С. Пушкин" or "А.С.Пушкин" -> "А.\u00A0С.\u00A0Пушкин"
  out = out.replace(
    /(^|[\s«„(—\u00A0])([А-ЯЁA-Z])\.\s*([А-ЯЁA-Z])\.\s*([А-ЯЁA-Z][а-яёa-z]{1,})/g,
    (match, pre, i1, i2, surname) => {
      const target = `${pre}${i1}.\u00A0${i2}.\u00A0${surname}`;
      if (match !== target) stats.nonBreakingSpaces += 2;
      return target;
    }
  );
  out = out.replace(
    /(?<![А-ЯЁA-Z]\.\u00A0)(^|[\s«„(—\u00A0])([А-ЯЁA-Z])\.\s+([А-ЯЁA-Z][а-яёa-z]{2,})/g,
    (match, pre, i1, surname) => {
      const target = `${pre}${i1}.\u00A0${surname}`;
      if (match !== target) stats.nonBreakingSpaces++;
      return target;
    }
  );

  // Common abbreviations: "и т. д.", "т. е.", "т. п."
  out = out.replace(/(^|[\s«„(—\u00A0])(и)\s+(т)\.\s*(д|п)\./gi, (m, pre, iWord, tWord, endWord) => {
    const target = `${pre}${iWord}\u00A0${tWord}.\u00A0${endWord}.`;
    if (m !== target) stats.nonBreakingSpaces += 2;
    return target;
  });
  out = out.replace(/(^|[\s«„(—\u00A0])(т)\.\s*(е|к|н|о)\./gi, (m, pre, tWord, endWord) => {
    const target = `${pre}${tWord}.\u00A0${endWord}.`;
    if (m !== target) stats.nonBreakingSpaces++;
    return target;
  });

  // Numbers + units / years / centuries / pages
  out = out.replace(
    /(\d)\s+(г\.|гг\.|в\.|вв\.|стр\.|с\.|рис\.|гл\.|тыс\.|млн|млрд|руб\.|коп\.|см|мм|м|км|кг|г|л|ч|мин|сек|%)(?=$|[^а-яёА-ЯЁa-zA-Z])/g,
    (m, num, unit) => {
      const target = `${num}\u00A0${unit}`;
      if (m !== target) stats.nonBreakingSpaces++;
      return target;
    }
  );

  // Short prepositions and conjunctions before next word (run twice to catch consecutive short words like "и в доме")
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(/(^|[\s«„(—\u00A0])([А-ЯЁа-яё]{1,2}) (?=[А-ЯЁа-яёA-Za-z0-9«„(])/g, (m, prefix, word) => {
      if (SHORT_PREPOSITIONS.has(word)) {
        stats.nonBreakingSpaces++;
        return `${prefix}${word}\u00A0`;
      }
      return m;
    });
  }

  // Particles "бы", "же", "ли", "ль" after previous word
  out = out.replace(/([а-яёА-ЯЁ]{2,}) (бы|б|же|ж|ли|ль)(?=[\s.,!?;:»)\]]|$)/g, (m, word, part) => {
    if (POST_PARTICLES.has(part)) {
      stats.nonBreakingSpaces++;
      return `${word}\u00A0${part}`;
    }
    return m;
  });

  return out;
}

export function typographParagraphText(
  rawText: string,
  role: ParagraphRole,
  settings: ProofreadSettings
): { text: string; stats: TypographyStats } {
  const stats = createEmptyTypographyStats();

  if (role === 'empty') {
    return { text: '', stats };
  }

  if (role === 'scene_break') {
    const normalized = '* * *';
    if (stripInlineTags(rawText).trim() !== normalized) {
      stats.sceneBreaksNormalized++;
    }
    return { text: normalized, stats };
  }

  if (!settings.fixTypography && !settings.fixNonBreakingSpaces && !settings.fixFormatting) {
    return { text: rawText, stats };
  }

  // Process text while preserving inline HTML-like markup tags <b>, <i>, <u>
  const segments = splitMarkupTokens(rawText);
  const plainJoined = segments
    .filter((s) => s.type === 'text')
    .map((s) => s.value)
    .join('');

  // If no inline tags, process directly (cleanest cross-word regex matching)
  if (segments.length <= 1) {
    let text = rawText;
    if (settings.fixFormatting) {
      text = applySpacingAndPunctuationRules(text, stats);
    }
    if (settings.fixTypography) {
      text = applySpecialSymbols(text, stats);
      text = applyQuoteRules(text, stats);
      text = applyDashAndHyphenRules(text, role, settings.fixNonBreakingSpaces, stats);
    }
    if (settings.fixNonBreakingSpaces) {
      text = applyNonBreakingSpaces(text, stats);
    }
    return { text, stats };
  }

  // If mixed inline tags exist, transform each text segment carefully and also handle edge whitespace
  let isFirstText = true;
  const transformedSegments = segments.map((seg, idx) => {
    if (seg.type === 'tag') return seg.value;
    let t = seg.value;
    if (settings.fixFormatting) {
      if (isFirstText) {
        if (/^[ \t\u00A0]+/.test(t)) {
          t = t.replace(/^[ \t\u00A0]+/, '');
          stats.spacingAndIndents++;
        }
        isFirstText = false;
      }
      if (idx === segments.length - 1 && /[ \t\u00A0]+$/.test(t)) {
        t = t.replace(/[ \t\u00A0]+$/, '');
        stats.spacingAndIndents++;
      }
      t = t.replace(/[ \t]{2,}/g, () => {
        stats.spacingAndIndents++;
        return ' ';
      });
      t = t.replace(/\s+([,.;:!?…»)])/g, (_, p) => {
        stats.spacingAndIndents++;
        return p;
      });
    }
    if (settings.fixTypography) {
      t = applySpecialSymbols(t, stats);
      t = applyQuoteRules(t, stats);
      t = applyDashAndHyphenRules(t, role, settings.fixNonBreakingSpaces, stats);
    }
    if (settings.fixNonBreakingSpaces) {
      t = applyNonBreakingSpaces(t, stats);
    }
    return t;
  });

  // Also check if plainJoined didn't lose anything and handle tag-boundary quotes if needed
  void plainJoined;
  return { text: transformedSegments.join(''), stats };
}

export function extractEditsFromComparison(
  paragraphId: string,
  beforeText: string,
  afterText: string,
  source: 'typographer' | 'ai',
  defaultCategory: EditCategory = 'typography'
): EditItem[] {
  const cleanBefore = stripInlineTags(beforeText);
  const cleanAfter = stripInlineTags(afterText);
  if (cleanBefore === cleanAfter) return [];

  const diffs = diffWordsWithSpace(cleanBefore, cleanAfter);
  const edits: EditItem[] = [];

  for (let i = 0; i < diffs.length; i++) {
    const part = diffs[i];
    if (part.removed && i + 1 < diffs.length && diffs[i + 1].added) {
      const removed = part.value;
      const added = diffs[i + 1].value;
      const category = classifyEdit(removed, added, defaultCategory);
      edits.push({
        id: `${paragraphId}-${source}-${edits.length + 1}`,
        paragraphId,
        category,
        before: removed,
        after: added,
        reason: explainDiffReason(removed, added, category, source),
        source,
        status: 'accepted',
      });
      i++;
    } else if (part.removed) {
      const category = classifyEdit(part.value, '', defaultCategory);
      edits.push({
        id: `${paragraphId}-${source}-${edits.length + 1}`,
        paragraphId,
        category,
        before: part.value,
        after: '',
        reason: explainDiffReason(part.value, '', category, source),
        source,
        status: 'accepted',
      });
    } else if (part.added) {
      const category = classifyEdit('', part.value, defaultCategory);
      edits.push({
        id: `${paragraphId}-${source}-${edits.length + 1}`,
        paragraphId,
        category,
        before: '',
        after: part.value,
        reason: explainDiffReason('', part.value, category, source),
        source,
        status: 'accepted',
      });
    }
  }

  return edits;
}

function classifyEdit(before: string, after: string, fallback: EditCategory): EditCategory {
  if (/^[ \t\u00A0]+$/.test(before) && /^[ \t\u00A0]*$/.test(after)) return 'formatting';
  if (/["“”„«»—–\-\u00A0…©®™±×№]/.test(before + after) && before.replace(/\s+/g, '') !== after.replace(/\s+/g, '')) {
    if (/^[«»„“”—–\-\s\u00A0…]+$/.test(before + after)) return 'typography';
  }
  if (/^[.,!?;:()\s\u00A0]+$/.test(before + after)) return 'punctuation';
  return fallback;
}

function explainDiffReason(
  before: string,
  after: string,
  category: EditCategory,
  source: 'typographer' | 'ai'
): string {
  if (after.includes('«') || after.includes('»') || after.includes('„')) {
    return 'Замена компьютерных кавычек на типографские «ёлочки» / „лапки“';
  }
  if (after.includes('—') && /[-–]/.test(before)) {
    return 'Замена дефиса на литературное длинное тире';
  }
  if (after.includes('–') && /-/.test(before)) {
    return 'Замена дефиса на короткое тире в числовом диапазоне';
  }
  if (after.includes('…') && before.includes('...')) {
    return 'Замена трёх точек на знак многоточия';
  }
  if (after.includes('\u00A0') && !before.includes('\u00A0')) {
    return 'Расстановка неразрывного пробела по правилам вёрстки';
  }
  if (category === 'formatting' || (!after && /^\s+$/.test(before))) {
    return 'Устранение лишних пробелов или ручного отступа';
  }
  if (source === 'ai') {
    if (category === 'punctuation') return 'Пунктуационная правка по правилам русского языка';
    if (category === 'grammar') return 'Грамматическое согласование';
    return 'Исправление опечатки / орфографии';
  }
  return 'Типографская нормализация';
}

export function mergeTypographyStats(target: TypographyStats, add: TypographyStats): TypographyStats {
  return {
    quotesFixed: target.quotesFixed + add.quotesFixed,
    emDashesFixed: target.emDashesFixed + add.emDashesFixed,
    enDashesFixed: target.enDashesFixed + add.enDashesFixed,
    hyphensFixed: target.hyphensFixed + add.hyphensFixed,
    ellipsisAndSymbols: target.ellipsisAndSymbols + add.ellipsisAndSymbols,
    nonBreakingSpaces: target.nonBreakingSpaces + add.nonBreakingSpaces,
    spacingAndIndents: target.spacingAndIndents + add.spacingAndIndents,
    emptyParagraphsRemoved: target.emptyParagraphsRemoved + add.emptyParagraphsRemoved,
    sceneBreaksNormalized: target.sceneBreaksNormalized + add.sceneBreaksNormalized,
  };
}
