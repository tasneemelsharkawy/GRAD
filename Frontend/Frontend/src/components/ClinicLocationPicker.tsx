import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import { tr } from "../lib/i18n";

/**
 * Pick the clinic's location inside MindScene: search an address, click the map or drag the pin,
 * or use the current location. The address text stays editable and is what gets saved.
 * Map data © OpenStreetMap contributors; search and address lookup use OpenStreetMap's Nominatim service.
 * Suggestions while typing come from Photon (also OpenStreetMap data): Nominatim's rules don't allow search-as-you-type.
 * Leaflet is loaded only when this step opens, so it doesn't slow down the rest of the site.
 */
type Place = { display_name: string; lat: string; lon: string };
type Props = { value: string; onChange: (address: string) => void };

const NOMINATIM = "https://nominatim.openstreetmap.org";
const PHOTON = "https://photon.komoot.io/api/";
type PhotonFeature = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

/** Photon answers in parts (name, street, city…); join them into one address line, without repeats. */
function photonPlace(f: PhotonFeature): Place {
  const p = f.properties;
  const street = [p.housenumber, p.street].filter(Boolean).join(" ");
  const parts = [p.name, street, p.district, p.locality, p.city, p.county, p.state, p.country].filter((v): v is string => Boolean(v && v.trim()));
  const unique = parts.filter((v, i) => parts.indexOf(v) === i);
  return { display_name: unique.join(", "), lat: String(f.geometry.coordinates[1]), lon: String(f.geometry.coordinates[0]) };
}
const DEFAULT_CENTER: [number, number] = [30.0444, 31.2357]; // Cairo
const PIN_HTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.6"/></svg>';

async function lookup<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(`${NOMINATIM}${path}`, { headers: { Accept: "application/json", "Accept-Language": navigator.language || "en" }, ...(signal ? { signal } : {}) });
  if (!res.ok) throw new Error(res.status === 429 ? "The map search is busy. Wait a moment and try again." : "The map search isn't available right now.");
  return res.json() as Promise<T>;
}

