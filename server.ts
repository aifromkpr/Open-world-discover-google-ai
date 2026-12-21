import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-helium';

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function getErrorInfo(err: unknown): { status: number; message: string } {
  const obj = err as { status?: number; statusCode?: number; message?: string };
  const rawStatus = Number(obj?.status || obj?.statusCode || 0);
  const status = rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500;
  const message = obj?.message || 'AI request failed';
  return { status, message };
}

function clampNum(val: unknown, min: number, max: number, fallback = 0): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function cleanStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
}

const app = express();
app.use(express.json({ limit: '64kb' }));

// POST /api/ai/mission — Generate a structured driving mission with coin reward
app.post('/api/ai/mission', async (req, res) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({ error: 'AI service key is not configured on the server.' });
    return;
  }

  const vehicleName = cleanStr(req.body?.vehicleName, 32, 'UAZ 4X4');
  const mapName = cleanStr(req.body?.mapName, 40, '5 km Highway Map');
  const currentCoins = Math.round(clampNum(req.body?.coins, 0, 1_000_000, 0));
  const bestCombo = Math.round(clampNum(req.body?.bestCombo, 1, 8, 1));
  const previousGoal = cleanStr(req.body?.previousGoal, 20, '');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      system_instruction:
        'You design short, thrilling driving missions for Battle Drive, an open-world action driving game with a 5 km straight highway, cross-avenues, spinning gold coins, drift combos, rival vehicles, and cargo supply drops. Keep titles punchy (2-4 words) and descriptions crisp (under 14 words). Match rewardCoins fairly to target difficulty (80 to 400).',
      input: `Player drives ${vehicleName} on ${mapName}. Banked coins: ${currentCoins}. Best drift combo: x${bestCombo}. Avoid repeating goalType "${previousGoal}" if possible. Create one fresh challenge.`,
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            description: { type: 'string' },
            goalType: {
              type: 'string',
              enum: ['coins', 'drift', 'distance', 'takedowns'],
            },
            target: { type: 'number' },
            rewardCoins: { type: 'number' },
          },
          required: ['title', 'description', 'goalType', 'target', 'rewardCoins'],
        },
      },
      store: false,
    });

    const rawText = interaction.output_text ?? '';
    const parsed = JSON.parse(rawText) as {
      title?: string;
      description?: string;
      goalType?: string;
      target?: number;
      rewardCoins?: number;
    };

    const allowedGoals = ['coins', 'drift', 'distance', 'takedowns'] as const;
    const goalType = allowedGoals.includes(parsed.goalType as (typeof allowedGoals)[number])
      ? (parsed.goalType as (typeof allowedGoals)[number])
      : 'coins';

    let target = Math.round(clampNum(parsed.target, 1, 5000, 10));
    if (goalType === 'coins') target = Math.max(5, Math.min(40, target));
    else if (goalType === 'drift') target = Math.max(400, Math.min(4500, target));
    else if (goalType === 'distance') target = Number(clampNum(parsed.target, 0.8, 5.0, 2.0).toFixed(1));
    else if (goalType === 'takedowns') target = Math.max(1, Math.min(5, target));

    const rewardCoins = Math.round(clampNum(parsed.rewardCoins, 80, 450, 150));

    res.json({
      title: cleanStr(parsed.title, 36, 'Highway Gold Rush'),
      description: cleanStr(parsed.description, 96, 'Push hard and complete the target before time expires.'),
      goalType,
      target,
      rewardCoins,
    });
  } catch (err) {
    const info = getErrorInfo(err);
    console.error('[AI mission error]', info.status, info.message);
    res.status(info.status).json({ error: info.message });
  }
});

