import type {
  AngineAnalysis,
  DataProvenance,
  FreshnessStatus,
  LeagueStandingsData,
  MarketChoice,
  MatchItem,
  OddsHistoryEntry,
  OddsLineSnapshot,
  ParlayLeg,
  PickOutcome,
  StandingRow,
  XBursaType,
} from '../types/bola';

export function formatIndonesianDate(isoOrDate: string): string {
  if (!isoOrDate) return '-';
  const normalized = isoOrDate.length === 10 ? `${isoOrDate}T00:00:00Z` : isoOrDate;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return isoOrDate;
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function formatKickoffWib(utcDate?: string): string {
  if (!utcDate) return '-';
  const d = new Date(utcDate);
  if (Number.isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

export function getMinutesUntilKickoff(utcDate?: string): number | null {
  if (!utcDate) return null;
  const ko = new Date(utcDate).getTime();
  if (Number.isNaN(ko)) return null;
  return Math.round((ko - Date.now()) / (1000 * 60));
}

export function evaluateTimestampFreshness(
  isoTimestamp?: string | null,
  staleThresholdMinutes = 60
): FreshnessStatus {
  if (!isoTimestamp) return 'unknown';
  const ms = Date.parse(isoTimestamp);
  if (Number.isNaN(ms)) return 'unknown';
  const ageMin = (Date.now() - ms) / (1000 * 60);
  if (ageMin <= staleThresholdMinutes) return 'fresh';
  return 'stale';
}

export function isWithinKickoffWindow(
  utcOrDateA?: string,
  utcOrDateB?: string,
  maxHours = 36
): boolean {
  if (!utcOrDateA || !utcOrDateB || utcOrDateA === '-' || utcOrDateB === '-') return true;
  const normA = utcOrDateA.length === 10 ? `${utcOrDateA}T12:00:00Z` : utcOrDateA;
  const normB = utcOrDateB.length === 10 ? `${utcOrDateB}T12:00:00Z` : utcOrDateB;
  const msA = Date.parse(normA);
  const msB = Date.parse(normB);
  if (Number.isNaN(msA) || Number.isNaN(msB)) return true;
  return Math.abs(msA - msB) <= maxHours * 3600 * 1000;
}

export function parseMatchesPayload(
  raw: unknown,
  meta?: { fetchedAt?: string; fromCache?: boolean; isSample?: boolean }
): {
  matches: MatchItem[];
  detectedType: 'football-data' | 'api-football' | 'odds-events' | 'unknown';
} {
  if (!raw || typeof raw !== 'object') {
    return { matches: [], detectedType: 'unknown' };
  }

  const fetchedAt = meta?.fetchedAt || new Date().toISOString();
  const baseFreshness: FreshnessStatus = meta?.isSample
    ? 'unknown'
    : evaluateTimestampFreshness(fetchedAt, 45);

  if (Array.isArray(raw)) {
    const items: MatchItem[] = [];
    raw.forEach((ev, idx) => {
      if (!ev || typeof ev !== 'object') return;
      const e = ev as Record<string, unknown>;
      if ('home_team' in e && 'away_team' in e) {
        const snapshot = extractOddsSnapshotFromEvent(e, fetchedAt);
        const utc = typeof e.commence_time === 'string' ? e.commence_time : '';
        const provenance: DataProvenance = {
          sourceName: meta?.isSample ? 'sample-odds' : 'the-odds-api',
          fetchedAt,
          eventTime: utc || undefined,
          freshnessStatus: baseFreshness,
          validationStatus: snapshot ? 'valid' : 'partial',
          coverage: 'event+odds',
        };
        items.push({
          id: String(e.id || `odds-${idx}`),
          date: utc.slice(0, 10) || '-',
          utcDate: utc || undefined,
          kickoffTime: formatKickoffWib(utc),
          home: String(e.home_team || '-'),
          away: String(e.away_team || '-'),
          league: String(e.sport_title || e.sport_key || 'Odds Event'),
          leagueCode: String(e.sport_key || ''),
          status: 'SCHEDULED',
          scoreHome: null,
          scoreAway: null,
          source: meta?.isSample ? 'sample' : 'manual',
          isSample: meta?.isSample,
          provenance,
          odds: snapshot,
          oddsProvenance: snapshot
            ? {
                sourceName: `the-odds-api (${snapshot.bookmaker})`,
                fetchedAt: snapshot.fetchedAt || fetchedAt,
                eventTime: snapshot.lastUpdate || utc || undefined,
                freshnessStatus: evaluateTimestampFreshness(snapshot.lastUpdate || fetchedAt, 60),
                validationStatus: 'valid',
              }
            : undefined,
        });
      }
    });
    if (items.length > 0) {
      return { matches: items, detectedType: 'odds-events' };
    }
    return { matches: [], detectedType: 'unknown' };
  }

  const obj = raw as Record<string, unknown>;

  if (Array.isArray(obj.matches)) {
    const matches: MatchItem[] = obj.matches.map((item, idx) => {
      const m = item as Record<string, any>;
      const utc = typeof m.utcDate === 'string' ? m.utcDate : '';
      const regHome = m.score?.regularTime?.home;
      const regAway = m.score?.regularTime?.away;
      const ftHome = m.score?.fullTime?.home;
      const ftAway = m.score?.fullTime?.away;
      const scoreHome = regHome ?? ftHome ?? null;
      const scoreAway = regAway ?? ftAway ?? null;
      const duration = String(m.score?.duration || '');
      const isExtraTimeScore =
        (duration === 'EXTRA_TIME' || duration === 'PENALTY_SHOOTOUT') &&
        (regHome === null || regHome === undefined);

      const provenance: DataProvenance = {
        sourceName: meta?.isSample ? 'sample-football-data' : 'football-data.org',
        fetchedAt,
        eventTime: utc || undefined,
        freshnessStatus: meta?.isSample ? 'unknown' : baseFreshness,
        validationStatus: utc && m.homeTeam && m.awayTeam ? 'valid' : 'partial',
        detail: meta?.fromCache ? 'Served from server cache' : undefined,
      };

      return {
        id: String(m.id ?? `fd-${idx}`),
        date: utc.slice(0, 10) || '-',
        utcDate: utc || undefined,
        kickoffTime: formatKickoffWib(utc),
        home: m.homeTeam?.shortName || m.homeTeam?.name || '-',
        away: m.awayTeam?.shortName || m.awayTeam?.name || '-',
        homeFullName: m.homeTeam?.name || undefined,
        awayFullName: m.awayTeam?.name || undefined,
        homeTeamId: typeof m.homeTeam?.id === 'number' ? m.homeTeam.id : undefined,
        awayTeamId: typeof m.awayTeam?.id === 'number' ? m.awayTeam.id : undefined,
        league: m.competition?.name || '-',
        leagueCode: m.competition?.code || '',
        status: m.status || 'UNKNOWN',
        scoreHome,
        scoreAway,
        isExtraTimeScore,
        source: meta?.isSample ? 'sample' : 'football-data',
        isSample: meta?.isSample,
        provenance,
        odds: null,
      };
    });
    return { matches, detectedType: 'football-data' };
  }

  if (Array.isArray(obj.response)) {
    const matches: MatchItem[] = obj.response.map((item, idx) => {
      const r = item as Record<string, any>;
      const utc = typeof r.fixture?.date === 'string' ? r.fixture.date : '';
      const rawLeague = String(r.league?.name || '-');
      const rawCountry = String(r.league?.country || '').trim();
      const leagueLabel =
        rawCountry && rawCountry.toLowerCase() !== 'world' && !rawLeague.toLowerCase().includes(rawCountry.toLowerCase())
          ? `${rawLeague} (${rawCountry})`
          : rawLeague;
      const stShort = String(r.fixture?.status?.short || 'UNKNOWN');
      const ft90Home = r.score?.fulltime?.home;
      const ft90Away = r.score?.fulltime?.away;
      const scoreHome = ft90Home ?? r.goals?.home ?? null;
      const scoreAway = ft90Away ?? r.goals?.away ?? null;
      const isExtraTimeScore =
        (stShort === 'AET' || stShort === 'PEN') &&
        (ft90Home === null || ft90Home === undefined);

      const provenance: DataProvenance = {
        sourceName: meta?.isSample ? 'sample-api-football' : 'api-football-v3',
        fetchedAt,
        eventTime: utc || undefined,
        freshnessStatus: meta?.isSample ? 'unknown' : baseFreshness,
        validationStatus: utc && r.teams?.home && r.teams?.away ? 'valid' : 'partial',
        detail: meta?.fromCache ? 'Served from server cache' : undefined,
      };

      return {
        id: String(r.fixture?.id ?? `af-${idx}`),
        date: utc.slice(0, 10) || '-',
        utcDate: utc || undefined,
        kickoffTime: formatKickoffWib(utc),
        home: r.teams?.home?.name || '-',
        away: r.teams?.away?.name || '-',
        homeTeamId: typeof r.teams?.home?.id === 'number' ? r.teams.home.id : undefined,
        awayTeamId: typeof r.teams?.away?.id === 'number' ? r.teams.away.id : undefined,
        league: leagueLabel,
        leagueCode: String(r.league?.id || ''),
        status: stShort,
        scoreHome,
        scoreAway,
        isExtraTimeScore,
        source: meta?.isSample ? 'sample' : 'api-football',
        isSample: meta?.isSample,
        provenance,
        odds: null,
      };
    });
    return { matches, detectedType: 'api-football' };
  }

  return { matches: [], detectedType: 'unknown' };
}

export function extractOddsSnapshotFromEvent(
  eventObj: Record<string, any>,
  fetchedAt = new Date().toISOString()
): OddsLineSnapshot | null {
  const bookmakers = Array.isArray(eventObj.bookmakers) ? eventObj.bookmakers : [];
  if (bookmakers.length === 0) return null;

  const preferredOrder = ['pinnacle', 'bet365', 'onexbet', 'marathonbet', 'williamhill', 'unibet'];
  const sorted = [...bookmakers].sort((a, b) => {
    const ia = preferredOrder.indexOf(String(a.key || '').toLowerCase());
    const ib = preferredOrder.indexOf(String(b.key || '').toLowerCase());
    const scoreA = ia === -1 ? 99 : ia;
    const scoreB = ib === -1 ? 99 : ib;
    return scoreA - scoreB;
  });

  const primary = sorted[0];
  const primaryKey = String(primary.key || primary.title || 'odds_api').toLowerCase();
  const homeTeamName = normalizeTeamName(String(eventObj.home_team || ''));
  const awayTeamName = normalizeTeamName(String(eventObj.away_team || ''));

  let home1x2: number | null = null;
  let draw1x2: number | null = null;
  let away1x2: number | null = null;
  let ahLine: number | null = null;
  let ahHomeOdds: number | null = null;
  let ahAwayOdds: number | null = null;
  let ouLine: number | null = null;
  let overOdds: number | null = null;
  let underOdds: number | null = null;

  for (const bm of sorted) {
    const markets = Array.isArray(bm.markets) ? bm.markets : [];
    for (const mk of markets) {
      const outcomes = Array.isArray(mk.outcomes) ? mk.outcomes : [];
      if (mk.key === 'h2h' && home1x2 === null) {
        for (const oc of outcomes) {
          const nameNorm = normalizeTeamName(String(oc.name || ''));
          if (nameNorm === 'draw') {
            draw1x2 = typeof oc.price === 'number' ? oc.price : null;
          } else if (teamsLikelySame(nameNorm, homeTeamName)) {
            home1x2 = typeof oc.price === 'number' ? oc.price : null;
          } else if (teamsLikelySame(nameNorm, awayTeamName)) {
            away1x2 = typeof oc.price === 'number' ? oc.price : null;
          }
        }
      }
      if (mk.key === 'spreads' && ahHomeOdds === null) {
        for (const oc of outcomes) {
          const nameNorm = normalizeTeamName(String(oc.name || ''));
          if (teamsLikelySame(nameNorm, homeTeamName)) {
            ahLine = typeof oc.point === 'number' ? oc.point : null;
            ahHomeOdds = typeof oc.price === 'number' ? oc.price : null;
          } else if (teamsLikelySame(nameNorm, awayTeamName)) {
            ahAwayOdds = typeof oc.price === 'number' ? oc.price : null;
          }
        }
      }
      if (mk.key === 'totals' && overOdds === null) {
        for (const oc of outcomes) {
          const nameLower = String(oc.name || '').toLowerCase();
          if (nameLower === 'over') {
            ouLine = typeof oc.point === 'number' ? oc.point : null;
            overOdds = typeof oc.price === 'number' ? oc.price : null;
          } else if (nameLower === 'under') {
            underOdds = typeof oc.price === 'number' ? oc.price : null;
          }
        }
      }
    }
  }

  return {
    eventId: String(eventObj.id || ''),
    bookmaker: String(primary.title || primary.key || 'Odds API'),
    bookmakerKey: primaryKey,
    lastUpdate: primary.last_update,
    fetchedAt,
    home1x2,
    draw1x2,
    away1x2,
    ahLine,
    ahHomeOdds,
    ahAwayOdds,
    ouLine,
    overOdds,
    underOdds,
    rawBookmakersCount: bookmakers.length,
  };
}

export function normalizeTeamName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|sc|afc|ac|as|ss|ud|rc|sd|cd|ca|sv|vfb|tsg|rb|fk|sk|de|futbol|club)\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\bman\b/g, 'manchester')
    .replace(/\bbarca\b/g, 'barcelona')
    .replace(/\batleti\b/g, 'atletico madrid')
    .replace(/\bwolves\b/g, 'wolverhampton')
    .replace(/\bspurs\b/g, 'tottenham')
    .replace(/\bnottm\b/g, 'nottingham')
    .replace(/\bpsg\b/g, 'paris saint germain')
    .replace(/\s+/g, ' ')
    .trim();
}

