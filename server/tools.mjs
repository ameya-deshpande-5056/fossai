// Built-in live tools for fossai (zero API keys required)

const UA = 'fossai/1.0 (Linux local AI workspace)';

async function fetchJson(url, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'application/json' },
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function toolWebSearch(query) {
  const started = Date.now();
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const data = await fetchJson(url);
    const sources = [];
    if (data.AbstractText && data.AbstractURL) {
      sources.push({
        title: data.Heading || query,
        url: data.AbstractURL,
        snippet: data.AbstractText,
        domain: safeDomain(data.AbstractURL),
      });
    }
    const topics = Array.isArray(data.RelatedTopics) ? data.RelatedTopics : [];
    for (const item of topics) {
      if (sources.length >= 5) break;
      if (item.Text && item.FirstURL) {
        sources.push({
          title: item.Text.split(' - ')[0].slice(0, 72),
          url: item.FirstURL,
          snippet: item.Text,
          domain: safeDomain(item.FirstURL),
        });
      } else if (Array.isArray(item.Topics)) {
        for (const sub of item.Topics) {
          if (sources.length >= 5) break;
          if (sub.Text && sub.FirstURL) {
            sources.push({
              title: sub.Text.split(' - ')[0].slice(0, 72),
              url: sub.FirstURL,
              snippet: sub.Text,
              domain: safeDomain(sub.FirstURL),
            });
          }
        }
      }
    }
    // Fallback to Wikipedia search if DDG instant answer returned nothing
    if (sources.length === 0) {
      const wiki = await toolWikipedia(query);
      if (wiki.ok && wiki.sources.length) {
        return { ...wiki, name: 'web_search', label: `Searched "${query}"`, durationMs: Date.now() - started };
      }
    }
    return {
      ok: true,
      name: 'web_search',
      label: `Searched "${query}"`,
      summary: sources.length ? `Found ${sources.length} result${sources.length > 1 ? 's' : ''}` : 'No instant results found',
      sources,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'web_search', label: `Search "${query}"`, error: String(err.message || err), sources: [], durationMs: Date.now() - started };
  }
}

export async function toolWikipedia(query) {
  const started = Date.now();
  try {
    const url = `https://en.wikipedia.org/w/api.php?action=opensearch&search=${encodeURIComponent(query)}&limit=3&format=json`;
    const data = await fetchJson(url);
    const titles = data[1] || [];
    const descs = data[2] || [];
    const links = data[3] || [];
    const sources = [];
    for (let i = 0; i < titles.length; i++) {
      let snippet = descs[i] || '';
      if (i === 0) {
        try {
          const sum = await fetchJson(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titles[i])}`, 5000);
          if (sum.extract) snippet = sum.extract;
        } catch {}
      }
      sources.push({ title: titles[i], url: links[i], snippet, domain: 'en.wikipedia.org' });
    }
    return {
      ok: true,
      name: 'wikipedia',
      label: `Wikipedia: ${query}`,
      summary: sources.length ? sources[0].title : 'No article found',
      sources,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'wikipedia', label: `Wikipedia: ${query}`, error: String(err.message || err), sources: [], durationMs: Date.now() - started };
  }
}

export async function toolWeather(city) {
  const started = Date.now();
  try {
    const geo = await fetchJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1&format=json`);
    const place = geo.results?.[0];
    if (!place) {
      return { ok: false, name: 'weather', label: `Weather: ${city}`, error: `Could not find location "${city}"`, sources: [], durationMs: Date.now() - started };
    }
    const wx = await fetchJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,apparent_temperature,wind_speed_10m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=3`
    );
    const c = wx.current;
    const labelPlace = [place.name, place.admin1, place.country].filter(Boolean).join(', ');
    return {
      ok: true,
      name: 'weather',
      label: `Weather in ${labelPlace}`,
      summary: `${Math.round(c.temperature_2m)}°C · Humidity ${c.relative_humidity_2m}% · Wind ${Math.round(c.wind_speed_10m)} km/h`,
      data: {
        location: labelPlace,
        tempC: c.temperature_2m,
        feelsLikeC: c.apparent_temperature,
        humidity: c.relative_humidity_2m,
        windKmh: c.wind_speed_10m,
        code: c.weather_code,
        daily: wx.daily,
      },
      sources: [{ title: 'Open-Meteo Forecast', url: 'https://open-meteo.com/', domain: 'open-meteo.com', snippet: `Live forecast for ${labelPlace}` }],
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'weather', label: `Weather: ${city}`, error: String(err.message || err), sources: [], durationMs: Date.now() - started };
  }
}

export async function toolCrypto(symbolOrName) {
  const started = Date.now();
  const map = { btc: 'bitcoin', bitcoin: 'bitcoin', eth: 'ethereum', ethereum: 'ethereum', sol: 'solana', solana: 'solana', doge: 'dogecoin', ada: 'cardano', xrp: 'ripple', dot: 'polkadot' };
  const id = map[symbolOrName.toLowerCase().trim()] || symbolOrName.toLowerCase().trim();
  try {
    const data = await fetchJson(`https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(id)}&vs_currencies=usd,inr,eur&include_24hr_change=true`);
    const info = data[id];
    if (!info) {
      return { ok: false, name: 'crypto', label: `Price: ${id}`, error: `Token "${id}" not found`, sources: [], durationMs: Date.now() - started };
    }
    const chg = typeof info.usd_24h_change === 'number' ? info.usd_24h_change.toFixed(2) : '0.00';
    return {
      ok: true,
      name: 'crypto',
      label: `Market price: ${id.toUpperCase()}`,
      summary: `$${Number(info.usd).toLocaleString()} (${Number(chg) >= 0 ? '+' : ''}${chg}% 24h)`,
      data: { id, ...info },
      sources: [{ title: `CoinGecko — ${id}`, url: `https://www.coingecko.com/en/coins/${id}`, domain: 'coingecko.com', snippet: `USD $${info.usd} · EUR €${info.eur} · INR ₹${info.inr}` }],
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'crypto', label: `Price: ${id}`, error: String(err.message || err), sources: [], durationMs: Date.now() - started };
  }
}

