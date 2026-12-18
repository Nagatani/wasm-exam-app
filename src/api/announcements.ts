import { apiFetch } from './client';
import type { Announcement, AnnouncementInput, StudentAnnouncement } from '../types/announcement';

export function listAnnouncements() {
  return apiFetch<{ announcements: Announcement[] }>('/api/announcements');
}

export function createAnnouncement(input: AnnouncementInput) {
  return apiFetch<{ announcement: Announcement }>('/api/announcements', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export function updateAnnouncement(id: string, input: Partial<AnnouncementInput>) {
  return apiFetch<{ announcement: Announcement }>(`/api/announcements/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export function deleteAnnouncement(id: string) {
  return apiFetch<void>(`/api/announcements/${id}`, { method: 'DELETE' });
}

export function listStudentAnnouncements() {
  return apiFetch<{ announcements: StudentAnnouncement[] }>('/api/student/announcements');
}
