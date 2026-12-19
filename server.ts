import { productSettingsEndpoint } from './productSettings.ts';
import { analysisEndpoint } from './analysisApi.ts';
import { REVIEW_MODEL } from './reviewPatientMessage.ts';
import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import dotenv from 'dotenv';
dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

async function startServer() {
  const app = express();
  const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

  app.use(cors());
  app.use((_req, res, next) => {
    res.set('X-Ori-Review-Model', REVIEW_MODEL);
    next();
  });

  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  async function generateWithRetry(modelId: string, systemInstruction: string, prompt: string, maxRetries = 3) {
    for (let attempt = 1; attempt <= maxRetries; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: modelId,
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: modelId === 'gemini-4-neon' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW },
            maxOutputTokens: 8192,
          },
        });
        return response.text;
      } catch (error: any) {
        if (error.message?.includes('429') && attempt < maxRetries) {
          console.warn(`Rate limit reached, retrying in ${attempt * 2}s...`);
          await sleep(attempt * 2000);
          continue;
        }
        throw error;
      }
    }
  }

  app.use('/api/clinic-product-settings', productSettingsEndpoint());
  app.use('/api/generate-analysis', analysisEndpoint(async (systemInstruction, prompt) => {
    try {
      return await generateWithRetry('gemini-4-hydrogen', systemInstruction, prompt);
    } catch {
      return await generateWithRetry('gemini-4-neon', systemInstruction, prompt);
    }
  }));

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch(() => {
  console.error('Server startup failed');
  process.exit(1);
});
