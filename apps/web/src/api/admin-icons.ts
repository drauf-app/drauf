import { apiFetch } from '../auth/store';

/** Upload result (#84); the id goes straight into pickers after a refresh. */
export interface UploadedIcon {
  id: string;
  file: string;
  kind: 'mono' | 'color';
  url: string;
}

const CONTENT_TYPES: Record<string, string> = {
  svg: 'image/svg+xml',
  png: 'image/png',
  webp: 'image/webp',
};

export async function uploadIcon(filename: string, data: Blob): Promise<UploadedIcon> {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  const response = await apiFetch(`/api/admin/icons/${encodeURIComponent(filename)}`, {
    method: 'PUT',
    body: data,
    headers: { 'content-type': CONTENT_TYPES[ext] ?? 'application/octet-stream' },
  });
  return (await response.json()) as UploadedIcon;
}

export async function deleteIcon(filename: string): Promise<void> {
  await apiFetch(`/api/admin/icons/${encodeURIComponent(filename)}`, { method: 'DELETE' });
}
