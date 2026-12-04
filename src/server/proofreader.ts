import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  EditItem,
  ManuscriptParagraph,
  PreservedStyleNote,
  ProofreadSettings,
  StyleNoteKind,
  TokenUsageStats,
  createEmptyTokenUsage,
  stripInlineTags,
} from '../shared/types.ts';
import { extractEditsFromComparison, typographParagraphText } from './typographer.ts';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Не найден ключ GEMINI_API_KEY в переменных окружения сервера.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface AiBatchResultItem {
  id: string;
  correctedText: string;
  edits: Array<{
    category: 'orthography' | 'punctuation' | 'grammar' | 'typography' | 'formatting';
    before: string;
    after: string;
    reason: string;
  }>;
  preservedStyleNotes: Array<{
    fragment: string;
    explanation: string;
    kind: StyleNoteKind;
  }>;
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    paragraphs: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          id: {
            type: Type.STRING,
            description: 'Идентификатор абзаца из входных данных.',
          },
          correctedText: {
            type: Type.STRING,
            description:
              'Полный исправленный текст абзаца с сохранением всех типографских символов («», —, – , …, неразрывных пробелов) и тегов <b>/<i>/<u>, если они были.',
          },
          edits: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                category: {
                  type: Type.STRING,
                  description:
                    'Категория правки: orthography, punctuation, grammar, typography или formatting.',
                },
                before: {
                  type: Type.STRING,
                  description: 'Исходный фрагмент с ошибкой.',
                },
                after: {
                  type: Type.STRING,
                  description: 'Исправленный фрагмент.',
                },
                reason: {
                  type: Type.STRING,
                  description: 'Краткое пояснение правила русского языка.',
                },
              },
              required: ['category', 'before', 'after', 'reason'],
            },
          },
          preservedStyleNotes: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                fragment: {
                  type: Type.STRING,
                  description: 'Слово или оборот, сознательно оставленный без правки.',
                },
                explanation: {
                  type: Type.STRING,
                  description: 'Почему это авторский стиль или речь персонажа, а не ошибка.',
                },
                kind: {
                  type: Type.STRING,
                  description:
                    'character_speech, author_neologism, expressive_syntax или dialect_archaic.',
                },
              },
              required: ['fragment', 'explanation', 'kind'],
            },
          },
        },
        required: ['id', 'correctedText', 'edits', 'preservedStyleNotes'],
      },
    },
  },
  required: ['paragraphs'],
};

function buildSystemInstruction(settings: ProofreadSettings): string {
  const yoRule = settings.restoreYo
    ? 'Обязательно восстанавливай букву «ё» во всех словах, где она требуется по норме русского языка (ещё, всё, идёт, тёмный и т. д.).'
    : 'Сохраняй авторский выбор между «е» и «ё», меняй только если это явная опечатка или для снятия смысловой омонимии.';

  const customNotes = settings.authorStyleNotes.trim()
    ? `\nДополнительные указания редактору от автора:\n${settings.authorStyleNotes.trim()}`
    : '';

  const protectedTerms =
    settings.protectedTerms.length > 0
      ? `\nЗащищённые слова, имена и авторские неологизмы (НЕ исправлять их написание, только падежные ошибки при крайней очевидности, если это не умышленно):\n${settings.protectedTerms.join(', ')}`
      : '';

  return `Ты — опытный литературный корректор и технический редактор российского книжного издательства.

Твоя задача — вычитать абзацы художественной или публицистической рукописи, уже прошедшие базовую типографику, и исправить:
1. Орфографические ошибки и опечатки (пропущенные/переставленные буквы, неверное слитное/раздельное/дефисное написание, например «вникуда» -> «в никуда», но НЕ трогай авторские окказионализмы).
2. Пунктуационные ошибки (запятые при причастных/деепричастных оборотах, вводных словах, в сложносочинённых и сложноподчинённых предложениях, оформление прямой речи и диалогов, тире между подлежащим и сказуемым).
3. Грамматические и синтаксические оплошности (явное рассогласование падежей, родов, чисел).
4. ${yoRule}

КРИТИЧЕСКИ ВАЖНЫЕ ОГРАНИЧЕНИЯ (сохранение авторского стиля):
- НЕ переписывай текст, НЕ заменяй синонимы, НЕ «улучшай» авторский слог и порядок слов.
- НЕ исправляй намеренно искажённую или разговорно-диалектную речь персонажей (например: «ишшо», «пошто», «опосля», «дак», «чё», «теперича», «евоный», просторечные сокращения, инверсии, характерные ошибки малограмотного или стилизованного персонажа), авторские неологизмы и намеренную экспрессивную пунктуацию.
- Если в тексте встретился выразительный авторский приём, диалектизм или речевая характеристика персонажа, которую ты сознательно оставил нетронутой — обязательно занеси её в массив preservedStyleNotes!
- Сохраняй литературную типографику русского языка: кавычки-«ёлочки» (и внутренние „лапки“), длинное тире (—) с неразрывными пробелами, короткое тире (–) в диапазонах, знак многоточия (…), неразрывные пробелы (\\u00A0) там, где они есть.
- Если во входном тексте встречаются HTML-теги форматирования <b>, </b>, <i>, </i>, <u>, </u> — строго сохраняй их на соответствующих словах!
- Не добавляй лишних пробелов в начале или конце абзаца. Если в абзаце нет ошибок — верни correctedText точь-в-точь как входной текст и пустой массив edits.${customNotes}${protectedTerms}`;
}

function isTransientGeminiError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

function formatReadableGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('503') || raw.includes('UNAVAILABLE') || raw.includes('high demand')) {
    return new Error(
      'Сервер ИИ-корректуры временно перегружен (503). Типографика и уже вычитанные абзацы сохранены — нажмите «Повторить вычитку» через несколько секунд.'
    );
  }
  if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
    return new Error(
      'Превышен лимит запросов к ИИ-корректору (429). Подождите немного и повторите вычитку.'
    );
  }
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return new Error(
      'Ошибка доступа к Gemini API. Проверьте ключ GEMINI_API_KEY в панели Settings > Secrets.'
    );
  }
  return err instanceof Error
    ? err
    : new Error('Ошибка при обращении к модели корректуры.');
}

export interface BatchProofreadOutput {
  results: Array<{
    id: string;
    correctedText: string;
    edits: EditItem[];
    preservedStyleNotes: PreservedStyleNote[];
  }>;
  tokenUsage: TokenUsageStats;
}

export async function proofreadParagraphBatch(
  batch: ManuscriptParagraph[],
  contextBefore: string,
  settings: ProofreadSettings
): Promise<BatchProofreadOutput> {
  const ai = getAiClient();

  const payload = batch.map((p) => ({
    id: p.id,
    role: p.role,
    text: p.typographedText,
  }));

  const userPrompt = `${
    contextBefore
      ? `Контекст предыдущего фрагмента рукописи (для понимания стиля и речи героев, не для правки):\n«${contextBefore}»\n\n`
      : ''
  }Вычитай следующие абзацы и верни строго JSON по заданной схеме:\n${JSON.stringify(
    payload,
    null,
    2
  )}`;

  const attemptPlan: Array<{
    model: string;
    thinkingLevel: ThinkingLevel;
    delayMs: number;
  }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 1400 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 2800 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, delayMs: 1800 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 2200 },
    { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, delayMs: 0 },
  ];

  let lastError: unknown;

  for (let i = 0; i < attemptPlan.length; i++) {
    const { model, thinkingLevel, delayMs } = attemptPlan[i];
    try {
      const response = await ai.models.generateContent({
        model,
        contents: userPrompt,
        config: {
          systemInstruction: buildSystemInstruction(settings),
          responseMimeType: 'application/json',
          responseSchema: RESPONSE_SCHEMA,
          thinkingConfig: {
            thinkingLevel,
          },
        },
      });

      const usage = response.usageMetadata;
      const batchTokens: TokenUsageStats = {
        promptTokens: usage?.promptTokenCount ?? 0,
        outputTokens: usage?.candidatesTokenCount ?? 0,
        thinkingTokens: usage?.thoughtsTokenCount ?? 0,
        totalTokens:
          usage?.totalTokenCount ??
          (usage?.promptTokenCount ?? 0) +
            (usage?.candidatesTokenCount ?? 0) +
            (usage?.thoughtsTokenCount ?? 0),
        requestsCount: 1,
      };

      const rawJson = (response.text ?? '').trim();
      const parsed = JSON.parse(rawJson) as { paragraphs?: AiBatchResultItem[] };
      const returnedMap = new Map<string, AiBatchResultItem>();
      for (const item of parsed.paragraphs ?? []) {
        returnedMap.set(item.id, item);
      }

      const results = batch.map((para) => {
        const aiItem = returnedMap.get(para.id);
        if (!aiItem) {
          return {
            id: para.id,
            correctedText: para.typographedText,
            edits: para.edits,
            preservedStyleNotes: [],
          };
        }

        // Re-run typographer safety pass on AI output so AI never regresses typographic quotes/dashes
        const reTypographed = typographParagraphText(
          aiItem.correctedText,
          para.role,
          settings
        ).text;

        // Combine deterministic typographer edits (original -> typographed) + AI edits (typographed -> aiCorrected)
        const typographerEdits = para.edits.filter((e) => e.source === 'typographer');
        const aiDiffEdits = extractEditsFromComparison(
          para.id,
          para.typographedText,
          reTypographed,
          'ai',
          'orthography'
        );

        // Enrich AI diff edits with Gemini's human-readable reasons & categories when matched
        const aiNotes = aiItem.edits ?? [];
        const enrichedAiEdits: EditItem[] = aiDiffEdits.map((diffEdit) => {
          const matched = aiNotes.find(
            (note) =>
              (note.before && diffEdit.before.includes(note.before.trim())) ||
              (note.after && diffEdit.after.includes(note.after.trim()))
          );
          if (matched) {
            return {
              ...diffEdit,
              category: matched.category,
              reason: matched.reason,
            };
          }
          return diffEdit;
        });

        const preservedStyleNotes: PreservedStyleNote[] = (
          aiItem.preservedStyleNotes ?? []
        ).map((note, idx) => ({
          id: `${para.id}-style-${idx + 1}`,
          paragraphId: para.id,
          fragment: stripInlineTags(note.fragment),
          explanation: note.explanation,
          kind: note.kind,
        }));

        return {
          id: para.id,
          correctedText: reTypographed,
          edits: [...typographerEdits, ...enrichedAiEdits],
          preservedStyleNotes,
        };
      });

      return {
        results,
        tokenUsage: batchTokens,
      };
    } catch (err) {
      lastError = err;
      if (!isTransientGeminiError(err)) {
        break;
      }
      if (i < attemptPlan.length - 1 && delayMs > 0) {
        const jitter = Math.floor(Math.random() * 400);
        await new Promise((r) => setTimeout(r, delayMs + jitter));
      }
    }
  }

  throw formatReadableGeminiError(lastError);
}
