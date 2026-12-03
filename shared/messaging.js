// RabbitMQ helper: reconnecting connection, confirmed publishing, and consumers with
// retry + exponential backoff + dead-letter queue (Part 11 / ADR-002).
//
// Topology for every consumer queue Q:
//   Q          bound to topic exchange "sao.events"; dead-letters to "sao.dlx" with key Q
//   Q.retry    no consumer; messages wait there for their TTL, then go back to Q
//   Q.dlq      bound to "sao.dlx" with key Q; holds messages that failed for good
const amqp = require('amqplib');
const { validateEvent } = require('./validate');

const EXCHANGE = 'sao.events';
const DLX = 'sao.dlx';
const RETRY_DELAYS_MS = [1000, 5000, 25000]; // 3 retries, then the DLQ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Bus {
  constructor({ url, service }) {
    this.url = url;
    this.service = service;
    this.connected = false;
    this.consumers = [];
    this.conn = null;
    this.pubChannel = null;
    this.subChannel = null;
  }

  start() {
    this._connectLoop(); // never blocks start-up: services run even while the broker is down
    return this;
  }

  async _connectLoop() {
    let delay = 1000;
    for (;;) {
      try {
        this.conn = await amqp.connect(this.url);
        this.conn.on('error', (e) => log('error', 'broker_connection_error', { service: this.service, error: e.message }));
        this.conn.on('close', () => {
          this.connected = false;
          log('warn', 'broker_disconnected', { service: this.service });
          setTimeout(() => this._connectLoop(), 1000);
        });
        this.pubChannel = await this.conn.createConfirmChannel();
        this.subChannel = await this.conn.createChannel();
        await this.subChannel.prefetch(10);
        await this.pubChannel.assertExchange(EXCHANGE, 'topic', { durable: true });
        await this.pubChannel.assertExchange(DLX, 'direct', { durable: true });
        for (const c of this.consumers) await this._setupConsumer(c);
        this.connected = true;
        log('info', 'broker_connected', { service: this.service });
        return;
      } catch (err) {
        log('warn', 'broker_connect_failed', { service: this.service, retryInMs: delay, error: err.message });
        await sleep(delay);
        delay = Math.min(delay * 2, 30000);
      }
    }
  }

  // Publishes and waits for the broker's confirm. Throws if the broker is unavailable,
  // so callers (the outbox relay) keep the message and try again later.
  async publish(message) {
    if (!this.connected || !this.pubChannel) throw new Error('Broker not connected');
    const body = Buffer.from(JSON.stringify(message));
    await new Promise((resolve, reject) => {
      this.pubChannel.publish(
        EXCHANGE,
        message.eventType,
        body,
        {
          persistent: true,
          contentType: 'application/json',
          messageId: message.eventId,
          correlationId: message.correlationId,
          timestamp: Math.floor(Date.now() / 1000),
          appId: this.service,
        },
        (err) => (err ? reject(err) : resolve())
      );
    });
  }

  // Publishes many messages and waits for one broker confirm covering all of them (outbox relay).
  async publishBatch(messages) {
    if (!this.connected || !this.pubChannel) throw new Error('Broker not connected');
    for (const message of messages) {
      this.pubChannel.publish(EXCHANGE, message.eventType, Buffer.from(JSON.stringify(message)), {
        persistent: true,
        contentType: 'application/json',
        messageId: message.eventId,
        correlationId: message.correlationId,
        timestamp: Math.floor(Date.now() / 1000),
        appId: this.service,
      });
    }
    await this.pubChannel.waitForConfirms();
  }

  // handler(message) must be idempotent: it may see the same message more than once.
  consume(queue, routingKeys, handler) {
    const c = { queue, routingKeys, handler };
    this.consumers.push(c);
    if (this.connected) this._setupConsumer(c).catch((e) => log('error', 'consumer_setup_failed', { queue, error: e.message }));
  }

  async _setupConsumer({ queue, routingKeys, handler }) {
    const ch = this.subChannel;
    await ch.assertQueue(queue, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': DLX, 'x-dead-letter-routing-key': queue },
    });
    await ch.assertQueue(`${queue}.dlq`, { durable: true });
    await ch.bindQueue(`${queue}.dlq`, DLX, queue);
    await ch.assertQueue(`${queue}.retry`, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': '', 'x-dead-letter-routing-key': queue },
    });
    for (const key of routingKeys) await ch.bindQueue(queue, EXCHANGE, key);

    await ch.consume(queue, async (msg) => {
      if (!msg) return;
      let message;
      try {
        message = JSON.parse(msg.content.toString());
      } catch {
        log('error', 'poison_message', { queue, reason: 'not JSON' });
        return ch.nack(msg, false, false); // straight to the DLQ
      }
      const check = validateEvent(message);
      if (!check.ok) {
        // Bad data will not get better with retries: dead-letter it at once.
        log('error', 'poison_message', { queue, eventId: message.eventId, errors: check.errors });
        return ch.nack(msg, false, false);
      }
      try {
        await handler(message);
        ch.ack(msg);
      } catch (err) {
        const attempt = Number((msg.properties.headers || {})['x-retry-count'] || 0);
        if (attempt < RETRY_DELAYS_MS.length) {
          const delay = RETRY_DELAYS_MS[attempt];
          log('warn', 'handler_failed_retrying', { queue, eventId: message.eventId, attempt: attempt + 1, delayMs: delay, error: err.message });
          ch.sendToQueue(`${queue}.retry`, msg.content, {
            persistent: true,
            contentType: 'application/json',
            messageId: msg.properties.messageId,
            expiration: String(delay),
            headers: { ...(msg.properties.headers || {}), 'x-retry-count': attempt + 1 },
          });
          ch.ack(msg);
        } else {
          log('error', 'handler_failed_dead_lettered', { queue, eventId: message.eventId, error: err.message });
          ch.nack(msg, false, false);
        }
      }
    });
    log('info', 'consumer_ready', { queue, routingKeys });
  }
}

function log(level, event, fields) {
  console.log(JSON.stringify({ level, event, ...fields, at: new Date().toISOString() }));
}

module.exports = { Bus, EXCHANGE, DLX, RETRY_DELAYS_MS, log };