export function teamsLikelySame(aRaw: string, bRaw: string): boolean {
  const a = normalizeTeamName(aRaw);
  const b = normalizeTeamName(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  if (a.includes(b) || b.includes(a)) return true;

  const tokensA = a.split(' ').filter((t) => t.length >= 3);
  const tokensB = b.split(' ').filter((t) => t.length >= 3);
  if (tokensA.length === 0 || tokensB.length === 0) return false;
  const overlap = tokensA.filter((t) => tokensB.includes(t));
  return overlap.length >= 1 && overlap.length / Math.min(tokensA.length, tokensB.length) >= 0.6;
}

export function mapLeagueToOddsSportKey(leagueCode?: string, leagueName?: string): string | null {
  const code = (leagueCode || '').toUpperCase().trim();
  const name = (leagueName || '').toLowerCase();

  if (code === 'PL' || code === '39' || (name.includes('premier league') && !name.includes('canada') && !name.includes('egypt') && !name.includes('russia') && !name.includes('ukraine') && !name.includes('scotland'))) {
    return 'soccer_epl';
  }
  if (code === 'PD' || code === '140' || name.includes('la liga') || (name.includes('primera division') && (name.includes('spain') || !name.includes('(')))) {
    return 'soccer_spain_la_liga';
  }
  if (code === 'BSA' || code === '71' || name.includes('brasileir') || (name.includes('serie a') && name.includes('brazil'))) {
    return 'soccer_brazil_campeonato';
  }
  if (code === 'SA' || code === '135' || (name.includes('serie a') && (name.includes('italy') || !name.includes('brazil')))) {
    return 'soccer_italy_serie_a';
  }
  if (code === 'BL1' || code === '78' || (name.includes('bundesliga') && !name.includes('austria') && !name.includes('2.'))) {
    return 'soccer_germany_bundesliga';
  }
  if (code === 'FL1' || code === '61' || name.includes('ligue 1')) return 'soccer_france_ligue_one';
  if (code === 'CL' || code === '2' || name.includes('uefa champions league') || name === 'champions league') {
    return 'soccer_uefa_champs_league';
  }
  if (code === 'EL' || code === '3' || name.includes('uefa europa league') || name === 'europa league') {
    return 'soccer_uefa_europa_league';
  }
  if (code === '848' || name.includes('conference league')) return 'soccer_uefa_europa_conference_league';
  if (code === 'DED' || code === '88' || name.includes('eredivisie')) return 'soccer_netherlands_eredivisie';
  if (code === 'PPL' || code === '94' || name.includes('primeira liga')) return 'soccer_portugal_primeira_liga';
  if (code === 'ELC' || code === '40' || (name.includes('championship') && (name.includes('england') || code === 'ELC' || !name.includes('(')))) {
    return 'soccer_efl_champ';
  }
  if (code === '128' || (name.includes('argentina') && (name.includes('liga profesional') || name.includes('primera')))) {
    return 'soccer_argentina_primera_division';
  }
  if (code === '253' || name.includes('major league soccer')) return 'soccer_usa_mls';
  if (code === '262' || name.includes('liga mx')) return 'soccer_mexico_ligamx';
  if (code === '307' || name.includes('saudi') || name.includes('pro league')) return 'soccer_saudi_professional_league';
  if (code === '98' || name.includes('j1 league') || name.includes('j. league')) return 'soccer_japan_j_league';
  if (code === '203' || name.includes('super lig')) return 'soccer_turkey_super_league';
  if (code === '144' || (name.includes('jupiler') && name.includes('belgium'))) return 'soccer_belgium_first_div';
  if (code === '179' || (name.includes('premiership') && name.includes('scotland'))) return 'soccer_spl';
  if (code === '79' || name.includes('2. bundesliga')) return 'soccer_germany_bundesliga2';
  if (code === '136' || (name.includes('serie b') && name.includes('italy'))) return 'soccer_italy_serie_b';
  if (code === '141' || name.includes('segunda division')) return 'soccer_spain_segunda_division';
  if (code === '62' || name.includes('ligue 2')) return 'soccer_france_ligue_two';
  if (code === 'WC' || code === '1' || name.includes('world cup')) return 'soccer_fifa_world_cup';
  return null;
}

export function mergeOddsIntoMatches(
  matches: MatchItem[],
  oddsRaw: unknown,
  meta?: { fetchedAt?: string; fromCache?: boolean; isSample?: boolean }
): {
  updatedMatches: MatchItem[];
  matchedCount: number;
  totalEvents: number;
} {
  if (!Array.isArray(oddsRaw)) {
    return { updatedMatches: matches, matchedCount: 0, totalEvents: 0 };
  }

  const fetchedAt = meta?.fetchedAt || new Date().toISOString();
  let matchedCount = 0;
  const updatedMatches: MatchItem[] = matches.map((m): MatchItem => {
    const matchedEvent = oddsRaw.find((ev) => {
      if (!ev || typeof ev !== 'object') return false;
      const e = ev as Record<string, any>;
      const evCommence = typeof e.commence_time === 'string' ? e.commence_time : undefined;
      if (!isWithinKickoffWindow(m.utcDate || m.date, evCommence, 36)) return false;
      const evHome = String(e.home_team || '');
      const evAway = String(e.away_team || '');
      const homeMatch =
        teamsLikelySame(m.home, evHome) ||
        (m.homeFullName ? teamsLikelySame(m.homeFullName, evHome) : false);
      const awayMatch =
        teamsLikelySame(m.away, evAway) ||
        (m.awayFullName ? teamsLikelySame(m.awayFullName, evAway) : false);
      return homeMatch && awayMatch;
    }) as Record<string, any> | undefined;

    if (!matchedEvent) return m;
    const snapshot = extractOddsSnapshotFromEvent(matchedEvent, fetchedAt);
    if (!snapshot) return m;
    matchedCount += 1;
    const oddsFreshness: FreshnessStatus = meta?.isSample
      ? 'unknown'
      : evaluateTimestampFreshness(snapshot.lastUpdate || fetchedAt, 60);
    return {
      ...m,
      odds: snapshot,
      oddsProvenance: {
        sourceName: meta?.isSample
          ? `sample-odds (${snapshot.bookmaker})`
          : `the-odds-api (${snapshot.bookmaker})`,
        fetchedAt,
        eventTime: snapshot.lastUpdate || matchedEvent.commence_time || undefined,
        freshnessStatus: oddsFreshness,
        validationStatus:
          snapshot.home1x2 && snapshot.ahLine !== null ? 'valid' : 'partial',
        detail: meta?.fromCache ? 'Cached odds payload' : undefined,
      },
    };
  });

  return {
    updatedMatches,
    matchedCount,
    totalEvents: oddsRaw.length,
  };
}

export function createDefaultAnalysis(match: MatchItem): AngineAnalysis {
  const odds = match.odds;
  const defaultOdds = odds?.ahHomeOdds || odds?.home1x2 || odds?.overOdds || 1.9;
  const defaultLine =
    odds?.ahLine !== null && odds?.ahLine !== undefined ? String(odds.ahLine) : '';

  return {
    lineupHomeNote: '',
    lineupAwayNote: '',
    playersOutHome: '',
    playersOutAway: '',
    homeStreakNote: '',
    xBursa: 'belum',
    pompaNote: '',
    kamarGol: '',
    oddsKunci: odds?.ahHomeOdds ? String(odds.ahHomeOdds) : '',
    oddsTutup: '',
    market: odds?.ahHomeOdds ? 'AH_HOME' : '1X2_HOME',
    marketLine: defaultLine,
    decimalOdds: Number(defaultOdds.toFixed(2)),
    confidence: 'PANTAU',
    alasan: '',
  };
}

export function getMarketLabel(market: MarketChoice): string {
  switch (market) {
    case '1X2_HOME':
      return '1X2 Tuan Rumah (1)';
    case '1X2_DRAW':
      return '1X2 Seri (X)';
    case '1X2_AWAY':
      return '1X2 Tamu (2)';
    case 'DC_1X':
      return 'Double Chance 1X';
    case 'DC_X2':
      return 'Double Chance X2';
    case 'DC_12':
      return 'Double Chance 12';
    case 'DNB_HOME':
      return 'DNB Tuan Rumah';
    case 'DNB_AWAY':
      return 'DNB Tamu';
    case 'AH_HOME':
      return 'AH Tuan Rumah';
    case 'AH_AWAY':
      return 'AH Tamu';
    case 'OVER':
      return 'Over Gol (O)';
    case 'UNDER':
      return 'Under Gol (U)';
    case 'BTTS_YES':
      return 'BTTS Ya';
    case 'BTTS_NO':
      return 'BTTS Tidak';
    case 'TEAM_HOME_O15':
      return 'Team Total Home O1.5';
    case 'TEAM_AWAY_O15':
      return 'Team Total Away O1.5';
  }
}

export function getXBursaLabel(xb: XBursaType): string {
  switch (xb) {
    case 'ngepur':
      return 'Ngepur';
    case 'nahan':
      return 'Nahan';
    case 'jebak':
      return 'Jebak';
    case 'belum':
      return 'Belum Ditentukan';
  }
}

export function getOutcomeLabel(outcome: PickOutcome): string {
  switch (outcome) {
    case 'PENDING':
      return 'Menunggu FT';
    case 'WIN':
      return 'Menang Penuh';
    case 'HALF_WIN':
      return 'Menang Setengah';
    case 'VOID':
      return 'Seri / Void';
    case 'HALF_LOSE':
      return 'Kalah Setengah';
    case 'LOSE':
      return 'Kalah Penuh';
  }
}

export function getLegSettlementFactor(decimalOdds: number, outcome: PickOutcome): number {
  const safeOdds = Number.isFinite(decimalOdds) && decimalOdds > 1 ? decimalOdds : 1;
  switch (outcome) {
    case 'WIN':
      return safeOdds;
    case 'HALF_WIN':
      return 1 + (safeOdds - 1) / 2;
    case 'VOID':
    case 'PENDING':
      return 1;
    case 'HALF_LOSE':
      return 0.5;
    case 'LOSE':
      return 0;
  }
}

export function calculateParlayProjectedOdds(legs: Pick<ParlayLeg, 'decimalOdds'>[]): number {
  if (legs.length === 0) return 0;
  return legs.reduce((acc, leg) => {
    const o = Number.isFinite(leg.decimalOdds) && leg.decimalOdds >= 1 ? leg.decimalOdds : 1;
    return acc * o;
  }, 1);
}

export function calculateParlaySettledFactor(legs: ParlayLeg[]): number {
  if (legs.length === 0) return 0;
  return legs.reduce((acc, leg) => acc * getLegSettlementFactor(leg.decimalOdds, leg.outcome), 1);
}

export function deriveTicketOutcome(legs: ParlayLeg[]): PickOutcome {
  if (legs.length === 0) return 'PENDING';
  if (legs.some((l) => l.outcome === 'LOSE')) return 'LOSE';
  if (legs.some((l) => l.outcome === 'PENDING')) return 'PENDING';
  const factor = calculateParlaySettledFactor(legs);
  const projected = calculateParlayProjectedOdds(legs);
  if (factor === 0) return 'LOSE';
  if (Math.abs(factor - 1) < 0.0001) return 'VOID';
  if (factor < 1) return 'HALF_LOSE';
  if (factor < projected - 0.001) return 'HALF_WIN';
  return 'WIN';
}

export function parseStandingsPayload(
  leagueCode: string,
  raw: unknown
): LeagueStandingsData | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, any>;
  const standingsList = Array.isArray(obj.standings) ? obj.standings : [];
  const totalBlock =
    standingsList.find((s: any) => s?.type === 'TOTAL') || standingsList[0] || null;
  const rawTable: any[] = Array.isArray(totalBlock?.table)
    ? totalBlock.table
    : Array.isArray(obj.table)
      ? obj.table
      : [];

  if (rawTable.length === 0) return null;

  const rows: StandingRow[] = rawTable.map((row, idx) => ({
    position: Number(row.position ?? idx + 1),
    teamId: typeof row.team?.id === 'number' ? row.team.id : undefined,
    teamName: String(row.team?.name || row.teamName || '-'),
    shortName: String(row.team?.shortName || row.team?.name || row.shortName || '-'),
    tla: row.team?.tla ? String(row.team.tla) : undefined,
    playedGames: Number(row.playedGames ?? 0),
    won: Number(row.won ?? 0),
    draw: Number(row.draw ?? 0),
    lost: Number(row.lost ?? 0),
    points: Number(row.points ?? 0),
    goalsFor: Number(row.goalsFor ?? 0),
    goalsAgainst: Number(row.goalsAgainst ?? 0),
    goalDifference: Number(row.goalDifference ?? 0),
    form: typeof row.form === 'string' ? row.form : undefined,
  }));

  const startYear = String(obj.season?.startDate || '').slice(0, 4);
  const endYear = String(obj.season?.endDate || '').slice(2, 4);
  const seasonLabel = startYear && endYear ? `${startYear}/${endYear}` : undefined;

  return {
    leagueCode,
    leagueName: String(obj.competition?.name || leagueCode),
    seasonLabel,
    updatedAt: new Date().toISOString(),
    rows,
  };
}

