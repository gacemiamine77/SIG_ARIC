import type {
  InfrastructureRecord,
  ServiceDependency,
  ServiceRecord,
  SimulationRunOutput,
} from './types';

export interface ProtectionPriorityItem {
  rank: number;
  infraId: string;
  code: string;
  name: string;
  sectorCode: string;
  wilayaCode: string;
  criticalityPct: number;
  resiliencePct: number;
  riskIndex: number;
  cascadeCount: number;
  cascadePop: number;
  totalPop: number;
  isSpof: boolean;
  priorityClass: 1 | 2 | 3 | 4;
}

export interface WeightSensitivityItem {
  baseRank: number;
  code: string;
  name: string;
  sectorCode: string;
  riskIndex: number;
  meanRank: number;
  rankP05: number;
  rankP95: number;
  pctTopN: number;
  pctSamePriority: number;
  stability: 'STABLE' | 'MODERATE' | 'SENSITIVE';
}

export interface WeightSensitivityResult {
  iterations: number;
  amplitude: number;
  topN: number;
  spearmanMean: number;
  spearmanMin: number;
  items: WeightSensitivityItem[];
}

export interface HazardClusterItem {
  infraId: string;
  code: string;
  name: string;
  sectorCode: string;
  wilayaCode: string;
  riskScore: number;
  cascadeCount: number;
  popAtRisk: number;
  clusterId: number;
  clusterSectorCount: number;
  isMultiSectorNode: boolean;
}

export interface CommuneReadinessItem {
  commune: string;
  wilayaCode: string;
  totalAssets: number;
  coveredAssets: number;
  coveragePct: number;
}

export interface RescueReadinessResult {
  thresholdMin: number;
  speedKmh: number;
  detourFactor: number;
  totalAssets: number;
  coveredAssets: number;
  rescuerCount: number;
  globalCoveragePct: number;
  proposedLonLat: [number, number] | null;
  proposedNewCoveredCount: number;
  projectedCoveragePct: number;
  byCommune: CommuneReadinessItem[];
}

export interface LinkQualityReport {
  totalLinks: number;
  selfLoops: number;
  duplicatePairs: number;
  unknownSubstitutability: number;
  cycleServiceCodes: string[];
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function isCriticalLink(dep: ServiceDependency, prudence: boolean): boolean {
  return dep.substitutability <= 0.15 || (prudence && dep.substitutability < 0.5);
}

function buildOutAdj(deps: ServiceDependency[]): Map<string, ServiceDependency[]> {
  const map = new Map<string, ServiceDependency[]>();
  for (const d of deps) {
    const list = map.get(d.upstreamServiceId);
    if (list) list.push(d);
    else map.set(d.upstreamServiceId, [d]);
  }
  return map;
}

function cascadeFromService(
  startSvcId: string,
  adj: Map<string, ServiceDependency[]>,
  prudence: boolean,
): Set<string> {
  const visited = new Set<string>();
  const queue: string[] = [startSvcId];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const outs = adj.get(cur);
    if (!outs) continue;
    for (const d of outs) {
      if (!isCriticalLink(d, prudence)) continue;
      if (d.downstreamServiceId === startSvcId) continue;
      if (!visited.has(d.downstreamServiceId)) {
        visited.add(d.downstreamServiceId);
        queue.push(d.downstreamServiceId);
      }
    }
  }
  return visited;
}

function maxAutonomyForInfra(inf: InfrastructureRecord, ownSvcs: ServiceRecord[]): number {
  const svcAuto = ownSvcs.reduce((m, s) => Math.max(m, s.autonomyHours ?? 0), 0);
  const compAuto = inf.components.reduce((m, c) => Math.max(m, c.autonomyHours ?? 0), 0);
  return Math.max(svcAuto, compAuto);
}

