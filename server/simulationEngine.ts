import crypto from 'crypto';
import type {
  AffectedServiceResult,
  AlternativeService,
  CascadingEffectStep,
  ConsequenceCertainty,
  CouplingMatrixData,
  CriticalBreachFlag,
  CrisisInterventionInput,
  InterventionEffectSummary,
  NetworkNodeMetric,
  ResilienceDimensions,
  ResilienceWeights,
  ServiceDependency,
  ServiceRecord,
  SimulationEventInput,
  SimulationRequest,
  SimulationRunOutput,
  TimeProfilePoint,
} from '../src/shared/types';
import { INTERVENTION_AGENCIES, resolveInterventionParams } from '../src/shared/interventions';
import { DEFAULT_RESILIENCE_WEIGHTS, SECTORS } from './pilotData';

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function applyTransfer(
  upstreamQ: number,
  threshold: number,
  fnType: ServiceDependency['transferFunction'],
): number {
  if (upstreamQ >= threshold) return 0;
  const deficit = (threshold - upstreamQ) / Math.max(threshold, 0.001);
  switch (fnType) {
    case 'STEP_THRESHOLD':
      return upstreamQ < threshold * 0.5 ? 1 : Math.min(1, deficit * 1.25);
    case 'CONCAVE_BUFFER':
      return Math.pow(clamp01(deficit), 0.72);
    case 'CONVEX_CRITICAL':
      return Math.pow(clamp01(deficit), 1.45);
    case 'LINEAR':
    default:
      return clamp01(deficit);
  }
}

function confidenceToCertainty(confidence: ServiceDependency['confidence']): ConsequenceCertainty {
  if (confidence === 'VERIFIED_FIELD') return 'CERTAIN';
  if (confidence === 'EXPERT_NORMATIVE') return 'ESTIMATED';
  return 'HYPOTHETICAL';
}

function computeComposite(dims: ResilienceDimensions, weights: ResilienceWeights): number {
  const entries = Object.keys(weights) as Array<keyof ResilienceWeights>;
  const weightSum = entries.reduce((acc, k) => acc + Math.max(0, weights[k]), 0);
  if (weightSum <= 0) return 0;
  const total = entries.reduce((acc, k) => acc + dims[k] * Math.max(0, weights[k]), 0);
  return round3(clamp01(total / weightSum));
}

function computeSensitivityRange(dims: ResilienceDimensions, weights: ResilienceWeights): number {
  const keys = Object.keys(weights) as Array<keyof ResilienceWeights>;
  const base = computeComposite(dims, weights);
  let maxDelta = 0;
  for (const k of keys) {
    const up = { ...weights, [k]: weights[k] * 1.2 };
    const down = { ...weights, [k]: weights[k] * 0.8 };
    maxDelta = Math.max(maxDelta, Math.abs(computeComposite(dims, up) - base), Math.abs(computeComposite(dims, down) - base));
  }
  return round3(maxDelta);
}

export function detectCycles(services: ServiceRecord[], deps: ServiceDependency[]): Set<string> {
  const adj = new Map<string, string[]>();
  for (const s of services) adj.set(s.id, []);
  for (const d of deps) {
    adj.get(d.upstreamServiceId)?.push(d.downstreamServiceId);
  }

  const visited = new Set<string>();
  const stack = new Set<string>();
  const inCycle = new Set<string>();
  const path: string[] = [];

  function dfs(u: string) {
    visited.add(u);
    stack.add(u);
    path.push(u);
    for (const v of adj.get(u) ?? []) {
      if (!visited.has(v)) {
        dfs(v);
      } else if (stack.has(v)) {
        const idx = path.indexOf(v);
        if (idx >= 0) {
          for (let i = idx; i < path.length; i++) inCycle.add(path[i]);
        }
      }
    }
    path.pop();
    stack.delete(u);
  }

  for (const s of services) {
    if (!visited.has(s.id)) dfs(s.id);
  }
  return inCycle;
}

