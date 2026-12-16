import { useEffect, useRef, useState } from "react";

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY;
const MAP_ID = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";
const CLINIC_CENTER = { lat: 45.42153, lng: -75.697193 };
const PIN_COLORS = { pharmacy: "#3b82f6", lab: "#3b82f6" };
const PIN_SCALE = 1;
const SELECTED_PIN_SCALE = 1.25;

const GOOGLE_MAPS_CALLBACK = "onGoogleMapsApiReady";
let librariesPromise = null;
const geocodeCache = new Map();

function loadLibraries() {
  if (!librariesPromise) {
    librariesPromise = new Promise((resolve, reject) => {
      window[GOOGLE_MAPS_CALLBACK] = resolve;
      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${API_KEY}&loading=async&callback=${GOOGLE_MAPS_CALLBACK}`;
      script.async = true;
      script.onerror = () => reject(new Error("Google Maps script failed to load"));
      document.head.appendChild(script);
    }).then(async () => {
      const [maps, marker, geocoding] = await Promise.all([
        window.google.maps.importLibrary("maps"),
        window.google.maps.importLibrary("marker"),
        window.google.maps.importLibrary("geocoding"),
      ]);
      return { ...maps, ...marker, ...geocoding };
    });
  }
  return librariesPromise;
}

// Failed lookups are dropped from the cache so a later render can retry them.
function locate(geocoder, address) {
  if (!geocodeCache.has(address)) {
    const lookup = new Promise((resolve) => {
      geocoder.geocode({ address }, (results, status) => {
        const rooftop = results?.find((r) => r.geometry.location_type === "ROOFTOP");
        const interpolated = results?.find((r) => r.geometry.location_type === "RANGE_INTERPOLATED");
        const best = status === "OK" ? rooftop ?? interpolated : null;
        if (!best) console.warn(`No street-level map location for "${address}" (${status})`);
        resolve(best ? best.geometry.location : null);
      });
    }).then((position) => {
      if (!position) geocodeCache.delete(address);
      return position;
    });
    geocodeCache.set(address, lookup);
  }
  return geocodeCache.get(address);
}

function focusPin(map, pin) {
  pin.infoWindow.open({ anchor: pin.marker, map });
  map.setCenter(pin.position);
  map.setZoom(15);
}

export default function EmbeddedDestinationMap({ destinations, selectedId, onSelect }) {
  const containerRef = useRef(null);
  const pinsRef = useRef(new Map());
  const selectedIdRef = useRef(selectedId);
  const [ready, setReady] = useState(null);

  useEffect(() => {
    const style = document.createElement("style");
    style.textContent = ".gm-ui-hover-effect { display: none !important; }";
    document.head.appendChild(style);
    return () => style.remove();
  }, []);

  useEffect(() => {
    let cancelled = false;
    loadLibraries()
      .then((libs) => {
        if (cancelled) return;
        const map = new libs.Map(containerRef.current, {
          center: CLINIC_CENTER,
          zoom: 12,
          mapId: MAP_ID,
          mapTypeControl: true,
          fullscreenControl: true,
          clickableIcons: false,
          // The wheel scrolls the form over the map; Ctrl + wheel zooms.
          gestureHandling: "cooperative",
        });
        setReady({ map, libs, geocoder: new libs.Geocoder() });
      })
      .catch((err) => console.error("Google Maps failed to load:", err));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready) return;
    const { map, libs, geocoder } = ready;
    const shownIds = new Set(destinations.map((d) => String(d.id)));
    let cancelled = false;

    pinsRef.current.forEach((pin, id) => {
      pin.marker.map = shownIds.has(id) ? map : null;
    });

    destinations.forEach(async (dest) => {
      const id = String(dest.id);
      if (pinsRef.current.has(id)) return;

      const geocoded = await locate(geocoder, dest.address);
      const position = geocoded ?? dest.location;
      if (cancelled || !position || pinsRef.current.has(id)) return;

      const isSelected = id === String(selectedIdRef.current);
      const pinElement = new libs.PinElement({
        background: PIN_COLORS[dest.kind],
        borderColor: "#ffffff",
        glyphColor: "#ffffff",
        scale: isSelected ? SELECTED_PIN_SCALE : PIN_SCALE,
      });
      const marker = new libs.AdvancedMarkerElement({
        map,
        position,
        title: dest.name,
        content: pinElement,
        gmpClickable: true,
      });
      const infoWindow = new libs.InfoWindow({
        content: createInfoContent(dest.name, dest.address, !geocoded),
      });

      const pin = { marker, pinElement, infoWindow, position };
      marker.addEventListener("gmp-click", () => {
        onSelect(dest.id);
      });
      pinsRef.current.set(id, pin);
      if (isSelected) focusPin(map, pin);
    });

    return () => {
      cancelled = true;
    };
  }, [ready, destinations]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
    if (!ready) return;
    const selectedKey = String(selectedId);

    pinsRef.current.forEach((pin, id) => {
      pin.infoWindow.close();
      pin.pinElement.scale = id === selectedKey ? SELECTED_PIN_SCALE : PIN_SCALE;
    });

    const pin = pinsRef.current.get(selectedKey);
    if (pin) focusPin(ready.map, pin);
  }, [ready, selectedId]);

  return (
    <div
      ref={containerRef}
      style={{ width: "100%", height: 400, borderRadius: 6, border: "1px solid #cbd5e1", marginBottom: 12 }}
    />
  );
}

// Built as elements so database text is never read as HTML.
function createInfoContent(name, address, approximate) {
  const content = document.createElement("div");
  content.style.lineHeight = "1.2";
  const title = document.createElement("strong");
  title.textContent = name;
  const detail = document.createElement("small");
  detail.textContent = address;
  content.append(title, document.createElement("br"), detail);
  if (approximate) {
    const warning = document.createElement("small");
    warning.style.color = "#b45309";
    warning.textContent = "Address could not be mapped; pin uses stored coordinates and may be inaccurate.";
    content.append(document.createElement("br"), warning);
  }
  return content;
}
