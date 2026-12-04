import type { ApiSettings, MatchItem } from '../types/bola';
import { parseMatchesPayload, teamsLikelySame } from './parsers';

export async function fetchScoresForDates(
  settings: ApiSettings,
  dates: string[],
  forceRefresh = false
): Promise<MatchItem[]> {
  if (!settings.footballWorkerUrl.trim() || dates.length === 0) return [];
  const res = await fetch('/api/proxy/sync-scores', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      workerUrl: settings.footballWorkerUrl,
      provider: settings.footballProvider,
      dates,
      forceRefresh,
    }),
  });
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.errorMessage || 'Gagal menarik skor FT dari Worker.');
  }
  if (json.rawList && Array.isArray(json.rawList)) {
    return parseMatchesPayload({ response: json.rawList }).matches;
  }
  if (json.data) {
    return parseMatchesPayload(json.data).matches;
  }
  return [];
}

const FINISHED_STATUSES = new Set(['FINISHED', 'FT', 'AET', 'PEN']);

function isWithinOneDay(dateA: string, dateB: string): boolean {
  if (!dateA || !dateB || dateA === '-' || dateB === '-') return true;
  if (dateA === dateB) return true;
  const msA = Date.parse(`${dateA}T00:00:00Z`);
  const msB = Date.parse(`${dateB}T00:00:00Z`);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return dateA === dateB;
  return Math.abs(msA - msB) <= 86400000;
}

export function findFinishedScoreMatch(
  target: { matchId: string; date: string; home: string; away: string },
  remoteMatches: MatchItem[]
): MatchItem | null {
  const exactById = remoteMatches.find(
    (m) =>
      m.id === target.matchId &&
      m.scoreHome !== null &&
      m.scoreAway !== null &&
      FINISHED_STATUSES.has(String(m.status || '').toUpperCase())
  );
  if (exactById) return exactById;

  return (
    remoteMatches.find((m) => {
      if (m.scoreHome === null || m.scoreAway === null) return false;
      if (!FINISHED_STATUSES.has(String(m.status || '').toUpperCase())) return false;
      if (!isWithinOneDay(target.date, m.date)) {
        return false;
      }
      return teamsLikelySame(target.home, m.home) && teamsLikelySame(target.away, m.away);
    }) || null
  );
}
