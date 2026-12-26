import { Router } from 'express';
import { createHash } from 'node:crypto';
import config from '../config.js';
import { assembleLive } from '../services/live.js';
import { staleInfo } from '../services/fplClient.js';
import { formatDay, formatTime } from '../services/format.js';

const router = Router();

router.get('/', async (req, res, next) => {
  if (!config.hasTeamId) return res.renderPage('no-team', { title: 'Live' });
  try {
    const live = await assembleLive();
    // Live-siden måles mot det strengere live-taket, ikke bootstrap-taket —
    // men en ferdig runde er immutable og unntatt (QA-funn 6, v1.12.1).
    const liveStale = staleInfo(live.gameweek, { finished: live.checked });
    res.renderPage('live', {
      title: 'Live',
      live,
      // Radnumre i nettleserhistorikken er bare gyldige for samme oppstilling.
      liveScope: live.roundContext?.season && live.gameweek && live.myPlayers.length
        ? createHash('sha256').update(JSON.stringify([live.roundContext.season, live.gameweek,
          config.fplTeamId, live.myPlayers.map(p => p.id)])).digest('hex') : null,
      gw: live.gameweek,
      // «fredag 4. september kl. 21:00» — samme form som liveStatusText() i
      // app.js regner ut, så den første klientrenderen ikke endrer teksten.
      nextKickoffText: live.nextKickoff
        ? `${formatDay(live.nextKickoff)} kl. ${formatTime(live.nextKickoff)}`
        : null,
      staleSince: liveStale?.tooOld ? formatTime(liveStale.fetchedIso) : null,
    });
  } catch (err) {
    next(err);
  }
});

export default router;
