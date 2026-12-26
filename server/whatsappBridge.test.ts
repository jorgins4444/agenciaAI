import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_COMPANY_ID, loadDb, persistDb } from './store.ts';
import {
  deleteRuntimeConfigKey,
  ensureRuntimeConfigLoaded,
  getBridgePublicRuntimeConfig,
  saveRuntimeConfigValues,
} from './runtimeConfig.ts';
import { diagnoseAblyBridgeChannels, publishToAblyChannel, verifyAblyApiKey } from './ablyService.ts';
import {
  dispatchBridgeCommand,
  evaluateBridgeExpiration,
  listBridges,
  processBridgeWebhookEvent,
  registerOrUpdateBridge,
  sendMessageViaBridge,
  startOrFindConversation,
  syncBridgesWithAbly,
  verifyBridgeWebhookAuth,
} from './whatsappBridgeService.ts';
import {
  filterMessagesByConversation,
  findConversationById,
  isMissingColumnError,
  isSameCompanyId,
  isSameWhatsAppPhone,
} from './whatsappBridgeDb.ts';
import { sendWhatsAppMessage } from './whatsappService.ts';
import { buildSeedConversations } from './seedData.ts';
import { toUuid } from './supabaseSync.ts';

const DATA_FILE = path.resolve(process.cwd(), '.data', 'agency_db.json');

