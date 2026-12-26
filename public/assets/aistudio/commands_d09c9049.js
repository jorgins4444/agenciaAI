import { logger } from './logger.js';
import { wasProcessed, markProcessed } from './store.js';

export function createCommandHandler(whatsapp, realtime) {
  return async (command) => {
    if (!command || typeof command !== 'object') return;
    const { id, type, payload = {} } = command;
    if (!id || typeof id !== 'string' || id.length > 128) {
      logger.warn('Comando ignorado: ID ausente ou inválido');
      return;
    }
    if (wasProcessed(id)) {
      logger.warn({ id }, 'Comando duplicado ignorado');
      return;
    }
    try {
      let result;
      switch (type) {
        case 'send_message':
          result = await whatsapp.sendText(payload.to, payload.text);
          await realtime.publish('message_sent', { commandId: id, ...result, status: 'sent' });
          break;
        case 'get_status':
          result = await whatsapp.status();
          await realtime.publish('status_result', { commandId: id, ...result });
          break;
        case 'reconnect':
          await whatsapp.start();
          await realtime.publish('command_result', { commandId: id, type, result: { accepted: true } });
          break;
        case 'disconnect':
          await whatsapp.disconnect();
          await realtime.publish('connection_update', { status: 'disconnected', commandId: id });
          break;
        default:
          throw new Error(`Comando não suportado: ${String(type)}`);
      }
      markProcessed(id);
    } catch (error) {
      logger.error({ err: error, commandId: id }, 'Falha no comando');
      await realtime.publish('message_error', {
        commandId: id, type: type || null, error: error.message || 'Erro desconhecido'
      });
      markProcessed(id);
    }
  };
}