export function findMatchingOddsHistory(
  match: MatchItem,
  oddsHistoryMap?: Record<string, OddsHistoryEntry> | null
): OddsHistoryEntry | null {
  if (!oddsHistoryMap) return null;
  const entries = Object.values(oddsHistoryMap);
  if (entries.length === 0) return null;

  if (match.odds?.eventId) {
    const byEvent = entries.find((e) => e.eventId === match.odds?.eventId);
    if (byEvent) return byEvent;
  }

  return (
    entries.find((e) => {
      if (!isWithinKickoffWindow(match.utcDate || match.date, e.commenceTime, 36)) return false;
      const hOk =
        teamsLikelySame(match.home, e.homeTeam) ||
        (match.homeFullName ? teamsLikelySame(match.homeFullName, e.homeTeam) : false);
      const aOk =
        teamsLikelySame(match.away, e.awayTeam) ||
        (match.awayFullName ? teamsLikelySame(match.awayFullName, e.awayTeam) : false);
      return hOk && aOk;
    }) || null
  );
}

function settleLineDiff(diff: number): PickOutcome {
  if (diff > 0.25) return 'WIN';
  if (Math.abs(diff - 0.25) < 0.001) return 'HALF_WIN';
  if (Math.abs(diff) < 0.001) return 'VOID';
  if (Math.abs(diff + 0.25) < 0.001) return 'HALF_LOSE';
  return 'LOSE';
}