export function toolCalculator(expr) {
  const started = Date.now();
  const clean = expr.replace(/[^0-9+\-*/().%^ \t]/g, '').replace(/\^/g, '**');
  if (!clean.trim()) {
    return { ok: false, name: 'calculator', label: 'Calculator', error: 'Invalid expression', durationMs: Date.now() - started };
  }
  try {
    // Safe arithmetic-only evaluator (no identifiers allowed after regex scrub)
    const val = Function(`"use strict"; return (${clean});`)();
    if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error('Result is not finite');
    return {
      ok: true,
      name: 'calculator',
      label: `Calculated ${expr.trim()}`,
      summary: `= ${Number(val.toPrecision(12))}`,
      data: { expression: expr.trim(), result: Number(val.toPrecision(12)) },
      sources: [],
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'calculator', label: 'Calculator', error: String(err.message || err), durationMs: Date.now() - started };
  }
}

export async function toolWebFetch(url) {
  const started = Date.now();
  try {
    if (!/^https?:\/\//i.test(url)) throw new Error('Only http/https URLs are supported');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const text = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 4000);
    return {
      ok: true,
      name: 'web_fetch',
      label: `Fetched ${safeDomain(url)}`,
      summary: `Extracted ${text.length.toLocaleString()} characters`,
      data: { url, text },
      sources: [{ title: safeDomain(url), url, domain: safeDomain(url), snippet: text.slice(0, 220) }],
      durationMs: Date.now() - started,
    };
  } catch (err) {
    return { ok: false, name: 'web_fetch', label: `Fetch ${url}`, error: String(err.message || err), sources: [], durationMs: Date.now() - started };
  }
}

export function detectToolsForPrompt(prompt, webEnabled = true) {
  const p = prompt.trim();
  const lower = p.toLowerCase();
  const tasks = [];

  if (/\b(play chess|chess game|chess board|start chess)\b/i.test(lower)) {
    tasks.push({ type: 'chess' });
  }
  const mathMatch = p.match(/^(?:calc(?:ulate)?|what(?:'s| is))\s+([0-9+\-*/().%^ ]{3,60})\s*\??$/i)
    || p.match(/^([0-9]+(?:\.[0-9]+)?\s*[+\-*/%^]\s*[0-9().+\-*/%^ ]+)$/);
  if (mathMatch) {
    tasks.push({ type: 'calculator', arg: mathMatch[1].trim() });
  }
  const weatherMatch = lower.match(/\bweather\s+(?:in|for|at)\s+([a-z\s,.'-]{2,40})/i);
  if (weatherMatch && webEnabled) {
    tasks.push({ type: 'weather', arg: weatherMatch[1].replace(/[?.!]+$/, '').trim() });
  }
  const cryptoMatch = lower.match(/\b(?:price of|how much is)\s+(bitcoin|btc|ethereum|eth|solana|sol|dogecoin|doge|cardano|ada)\b/i);
  if (cryptoMatch && webEnabled) {
    tasks.push({ type: 'crypto', arg: cryptoMatch[1] });
  }
  const urlMatch = p.match(/https?:\/\/[^\s]+/i);
  if (urlMatch && webEnabled) {
    tasks.push({ type: 'web_fetch', arg: urlMatch[0] });
  }
  const wikiMatch = lower.match(/\b(?:wiki(?:pedia)?|tell me about|who is|what is)\s+([^?.!]{2,60})/i);
  if (wikiMatch && webEnabled && tasks.length === 0 && !mathMatch) {
    const q = wikiMatch[1].replace(/^(a|an|the)\s+/i, '').trim();
    if (q.length >= 2) tasks.push({ type: 'web_search', arg: q });
  } else if (/\b(search|look up|latest|news|find out)\b/i.test(lower) && webEnabled && tasks.length === 0) {
    tasks.push({ type: 'web_search', arg: p.slice(0, 80) });
  }
  return tasks;
}

export async function runDetectedTool(task) {
  switch (task.type) {
    case 'weather': return toolWeather(task.arg);
    case 'crypto': return toolCrypto(task.arg);
    case 'calculator': return toolCalculator(task.arg);
    case 'web_fetch': return toolWebFetch(task.arg);
    case 'web_search': return toolWebSearch(task.arg);
    case 'wikipedia': return toolWikipedia(task.arg);
    case 'chess':
      return {
        ok: true,
        name: 'chess',
        label: 'Opened interactive Chess board',
        summary: 'White to move — click a piece to play',
        durationMs: 4,
        widget: 'chess',
      };
    default:
      return null;
  }
}

function safeDomain(u) {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return 'web';
  }
}
