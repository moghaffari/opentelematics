import { useEffect, useRef } from 'react';
import L from 'leaflet';

export interface MapMarkerProps {
  latitude: number;
  longitude: number;
  title?: string;
  subtitle?: string;
  heading?: number;
  stateColor?: string;
}

export interface RoutePoint {
  latitude: number;
  longitude: number;
}

export interface GeofenceCircle {
  lat: number;
  lon: number;
  radiusM: number;
  label: string;
}

export interface HeatPoint {
  lat: number;
  lon: number;
}

interface LeafletMapProps {
  marker?: MapMarkerProps | null;
  route?: RoutePoint[];
  circles?: GeofenceCircle[];
  heatPoints?: HeatPoint[];
  heightClass?: string;
  zoom?: number;
}

const OSM_TILE_URL = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors';
const HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;

function sanitizeHexColor(color: string | undefined): string {
  return color && HEX_COLOR_RE.test(color) ? color : '#10b981';
}

function buildPopupElement(title: string, subtitle?: string, coords?: string): HTMLElement {
  const root = document.createElement('div');
  root.style.fontSize = '12px';
  root.style.lineHeight = '1.4';

  const titleEl = document.createElement('div');
  titleEl.style.fontWeight = '600';
  titleEl.style.color = '#f4f4f5';
  titleEl.textContent = title;
  root.appendChild(titleEl);

  if (subtitle) {
    const subEl = document.createElement('div');
    subEl.style.color = '#a1a1aa';
    subEl.style.marginTop = '2px';
    subEl.textContent = subtitle;
    root.appendChild(subEl);
  }

  if (coords) {
    const coordsEl = document.createElement('div');
    coordsEl.style.color = '#71717a';
    coordsEl.style.fontFamily = 'monospace';
    coordsEl.style.fontSize = '10px';
    coordsEl.style.marginTop = '4px';
    coordsEl.textContent = coords;
    root.appendChild(coordsEl);
  }

  return root;
}

