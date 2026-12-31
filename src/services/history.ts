import { invoke } from '@tauri-apps/api/core';
import type { Attachment, ChatMessage, Message } from '@/types';

/** An answer that is really a failure, as the chat and the run loop save it. */
export const isError = (content: string) => content.startsWith('Error: ');

/** llama.cpp cannot open a WebP picture, so every model gets it as a JPEG. */
async function forAnyModel(base64: string): Promise<string> {
  if (!base64.startsWith('UklG')) return base64;
  const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))]));
  const canvas = Object.assign(document.createElement('canvas'), { width: picture.width, height: picture.height });
  const pen = canvas.getContext('2d')!;
  // JPEG has no see-through parts. They would come out black.
  pen.fillStyle = '#fff';
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0);
  return canvas.toDataURL('image/jpeg', 0.92).split(',')[1];
}

/**
 * The conversation up to and including `leafId`, as the model gets it: each
 * message with its pictures and the text of its attachments.
 *
 * "Answer again" used to build its own copy without the attachments, so the
 * second answer to a question about a file had never seen the file.
 */
export async function buildHistory(all: Message[], leafId: string): Promise<ChatMessage[]> {
  const sorted = [...all].sort((a, b) => a.sort_order - b.sort_order);
  const path: Message[] = [];
  let at: Message | undefined = sorted.find((m) => m.id === leafId);
  while (at) {
    path.unshift(at);
    const up: string | null | undefined = at.parent_id;
    const i = sorted.indexOf(at);
    // Messages from before branches existed have no parent: the one before.
    at = up ? sorted.find((m) => m.id === up) : i > 0 ? sorted[i - 1] : undefined;
  }

  return Promise.all(
    // Our own error text is not something the model said.
    path.filter((m) => !(m.role === 'assistant' && isError(m.content))).map(async (m) => {
      let content = m.content;
      const images: string[] = [];
      try {
        for (const att of m.attachments ? (JSON.parse(m.attachments) as Attachment[]) : []) {
          if (att.type === 'image') {
            images.push(await forAnyModel(await invoke<string>('read_object_base64', { id: att.objectId })));
            continue;
          }
          // The whole text of a document when it is short; otherwise a note,
          // and the matching passages arrive through the document search.
          const text =
            att.type === 'document'
              ? await invoke<string>('document_for_prompt', { objectId: att.objectId })
              : await invoke<string>('read_object_text', { id: att.objectId });
          content += `\n\n--- Attachment: ${att.name} ---\n${text}`;
        }
      } catch (e) {
        console.error('Failed to parse or load attachments for message', m.id, e);
      }
      return {
        id: m.id,
        role: m.role,
        content,
        images: images.length > 0 ? images : undefined,
        tool_calls: m.tool_calls ? JSON.parse(m.tool_calls) : undefined,
      } as ChatMessage;
    }),
  );
}
