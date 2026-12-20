import { useEffect, useMemo, useRef, useState } from 'react';
import Map from 'ol/Map';
import View from 'ol/View';
import TileLayer from 'ol/layer/Tile';
import VectorLayer from 'ol/layer/Vector';
import OSM from 'ol/source/OSM';
import TileWMS from 'ol/source/TileWMS';
import XYZ from 'ol/source/XYZ';
import VectorSource from 'ol/source/Vector';
import Feature from 'ol/Feature';
import Point from 'ol/geom/Point';
import LineString from 'ol/geom/LineString';
import Polygon from 'ol/geom/Polygon';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle as CircleStyle, Fill, Stroke, Style, Text } from 'ol/style';
import { Globe, Layers, LocateFixed, Trash2, X } from 'lucide-react';
import { useUi } from '../i18n/UiContext';
import type {
  ExternalWmsLayer,
  InfrastructureRecord,
  Sector,
  ServiceDependency,
  ServiceRecord,
  SimulationRunOutput,
  TransportCorridor,
  Wilaya,
} from '../shared/types';

const NATURE_COLORS: Record<ServiceDependency['nature'], string> = {
  PHYSICAL: '#1E40AF',
  DIGITAL_CYBER: '#6D28D9',
  GEOGRAPHIC: '#0F766E',
  FUNCTIONAL_ORG: '#B45309',
};