export function settleMarketOutcome(
  market: MarketChoice,
  marketLine: string,
  homeGoals: number,
  awayGoals: number
): PickOutcome {
  const line = Number.parseFloat(String(marketLine).replace(',', '.'));
  const total = homeGoals + awayGoals;

  switch (market) {
    case '1X2_HOME':
      return homeGoals > awayGoals ? 'WIN' : 'LOSE';
    case '1X2_DRAW':
      return homeGoals === awayGoals ? 'WIN' : 'LOSE';
    case '1X2_AWAY':
      return awayGoals > homeGoals ? 'WIN' : 'LOSE';
    case 'DC_1X':
      return homeGoals >= awayGoals ? 'WIN' : 'LOSE';
    case 'DC_X2':
      return awayGoals >= homeGoals ? 'WIN' : 'LOSE';
    case 'DC_12':
      return homeGoals !== awayGoals ? 'WIN' : 'LOSE';
    case 'DNB_HOME':
      return homeGoals > awayGoals ? 'WIN' : homeGoals === awayGoals ? 'VOID' : 'LOSE';
    case 'DNB_AWAY':
      return awayGoals > homeGoals ? 'WIN' : homeGoals === awayGoals ? 'VOID' : 'LOSE';
    case 'AH_HOME': {
      const h = Number.isFinite(line) ? line : 0;
      return settleLineDiff(homeGoals - awayGoals + h);
    }
    case 'AH_AWAY': {
      const h = Number.isFinite(line) ? line : 0;
      return settleLineDiff(awayGoals - homeGoals + h);
    }
    case 'OVER': {
      const ou = Number.isFinite(line) ? line : 2.5;
      return settleLineDiff(total - ou);
    }
    case 'UNDER': {
      const ou = Number.isFinite(line) ? line : 2.5;
      return settleLineDiff(ou - total);
    }
    case 'BTTS_YES':
      return homeGoals > 0 && awayGoals > 0 ? 'WIN' : 'LOSE';
    case 'BTTS_NO':
      return homeGoals === 0 || awayGoals === 0 ? 'WIN' : 'LOSE';
    case 'TEAM_HOME_O15': {
      const tLine = Number.isFinite(line) ? line : 1.5;
      return settleLineDiff(homeGoals - tLine);
    }
    case 'TEAM_AWAY_O15': {
      const tLine = Number.isFinite(line) ? line : 1.5;
      return settleLineDiff(awayGoals - tLine);
    }
  }
}

