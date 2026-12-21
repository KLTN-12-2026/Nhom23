require('dotenv').config({ quiet: true });
const { Kafka, logLevel } = require('kafkajs');

const requiredTopics = ['users-events', 'chat.new_message', 'log-events'];
const requested = process.argv.slice(2);
const topics = requested.length ? [...new Set(requested)] : requiredTopics;
const brokers = process.env.KAFKA_BROKERS?.split(',').map(value => value.trim()).filter(Boolean);

async function createWithConfluentRest(admin, missing) {
  const host = new URL(`https://${brokers[0]}`).hostname;
  const { clusterId } = await admin.describeCluster();
  if (!host.endsWith('.confluent.cloud') || !/^lkc-[a-z0-9]+$/.test(clusterId || '') || !process.env.KAFKA_API_KEY) {
    throw new Error('Confluent REST topic creation is unavailable for this cluster.');
  }
  const authorization = `Basic ${Buffer.from(`${process.env.KAFKA_API_KEY}:${process.env.KAFKA_API_SECRET}`).toString('base64')}`;
  for (const topic of missing) {
    const response = await fetch(`https://${host}/kafka/v3/clusters/${clusterId}/topics`, {
      method: 'POST',
      redirect: 'error',
      headers: { authorization, 'content-type': 'application/json' },
      body: JSON.stringify({ topic_name: topic, partitions_count: 1, replication_factor: 3 }),
    });
    if (!response.ok && response.status !== 409) throw new Error(`Confluent topic creation returned HTTP ${response.status}.`);
  }
}

async function main() {
  if (!brokers?.length) throw new Error('Set KAFKA_BROKERS in .env before creating topics.');
  if (topics.some(topic => !requiredTopics.includes(topic))) throw new Error('Unknown project topic.');
  if (Boolean(process.env.KAFKA_API_KEY) !== Boolean(process.env.KAFKA_API_SECRET)) {
    throw new Error('Set both KAFKA_API_KEY and KAFKA_API_SECRET, or neither for local Kafka.');
  }

  const admin = new Kafka({
    clientId: 'eshop-topic-setup',
    brokers,
    ssl: process.env.KAFKA_SSL !== 'false',
    sasl: process.env.KAFKA_API_KEY ? {
      mechanism: 'plain',
      username: process.env.KAFKA_API_KEY,
      password: process.env.KAFKA_API_SECRET,
    } : undefined,
    logLevel: logLevel.NOTHING,
  }).admin();

  try {
    await admin.connect();
    const existing = new Set(await admin.listTopics());
    const missing = topics.filter(topic => !existing.has(topic));
    if (missing.length) {
      try {
        await admin.createTopics({ topics: missing.map(topic => ({ topic })), waitForLeaders: true });
      } catch (error) {
        if (error.name !== 'KafkaJSConnectionClosedError') throw error;
        await createWithConfluentRest(admin, missing);
      }
      console.log(`Created topics: ${missing.join(', ')}`);
    } else {
      console.log('Requested topics already exist.');
    }
    const available = new Set(await admin.listTopics());
    if (topics.some(topic => !available.has(topic))) throw new Error('Some topics are not visible yet. Retry shortly.');
    console.log(`Topics available: ${topics.join(', ')}`);
  } finally {
    await admin.disconnect().catch(() => {});
  }
}

main().catch(error => {
  console.error(`Kafka topic setup failed (${error.name}): ${error.message}`);
  process.exitCode = 1;
});