function signWebhook(secret: string, timestamp: string, rawBody: string): Record<string, string> {
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody}`)
    .digest('hex');
  return {
    'x-bridge-signature': `sha256=${sig}`,
    'x-bridge-timestamp': timestamp,
    'x-bridge-id': 'empresa-principal',
  };
}

async function runTests(): Promise<void> {
  const hadDataFile = fs.existsSync(DATA_FILE);
  const originalFileContent = hadDataFile ? fs.readFileSync(DATA_FILE, 'utf8') : null;
  const savedEnv = {
    ABLY_API_KEY: process.env.ABLY_API_KEY,
    WHATSAPP_BRIDGE_ID: process.env.WHATSAPP_BRIDGE_ID,
    WHATSAPP_COMMAND_CHANNEL: process.env.WHATSAPP_COMMAND_CHANNEL,
    WHATSAPP_EVENT_CHANNEL: process.env.WHATSAPP_EVENT_CHANNEL,
    WHATSAPP_BRIDGE_WEBHOOK_SECRET: process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET,
  };

  try {
    process.env.ABLY_API_KEY = 'appTest.keyTest:secretTest123456';
    process.env.WHATSAPP_BRIDGE_ID = 'empresa-principal';
    process.env.WHATSAPP_COMMAND_CHANNEL = 'erp:whatsapp:empresa-principal:commands';
    process.env.WHATSAPP_EVENT_CHANNEL = 'erp:whatsapp:empresa-principal:events';
    process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET = 'bridge_secret_test_1234567890';

    const db = loadDb();
    const companyId = DEFAULT_COMPANY_ID;
    db.whatsapp_bridges = [];
    db.whatsapp_commands = [];
    db.whatsapp_contacts = [];
    db.whatsapp_webhook_events = [];
    persistDb();

    const ablyPublishedEnvelopes: Array<{ url: string; headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockAblyFetchOk: typeof fetch = async (input, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      ablyPublishedEnvelopes.push({
        url: String(input),
        headers: (init?.headers as Record<string, string>) || {},
        body: parsedBody,
      });
      return new Response(JSON.stringify({ id: parsedBody.id, channel: process.env.WHATSAPP_COMMAND_CHANNEL }), {
        status: 201,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const bridge = registerOrUpdateBridge({
      companyId,
      bridge_id: 'empresa-principal',
      name: 'Bridge Windows Comercial',
      command_channel: 'erp:whatsapp:empresa-principal:commands',
      event_channel: 'erp:whatsapp:empresa-principal:events',
      heartbeat_ttl_sec: 120,
    });
    bridge.status = 'online';
    bridge.whatsapp_status = 'conectado';
    bridge.last_seen_at = new Date().toISOString();
    persistDb();

    // 1. Publicação de comando pelo ERP
    const pingRes = await dispatchBridgeCommand(
      {
        companyId,
        bridgeId: 'empresa-principal',
        action: 'ping',
        payload: { source: 'test-suite' },
        actor: 'TestRunner',
      },
      mockAblyFetchOk,
    );
    assert.equal(pingRes.ok, true, 'Teste 1: Comando ping deve publicar no Ably com sucesso');
    assert.equal(pingRes.command.status, 'publicado');
    assert.equal(ablyPublishedEnvelopes.length, 1);

    // 2. Recebimento de comando pelo Bridge (contrato exato commandId/bridgeId/action/payload/createdAt)
    const publishedEnvelope = ablyPublishedEnvelopes[0].body.data as Record<string, unknown>;
    assert.equal(publishedEnvelope.commandId, pingRes.command.command_id, 'Teste 2: commandId deve corresponder');
    assert.equal(publishedEnvelope.bridgeId, 'empresa-principal', 'Teste 2: bridgeId deve corresponder');
    assert.equal(publishedEnvelope.action, 'ping', 'Teste 2: action deve corresponder');
    assert.ok(typeof publishedEnvelope.createdAt === 'string', 'Teste 2: createdAt ISO obrigatório');
    assert.ok(
      ablyPublishedEnvelopes[0].url.includes(encodeURIComponent('erp:whatsapp:empresa-principal:commands')) &&
        ablyPublishedEnvelopes[0].url.includes('clientType=server'),
      'Teste 2: Publicado no canal configurado com clientType=server (MAU pricing)',
    );

    // 3. Envio de mensagem pelo WhatsApp (número informado + prevenção de duplicidade)
    const sendDirectRes = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5599988776655',
        text: 'Olá! Testando envio pelo Bridge local.',
        senderType: 'human',
        actor: 'Operador Teste',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    assert.equal(sendDirectRes.ok, true, 'Teste 3: Envio para número informado deve funcionar');
    assert.ok(sendDirectRes.message?.command_id, 'Teste 3: Mensagem deve vincular command_id');
    assert.equal(sendDirectRes.delivery_status, 'pendente');

    const dupSendRes = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        conversationId: sendDirectRes.conversation!.id,
        text: 'Olá! Testando envio pelo Bridge local.',
        senderType: 'human',
      },
      mockAblyFetchOk,
    );
    assert.equal(dupSendRes.ok, false, 'Teste 3b: Envio duplicado idêntico em janela curta deve ser bloqueado');
    assert.equal(dupSendRes.statusCode, 409);

    // 4. Retorno de confirmação ao ERP (message.sent + message.delivered)
    const sentEvtBody = {
      eventId: 'evt-sent-001',
      bridgeId: 'empresa-principal',
      eventType: 'message.sent',
      timestamp: Math.floor(Date.now() / 1000),
      data: {
        commandId: sendDirectRes.command!.command_id,
        messageId: 'wamid.test.sent.001',
        status: 'sent',
      },
    };
    const sentEvtRes = await processBridgeWebhookEvent(
      sentEvtBody,
      signWebhook(process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET, String(sentEvtBody.timestamp), JSON.stringify(sentEvtBody)),
    );
    assert.equal(sentEvtRes.ok, true, 'Teste 4: Evento message.sent deve processar');
    assert.equal(sendDirectRes.command!.status, 'confirmado');
    assert.equal(sendDirectRes.message!.delivery_status, 'enviada');
    assert.equal(sendDirectRes.message!.external_message_id, 'wamid.test.sent.001');

    // 5 e 6 e 7. Recebimento de mensagem externa + registro + criação/identificação automática de contato
    const inboundBody = {
      eventId: 'evt-in-001',
      bridgeId: 'empresa-principal',
      eventType: 'message.received',
      timestamp: Math.floor(Date.now() / 1000),
      data: {
        messageId: 'wamid.inbound.001',
        from: '5599977665544@s.whatsapp.net',
        senderName: 'Padaria Central Teste',
        text: 'Oi, quero saber mais sobre o site demonstrativo!',
      },
    };
    const inboundRes = await processBridgeWebhookEvent(
      inboundBody,
      signWebhook(process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET, String(inboundBody.timestamp), JSON.stringify(inboundBody)),
    );
    assert.equal(inboundRes.ok, true, 'Teste 5: Evento message.received deve processar');
    assert.equal(inboundRes.processedMessages, 1, 'Teste 6: 1 mensagem recebida registrada');

    const createdContact = (db.whatsapp_contacts || []).find((c) => c.phone_e164 === '5599977665544');
    assert.ok(createdContact, 'Teste 7: Contato criado automaticamente em whatsapp_contacts');
    assert.equal(createdContact.display_name, 'Padaria Central Teste');

    const inboundMsg = db.messages.find((m) => m.external_message_id === 'wamid.inbound.001');
    assert.ok(inboundMsg, 'Teste 6: Mensagem inbound gravada');
    assert.equal(inboundMsg.direction, 'inbound');
    assert.equal(inboundMsg.body, 'Oi, quero saber mais sobre o site demonstrativo!');

    // 8. Prevenção de eventos duplicados
    const dupEvtRes = await processBridgeWebhookEvent(inboundBody, {});
    assert.equal(dupEvtRes.ok, true);
    assert.equal(dupEvtRes.duplicate, true, 'Teste 8: Evento repetido com mesmo eventId deve ser marcado como duplicate');
    assert.equal(
      db.messages.filter((m) => m.external_message_id === 'wamid.inbound.001').length,
      1,
      'Teste 8: Mensagem não deve ser duplicada no banco',
    );

    // 9. Falha de conexão do Bridge por expiração de heartbeat
    const activeBridge = listBridges(companyId).find((b) => b.bridge_id === 'empresa-principal')!;
    activeBridge.status = 'online';
    activeBridge.whatsapp_status = 'conectado';
    activeBridge.last_seen_at = new Date(Date.now() - 180_000).toISOString(); // 3 min atrás (> 120s TTL)
    evaluateBridgeExpiration(activeBridge, Date.now());
    assert.equal(activeBridge.status, 'offline', 'Teste 9: Bridge sem sinal > TTL deve expirar para offline');
    assert.equal(activeBridge.whatsapp_status, 'desconectado');

    const sendWhileOffline = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5599966554433',
        text: 'Tentativa com Bridge offline',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    assert.equal(sendWhileOffline.ok, false, 'Teste 9b: Envio com Bridge offline deve falhar de forma controlada');
    assert.equal(sendWhileOffline.delivery_status, 'falha');

    // 10. Recuperação após reconexão
    const reconnectEvt = {
      eventId: 'evt-recon-001',
      bridgeId: 'empresa-principal',
      eventType: 'connection.update',
      timestamp: Math.floor(Date.now() / 1000),
      data: {
        state: 'open',
        phoneNumber: '5599911223344',
      },
    };
    const reconRes = await processBridgeWebhookEvent(reconnectEvt, {});
    assert.equal(reconRes.ok, true, 'Teste 10: Evento de reconexão aceito');
    const recoveredBridge = listBridges(companyId).find((b) => b.bridge_id === 'empresa-principal')!;
    assert.equal(recoveredBridge.status, 'online', 'Teste 10: Bridge recuperou para online');
    assert.equal(recoveredBridge.whatsapp_status, 'conectado');
    assert.equal(recoveredBridge.phone_number, '5599911223344');

    // 11. Falha no envio de mensagens (Ably 500 + evento message.failed do Bridge)
    const mockAblyFetchFail: typeof fetch = async () =>
      new Response('Ably unavailable', { status: 500 });
    const ablyFailSend = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5599955443322',
        text: 'Teste falha Ably 500',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchFail,
    );
    assert.equal(ablyFailSend.ok, false, 'Teste 11a: Falha HTTP Ably deve registrar comando e mensagem com erro');
    assert.equal(ablyFailSend.command?.status, 'falha');
    assert.equal(ablyFailSend.message?.delivery_status, 'falha');

    // Simula mensagem publicada e depois falha reportada pelo Baileys no Bridge
    const okPublishForFailEvt = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5599944332211',
        text: 'Teste falha posterior no Baileys',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    const failedEvt = {
      eventId: 'evt-fail-001',
      bridgeId: 'empresa-principal',
      eventType: 'message.failed',
      timestamp: Math.floor(Date.now() / 1000),
      data: {
        commandId: okPublishForFailEvt.command!.command_id,
        error: 'Número não possui WhatsApp ativo',
      },
    };
    await processBridgeWebhookEvent(failedEvt, {});
    assert.equal(okPublishForFailEvt.command!.status, 'falha', 'Teste 11b: Comando marcado como falha');
    assert.equal(okPublishForFailEvt.message!.delivery_status, 'falha');
    assert.equal(okPublishForFailEvt.message!.error_reason, 'Número não possui WhatsApp ativo');

    // 12. Validação de autenticação do webhook (HMAC inválido, ausente, timestamp expirado)
    const sampleRaw = JSON.stringify({ eventId: 'evt-auth-1', eventType: 'heartbeat' });
    const freshTs = String(Math.floor(Date.now() / 1000));
    const validHeaders = signWebhook(process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET, freshTs, sampleRaw);

    assert.equal(
      verifyBridgeWebhookAuth({ rawBody: sampleRaw, headers: validHeaders }).valid,
      true,
      'Teste 12a: HMAC válido deve passar',
    );
    assert.equal(
      verifyBridgeWebhookAuth({
        rawBody: sampleRaw,
        headers: { ...validHeaders, 'x-bridge-signature': 'sha256=deadbeef' },
      }).valid,
      false,
      'Teste 12b: HMAC inválido deve ser rejeitado',
    );
    assert.equal(
      verifyBridgeWebhookAuth({ rawBody: sampleRaw, headers: { 'x-bridge-timestamp': freshTs } }).valid,
      false,
      'Teste 12c: Assinatura ausente deve ser rejeitada',
    );
    const expiredTs = String(Math.floor((Date.now() - 10 * 60 * 1000) / 1000));
    const expiredHeaders = signWebhook(process.env.WHATSAPP_BRIDGE_WEBHOOK_SECRET, expiredTs, sampleRaw);
    assert.equal(
      verifyBridgeWebhookAuth({ rawBody: sampleRaw, headers: expiredHeaders }).valid,
      false,
      'Teste 12d: Timestamp expirado (>5 min) deve ser rejeitado contra replay',
    );

    // 13. Persistência criptografada e recarga da ABLY_API_KEY no banco de dados
    const invalidAblySave = await saveRuntimeConfigValues({ ABLY_API_KEY: 'chave-invalida-sem-formato' }, 'Teste');
    assert.equal(invalidAblySave.ok, false, 'Teste 13a: Formato inválido de ABLY_API_KEY deve ser rejeitado');

    const validAblySave = await saveRuntimeConfigValues(
      {
        ABLY_API_KEY: 'appAbly12.keyId99:secretAblyToken123456',
        WHATSAPP_BRIDGE_WEBHOOK_SECRET: 'hmac_secret_db_987654321',
      },
      'AdminTeste',
    );
    assert.equal(validAblySave.ok, true, 'Teste 13b: ABLY_API_KEY válida deve ser salva no banco');

    const dbAfterSave = loadDb();
    assert.ok(
      dbAfterSave.runtime_env?.ABLY_API_KEY?.value_encrypted.startsWith('enc:v1:'),
      'Teste 13c: ABLY_API_KEY deve ser armazenada criptografada (AES-256-GCM)',
    );

    const publicBridgeCfg = getBridgePublicRuntimeConfig();
    const ablyItem = publicBridgeCfg.items.find((i) => i.key === 'ABLY_API_KEY');
    assert.ok(ablyItem && ablyItem.has_value && !ablyItem.masked_value.includes('secretAblyToken123456'), 'Teste 13d: Saída pública nunca expõe segredo');

    delete process.env.ABLY_API_KEY;
    await ensureRuntimeConfigLoaded(true);
    assert.equal(process.env.ABLY_API_KEY, 'appAbly12.keyId99:secretAblyToken123456', 'Teste 13e: Recarga do banco deve restaurar ABLY_API_KEY em process.env');

    let verifiedAblyUrl = '';
    const ablyCheck = await verifyAblyApiKey(async (input) => {
      verifiedAblyUrl = String(input);
      return new Response('[]', { status: 200 });
    });
    assert.equal(ablyCheck.ok, true, 'Teste 13f: Verificação REST da chave Ably salva deve passar');
    assert.ok(verifiedAblyUrl.includes('clientType=server'), 'Teste 13g: Verificação Ably REST deve enviar clientType=server');
    await deleteRuntimeConfigKey('ABLY_API_KEY');
    await deleteRuntimeConfigKey('WHATSAPP_BRIDGE_WEBHOOK_SECRET');

    // 14. Conexão persistente externa + sincronização REST via Ably (history/presence)
    process.env.ABLY_API_KEY = 'appTest.keyTest:secretTest123456';
    const persistentBridge = registerOrUpdateBridge({
      companyId,
      bridge_id: 'empresa-principal',
      persistent_external: true,
      heartbeat_ttl_sec: 120,
    });
    persistentBridge.status = 'online';
    persistentBridge.whatsapp_status = 'conectado';
    persistentBridge.last_seen_at = new Date(Date.now() - 3600_000).toISOString();
    evaluateBridgeExpiration(persistentBridge, Date.now());
    assert.equal(persistentBridge.status, 'online', 'Teste 14a: Bridge persistente não expira ao mudar de tela/quietude');
    assert.equal(persistentBridge.whatsapp_status, 'conectado');

    persistentBridge.status = 'offline';
    persistentBridge.whatsapp_status = 'desconectado';
    persistDb();
    const syncedList = await syncBridgesWithAbly(companyId, {
      forceAbly: true,
      fetchImpl: async (input) => {
        const url = String(input);
        assert.ok(url.includes('clientType=server'), 'Teste 14b: Consultas Ably REST devem enviar clientType=server');
        if (url.includes('/messages')) {
          return new Response(
            JSON.stringify([
              {
                id: 'ably-msg-recon-99',
                name: 'connection.update',
                timestamp: Date.now(),
                data: {
                  eventId: 'evt-ably-sync-99',
                  bridgeId: 'empresa-principal',
                  eventType: 'connection.update',
                  data: { state: 'open', phoneNumber: '5599922334455' },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(
          JSON.stringify([{ clientId: 'bridge:empresa-principal', data: { whatsappStatus: 'open' } }]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });
    const syncedMain = syncedList.find((b) => b.bridge_id === 'empresa-principal')!;
    assert.equal(syncedMain.status, 'online', 'Teste 14c: Sincronização Ably REST recupera status online');
    assert.equal(syncedMain.whatsapp_status, 'conectado', 'Teste 14d: Sincronização Ably REST atualiza whatsapp_status');
    assert.equal(syncedMain.phone_number, '5599922334455');

    // 15. Eventos com underline (bridge_online, connection_update, message_received), pré-sync no envio e diagnóstico Ably
    syncedMain.whatsapp_status = 'reconectando';
    syncedMain.phone_number = '';
    persistDb();

    const underscoreOnlineRes = await processBridgeWebhookEvent({
      eventId: 'evt-under-online-1',
      bridgeId: 'empresa-principal',
      eventType: 'bridge_online',
      data: { whatsappStatus: 'connecting' },
    });
    assert.equal(underscoreOnlineRes.ok, true);
    assert.equal(syncedMain.status, 'online', 'Teste 15a: bridge_online deve colocar bridge online');
    assert.equal(syncedMain.whatsapp_status, 'reconectando');

    const underscoreConnRes = await processBridgeWebhookEvent({
      eventId: 'evt-under-conn-2',
      bridgeId: 'empresa-principal',
      eventType: 'connection_update',
      data: { state: 'open', phone: '5599933445566:12@s.whatsapp.net' },
    });
    assert.equal(underscoreConnRes.ok, true);
    assert.equal(syncedMain.whatsapp_status, 'conectado', 'Teste 15b: connection_update com state=open deve marcar conectado');
    assert.equal(syncedMain.phone_number, '5599933445566', 'Teste 15c: Deve remover sufixo :12@s.whatsapp.net do JID');

    const underscoreInboundRes = await processBridgeWebhookEvent({
      eventId: 'evt-under-in-3',
      bridgeId: 'empresa-principal',
      eventType: 'message_received',
      data: {
        messageId: 'wamid.under.in.3',
        from: '5599900112233@s.whatsapp.net',
        senderName: 'Cliente Underline',
        text: 'Mensagem via bridge_online/message_received',
      },
    });
    assert.equal(underscoreInboundRes.ok, true);
    assert.equal(underscoreInboundRes.processedMessages, 1, 'Teste 15d: message_received com underline deve gravar mensagem');

    // Simula Bridge offline em memória antes do envio -> sendMessageViaBridge deve sincronizar Ably REST e enviar
    syncedMain.status = 'offline';
    syncedMain.whatsapp_status = 'desconectado';
    persistDb();
    const preSyncSend = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5599988112233',
        text: 'Envio com pré-sync Ably automático',
        senderType: 'human',
        authorizeContact: true,
      },
      async (input, init) => {
        const url = String(input);
        assert.ok(url.includes('clientType=server'));
        if (init?.method === 'POST') {
          const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
          return new Response(JSON.stringify({ id: body.id }), { status: 201 });
        }
        if (url.includes('/messages')) {
          return new Response(
            JSON.stringify([
              {
                id: 'ably-presync-1',
                name: 'connection_update',
                timestamp: Date.now(),
                data: {
                  eventId: 'evt-presync-1',
                  bridgeId: 'empresa-principal',
                  eventType: 'connection_update',
                  data: { status: 'open', phoneNumber: '5599933445566' },
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('[]', { status: 200 });
      },
    );
    assert.equal(preSyncSend.ok, true, 'Teste 15e: Envio deve pré-sincronizar status online no Ably antes de falhar');

    const diagRes = await diagnoseAblyBridgeChannels(
      {
        bridgeId: 'empresa-principal',
        commandChannel: 'erp:empresa-principal:commands',
        eventChannel: 'erp:empresa-principal:events',
      },
      async (input) => {
        const url = String(input);
        assert.ok(url.includes('clientType=server'));
        if (url.includes('/messages') && url.includes('events')) {
          return new Response(
            JSON.stringify([
              {
                id: 'diag-evt-1',
                name: 'connection_update',
                timestamp: Date.now(),
                data: { bridgeId: 'empresa-principal', eventType: 'connection_update' },
              },
            ]),
            { status: 200 },
          );
        }
        return new Response('[]', { status: 200 });
      },
    );
    assert.equal(diagRes.ok, true);
    assert.equal(diagRes.ably_valid, true);
    assert.equal(diagRes.app_id, 'appTest');
    assert.equal(diagRes.event_messages_count, 1);
    assert.equal(diagRes.last_event_type, 'connection_update');

    // 16. Contrato padronizado de comando, retorno command_result / command_ignored e auditoria de eventos inválidos
    const badCmdPub = await publishToAblyChannel('erp:empresa-principal:commands', {
      commandId: '',
      bridgeId: 'empresa-principal',
      action: 'send_message',
      payload: { to: '5586988744768', text: 'teste' },
      createdAt: new Date().toISOString(),
    });
    assert.equal(badCmdPub.ok, false, 'Teste 16a: publishToAblyChannel deve bloquear commandId ausente');

    let capturedSendEnvelope: Record<string, unknown> | null = null;
    const contractSendRes = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5586988744768',
        text: 'Teste contrato padronizado ERP -> Bridge',
        senderType: 'human',
        authorizeContact: true,
      },
      async (_input, init) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        capturedSendEnvelope = body;
        return new Response(JSON.stringify({ id: body.id }), { status: 201 });
      },
    );
    assert.equal(contractSendRes.ok, true, 'Teste 16b: Envio com contrato válido deve publicar no Ably');
    assert.ok(capturedSendEnvelope, 'Teste 16b: Envelope JSON publicado capturado');
    const capturedData = (capturedSendEnvelope as Record<string, unknown>).data as Record<string, unknown>;
    assert.equal(capturedData.id, contractSendRes.command?.command_id);
    assert.equal(capturedData.commandId, contractSendRes.command?.command_id);
    assert.equal(capturedData.bridgeId, 'empresa-principal');
    assert.equal(capturedData.action, 'send_message');
    assert.equal(capturedData.type, 'send_message');
    assert.equal((capturedData.payload as Record<string, unknown>).to, '5586988744768@s.whatsapp.net');
    assert.equal((capturedData.payload as Record<string, unknown>).text, 'Teste contrato padronizado ERP -> Bridge');

    const cmdResultEvt = await processBridgeWebhookEvent({
      eventId: 'evt-cmd-result-16',
      bridgeId: 'empresa-principal',
      eventType: 'command_result',
      data: {
        commandId: contractSendRes.command!.command_id,
        status: 'sent',
        messageId: 'wamid.result.16',
      },
    });
    assert.equal(cmdResultEvt.ok, true);
    assert.equal(cmdResultEvt.updatedCommands, 1);
    assert.equal(contractSendRes.command!.status, 'confirmado', 'Teste 16c: command_result(sent) deve confirmar comando no ERP');
    assert.equal(contractSendRes.message!.delivery_status, 'enviada');

    const contractFailRes = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5586988744769',
        text: 'Teste comando rejeitado pelo Bridge',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    const ignoredEvt = await processBridgeWebhookEvent({
      eventId: 'evt-cmd-ignored-16',
      bridgeId: 'empresa-principal',
      eventType: 'command_ignored',
      data: {
        commandId: contractFailRes.command!.command_id,
        status: 'ignored',
        error: 'ID ausente ou inválido',
      },
    });
    assert.equal(ignoredEvt.ok, true);
    assert.equal(contractFailRes.command!.status, 'falha', 'Teste 16d: command_ignored deve marcar comando como falha no ERP');
    assert.equal(contractFailRes.command!.error_message, 'ID ausente ou inválido');
    assert.equal(contractFailRes.message!.delivery_status, 'falha');

    const invalidEvtRes = await processBridgeWebhookEvent({ foo: 'bar' });
    assert.equal(invalidEvtRes.ok, false, 'Teste 16e: Evento inválido não deve ser aceito');
    assert.ok(
      loadDb().activity_logs.some((a) => a.entity_type === 'whatsapp_bridge' && a.action === 'evento_sem_tipo'),
      'Teste 16e: Evento inválido deve gerar trilha de auditoria segura',
    );

    const statusCmd = await dispatchBridgeCommand(
      {
        companyId,
        bridgeId: 'empresa-principal',
        action: 'get_status',
        payload: {},
      },
      mockAblyFetchOk,
    );
    const statusResultEvt = await processBridgeWebhookEvent({
      eventId: 'evt-status-result-16',
      bridgeId: 'empresa-principal',
      eventType: 'status_result',
      data: {
        commandId: statusCmd.command.command_id,
        connected: true,
        status: 'connected',
        phoneNumber: '5586999112233',
      },
    });
    assert.equal(statusResultEvt.ok, true);
    assert.equal(statusCmd.command.status, 'confirmado', 'Teste 16f: status_result deve confirmar comando get_status');

    const msgErrSend = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5586988744770',
        text: 'Teste evento message_error do Bridge',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    const msgErrEvt = await processBridgeWebhookEvent({
      eventId: 'evt-msg-error-16',
      bridgeId: 'empresa-principal',
      eventType: 'message_error',
      data: {
        commandId: msgErrSend.command!.command_id,
        type: 'send_message',
        error: 'Falha Baileys ao enviar texto',
      },
    });
    assert.equal(msgErrEvt.ok, true);
    assert.equal(msgErrSend.command!.status, 'falha', 'Teste 16g: message_error deve marcar comando como falha');
    assert.equal(msgErrSend.message!.delivery_status, 'falha');
    assert.equal(msgErrSend.command!.error_message, 'Falha Baileys ao enviar texto');

    const syncErrSend = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5586988744771',
        text: 'Teste Ably sync message_error com data.type=send_message',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    await syncBridgesWithAbly(companyId, {
      forceAbly: true,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.includes('/messages')) {
          return new Response(
            JSON.stringify([
              {
                id: 'ably-msg-err-name-16',
                name: 'message_error',
                timestamp: Date.now(),
                data: {
                  commandId: syncErrSend.command!.command_id,
                  type: 'send_message',
                  error: 'bad-request',
                  bridgeId: 'empresa-principal',
                },
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('[]', { status: 200 });
      },
    });
    assert.equal(syncErrSend.command!.status, 'falha', 'Teste 16h: syncBridgesWithAbly deve priorizar msg.name=message_error sobre data.type');
    assert.equal(syncErrSend.command!.error_message, 'bad-request');

    // 17. Remoção de conversas teste + persistência de histórico + matching UUID/9º dígito BR
    const seedCheck = buildSeedConversations();
    assert.equal(seedCheck.conversations.length, 0, 'Teste 17a: buildSeedConversations não deve recriar conversas de teste');
    assert.equal(seedCheck.messages.length, 0, 'Teste 17b: buildSeedConversations não deve recriar mensagens de teste');
    assert.equal(isSameCompanyId(companyId, toUuid(companyId)), true, 'Teste 17c: isSameCompanyId deve equiparar ID local e UUID');
    assert.equal(isSameWhatsAppPhone('5586988744768', '558688744768'), true, 'Teste 17d: isSameWhatsAppPhone deve unir variação do 9º dígito BR');
    assert.equal(isSameWhatsAppPhone('5586988744768', '5586999999999'), false, 'Teste 17e: Números distintos não devem colidir');

    const persistedDirect = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        toPhone: '5586988123456',
        text: 'Mensagem persistida em nova conversa',
        senderType: 'human',
        authorizeContact: true,
      },
      mockAblyFetchOk,
    );
    assert.equal(persistedDirect.ok, true);
    const convUuid = toUuid(persistedDirect.conversation!.id)!;
    const foundByUuid = findConversationById(loadDb().conversations, toUuid(companyId)!, convUuid);
    assert.ok(foundByUuid, 'Teste 17f: Conversa recém-criada deve ser encontrada via UUID');
    const msgsByUuid = filterMessagesByConversation(loadDb().messages, convUuid);
    assert.ok(msgsByUuid.some((m) => m.body === 'Mensagem persistida em nova conversa'), 'Teste 17g: Mensagem enviada deve persistir vinculada à conversa');

    // 18. Regras de iniciar nova conversa (permitido / aguardando autorização / bloqueado sem fantasma)
    const startedDirect = await startOrFindConversation({
      companyId,
      toPhone: '5586988776655',
      actor: 'Operador Teste',
    });
    assert.equal(startedDirect.ok, true, 'Teste 18a: Novo número deve permitir iniciar conversa');
    assert.equal(startedDirect.created, true);
    assert.equal(startedDirect.conversation?.status, 'humano');
    assert.equal(startedDirect.conversation?.consent_status, 'autorizado');

    const startedAgain = await startOrFindConversation({
      companyId,
      toPhone: '558688776655',
      actor: 'Operador Teste',
    });
    assert.equal(startedAgain.ok, true, 'Teste 18b: Reabertura por 9º dígito BR deve reaproveitar conversa');
    assert.equal(startedAgain.created, false);
    assert.equal(startedAgain.conversation?.id, startedDirect.conversation?.id);

    const dbTest = loadDb();
    const pendingLeadId = `lead-test-pend-${Date.now()}`;
    dbTest.leads.unshift({
      id: pendingLeadId,
      company_id: companyId,
      company_name: 'Loja Teste Pendente',
      contact_name: 'Teste',
      phone: '5586988112233',
      whatsapp: '5586988112233',
      email: '',
      address: '',
      neighborhood: '',
      city: 'Teresina',
      state: 'PI',
      niche: 'Roupas e acessórios',
      category: 'Moda',
      segment: 'servicos',
      current_website: '',
      website_status: 'nao_verificado',
      has_digital_menu: null,
      instagram: '',
      source_name: 'Teste',
      source_external_id: pendingLeadId,
      status: 'novo',
      opportunity_score: 50,
      score_explanation: [],
      estimated_value: 250,
      notes: '',
      consent_status: 'pendente',
      consent_origin: '',
      consent_date: null,
      history: [],
      deleted_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    persistDb();

    const blockedPendingSend = await sendMessageViaBridge(
      {
        companyId,
        bridgeId: 'empresa-principal',
        leadId: pendingLeadId,
        text: 'Tentativa sem autorização',
        senderType: 'human',
        authorizeContact: false,
      },
      mockAblyFetchOk,
    );
    assert.equal(blockedPendingSend.ok, false, 'Teste 18c: Envio sem autorização para lead pendente deve ser bloqueado');
    assert.equal(blockedPendingSend.statusCode, 403);
    assert.equal(
      loadDb().conversations.some((c) => c.lead_id === pendingLeadId),
      false,
      'Teste 18d: Bloqueio 403 não pode deixar conversa fantasma em memória',
    );

    const startedPendingLead = await startOrFindConversation({
      companyId,
      leadId: pendingLeadId,
      actor: 'Operador Teste',
      authorizeContact: false,
    });
    assert.equal(startedPendingLead.ok, true, 'Teste 18e: Iniciar conversa com lead pendente deve salvar como aguardando_autorizacao');
    assert.equal(startedPendingLead.conversation?.status, 'aguardando_autorizacao');
    assert.equal(startedPendingLead.conversation?.consent_status, 'pendente');

    loadDb().suppression_list.unshift({
      id: `sup-test-${Date.now()}`,
      identifier: '5586988000011',
      channel: 'whatsapp',
      reason: 'Opt-out teste',
      created_at: new Date().toISOString(),
    });
    persistDb();
    const blockedOptOutStart = await startOrFindConversation({
      companyId,
      toPhone: '5586988000011',
      actor: 'Operador Teste',
    });
    assert.equal(blockedOptOutStart.ok, false, 'Teste 18f: Opt-out deve impedir iniciar nova conversa');
    assert.equal(blockedOptOutStart.statusCode, 403);
    assert.equal(
      loadDb().conversations.some((c) => c.whatsapp === '5586988000011'),
      false,
      'Teste 18g: Bloqueio por opt-out não deve criar conversa fantasma',
    );

    // 19. Envio para contato salvo em Leads com company_id em formato UUID + preservação da conversa + detecção de coluna ausente
    assert.equal(isMissingColumnError({ code: 'PGRST204', message: 'schema cache' }), true, 'Teste 19a: PGRST204 deve ser detectado');
    assert.equal(isMissingColumnError({ code: '42703', message: 'column bridge_id does not exist' }), true, 'Teste 19b: 42703 deve ser detectado');
    assert.equal(isMissingColumnError({ code: '23503', message: 'foreign key violation' }), false, 'Teste 19c: 23503 não é coluna ausente');

    const uuidCompanyId = toUuid(companyId)!;
    const savedLeadId = `lead-uuid-company-${Date.now()}`;
    loadDb().leads.unshift({
      id: savedLeadId,
      company_id: uuidCompanyId,
      company_name: 'Boutique Teste UUID',
      contact_name: 'Ana',
      phone: '5586999443322',
      whatsapp: '5586999443322',
      email: '',
      address: '',
      neighborhood: '',
      city: 'Teresina',
      state: 'PI',
      niche: 'Roupas e acessórios',
      category: 'Moda',
      segment: 'servicos',
      current_website: '',
      website_status: 'nao_verificado',
      has_digital_menu: null,
      instagram: '',
      source_name: 'Teste',
      source_external_id: savedLeadId,
      status: 'novo',
      opportunity_score: 70,
      score_explanation: [],
      estimated_value: 250,
      notes: '',
      consent_status: 'pendente',
      consent_origin: '',
      consent_date: null,
      history: [],
      deleted_at: null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    persistDb();

    // Reabre lead pendente sem autorizar primeiro, depois autoriza ao reabrir
    const pendingConvRes = await startOrFindConversation({
      companyId,
      leadId: savedLeadId,
      actor: 'Operador Teste',
      authorizeContact: false,
    });
    assert.equal(pendingConvRes.ok, true, 'Teste 19d: Deve criar conversa para lead com company_id UUID');
    assert.equal(pendingConvRes.conversation?.status, 'aguardando_autorizacao');

    const authConvRes = await startOrFindConversation({
      companyId,
      leadId: savedLeadId,
      actor: 'Operador Teste',
      authorizeContact: true,
    });
    assert.equal(authConvRes.ok, true, 'Teste 19e: Reabrir com authorizeContact deve autorizar conversa existente');
    assert.equal(authConvRes.conversation?.id, pendingConvRes.conversation?.id);
    assert.equal(authConvRes.conversation?.consent_status, 'autorizado');
    assert.equal(authConvRes.conversation?.status, 'humano');

    const convLocalId = authConvRes.conversation!.id;
    const convUuidId = toUuid(convLocalId)!;

    const sendByLocalId = await sendWhatsAppMessage(
      {
        companyId,
        conversationId: convLocalId,
        senderType: 'human',
        body: 'Olá Ana, tudo bem?',
      },
      mockAblyFetchOk,
    );
    assert.equal(sendByLocalId.ok, true, 'Teste 19f: sendWhatsAppMessage por ID local não deve falhar com Conversa não encontrada');
    assert.equal(sendByLocalId.conversation?.id, convLocalId, 'Teste 19g: Retorno via Bridge deve incluir conversation');

    const sendByUuid = await sendWhatsAppMessage(
      {
        companyId: uuidCompanyId,
        conversationId: convUuidId,
        senderType: 'human',
        body: 'Segunda mensagem via UUID',
      },
      mockAblyFetchOk,
    );
    assert.equal(sendByUuid.ok, true, 'Teste 19h: sendWhatsAppMessage por company_id/conversation_id UUID deve encontrar a mesma conversa');
    assert.equal(
      filterMessagesByConversation(loadDb().messages, convLocalId).length >= 2,
      true,
      'Teste 19i: Ambas as mensagens devem permanecer no histórico da conversa',
    );
    assert.equal(
      Boolean(findConversationById(loadDb().conversations, companyId, convLocalId)),
      true,
      'Teste 19j: Conversa deve permanecer salva após envios',
    );

    // 20. Prevenção de mensagens duplicadas + janela móvel no Bridge + flags de envio imediato sem abrir o celular
    const beforeDedupCount = filterMessagesByConversation(loadDb().messages, convLocalId).length;
    const dupText = `Mensagem única anti-duplicação ${Date.now()}`;
    const firstSend = await sendWhatsAppMessage(
      {
        companyId,
        conversationId: convLocalId,
        senderType: 'human',
        body: dupText,
      },
      mockAblyFetchOk,
    );
    assert.equal(firstSend.ok, true, 'Teste 20a: Primeiro envio deve ter sucesso');
    const secondDupSend = await sendWhatsAppMessage(
      {
        companyId,
        conversationId: convLocalId,
        senderType: 'human',
        body: `  ${dupText}  `,
      },
      mockAblyFetchOk,
    );
    assert.equal(secondDupSend.ok, false, 'Teste 20b: Reenvio idêntico em menos de 15s deve ser bloqueado');
    assert.equal(secondDupSend.statusCode, 409, 'Teste 20c: Reenvio idêntico deve retornar status 409');
    assert.equal(
      filterMessagesByConversation(loadDb().messages, convLocalId).length,
      beforeDedupCount + 1,
      'Teste 20d: Apenas 1 mensagem deve ser gravada após tentativa duplicada',
    );

    const distinctSend = await sendWhatsAppMessage(
      {
        companyId,
        conversationId: convLocalId,
        senderType: 'human',
        body: `${dupText} (complemento)`,
      },
      mockAblyFetchOk,
    );
    assert.equal(distinctSend.ok, true, 'Teste 20e: Mensagem com texto diferente logo em seguida deve enviar normalmente');
    assert.equal(
      filterMessagesByConversation(loadDb().messages, convLocalId).length,
      beforeDedupCount + 2,
      'Teste 20f: Histórico deve conter as 2 mensagens distintas',
    );

    const lastCmd = (loadDb().whatsapp_commands || []).find(
      (c) => c.action === 'send_message' && c.payload?.text === `${dupText} (complemento)`,
    );
    assert.equal(Boolean(lastCmd), true, 'Teste 20g: Comando send_message deve estar registrado');
    assert.equal(lastCmd?.payload?.sendImmediate, true, 'Teste 20h: Payload deve sinalizar sendImmediate: true');
    assert.equal(lastCmd?.payload?.markOnline, true, 'Teste 20i: Payload deve sinalizar markOnline: true');
    assert.equal(lastCmd?.payload?.resolveJid, true, 'Teste 20j: Payload deve sinalizar resolveJid: true');
    assert.equal(lastCmd?.payload?.keepAlive, true, 'Teste 20k: Payload deve sinalizar keepAlive: true');

    const rollingDupText = `Comando janela móvel ${Date.now()}`;
    const cmdFirst = await dispatchBridgeCommand(
      {
        companyId,
        bridgeId: lastCmd?.bridge_id,
        action: 'send_message',
        payload: { to: '5586999443322', phone: '5586999443322', text: rollingDupText },
        idempotencyKey: `bucket-a-${Date.now()}`,
        actor: 'Operador Teste',
        allowWhenOffline: true,
      },
      mockAblyFetchOk,
    );
    assert.equal(cmdFirst.ok, true, `Teste 20l: Primeiro dispatchBridgeCommand deve ter sucesso (${cmdFirst.error || 'ok'})`);
    const cmdSecond = await dispatchBridgeCommand(
      {
        companyId,
        bridgeId: lastCmd?.bridge_id,
        action: 'send_message',
        payload: { to: '5586999443322', phone: '5586999443322', text: rollingDupText },
        idempotencyKey: `bucket-b-${Date.now()}`,
        actor: 'Operador Teste',
        allowWhenOffline: true,
      },
      mockAblyFetchOk,
    );
    assert.equal(cmdSecond.ok, false, 'Teste 20m: Segundo comando igual na janela móvel de 30s deve ser bloqueado mesmo com outra chave');
    assert.equal(cmdSecond.duplicate, true, 'Teste 20n: Comando duplicado na janela móvel deve retornar duplicate: true');

    // 21. Respostas inbound com @lid + remoteJidAlt, timestamp Unix em segundos, quotedMessageId e proteção do bridge.phone_number
    const origBridgePhone = loadDb().whatsapp_bridges?.find((b) => b.bridge_id === 'empresa-principal')?.phone_number || '';
    const lidTestDigits = '232113039999999';
    const lidEvt1 = await processBridgeWebhookEvent(
      {
        eventId: `evt-lid-alt-${Date.now()}`,
        bridgeId: 'empresa-principal',
        eventType: 'message_received',
        timestamp: 1798303269,
        data: {
          messageId: `wamid.lid.alt.${Date.now()}`,
          from: `${lidTestDigits}@lid`,
          remoteJidAlt: '558688744768@s.whatsapp.net',
          senderName: 'Cliente Teste LID',
          text: 'Resposta com remoteJidAlt',
          timestamp: '1798303269',
        },
      },
      {},
    );
    assert.equal(lidEvt1.ok, true, 'Teste 21a: Mensagem @lid com remoteJidAlt deve ser processada');
    assert.equal(lidEvt1.processedMessages, 1, 'Teste 21b: Deve registrar 1 mensagem inbound');
    const savedLidMsg1 = loadDb().messages.find((m) => m.body === 'Resposta com remoteJidAlt');
    assert.ok(savedLidMsg1, 'Teste 21c: Mensagem deve existir no banco');
    assert.match(
      String(savedLidMsg1.received_at || ''),
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
      'Teste 21d: received_at Unix em segundos deve ser convertido para ISO-8601',
    );
    assert.equal(
      loadDb().conversations.some((c) => c.whatsapp === lidTestDigits),
      false,
      'Teste 21e: Não deve criar conversa fantasma com número @lid quando remoteJidAlt existe',
    );
    const bridgeAfterInbound = loadDb().whatsapp_bridges?.find((b) => b.bridge_id === 'empresa-principal');
    assert.equal(
      bridgeAfterInbound?.phone_number || '',
      origBridgePhone,
      'Teste 21f: Evento message_received não deve sobrescrever bridge.phone_number',
    );

    const targetConvIdForLid = savedLidMsg1.conversation_id;
    const lidEvt2 = await processBridgeWebhookEvent(
      {
        eventId: `evt-lid-only-${Date.now()}`,
        bridgeId: 'empresa-principal',
        eventType: 'message_received',
        data: {
          messageId: `wamid.lid.only.${Date.now()}`,
          from: `${lidTestDigits}@lid`,
          senderName: 'Cliente Teste LID',
          text: 'Segunda resposta apenas com @lid',
        },
      },
      {},
    );
    assert.equal(lidEvt2.ok, true, 'Teste 21g: Mensagem @lid subsequente deve ser processada');
    const savedLidMsg2 = loadDb().messages.find((m) => m.body === 'Segunda resposta apenas com @lid');
    assert.equal(
      savedLidMsg2?.conversation_id,
      targetConvIdForLid,
      'Teste 21h: Mensagem @lid subsequente deve cair na mesma conversa mapeada',
    );

    console.log('21/21 cenários obrigatórios da integração WhatsApp Bridge passaram com sucesso.');
  } finally {
    // Restaura estado original em disco e variáveis de ambiente sem deixar resíduos de teste
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (hadDataFile && originalFileContent !== null) {
      fs.writeFileSync(DATA_FILE, originalFileContent, 'utf8');
    } else if (!hadDataFile && fs.existsSync(DATA_FILE)) {
      fs.unlinkSync(DATA_FILE);
    }
  }
}

runTests().catch((err) => {
  console.error('Falha nos testes do WhatsApp Bridge:', err);
  process.exit(1);
});
