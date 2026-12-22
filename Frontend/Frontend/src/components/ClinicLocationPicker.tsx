import { useEffect, useRef, useState } from "react";
import type { Map as LeafletMap, Marker } from "leaflet";
import { tr } from "../lib/i18n";

/**
 * Pick the clinic's location inside MindWell: search an address, click the map or drag the pin,
 * or use the current location. The address text stays editable and is what gets saved.
 * Map data © OpenStreetMap contributors; search and address lookup use OpenStreetMap's Nominatim service.
 * Leaflet is loaded only when this step opens, so it doesn't slow down the rest of the site.
 */
type Place = { display_name: string; lat: string; lon: string };
type Props = { value: string; onChange: (address: string) => void };

const NOMINATIM = "https://nominatim.openstreetmap.org";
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
      <div className="mw-input"><input value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void search(); } }} placeholder={tr("Search clinic name, street or area")} aria-label={tr("Search for your clinic")} /></div>
      <button type="button" className="mw-location-button" onClick={() => void search()} disabled={busy === "search"}>{busy === "search" ? tr("Searching…") : tr("Search")}</button>
    </div>
    {results && results.length > 0 && <ul className="mw-location-results" aria-label={tr("Search results")}>{results.map(r => <li key={`${r.lat},${r.lon}`}><button type="button" onClick={() => choose(r)}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z"/><circle cx="12" cy="10" r="2.6"/></svg>{r.display_name}</button></li>)}</ul>}
    <div className="mw-location-map-wrap">
      <div ref={mapEl} className="mw-location-map" role="application" aria-label={tr("Map. Click to place the clinic pin; drag the pin to adjust.")} />
      {mapFailed && <p className="mw-location-map-failed">{tr("The map couldn't load. You can still type the address below.")}</p>}
      <button type="button" className="mw-location-locate" onClick={locate} disabled={busy === "locate"}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><circle cx="12" cy="12" r="7.5"/></svg>{busy === "locate" ? tr("Locating…") : tr("Use my current location")}</button>
    </div>
    <p className="mw-maps-hint" aria-live="polite">{note || (busy === "address" ? tr("Finding the address…") : tr("Search, click the map, or drag the pin. You can edit the address below."))}</p>
    <label className="mw-field"><span>{tr("Clinic address")}</span><div className="mw-input"><input value={value} onChange={e => onChange(e.target.value)} placeholder={tr("Clinic address")} autoComplete="street-address" /></div></label>
  </div>;
}
