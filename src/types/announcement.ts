// お知らせ (server/src/routes/announcements.ts, lib/announcements.ts).
export interface Announcement {
  id: string;
  title: string;
  body: string;
  // null = every student.
  courseId: string | null;
  courseName: string | null;
  // Shown to students from then on; null = since it was written.
  startsAt: string | null;
  expiresAt: string | null;
  createdById: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AnnouncementInput {
  title: string;
  body: string;
  courseId: string | null;
  startsAt: string | null;
  expiresAt: string | null;
}

// What a student receives.
export interface StudentAnnouncement {
  id: string;
  title: string;
  body: string;
  courseName: string | null;
  createdAt: string;
}