// POST /api/ai/copilot — Concise 1-sentence tactical radio callout from live telemetry
app.post('/api/ai/copilot', async (req, res) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({ error: 'AI service key is not configured on the server.' });
    return;
  }

  const speedKmh = Math.round(clampNum(req.body?.speedKmh, 0, 400, 0));
  const armorPct = Math.round(clampNum(req.body?.armorPct, 0, 100, 100));
  const combo = Math.round(clampNum(req.body?.combo, 1, 8, 1));
  const surface = cleanStr(req.body?.surface, 16, 'asphalt');
  const distanceKm = clampNum(req.body?.distanceKm, 0, 999, 0).toFixed(2);
  const runCoins = Math.round(clampNum(req.body?.runCoins, 0, 100_000, 0));
  const supplyActive = Boolean(req.body?.supplyActive);
  const supplyDist = Math.round(clampNum(req.body?.supplyDist, 0, 10000, 0));
  const vehicleName = cleanStr(req.body?.vehicleName, 32, 'Vehicle');
  const missionTitle = cleanStr(req.body?.missionTitle, 40, 'None');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      system_instruction:
        'You are the crisp, energetic rally co-pilot on radio in Battle Drive. Reply with ONE punchy tactical sentence (max 18 words, no quotes, no markdown, no emojis) reacting to live telemetry and giving an immediate driving callout.',
      input: `Car: ${vehicleName}. Speed: ${speedKmh} km/h on ${surface}. Armor: ${armorPct}%. Drift combo: x${combo}. Distance: ${distanceKm} km. Run coins: ${runCoins}. Supply drop: ${supplyActive ? `active ${supplyDist}m away` : 'none'}. Active mission: ${missionTitle}.`,
      generation_config: {
        thinking_level: 'minimal',
      },
      store: false,
    });

    const callout = cleanStr(interaction.output_text, 160, 'Stay on the clean asphalt and keep your speed climbing.');
    res.json({ callout });
  } catch (err) {
    const info = getErrorInfo(err);
    console.error('[AI copilot error]', info.status, info.message);
    res.status(info.status).json({ error: info.message });
  }
});

// POST /api/ai/debrief — Short punchy post-run coach summary
app.post('/api/ai/debrief', async (req, res) => {
  const ai = getAiClient();
  if (!ai) {
    res.status(503).json({ error: 'AI service key is not configured on the server.' });
    return;
  }

  const score = Math.round(clampNum(req.body?.score, 0, 10_000_000, 0));
  const takedowns = Math.round(clampNum(req.body?.takedowns, 0, 500, 0));
  const supplyDrops = Math.round(clampNum(req.body?.supplyDrops, 0, 200, 0));
  const bestCombo = Math.round(clampNum(req.body?.bestCombo, 1, 8, 1));
  const topSpeedKmh = Math.round(clampNum(req.body?.topSpeedKmh, 0, 500, 0));
  const distanceKm = clampNum(req.body?.distanceKm, 0, 999, 0).toFixed(2);
  const runCoins = Math.round(clampNum(req.body?.runCoins, 0, 100_000, 0));
  const reason = req.body?.reason === 'wrecked' ? 'armor depleted' : 'timer finished';
  const vehicleName = cleanStr(req.body?.vehicleName, 32, 'Vehicle');

  try {
    const interaction = await ai.interactions.create({
      model: MODEL_NAME,
      system_instruction:
        'You are the race engineer debriefing a Battle Drive player after a run. Be encouraging, sharp, and specific to their stats.',
      input: `Vehicle: ${vehicleName}. Run ended by: ${reason}. Score: ${score}. Coins earned: ${runCoins}. Distance: ${distanceKm} km. Top speed: ${topSpeedKmh} km/h. Best drift combo: x${bestCombo}. Takedowns: ${takedowns}. Supply drops: ${supplyDrops}. Give a 2-4 word badge, a 1-sentence headline, and a practical 1-sentence tip for the next run.`,
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            badge: { type: 'string' },
            headline: { type: 'string' },
            tip: { type: 'string' },
          },
          required: ['badge', 'headline', 'tip'],
        },
      },
      store: false,
    });

    const parsed = JSON.parse(interaction.output_text ?? '') as {
      badge?: string;
      headline?: string;
      tip?: string;
    };

    res.json({
      badge: cleanStr(parsed.badge, 28, 'ROAD RUNNER'),
      headline: cleanStr(parsed.headline, 140, 'Solid push out on the highway.'),
      tip: cleanStr(parsed.tip, 150, 'Chain coins along the clean straight and bank drifts before turning.'),
    });
  } catch (err) {
    const info = getErrorInfo(err);
    console.error('[AI debrief error]', info.status, info.message);
    res.status(info.status).json({ error: info.message });
  }
});

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Battle Drive server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Battle Drive server:', err);
  process.exit(1);
});
