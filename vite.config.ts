import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * 로컬 OpenAI Audio Transcriptions 프록시 미들웨어:
 * 브라우저의 CORS 차단 없이 사용자의 OpenAI API 키로 gpt-4o-mini-transcribe / whisper-1을
 * 실시간 호출할 수 있게 중계합니다. (별도 백엔드 서버 불필요, dev 및 preview 모두 자동 지원)
 */
function openaiTranscribeProxyPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (path: string, handler: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) => void;
  }) => {
    middlewares.use('/api/openai-transcribe', async (req, res, next) => {
      if (req.method === 'OPTIONS') {
        res.statusCode = 204;
        res.end();
        return;
      }
      if (req.method !== 'POST') {
        next();
        return;
      }

      const apiKey = String(req.headers['x-openai-api-key'] || '').trim();
      if (!apiKey) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: { message: 'OpenAI API 키가 비어 있습니다.' } }));
        return;
      }

      try {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const rawBody = Buffer.concat(chunks);
        const contentType = String(req.headers['content-type'] || '');

        const upstream = await fetch('https://api.openai.com/v1/audio/transcriptions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            ...(contentType ? { 'Content-Type': contentType } : {}),
          },
          body: rawBody,
        });

        const text = await upstream.text();
        res.statusCode = upstream.status;
        res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json; charset=utf-8');
        res.end(text);
      } catch (err: any) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(
          JSON.stringify({
            error: { message: `OpenAI 프록시 연결 실패: ${err?.message || '알 수 없는 오류'}` },
          })
        );
      }
    });

    middlewares.use('/api/openai-test', async (req, res, next) => {
      if (req.method !== 'GET') {
        next();
        return;
      }
      const apiKey = String(req.headers['x-openai-api-key'] || '').trim();
      if (!apiKey) {
        res.statusCode = 400;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, message: 'OpenAI API 키를 입력해 주세요.' }));
        return;
      }
      try {
        const upstream = await fetch('https://api.openai.com/v1/models', {
          method: 'GET',
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        res.statusCode = upstream.status;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (upstream.ok) {
          res.end(JSON.stringify({ ok: true, message: 'OpenAI API 연결 성공!' }));
        } else {
          res.end(
            JSON.stringify({
              ok: false,
              message:
                upstream.status === 401
                  ? 'OpenAI API 키가 유효하지 않습니다.'
                  : `OpenAI 인증 오류 (HTTP ${upstream.status})`,
            })
          );
        }
      } catch (err: any) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ ok: false, message: err?.message || '네트워크 오류' }));
      }
    });
  };

  return {
    name: 'openai-transcribe-proxy',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), openaiTranscribeProxyPlugin()],
  server: {
    port: 5185,
    host: true,
  },
  preview: {
    port: 5186,
    host: true,
  },
});