const NATURE_LABELS: Record<ServiceDependency['nature'], { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique', ar: 'فيزيائي' },
  DIGITAL_CYBER: { fr: 'Numérique / Cyber', ar: 'رقمي / سيبراني' },
  GEOGRAPHIC: { fr: 'Géographique', ar: 'جغرافي' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Org.', ar: 'وظيفي / تنظيمي' },
};

const CLASS_LABELS: Record<string, { fr: string; ar: string }> = {
  N0_PUBLIC: { fr: 'N0 Public', ar: 'N0 عام' },
  N1_RESTRICTED: { fr: 'N1 Restreint', ar: 'N1 مقيّد' },
  N2_SENSITIVE: { fr: 'N2 Sensible', ar: 'N2 حسّاس' },
  N3_CRITICAL: { fr: 'N3 Critique', ar: 'N3 حرج' },
};

type BasemapId = 'osm_muted' | 'osm_std' | 'opentopo' | 'hot';

const BASEMAPS: Array<{ id: BasemapId; labelFr: string; labelAr: string }> = [
  { id: 'osm_muted', labelFr: 'OSM Clair (libre)', labelAr: 'خريطة OSM الهادئة (مفتوحة)' },
  { id: 'osm_std', labelFr: 'OpenStreetMap', labelAr: 'خريطة OpenStreetMap' },
  { id: 'opentopo', labelFr: 'OpenTopoMap (relief)', labelAr: 'خريطة التضاريس OpenTopoMap' },
  { id: 'hot', labelFr: 'OSM Humanitaire (HOT)', labelAr: 'خريطة OSM الإنسانية (HOT)' },
];

function createFreeBasemapSource(id: BasemapId): OSM | XYZ {
  if (id === 'opentopo') {
    return new XYZ({
      url: 'https://tile.opentopomap.org/{z}/{x}/{y}.png',
      maxZoom: 17,
      attributions: '© OpenStreetMap · SRTM · OpenTopoMap (CC-BY-SA)',
    });
  }
  if (id === 'hot') {
    return new XYZ({
      url: 'https://tile.openstreetmap.fr/hot/{z}/{x}/{y}.png',
      maxZoom: 19,
      attributions: '© OpenStreetMap · HOT (OSM France)',
    });
  }
  return new OSM();
}

export function SigMapView({
  infrastructures,
  services,
  dependencies,
  sectors,
  wilayas,
  corridors,
  simulation,
  wmsLayers,
  sectorFilter,
  wilayaFilter,
  onSectorFilter,
  onWilayaFilter,
  onAddWmsLayer,
  onDeleteWmsLayer,
}: {
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  sectors: Sector[];
  wilayas: Wilaya[];
  corridors: TransportCorridor[];
  simulation: SimulationRunOutput | null;
  wmsLayers: ExternalWmsLayer[];
  sectorFilter: string;
  wilayaFilter: string;
  onSectorFilter: (code: string) => void;
  onWilayaFilter: (code: string) => void;
  onAddWmsLayer: (payload: {
    name: string;
    baseUrl: string;
    layerName: string;
    version: '1.1.1' | '1.3.0';
    opacity: number;
    attribution?: string;
  }) => Promise<void>;
  onDeleteWmsLayer: (id: string) => Promise<void>;
}) {
  const { lang, sectorName, wilayaName } = useUi();
  const ar = lang === 'ar';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const infraSourceRef = useRef<VectorSource>(new VectorSource());
  const footprintSourceRef = useRef<VectorSource>(new VectorSource());
  const depSourceRef = useRef<VectorSource>(new VectorSource());
  const corridorSourceRef = useRef<VectorSource>(new VectorSource());
  const mutedBaseLayerRef = useRef<TileLayer<OSM> | null>(null);
  const colorBaseLayerRef = useRef<TileLayer<OSM | XYZ> | null>(null);
  const corridorLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const depLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const footprintLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const wmsOlLayersRef = useRef<globalThis.Map<string, TileLayer<TileWMS>>>(new globalThis.Map());

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<'INITIAL' | 'SIMULATED'>('SIMULATED');
  const [basemapId, setBasemapId] = useState<BasemapId>('osm_muted');
  const [timeStepIdx, setTimeStepIdx] = useState<number>(24);
  const [showDeps, setShowDeps] = useState(true);
  const [showCorridors, setShowCorridors] = useState(true);
  const [showFootprints, setShowFootprints] = useState(true);
  const [showWmsPanel, setShowWmsPanel] = useState(false);
  const [wmsHiddenIds, setWmsHiddenIds] = useState<Record<string, boolean>>({});
  const [wmsName, setWmsName] = useState('');
  const [wmsUrl, setWmsUrl] = useState('http://localhost:8080/geoserver/sigaric/wms');
  const [wmsLayerName, setWmsLayerName] = useState('sigaric:infrastructures');
  const [wmsVersion, setWmsVersion] = useState<'1.1.1' | '1.3.0'>('1.1.1');
  const [wmsOpacity, setWmsOpacity] = useState(0.75);
  const [wmsError, setWmsError] = useState<string | null>(null);
  const [cursorLonLat, setCursorLonLat] = useState<[number, number] | null>(null);

  const sectorColorMap = useMemo(
    () => new globalThis.Map(sectors.map((s) => [s.code, s.colorHex])),
    [sectors],
  );
  const sectorNameMap = useMemo(
    () => new globalThis.Map(sectors.map((s) => [s.code, s.nameFr])),
    [sectors],
  );

  // Sync default time step at peak degradation when simulation updates
  useEffect(() => {
    if (!simulation || simulation.timeProfile.length === 0) return;
    let worstIdx = 0;
    let worstQ = 2;
    simulation.timeProfile.forEach((p, i) => {
      if (p.territoryQ < worstQ) {
        worstQ = p.territoryQ;
        worstIdx = i;
      }
    });
    setTimeStepIdx(worstIdx);
  }, [simulation?.runId]);

  // Helper computing performance Q for an infrastructure at selected step
  const infraPerfMap = useMemo(() => {
    const perf = new globalThis.Map<string, number>();
    if (mapMode !== 'SIMULATED' || !simulation) {
      infrastructures.forEach((i) => perf.set(i.id, i.performanceRatio));
      return perf;
    }
    const point = simulation.timeProfile[Math.min(timeStepIdx, simulation.timeProfile.length - 1)];
    if (!point) return perf;

    infrastructures.forEach((inf) => {
      const infServices = services.filter((s) => s.infrastructureId === inf.id);
      if (infServices.length === 0) {
        perf.set(inf.id, 1);
      } else {
        const minQ = Math.min(...infServices.map((s) => point.byService[s.id] ?? 1));
        perf.set(inf.id, minQ);
      }
    });
    return perf;
  }, [infrastructures, services, simulation, mapMode, timeStepIdx]);

  // Initialize OpenLayers map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const mutedBaseLayer = new TileLayer({
      source: new OSM(),
      className: 'ol-osm-muted',
      opacity: 0.95,
      visible: true,
    });
    const colorBaseLayer = new TileLayer({
      source: createFreeBasemapSource('osm_std'),
      opacity: 0.96,
      visible: false,
    });
    mutedBaseLayerRef.current = mutedBaseLayer;
    colorBaseLayerRef.current = colorBaseLayer;

    const corridorLayer = new VectorLayer({ source: corridorSourceRef.current });
    const footprintLayer = new VectorLayer({ source: footprintSourceRef.current });
    const depLayer = new VectorLayer({ source: depSourceRef.current });
    const infraLayer = new VectorLayer({ source: infraSourceRef.current });

    corridorLayerRef.current = corridorLayer;
    footprintLayerRef.current = footprintLayer;
    depLayerRef.current = depLayer;

    const map = new Map({
      target: containerRef.current,
      layers: [mutedBaseLayer, colorBaseLayer, corridorLayer, footprintLayer, depLayer, infraLayer],
      view: new View({
        center: fromLonLat([3.13, 36.65]),
        zoom: 10,
        minZoom: 5,
        maxZoom: 18,
      }),
    });

    map.on('singleclick', (evt) => {
      let found: string | null = null;
      map.forEachFeatureAtPixel(evt.pixel, (feature) => {
        const id = feature.get('infraId');
        if (id && !found) found = String(id);
      });
      setSelectedId(found);
    });

    map.on('pointermove', (evt) => {
      const hit = map.hasFeatureAtPixel(evt.pixel);
      const el = map.getTargetElement();
      if (el) el.style.cursor = hit ? 'pointer' : 'crosshair';
      const ll = toLonLat(evt.coordinate);
      setCursorLonLat([ll[0], ll[1]]);
    });

    mapRef.current = map;

    return () => {
      map.setTarget(undefined);
      mapRef.current = null;
    };
  }, []);

  // Switch free open-source basemap source without rebuilding vector layers
  useEffect(() => {
    const muted = mutedBaseLayerRef.current;
    const color = colorBaseLayerRef.current;
    if (!muted || !color) return;
    if (basemapId === 'osm_muted') {
      muted.setVisible(true);
      color.setVisible(false);
    } else {
      muted.setVisible(false);
      color.setSource(createFreeBasemapSource(basemapId));
      color.setVisible(true);
    }
  }, [basemapId]);

  // Layer visibility sync
  useEffect(() => {
    corridorLayerRef.current?.setVisible(showCorridors);
    depLayerRef.current?.setVisible(showDeps);
    footprintLayerRef.current?.setVisible(showFootprints);
  }, [showCorridors, showDeps, showFootprints]);

  // Sync external WMS / GeoServer TileWMS layers above basemaps and below vector overlays
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const registry = wmsOlLayersRef.current;
    const activeIds = new Set(wmsLayers.map((l) => l.id));

    for (const [id, olLayer] of registry.entries()) {
      if (!activeIds.has(id)) {
        map.removeLayer(olLayer);
        registry.delete(id);
      }
    }

    wmsLayers.forEach((l) => {
      const existing = registry.get(l.id);
      if (existing) {
        existing.setVisible(!wmsHiddenIds[l.id]);
        existing.setOpacity(l.opacity);
        return;
      }
      const wmsLayer = new TileLayer({
        opacity: l.opacity,
        visible: !wmsHiddenIds[l.id],
        source: new TileWMS({
          url: l.baseUrl,
          params: {
            LAYERS: l.layerName,
            VERSION: l.version,
            TILED: true,
            FORMAT: 'image/png',
            TRANSPARENT: true,
          },
          crossOrigin: 'anonymous',
          attributions: l.attribution || (l.isGeoServer ? 'GeoServer WMS' : 'Service WMS OGC'),
        }),
      });
      // Insert just above basemaps (index 2) so vector infrastructures stay clickable on top
      map.getLayers().insertAt(2, wmsLayer);
      registry.set(l.id, wmsLayer);
    });
  }, [wmsLayers, wmsHiddenIds]);

  // Populate vector layers whenever filters or simulation step changes
  useEffect(() => {
    const infraSrc = infraSourceRef.current;
    const footSrc = footprintSourceRef.current;
    const depSrc = depSourceRef.current;
    const corSrc = corridorSourceRef.current;

    infraSrc.clear();
    footSrc.clear();
    depSrc.clear();
    corSrc.clear();

    // Transport corridors
    corridors.forEach((c) => {
      const feat = new Feature({
        geometry: new LineString(c.coordinates.map((pt) => fromLonLat(pt))),
      });
      feat.setStyle(
        new Style({
          stroke: new Stroke({
            color: c.mode === 'MOTORWAY' ? 'rgba(71, 85, 105, 0.55)' : 'rgba(100, 116, 139, 0.45)',
            width: c.mode === 'MOTORWAY' ? 3 : 2,
            lineDash: c.mode === 'RAIL' ? [6, 5] : undefined,
          }),
        }),
      );
      corSrc.addFeature(feat);
    });

    const infraMap = new globalThis.Map(infrastructures.map((i) => [i.id, i]));
    const serviceMap = new globalThis.Map(services.map((s) => [s.id, s]));

    // Multilayer dependency links
    dependencies.forEach((d) => {
      const upSvc = serviceMap.get(d.upstreamServiceId);
      const downSvc = serviceMap.get(d.downstreamServiceId);
      if (!upSvc || !downSvc) return;
      const upInfra = infraMap.get(upSvc.infrastructureId);
      const downInfra = infraMap.get(downSvc.infrastructureId);
      if (!upInfra || !downInfra) return;

      const upQ = infraPerfMap.get(upInfra.id) ?? 1;
      const stressed = mapMode === 'SIMULATED' && upQ < d.threshold;
      const baseColor = NATURE_COLORS[d.nature];

      const line = new Feature({
        geometry: new LineString([fromLonLat(upInfra.lonLat), fromLonLat(downInfra.lonLat)]),
      });
      line.setStyle(
        new Style({
          stroke: new Stroke({
            color: stressed ? '#B91C1C' : baseColor,
            width: stressed ? 2.6 : 1.5,
            lineDash: stressed ? undefined : [5, 4],
          }),
        }),
      );
      depSrc.addFeature(line);
    });

    // Multi-geometry footprints & infrastructure points
    infrastructures.forEach((inf) => {
      const q = infraPerfMap.get(inf.id) ?? 1;
      const isSelected = inf.id === selectedId;
      const sectorColor = sectorColorMap.get(inf.sectorCode) ?? '#475569';
      const fillColor =
        mapMode === 'SIMULATED' && q < 0.6
          ? '#B91C1C'
          : mapMode === 'SIMULATED' && q < 0.9
            ? '#B45309'
            : sectorColor;

      if (inf.footprintPolygon) {
        const poly = new Feature({
          geometry: new Polygon([inf.footprintPolygon.map((pt) => fromLonLat(pt))]),
        });
        poly.set('infraId', inf.id);
        poly.setStyle(
          new Style({
            fill: new Fill({ color: `${fillColor}22` }),
            stroke: new Stroke({ color: fillColor, width: 1.5 }),
          }),
        );
        footSrc.addFeature(poly);
      }

      const pt = new Feature({
        geometry: new Point(fromLonLat(inf.lonLat)),
      });
      pt.set('infraId', inf.id);
      pt.setStyle(
        new Style({
          image: new CircleStyle({
            radius: isSelected ? 11 : mapMode === 'SIMULATED' && q < 0.7 ? 9.5 : 7.5,
            fill: new Fill({ color: fillColor }),
            stroke: new Stroke({
              color: isSelected ? '#0F172A' : '#FFFFFF',
              width: isSelected ? 3 : 2,
            }),
          }),
          text: new Text({
            text: inf.sectorCode,
            offsetY: -17,
            font: '600 9.5px "IBM Plex Mono", monospace',
            fill: new Fill({ color: '#0F172A' }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.92)', width: 3 }),
          }),
        }),
      );
      infraSrc.addFeature(pt);
    });
  }, [infrastructures, services, dependencies, corridors, sectorColorMap, infraPerfMap, selectedId, mapMode]);

  const selectedInfra = infrastructures.find((i) => i.id === selectedId) ?? null;
  const selectedServices = selectedInfra
    ? services.filter((s) => s.infrastructureId === selectedInfra.id)
    : [];
  const selectedServiceIds = new Set(selectedServices.map((s) => s.id));
  const upstreamDeps = dependencies.filter((d) => selectedServiceIds.has(d.downstreamServiceId));
  const downstreamDeps = dependencies.filter((d) => selectedServiceIds.has(d.upstreamServiceId));

  const currentProfilePoint =
    simulation?.timeProfile[Math.min(timeStepIdx, (simulation?.timeProfile.length ?? 1) - 1)] ?? null;

  const resetExtent = () => {
    mapRef.current?.getView().animate({
      center: fromLonLat([3.13, 36.65]),
      zoom: 10,
      duration: 280,
    });
  };

  const zoomAlgeria = () => {
    mapRef.current?.getView().animate({
      center: fromLonLat([2.6, 28.5]),
      zoom: 5,
      duration: 320,
    });
  };

  return (
    <div className="flex flex-col h-[calc(100vh-56px)] min-h-[620px]">
      {/* Map control bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-2.5 bg-white border-b border-slate-200">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            <button
              onClick={() => setMapMode('INITIAL')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                mapMode === 'INITIAL' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {ar ? 'الوضعية الأولية' : 'Situation initiale'}
            </button>
            <button
              onClick={() => setMapMode('SIMULATED')}
              className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                mapMode === 'SIMULATED' ? 'bg-white text-[#1E40AF] shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {ar ? 'الوضعية المحاكاة' : 'Situation simulée'}
            </button>
          </div>

          <select
            aria-label={ar ? 'خريطة الأساس المفتوحة' : 'Fond de carte open-source'}
            value={basemapId}
            onChange={(e) => setBasemapId(e.target.value as BasemapId)}
            className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700 focus:outline-none focus:border-[#1E40AF]"
          >
            {BASEMAPS.map((b) => (
              <option key={b.id} value={b.id}>
                {ar ? b.labelAr : b.labelFr}
              </option>
            ))}
          </select>

          <select
            aria-label={ar ? 'تصفية حسب الولاية' : 'Filtrer par wilaya'}
            value={wilayaFilter}
            onChange={(e) => onWilayaFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700 focus:outline-none focus:border-[#1E40AF]"
          >
            <option value="ALL">{ar ? 'جميع الولايات التجريبية' : 'Toutes wilayas pilotes'}</option>
            {wilayas.map((w) => (
              <option key={w.code} value={w.code}>
                {w.code} — {wilayaName(w.code, w.nameFr)}
              </option>
            ))}
          </select>

          <select
            aria-label={ar ? 'تصفية حسب القطاع' : 'Filtrer par secteur'}
            value={sectorFilter}
            onChange={(e) => onSectorFilter(e.target.value)}
            className="text-xs border border-slate-200 rounded-md px-2.5 py-1.5 bg-white text-slate-700 focus:outline-none focus:border-[#1E40AF]"
          >
            <option value="ALL">{ar ? 'جميع القطاعات (12)' : 'Tous secteurs (12)'}</option>
            {sectors.map((s) => (
              <option key={s.code} value={s.code}>
                {s.code} — {sectorName(s.code, s.nameFr)}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input type="checkbox" checked={showDeps} onChange={(e) => setShowDeps(e.target.checked)} className="accent-[#1E40AF]" />
            {ar ? 'الترابطات' : 'Interdépendances'}
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input type="checkbox" checked={showCorridors} onChange={(e) => setShowCorridors(e.target.checked)} className="accent-[#1E40AF]" />
            {ar ? 'المحاور' : 'Corridors'}
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input type="checkbox" checked={showFootprints} onChange={(e) => setShowFootprints(e.target.checked)} className="accent-[#1E40AF]" />
            {ar ? 'الحدود' : 'Emprises'}
          </label>
          <button
            onClick={() => setShowWmsPanel((v) => !v)}
            className={`flex items-center gap-1 px-2.5 py-1 border rounded-md whitespace-nowrap ${
              showWmsPanel || wmsLayers.length > 0
                ? 'border-[#1E40AF] bg-blue-50 text-[#1E40AF]'
                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
            }`}
            title={ar ? 'ربط طبقات WMS / GeoServer خارجية' : 'Connecter des couches WMS / GeoServer externes'}
          >
            <Globe className="w-3.5 h-3.5" />
            WMS / GeoServer{wmsLayers.length > 0 ? ` (${wmsLayers.length})` : ''}
          </button>
          <button
            onClick={zoomAlgeria}
            className="px-2 py-1 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            title={ar ? 'عرض كامل الجزائر' : 'Vue nationale Algérie'}
          >
            {ar ? 'الجزائر' : 'Algérie'}
          </button>
          <button
            onClick={resetExtent}
            className="flex items-center gap-1 px-2 py-1 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            title={ar ? 'إعادة التمركز على الممر التجريبي' : 'Recentrer sur le corridor pilote'}
          >
            <LocateFixed className="w-3.5 h-3.5" />
            {ar ? 'التجريبي' : 'Pilote'}
          </button>
        </div>
      </div>

      {/* Main map + inspector split */}
      <div className="relative flex-1 flex overflow-hidden">
        <div ref={containerRef} className="flex-1 h-full bg-[#E9EEF4]" />

        {/* Subtle legend overlay */}
        <div className="absolute top-3 start-3 bg-white/95 border border-slate-200 rounded-md px-3 py-2 text-[11px] text-slate-700 max-w-[230px]">
          <div className="flex items-center gap-1.5 font-medium text-slate-900 mb-1.5">
            <Layers className="w-3.5 h-3.5 text-[#1E40AF]" />
            {ar ? 'الطبقات النشطة · اصطناعية' : 'Couches actives · Synthétique'}
          </div>
          <div className="space-y-1">
            {(Object.keys(NATURE_COLORS) as Array<ServiceDependency['nature']>).map((nat) => (
              <div key={nat} className="flex items-center gap-2">
                <span className="inline-block w-4 h-0.5" style={{ backgroundColor: NATURE_COLORS[nat] }} />
                <span>{ar ? NATURE_LABELS[nat].ar : NATURE_LABELS[nat].fr}</span>
              </div>
            ))}
            {mapMode === 'SIMULATED' && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#B45309]" />
                  <span>{ar ? 'متدهور (Q < 90%)' : 'Dégradé (Q < 90%)'}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#B91C1C]" />
                  <span>{ar ? 'حرج (Q < 60%)' : 'Critique (Q < 60%)'}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Live WGS84 coordinates */}
        <div
          dir="ltr"
          className="absolute bottom-3 end-3 bg-white/95 border border-slate-200 rounded px-2.5 py-1 font-mono-tab text-[11px] text-slate-700 pointer-events-none"
        >
          {cursorLonLat
            ? `EPSG:4326 · Lon ${cursorLonLat[0].toFixed(4)}° · Lat ${cursorLonLat[1].toFixed(4)}°`
            : ar
              ? 'EPSG:4326 · ممر الجزائر – البليدة – بومرداس'
              : 'EPSG:4326 · Corridor Alger–Blida–Boumerdès'}
        </div>

        {/* External WMS / GeoServer connector overlay */}
        {showWmsPanel && (
          <div className="absolute top-3 end-3 w-[340px] max-w-[92vw] bg-white border border-slate-200 rounded-lg shadow-sm p-4 z-20 space-y-3">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  {ar ? 'طبقات WMS / GeoServer الخارجية' : 'Couches externes WMS / GeoServer'}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {ar
                    ? 'الطبقات المدمجة متجهية فوق خريطة OSM المفتوحة. أضف هنا تدفّق OGC WMS من خادم GeoServer الخاص بك.'
                    : 'Les couches intégrées sont en vecteur REST sur fond OSM libre. Ajoutez ici un flux OGC WMS issu de votre GeoServer.'}
                </div>
              </div>
              <button
                onClick={() => setShowWmsPanel(false)}
                className="p-0.5 text-slate-400 hover:text-slate-700"
                aria-label={ar ? 'إغلاق لوحة WMS' : 'Fermer le panneau WMS'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {wmsLayers.length > 0 && (
              <div className="space-y-1.5 max-h-[150px] overflow-y-auto">
                {wmsLayers.map((l) => (
                  <div key={l.id} className="flex items-center justify-between gap-2 text-xs border border-slate-200 rounded px-2.5 py-1.5">
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!wmsHiddenIds[l.id]}
                        onChange={(e) => setWmsHiddenIds((prev) => ({ ...prev, [l.id]: !e.target.checked }))}
                        className="accent-[#1E40AF]"
                      />
                      <span className="truncate">
                        <span className="font-medium text-slate-900">{l.name}</span>
                        <span className="block text-[10px] font-mono-tab text-slate-500 truncate">{l.layerName}</span>
                      </span>
                    </label>
                    <button
                      onClick={() => onDeleteWmsLayer(l.id)}
                      className="p-1 text-slate-400 hover:text-red-700 shrink-0"
                      aria-label={ar ? `حذف ${l.name}` : `Supprimer ${l.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setWmsError(null);
                try {
                  await onAddWmsLayer({
                    name: wmsName,
                    baseUrl: wmsUrl,
                    layerName: wmsLayerName,
                    version: wmsVersion,
                    opacity: wmsOpacity,
                  });
                  setWmsName('');
                } catch (err) {
                  setWmsError(err instanceof Error ? err.message : ar ? 'خطأ في إضافة طبقة WMS.' : 'Erreur d’ajout WMS.');
                }
              }}
              className="space-y-2 text-[11px]"
            >
              <label className="block text-slate-600">
                {ar ? 'اسم العرض' : 'Nom d’affichage'}
                <input
                  required
                  value={wmsName}
                  onChange={(e) => setWmsName(e.target.value)}
                  placeholder={ar ? 'مثال: خطر الفيضانات (GeoServer)' : 'Ex. Aléa inondation (GeoServer)'}
                  className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs"
                />
              </label>
              <label className="block text-slate-600">
                {ar ? 'رابط نقطة WMS (http/https)' : 'URL endpoint WMS (http/https)'}
                <input
                  required
                  dir="ltr"
                  value={wmsUrl}
                  onChange={(e) => setWmsUrl(e.target.value)}
                  placeholder="http://localhost:8080/geoserver/sigaric/wms"
                  className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
                />
              </label>
              <label className="block text-slate-600">
                {ar ? 'اسم الطبقة (workspace:layer)' : 'Nom de couche (workspace:layer)'}
                <input
                  required
                  dir="ltr"
                  value={wmsLayerName}
                  onChange={(e) => setWmsLayerName(e.target.value)}
                  placeholder="sigaric:infrastructures"
                  className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
                />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-600">
                  {ar ? 'إصدار WMS' : 'Version WMS'}
                  <select
                    value={wmsVersion}
                    onChange={(e) => setWmsVersion(e.target.value as '1.1.1' | '1.3.0')}
                    className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs bg-white"
                  >
                    <option value="1.1.1">1.1.1</option>
                    <option value="1.3.0">1.3.0</option>
                  </select>
                </label>
                <label className="text-slate-600">
                  {ar ? `الشفافية (${Math.round(wmsOpacity * 100)}%)` : `Opacité (${Math.round(wmsOpacity * 100)}%)`}
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={wmsOpacity}
                    onChange={(e) => setWmsOpacity(Number(e.target.value))}
                    className="mt-2 w-full accent-[#1E40AF]"
                  />
                </label>
              </div>
              {wmsError && <div className="text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">{wmsError}</div>}
              <button
                type="submit"
                className="w-full py-1.5 bg-[#1E40AF] text-white rounded text-xs font-medium hover:bg-[#1E3A8A]"
              >
                {ar ? 'إضافة طبقة WMS' : 'Ajouter la couche WMS'}
              </button>
            </form>
          </div>
        )}

        {/* Right contextual inspector drawer */}
        {selectedInfra && (
          <aside className="w-[340px] max-w-[90vw] bg-white border-s border-slate-200 h-full overflow-y-auto p-4 flex flex-col gap-4 z-10">
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <p className="text-[11px] font-mono-tab text-slate-500">
                  {selectedInfra.code} · {ar ? CLASS_LABELS[selectedInfra.classification]?.ar : CLASS_LABELS[selectedInfra.classification]?.fr}
                </p>
                <h3 className="text-base font-semibold text-slate-900 leading-snug mt-0.5">
                  {selectedInfra.name}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {sectorName(selectedInfra.sectorCode, sectorNameMap.get(selectedInfra.sectorCode) ?? selectedInfra.sectorCode)} · {selectedInfra.communeName} ({wilayaName(selectedInfra.wilayaCode, selectedInfra.wilayaCode)})
                </p>
              </div>
              <button
                onClick={() => setSelectedId(null)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label={ar ? 'إغلاق البطاقة' : 'Fermer la fiche'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {selectedInfra.redacted ? (
              <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-md p-3">
                {ar
                  ? `الخصائص التقنية ومكوّنات هذه المنشأة مخفية بموجب سياسة التصنيف (${CLASS_LABELS[selectedInfra.classification]?.ar}) لدورك الحالي.`
                  : `Les attributs techniques et composants de cet actif sont masqués par la politique de classification (${CLASS_LABELS[selectedInfra.classification]?.fr}) pour votre rôle actuel.`}
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                  <div>
                    <span className="text-slate-500 block">{ar ? 'الجهة المسيرة' : 'Gestionnaire'}</span>
                    <span className="font-medium text-slate-900">{selectedInfra.ownerName}</span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{ar ? 'الهندسة الجغرافية' : 'Géométries'}</span>
                    <span className="font-medium text-slate-900 font-mono-tab">
                      {selectedInfra.footprintPolygon
                        ? ar ? 'نقطة + مضلع' : 'Point + Polygone'
                        : ar ? 'نقطة أولية' : 'Point primaire'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{ar ? 'جودة البيانات' : 'Qualité données'}</span>
                    <span className="font-medium text-slate-900 font-mono-tab">
                      {(selectedInfra.quality.overall * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block">
                      {ar
                        ? mapMode === 'SIMULATED' ? 'الأداء المحاكى' : 'الأداء الاسمي'
                        : `Performance ${mapMode === 'SIMULATED' ? 'simulée' : 'nominale'}`}
                    </span>
                    <span className="font-semibold font-mono-tab text-[#1E40AF]">
                      {Math.round((infraPerfMap.get(selectedInfra.id) ?? 1) * 100)}%
                    </span>
                  </div>
                </div>

                {/* Strict C / V / E / R separation */}
                <div className="pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900 mb-2">
                    {ar ? 'تقييم منفصل (C / V / E / R)' : 'Évaluation séparée (C / V / E / R)'}
                  </p>
                  <div className="space-y-2 text-xs">
                    {[
                      { label: ar ? 'الحرجية (C)' : 'Criticité (C)', val: selectedInfra.assessment.criticality, color: '#1E40AF' },
                      { label: ar ? 'الهشاشة (V)' : 'Vulnérabilité (V)', val: selectedInfra.assessment.vulnerability, color: '#B45309' },
                      { label: ar ? 'التعرّض (E)' : 'Exposition (E)', val: selectedInfra.assessment.exposure, color: '#0284C7' },
                      { label: ar ? 'الخطر السياقي (R)' : 'Risque contextualisé (R)', val: selectedInfra.assessment.risk, color: '#B91C1C' },
                    ].map((row) => (
                      <div key={row.label}>
                        <div className="flex justify-between mb-0.5">
                          <span className="text-slate-600">{row.label}</span>
                          <span className="font-mono-tab text-slate-900">{(row.val * 100).toFixed(0)}%</span>
                        </div>
                        <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                          <div className="h-full" style={{ width: `${row.val * 100}%`, backgroundColor: row.color }} />
                        </div>
                      </div>
                    ))}
                    <p className="text-[11px] text-slate-500 pt-1">
                      {ar
                        ? `الخطر المرجعي : ${selectedInfra.assessment.hazardName} · هامش عدم اليقين ±${Math.round(selectedInfra.assessment.uncertaintyBand * 100)}%`
                        : `Aléa de référence : ${selectedInfra.assessment.hazardName} · Incertitude ±${Math.round(selectedInfra.assessment.uncertaintyBand * 100)}%`}
                    </p>
                  </div>
                </div>

                {/* Components */}
                <div className="pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900 mb-2">
                    {ar ? 'المكوّنات والأنظمة الاحتياطية' : 'Composants & secours'}
                  </p>
                  <div className="space-y-2">
                    {selectedInfra.components.map((c) => (
                      <div key={c.code} className="text-xs flex justify-between items-baseline border-b border-slate-100 pb-1.5">
                        <div>
                          <div className="font-medium text-slate-800">{c.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {c.isBackup ? (ar ? 'احتياطي' : 'Secours') : ar ? 'رئيسي' : 'Principal'} ·{' '}
                            {ar ? `الازدواجية ×${c.redundancyCount}` : `Redondance ×${c.redundancyCount}`}
                          </div>
                        </div>
                        <span className="font-mono-tab text-slate-700">{c.autonomyHours} {ar ? 'س' : 'h'}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Dependencies */}
                <div className="pt-3 border-t border-slate-200">
                  <p className="text-xs font-semibold text-slate-900 mb-2">
                    {ar
                      ? `الترابطات (${upstreamDeps.length} منبع · ${downstreamDeps.length} مصب)`
                      : `Dépendances (${upstreamDeps.length} amont · ${downstreamDeps.length} aval)`}
                  </p>
                  {upstreamDeps.length === 0 && downstreamDeps.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      {ar ? 'لا توجد علاقات مباشرة منمذجة.' : 'Aucune relation directe modélisée.'}
                    </p>
                  ) : (
                    <div className="space-y-1.5 text-xs">
                      {upstreamDeps.map((d) => {
                        const up = services.find((s) => s.id === d.upstreamServiceId);
                        return (
                          <div key={d.id} className="text-slate-700">
                            <span className="text-slate-400">{ar ? 'يعتمد على :' : 'Dépend de :'}</span> {up?.name ?? d.upstreamServiceId}
                            <span className="text-slate-400 font-mono-tab"> · {d.autonomyHours}{ar ? 'س' : 'h'}</span>
                          </div>
                        );
                      })}
                      {downstreamDeps.map((d) => {
                        const dn = services.find((s) => s.id === d.downstreamServiceId);
                        return (
                          <div key={d.id} className="text-slate-700">
                            <span className="text-slate-400">{ar ? 'يزوّد :' : 'Alimente :'}</span> {dn?.name ?? d.downstreamServiceId}
                            <span className="text-slate-400 font-mono-tab"> · I={d.intensity.toFixed(2)}</span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </aside>
        )}
      </div>

      {/* Temporal scrubber bar when simulation is active */}
      {mapMode === 'SIMULATED' && simulation && currentProfilePoint && (
        <div className="bg-white border-t border-slate-200 px-5 py-2.5 flex flex-wrap items-center gap-4">
          <div className="text-xs font-medium text-slate-800 whitespace-nowrap">
            {ar ? 'الخط الزمني :' : 'Chronologie :'}{' '}
            <span className="font-mono-tab text-[#1E40AF]">t = {(currentProfilePoint.elapsedMin / 60).toFixed(1)} h</span>
          </div>
          <input
            type="range"
            min={0}
            max={simulation.timeProfile.length - 1}
            value={Math.min(timeStepIdx, simulation.timeProfile.length - 1)}
            onChange={(e) => setTimeStepIdx(Number(e.target.value))}
            aria-label={ar ? 'المؤشر الزمني للمحاكاة' : 'Curseur temporel de simulation'}
            className="flex-1 min-w-[180px] accent-[#1E40AF]"
          />
          <div className="text-xs text-slate-600 font-mono-tab whitespace-nowrap">
            {ar
              ? `Q الإقليم = ${(currentProfilePoint.territoryQ * 100).toFixed(1)}% · السيناريو : ${simulation.scenarioName}`
              : `Q territoire = ${(currentProfilePoint.territoryQ * 100).toFixed(1)}% · Scénario : ${simulation.scenarioName}`}
          </div>
        </div>
      )}
    </div>
  );
}