function computeResiliencePct(inf: InfrastructureRecord, ownSvcs: ServiceRecord[]): number {
  const perf = clamp(inf.performanceRatio, 0, 1);
  const autoScore = clamp(maxAutonomyForInfra(inf, ownSvcs) / 24, 0, 1);
  const stateBonus =
    inf.currentState === 'OPERATIONAL'
      ? 0.2
      : inf.currentState === 'STANDBY'
        ? 0.15
        : inf.currentState === 'DEGRADED'
          ? 0.05
          : 0;
  const vulnInv = 1 - clamp(inf.assessment?.vulnerability ?? 0.35, 0, 1);
  return Math.round(clamp(perf * 0.35 + autoScore * 0.25 + vulnInv * 0.25 + stateBonus, 0, 1) * 1000) / 10;
}

function computeCriticalityPct(inf: InfrastructureRecord, cascadeCount: number): number {
  const baseCrit = clamp(inf.assessment?.criticality ?? 0.5, 0, 1);
  const exposure = clamp(inf.assessment?.exposure ?? 0.3, 0, 1);
  const cascBoost = Math.min(0.25, cascadeCount * 0.05);
  return Math.round(clamp(baseCrit * 0.78 + cascBoost + exposure * 0.08, 0, 1) * 1000) / 10;
}

function classifyPriority(critPct: number, resiPct: number): 1 | 2 | 3 | 4 {
  const high = critPct >= 50;
  const low = resiPct < 50;
  if (high && low) return 1;
  if (high) return 2;
  if (low) return 3;
  return 4;
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computeProtectionPriorities(
  infras: InfrastructureRecord[],
  services: ServiceRecord[],
  deps: ServiceDependency[],
  sortMode: 'RISK' | 'POP' | 'CASCADE' = 'RISK',
  prudence = true,
): ProtectionPriorityItem[] {
  const adj = buildOutAdj(deps);
  const svcByInfra = new Map<string, ServiceRecord[]>();
  const svcById = new Map<string, ServiceRecord>();
  for (const s of services) {
    svcById.set(s.id, s);
    const list = svcByInfra.get(s.infrastructureId);
    if (list) list.push(s);
    else svcByInfra.set(s.infrastructureId, [s]);
  }

  const items: ProtectionPriorityItem[] = infras.map((inf) => {
    const ownSvcs = svcByInfra.get(inf.id) ?? [];
    const ownSet = new Set(ownSvcs.map((s) => s.id));
    const ownPop = ownSvcs.reduce((sum, s) => sum + (s.servedPopulation || 0), 0);

    const fallenSvcs = new Set<string>();
    for (const s of ownSvcs) {
      for (const f of cascadeFromService(s.id, adj, prudence)) {
        if (!ownSet.has(f)) fallenSvcs.add(f);
      }
    }

    const fallenInfras = new Set<string>();
    let cascadePop = 0;
    for (const fId of fallenSvcs) {
      const fs = svcById.get(fId);
      if (fs) {
        cascadePop += fs.servedPopulation || 0;
        if (fs.infrastructureId !== inf.id) fallenInfras.add(fs.infrastructureId);
      }
    }

    const criticalityPct = computeCriticalityPct(inf, fallenInfras.size);
    const resiliencePct = computeResiliencePct(inf, ownSvcs);
    const riskIndex = Math.round(((criticalityPct * (100 - resiliencePct)) / 100) * 10) / 10;

    return {
      rank: 0,
      infraId: inf.id,
      code: inf.code,
      name: inf.name,
      sectorCode: inf.sectorCode,
      wilayaCode: inf.wilayaCode,
      criticalityPct,
      resiliencePct,
      riskIndex,
      cascadeCount: fallenInfras.size,
      cascadePop,
      totalPop: ownPop + cascadePop,
      isSpof: fallenInfras.size > 0,
      priorityClass: classifyPriority(criticalityPct, resiliencePct),
    };
  });

  items.sort((a, b) => {
    if (sortMode === 'POP') return b.totalPop - a.totalPop || b.cascadeCount - a.cascadeCount;
    if (sortMode === 'CASCADE') return b.cascadeCount - a.cascadeCount || b.cascadePop - a.cascadePop;
    return b.riskIndex - a.riskIndex || b.cascadePop - a.cascadePop;
  });

  return items.map((it, idx) => ({ ...it, rank: idx + 1 }));
}

// Deterministic mulberry32 PRNG for reproducible Monte Carlo sensitivity
function createSeededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function spearmanRho(r1: number[], r2: number[]): number {
  const n = r1.length;
  if (n < 3) return 1;
  let d2 = 0;
  for (let i = 0; i < n; i++) {
    const diff = r1[i] - r2[i];
    d2 += diff * diff;
  }
  return 1 - (6 * d2) / (n * (n * n - 1));
}

function quantile(vals: number[], q: number): number {
  if (vals.length === 0) return 0;
  const sorted = [...vals].sort((a, b) => a - b);
  const pos = q * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, sorted.length - 1);
  return Math.round((sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo)) * 10) / 10;
}