export const SAMPLE_FOOTBALL_DATA = {
  matches: [
    {
      id: 90101,
      utcDate: '2026-12-02T19:45:00Z',
      status: 'SCHEDULED',
      homeTeam: { name: 'Arsenal FC', shortName: 'Arsenal' },
      awayTeam: { name: 'Brentford FC', shortName: 'Brentford' },
      score: { fullTime: { home: null, away: null } },
      competition: { name: 'Premier League', code: 'PL' },
    },
    {
      id: 90102,
      utcDate: '2026-12-02T20:00:00Z',
      status: 'FINISHED',
      homeTeam: { name: 'Chelsea FC', shortName: 'Chelsea' },
      awayTeam: { name: 'Crystal Palace FC', shortName: 'Crystal Palace' },
      score: { fullTime: { home: 2, away: 1 } },
      competition: { name: 'Premier League', code: 'PL' },
    },
    {
      id: 90103,
      utcDate: '2026-12-02T20:15:00Z',
      status: 'FINISHED',
      homeTeam: { name: 'Liverpool FC', shortName: 'Liverpool' },
      awayTeam: { name: 'Sunderland AFC', shortName: 'Sunderland' },
      score: { fullTime: { home: 1, away: 1 } },
      competition: { name: 'Premier League', code: 'PL' },
    },
    {
      id: 90104,
      utcDate: '2026-12-02T20:30:00Z',
      status: 'SCHEDULED',
      homeTeam: { name: 'Real Madrid CF', shortName: 'Real Madrid' },
      awayTeam: { name: 'Athletic Club', shortName: 'Athletic' },
      score: { fullTime: { home: null, away: null } },
      competition: { name: 'La Liga', code: 'PD' },
    },
  ],
};