export function computeNetworkMetrics(
  services: ServiceRecord[],
  deps: ServiceDependency[],
): { metrics: NetworkNodeMetric[]; matrix: CouplingMatrixData; cycleServiceIds: string[] } {
  const serviceMap = new Map(services.map((s) => [s.id, s]));
  const inCycleSet = detectCycles(services, deps);

  const metrics: NetworkNodeMetric[] = services.map((s) => {
    const incoming = deps.filter((d) => d.downstreamServiceId === s.id);
    const outgoing = deps.filter((d) => d.upstreamServiceId === s.id);
    const weightedOut = outgoing.reduce((acc, d) => acc + d.intensity, 0);
    const centrality = outgoing.length > 0 ? weightedOut / Math.max(1, services.length - 1) : 0;
    return {
      serviceId: s.id,
      serviceCode: s.code,
      serviceName: s.name,
      sectorCode: s.sectorCode,
      wilayaCode: s.wilayaCode,
      inDegree: incoming.length,
      outDegree: outgoing.length,
      weightedOutInfluence: round3(weightedOut),
      centralityIndex: round3(clamp01(centrality * 2.5)),
      inCycle: inCycleSet.has(s.id),
    };
  });

  const sectorCodes = SECTORS.map((s) => s.code);
  const idxMap = new Map(sectorCodes.map((c, i) => [c, i]));
  const values = sectorCodes.map(() => sectorCodes.map(() => 0));
  const counts = sectorCodes.map(() => sectorCodes.map(() => 0));

  for (const d of deps) {
    const u = serviceMap.get(d.upstreamServiceId);
    const v = serviceMap.get(d.downstreamServiceId);
    if (!u || !v) continue;
    const i = idxMap.get(u.sectorCode);
    const j = idxMap.get(v.sectorCode);
    if (i === undefined || j === undefined) continue;
    values[i][j] = round3(Math.min(1, values[i][j] + d.intensity * 0.5));
    counts[i][j] += 1;
  }

  return {
    metrics: metrics.sort((a, b) => b.weightedOutInfluence - a.weightedOutInfluence),
    matrix: { sectors: sectorCodes, values, counts },
    cycleServiceIds: Array.from(inCycleSet),
  };
}

