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
import MultiPolygon from 'ol/geom/MultiPolygon';
import Draw from 'ol/interaction/Draw';
import { fromLonLat, toLonLat } from 'ol/proj';
import { Circle as CircleStyle, Fill, Icon, RegularShape, Stroke, Style, Text } from 'ol/style';
import { ArrowLeftRight, GitBranch, Globe, Layers, LocateFixed, MapPinPlus, Pencil, Play, ShieldAlert, Trash2, Upload, Waves, X } from 'lucide-react';
import type { InfrastructureWritePayload } from '../api';
import { useUi } from '../i18n/UiContext';
import { createCircleMultiPolygon, extractMultiPolygonFromGeoJson, getMultiPolygonBounds } from '../shared/geoUtils';
import { INTERVENTION_AGENCIES, resolveInterventionParams } from '../shared/interventions';
import { getSectorCircleMarkerDataUri } from '../shared/sectorIcons';
import type {
  Commune,
  CrisisInterventionInput,
  ExternalWmsLayer,
  HazardZone,
  InfrastructureRecord,
  MultiPolygonCoords,
  OperationalState,
  PerturbationType,
  Sector,
  ServiceDependency,
  ServiceRecord,
  SimulationRunOutput,
  TransportCorridor,
  Wilaya,
} from '../shared/types';


const NATURE_LABELS: Record<ServiceDependency['nature'], { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique', ar: 'فيزيائي' },
  DIGITAL_CYBER: { fr: 'Numérique / Cyber', ar: 'رقمي / سيبراني' },
  GEOGRAPHIC: { fr: 'Géographique', ar: 'جغرافي' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Org.', ar: 'وظيفي / تنظيمي' },
};

const NATURE_DESCRIPTIONS: Record<ServiceDependency['nature'], { fr: string; ar: string }> = {
  PHYSICAL: { fr: 'Physique (énergie, eau, gaz)', ar: 'فيزيائي (طاقة، مياه، غاز)' },
  DIGITAL_CYBER: { fr: 'Numérique / SCADA / Fibre', ar: 'رقمي / SCADA / ألياف بصرية' },
  GEOGRAPHIC: { fr: 'Géographique (co-localisation)', ar: 'جغرافي (تجاور مكاني)' },
  FUNCTIONAL_ORG: { fr: 'Fonctionnelle / Organisationnelle', ar: 'وظيفي / تنظيمي' },
};

const NATURE_STYLES: Record<
  ServiceDependency['nature'],
  { color: string; width: number; dash?: number[]; svgDash?: string }
> = {
  PHYSICAL: { color: '#1E40AF', width: 2.2 },
  DIGITAL_CYBER: { color: '#6D28D9', width: 2.1, dash: [8, 5], svgDash: '6 4' },
  GEOGRAPHIC: { color: '#0F766E', width: 2.3, dash: [2, 5], svgDash: '2 4' },
  FUNCTIONAL_ORG: { color: '#B45309', width: 2.1, dash: [10, 4, 2, 4], svgDash: '8 3 2 3' },
};

function buildCouplingLineStyles(
  start: number[],
  end: number[],
  nature: ServiceDependency['nature'],
  options?: { stressed?: boolean; preview?: boolean },
): Style[] {
  const meta = NATURE_STYLES[nature];
  const color = options?.stressed ? '#B91C1C' : meta.color;
  const width = options?.stressed ? 3 : options?.preview ? 3 : meta.width;
  const lineDash = options?.stressed ? undefined : meta.dash;
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const styles: Style[] = [
    new Style({
      stroke: new Stroke({
        color,
        width,
        lineDash,
        lineCap: 'round',
      }),
    }),
  ];
  if (Math.hypot(dx, dy) > 80) {
    const rotation = Math.atan2(dy, dx);
    const ratio = options?.preview ? 0.55 : 0.65;
    const ax = start[0] + dx * ratio;
    const ay = start[1] + dy * ratio;
    styles.push(
      new Style({
        geometry: new Point([ax, ay]),
        image: new RegularShape({
          points: 3,
          radius: options?.preview ? 7 : options?.stressed ? 6.5 : 5.5,
          fill: new Fill({ color }),
          stroke: new Stroke({ color: '#FFFFFF', width: 1.2 }),
          rotation: Math.PI / 2 - rotation,
          rotateWithView: true,
        }),
      }),
    );
  }
  return styles;
}

function buildAnchorRingStyle(color: string, label: string, dashed = false): Style {
  return new Style({
    image: new CircleStyle({
      radius: 14,
      fill: new Fill({ color: `${color}28` }),
      stroke: new Stroke({ color, width: 2.5, lineDash: dashed ? [4, 3] : undefined }),
    }),
    text: new Text({
      text: label,
      offsetY: 22,
      font: '700 10px sans-serif',
      fill: new Fill({ color }),
      stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3 }),
    }),
  });
}

const CLASS_LABELS: Record<string, { fr: string; ar: string }> = {
  N0_PUBLIC: { fr: 'N0 Public', ar: 'N0 عام' },
  N1_RESTRICTED: { fr: 'N1 Restreint', ar: 'N1 مقيّد' },
  N2_SENSITIVE: { fr: 'N2 Sensible', ar: 'N2 حسّاس' },
  N3_CRITICAL: { fr: 'N3 Critique', ar: 'N3 حرج' },
};

type BasemapId =
  | 'osm_muted'
  | 'osm_std'
  | 'esri_satellite'
  | 'esri_hybrid'
  | 'esri_topo'
  | 'esri_street'
  | 'opentopo'
  | 'hot'
  | 'carto_light'
  | 'carto_voyager'
  | 'carto_dark';

const BASEMAPS: Array<{ id: BasemapId; labelFr: string; labelAr: string }> = [
  { id: 'osm_muted', labelFr: 'OSM Clair (libre)', labelAr: 'خريطة OSM الهادئة (مفتوحة)' },
  { id: 'osm_std', labelFr: 'OpenStreetMap', labelAr: 'خريطة OpenStreetMap' },
  { id: 'esri_satellite', labelFr: 'Esri Satellite (imagerie)', labelAr: 'أقمار صناعية Esri (صور)' },
  { id: 'esri_hybrid', labelFr: 'Esri Satellite + Étiquettes', labelAr: 'أقمار صناعية Esri + تسميات' },
  { id: 'esri_topo', labelFr: 'Esri Topographique', labelAr: 'خريطة Esri الطبوغرافية' },
  { id: 'esri_street', labelFr: 'Esri Rues (Street Map)', labelAr: 'خريطة Esri للشوارع' },
  { id: 'carto_light', labelFr: 'Carto Positron (clair)', labelAr: 'Carto Positron (فاتحة)' },
  { id: 'carto_voyager', labelFr: 'Carto Voyager (coloré)', labelAr: 'Carto Voyager (ملوّنة)' },
  { id: 'carto_dark', labelFr: 'Carto Dark Matter (sombre)', labelAr: 'Carto Dark Matter (داكنة)' },
  { id: 'opentopo', labelFr: 'OpenTopoMap (relief)', labelAr: 'خريطة التضاريس OpenTopoMap' },
  { id: 'hot', labelFr: 'OSM Humanitaire (HOT)', labelAr: 'خريطة OSM الإنسانية (HOT)' },
];

function createFreeBasemapSource(id: BasemapId): OSM | XYZ {
  if (id === 'esri_satellite' || id === 'esri_hybrid') {
    return new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: 'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics',
    });
  }
  if (id === 'esri_topo') {
    return new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: 'Tiles © Esri — World Topographic Map',
    });
  }
  if (id === 'esri_street') {
    return new XYZ({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: 'Tiles © Esri — World Street Map',
    });
  }
  if (id === 'carto_light') {
    return new XYZ({
      url: 'https://{a-d}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: '© OpenStreetMap · © CARTO',
    });
  }
  if (id === 'carto_voyager') {
    return new XYZ({
      url: 'https://{a-d}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: '© OpenStreetMap · © CARTO',
    });
  }
  if (id === 'carto_dark') {
    return new XYZ({
      url: 'https://{a-d}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png',
      maxZoom: 19,
      crossOrigin: 'anonymous',
      attributions: '© OpenStreetMap · © CARTO',
    });
  }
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

function createEsriReferenceLabelsSource(): XYZ {
  return new XYZ({
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    crossOrigin: 'anonymous',
    attributions: 'Labels © Esri',
  });
}