export const SAMPLE_ODDS_DATA = [
  {
    id: 'odds-sample-1',
    sport_key: 'soccer_epl',
    sport_title: 'EPL',
    commence_time: '2026-12-02T19:45:00Z',
    home_team: 'Arsenal',
    away_team: 'Brentford',
    bookmakers: [
      {
        key: 'pinnacle',
        title: 'Pinnacle',
        last_update: '2026-12-02T10:30:00Z',
        markets: [
          {
            key: 'h2h',
            outcomes: [
              { name: 'Arsenal', price: 1.42 },
              { name: 'Draw', price: 4.85 },
              { name: 'Brentford', price: 7.4 },
            ],
          },
          {
            key: 'spreads',
            outcomes: [
              { name: 'Arsenal', price: 1.91, point: -1.25 },
              { name: 'Brentford', price: 1.99, point: 1.25 },
            ],
          },
          {
            key: 'totals',
            outcomes: [
              { name: 'Over', price: 1.88, point: 2.75 },
              { name: 'Under', price: 2.02, point: 2.75 },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'odds-sample-2',
    sport_key: 'soccer_spain_la_liga',
    sport_title: 'La Liga',
    commence_time: '2026-12-02T20:30:00Z',
    home_team: 'Real Madrid',
    away_team: 'Athletic Bilbao',
    bookmakers: [
      {
        key: 'pinnacle',
        title: 'Pinnacle',
        last_update: '2026-12-02T10:32:00Z',
        markets: [
          {
            key: 'h2h',
            outcomes: [
              { name: 'Real Madrid', price: 1.56 },
              { name: 'Draw', price: 4.25 },
              { name: 'Athletic Bilbao', price: 5.8 },
            ],
          },
          {
            key: 'spreads',
            outcomes: [
              { name: 'Real Madrid', price: 1.95, point: -1.0 },
              { name: 'Athletic Bilbao', price: 1.95, point: 1.0 },
            ],
          },
          {
            key: 'totals',
            outcomes: [
              { name: 'Over', price: 1.86, point: 2.5 },
              { name: 'Under', price: 2.04, point: 2.5 },
            ],
          },
        ],
      },
    ],
  },
];
