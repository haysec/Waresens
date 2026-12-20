import { platformRequest } from './platform-api';
export interface VideoContext { moduleId: number; version: string; lang: string; onSessionExpired?: () => void }
export interface VideoBookmark { block_id: string; seconds: number }
export const mediaApi = {
  read: (context: VideoContext, signal?: AbortSignal) => platformRequest<{ version: string; bookmarks: VideoBookmark[] }>(
    `/modules/${context.moduleId}/media-progress?lang=${encodeURIComponent(context.lang)}`, { signal }),
  save: (context: VideoContext, block_id: string, seconds: number, keepalive = false) => platformRequest<VideoBookmark>(
    `/modules/${context.moduleId}/media-progress?lang=${encodeURIComponent(context.lang)}`, {
      method: 'PATCH', keepalive, body: JSON.stringify({ version: context.version, block_id, seconds }),
    }),
};