export function LeafletMap({
  marker,
  route,
  circles,
  heatPoints,
  heightClass = 'h-72',
  zoom = 14,
}: LeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const initialCenter: [number, number] = marker
      ? [marker.latitude, marker.longitude]
      : route && route.length > 0
        ? [route[0].latitude, route[0].longitude]
        : circles && circles.length > 0
          ? [circles[0].lat, circles[0].lon]
          : heatPoints && heatPoints.length > 0
            ? [heatPoints[0].lat, heatPoints[0].lon]
            : [52.52, 13.405];

    const map = L.map(containerRef.current, {
      center: initialCenter,
      zoom,
      zoomControl: true,
      scrollWheelZoom: false,
    });

    L.tileLayer(OSM_TILE_URL, {
      attribution: OSM_ATTRIBUTION,
      maxZoom: 19,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    // Ensure proper layout sizing after mount
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 100);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (route && route.length > 0) {
      const latLngs: [number, number][] = route.map((p) => [p.latitude, p.longitude]);

      if (latLngs.length >= 2) {
        const polyline = L.polyline(latLngs, {
          color: '#10b981',
          weight: 4,
          opacity: 0.9,
          lineJoin: 'round',
        }).addTo(group);

        // Start marker
        const startIcon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;border-radius:9999px;background:#10b981;border:2.5px solid #09090b;box-shadow:0 0 0 3px rgba(16,185,129,0.35);"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        L.marker(latLngs[0], { icon: startIcon })
          .bindPopup(buildPopupElement('Start'))
          .addTo(group);

        // End marker
        const endIcon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;border-radius:9999px;background:#06b6d4;border:2.5px solid #09090b;box-shadow:0 0 0 3px rgba(6,182,212,0.35);"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        L.marker(latLngs[latLngs.length - 1], { icon: endIcon })
          .bindPopup(buildPopupElement('Destination'))
          .addTo(group);

        map.fitBounds(polyline.getBounds(), { padding: [32, 32], maxZoom: 16 });
      } else {
        const singleIcon = L.divIcon({
          className: '',
          html: `<div style="width:14px;height:14px;border-radius:9999px;background:#10b981;border:2.5px solid #09090b;"></div>`,
          iconSize: [14, 14],
          iconAnchor: [7, 7],
        });
        L.marker(latLngs[0], { icon: singleIcon }).addTo(group);
        map.setView(latLngs[0], zoom);
      }
      return;
    }

    if (marker) {
      const color = sanitizeHexColor(marker.stateColor);
      const icon = L.divIcon({
        className: '',
        html: `
          <div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;">
            <div class="ot-marker-pulse" style="position:absolute;inset:0;border-radius:9999px;background:${color};opacity:0.45;"></div>
            <div style="position:relative;width:14px;height:14px;border-radius:9999px;background:${color};border:2.5px solid #09090b;box-shadow:0 2px 8px rgba(0,0,0,0.6);"></div>
          </div>
        `,
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      const leafletMarker = L.marker([marker.latitude, marker.longitude], { icon }).addTo(group);
      if (marker.title) {
        leafletMarker.bindPopup(
          buildPopupElement(
            marker.title,
            marker.subtitle,
            `${marker.latitude.toFixed(5)}, ${marker.longitude.toFixed(5)}`,
          ),
        );
      }
      map.setView([marker.latitude, marker.longitude], zoom, { animate: true });
    }

    if (circles && circles.length > 0) {
      const bounds = L.latLngBounds([]);
      for (const c of circles) {
        const circle = L.circle([c.lat, c.lon], {
          radius: c.radiusM,
          color: '#10b981',
          fillColor: '#10b981',
          fillOpacity: 0.16,
          weight: 2,
        })
          .bindPopup(
            buildPopupElement(
              c.label,
              `Radius: ${Math.round(c.radiusM)} m`,
              `${c.lat.toFixed(5)}, ${c.lon.toFixed(5)}`,
            ),
          )
          .addTo(group);

        const pin = L.divIcon({
          className: '',
          html: `<div style="width:10px;height:10px;border-radius:9999px;background:#10b981;border:2px solid #09090b;"></div>`,
          iconSize: [10, 10],
          iconAnchor: [5, 5],
        });
        L.marker([c.lat, c.lon], { icon: pin }).addTo(group);
        bounds.extend(circle.getBounds());
      }
      if (!marker && (!route || route.length === 0) && bounds.isValid()) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
      }
    }

    if (heatPoints && heatPoints.length > 0) {
      const validPoints = heatPoints.filter(
        (pt) => Number.isFinite(pt.lat) && Number.isFinite(pt.lon),
      );
      if (validPoints.length > 0) {
        const canvasRenderer = L.canvas({ padding: 0.5 });
        const bounds = L.latLngBounds([]);
        for (const pt of validPoints) {
          L.circleMarker([pt.lat, pt.lon], {
            renderer: canvasRenderer,
            radius: 7,
            stroke: false,
            fillColor: '#10b981',
            fillOpacity: 0.22,
          }).addTo(group);
          L.circleMarker([pt.lat, pt.lon], {
            renderer: canvasRenderer,
            radius: 2.5,
            stroke: false,
            fillColor: '#22d3ee',
            fillOpacity: 0.45,
          }).addTo(group);
          bounds.extend([pt.lat, pt.lon]);
        }
        if (
          !marker &&
          (!route || route.length === 0) &&
          (!circles || circles.length === 0) &&
          bounds.isValid()
        ) {
          map.fitBounds(bounds, { padding: [32, 32], maxZoom: 14 });
        }
      }
    }
  }, [marker?.latitude, marker?.longitude, marker?.title, marker?.subtitle, marker?.stateColor, route, circles, heatPoints, zoom]);

  return (
    <div
      ref={containerRef}
      className={`w-full ${heightClass} rounded-xl overflow-hidden border border-zinc-800 z-0`}
    />
  );
}
