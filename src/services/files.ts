import { invoke } from '@tauri-apps/api/core';
import type { DocumentInfo } from '@/services/documents';
import type { Attachment } from '@/types';
import { kindOfFile } from './fileText';

/** What a file's card shows (`Look` in core/looks.rs). */
export interface FileLook extends DocumentInfo {
  /** Its first words. */
  start: string;
}

// ponytail: kept until the app closes. These are small pictures and the ones a
// chat shows; drop the oldest when long days with many photos prove heavy.
const kept = new Map<string, Promise<string>>();
function once(key: string, make: () => Promise<string>): Promise<string> {
  let made = kept.get(key);
  if (!made) {
    made = make();
    kept.set(key, made);
    // A file that could not be read now may be there the next time.
    made.catch(() => kept.delete(key));
  }
  return made;
}

const urlOf = (bytes: ArrayBuffer, type?: string) => URL.createObjectURL(new Blob([bytes], { type }));

export const readFileBytes = (objectId: string) => invoke<ArrayBuffer>('read_object_bytes', { id: objectId });

/** An attached picture, to show. A stored file never changes, so it is read once. */
export const pictureUrl = (objectId: string) => once(objectId, async () => urlOf(await readFileBytes(objectId)));

/** One page of a PDF as a picture. The first page is 1, as people count. */
export const drawPage = async (objectId: string, page: number, width: number) =>
  urlOf(await invoke<ArrayBuffer>('pdf_page', { objectId, page: page - 1, width }), 'image/png');

/** The first page, small, for a card. */
export const coverUrl = (objectId: string) => once(`cover ${objectId}`, () => drawPage(objectId, 1, 160));

export const lookAt = (objectId: string) => invoke<FileLook>('file_look', { objectId });

/** The size of a picture, kept with it, so a chat has its full height before
 *  the picture is there. */
export async function sizeOf(bytes: Uint8Array): Promise<Pick<Attachment, 'width' | 'height'>> {
  try {
    const b = await createImageBitmap(new Blob([bytes as BlobPart]));
    const { width, height } = b;
    b.close();
    return { width, height };
  } catch {
    return {};
  }
}

/** One small picture out of a video, as a data URL. It stands in the message
 *  itself, so it goes when the message goes. */
export async function videoPicture(objectId: string, name: string, path: string | null): Promise<string | undefined> {
  if (kindOfFile(name) !== 'Video') return undefined;
  try {
    const [turn, base64] = await invoke<[number, string]>('video_picture', { objectId, name, path });
    const frame = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: 'image/bmp' }));
    const onSide = turn % 180 !== 0;
    const canvas = document.createElement('canvas');
    canvas.width = onSide ? frame.height : frame.width;
    canvas.height = onSide ? frame.width : frame.height;
    const g = canvas.getContext('2d')!;
    g.translate(canvas.width / 2, canvas.height / 2);
    g.rotate((turn * Math.PI) / 180);
    g.drawImage(frame, -frame.width / 2, -frame.height / 2);
    return canvas.toDataURL('image/jpeg', 0.8);
  } catch (e) {
    // A video without a picture still has its words.
    console.warn('No picture for this video', e);
    return undefined;
  }
}