export function runWeightSensitivity(
  infras: InfrastructureRecord[],
  services: ServiceRecord[],
  deps: ServiceDependency[],
  iterations = 300,
  amplitude = 0.2,
  topN = 10,
  seed = 42,
): WeightSensitivityResult {
  const n = infras.length;
  const clampedIter = clamp(Math.round(iterations), 50, 1500);
  const amp = clamp(amplitude, 0.05, 0.5);
  if (n === 0) {
    return { iterations: clampedIter, amplitude: amp, topN, spearmanMean: 1, spearmanMin: 1, items: [] };
  }

  const adj = buildOutAdj(deps);
  const svcByInfra = new Map<string, ServiceRecord[]>();
  for (const s of services) {
    const list = svcByInfra.get(s.infrastructureId);
    if (list) list.push(s);
    else svcByInfra.set(s.infrastructureId, [s]);
  }

  const rVecs: number[][] = [];
  const cVecs: number[][] = [];
  for (const inf of infras) {
    const ownSvcs = svcByInfra.get(inf.id) ?? [];
    const fallen = new Set<string>();
    for (const s of ownSvcs) {
      for (const f of cascadeFromService(s.id, adj, true)) fallen.add(f);
    }
    const stateScore =
      inf.currentState === 'OPERATIONAL' ? 1 : inf.currentState === 'STANDBY' ? 0.75 : inf.currentState === 'DEGRADED' ? 0.45 : 0.15;
    rVecs.push([
      clamp(inf.performanceRatio, 0, 1),
      clamp(maxAutonomyForInfra(inf, ownSvcs) / 24, 0, 1),
      1 - clamp(inf.assessment?.vulnerability ?? 0.35, 0, 1),
      stateScore,
    ]);
    cVecs.push([
      clamp(inf.assessment?.criticality ?? 0.5, 0, 1),
      clamp(inf.assessment?.exposure ?? 0.3, 0, 1),
      Math.min(1, fallen.size / 5),
    ]);
  }

  const evalAll = (wr: number[], wc: number[]) => {
    const sumR = wr.reduce((a, b) => a + b, 0);
    const sumC = wc.reduce((a, b) => a + b, 0);
    const indices = new Array<number>(n);
    const prios = new Array<number>(n);
    for (let i = 0; i < n; i++) {
      const r = (100 * rVecs[i].reduce((s, v, k) => s + v * wr[k], 0)) / sumR;
      const c = (100 * cVecs[i].reduce((s, v, k) => s + v * wc[k], 0)) / sumC;
      indices[i] = (c * (100 - r)) / 100;
      prios[i] = classifyPriority(c, r);
    }
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => indices[b] - indices[a]);
    const ranks = new Array<number>(n);
    order.forEach((idx, k) => {
      ranks[idx] = k + 1;
    });
    return { indices, ranks, prios };
  };

  const base = evalAll([1, 1, 1, 1], [1, 1, 1]);
  const allRanks: number[][] = Array.from({ length: n }, () => []);
  const topHits = new Array<number>(n).fill(0);
  const samePrio = new Array<number>(n).fill(0);
  const rhos: number[] = [];
  const rand = createSeededRandom(seed);

  for (let it = 0; it < clampedIter; it++) {
    const wr = [0, 1, 2, 3].map(() => 1 - amp + rand() * 2 * amp);
    const wc = [0, 1, 2].map(() => 1 - amp + rand() * 2 * amp);
    const sim = evalAll(wr, wc);
    for (let i = 0; i < n; i++) {
      allRanks[i].push(sim.ranks[i]);
      if (sim.ranks[i] <= topN) topHits[i]++;
      if (sim.prios[i] === base.prios[i]) samePrio[i]++;
    }
    rhos.push(spearmanRho(base.ranks, sim.ranks));
  }

  const items: WeightSensitivityItem[] = infras
    .map((inf, i) => {
      const p05 = quantile(allRanks[i], 0.05);
      const p95 = quantile(allRanks[i], 0.95);
      const width = p95 - p05;
      const stability: WeightSensitivityItem['stability'] =
        width <= Math.max(2, 0.1 * n) ? 'STABLE' : width <= Math.max(5, 0.3 * n) ? 'MODERATE' : 'SENSITIVE';
      return {
        baseRank: base.ranks[i],
        code: inf.code,
        name: inf.name,
        sectorCode: inf.sectorCode,
        riskIndex: Math.round(base.indices[i] * 10) / 10,
        meanRank: Math.round((allRanks[i].reduce((a, b) => a + b, 0) / clampedIter) * 10) / 10,
        rankP05: p05,
        rankP95: p95,
        pctTopN: Math.round((1000 * topHits[i]) / clampedIter) / 10,
        pctSamePriority: Math.round((1000 * samePrio[i]) / clampedIter) / 10,
        stability,
      };
    })
    .sort((a, b) => a.baseRank - b.baseRank);

  return {
    iterations: clampedIter,
    amplitude: amp,
    topN,
    spearmanMean: Math.round((rhos.reduce((a, b) => a + b, 0) / rhos.length) * 1000) / 1000,
    spearmanMin: Math.round(Math.min(...rhos) * 1000) / 1000,
    items,
  };
}

