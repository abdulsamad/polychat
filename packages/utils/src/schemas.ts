import { z } from 'zod';

import { findLanguage, languages } from './languages';
import { cleanMemory, supportedModels, profiles, reasoningLevels } from './models';

const enumFrom = <T extends string>(values: readonly T[]) => z.enum(values as [T, ...T[]]);

export const modelSchema = enumFrom(supportedModels.map(({ name }) => name));
// BYOK providers expose image model IDs at runtime, so this cannot be a
// build-time enum. The server still applies its curated-model check.
export const imageModelSchema = z.string().trim().min(1).max(200);
export const languageSchema = z
  .string()
  .transform((code) => findLanguage(code)?.code)
  .pipe(enumFrom(languages.map(({ code }) => code)));
export const profileSchema = enumFrom(profiles.map(({ code }) => code));

/** The most text one message in a chat request may carry. */
export const MAX_CHAT_MESSAGE_CHARS = 32_000;

const messageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().max(MAX_CHAT_MESSAGE_CHARS),
  imageAttachments: z
    .array(
      z.object({
        id: z.string().min(1).max(100),
        name: z.string().trim().min(1).max(255),
        mediaType: z
          .string()
          .regex(
            /^(image\/(jpeg|png|webp|gif)|application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/(plain|markdown|csv)|application\/json)$/
          ),
        size: z.number().int().positive(),
        dataUrl: z
          .string()
          .regex(
            /^data:(image\/(jpeg|png|webp|gif)|application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/(plain|markdown|csv)|application\/json);base64,[A-Za-z0-9+/=]+$/
          ),
      })
    )
    .max(4)
    .optional(),
});

const attachmentShape = z.object({
  id: z.string().min(1).max(100),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  dataUrl: z.string(),
});

const referenceImageSchema = attachmentShape.extend({
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  dataUrl: z.string().regex(/^data:image\/(jpeg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/),
});

const referenceMediaSchema = attachmentShape.extend({
  mediaType: z.enum([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'video/mp4',
    'video/webm',
  ]),
  dataUrl: z
    .string()
    .regex(/^data:(image\/(jpeg|png|webp|gif)|video\/(mp4|webm));base64,[A-Za-z0-9+/=]+$/),
});

/** How many memories a person can save, and how long each can be. */
export const MAX_MEMORIES = 30;
export const MAX_MEMORY_CHARS = 200;

/** The most text one chat request may carry: its prompt plus any earlier messages sent as context. */
export const MAX_CHAT_CONTENT_CHARS = 64_000;
/** Request cap for video input references; models that report a lower limit get fewer. */
export const MAX_VIDEO_INPUT_REFERENCES = 4;
/** Request cap for a video prompt. */
export const MAX_VIDEO_PROMPT_CHARS = 4_000;

export const chatRequestSchema = z
  .object({
    prompt: z.string().max(32_000).optional(),
    imageAttachments: messageSchema.shape.imageAttachments,
    messages: z.array(messageSchema).max(100).optional(),
    language: languageSchema.optional(),
    profile: profileSchema.optional(),
    customInstructions: z.string().trim().max(4_000).optional(),
    projectInstructions: z.string().trim().max(4_000).optional(),
    memories: z
      .array(z.string().trim().max(MAX_MEMORY_CHARS).transform(cleanMemory).pipe(z.string().min(1)))
      .max(MAX_MEMORIES)
      .optional(),
    modelConfig: z
      .object({
        // null asks for no limit, the model's own maximum.
        maxTokens: z.number().int().min(1).max(128_000).nullable().optional(),
        temperature: z.number().min(0).max(2).optional(),
        topP: z.number().min(0).max(1).optional(),
        seed: z.number().int().optional(),
        frequencyPenalty: z.number().min(-2).max(2).optional(),
        presencePenalty: z.number().min(-2).max(2).optional(),
        reasoning: enumFrom(reasoningLevels).optional(),
      })
      .optional(),
    model: modelSchema,
    /** Provider retries on transient errors; omitted keeps the AI SDK default. */
    maxRetries: z.number().int().min(0).max(2).optional(),
    /** The person's date, which the server can't know. */
    today: z.iso.date().optional(),
  })
  .refine(({ prompt, messages }) => Boolean(prompt?.trim() || messages?.length), {
    message: 'Prompt or messages not found',
  })
  .refine(
    ({ prompt, messages }) =>
      (prompt?.length || 0) +
        (messages?.reduce((total, message) => total + message.content.length, 0) || 0) <=
      MAX_CHAT_CONTENT_CHARS,
    { message: 'Chat content is too large.' }
  )
  .refine(
    ({ profile, customInstructions }) =>
      profile !== 'custom' || Boolean(customInstructions?.trim()),
    { message: 'Custom instructions are required for the Custom profile.' }
  );

export const imageRequestSchema = z.object({
  model: imageModelSchema,
  prompt: z.string().min(1).max(4_000),
  referenceImages: z.array(referenceImageSchema).max(4).optional(),
  n: z.number().int().min(1).max(1).optional().default(1),
  quality: z.enum(['standard', 'hd']).optional().default('standard'),
  style: z.enum(['vivid', 'natural']).optional().default('vivid'),
  size: z.string().trim().min(1).max(32).optional(),
});

export const videoRequestSchema = z.object({
  model: z.string().trim().min(1).max(200),
  prompt: z.string().min(1).max(MAX_VIDEO_PROMPT_CHARS),
  inputReferences: z.array(referenceMediaSchema).max(MAX_VIDEO_INPUT_REFERENCES).optional(),
  /** Exact first or last frames (OpenRouter `frame_images`); providers then ignore references. */
  frameImages: z
    .array(
      z.object({
        frameType: z.enum(['first_frame', 'last_frame']),
        dataUrl: referenceImageSchema.shape.dataUrl,
      })
    )
    .max(2)
    .optional(),
  duration: z.number().int().min(1).max(60).optional(),
  resolution: z.string().trim().min(1).max(32).optional(),
  aspectRatio: z.string().trim().min(1).max(16).optional(),
  generateAudio: z.boolean().optional(),
  seed: z.number().int().optional(),
});

export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ImageRequest = z.infer<typeof imageRequestSchema>;
export type VideoRequest = z.infer<typeof videoRequestSchema>;
export type ImageAttachment = NonNullable<
  z.infer<typeof messageSchema>['imageAttachments']
>[number] & {
  /** Set, with an empty `dataUrl`, once the browser keeps the file apart (`utils/stored-files.ts`). */
  fileId?: string;
  /** Of a picture kept apart, in pixels, so the page can hold its place until it is read. */
  width?: number;
  height?: number;
  /** Of a picture a reply made: what it was asked to show. */
  description?: string;
  /** Of one a reply made from others of its chat: their ids. */
  madeFrom?: string[];
  /** Attached with Edit with AI: the id of the chat's picture it is a copy of. */
  editOf?: string;
};
export type ImageReference = z.infer<typeof referenceImageSchema>;
export type VideoReference = z.infer<typeof referenceMediaSchema>;
export type VideoFrameImage = NonNullable<VideoRequest['frameImages']>[number];
