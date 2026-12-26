// Hourly forecast from the US National Weather Service (api.weather.gov): free, no key, US only.
// Weather Underground's own hourly forecast needs a paid licence, so the app's hourly row comes from here.
// Hours come back as { t, temp (°F), pop (%), icon (a forecast icon name in app.js), phrase }.

const BASE = 'https://api.weather.gov';
const points = new Map(); // "lat,lon" -> the hourly forecast URL for that spot's forecast grid square

async function getJson(url) {
  // Give up after 8 s: weather.gov can hang during outages, and the refresh waits on this.
  const res = await fetch(url, { headers: { Accept: 'application/geo+json' }, signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`weather.gov returned ${res.status}`); // 404 outside the US
  return res.json();
}

// The weather.gov icon URL names the sky first, e.g. .../icons/land/night/rain,40/tsra,60?size=small.
function iconFor(url, day) {
  const m = /\/icons\/land\/(?:day|night)\/([a-z_]+)/.exec(url || '');
  const k = m?.[1] || '';
  if (/^(tsra|tornado|hurricane|tropical_storm)/.test(k)) return 'storm';
  if (/snow|sleet|fzra|blizzard/.test(k)) return 'snow';
  if (/^rain/.test(k)) return 'rain';
  if (/^(fog|haze|smoke|dust)/.test(k)) return 'fog';
  if (/^wind_/.test(k)) return 'wind';
  if (k === 'bkn' || k === 'ovc') return 'cloud';
  if (k === 'sct') return day ? 'partly' : 'moon'; // the partly-cloudy icon has a sun in it
  return day ? 'sun' : 'moon';
}

async function point(lat, lon) {
  // weather.gov wants no more than four decimals.
  const at = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (!points.has(at)) points.set(at, (await getJson(`${BASE}/points/${at}`)).properties);
  return points.get(at);
}

const LAYER = { SKC: 0.05, CLR: 0.05, FEW: 0.2, SCT: 0.45, BKN: 0.8, OVC: 1, VV: 1 };
const stations = new Map(); // the stations URL for a grid square -> the nearest few station ids

/**
 * The latest official observation near a spot, as conditions.js reads it:
 * { t, src: 'nws', phrase, cloud (0-1 or null), wet, snow, fog }, or null when no nearby station
 * has reported in the last two hours. Stations sometimes send a blank report, so the nearest
 * three are tried in turn.
 */
export async function observation(lat, lon) {
  const url = (await point(lat, lon)).observationStations;
  if (!stations.has(url)) {
    const j = await getJson(`${url}?limit=3`);
    stations.set(url, (j.features || []).slice(0, 3).map(f => f.properties?.stationIdentifier).filter(Boolean));
  }
  for (const id of stations.get(url)) {
    const p = (await getJson(`${BASE}/stations/${id}/observations/latest`).catch(() => null))?.properties;
    const t = Date.parse(p?.timestamp);
    if (!p?.textDescription || !(Date.now() - t < 2 * 36e5)) continue;
    const phrase = p.textDescription, s = phrase.toLowerCase();
    const snow = /snow|flurr|sleet|ice pellets|wintry|blizzard/.test(s);
    const layers = (p.cloudLayers || []).map(l => LAYER[l.amount]).filter(v => v != null);
    return {
      t, src: 'nws', phrase, snow,
      wet: snow || /rain|drizzle|shower|thunder|hail/.test(s),
      fog: /fog/.test(s) && !(p.visibility?.value >= 1600), // "Fog/Mist" is usually only mist: fog is under a mile
      cloud: layers.length ? Math.max(...layers) : null,
    };
  }
  return null;
}

export async function hours(lat, lon, n = 24) {
  const j = await getJson((await point(lat, lon)).forecastHourly);
  const now = Date.now();
  return (j.properties?.periods || [])
    .filter(p => Date.parse(p.endTime) > now)
    .slice(0, n)
    .map(p => ({
      t: Date.parse(p.startTime),
      temp: p.temperatureUnit === 'C' ? p.temperature * 9 / 5 + 32 : p.temperature,
      pop: p.probabilityOfPrecipitation?.value ?? null,
      icon: iconFor(p.icon, p.isDaytime),
      phrase: p.shortForecast || '',
    }));
}