export function computeHazardClusters(
  infras: InfrastructureRecord[],
  services: ServiceRecord[],
  deps: ServiceDependency[],
  minRisk = 0.45,
  radiusMeters = 500,
  prudence = true,
): HazardClusterItem[] {
  const exposed = infras.filter(
    (i) =>
      Array.isArray(i.lonLat) &&
      i.lonLat.length === 2 &&
      Math.max(i.assessment?.exposure ?? 0, i.assessment?.risk ?? 0) >= minRisk,
  );
  if (exposed.length === 0) return [];

  const parent = new Map<string, string>(exposed.map((i) => [i.id, i.id]));
  const find = (id: string): string => {
    let cur = id;
    while (parent.get(cur) !== cur) {
      const p = parent.get(cur)!;
      parent.set(cur, parent.get(p)!);
      cur = p;
    }
    return cur;
  };

  for (let i = 0; i < exposed.length; i++) {
    for (let j = i + 1; j < exposed.length; j++) {
      const [lon1, lat1] = exposed[i].lonLat;
      const [lon2, lat2] = exposed[j].lonLat;
      if (haversineMeters(lat1, lon1, lat2, lon2) <= radiusMeters) {
        const ra = find(exposed[i].id);
        const rb = find(exposed[j].id);
        if (ra !== rb) parent.set(ra, rb);
      }
    }
  }

  const rootToCluster = new Map<string, number>();
  const clusterSectors = new Map<number, Set<string>>();
  const infraCluster = new Map<string, number>();
  for (const inf of exposed) {
    const r = find(inf.id);
    let cid = rootToCluster.get(r);
    if (!cid) {
      cid = rootToCluster.size + 1;
      rootToCluster.set(r, cid);
      clusterSectors.set(cid, new Set());
    }
    infraCluster.set(inf.id, cid);
    clusterSectors.get(cid)!.add(inf.sectorCode);
  }

  const prioByInfra = new Map(
    computeProtectionPriorities(infras, services, deps, 'RISK', prudence).map((p) => [p.infraId, p]),
  );

  return exposed
    .map((inf) => {
      const cid = infraCluster.get(inf.id)!;
      const sc = clusterSectors.get(cid)!.size;
      const pr = prioByInfra.get(inf.id);
      return {
        infraId: inf.id,
        code: inf.code,
        name: inf.name,
        sectorCode: inf.sectorCode,
        wilayaCode: inf.wilayaCode,
        riskScore: Math.round(Math.max(inf.assessment?.exposure ?? 0, inf.assessment?.risk ?? 0) * 1000) / 10,
        cascadeCount: pr?.cascadeCount ?? 0,
        popAtRisk: pr?.totalPop ?? 0,
        clusterId: cid,
        clusterSectorCount: sc,
        isMultiSectorNode: sc >= 2,
      };
    })
    .sort(
      (a, b) =>
        Number(b.isMultiSectorNode) - Number(a.isMultiSectorNode) ||
        b.clusterSectorCount - a.clusterSectorCount ||
        b.popAtRisk - a.popAtRisk,
    );
}