export function SigMapView({
  infrastructures,
  services,
  dependencies,
  sectors,
  wilayas,
  communes,
  corridors,
  simulation,
  wmsLayers,
  sectorFilter,
  wilayaFilter,
  onSectorFilter,
  onWilayaFilter,
  onAddWmsLayer,
  onDeleteWmsLayer,
  onCreateInfra,
  onUpdateInfra,
  onDeleteInfra,
  onCreateDependency,
  hazardZone,
  onHazardZoneChange,
  drawZoneRequestId,
  onSimulateHazardZone,
  interventions = [],
  perturbationTargets = [],
}: {
  infrastructures: InfrastructureRecord[];
  services: ServiceRecord[];
  dependencies: ServiceDependency[];
  sectors: Sector[];
  wilayas: Wilaya[];
  communes: Commune[];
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
  onCreateInfra: (payload: InfrastructureWritePayload) => Promise<void | InfrastructureRecord>;
  onUpdateInfra: (id: string, payload: Partial<InfrastructureWritePayload>) => Promise<void>;
  onDeleteInfra: (id: string) => Promise<void>;
  onCreateDependency: (payload: {
    upstreamServiceId: string;
    downstreamServiceId: string;
    nature: string;
    intensity: number;
    threshold: number;
    autonomyHours: number;
    rationale: string;
  }) => Promise<void>;
  hazardZone: HazardZone | null;
  onHazardZoneChange: (zone: HazardZone | null) => void;
  drawZoneRequestId?: number;
  onSimulateHazardZone?: () => void;
  interventions?: CrisisInterventionInput[];
  perturbationTargets?: Array<{ infraId: string; type: PerturbationType; isSecondStrike?: boolean }>;
}) {
  const { lang, sectorName, wilayaName } = useUi();
  const ar = lang === 'ar';
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<Map | null>(null);
  const infraSourceRef = useRef<VectorSource>(new VectorSource());
  const footprintSourceRef = useRef<VectorSource>(new VectorSource());
  const boundarySourceRef = useRef<VectorSource>(new VectorSource());
  const hazardSourceRef = useRef<VectorSource>(new VectorSource());
  const interventionSourceRef = useRef<VectorSource>(new VectorSource());
  const depSourceRef = useRef<VectorSource>(new VectorSource());
  const corridorSourceRef = useRef<VectorSource>(new VectorSource());
  const draftSourceRef = useRef<VectorSource>(new VectorSource());
  const depDraftSourceRef = useRef<VectorSource>(new VectorSource());
  const zoneDrawInteractionRef = useRef<Draw | null>(null);
  const mutedBaseLayerRef = useRef<TileLayer<OSM> | null>(null);
  const colorBaseLayerRef = useRef<TileLayer<OSM | XYZ> | null>(null);
  const labelBaseLayerRef = useRef<TileLayer<XYZ> | null>(null);
  const corridorLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const boundaryLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const hazardLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
  const interventionLayerRef = useRef<VectorLayer<VectorSource> | null>(null);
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
  const [showBoundaries, setShowBoundaries] = useState(true);
  const [showInterventions, setShowInterventions] = useState(true);
  const [drawZoneMode, setDrawZoneMode] = useState(false);
  const [zoneMsg, setZoneMsg] = useState<string | null>(null);
  const [showWmsPanel, setShowWmsPanel] = useState(false);
  const [wmsHiddenIds, setWmsHiddenIds] = useState<Record<string, boolean>>({});
  const [wmsName, setWmsName] = useState('');
  const [wmsUrl, setWmsUrl] = useState('http://localhost:8080/geoserver/sigaric/wms');
  const [wmsLayerName, setWmsLayerName] = useState('sigaric:infrastructures');
  const [wmsVersion, setWmsVersion] = useState<'1.1.1' | '1.3.0'>('1.1.1');
  const [wmsOpacity, setWmsOpacity] = useState(0.75);
  const [wmsError, setWmsError] = useState<string | null>(null);
  const [cursorLonLat, setCursorLonLat] = useState<[number, number] | null>(null);

  // Interactive click-to-place / edit / delete state
  const [placementMode, setPlacementMode] = useState(false);
  const [editingInfraId, setEditingInfraId] = useState<string | null>(null);
  const [draftLonLat, setDraftLonLat] = useState<[number, number] | null>(null);
  const [draftName, setDraftName] = useState('');
  const [draftOwner, setDraftOwner] = useState('');
  const [draftSector, setDraftSector] = useState('ENE');
  const [draftWilaya, setDraftWilaya] = useState('16');
  const [draftCommune, setDraftCommune] = useState('1601');
  const [draftClass, setDraftClass] = useState('N1_RESTRICTED');
  const [draftState, setDraftState] = useState<OperationalState>('OPERATIONAL');
  const [draftAutonomy, setDraftAutonomy] = useState(12);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerMsg, setDrawerMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [mapNotice, setMapNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Interactive draw-dependency state
  const [drawDepMode, setDrawDepMode] = useState(false);
  const [depSourceInfraId, setDepSourceInfraId] = useState<string | null>(null);
  const [depTargetInfraId, setDepTargetInfraId] = useState<string | null>(null);
  const [depUpstreamServiceId, setDepUpstreamServiceId] = useState('');
  const [depDownstreamServiceId, setDepDownstreamServiceId] = useState('');
  const [depNature, setDepNature] = useState<ServiceDependency['nature']>('PHYSICAL');
  const [depIntensity, setDepIntensity] = useState(0.8);
  const [depThreshold, setDepThreshold] = useState(0.6);
  const [depAutonomyHours, setDepAutonomyHours] = useState(6);
  const [depRationale, setDepRationale] = useState('');
  const [depBusy, setDepBusy] = useState(false);
  const [depMsg, setDepMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const pickActiveRef = useRef(false);
  const drawDepActiveRef = useRef(false);
  const drawZoneActiveRef = useRef(false);
  const depSourceIdRef = useRef<string | null>(null);
  const depTargetIdRef = useRef<string | null>(null);
  const depNatureRef = useRef<ServiceDependency['nature']>('PHYSICAL');
  const hoverCoordRef = useRef<number[] | null>(null);
  const hoverSnapIdRef = useRef<string | null>(null);
  const infrastructuresRef = useRef<InfrastructureRecord[]>(infrastructures);
  const pendingFitAllRef = useRef(false);
  const prevInfraRef = useRef<InfrastructureRecord[]>(infrastructures);
  const communesRef = useRef<Commune[]>(communes);
  const wilayasRef = useRef<Wilaya[]>(wilayas);
  const arRef = useRef(ar);
  const lastHazardFitRef = useRef<string>('');
  const lastDrawReqRef = useRef<number>(drawZoneRequestId ?? 0);
  const onHazardZoneChangeRef = useRef(onHazardZoneChange);
  useEffect(() => {
    onHazardZoneChangeRef.current = onHazardZoneChange;
  }, [onHazardZoneChange]);
  useEffect(() => {
    pickActiveRef.current = placementMode || editingInfraId !== null;
  }, [placementMode, editingInfraId]);
  useEffect(() => {
    drawZoneActiveRef.current = drawZoneMode;
  }, [drawZoneMode]);
  useEffect(() => {
    drawDepActiveRef.current = drawDepMode;
    depSourceIdRef.current = depSourceInfraId;
    depTargetIdRef.current = depTargetInfraId;
    depNatureRef.current = depNature;
    infrastructuresRef.current = infrastructures;
    arRef.current = ar;
  }, [drawDepMode, depSourceInfraId, depTargetInfraId, depNature, infrastructures, ar]);
  useEffect(() => {
    communesRef.current = communes;
    wilayasRef.current = wilayas;
  }, [communes, wilayas]);

  const paintDepDraftPreview = (hoverCoord?: number[] | null, snapTargetId?: string | null) => {
    const src = depDraftSourceRef.current;
    src.clear();
    if (!drawDepActiveRef.current) return;
    const allInfras = infrastructuresRef.current;
    const nature = depNatureRef.current;
    const color = NATURE_STYLES[nature].color;
    const upInfra = depSourceIdRef.current ? allInfras.find((i) => i.id === depSourceIdRef.current) ?? null : null;
    const fixedDownInfra = depTargetIdRef.current ? allInfras.find((i) => i.id === depTargetIdRef.current) ?? null : null;
    const snapDownInfra =
      !fixedDownInfra && snapTargetId && snapTargetId !== upInfra?.id
        ? allInfras.find((i) => i.id === snapTargetId) ?? null
        : null;

    if (upInfra) {
      const start = fromLonLat(upInfra.lonLat);
      const end = fixedDownInfra
        ? fromLonLat(fixedDownInfra.lonLat)
        : snapDownInfra
          ? fromLonLat(snapDownInfra.lonLat)
          : hoverCoord ?? null;

      if (end) {
        const line = new Feature({ geometry: new LineString([start, end]) });
        line.setStyle(buildCouplingLineStyles(start, end, nature, { preview: true }));
        src.addFeature(line);
      }

      const startMark = new Feature({ geometry: new Point(start) });
      startMark.setStyle(buildAnchorRingStyle(color, arRef.current ? 'المنبع' : 'Source', false));
      src.addFeature(startMark);

      if (fixedDownInfra || snapDownInfra) {
        const targetInfra = fixedDownInfra ?? snapDownInfra!;
        const endPt = fromLonLat(targetInfra.lonLat);
        const endMark = new Feature({ geometry: new Point(endPt) });
        endMark.setStyle(
          buildAnchorRingStyle(color, arRef.current ? 'المصب' : 'Cible', !fixedDownInfra),
        );
        src.addFeature(endMark);
      }
    } else if (snapTargetId) {
      const hoverInfra = allInfras.find((i) => i.id === snapTargetId);
      if (hoverInfra) {
        const pt = new Feature({ geometry: new Point(fromLonLat(hoverInfra.lonLat)) });
        pt.setStyle(buildAnchorRingStyle(color, arRef.current ? 'انقر للبدء' : 'Départ', true));
        src.addFeature(pt);
      }
    }
  };

  const nearestLocation = (lon: number, lat: number) => {
    let bestCommune: Commune | null = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const c of communesRef.current) {
      const d = (c.centerLonLat[0] - lon) ** 2 + (c.centerLonLat[1] - lat) ** 2;
      if (d < bestDist) {
        bestDist = d;
        bestCommune = c;
      }
    }
    if (bestCommune) {
      return { wilayaCode: bestCommune.wilayaCode, communeCode: bestCommune.code };
    }
    let bestWilaya = wilayasRef.current[0];
    let bestWDist = Number.POSITIVE_INFINITY;
    for (const w of wilayasRef.current) {
      const d = (w.centerLonLat[0] - lon) ** 2 + (w.centerLonLat[1] - lat) ** 2;
      if (d < bestWDist) {
        bestWDist = d;
        bestWilaya = w;
      }
    }
    return { wilayaCode: bestWilaya?.code ?? '16', communeCode: '1601' };
  };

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
    const labelBaseLayer = new TileLayer({
      source: createEsriReferenceLabelsSource(),
      opacity: 0.95,
      visible: false,
    });
    mutedBaseLayerRef.current = mutedBaseLayer;
    colorBaseLayerRef.current = colorBaseLayer;
    labelBaseLayerRef.current = labelBaseLayer;

    const boundaryLayer = new VectorLayer({ source: boundarySourceRef.current });
    const corridorLayer = new VectorLayer({ source: corridorSourceRef.current });
    const footprintLayer = new VectorLayer({ source: footprintSourceRef.current });
    const hazardLayer = new VectorLayer({ source: hazardSourceRef.current });
    const depLayer = new VectorLayer({ source: depSourceRef.current });
    const depDraftLayer = new VectorLayer({ source: depDraftSourceRef.current });
    const infraLayer = new VectorLayer({ source: infraSourceRef.current });
    const interventionLayer = new VectorLayer({ source: interventionSourceRef.current });
    const draftLayer = new VectorLayer({ source: draftSourceRef.current });

    boundaryLayerRef.current = boundaryLayer;
    hazardLayerRef.current = hazardLayer;
    interventionLayerRef.current = interventionLayer;
    corridorLayerRef.current = corridorLayer;
    footprintLayerRef.current = footprintLayer;
    depLayerRef.current = depLayer;

    const map = new Map({
      target: containerRef.current,
      layers: [mutedBaseLayer, colorBaseLayer, labelBaseLayer, boundaryLayer, corridorLayer, footprintLayer, hazardLayer, depLayer, depDraftLayer, infraLayer, interventionLayer, draftLayer],
      view: new View({
        center: fromLonLat([3.13, 36.65]),
        zoom: 10,
        minZoom: 5,
        maxZoom: 18,
      }),
    });

    map.on('singleclick', (evt) => {
      if (drawZoneActiveRef.current) return;
      const ll = toLonLat(evt.coordinate);
      const lon = Number(ll[0].toFixed(5));
      const lat = Number(ll[1].toFixed(5));

      if (drawDepActiveRef.current) {
        let hitId: string | null = null;
        map.forEachFeatureAtPixel(
          evt.pixel,
          (feature) => {
            const id = feature.get('infraId');
            if (id && !hitId) hitId = String(id);
          },
          { hitTolerance: 10 },
        );
        if (!hitId) return;
        setDepMsg(null);
        setMapNotice(null);
        if (!depSourceIdRef.current) {
          setDepSourceInfraId(hitId);
          setDepTargetInfraId(null);
          return;
        }
        if (hitId === depSourceIdRef.current) {
          setDepMsg({
            type: 'err',
            text: arRef.current
              ? 'اختر منشأة أخرى مختلفة عن المنبع.'
              : 'Sélectionnez une infrastructure différente de la source.',
          });
          return;
        }
        setDepTargetInfraId(hitId);
        return;
      }

      if (pickActiveRef.current) {
        setDraftLonLat([lon, lat]);
        const nearest = nearestLocation(lon, lat);
        setDraftWilaya(nearest.wilayaCode);
        setDraftCommune(nearest.communeCode);
        setDrawerMsg(null);
        return;
      }

      let found: string | null = null;
      map.forEachFeatureAtPixel(
        evt.pixel,
        (feature) => {
          const id = feature.get('infraId');
          if (id && !found) found = String(id);
        },
        { hitTolerance: 6 },
      );

      setConfirmDeleteId(null);
      setDrawerMsg(null);
      setMapNotice(null);

      if (found) {
        setSelectedId(found);
        return;
      }

      // Outside placement mode, clicking empty map only clears the current selection.
      setSelectedId(null);
    });

    map.on('pointermove', (evt) => {
      if (drawDepActiveRef.current) {
        let snapId: string | null = null;
        map.forEachFeatureAtPixel(
          evt.pixel,
          (feature) => {
            const id = feature.get('infraId');
            if (id && !snapId) snapId = String(id);
          },
          { hitTolerance: 10 },
        );
        hoverCoordRef.current = evt.coordinate;
        hoverSnapIdRef.current = snapId;
        paintDepDraftPreview(evt.coordinate, snapId);
        const el = map.getTargetElement();
        if (el) el.style.cursor = snapId ? 'pointer' : 'crosshair';
        const ll = toLonLat(evt.coordinate);
        setCursorLonLat([ll[0], ll[1]]);
        return;
      }

      const hit = !pickActiveRef.current && map.hasFeatureAtPixel(evt.pixel);
      const el = map.getTargetElement();
      if (el) el.style.cursor = pickActiveRef.current ? 'crosshair' : hit ? 'pointer' : 'grab';
      const ll = toLonLat(evt.coordinate);
      setCursorLonLat([ll[0], ll[1]]);
    });

    mapRef.current = map;

    return () => {
      map.setTarget(undefined);
      mapRef.current = null;
    };
  }, []);

  // Draw preview marker when placing a new infrastructure or moving an existing one
  useEffect(() => {
    const src = draftSourceRef.current;
    src.clear();
    if (!draftLonLat) return;
    const marker = new Feature({
      geometry: new Point(fromLonLat(draftLonLat)),
    });
    marker.setStyle(
      new Style({
        image: new CircleStyle({
          radius: 11,
          fill: new Fill({ color: 'rgba(30, 64, 175, 0.32)' }),
          stroke: new Stroke({ color: '#1E40AF', width: 2.5, lineDash: [4, 3] }),
        }),
        text: new Text({
          text: '+',
          font: '700 14px sans-serif',
          fill: new Fill({ color: '#1E40AF' }),
          offsetY: 1,
        }),
      }),
    );
    src.addFeature(marker);
  }, [draftLonLat]);

  // Repaint live dependency drawing preview whenever state or coupling nature changes
  useEffect(() => {
    paintDepDraftPreview(hoverCoordRef.current, hoverSnapIdRef.current);
  }, [drawDepMode, depSourceInfraId, depTargetInfraId, depNature, infrastructures, ar]);

  // Pre-select first service of source/target infrastructures when chosen
  useEffect(() => {
    if (!depSourceInfraId) {
      if (depUpstreamServiceId !== '') setDepUpstreamServiceId('');
      return;
    }
    const candidates = services.filter((s) => s.infrastructureId === depSourceInfraId);
    if (!candidates.some((s) => s.id === depUpstreamServiceId)) {
      setDepUpstreamServiceId(candidates[0]?.id ?? '');
    }
  }, [depSourceInfraId, services, depUpstreamServiceId]);

  useEffect(() => {
    if (!depTargetInfraId) {
      if (depDownstreamServiceId !== '') setDepDownstreamServiceId('');
      return;
    }
    const candidates = services.filter((s) => s.infrastructureId === depTargetInfraId);
    if (!candidates.some((s) => s.id === depDownstreamServiceId)) {
      setDepDownstreamServiceId(candidates[0]?.id ?? '');
    }
  }, [depTargetInfraId, services, depDownstreamServiceId]);

  // Cancel draw/placement mode on Escape key
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (drawDepMode || placementMode || drawZoneMode)) {
        setDrawDepMode(false);
        setDrawZoneMode(false);
        setDepSourceInfraId(null);
        setDepTargetInfraId(null);
        setDepMsg(null);
        hoverCoordRef.current = null;
        hoverSnapIdRef.current = null;
        depDraftSourceRef.current.clear();
        setPlacementMode(false);
        setDraftLonLat(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawDepMode, placementMode, drawZoneMode]);

  // OpenLayers Draw interaction for sketching a catastrophe zone polygon
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (zoneDrawInteractionRef.current) {
      map.removeInteraction(zoneDrawInteractionRef.current);
      zoneDrawInteractionRef.current = null;
    }
    if (!drawZoneMode) return;

    const draw = new Draw({
      source: new VectorSource(),
      type: 'Polygon',
      style: new Style({
        fill: new Fill({ color: 'rgba(220, 38, 38, 0.16)' }),
        stroke: new Stroke({ color: '#DC2626', width: 2.2, lineDash: [6, 4] }),
        image: new CircleStyle({
          radius: 4.5,
          fill: new Fill({ color: '#DC2626' }),
          stroke: new Stroke({ color: '#FFFFFF', width: 1.5 }),
        }),
      }),
    });

    draw.on('drawend', (evt) => {
      const geom = evt.feature.getGeometry();
      if (!(geom instanceof Polygon)) return;
      const rings = geom.getCoordinates().map((ring) =>
        ring.map((coord) => {
          const ll = toLonLat(coord);
          return [Number(ll[0].toFixed(6)), Number(ll[1].toFixed(6))] as [number, number];
        }),
      );
      const mp: MultiPolygonCoords = [rings];
      onHazardZoneChangeRef.current({
        label: arRef.current ? 'منطقة كارثة مرسومة' : 'Zone catastrophe dessinée',
        source: 'DRAWN',
        perturbationType: 'EARTHQUAKE',
        multiPolygon: mp,
      });
      setDrawZoneMode(false);
      setZoneMsg(null);
      setMapNotice(
        arRef.current
          ? 'تم رسم حدود الكارثة — يمكنك تشغيل المحاكاة عليها مباشرة.'
          : 'Périmètre de catastrophe dessiné — cliquez sur « Simuler cette zone » pour lancer l’analyse.',
      );
    });

    map.addInteraction(draw);
    zoneDrawInteractionRef.current = draw;
    return () => {
      map.removeInteraction(draw);
      zoneDrawInteractionRef.current = null;
    };
  }, [drawZoneMode]);

  // Trigger polygon draw mode automatically when routed from SimulationView
  useEffect(() => {
    if (drawZoneRequestId && drawZoneRequestId !== lastDrawReqRef.current) {
      lastDrawReqRef.current = drawZoneRequestId;
      setPlacementMode(false);
      setDrawDepMode(false);
      setSelectedId(null);
      setDrawZoneMode(true);
    }
  }, [drawZoneRequestId]);

  // Render stored administrative boundaries (communes & wilayas)
  useEffect(() => {
    const src = boundarySourceRef.current;
    src.clear();
    wilayas.forEach((w) => {
      if (!w.boundary || w.boundary.length === 0) return;
      const feat = new Feature({
        geometry: new MultiPolygon(w.boundary.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt))))),
      });
      feat.setStyle(
        new Style({
          fill: new Fill({ color: 'rgba(15, 23, 42, 0.025)' }),
          stroke: new Stroke({ color: 'rgba(30, 64, 175, 0.45)', width: 1.8, lineDash: [8, 5] }),
        }),
      );
      src.addFeature(feat);
    });
    communes.forEach((c) => {
      if (!c.boundary || c.boundary.length === 0) return;
      const feat = new Feature({
        geometry: new MultiPolygon(c.boundary.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt))))),
      });
      feat.setStyle(
        new Style({
          fill: new Fill({ color: 'rgba(51, 65, 85, 0.04)' }),
          stroke: new Stroke({ color: 'rgba(71, 85, 105, 0.65)', width: 1.1, lineDash: [3, 3] }),
          text: new Text({
            text: ar ? c.nameAr || c.nameFr : c.nameFr,
            font: '500 10px sans-serif',
            fill: new Fill({ color: 'rgba(51, 65, 85, 0.85)' }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.85)', width: 2.5 }),
            overflow: false,
          }),
        }),
      );
      src.addFeature(feat);
    });
  }, [wilayas, communes, ar]);

  // Render active catastrophe / hazard zone boundary and auto-fit when newly set
  useEffect(() => {
    const src = hazardSourceRef.current;
    src.clear();
    if (!hazardZone || !hazardZone.multiPolygon.length) return;

    const isFloodLike =
      hazardZone.perturbationType === 'FLOOD' ||
      hazardZone.perturbationType === 'EXTREME_WEATHER' ||
      hazardZone.perturbationType === 'ENVIRONMENTAL_EVENT';
    const strokeColor = isFloodLike ? '#0284C7' : '#DC2626';
    const fillColor = isFloodLike ? 'rgba(2, 132, 199, 0.16)' : 'rgba(220, 38, 38, 0.16)';

    const zoneFeat = new Feature({
      geometry: new MultiPolygon(
        hazardZone.multiPolygon.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt)))),
      ),
    });
    zoneFeat.setStyle(
      new Style({
        fill: new Fill({ color: fillColor }),
        stroke: new Stroke({ color: strokeColor, width: 2.6, lineDash: [10, 5] }),
        text: new Text({
          text: hazardZone.label,
          font: '700 11px sans-serif',
          fill: new Fill({ color: strokeColor }),
          stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3.5 }),
          overflow: true,
        }),
      }),
    );
    src.addFeature(zoneFeat);

    if (hazardZone.centerLonLat && hazardZone.source === 'RADIUS') {
      const ep = new Feature({
        geometry: new Point(fromLonLat(hazardZone.centerLonLat)),
      });
      ep.setStyle(
        new Style({
          image: new CircleStyle({
            radius: 6.5,
            fill: new Fill({ color: strokeColor }),
            stroke: new Stroke({ color: '#FFFFFF', width: 2 }),
          }),
          text: new Text({
            text: hazardZone.radiusKm ? `${hazardZone.radiusKm} km` : '',
            offsetY: -15,
            font: '700 10px "IBM Plex Mono", monospace',
            fill: new Fill({ color: strokeColor }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.95)', width: 3 }),
          }),
        }),
      );
      src.addFeature(ep);
    }

    const fitKey = `${hazardZone.source}|${hazardZone.label}|${hazardZone.multiPolygon[0]?.[0]?.[0]?.join(',') ?? ''}`;
    if (lastHazardFitRef.current !== fitKey) {
      lastHazardFitRef.current = fitKey;
      const bounds = getMultiPolygonBounds(hazardZone.multiPolygon);
      const view = mapRef.current?.getView();
      if (bounds && view) {
        const min = fromLonLat([bounds[0], bounds[1]]);
        const max = fromLonLat([bounds[2], bounds[3]]);
        view.fit([min[0], min[1], max[0], max[1]], {
          padding: [65, 65, 65, 65],
          maxZoom: 12,
          duration: 360,
        });
      }
    }
  }, [hazardZone]);

  // Switch free open-source basemap source without rebuilding vector layers
  useEffect(() => {
    const muted = mutedBaseLayerRef.current;
    const color = colorBaseLayerRef.current;
    const labels = labelBaseLayerRef.current;
    if (!muted || !color) return;
    if (basemapId === 'osm_muted') {
      muted.setVisible(true);
      color.setVisible(false);
      labels?.setVisible(false);
    } else {
      muted.setVisible(false);
      color.setSource(createFreeBasemapSource(basemapId));
      color.setVisible(true);
      labels?.setVisible(basemapId === 'esri_hybrid');
    }
  }, [basemapId]);

  // Render deployed crisis intervention units, perimeter rings, and sabotage / 2nd-strike targets
  useEffect(() => {
    const src = interventionSourceRef.current;
    src.clear();
    if (!showInterventions) return;

    const byId = new globalThis.Map(infrastructures.map((i) => [i.id, i]));

    // 1. Sabotage & second-strike threat markers / dashed crimson rings
    const seenThreat = new Set<string>();
    for (const tgt of perturbationTargets) {
      if (tgt.type !== 'ENEMY_SABOTAGE' && tgt.type !== 'SECOND_STRIKE' && !tgt.isSecondStrike) continue;
      const inf = byId.get(tgt.infraId);
      if (!inf) continue;
      const isSecond = Boolean(tgt.isSecondStrike || tgt.type === 'SECOND_STRIKE');
      const key = `${tgt.infraId}:${isSecond ? '2' : 'S'}`;
      if (seenThreat.has(key)) continue;
      seenThreat.add(key);

      const radiusKm = isSecond ? 2.4 : 1.1;
      const ringMp = createCircleMultiPolygon(inf.lonLat, radiusKm, 48);
      const ringFeat = new Feature({
        geometry: new MultiPolygon(
          ringMp.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt)))),
        ),
      });
      ringFeat.setStyle(
        new Style({
          fill: new Fill({
            color: isSecond ? 'rgba(153, 27, 27, 0.14)' : 'rgba(220, 38, 38, 0.16)',
          }),
          stroke: new Stroke({
            color: isSecond ? '#991B1B' : '#DC2626',
            width: isSecond ? 3 : 2.4,
            lineDash: isSecond ? [10, 5] : [6, 4],
          }),
        }),
      );
      src.addFeature(ringFeat);

      const badgeFeat = new Feature({
        geometry: new Point(fromLonLat(inf.lonLat)),
      });
      badgeFeat.setStyle(
        new Style({
          text: new Text({
            text: isSecond
              ? ar ? '⚠ ضربة ثانية' : '⚠ 2e FRAPPE'
              : ar ? '⚠ عمل تخريبي' : '⚠ SABOTAGE',
            offsetY: isSecond ? -36 : -24,
            font: '700 10px sans-serif',
            fill: new Fill({ color: '#FFFFFF' }),
            backgroundFill: new Fill({ color: isSecond ? '#7F1D1D' : '#DC2626' }),
            backgroundStroke: new Stroke({ color: '#FFFFFF', width: 1.2 }),
            padding: [2, 5, 2, 5],
          }),
        }),
      );
      src.addFeature(badgeFeat);
    }

    // 2. Group active interventions by site so agency badges orbit cleanly without overlapping
    const bySite = new globalThis.Map<string, CrisisInterventionInput[]>();
    for (const iv of interventions) {
      if (!byId.has(iv.targetInfraId)) continue;
      const list = bySite.get(iv.targetInfraId) ?? [];
      list.push(iv);
      bySite.set(iv.targetInfraId, list);
    }

    for (const [infraId, units] of bySite.entries()) {
      const inf = byId.get(infraId);
      if (!inf) continue;

      // Perimeter rings for deployed/en-route units
      for (const iv of units) {
        if (iv.status === 'STANDBY') continue;
        const meta = INTERVENTION_AGENCIES[iv.agency];
        const params = resolveInterventionParams(iv);
        const radiusKm = Math.max(0.15, params.perimeterRadiusM / 1000);
        const mp = createCircleMultiPolygon(inf.lonLat, radiusKm, 48);
        const feat = new Feature({
          geometry: new MultiPolygon(
            mp.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt)))),
          ),
        });
        const isAnpShield = iv.agency === 'ANP' && iv.protectsAgainstSecondStrike !== false;
        feat.setStyle(
          new Style({
            fill: new Fill({ color: meta.ringColorRgba }),
            stroke: new Stroke({
              color: meta.colorHex,
              width: isAnpShield ? 2.8 : 1.8,
              lineDash: iv.status === 'EN_ROUTE' ? [3, 5] : isAnpShield ? [12, 6] : [6, 4],
            }),
          }),
        );
        src.addFeature(feat);

        // Extra protective outer umbrella ring for ANP 2nd-strike defense
        if (isAnpShield) {
          const outerMp = createCircleMultiPolygon(inf.lonLat, radiusKm * 1.45, 48);
          const outerFeat = new Feature({
            geometry: new MultiPolygon(
              outerMp.map((poly) => poly.map((ring) => ring.map((pt) => fromLonLat(pt)))),
            ),
          });
          outerFeat.setStyle(
            new Style({
              stroke: new Stroke({
                color: 'rgba(21, 128, 61, 0.65)',
                width: 1.5,
                lineDash: [4, 6],
              }),
            }),
          );
          src.addFeature(outerFeat);
        }
      }

      // Orbiting badge markers around site coordinate
      units.forEach((iv, idx) => {
        const meta = INTERVENTION_AGENCIES[iv.agency];
        const angle = (2 * Math.PI * idx) / Math.max(1, units.length) - Math.PI / 2;
        const orbitDeg = units.length > 1 ? 0.011 : 0.006;
        const lon = inf.lonLat[0] + Math.cos(angle) * orbitDeg;
        const lat = inf.lonLat[1] + Math.sin(angle) * (orbitDeg * 0.78);
        const marker = new Feature({
          geometry: new Point(fromLonLat([lon, lat])),
        });
        marker.set('infraId', inf.id);
        marker.setStyle(
          new Style({
            image: new CircleStyle({
              radius: iv.agency === 'ANP' ? 14 : 12,
              fill: new Fill({
                color: iv.status === 'STANDBY' ? '#64748B' : meta.colorHex,
              }),
              stroke: new Stroke({
                color: '#FFFFFF',
                width: 2,
              }),
            }),
            text: new Text({
              text: meta.shortLabel,
              font: '700 8.5px sans-serif',
              fill: new Fill({ color: '#FFFFFF' }),
              offsetY: 0.5,
            }),
          }),
        );
        src.addFeature(marker);
      });
    }
  }, [interventions, perturbationTargets, infrastructures, showInterventions, ar]);

  // Layer visibility sync
  useEffect(() => {
    corridorLayerRef.current?.setVisible(showCorridors);
    depLayerRef.current?.setVisible(showDeps);
    footprintLayerRef.current?.setVisible(showFootprints);
    boundaryLayerRef.current?.setVisible(showBoundaries);
    interventionLayerRef.current?.setVisible(showInterventions);
  }, [showCorridors, showDeps, showFootprints, showBoundaries, showInterventions]);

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
      // Insert just above basemaps and hybrid labels (index 3) so vector infrastructures stay clickable on top
      map.getLayers().insertAt(3, wmsLayer);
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
      const start = fromLonLat(upInfra.lonLat);
      const end = fromLonLat(downInfra.lonLat);

      const line = new Feature({
        geometry: new LineString([start, end]),
      });
      line.setStyle(buildCouplingLineStyles(start, end, d.nature, { stressed }));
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

      const radiusPx = isSelected ? 15 : mapMode === 'SIMULATED' && q < 0.7 ? 13 : 11.5;
      const strokeColor = isSelected ? '#0F172A' : '#FFFFFF';
      const strokeWidth = isSelected ? 3 : 2;
      const iconUri = getSectorCircleMarkerDataUri(inf.sectorCode, fillColor, strokeColor, strokeWidth);

      const pt = new Feature({
        geometry: new Point(fromLonLat(inf.lonLat)),
      });
      pt.set('infraId', inf.id);
      pt.setStyle(
        new Style({
          image: new Icon({
            src: iconUri,
            scale: (radiusPx * 2) / 64,
            anchor: [0.5, 0.5],
          }),
          text: new Text({
            text: inf.sectorCode,
            offsetY: -(radiusPx + 9),
            font: '600 9.5px "IBM Plex Mono", monospace',
            fill: new Fill({ color: '#0F172A' }),
            stroke: new Stroke({ color: 'rgba(255,255,255,0.92)', width: 3 }),
          }),
        }),
      );
      infraSrc.addFeature(pt);
    });

    if (pendingFitAllRef.current && wilayaFilter === 'ALL' && infrastructures !== prevInfraRef.current) {
      pendingFitAllRef.current = false;
      const view = mapRef.current?.getView();
      if (view && infrastructures.length > 0) {
        const extent = infraSrc.getExtent();
        if (
          extent &&
          extent.every(Number.isFinite) &&
          extent[2] >= extent[0] &&
          extent[3] >= extent[1]
        ) {
          view.fit(extent, { padding: [70, 70, 70, 70], maxZoom: 10, duration: 350 });
        }
      }
    }
    prevInfraRef.current = infrastructures;
  }, [infrastructures, services, dependencies, corridors, sectorColorMap, infraPerfMap, selectedId, mapMode, wilayaFilter]);

  const selectedInfra = infrastructures.find((i) => i.id === selectedId) ?? null;
  const selectedServices = selectedInfra
    ? services.filter((s) => s.infrastructureId === selectedInfra.id)
    : [];
  const selectedServiceIds = new Set(selectedServices.map((s) => s.id));
  const upstreamDeps = dependencies.filter((d) => selectedServiceIds.has(d.downstreamServiceId));
  const downstreamDeps = dependencies.filter((d) => selectedServiceIds.has(d.upstreamServiceId));

  const currentProfilePoint =
    simulation?.timeProfile[Math.min(timeStepIdx, (simulation?.timeProfile.length ?? 1) - 1)] ?? null;

  const focusWilaya = (code: string) => {
    const view = mapRef.current?.getView();
    if (!view) return;
    if (code === 'ALL') {
      pendingFitAllRef.current = true;
      return;
    }
    pendingFitAllRef.current = false;
    const wilaya = wilayas.find((w) => w.code === code);
    if (!wilaya) return;
    const zoomLevel = wilaya.areaKm2 > 1800 ? 10 : 11;
    view.animate({
      center: fromLonLat(wilaya.centerLonLat),
      zoom: zoomLevel,
      duration: 360,
    });
  };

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

  const zoomOran = () => {
    mapRef.current?.getView().animate({
      center: fromLonLat([-0.55, 35.72]),
      zoom: 10,
      duration: 300,
    });
  };

  const closeDrawDepMode = () => {
    setDrawDepMode(false);
    setDepSourceInfraId(null);
    setDepTargetInfraId(null);
    setDepUpstreamServiceId('');
    setDepDownstreamServiceId('');
    setDepRationale('');
    setDepMsg(null);
    hoverCoordRef.current = null;
    hoverSnapIdRef.current = null;
    depDraftSourceRef.current.clear();
  };

  const openDrawDepMode = (initialSourceId?: string) => {
    if (drawDepMode && !initialSourceId) {
      closeDrawDepMode();
      return;
    }
    setPlacementMode(false);
    setEditingInfraId(null);
    setDraftLonLat(null);
    setDrawerMsg(null);
    setSelectedId(null);
    setConfirmDeleteId(null);
    setShowWmsPanel(false);
    setMapNotice(null);
    setDepMsg(null);
    setDepTargetInfraId(null);
    setDepRationale('');
    setDepSourceInfraId(initialSourceId ?? null);
    hoverCoordRef.current = null;
    hoverSnapIdRef.current = null;
    setDrawDepMode(true);
  };

  const openPlacementMode = () => {
    if (placementMode) {
      setPlacementMode(false);
      setDraftLonLat(null);
      setDrawerMsg(null);
      return;
    }
    closeDrawDepMode();
    setSelectedId(null);
    setEditingInfraId(null);
    setConfirmDeleteId(null);
    setShowWmsPanel(false);
    setDraftName('');
    setDraftOwner('');
    setDraftSector('ENE');
    setDraftClass('N1_RESTRICTED');
    setDraftState('OPERATIONAL');
    setDraftAutonomy(12);
    setDraftLonLat(null);
    setDrawerMsg(null);
    setPlacementMode(true);
  };

  const startEditSelected = (inf: InfrastructureRecord) => {
    const backup = inf.components.find((c) => c.isBackup) ?? inf.components[0];
    closeDrawDepMode();
    setPlacementMode(false);
    setConfirmDeleteId(null);
    setShowWmsPanel(false);
    setEditingInfraId(inf.id);
    setDraftName(inf.name);
    setDraftOwner(inf.ownerName);
    setDraftSector(inf.sectorCode);
    setDraftWilaya(inf.wilayaCode);
    setDraftCommune(inf.communeCode);
    setDraftClass(inf.classification);
    setDraftState(inf.currentState);
    setDraftAutonomy(backup?.autonomyHours ?? 12);
    setDraftLonLat([Number(inf.lonLat[0].toFixed(5)), Number(inf.lonLat[1].toFixed(5))]);
    setDrawerMsg(null);
  };

  const closeDraftDrawer = () => {
    setPlacementMode(false);
    setEditingInfraId(null);
    setDraftLonLat(null);
    setDrawerMsg(null);
  };

  const handleSwapDepDirection = () => {
    if (!depSourceInfraId || !depTargetInfraId) return;
    setDepSourceInfraId(depTargetInfraId);
    setDepTargetInfraId(depSourceInfraId);
    setDepUpstreamServiceId(depDownstreamServiceId);
    setDepDownstreamServiceId(depUpstreamServiceId);
    setDepMsg(null);
  };

  const handleSaveDrawnDependency = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!depUpstreamServiceId || !depDownstreamServiceId) {
      setDepMsg({
        type: 'err',
        text: ar
          ? 'يجب اختيار خدمة منبع وخدمة مصب مرتبطتين بكل منشأة.'
          : 'Sélectionnez un service amont et un service aval.',
      });
      return;
    }
    if (depUpstreamServiceId === depDownstreamServiceId) {
      setDepMsg({
        type: 'err',
        text: ar ? 'لا يمكن ربط خدمة بنفسها.' : 'Un service ne peut pas dépendre de lui-même.',
      });
      return;
    }
    setDepBusy(true);
    setDepMsg(null);
    try {
      await onCreateDependency({
        upstreamServiceId: depUpstreamServiceId,
        downstreamServiceId: depDownstreamServiceId,
        nature: depNature,
        intensity: depIntensity,
        threshold: depThreshold,
        autonomyHours: depAutonomyHours,
        rationale: depRationale,
      });
      const srcInf = infrastructures.find((i) => i.id === depSourceInfraId);
      const dstInf = infrastructures.find((i) => i.id === depTargetInfraId);
      closeDrawDepMode();
      setShowDeps(true);
      setMapNotice(
        ar
          ? `تم رسم وحفظ الرابط : ${srcInf?.code ?? ''} → ${dstInf?.code ?? ''} (قيد التحقق).`
          : `Dépendance enregistrée : ${srcInf?.code ?? ''} → ${dstInf?.code ?? ''} (${ar ? NATURE_LABELS[depNature].ar : NATURE_LABELS[depNature].fr}, en attente de validation).`,
      );
    } catch (err) {
      setDepMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر حفظ الرابط.' : 'Impossible d’enregistrer la dépendance.',
      });
    } finally {
      setDepBusy(false);
    }
  };

  const handleSaveDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draftLonLat) {
      setDrawerMsg({
        type: 'err',
        text: ar ? 'انقر على الخريطة أولاً لتحديد الموقع.' : 'Cliquez d’abord sur la carte pour placer le point.',
      });
      return;
    }
    setDrawerBusy(true);
    setDrawerMsg(null);
    try {
      const payload: InfrastructureWritePayload = {
        name: draftName,
        ownerName: draftOwner.trim() || undefined,
        sectorCode: draftSector,
        wilayaCode: draftWilaya,
        communeCode: draftCommune,
        lon: draftLonLat[0],
        lat: draftLonLat[1],
        classification: draftClass,
        currentState: draftState,
        autonomyHours: draftAutonomy,
      };
      if (editingInfraId) {
        await onUpdateInfra(editingInfraId, payload);
        setSelectedId(editingInfraId);
        setEditingInfraId(null);
        setDraftLonLat(null);
        setDrawerMsg({ type: 'ok', text: ar ? 'تم تحديث المنشأة.' : 'Infrastructure mise à jour.' });
      } else {
        const created = await onCreateInfra(payload);
        setPlacementMode(false);
        setDraftLonLat(null);
        setDraftName('');
        setDraftOwner('');
        const okText = ar
          ? 'تمت إضافة المنشأة على الخريطة بنجاح.'
          : 'Infrastructure ajoutée sur la carte.';
        if (created && created.id) {
          const hiddenByFilter =
            (sectorFilter !== 'ALL' && created.sectorCode !== sectorFilter) ||
            (wilayaFilter !== 'ALL' && created.wilayaCode !== wilayaFilter);
          if (hiddenByFilter) {
            setSelectedId(null);
            setMapNotice(
              ar
                ? `${okText} (قد يكون مخفياً بسبب التصفية الحالية)`
                : `${okText} (Masquée par les filtres actifs.)`,
            );
          } else {
            setSelectedId(created.id);
            setDrawerMsg({ type: 'ok', text: okText });
            setMapNotice(null);
          }
        } else {
          setMapNotice(okText);
        }
      }
    } catch (err) {
      setDrawerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر الحفظ.' : 'Échec de l’enregistrement.',
      });
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleDeleteSelected = async (inf: InfrastructureRecord) => {
    setDrawerBusy(true);
    setDrawerMsg(null);
    try {
      await onDeleteInfra(inf.id);
      setConfirmDeleteId(null);
      setSelectedId(null);
      setEditingInfraId(null);
      setDraftLonLat(null);
    } catch (err) {
      setDrawerMsg({
        type: 'err',
        text: err instanceof Error ? err.message : ar ? 'تعذّر الحذف.' : 'Suppression refusée.',
      });
    } finally {
      setDrawerBusy(false);
    }
  };

  const draftWilayaCommunes = communes.filter((c) => c.wilayaCode === draftWilaya);
  const showDraftDrawer = (placementMode && draftLonLat !== null) || editingInfraId !== null;
  const depSourceInfra = depSourceInfraId ? infrastructures.find((i) => i.id === depSourceInfraId) ?? null : null;
  const depTargetInfra = depTargetInfraId ? infrastructures.find((i) => i.id === depTargetInfraId) ?? null : null;
  const depSourceServices = depSourceInfraId ? services.filter((s) => s.infrastructureId === depSourceInfraId) : [];
  const depTargetServices = depTargetInfraId ? services.filter((s) => s.infrastructureId === depTargetInfraId) : [];
  const showDepDrawer = drawDepMode && depSourceInfra !== null && depTargetInfra !== null;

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
            onChange={(e) => {
              const code = e.target.value;
              onWilayaFilter(code);
              focusWilaya(code);
            }}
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
          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input type="checkbox" checked={showBoundaries} onChange={(e) => setShowBoundaries(e.target.checked)} className="accent-[#1E40AF]" />
            {ar ? 'البلديات' : 'Communes'}
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
            <input type="checkbox" checked={showInterventions} onChange={(e) => setShowInterventions(e.target.checked)} className="accent-emerald-700" />
            {ar ? 'التدخلات' : 'Interventions'}
            {interventions.length > 0 && (
              <span className="text-[10px] font-mono-tab font-semibold text-emerald-700">({interventions.length})</span>
            )}
          </label>
          <button
            type="button"
            onClick={openPlacementMode}
            className={`flex items-center gap-1.5 px-2.5 py-1 border rounded-md whitespace-nowrap font-medium transition-colors ${
              placementMode
                ? 'border-[#1E40AF] bg-[#1E40AF] text-white'
                : 'border-[#1E40AF]/40 bg-blue-50 text-[#1E40AF] hover:bg-blue-100'
            }`}
            title={ar ? 'إضافة منشأة بالنقر على الخريطة' : 'Ajouter une infrastructure en cliquant sur la carte'}
          >
            <MapPinPlus className="w-3.5 h-3.5" />
            {placementMode
              ? ar ? 'انقر على الخريطة…' : 'Cliquer sur la carte…'
              : ar ? 'إضافة بالخريطة' : 'Ajouter sur carte'}
          </button>
          <button
            type="button"
            onClick={() => openDrawDepMode()}
            className={`flex items-center gap-1.5 px-2.5 py-1 border rounded-md whitespace-nowrap font-medium transition-colors ${
              drawDepMode
                ? 'text-white'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
            }`}
            style={
              drawDepMode
                ? { borderColor: NATURE_STYLES[depNature].color, backgroundColor: NATURE_STYLES[depNature].color }
                : undefined
            }
            title={ar ? 'رسم علاقة ترابط مباشرة على الخريطة' : 'Dessiner une dépendance en reliant deux infrastructures sur la carte'}
          >
            <GitBranch className="w-3.5 h-3.5" />
            {drawDepMode
              ? ar ? 'جارٍ رسم الرابط…' : 'Tracé actif…'
              : ar ? 'رسم رابط' : 'Tracer dépendance'}
          </button>
          <button
            type="button"
            onClick={() => {
              if (drawZoneMode) {
                setDrawZoneMode(false);
                return;
              }
              closeDrawDepMode();
              setPlacementMode(false);
              setEditingInfraId(null);
              setSelectedId(null);
              setShowWmsPanel(false);
              setZoneMsg(null);
              setDrawZoneMode(true);
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1 border rounded-md whitespace-nowrap font-medium transition-colors ${
              drawZoneMode
                ? 'border-red-600 bg-red-600 text-white'
                : 'border-red-200 bg-red-50/70 text-red-800 hover:bg-red-100'
            }`}
            title={ar ? 'رسم منطقة كارثة مباشرة على الخريطة' : 'Dessiner un périmètre de catastrophe sur la carte'}
          >
            <Waves className="w-3.5 h-3.5" />
            {drawZoneMode
              ? ar ? 'ارسم المضلع…' : 'Dessin en cours…'
              : ar ? 'رسم كارثة' : 'Zone catastrophe'}
          </button>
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
            onClick={zoomOran}
            className="px-2 py-1 border border-slate-200 rounded-md hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            title={ar ? 'الانتقال إلى وهران – أرزيو' : 'Centrer sur Oran – Arzew'}
          >
            {ar ? 'وهران' : 'Oran'}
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

        {/* Draw catastrophe zone instruction banner */}
        {drawZoneMode && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-2.5 bg-white border-2 border-red-600 rounded-md px-3.5 py-2 text-xs text-slate-800 shadow-sm max-w-[92vw]">
            <Waves className="w-4 h-4 text-red-600 shrink-0" />
            <span className="text-[11px]">
              {ar
                ? 'انقر لوضع رؤوس المنطقة المتضررة، وانقر مرتين لإغلاق المضلع.'
                : 'Cliquez pour tracer les sommets de la zone, double-cliquez pour fermer le polygone.'}
            </span>
            <label className="flex items-center gap-1 text-[11px] px-2 py-0.5 border border-slate-200 rounded bg-slate-50 hover:bg-slate-100 cursor-pointer text-slate-700 whitespace-nowrap">
              <Upload className="w-3 h-3" />
              {ar ? 'GeoJSON' : 'Charger GeoJSON'}
              <input
                type="file"
                accept=".geojson,.json"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const mp = extractMultiPolygonFromGeoJson(JSON.parse(await file.text()));
                    if (!mp) {
                      setZoneMsg(ar ? 'لا يوجد مضلع صالح في الملف.' : 'Aucun polygone valide dans ce fichier GeoJSON.');
                      return;
                    }
                    onHazardZoneChange({
                      label: file.name.replace(/\.(geo)?json$/i, ''),
                      source: 'GEOJSON',
                      perturbationType: 'FLOOD',
                      multiPolygon: mp,
                    });
                    setDrawZoneMode(false);
                    setZoneMsg(null);
                  } catch {
                    setZoneMsg(ar ? 'ملف GeoJSON غير صالح.' : 'Fichier GeoJSON invalide.');
                  } finally {
                    e.target.value = '';
                  }
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                setDrawZoneMode(false);
                setZoneMsg(null);
              }}
              className="text-[11px] px-2 py-0.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            >
              {ar ? 'إلغاء' : 'Annuler'}
            </button>
            {zoneMsg && <span className="w-full text-center text-[11px] text-red-700 font-medium">{zoneMsg}</span>}
          </div>
        )}

        {/* Active catastrophe zone badge with simulate / clear actions */}
        {!drawZoneMode && !drawDepMode && !placementMode && !editingInfraId && hazardZone && (
          <div className="absolute bottom-3 start-3 z-20 flex flex-wrap items-center gap-2 bg-white/95 border border-red-300 rounded-md px-3 py-1.5 text-xs text-slate-800 shadow-sm max-w-[440px]">
            <Waves className="w-3.5 h-3.5 text-red-600 shrink-0" />
            <span className="font-medium truncate max-w-[190px]">{hazardZone.label}</span>
            {onSimulateHazardZone && (
              <button
                type="button"
                onClick={onSimulateHazardZone}
                className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#1E40AF] text-white rounded text-[11px] hover:bg-[#1E3A8A] whitespace-nowrap"
              >
                <Play className="w-3 h-3" />
                {ar ? 'محاكاة' : 'Simuler'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onHazardZoneChange(null)}
              className="p-0.5 text-slate-400 hover:text-red-700"
              title={ar ? 'إزالة حدود الكارثة' : 'Effacer la zone catastrophe'}
              aria-label={ar ? 'إزالة حدود الكارثة' : 'Effacer la zone catastrophe'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active interventions & sabotage / 2nd-strike legend */}
        {showInterventions &&
          (interventions.length > 0 ||
            perturbationTargets.some(
              (t) => t.type === 'ENEMY_SABOTAGE' || t.type === 'SECOND_STRIKE' || t.isSecondStrike,
            )) && (
            <div className="absolute bottom-3 end-3 z-20 bg-white/95 border border-slate-300 rounded-md px-3 py-2 text-[11px] text-slate-800 shadow-sm max-w-[300px] space-y-1.5">
              <div className="font-semibold flex items-center gap-1.5 text-slate-900">
                <ShieldAlert className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>
                  {ar
                    ? 'الانتشار الميداني والسيناريو النشط'
                    : 'Dispositif d’intervention actif'}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {Array.from(new Set(interventions.map((iv) => iv.agency))).map((code) => {
                  const meta = INTERVENTION_AGENCIES[code];
                  const count = interventions.filter((iv) => iv.agency === code).length;
                  return (
                    <span
                      key={code}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-white text-[10px] font-bold font-mono-tab"
                      style={{ backgroundColor: meta.colorHex }}
                      title={ar ? meta.nameAr : meta.nameFr}
                    >
                      {meta.shortLabel} ×{count}
                    </span>
                  );
                })}
              </div>
              {perturbationTargets.some(
                (t) => t.type === 'ENEMY_SABOTAGE' || t.type === 'SECOND_STRIKE' || t.isSecondStrike,
              ) && (
                <div className="flex flex-wrap gap-2 text-[10px] text-red-800 font-medium pt-0.5 border-t border-slate-100">
                  {perturbationTargets.some((t) => t.type === 'ENEMY_SABOTAGE') && (
                    <span>⚠ {ar ? 'عمل تخريبي معادٍ' : 'Sabotage ennemi'}</span>
                  )}
                  {perturbationTargets.some((t) => t.type === 'SECOND_STRIKE' || t.isSecondStrike) && (
                    <span>⚠ {ar ? 'ضربة عسكرية ثانية' : '2e frappe ennemie'}</span>
                  )}
                </div>
              )}
            </div>
          )}

        {/* Confirmation banner after creating an infrastructure or dependency */}
        {!drawZoneMode && !drawDepMode && !placementMode && !editingInfraId && mapNotice && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 bg-emerald-50 border border-emerald-300 rounded-md px-3.5 py-2 text-xs text-emerald-900 shadow-sm">
            <span>{mapNotice}</span>
            <button
              type="button"
              onClick={() => setMapNotice(null)}
              className="p-0.5 text-emerald-700 hover:text-emerald-900"
              aria-label={ar ? 'إغلاق' : 'Fermer'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Map draw-dependency instruction & coupling picker banner */}
        {drawDepMode && (
          <div
            className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex flex-wrap items-center justify-center gap-2.5 bg-white border-2 rounded-md px-3.5 py-2 text-xs text-slate-800 shadow-sm max-w-[92vw]"
            style={{ borderColor: NATURE_STYLES[depNature].color }}
          >
            <GitBranch className="w-4 h-4 shrink-0" style={{ color: NATURE_STYLES[depNature].color }} />
            <select
              aria-label={ar ? 'طبيعة الترابط' : 'Nature du couplage'}
              value={depNature}
              onChange={(e) => setDepNature(e.target.value as ServiceDependency['nature'])}
              className="text-[11px] font-medium border border-slate-200 rounded px-2 py-1 bg-slate-50 text-slate-900"
            >
              {(Object.keys(NATURE_LABELS) as Array<ServiceDependency['nature']>).map((nat) => (
                <option key={nat} value={nat}>
                  {ar ? NATURE_LABELS[nat].ar : NATURE_LABELS[nat].fr}
                </option>
              ))}
            </select>
            <svg width="26" height="8" className="shrink-0" aria-hidden="true">
              <line
                x1="0"
                y1="4"
                x2="26"
                y2="4"
                stroke={NATURE_STYLES[depNature].color}
                strokeWidth="2.5"
                strokeDasharray={NATURE_STYLES[depNature].svgDash}
              />
            </svg>
            <span className="text-[11px]">
              {!depSourceInfra
                ? ar
                  ? 'انقر على المنشأة المورّدة (المنبع).'
                  : '1. Cliquez sur l’infrastructure source (amont).'
                : !depTargetInfra
                  ? ar
                    ? `المنبع : ${depSourceInfra.code} — انقر على المنشأة التابعة (المصب).`
                    : `2. Source : ${depSourceInfra.code} — cliquez sur l’infrastructure cible (aval).`
                  : ar
                    ? `${depSourceInfra.code} → ${depTargetInfra.code} · أكمل البيانات جانباً.`
                    : `${depSourceInfra.code} → ${depTargetInfra.code} · Saisissez les informations à droite.`}
            </span>
            {depSourceInfra && !depTargetInfra && (
              <button
                type="button"
                onClick={() => {
                  setDepSourceInfraId(null);
                  setDepMsg(null);
                }}
                className="text-[11px] px-2 py-0.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 whitespace-nowrap"
              >
                {ar ? 'تغيير المنبع' : 'Changer source'}
              </button>
            )}
            <button
              type="button"
              onClick={closeDrawDepMode}
              className="text-[11px] px-2 py-0.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            >
              {ar ? 'إلغاء' : 'Annuler'}
            </button>
            {!showDepDrawer && depMsg && (
              <span className="w-full text-center text-[11px] text-red-700 font-medium">
                {depMsg.text}
              </span>
            )}
          </div>
        )}

        {/* Map placement instruction banner */}
        {!drawDepMode && (placementMode || editingInfraId) && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 bg-white border border-[#1E40AF] rounded-md px-3.5 py-2 text-xs text-slate-800 shadow-sm">
            <MapPinPlus className="w-4 h-4 text-[#1E40AF] shrink-0" />
            <span>
              {editingInfraId
                ? ar
                  ? 'انقر على الخريطة لتعديل موقع المنشأة أو عدّل الحقول جانباً.'
                  : 'Cliquez sur la carte pour déplacer l’infrastructure ou modifiez la fiche à droite.'
                : draftLonLat
                  ? ar
                    ? 'تم تحديد الموقع — يمكنك النقر مرة أخرى لتعديله ثم حفظ المنشأة.'
                    : 'Point placé — cliquez ailleurs pour ajuster, puis enregistrez.'
                  : ar
                    ? 'انقر على أي موقع في الخريطة لإضافة منشأة جديدة.'
                    : 'Cliquez sur la carte pour placer la nouvelle infrastructure.'}
            </span>
            <button
              type="button"
              onClick={closeDraftDrawer}
              className="text-[11px] px-2 py-0.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700 whitespace-nowrap"
            >
              {ar ? 'إلغاء' : 'Annuler'}
            </button>
          </div>
        )}

        {/* Subtle legend overlay */}
        <div className="absolute top-3 start-3 bg-white/95 border border-slate-200 rounded-md px-3 py-2 text-[11px] text-slate-700 max-w-[230px]">
          <div className="flex items-center gap-1.5 font-medium text-slate-900 mb-1.5">
            <Layers className="w-3.5 h-3.5 text-[#1E40AF]" />
            {ar ? 'الطبقات النشطة' : 'Couches actives'}
          </div>
          <div className="space-y-1">
            {(Object.keys(NATURE_STYLES) as Array<ServiceDependency['nature']>).map((nat) => (
              <div key={nat} className="flex items-center gap-2">
                <svg width="24" height="8" className="shrink-0" aria-hidden="true">
                  <line
                    x1="0"
                    y1="4"
                    x2="24"
                    y2="4"
                    stroke={NATURE_STYLES[nat].color}
                    strokeWidth="2.2"
                    strokeDasharray={NATURE_STYLES[nat].svgDash}
                    strokeLinecap="round"
                  />
                </svg>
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
            {hazardZone && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200 flex items-center gap-2">
                <span
                  className="inline-block w-3 h-2.5 rounded-xs border border-dashed"
                  style={{
                    borderColor:
                      hazardZone.perturbationType === 'FLOOD' || hazardZone.perturbationType === 'EXTREME_WEATHER'
                        ? '#0284C7'
                        : '#DC2626',
                    backgroundColor:
                      hazardZone.perturbationType === 'FLOOD' || hazardZone.perturbationType === 'EXTREME_WEATHER'
                        ? 'rgba(2, 132, 199, 0.22)'
                        : 'rgba(220, 38, 38, 0.22)',
                  }}
                />
                <span>{ar ? 'حدود الكارثة' : 'Zone catastrophe'}</span>
              </div>
            )}
            {sectors.length > 0 && (
              <div className="pt-1.5 mt-1.5 border-t border-slate-200">
                <div className="text-[10px] font-medium text-slate-500 mb-1">
                  {ar ? 'رموز القطاعات' : 'Icônes sectorielles'}
                </div>
                <div className="grid grid-cols-3 gap-x-2 gap-y-1">
                  {sectors.map((s) => (
                    <div key={s.code} className="flex items-center gap-1" title={s.nameFr}>
                      <img
                        src={getSectorCircleMarkerDataUri(s.code, s.colorHex, '#FFFFFF', 1.8)}
                        alt={s.code}
                        width={16}
                        height={16}
                        className="w-4 h-4 shrink-0"
                      />
                      <span className="font-mono-tab text-[10px] text-slate-700">{s.code}</span>
                    </div>
                  ))}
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

        {/* Right contextual drawer: Create / Edit on map */}
        {showDraftDrawer && (
          <aside className="w-[340px] max-w-[92vw] bg-white border-s border-slate-200 h-full overflow-y-auto p-4 flex flex-col gap-3 z-20">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
              <div>
                <p className="text-[11px] font-mono-tab text-[#1E40AF]">
                  {editingInfraId
                    ? ar ? 'تعديل من الخريطة' : 'Modification sur carte'
                    : ar ? 'إضافة من الخريطة' : 'Ajout par clic sur carte'}
                </p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  {editingInfraId
                    ? ar ? 'تحديث بيانات المنشأة' : 'Mettre à jour l’infrastructure'
                    : ar ? 'منشأة جديدة' : 'Nouvelle infrastructure'}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeDraftDrawer}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label={ar ? 'إغلاق' : 'Fermer'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerMsg && (
              <div className={`text-xs rounded-md px-3 py-2 border ${drawerMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                {drawerMsg.text}
              </div>
            )}

            <form onSubmit={handleSaveDraft} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 bg-slate-50 border border-slate-200 rounded-md p-2.5">
                <label className="text-[11px] text-slate-600">
                  {ar ? 'خط الطول' : 'Longitude'}
                  <input
                    type="number"
                    step="any"
                    required
                    dir="ltr"
                    value={draftLonLat?.[0] ?? 0}
                    onChange={(e) => setDraftLonLat([Number(e.target.value), draftLonLat?.[1] ?? 36.73])}
                    className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab bg-white"
                  />
                </label>
                <label className="text-[11px] text-slate-600">
                  {ar ? 'خط العرض' : 'Latitude'}
                  <input
                    type="number"
                    step="any"
                    required
                    dir="ltr"
                    value={draftLonLat?.[1] ?? 0}
                    onChange={(e) => setDraftLonLat([draftLonLat?.[0] ?? 3.10, Number(e.target.value)])}
                    className="mt-0.5 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab bg-white"
                  />
                </label>
              </div>

              <label className="block text-slate-600">
                {ar ? 'اسم المنشأة' : 'Nom de l’infrastructure'}
                <input
                  required
                  value={draftName}
                  onChange={(e) => setDraftName(e.target.value)}
                  placeholder={ar ? 'مثال: محطة كهربائية جديدة' : 'Ex. Nouveau poste électrique'}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                />
              </label>

              <label className="block text-slate-600">
                {ar ? 'القطاع' : 'Secteur'}
                <select
                  value={draftSector}
                  onChange={(e) => setDraftSector(e.target.value)}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white"
                >
                  {sectors.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {sectorName(s.code, s.nameFr)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-600">
                  {ar ? 'الولاية' : 'Wilaya'}
                  <select
                    value={draftWilaya}
                    onChange={(e) => {
                      setDraftWilaya(e.target.value);
                      const first = communes.find((c) => c.wilayaCode === e.target.value);
                      if (first) setDraftCommune(first.code);
                    }}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs bg-white"
                  >
                    {wilayas.map((w) => (
                      <option key={w.code} value={w.code}>
                        {w.code} — {wilayaName(w.code, w.nameFr)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-slate-600">
                  {ar ? 'البلدية' : 'Commune'}
                  <select
                    value={draftCommune}
                    onChange={(e) => setDraftCommune(e.target.value)}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs bg-white"
                  >
                    {draftWilayaCommunes.map((c) => (
                      <option key={c.code} value={c.code}>{c.nameFr}</option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-600">
                  {ar ? 'التصنيف' : 'Classification'}
                  <select
                    value={draftClass}
                    onChange={(e) => setDraftClass(e.target.value)}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="N0_PUBLIC">{ar ? 'N0 عام' : 'N0 Public'}</option>
                    <option value="N1_RESTRICTED">{ar ? 'N1 مقيّد' : 'N1 Restreint'}</option>
                    <option value="N2_SENSITIVE">{ar ? 'N2 حسّاس' : 'N2 Sensible'}</option>
                    <option value="N3_CRITICAL">{ar ? 'N3 حرج' : 'N3 Critique'}</option>
                  </select>
                </label>
                <label className="text-slate-600">
                  {ar ? 'الحالة' : 'État'}
                  <select
                    value={draftState}
                    onChange={(e) => setDraftState(e.target.value as OperationalState)}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs bg-white"
                  >
                    <option value="OPERATIONAL">{ar ? 'قيد الخدمة' : 'Opérationnel'}</option>
                    <option value="DEGRADED">{ar ? 'متدهور' : 'Dégradé'}</option>
                    <option value="MAINTENANCE">{ar ? 'صيانة' : 'Maintenance'}</option>
                    <option value="STANDBY">{ar ? 'احتياطي' : 'En réserve'}</option>
                    <option value="OUT_OF_SERVICE">{ar ? 'خارج الخدمة' : 'Hors service'}</option>
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <label className="text-slate-600">
                  {ar ? 'الاستقلالية (س)' : 'Autonomie (h)'}
                  <input
                    type="number"
                    min={0}
                    max={240}
                    value={draftAutonomy}
                    onChange={(e) => setDraftAutonomy(Number(e.target.value))}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs font-mono-tab"
                  />
                </label>
                <label className="text-slate-600">
                  {ar ? 'المسير' : 'Gestionnaire'}
                  <input
                    value={draftOwner}
                    onChange={(e) => setDraftOwner(e.target.value)}
                    placeholder={ar ? 'اختياري' : 'Optionnel'}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1.5 text-xs"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeDraftDrawer}
                  className="px-3 py-1.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700"
                >
                  {ar ? 'إلغاء' : 'Annuler'}
                </button>
                <button
                  type="submit"
                  disabled={drawerBusy}
                  className="px-3.5 py-1.5 bg-[#1E40AF] text-white rounded hover:bg-[#1E3A8A] disabled:opacity-50 font-medium"
                >
                  {drawerBusy
                    ? ar ? 'جارٍ الحفظ…' : 'Enregistrement…'
                    : editingInfraId
                      ? ar ? 'حفظ التعديلات' : 'Mettre à jour'
                      : ar ? 'حفظ على الخريطة' : 'Ajouter sur la carte'}
                </button>
              </div>
            </form>
          </aside>
        )}

        {/* Right contextual drawer: Create drawn dependency */}
        {showDepDrawer && depSourceInfra && depTargetInfra && (
          <aside className="w-[340px] max-w-[92vw] bg-white border-s border-slate-200 h-full overflow-y-auto p-4 flex flex-col gap-3 z-20">
            <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-slate-200">
              <div>
                <p
                  className="text-[11px] font-mono-tab font-semibold"
                  style={{ color: NATURE_STYLES[depNature].color }}
                >
                  {ar ? 'رسم ترابط على الخريطة' : 'Dépendance tracée sur carte'}
                </p>
                <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                  {ar ? 'معلومات علاقة الترابط' : 'Saisir les informations du lien'}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeDrawDepMode}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label={ar ? 'إغلاق' : 'Fermer'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-50 border border-slate-200 rounded-md p-2.5 space-y-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono-tab font-semibold text-slate-900 truncate">{depSourceInfra.code}</span>
                <svg width="36" height="10" className="shrink-0" aria-hidden="true">
                  <line
                    x1="0"
                    y1="5"
                    x2="30"
                    y2="5"
                    stroke={NATURE_STYLES[depNature].color}
                    strokeWidth="2.5"
                    strokeDasharray={NATURE_STYLES[depNature].svgDash}
                  />
                  <polygon points="30,1 36,5 30,9" fill={NATURE_STYLES[depNature].color} />
                </svg>
                <span className="font-mono-tab font-semibold text-slate-900 truncate">{depTargetInfra.code}</span>
              </div>
              <div className="flex items-center justify-between gap-2 text-slate-500">
                <span className="truncate">{depSourceInfra.name}</span>
                <span className="truncate text-end">{depTargetInfra.name}</span>
              </div>
              <button
                type="button"
                onClick={handleSwapDepDirection}
                className="w-full flex items-center justify-center gap-1.5 py-1 border border-slate-200 bg-white rounded hover:bg-slate-100 text-slate-700"
              >
                <ArrowLeftRight className="w-3 h-3" />
                {ar ? 'عكس الاتجاه (المنبع ↔ المصب)' : 'Inverser le sens (amont ↔ aval)'}
              </button>
            </div>

            {depMsg && (
              <div className={`text-xs rounded-md px-3 py-2 border ${depMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                {depMsg.text}
              </div>
            )}

            <form onSubmit={handleSaveDrawnDependency} className="space-y-3 text-xs">
              <label className="block text-slate-600">
                {ar ? 'طبيعة الترابط' : 'Nature du couplage'}
                <select
                  value={depNature}
                  onChange={(e) => setDepNature(e.target.value as ServiceDependency['nature'])}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900"
                >
                  {(Object.keys(NATURE_DESCRIPTIONS) as Array<ServiceDependency['nature']>).map((nat) => (
                    <option key={nat} value={nat}>
                      {ar ? NATURE_DESCRIPTIONS[nat].ar : NATURE_DESCRIPTIONS[nat].fr}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-slate-600">
                {ar ? `الخدمة المورّدة (${depSourceInfra.code})` : `Service amont (${depSourceInfra.code})`}
                <select
                  value={depUpstreamServiceId}
                  onChange={(e) => setDepUpstreamServiceId(e.target.value)}
                  disabled={depSourceServices.length === 0}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                >
                  {depSourceServices.length === 0 ? (
                    <option value="">{ar ? 'لا توجد خدمة مرتبطة بهذه المنشأة' : 'Aucun service rattaché'}</option>
                  ) : (
                    depSourceServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <label className="block text-slate-600">
                {ar ? `الخدمة التابعة (${depTargetInfra.code})` : `Service aval (${depTargetInfra.code})`}
                <select
                  value={depDownstreamServiceId}
                  onChange={(e) => setDepDownstreamServiceId(e.target.value)}
                  disabled={depTargetServices.length === 0}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs bg-white text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                >
                  {depTargetServices.length === 0 ? (
                    <option value="">{ar ? 'لا توجد خدمة مرتبطة بهذه المنشأة' : 'Aucun service rattaché'}</option>
                  ) : (
                    depTargetServices.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.code} — {s.name}
                      </option>
                    ))
                  )}
                </select>
              </label>

              <div className="grid grid-cols-3 gap-2">
                <label className="text-slate-600">
                  {ar ? 'الشدّة' : 'Intensité'}
                  <input
                    type="number"
                    min={0.05}
                    max={1}
                    step={0.05}
                    value={depIntensity}
                    onChange={(e) => setDepIntensity(Number(e.target.value))}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
                <label className="text-slate-600">
                  {ar ? 'العتبة' : 'Seuil'}
                  <input
                    type="number"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={depThreshold}
                    onChange={(e) => setDepThreshold(Number(e.target.value))}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
                <label className="text-slate-600">
                  {ar ? 'الاستقلالية (س)' : 'Autonomie (h)'}
                  <input
                    type="number"
                    min={0}
                    max={168}
                    step={1}
                    value={depAutonomyHours}
                    onChange={(e) => setDepAutonomyHours(Number(e.target.value))}
                    className="mt-1 w-full border border-slate-200 rounded px-2 py-1 text-xs font-mono-tab"
                  />
                </label>
              </div>

              <label className="block text-slate-600">
                {ar ? 'المبرر التقني' : 'Justification technique'}
                <input
                  type="text"
                  value={depRationale}
                  onChange={(e) => setDepRationale(e.target.value)}
                  placeholder={ar ? 'مثال: خط نقل رئيسي أو ربط SCADA' : 'Ex. ligne HT principale ou liaison SCADA'}
                  className="mt-1 w-full border border-slate-200 rounded px-2.5 py-1.5 text-xs"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={closeDrawDepMode}
                  className="px-3 py-1.5 border border-slate-200 rounded hover:bg-slate-50 text-slate-700"
                >
                  {ar ? 'إلغاء' : 'Annuler'}
                </button>
                <button
                  type="submit"
                  disabled={depBusy || !depUpstreamServiceId || !depDownstreamServiceId || depUpstreamServiceId === depDownstreamServiceId}
                  className="px-3.5 py-1.5 text-white rounded disabled:opacity-50 font-medium"
                  style={{ backgroundColor: NATURE_STYLES[depNature].color }}
                >
                  {depBusy
                    ? ar ? 'جارٍ الحفظ…' : 'Enregistrement…'
                    : ar ? 'حفظ الرابط' : 'Enregistrer le lien'}
                </button>
              </div>
            </form>
          </aside>
        )}

        {/* Right contextual inspector drawer */}
        {!showDraftDrawer && !showDepDrawer && selectedInfra && (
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
                onClick={() => {
                  setSelectedId(null);
                  setConfirmDeleteId(null);
                  setDrawerMsg(null);
                }}
                className="p-1 text-slate-400 hover:text-slate-700 rounded"
                aria-label={ar ? 'إغلاق البطاقة' : 'Fermer la fiche'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {drawerMsg && (
              <div className={`text-xs rounded-md px-3 py-2 border ${drawerMsg.type === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-red-50 border-red-200 text-red-900'}`}>
                {drawerMsg.text}
              </div>
            )}

            {!selectedInfra.redacted && (
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  {confirmDeleteId === selectedInfra.id ? (
                    <>
                      <button
                        type="button"
                        disabled={drawerBusy}
                        onClick={() => handleDeleteSelected(selectedInfra)}
                        className="flex-1 py-1.5 text-xs font-medium bg-red-600 text-white rounded hover:bg-red-700 disabled:opacity-50"
                      >
                        {ar ? 'تأكيد الحذف' : 'Confirmer suppression'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-1.5 text-xs border border-slate-200 rounded hover:bg-slate-50 text-slate-700"
                      >
                        {ar ? 'إلغاء' : 'Annuler'}
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => startEditSelected(selectedInfra)}
                        className="flex-1 flex items-center justify-center gap-1.5 py-1.5 text-xs border border-slate-200 rounded hover:bg-slate-50 text-slate-700 font-medium"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        {ar ? 'تعديل / نقل' : 'Modifier / déplacer'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(selectedInfra.id)}
                        className="flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs border border-red-200 text-red-700 rounded hover:bg-red-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        {ar ? 'حذف' : 'Supprimer'}
                      </button>
                    </>
                  )}
                </div>
                {confirmDeleteId !== selectedInfra.id && (
                  <button
                    type="button"
                    onClick={() => openDrawDepMode(selectedInfra.id)}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 text-xs border border-[#1E40AF]/40 bg-blue-50 text-[#1E40AF] rounded hover:bg-blue-100 font-medium"
                  >
                    <GitBranch className="w-3.5 h-3.5" />
                    {ar ? 'رسم رابط انطلاقًا من هذه المنشأة' : 'Tracer une dépendance depuis ce site'}
                  </button>
                )}
              </div>
            )}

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
