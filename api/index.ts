import type { Request, Response } from 'express';
import app from '../server.ts';
import { ensureRuntimeConfigLoaded } from '../server/runtimeConfig.ts';

/**
 * Handler serverless da Vercel para todas as rotas /api/*.
 * Carrega automaticamente as variáveis de ambiente armazenadas no Supabase
 * antes de repassar a requisição ao app Express.
 */
export default async function handler(req: Request, res: Response) {
  await ensureRuntimeConfigLoaded();
  return app(req, res);
}