export function computeRescueReadiness(
  infras: InfrastructureRecord[],
  thresholdMin = 15,
  speedKmh = 40,
  detourFactor = 1.3,
  gridN = 28,
): RescueReadinessResult {
  const targets = infras.filter((i) => Array.isArray(i.lonLat) && i.lonLat.length === 2);
  const rescuers = targets.filter(
    (i) =>
      i.sectorCode === 'PRC' ||
      /protection|secours|حماية/i.test(i.name),
  );

  if (targets.length === 0) {
    return {
      thresholdMin,
      speedKmh,
      detourFactor,
      totalAssets: 0,
      coveredAssets: 0,
      rescuerCount: 0,
      globalCoveragePct: 0,
      proposedLonLat: null,
      proposedNewCoveredCount: 0,
      projectedCoveragePct: 0,
      byCommune: [],
    };
  }

  const accessMin = (lat1: number, lon1: number, lat2: number, lon2: number) =>
    ((haversineMeters(lat1, lon1, lat2, lon2) * detourFactor) / 1000 / Math.max(5, speedKmh)) * 60;

  const uncovered: InfrastructureRecord[] = [];
  const byCom = new Map<string, { wilayaCode: string; total: number; covered: number }>();
  let coveredAssets = 0;

  for (const inf of targets) {
    const [lon, lat] = inf.lonLat;
    const best =
      rescuers.length === 0
        ? Infinity
        : Math.min(...rescuers.map((r) => accessMin(lat, lon, r.lonLat[1], r.lonLat[0])));
    const ok = best <= thresholdMin;
    if (ok) coveredAssets++;
    else uncovered.push(inf);

    const key = inf.communeName?.trim() || `W${inf.wilayaCode}`;
    const cur = byCom.get(key) ?? { wilayaCode: inf.wilayaCode, total: 0, covered: 0 };
    cur.total++;
    if (ok) cur.covered++;
    byCom.set(key, cur);
  }

  let proposedLonLat: [number, number] | null = null;
  let bestGain = 0;
  let proposedNewCoveredCount = 0;
  if (uncovered.length > 0) {
    const lons = targets.map((t) => t.lonLat[0]);
    const lats = targets.map((t) => t.lonLat[1]);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const steps = clamp(gridN, 12, 40);
    const dLon = Math.max(0.001, (maxLon - minLon) / steps);
    const dLat = Math.max(0.001, (maxLat - minLat) / steps);

    for (let ix = 0; ix <= steps; ix++) {
      const cLon = minLon + ix * dLon;
      for (let iy = 0; iy <= steps; iy++) {
        const cLat = minLat + iy * dLat;
        let gain = 0;
        let count = 0;
        for (const u of uncovered) {
          if (accessMin(u.lonLat[1], u.lonLat[0], cLat, cLon) <= thresholdMin) {
            gain += 1 + (u.assessment?.criticality ?? 0.5);
            count++;
          }
        }
        if (count > 0 && gain > bestGain) {
          bestGain = gain;
          proposedNewCoveredCount = count;
          proposedLonLat = [Number(cLon.toFixed(5)), Number(cLat.toFixed(5))];
        }
      }
    }
  }

  const byCommune: CommuneReadinessItem[] = [...byCom.entries()]
    .map(([commune, v]) => ({
      commune,
      wilayaCode: v.wilayaCode,
      totalAssets: v.total,
      coveredAssets: v.covered,
      coveragePct: Math.round((1000 * v.covered) / v.total) / 10,
    }))
    .sort((a, b) => a.coveragePct - b.coveragePct);

  return {
    thresholdMin,
    speedKmh,
    detourFactor,
    totalAssets: targets.length,
    coveredAssets,
    rescuerCount: rescuers.length,
    globalCoveragePct: Math.round((1000 * coveredAssets) / targets.length) / 10,
    proposedLonLat,
    proposedNewCoveredCount,
    projectedCoveragePct: Math.round((1000 * (coveredAssets + proposedNewCoveredCount)) / targets.length) / 10,
    byCommune,
  };
}

