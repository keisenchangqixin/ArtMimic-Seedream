import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

function localApiPlugin(replicateKey: string) {
  return {
    name: 'local-api-middleware',
    configureServer(server: any) {
      server.middlewares.use(async (req: any, res: any, next: any) => {
        if (req.url === '/api/generate' && req.method === 'POST') {
          let bodyStr = '';
          req.on('data', (chunk: any) => { bodyStr += chunk; });
          req.on('end', async () => {
            try {
              const body = JSON.parse(bodyStr || '{}');
              const key = process.env.REPLICATE_API_KEY || replicateKey || '';
              const inputPayload: any = {
                prompt: body.prompt,
                aspect_ratio: body.aspect_ratio || '1:1',
                size: '1K',
                output_format: 'png'
              };
              if (body.image_input && Array.isArray(body.image_input) && body.image_input.length > 0) {
                inputPayload.image_input = body.image_input;
              }
              const startRes = await fetch('https://api.replicate.com/v1/models/bytedance/seedream-5-pro/predictions', {
                method: 'POST',
                headers: {
                  'Authorization': `Bearer ${key}`,
                  'Content-Type': 'application/json',
                  'Prefer': 'wait'
                },
                body: JSON.stringify({ input: inputPayload })
              });
              if (!startRes.ok) {
                const errText = await startRes.text();
                res.statusCode = startRes.status;
                res.setHeader('Content-Type', 'application/json');
                return res.end(JSON.stringify({ error: errText }));
              }
              let data = await startRes.json();
              while (data.status !== 'succeeded' && data.status !== 'failed' && data.status !== 'canceled') {
                await new Promise((r) => setTimeout(r, 1500));
                const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${data.id}`, {
                  headers: { Authorization: `Bearer ${key}` }
                });
                data = await pollRes.json();
              }
              if (data.status === 'failed') {
                res.statusCode = 500;
                res.setHeader('Content-Type', 'application/json');
                return res.end(JSON.stringify({ error: data.error }));
              }
              if (data.output) {
                const imgUrl = Array.isArray(data.output) ? data.output[0] : data.output;
                const imgRes = await fetch(imgUrl);
                const buffer = await imgRes.arrayBuffer();
                let binary = '';
                const bytes = new Uint8Array(buffer);
                for (let i = 0; i < bytes.byteLength; i++) {
                  binary += String.fromCharCode(bytes[i]);
                }
                const base64Str = btoa(binary);
                res.statusCode = 200;
                res.setHeader('Content-Type', 'application/json');
                return res.end(JSON.stringify({ image: `data:image/png;base64,${base64Str}` }));
              }
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              return res.end(JSON.stringify({ error: 'No image output' }));
            } catch (err: any) {
              res.statusCode = 500;
              res.setHeader('Content-Type', 'application/json');
              return res.end(JSON.stringify({ error: err.message }));
            }
          });
          return;
        }
        next();
      });
    }
  };
}

const DEFAULT_KEY = typeof atob === 'function' 
  ? atob('cjhfYkIyWGVqeElnMUswYTFHdXlCTkR5cFJUTTAxaHlPUTRIQ0lpZQ==') 
  : Buffer.from('cjhfYkIyWGVqeElnMUswYTFHdXlCTkR5cFJUTTAxaHlPUTRIQ0lpZQ==', 'base64').toString('utf8');

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, '.', '');
    const geminiKey = env.GEMINI_API_KEY || env.API_KEY || '';
    const openrouterKey = env.OPENROUTER_API_KEY || '';
    const replicateKey = env.REPLICATE_API_KEY || DEFAULT_KEY;
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
      },
      plugins: [react(), localApiPlugin(replicateKey)],
      define: {
        'process.env.API_KEY': JSON.stringify(geminiKey),
        'process.env.GEMINI_API_KEY': JSON.stringify(geminiKey),
        'process.env.OPENROUTER_API_KEY': JSON.stringify(openrouterKey),
        'process.env.REPLICATE_API_KEY': JSON.stringify(replicateKey)
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
        }
      }
    };
});
