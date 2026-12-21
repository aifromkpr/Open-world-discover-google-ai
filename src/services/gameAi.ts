import type { AiDebrief, AiMission, MissionGoalType } from '../game/types';

async function postJson<T>(url: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new Error(typeof data.error === 'string' ? data.error : `AI request failed (${res.status})`);
  }
  return data as T;
}

export async function requestAiMission(params: {
  vehicleName: string;
  mapName: string;
  coins: number;
  bestCombo: number;
  previousGoal?: string;
}): Promise<AiMission> {
  const data = await postJson<{
    title: string;
    description: string;
    goalType: MissionGoalType;
    target: number;
    rewardCoins: number;
  }>('/api/ai/mission', params);

  return {
    id: Date.now(),
    title: data.title,
    description: data.description,
    goalType: data.goalType,
    target: data.target,
    progress: 0,
    rewardCoins: data.rewardCoins,
    completed: false,
  };
}

export async function requestAiCopilot(params: {
  vehicleName: string;
  speedKmh: number;
  armorPct: number;
  combo: number;
  surface: string;
  distanceKm: number;
  runCoins: number;
  supplyActive: boolean;
  supplyDist: number;
  missionTitle?: string;
}): Promise<string> {
  const data = await postJson<{ callout: string }>('/api/ai/copilot', params);
  return data.callout;
}

export async function requestAiDebrief(params: {
  vehicleName: string;
  score: number;
  takedowns: number;
  supplyDrops: number;
  bestCombo: number;
  topSpeedKmh: number;
  distanceKm: number;
  runCoins: number;
  reason: string | null;
}): Promise<AiDebrief> {
  return postJson<AiDebrief>('/api/ai/debrief', params);
}