export function runDeterministicSimulation(
  req: SimulationRequest,
  services: ServiceRecord[],
  deps: ServiceDependency[],
  alternatives: AlternativeService[],
  dataVersionTag: string,
): SimulationRunOutput {
  const stepMin = Math.max(15, Math.min(120, Math.round(req.timeStepMin || 30)));
  const horizonHours = Math.max(6, Math.min(168, req.horizonHours || 48));
  const totalMinutes = horizonHours * 60;
  const totalSteps = Math.floor(totalMinutes / stepMin);

  const backupMult = req.reinforcedBackupMultiplier ?? 1;
  const subBoost = req.reinforcedSubstitutionBoost ?? 0;
  const weights: ResilienceWeights = req.weights ?? DEFAULT_RESILIENCE_WEIGHTS;

  const serviceMap = new Map(services.map((s) => [s.id, s]));
  const incomingDeps = new Map<string, ServiceDependency[]>();
  const altsByPrimary = new Map<string, AlternativeService[]>();

  for (const s of services) {
    incomingDeps.set(s.id, []);
    altsByPrimary.set(s.id, []);
  }
  for (const d of deps) {
    incomingDeps.get(d.downstreamServiceId)?.push(d);
  }
  for (const a of alternatives) {
    altsByPrimary.get(a.primaryServiceId)?.push(a);
  }

  // Active crisis interventions (DGPC, Gendarmerie, ADE, Sonelgaz, Police, SAMU, ANP)
  const rawInterventions: CrisisInterventionInput[] = req.interventions ?? [];
  const activeInterventions = rawInterventions.filter(
    (iv) => iv.status === 'DEPLOYED' || iv.status === 'EN_ROUTE' || iv.status === 'COMPLETED',
  );
  const deployedCount = activeInterventions.filter((iv) => iv.status === 'DEPLOYED' || iv.status === 'COMPLETED').length;

  // Build effective events (auto-append 2nd military strike if toggled)
  const effectiveEvents: SimulationEventInput[] = [...req.events];
  if (req.secondStrikeEnabled && !effectiveEvents.some((e) => e.isSecondStrike || e.perturbationType === 'SECOND_STRIKE')) {
    const baseTargets = [...new Set(req.events.map((e) => e.targetServiceId))].slice(0, 2);
    const offsetMin = Math.max(60, Math.round((req.secondStrikeOffsetHours ?? 14) * 60));
    const deg2 = clamp01(req.secondStrikeDegradation ?? 0.9);
    for (const targetServiceId of baseTargets) {
      effectiveEvents.push({
        targetServiceId,
        perturbationType: 'SECOND_STRIKE',
        startOffsetMin: offsetMin,
        durationMin: 480,
        degradationRatio: deg2,
        restorationDelayMin: 360,
        isSecondStrike: true,
      });
    }
  }

  // Helper: a unit enters action once elapsedMin reaches its configured arrivalMin (COMPLETED is active from t=0)
  const isInterventionActiveAt = (iv: CrisisInterventionInput, elapsedMin: number): boolean => {
    if (iv.status === 'STANDBY') return false;
    if (iv.status === 'COMPLETED') return true;
    return elapsedMin >= Math.max(0, iv.arrivalMin || 0);
  };

  // Compute time-dependent boosts for a service using each unit's custom parameters
  const computeBoostsAt = (s: ServiceRecord, elapsedMin: number) => {
    const arrived = activeInterventions.filter((iv) => isInterventionActiveAt(iv, elapsedMin));
    const direct = arrived.filter(
      (iv) => iv.targetInfraId === s.infrastructureId || iv.targetServiceId === s.id,
    );
    const sectorSupport = arrived.filter(
      (iv) =>
        !direct.includes(iv) &&
        INTERVENTION_AGENCIES[iv.agency].preferredSectors.includes(s.sectorCode),
    );
    const anyAnpActive = arrived.some(
      (iv) => iv.agency === 'ANP' && iv.protectsAgainstSecondStrike !== false,
    );

    let speedup = 0;
    let sabMit = 0;
    let strike2Mit = 0;

    for (const iv of direct) {
      const p = resolveInterventionParams(iv);
      speedup += p.restorationSpeedup;
      sabMit += p.sabotageMitigation;
      if (iv.agency === 'ANP' && iv.protectsAgainstSecondStrike !== false) {
        strike2Mit = Math.max(strike2Mit, p.secondStrikeMitigation);
      } else {
        strike2Mit += p.secondStrikeMitigation * 0.5;
      }
    }
    for (const iv of sectorSupport) {
      const p = resolveInterventionParams(iv);
      speedup += p.restorationSpeedup * 0.25;
      if (iv.agency === 'ANP' && iv.protectsAgainstSecondStrike !== false) {
        strike2Mit = Math.max(strike2Mit, Math.min(0.45, p.secondStrikeMitigation * 0.45));
      }
    }
    if (anyAnpActive && strike2Mit < 0.35) {
      strike2Mit = Math.max(strike2Mit, 0.35);
    }

    return {
      speedup: Math.min(0.7, speedup),
      sabMit: Math.min(0.65, sabMit),
      strike2Mit: Math.min(0.85, strike2Mit),
      anyAnpActive,
    };
  };

  // Summary trackers across full horizon
  let totalAutoBonusHours = 0;
  let maxSpeedupPct = 0;
  let sabotageMitigated = false;
  let secondStrikeDetected = effectiveEvents.some((e) => e.isSecondStrike || e.perturbationType === 'SECOND_STRIKE');
  let secondStrikeMitigatedByAnp = false;
  let maxArrivedWithinHorizon = 0;

  // Remaining autonomy buffer (minutes) per dependency edge — base reserve only; unit bonuses inject at arrivalMin
  const edgeBuffers = new Map<string, number>();
  for (const d of deps) {
    edgeBuffers.set(d.id, req.enableBackups ? d.autonomyHours * 60 * backupMult : 0);
  }
  const injectedBufferUnits = new Set<string>();
  const serviceAddedBonusHours = new Map<string, number>();

  // Precompute max speedup & bonus summary across units arriving within horizon
  const horizonMin = totalSteps * stepMin;
  const delayedUnits = activeInterventions.filter((iv) => iv.status !== 'COMPLETED' && (iv.arrivalMin || 0) > 0);
  const earliestArrivalMin = activeInterventions.length
    ? Math.min(...activeInterventions.map((iv) => (iv.status === 'COMPLETED' ? 0 : Math.max(0, iv.arrivalMin || 0))))
    : 0;
  for (const s of services) {
    const endBoost = computeBoostsAt(s, horizonMin);
    maxSpeedupPct = Math.max(maxSpeedupPct, Math.round(endBoost.speedup * 100));
  }

  // History of Q(t) per service to support temporal lags
  const qHistory: Array<Record<string, number>> = [];
  const depthMap = new Map<string, number>();
  const firstImpactMin = new Map<string, number | null>();
  const recoveryMin = new Map<string, number | null>();
  const minQ = new Map<string, number>();
  const timeBelowVital = new Map<string, number>();
  const backupActivated = new Map<string, boolean>();
  const altUsed = new Map<string, boolean>();
  const impactCertainty = new Map<string, ConsequenceCertainty>();

  for (const s of services) {
    minQ.set(s.id, 1);
    timeBelowVital.set(s.id, 0);
    firstImpactMin.set(s.id, null);
    recoveryMin.set(s.id, null);
    backupActivated.set(s.id, false);
    altUsed.set(s.id, false);
    impactCertainty.set(s.id, 'CERTAIN');
    depthMap.set(s.id, 0);
  }

  const cascadingEffects: CascadingEffectStep[] = [];
  const loggedEdgeEvent = new Set<string>();
  const timeProfile: TimeProfilePoint[] = [];

  for (let step = 0; step <= totalSteps; step++) {
    const elapsedMin = step * stepMin;
    const currentQ: Record<string, number> = {};

    // 0. Inject autonomy bonuses of units newly arrived at this timestep
    const arrivedNow = activeInterventions.filter((iv) => isInterventionActiveAt(iv, elapsedMin));
    if (arrivedNow.length > maxArrivedWithinHorizon) maxArrivedWithinHorizon = arrivedNow.length;
    for (const iv of arrivedNow) {
      const p = resolveInterventionParams(iv);
      if (p.autonomyBonusHours <= 0) continue;
      for (const s of services) {
        const isDirect = iv.targetInfraId === s.infrastructureId || iv.targetServiceId === s.id;
        const isSector =
          !isDirect && INTERVENTION_AGENCIES[iv.agency].preferredSectors.includes(s.sectorCode);
        if (!isDirect && !isSector) continue;
        const key = `${iv.id}:${s.id}`;
        if (injectedBufferUnits.has(key)) continue;
        injectedBufferUnits.add(key);
        const addedH = p.autonomyBonusHours * (isDirect ? 1 : 0.35);
        const addedMin = addedH * 60;
        const nextTotalH = (serviceAddedBonusHours.get(s.id) ?? 0) + addedH;
        serviceAddedBonusHours.set(s.id, nextTotalH);
        totalAutoBonusHours = Math.max(totalAutoBonusHours, Math.round(nextTotalH * 10) / 10);
        for (const d of incomingDeps.get(s.id) ?? []) {
          edgeBuffers.set(d.id, (edgeBuffers.get(d.id) ?? 0) + addedMin);
        }
      }
    }

    // 1. Direct event capacity K_i(t)
    const directCap: Record<string, number> = {};
    for (const s of services) {
      const boost = computeBoostsAt(s, elapsedMin);
      let cap = 1;
      for (const ev of effectiveEvents) {
        if (ev.targetServiceId !== s.id) continue;
        const speedup = boost.speedup;
        const effDuration = Math.max(stepMin, Math.round(ev.durationMin * (1 - speedup * 0.45)));
        const effRestore = Math.max(0, Math.round(ev.restorationDelayMin * (1 - speedup)));
        const endMin = ev.startOffsetMin + effDuration;
        const restoredEnd = endMin + effRestore;
        let effDeg = clamp01(ev.degradationRatio);

        if (ev.perturbationType === 'ENEMY_SABOTAGE') {
          if (boost.sabMit > 0) {
            effDeg = effDeg * (1 - boost.sabMit);
            sabotageMitigated = true;
          }
        }
        if (ev.isSecondStrike || ev.perturbationType === 'SECOND_STRIKE') {
          secondStrikeDetected = true;
          if (boost.strike2Mit > 0) {
            effDeg = effDeg * (1 - boost.strike2Mit);
            if (boost.anyAnpActive) secondStrikeMitigatedByAnp = true;
          }
        }

        if (elapsedMin >= ev.startOffsetMin && elapsedMin < endMin) {
          cap = Math.min(cap, 1 - clamp01(effDeg));
          depthMap.set(s.id, 0);
          impactCertainty.set(s.id, 'CERTAIN');
        } else if (elapsedMin >= endMin && elapsedMin < restoredEnd && effRestore > 0) {
          const progress = (elapsedMin - endMin) / effRestore;
          const degNow = effDeg * (1 - progress);
          cap = Math.min(cap, 1 - clamp01(degNow));
        }
      }

      // Direct substitution for primary service affected by event
      if (req.enableSubstitutions && cap < 1) {
        const alts = altsByPrimary.get(s.id) ?? [];
        for (const alt of alts) {
          const isActiveDelay = elapsedMin >= alt.activationDelayMin;
          if (!isActiveDelay) continue;
          const prevAltQ = step > 0 ? (qHistory[step - 1][alt.alternativeServiceId] ?? 1) : 1;
          const effectiveRatio = Math.min(0.85, alt.maxSubstitutionRatio + subBoost);
          const compensated = Math.min(1, cap + (1 - cap) * effectiveRatio * prevAltQ);
          if (compensated > cap) {
            cap = compensated;
            altUsed.set(s.id, true);
          }
        }
      }
      directCap[s.id] = cap;
    }

    // 2. Upstream dependency propagation with lags, autonomy buffers & transfer curves
    for (const s of services) {
      const inDeps = incomingDeps.get(s.id) ?? [];
      if (inDeps.length === 0) {
        currentQ[s.id] = round3(directCap[s.id]);
        continue;
      }

      const prevSelfQ = step > 0 ? qHistory[step - 1][s.id] : 1;
      let depPerfMin = 1;
      let weightedLoss = 0;
      let totalWeight = 0;
      let maxAltComp = 0;

      for (const d of inDeps) {
        const lagSteps = Math.round(d.temporalLagMin / stepMin);
        const refStep = step - Math.max(1, lagSteps);
        const upQ = refStep >= 0 ? (qHistory[refStep]?.[d.upstreamServiceId] ?? 1) : 1;

        let rawLoss = applyTransfer(upQ, d.threshold, d.transferFunction);
        let bufferDepleted = false;

        if (rawLoss > 0.02) {
          const remaining = edgeBuffers.get(d.id) ?? 0;
          if (remaining > 0) {
            const consumed = Math.min(remaining, stepMin * (0.65 + 0.35 * rawLoss));
            edgeBuffers.set(d.id, Math.max(0, remaining - consumed));
            backupActivated.set(s.id, true);
            // Smooth buffer attenuation while reserves last
            rawLoss = rawLoss * 0.12;
          } else {
            bufferDepleted = d.autonomyHours > 0;
          }

          // Substitution along edge
          if (req.enableSubstitutions) {
            const subEff = Math.min(0.9, d.substitutability + subBoost);
            if (subEff > 0.05) {
              rawLoss = rawLoss * (1 - subEff * 0.55);
              maxAltComp = Math.max(maxAltComp, subEff);
            }
          }
        } else {
          // Slight recharge when upstream recovers
          const maxBuf = req.enableBackups ? d.autonomyHours * 60 * backupMult : 0;
          const remaining = edgeBuffers.get(d.id) ?? 0;
          if (remaining < maxBuf) {
            edgeBuffers.set(d.id, Math.min(maxBuf, remaining + stepMin * 0.35));
          }
        }

        const effectiveLoss = clamp01(rawLoss * d.intensity);
        const candidateQ = 1 - effectiveLoss;
        depPerfMin = Math.min(depPerfMin, candidateQ);
        weightedLoss += effectiveLoss * d.intensity;
        totalWeight += d.intensity;

        if (effectiveLoss > 0.08) {
          const upDepth = depthMap.get(d.upstreamServiceId) ?? 0;
          const newDepth = Math.min(6, upDepth + 1);
          if ((depthMap.get(s.id) ?? 0) === 0 || newDepth < (depthMap.get(s.id) ?? 9)) {
            depthMap.set(s.id, newDepth);
          }

          const cert = confidenceToCertainty(d.confidence);
          if (impactCertainty.get(s.id) === 'CERTAIN' || cert === 'HYPOTHETICAL') {
            impactCertainty.set(s.id, cert);
          }

          const key = `${d.id}-${bufferDepleted ? 'dep' : 'act'}`;
          if (!loggedEdgeEvent.has(key) && cascadingEffects.length < 40) {
            loggedEdgeEvent.add(key);
            const upSvc = serviceMap.get(d.upstreamServiceId);
            cascadingEffects.push({
              stepIndex: step,
              elapsedMin,
              cascadeDepth: newDepth,
              upstreamServiceId: d.upstreamServiceId,
              upstreamServiceCode: upSvc?.code ?? d.upstreamServiceId,
              downstreamServiceId: s.id,
              downstreamServiceCode: s.code,
              dependencyNature: d.nature,
              bufferDepleted,
              performanceBefore: round3(prevSelfQ),
              performanceAfter: round3(Math.min(directCap[s.id], candidateQ)),
              certainty: cert,
              explanation: bufferDepleted
                ? `Autonomie locale épuisée sur ${s.name} : perte propagée depuis ${upSvc?.name ?? 'amont'} (${d.nature}).`
                : `Dégradation transmise de ${upSvc?.name ?? 'amont'} vers ${s.name} (seuil ${Math.round(d.threshold * 100)}%).`,
            });
          }
        }
      }

      if (maxAltComp > 0.4 && depPerfMin < 0.95) altUsed.set(s.id, true);

      let aggDepQ = 1;
      if (s.aggregationLogic === 'CRITICAL_AND') {
        aggDepQ = depPerfMin;
      } else if (s.aggregationLogic === 'REDUNDANT_OR') {
        aggDepQ = 1 - (totalWeight > 0 ? weightedLoss / totalWeight : 0) * 0.55;
      } else {
        aggDepQ = 1 - (totalWeight > 0 ? weightedLoss / totalWeight : 0);
      }

      currentQ[s.id] = round3(clamp01(Math.min(directCap[s.id], Math.max(s.degradedModeRatio * 0.35, aggDepQ))));
    }

    qHistory.push(currentQ);

    // 3. Track KPIs per service
    let popWeightedSum = 0;
    let totalPop = 0;
    const bySectorAcc: Record<string, { sum: number; count: number }> = {};

    for (const s of services) {
      const q = currentQ[s.id];
      minQ.set(s.id, Math.min(minQ.get(s.id) ?? 1, q));
      if (q < 0.95 && firstImpactMin.get(s.id) === null) {
        firstImpactMin.set(s.id, elapsedMin);
      }
      if (q < s.vitalThreshold) {
        timeBelowVital.set(s.id, (timeBelowVital.get(s.id) ?? 0) + stepMin);
      }
      if (firstImpactMin.get(s.id) !== null && q >= 0.95 && recoveryMin.get(s.id) === null) {
        recoveryMin.set(s.id, elapsedMin);
      }
      const weightPop = s.essentialityTier === 1 ? s.servedPopulation * 1.4 : s.servedPopulation;
      popWeightedSum += q * weightPop;
      totalPop += weightPop;
      bySectorAcc[s.sectorCode] ??= { sum: 0, count: 0 };
      bySectorAcc[s.sectorCode].sum += q;
      bySectorAcc[s.sectorCode].count += 1;
    }

    const bySector: Record<string, number> = {};
    for (const [sec, acc] of Object.entries(bySectorAcc)) {
      bySector[sec] = round3(acc.sum / Math.max(1, acc.count));
    }

    timeProfile.push({
      stepIndex: step,
      elapsedMin,
      territoryQ: round3(totalPop > 0 ? popWeightedSum / totalPop : 1),
      byService: currentQ,
      bySector,
    });
  }

  // Build affected services & critical flags (NEVER masked)
  const affectedServices: AffectedServiceResult[] = [];
  const criticalFlags: CriticalBreachFlag[] = [];
  let maxCascadeDepth = 0;
  let affectedPop = 0;
  let affectedHealth = 0;

  for (const s of services) {
    const mq = round3(minQ.get(s.id) ?? 1);
    const tbv = timeBelowVital.get(s.id) ?? 0;
    const breached = mq < s.vitalThreshold;
    const depth = depthMap.get(s.id) ?? 0;
    maxCascadeDepth = Math.max(maxCascadeDepth, depth);

    if (mq < 0.95) {
      affectedPop += Math.round(s.servedPopulation * (1 - mq) * 0.65);
      if (s.sectorCode === 'SAN') affectedHealth += 1;
    }

    const certainty = impactCertainty.get(s.id) ?? 'HYPOTHETICAL';
    affectedServices.push({
      serviceId: s.id,
      serviceCode: s.code,
      serviceName: s.name,
      sectorCode: s.sectorCode,
      wilayaCode: s.wilayaCode,
      minPerformance: mq,
      vitalThreshold: s.vitalThreshold,
      timeBelowVitalMin: tbv,
      firstImpactMin: firstImpactMin.get(s.id) ?? null,
      recoveryMin: recoveryMin.get(s.id) ?? (mq < 0.95 ? totalMinutes : null),
      backupActivated: backupActivated.get(s.id) ?? false,
      alternativeUsed: altUsed.get(s.id) ?? false,
      servedPopulation: s.servedPopulation,
      impactCertainty: certainty,
      breachedVitalThreshold: breached,
    });

    if (breached && s.essentialityTier === 1) {
      criticalFlags.push({
        serviceId: s.id,
        serviceCode: s.code,
        serviceName: s.name,
        sectorCode: s.sectorCode,
        wilayaCode: s.wilayaCode,
        minPerformance: mq,
        vitalThreshold: s.vitalThreshold,
        timeBelowVitalMin: tbv,
        impactCertainty: certainty,
        reason: `Performance minimale (${Math.round(mq * 100)}%) sous le seuil vital (${Math.round(s.vitalThreshold * 100)}%) pendant ${Math.round((tbv / 60) * 10) / 10} h.`,
      });
    }
  }

  // Compute the 8 resilience dimensions [0..1]
  const minTerritoryQ = Math.min(...timeProfile.map((p) => p.territoryQ));
  const avgTerritoryQ = timeProfile.reduce((acc, p) => acc + p.territoryQ, 0) / Math.max(1, timeProfile.length);
  const essentialSvcs = services.filter((s) => s.essentialityTier === 1);
  const redundantCount = essentialSvcs.filter(
    (s) => alternatives.some((a) => a.primaryServiceId === s.id) || s.autonomyHours >= 12,
  ).length;
  const backupRatio = affectedServices.filter((s) => s.backupActivated || s.alternativeUsed).length / Math.max(1, affectedServices.filter((s) => s.minPerformance < 0.95).length);
  const subRatio = Math.min(1, alternatives.reduce((a, b) => a + b.maxSubstitutionRatio + subBoost, 0) / Math.max(1, essentialSvcs.length * 0.45));
  const continuityScore = essentialSvcs.reduce((acc, s) => {
    const tbv = timeBelowVital.get(s.id) ?? 0;
    return acc + (1 - tbv / Math.max(1, totalMinutes));
  }, 0) / Math.max(1, essentialSvcs.length);

  const longestRecoveryMin = Math.max(
    0,
    ...affectedServices.filter((s) => s.minPerformance < 0.95).map((s) => s.recoveryMin ?? totalMinutes),
  );
  const recoveryScore = clamp01(1 - longestRecoveryMin / (totalMinutes * 1.15));
  const healthAvg = affectedServices.filter((s) => s.sectorCode === 'SAN').reduce((a, s) => a + s.minPerformance, 0) /
    Math.max(1, affectedServices.filter((s) => s.sectorCode === 'SAN').length);

  const dimensions: ResilienceDimensions = {
    robustness: round3(clamp01(minTerritoryQ)),
    redundancy: round3(clamp01(redundantCount / Math.max(1, essentialSvcs.length))),
    adaptability: round3(clamp01(0.35 + backupRatio * 0.55)),
    substitutability: round3(clamp01(subRatio)),
    continuity: round3(clamp01(continuityScore)),
    recovery: round3(recoveryScore),
    accessibility: round3(clamp01(healthAvg * 0.7 + avgTerritoryQ * 0.3)),
    temporalPerformance: round3(clamp01(avgTerritoryQ)),
  };

  const compositeScore = computeComposite(dimensions, weights);
  const sensitivityRange = computeSensitivityRange(dimensions, weights);

  const paramsHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ req, dataVersionTag, engine: 'det-v1.0.0' }))
    .digest('hex');

  return {
    runId: `run-${crypto.randomUUID().slice(0, 8)}`,
    scenarioName: req.scenarioName,
    dataVersionTag,
    engineVersion: 'det-v1.0.0',
    paramsHash,
    executedAt: new Date().toISOString(),
    horizonHours,
    timeStepMin: stepMin,
    summary: {
      totalServicesEvaluated: services.length,
      servicesDegradedCount: affectedServices.filter((s) => s.minPerformance < 0.95).length,
      servicesCriticalBreach: criticalFlags.length,
      affectedPopulationEst: Math.min(5750000, affectedPop),
      affectedHealthFacilities: affectedHealth,
      estimatedRecoveryHours: Math.round((longestRecoveryMin / 60) * 10) / 10,
      maxCascadeDepth,
    },
    dimensions,
    weightsUsed: weights,
    compositeScore,
    sensitivityRange,
    hasCriticalFailure: criticalFlags.length > 0,
    criticalFlags,
    affectedServices: affectedServices.sort((a, b) => a.minPerformance - b.minPerformance),
    cascadingEffects,
    timeProfile,
    interventionSummary:
      activeInterventions.length > 0 || secondStrikeDetected
        ? ({
            activeAgencies: new Set(activeInterventions.map((iv) => iv.agency)).size,
            deployedCount,
            sabotageMitigated,
            secondStrikeDetected,
            secondStrikeMitigatedByAnp,
            restorationGainPct: maxSpeedupPct,
            autonomyBonusHours: totalAutoBonusHours,
            notes: [
              ...(activeInterventions.length > 0
                ? [
                    `${maxArrivedWithinHorizon}/${activeInterventions.length} unité(s) active(s) sur l’horizon — gain restauration max ${maxSpeedupPct}%`,
                  ]
                : ['Aucune force déployée']),
              ...(delayedUnits.length > 0
                ? [`Délai d’arrivée appliqué (${delayedUnits.length} unité(s), première action dès t = ${earliestArrivalMin} min)`]
                : []),
              ...(sabotageMitigated ? ['Impact du sabotage ennemi réduit par le dispositif de sécurité'] : []),
              ...(secondStrikeDetected
                ? secondStrikeMitigatedByAnp
                  ? ['2e frappe militaire ennemie interceptée / fortement atténuée par l’ANP']
                  : ['2e frappe militaire ennemie non protégée à temps par l’ANP']
                : []),
            ],
          } satisfies InterventionEffectSummary)
        : undefined,
  };
}
