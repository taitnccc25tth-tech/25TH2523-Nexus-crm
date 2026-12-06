import { GoogleGenAI, Type } from '@google/genai'
import { serverConfig } from '../config.js'
import { AppError } from '../errors.js'

export interface GeminiResult {
  text: string
  model: string
  inputTokens?: number
  outputTokens?: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

function classifyGeminiError(err: unknown): AppError {
  const msg = err instanceof Error ? err.message : String(err)
  const lower = msg.toLowerCase()
  if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
    return new AppError('resource-exhausted', 'AI_QUOTA_EXCEEDED')
  }
  if (lower.includes('504') || lower.includes('timeout') || lower.includes('deadline')) {
    return new AppError('deadline-exceeded', 'AI_TIMEOUT')
  }
  if (lower.includes('503') || lower.includes('overloaded') || lower.includes('unavailable')) {
    return new AppError('unavailable', 'AI_OVERLOADED')
  }
  return new AppError('internal', 'AI_UNAVAILABLE')
}

export async function generateGeminiText(input: {
  systemInstruction: string
  prompt: string
  jsonSchema?: {
    categories: readonly string[]
    priorities: readonly string[]
  }
}): Promise<GeminiResult> {
  if (!serverConfig.geminiApiKey) {
    throw new AppError('unavailable', 'AI_UNAVAILABLE')
  }

  const ai = new GoogleGenAI({ apiKey: serverConfig.geminiApiKey })
  const model = serverConfig.geminiModel || 'gemini-2.5-flash-lite'
  let lastError: unknown = null

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: input.prompt,
        config: {
          systemInstruction: input.systemInstruction,
          temperature: 0.2,
          maxOutputTokens: 1024,
          ...(input.jsonSchema
            ? {
                responseMimeType: 'application/json',
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    category: { type: Type.STRING, enum: [...input.jsonSchema.categories] },
                    priority: { type: Type.STRING, enum: [...input.jsonSchema.priorities] },
                  },
                  required: ['category', 'priority'],
                },
              }
            : {}),
        },
      })

      const text = (response.text ?? '').trim()
      return {
        text,
        model,
        inputTokens: response.usageMetadata?.promptTokenCount,
        outputTokens: response.usageMetadata?.candidatesTokenCount,
      }
    } catch (err) {
      lastError = err
      const mapped = classifyGeminiError(err)
      if ((mapped.code === 'unavailable' || mapped.code === 'deadline-exceeded') && attempt < 2) {
        await sleep(1500 * (attempt + 1))
        continue
      }
      throw mapped
    }
  }

  throw classifyGeminiError(lastError)
}
