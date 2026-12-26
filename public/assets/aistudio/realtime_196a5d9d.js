
import { createRealtimeClient } from '@ably/pubsub-server';
import { config } from './config.js';
import { logger } from './logger.js';

export class RealtimeBridge {
  constructor() {
    this.client = createRealtimeClient({
      key: config.ablyKey,
      clientId: `bridge-${config.bridgeId}`
    });

    this.commands = this.client.channels.get(config.commandChannel);
    this.events = this.client.channels.get(config.eventChannel);
  }

  async connect(onCommand) {
    this.client.connection.on((state) => {
      logger.info(
        {
          state: state.current,
          reason: state.reason?.message
        },
        'Ably connection'
      );
    });

    await this.client.connection.once('connected');

    await this.commands.subscribe(async (message) => {
      try {
        await onCommand(message.data);
      } catch (error) {
        logger.error(
          { err: error },
          'Erro ao processar comando recebido'
        );
      }
    });

    await this.publish('bridge_online', {
      connectedAt: new Date().toISOString()
    });

    logger.info('Inscrito no canal de comandos');
  }

  async publish(name, data) {
    await this.events.publish(name, {
      ...data,
      bridgeId: config.bridgeId,
      emittedAt: new Date().toISOString()
    });
  }

  async close() {
    await this.client.close();
  }
}
