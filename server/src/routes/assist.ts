import { requireAuth } from '../middleware/auth.ts';
import { createRouter } from '../lib/http.ts';
import { assistantView, listAssistedCourses } from '../lib/assistants.ts';

// A TA's read-only pages. Open to every account: what isn't theirs to assist
// isn't there (lib/assistants.ts).
export const assistRouter = createRouter();

assistRouter.use(requireAuth);

assistRouter.get('/courses', async (req, res) => {
  res.json({ courses: await listAssistedCourses(req.user!.id) });
});

assistRouter.get('/exams/:examId', async (req, res) => {
  res.json({ view: await assistantView(req.params.examId, req.user!.id) });
});