export default function ClinicLocationPicker({ value, onChange }: Props) {
  const mapEl = useRef<HTMLDivElement>(null);
  const map = useRef<LeafletMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const placePin = useRef<(lat: number, lng: number, zoom?: number) => void>(() => {});
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Place[] | null>(null);
  const [busy, setBusy] = useState<"" | "search" | "address" | "locate">("");
  const [note, setNote] = useState("");
  const [mapFailed, setMapFailed] = useState(false);
  const [active, setActive] = useState(-1); // the suggestion chosen with the arrow keys
  const typed = useRef(false); // suggestions only for what the person types, not after choosing one
  const listId = "mw-location-suggestions";

  // Suggest places while typing: wait for a short pause, then ask once (older questions are cancelled).
  useEffect(() => {
    const q = query.trim();
    if (!typed.current || q.length < 3) { if (q.length < 3) setResults(null); return; }
    const ctrl = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const center = map.current?.getCenter();
        const near = center ? `&lat=${center.lat.toFixed(4)}&lon=${center.lng.toFixed(4)}` : `&lat=${DEFAULT_CENTER[0]}&lon=${DEFAULT_CENTER[1]}`;
        const lang = (navigator.language || "").toLowerCase().startsWith("en") ? "&lang=en" : "";
        const res = await fetch(`${PHOTON}?q=${encodeURIComponent(q)}&limit=6${near}${lang}`, { signal: ctrl.signal });
        if (!res.ok) return; // the Search button still works
        const found = ((await res.json()) as { features: PhotonFeature[] }).features.map(photonPlace).filter((p, i, all) => p.display_name && all.findIndex(o => o.display_name === p.display_name) === i).slice(0, 5);
        setResults(found); setActive(-1);
        setNote(found.length ? "" : tr("No places found. Try the street and city, or click the map."));
      } catch { /* cancelled, or offline: the Search button still works */ }
    }, 350);
    return () => { window.clearTimeout(timer); ctrl.abort(); };
  }, [query]);

  const reverse = async (lat: number, lng: number) => {
    setBusy("address"); setNote("");
    try {
      const place = await lookup<{ display_name?: string }>(`/reverse?format=jsonv2&lat=${lat}&lon=${lng}&zoom=18`);
      if (place.display_name) onChangeRef.current(place.display_name);
      else setNote(tr("We couldn't find an address there. Type it in the field below."));
    } catch (err) {
      setNote(err instanceof Error ? err.message : tr("We couldn't look up that address."));
    } finally { setBusy(""); }
  };

  // Build the map once.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const L = (await import("leaflet")).default;
        await import("leaflet/dist/leaflet.css");
        if (cancelled || !mapEl.current || map.current) return;
        const m = L.map(mapEl.current, { center: DEFAULT_CENTER, zoom: 11, scrollWheelZoom: false });
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: tr("© OpenStreetMap contributors") }).addTo(m);
        const icon = L.divIcon({ className: "mw-map-pin", html: PIN_HTML, iconSize: [36, 36], iconAnchor: [18, 34] });
        placePin.current = (lat, lng, zoom) => {
          if (!marker.current) {
            marker.current = L.marker([lat, lng], { icon, draggable: true, keyboard: true, title: tr("Clinic location (drag to adjust)") }).addTo(m);
            marker.current.on("dragend", () => { const p = marker.current!.getLatLng(); void reverse(p.lat, p.lng); });
          } else marker.current.setLatLng([lat, lng]);
          m.setView([lat, lng], zoom ?? Math.max(m.getZoom(), 16));
        };
        m.on("click", e => { placePin.current(e.latlng.lat, e.latlng.lng); void reverse(e.latlng.lat, e.latlng.lng); });
        map.current = m;
        // Show the saved address on the map when coming back to this step.
        if (value.trim()) {
          lookup<Place[]>(`/search?format=jsonv2&limit=1&q=${encodeURIComponent(value.trim())}`)
            .then(found => { if (!cancelled && found[0]) placePin.current(Number(found[0].lat), Number(found[0].lon)); })
            .catch(() => {});
        }
      } catch { if (!cancelled) setMapFailed(true); }
    })();
    return () => { cancelled = true; map.current?.remove(); map.current = null; marker.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function search() {
    const q = query.trim();
    if (q.length < 3) { setNote(tr("Type at least 3 characters of the clinic's name or address.")); return; }
    setBusy("search"); setNote(""); setResults(null);
    try {
      const found = await lookup<Place[]>(`/search?format=jsonv2&limit=5&q=${encodeURIComponent(q)}`);
      setResults(found);
      if (!found.length) setNote(tr("No places found. Try the street and city, or click the map."));
    } catch (err) {
      setNote(err instanceof Error ? err.message : tr("Search failed."));
    } finally { setBusy(""); }
  }

  function choose(place: Place) {
    typed.current = false;
    setQuery(place.display_name); setActive(-1);
    onChange(place.display_name);
    placePin.current(Number(place.lat), Number(place.lon), 17);
    setResults(null);
  }

  function locate() {
    if (!("geolocation" in navigator)) { setNote(tr("Your browser can't share your location. Search or click the map instead.")); return; }
    setBusy("locate"); setNote("");
    navigator.geolocation.getCurrentPosition(
      pos => { placePin.current(pos.coords.latitude, pos.coords.longitude, 17); void reverse(pos.coords.latitude, pos.coords.longitude); },
      () => { setBusy(""); setNote(tr("We couldn't get your location. Allow location access, or search instead.")); },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  return <div className="mw-location-picker">
    <div className="mw-location-search" role="search">
      <div className="mw-input"><input value={query} onChange={e => { typed.current = true; setQuery(e.target.value); }}
        onKeyDown={e => {
          const open = results && results.length > 0;
          if (e.key === "ArrowDown" && open) { e.preventDefault(); setActive(i => (i + 1) % results.length); }
          else if (e.key === "ArrowUp" && open) { e.preventDefault(); setActive(i => (i <= 0 ? results.length - 1 : i - 1)); }
          else if (e.key === "Escape" && open) { e.preventDefault(); setResults(null); setActive(-1); }
          else if (e.key === "Enter") { e.preventDefault(); if (open && active >= 0) choose(results[active]!); else void search(); }
        }}
        role="combobox" aria-autocomplete="list" aria-expanded={Boolean(results && results.length)} aria-controls={listId} aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off" placeholder={tr("Start typing the clinic name, street or area")} aria-label={tr("Search for your clinic")} /></div>
      <button type="button" className="mw-location-button" onClick={() => void search()} disabled={busy === "search"}>{busy === "search" ? tr("Searching…") : tr("Search")}</button>
    </div>
    {results && results.length > 0 && <ul id={listId} className="mw-location-results" role="listbox" aria-label={tr("Suggested places")}>{results.map((r, i) => <li key={`${r.lat},${r.lon},${i}`} id={`${listId}-${i}`} role="option" aria-selected={i === active}><button type="button" tabIndex={-1} className={i === active ? "is-active" : ""} onMouseDown={e => e.preventDefault()} onClick={() => choose(r)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.6"/></svg>{r.display_name}</button></li>)}</ul>}
    <div className="mw-location-map-wrap">
      <div ref={mapEl} className="mw-location-map" role="application" aria-label={tr("Map. Click to place the clinic pin; drag the pin to adjust.")} />
      {mapFailed && <p className="mw-location-map-failed">{tr("The map couldn't load. You can still type the address below.")}</p>}
      <button type="button" className="mw-location-locate" onClick={locate} disabled={busy === "locate"}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7.5"/></svg>{busy === "locate" ? tr("Locating…") : tr("Use my current location")}</button>
    </div>
    <p className="mw-maps-hint" aria-live="polite">{note || (busy === "address" ? tr("Finding the address…") : tr("Search, click the map, or drag the pin. You can edit the address below."))}</p>
    <label className="mw-field"><span>{tr("Clinic address")}</span><div className="mw-input"><input value={value} onChange={e => onChange(e.target.value)} placeholder={tr("Clinic address")} autoComplete="street-address" /></div></label>
  </div>;
}