export function auditLinkQuality(services: ServiceRecord[], deps: ServiceDependency[]): LinkQualityReport {
  const seen = new Set<string>();
  let selfLoops = 0;
  let duplicatePairs = 0;
  let unknownSubstitutability = 0;
  for (const d of deps) {
    if (d.upstreamServiceId === d.downstreamServiceId) selfLoops++;
    const key = `${d.upstreamServiceId}->${d.downstreamServiceId}`;
    if (seen.has(key)) duplicatePairs++;
    else seen.add(key);
    if (d.substitutability <= 0) unknownSubstitutability++;
  }

  // Tarjan SCC cycle detection
  const adj = buildOutAdj(deps);
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const inCycle = new Set<string>();

  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    for (const d of adj.get(v) ?? []) {
      const w = d.downstreamServiceId;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: string[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
        if (w === v) break;
      }
      if (comp.length > 1) {
        for (const id of comp) inCycle.add(id);
      }
    }
  };

  for (const s of services) {
    if (!indices.has(s.id)) strongConnect(s.id);
  }

  const cycleServiceCodes = services
    .filter((s) => inCycle.has(s.id))
    .map((s) => s.code)
    .slice(0, 12);

  return {
    totalLinks: deps.length,
    selfLoops,
    duplicatePairs,
    unknownSubstitutability,
    cycleServiceCodes,
  };
}

export function buildCascadeNarrative(run: SimulationRunOutput | null, isArabic: boolean): string[] {
  if (!run) return [];
  const lines: string[] = [];
  const sorted = [...run.cascadingEffects].sort(
    (a, b) => a.elapsedMin - b.elapsedMin || a.stepIndex - b.stepIndex,
  );

  for (const st of sorted) {
    const h = (st.elapsedMin / 60).toFixed(1);
    const before = Math.round(st.performanceBefore * 100);
    const after = Math.round(st.performanceAfter * 100);
    if (isArabic) {
      lines.push(
        st.bufferDepleted
          ? `الساعة ${h}: تعطّل ${st.downstreamServiceCode} (${before}% ← ${after}%) نتيجة اعتماده على ${st.upstreamServiceCode} دون بديل كافٍ.`
          : `الساعة ${h}: تأثّر جزئي لـ ${st.downstreamServiceCode} (${before}% ← ${after}%) من ${st.upstreamServiceCode} (مخزون الأمان ممتص جزئياً).`,
      );
    } else {
      lines.push(
        st.bufferDepleted
          ? `T+${h} h : chute de ${st.downstreamServiceCode} (${before}% → ${after}%) — dépendance critique sur ${st.upstreamServiceCode} (tampon épuisé).`
          : `T+${h} h : dégradation amortie de ${st.downstreamServiceCode} (${before}% → ${after}%) via ${st.upstreamServiceCode} (secours/tampon actif).`,
      );
    }
  }

  const recovered = run.affectedServices
    .filter((a) => a.recoveryMin !== null)
    .sort((a, b) => (a.recoveryMin ?? 0) - (b.recoveryMin ?? 0));
  for (const af of recovered) {
    const rh = ((af.recoveryMin ?? 0) / 60).toFixed(1);
    lines.push(
      isArabic
        ? `الساعة ${rh}: عودة ${af.serviceCode} إلى الخدمة المستقرة.`
        : `T+${rh} h : retour à la normale estimé de ${af.serviceCode}.`,
    );
  }

  return lines;
}
