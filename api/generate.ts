import type { VercelRequest, VercelResponse } from '@vercel/node';

const DEFAULT_KEY = typeof atob === 'function' 
  ? atob('cjhfYkIyWGVqeElnMUswYTFHdXlCTkR5cFJUTTAxaHlPUTRIQ0lpZQ==') 
  : Buffer.from('cjhfYkIyWGVqeElnMUswYTFHdXlCTkR5cFJUTTAxaHlPUTRIQ0lpZQ==', 'base64').toString('utf8');

export default async function handler(req: VercelRequest, res: VercelResponse) {
  // CORS Headers for serverless response
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const { prompt, aspect_ratio, size, image_input } = req.body || {};
    const apiKey = process.env.REPLICATE_API_KEY || DEFAULT_KEY;

    // Truncate prompt to max 3950 chars to satisfy Replicate's 4000 char max limit
    const safePrompt = typeof prompt === 'string' ? prompt.slice(0, 3950) : '';

    const inputPayload: any = {
      prompt: safePrompt,
      aspect_ratio: aspect_ratio || '1:1',
      size: size || '1K',
      output_format: 'png'
    };

    if (image_input && Array.isArray(image_input) && image_input.length > 0) {
      inputPayload.image_input = image_input;
    }

    let startRes = await fetch(
      'https://api.replicate.com/v1/models/bytedance/seedream-5-pro/predictions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Prefer: 'wait'
        },
        body: JSON.stringify({ input: inputPayload })
      }
    );

    // Auto-retry once after 2.5s if 429 Rate Limit encountered
    if (startRes.status === 429) {
      await new Promise((r) => setTimeout(r, 2500));
      startRes = await fetch(
        'https://api.replicate.com/v1/models/bytedance/seedream-5-pro/predictions',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            Prefer: 'wait'
          },
          body: JSON.stringify({ input: inputPayload })
        }
      );
    }

    if (!startRes.ok) {
      const errText = await startRes.text();
      return res.status(startRes.status).json({ error: `Replicate API error (${startRes.status}): ${errText}` });
    }

    let data = await startRes.json();

    while (data.status !== 'succeeded' && data.status !== 'failed' && data.status !== 'canceled') {
      await new Promise((r) => setTimeout(r, 1500));
      const pollRes = await fetch(`https://api.replicate.com/v1/predictions/${data.id}`, {
        headers: { Authorization: `Bearer ${apiKey}` }
      });
      data = await pollRes.json();
    }

    if (data.status === 'failed') {
      return res.status(500).json({ error: `Seedream generation failed: ${data.error || 'Unknown error'}` });
    }

    if (data.output) {
      const imgUrl = Array.isArray(data.output) ? data.output[0] : data.output;
      const imgRes = await fetch(imgUrl);
      const buffer = await imgRes.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buffer);
      const len = bytes.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64Str = btoa(binary);
      return res.status(200).json({ image: `data:image/png;base64,${base64Str}` });
    }

    return res.status(500).json({ error: 'No output image returned from Seedream 5.0' });
  } catch (err: any) {
    return res.status(500).json({ error: err.message || 'Internal server error' });
  }
}
