import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ResumeVideo } from './ResumeVideo';
import { mediaApi } from './media-api';
import { ApiError } from './api';
vi.mock('./media-api', () => ({ mediaApi: { read: vi.fn(), save: vi.fn() } }));
const context = { moduleId: 4, version: 'version1', lang: 'fr' as const };
const block = { id: 'clip', title: 'Vidéo de formation', url: '/media/clip.mp4' };
beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(mediaApi.read).mockResolvedValue({ version: 'version1', bookmarks: [{ block_id: 'clip', seconds: 12 }] });
  vi.mocked(mediaApi.save).mockImplementation(async (_context, block_id, seconds) => ({ block_id, seconds }));
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function mount() {
  render(<ResumeVideo block={block} context={context} lang="fr" onError={vi.fn()} />);
  const video = screen.getByLabelText(block.title) as HTMLVideoElement;
  Object.defineProperty(video, 'duration', { configurable: true, value: 60 });
  Object.defineProperty(video, 'readyState', { configurable: true, value: 1 });
  await waitFor(() => expect(video.controls).toBe(true));
  fireEvent.loadedMetadata(video);
  return video;
}
it('restores the server bookmark after metadata and saves on pause', async () => {
  const video = await mount();
  expect(video.currentTime).toBe(12);
  expect(mediaApi.save).not.toHaveBeenCalled();
  video.currentTime = 23.24; fireEvent.pause(video);
  await waitFor(() => expect(mediaApi.save).toHaveBeenCalledWith(context, 'clip', 23.2, false));
});
it('throttles time updates but flushes the final position on pause', async () => {
  const video = await mount();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(10000);
  video.currentTime = 13; fireEvent.timeUpdate(video);
  await waitFor(() => expect(mediaApi.save).toHaveBeenCalledTimes(1));
  clock.mockReturnValue(11000); video.currentTime = 14; fireEvent.timeUpdate(video);
  expect(mediaApi.save).toHaveBeenCalledTimes(1);
  fireEvent.pause(video);
  await waitFor(() => expect(mediaApi.save).toHaveBeenCalledTimes(2));
  expect(mediaApi.save).toHaveBeenLastCalledWith(context, 'clip', 14, false);
});
it('serializes saves and writes the newest queued position', async () => {
  const video = await mount();
  let finish!: (value: { block_id: string; seconds: number }) => void;
  vi.mocked(mediaApi.save).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  video.currentTime = 20; fireEvent.pause(video);
  video.currentTime = 25; fireEvent.pause(video);
  expect(mediaApi.save).toHaveBeenCalledTimes(1);
  finish({ block_id: 'clip', seconds: 20 });
  await waitFor(() => expect(mediaApi.save).toHaveBeenCalledTimes(2));
  expect(mediaApi.save).toHaveBeenLastCalledWith(context, 'clip', 25, false);
});
it('shows failed saving and retries without pretending the bookmark was saved', async () => {
  const video = await mount();
  vi.mocked(mediaApi.save).mockRejectedValueOnce(new ApiError(0, 'network'));
  video.currentTime = 30; fireEvent.pause(video);
  await screen.findByText(/La reprise vidéo ne peut pas être synchronisée/);
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(mediaApi.save).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText(/La reprise vidéo ne peut pas être synchronisée/)).toBeNull());
});
it('does not overwrite an unread bookmark after a loading error', async () => {
  vi.mocked(mediaApi.read).mockRejectedValueOnce(new ApiError(0, 'network'));
  const video = await mount();
  video.currentTime = 30; fireEvent.pause(video);
  expect(mediaApi.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Réessayer' }));
  await waitFor(() => expect(mediaApi.read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(video.currentTime).toBe(12));
});
