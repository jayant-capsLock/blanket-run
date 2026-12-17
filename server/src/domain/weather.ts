export interface Forecast {
  lowC: number;
  source: 'open-meteo' | 'estimate';
}

export interface ForecastProvider {
  get(lat: number, lng: number, now: number): Promise<Forecast>;
}

/**
 * Tonight's forecast low for a shelter, cached per ~1km grid cell.
 * Open-Meteo needs no API key. If the network is unavailable (offline demo, rate limit),
 * we fall back to a seasonal estimate and say so in the UI rather than inventing a number.
 */
export class WeatherService implements ForecastProvider {
  private cache = new Map<string, { at: number; value: Forecast }>();
  constructor(
    private ttlMs = 60 * 60 * 1000,
    private fallbackLowC = 5,
  ) {}

  async get(lat: number, lng: number, now: number): Promise<Forecast> {
    const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const hit = this.cache.get(key);
    if (hit && now - hit.at < this.ttlMs) return hit.value;

    try {
      const url =
        `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
        `&daily=temperature_2m_min&forecast_days=1&timezone=Asia%2FKolkata`;
      const res = await fetch(url, { signal: AbortSignal.timeout(2500) });
      if (!res.ok) throw new Error(`weather HTTP ${res.status}`);
      const data: any = await res.json();
      const low = data?.daily?.temperature_2m_min?.[0];
      if (typeof low !== 'number' || !Number.isFinite(low)) throw new Error('weather payload missing temperature');
      const value: Forecast = { lowC: Math.round(low * 10) / 10, source: 'open-meteo' };
      this.cache.set(key, { at: now, value });
      return value;
    } catch {
      if (hit) return hit.value;
      return { lowC: this.fallbackLowC, source: 'estimate' };
    }
  }
}

export class StaticForecast implements ForecastProvider {
  constructor(private lowC = 5) {}
  async get(): Promise<Forecast> {
    return { lowC: this.lowC, source: 'estimate' };
  }
}
