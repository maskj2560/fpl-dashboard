import { Router } from 'express';
import config from '../config.js';
import { dataContext } from '../services/fplClient.js';
import { assembleBrief, getCachedAiBrief } from '../services/brief.js';
import { assembleDeadlineCheck } from '../services/deadline.js';
import { CHIP_LABELS } from '../services/chips.js';
import { calendarUrlFor } from './calendar.js';

const router = Router();

// Lagsjekk-kortet feiler mykt: briefen skal aldri falle fordi sjekken gjør det.
// `assembleDeadlineCheck` gir også null uten team-id, uten å kaste — derfor et
// eget flagg: uten team-id skal kortet være borte, ved feil skal det si fra.
async function softDeadlineCheck() {
  try {
    const check = await assembleDeadlineCheck();
    const failed = !check && dataContext().sources.some(s => s.family === 'picks' && s.error && s.error !== '404');
    return { check, failed };
  } catch {
    console.error('Lagsjekk på /brief feilet');
    return { check: null, failed: true };
  }
}

router.get('/', async (req, res, next) => {
  try {
    const [brief, lagsjekk] = await Promise.all([assembleBrief(), softDeadlineCheck()]);
    // Kun cachen: siden skal aldri vente på en Claude-rundtur. Er teksten
    // ikke generert ennå, viser viewet data-briefen (den dokumenterte
    // fallbacken), og refresh.js genererer den på neste tikk.
    res.renderPage('brief', {
      title: 'Rundebrief',
      hasTeamId: config.hasTeamId,
      brief,
      aiBrief: getCachedAiBrief(brief),
      deadlineCheck: lagsjekk.check,
      deadlineCheckFailed: lagsjekk.failed,
      CHIP_LABELS,
      calendarUrl: calendarUrlFor(req),
    });
  } catch (err) {
    next(err);
  }
});

export default router;
