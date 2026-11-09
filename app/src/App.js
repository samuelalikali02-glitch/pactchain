import { ethers } from 'ethers';
import {
  useEffect,
  useState,
  useCallback,
  useRef
} from 'react';
import Profile from './Profile';
import { supabase } from './supabaseClient';
import './App.css';
import Marketplace from './Marketplace';
import FactoryV3Artifact from './artifacts/contracts/EscrowFactoryV3.sol/EscrowFactoryV3';
import EscrowV3Artifact from './artifacts/contracts/EscrowV3.sol/EscrowV3';

import EscrowCard from './Escrow';
// ==================================================
// NETWORK CONFIGURATION — SEPOLIA TESTNET
// ==================================================
// PactChain's active frontend deployment is the existing V3 Sepolia
// deployment. This frontend build intentionally targets Sepolia only.

const NETWORK_NAME = 'Ethereum Sepolia';
const SEPOLIA_CHAIN_ID = 11155111;
const SEPOLIA_RPC_URL = process.env.REACT_APP_SEPOLIA_RPC_URL;

// Use the configured range and adaptively reduce it when the RPC provider
// rejects a request. Set this conservatively for the selected provider.
const CONFIGURED_LOG_CHUNK_SIZE = Number(process.env.REACT_APP_SEPOLIA_MAX_LOG_RANGE || 10);
const LOG_CHUNK_SIZE = Number.isFinite(CONFIGURED_LOG_CHUNK_SIZE)
  ? Math.max(1, Math.floor(CONFIGURED_LOG_CHUNK_SIZE))
  : 10;
const MIN_LOG_CHUNK_SIZE = 1;

const FACTORY_DEPLOYMENT_BLOCK = 12055904;

const FACTORY_V3_ADDRESS =
  '0x253445F6A239Bcad7bc638Cbf84c5Be8b1073ea0';

const PACTCHAIN_ARBITER_ADDRESS = ethers.utils.getAddress(
  '0x183964F944622477BbFb7c89E5a1cD8Fe44B1bb1'
);

const ETHERSCAN_BASE_URL = 'https://sepolia.etherscan.io';
// ==================================================
// NETWORK HELPERS
// ==================================================

function getSepoliaProvider() {
  if (!SEPOLIA_RPC_URL) {
    throw new Error(
      'Sepolia RPC URL is missing. Add REACT_APP_SEPOLIA_RPC_URL to app/.env.'
    );
  }

  return new ethers.providers.JsonRpcProvider(
    SEPOLIA_RPC_URL
  );
}
async function checkSepoliaNetwork(provider) {
  if (!provider) {
    throw new Error('Ethereum Sepolia provider is unavailable.');
  }

  const network = await provider.getNetwork();

  if (Number(network.chainId) !== SEPOLIA_CHAIN_ID) {
    throw new Error(
      'Unable to connect to Ethereum Sepolia. Check REACT_APP_SEPOLIA_RPC_URL in app/.env.'
    );
  }

  return network;
}
async function checkWalletNetwork(signer) {
  if (!signer) {
    throw new Error('Connect your wallet first.');
  }

  const network = await signer.provider.getNetwork();

  if (network.chainId !== SEPOLIA_CHAIN_ID) {
    throw new Error(
   `Please switch your wallet network to ${NETWORK_NAME} (chain ID ${SEPOLIA_CHAIN_ID}).`
    );
  }

  return network;
}

// ==================================================
// GENERAL HELPERS
// ==================================================

function shortenAddress(address) {
  if (!address) return '';

  return `${address.slice(0, 8)}...${address.slice(-6)}`;
}
function getProfileInitials(name) {
  const parts = (name || 'User')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  return (
    parts
      .slice(0, 2)
      .map(part => part[0].toUpperCase())
      .join('') || 'U'
  );
}
function formatETH(value, decimals = 6) {
  try {
    const formatted = ethers.utils.formatEther(value || '0');
    const [whole, fraction = ''] = formatted.split('.');

    return `${whole}.${fraction.padEnd(decimals, '0').slice(0, decimals)}`;
  } catch (error) {
    return `0.${'0'.repeat(decimals)}`;
  }
}

function getActivityDescription(item) {
  switch (item.type) {
    case 'Escrow Created':
      return 'A new escrow contract was created and funded.';

    case 'Payment Approved':
      return 'The arbiter approved payment to the beneficiary.';

    case 'Refund Requested':
      return 'The depositor requested a refund.';

    case 'Refund Completed':
      return 'The arbiter approved the refund to the depositor.';

    default:
      return 'Blockchain activity recorded.';
  }
}

// ==================================================
// CHUNKED EVENT READING
// ==================================================
function delay(ms) {
  return new Promise(resolve => window.setTimeout(resolve, ms));
}

// A small persistent scan cache prevents every dashboard refresh from
// replaying the complete Sepolia history. It is deliberately versioned so
// future scanner changes can invalidate old cache data safely.
const SCAN_CACHE_KEY = `pactchain:sepolia:${FACTORY_V3_ADDRESS.toLowerCase()}:event-cache:v4`;
const SCAN_CACHE_VERSION = 4;
const REORG_OVERLAP_BLOCKS = 5;
const RPC_MIN_INTERVAL_MS = 120;
const LIVE_SYNC_INTERVAL_MS = 12000;
let lastScannerRpcAt = 0;

function createEmptyScanCache() {
  return {
    version: SCAN_CACHE_VERSION,
    factoryAddress: FACTORY_V3_ADDRESS.toLowerCase(),
    deploymentBlock: FACTORY_DEPLOYMENT_BLOCK,
    factoryLogs: [],
    factoryCheckpoint: FACTORY_DEPLOYMENT_BLOCK - 1,
    escrowLogs: {},
    escrowCheckpoints: {},
    streamLogs: [],
    streamCheckpoint: FACTORY_DEPLOYMENT_BLOCK - 1,
    blockTimestamps: {}
  };
}

function readScanCache() {
  try {
    const raw = window.localStorage.getItem(SCAN_CACHE_KEY);
    if (!raw) return createEmptyScanCache();

    const parsed = JSON.parse(raw);
    if (
      parsed.version !== SCAN_CACHE_VERSION ||
      parsed.factoryAddress !== FACTORY_V3_ADDRESS.toLowerCase() ||
      Number(parsed.deploymentBlock) !== FACTORY_DEPLOYMENT_BLOCK
    ) {
      return createEmptyScanCache();
    }

    return {
      ...createEmptyScanCache(),
      ...parsed,
      // Keep per-escrow checkpoints for the single-address scanner.
      // Shared-stream data is not reused by this scanner.
      escrowLogs: parsed.escrowLogs || {},
      escrowCheckpoints: parsed.escrowCheckpoints || {},
      streamLogs: [],
      streamCheckpoint: FACTORY_DEPLOYMENT_BLOCK - 1,
      blockTimestamps: parsed.blockTimestamps || {}
    };
  } catch (error) {
    console.warn('PactChain scan cache could not be read:', error);
    return createEmptyScanCache();
  }
}

let scanCache = readScanCache();

function persistScanCache() {
  try {
    window.localStorage.setItem(SCAN_CACHE_KEY, JSON.stringify(scanCache));
  } catch (error) {
    // A full browser storage quota must not prevent blockchain reads.
    console.warn('PactChain scan cache could not be saved:', error);
  }
}

async function waitForScannerRpcSlot() {
  const now = Date.now();
  const wait = Math.max(0, RPC_MIN_INTERVAL_MS - (now - lastScannerRpcAt));
  if (wait) await delay(wait);
  lastScannerRpcAt = Date.now();
}

function getRpcErrorMessage(error) {
  return [
    error?.message,
    error?.error?.message,
    error?.data?.message,
    error?.error?.data?.message,
    error?.response?.data?.error?.message
  ].filter(Boolean).join(' ').toLowerCase();
}

function isRateLimitError(message) {
  return /429|too many requests|rate.?limit|throughput|quota exceeded/.test(message);
}

function isRangeLimitError(message) {
  return /block range|range limit|too many results|query returned more|response size|result set too large|eth_getlogs.*limit/.test(message);
}

function isPrunedHistoryError(message) {
  return /pruned history|historical data unavailable|missing trie node|historical state.*unavailable/.test(message);
}

function mergeLogs(existing, incoming) {
  const byId = new Map();
  [...(existing || []), ...(incoming || [])].forEach(log => {
    const id = `${String(log.transactionHash).toLowerCase()}-${Number(log.logIndex)}`;
    byId.set(id, log);
  });
  return [...byId.values()].sort((a, b) =>
    Number(a.blockNumber) - Number(b.blockNumber) ||
    Number(a.logIndex) - Number(b.logIndex)
  );
}

async function scanIncrementalLogs({
  provider,
  address,
  topics,
  fromBlock,
  toBlock,
  cacheType,
  cacheKey,
  onProgress,
  progressStage = 'Scanning blockchain events'
}) {
  if (toBlock < fromBlock) return [];

  const checkpointMap = cacheType === 'escrow'
    ? scanCache.escrowCheckpoints
    : null;
  const logMap = cacheType === 'escrow'
    ? scanCache.escrowLogs
    : null;

  const checkpoint = cacheType === 'factory'
    ? Number(scanCache.factoryCheckpoint)
    : cacheType === 'stream'
      ? Number(scanCache.streamCheckpoint ?? (fromBlock - 1))
      : Number(checkpointMap[cacheKey] ?? (fromBlock - 1));

  // Re-read a small tail to account for short chain reorganizations.
  const scanFrom = Math.max(fromBlock, checkpoint >= fromBlock
    ? checkpoint - REORG_OVERLAP_BLOCKS + 1
    : fromBlock);

  if (scanFrom > toBlock) {
    if (typeof onProgress === 'function') {
      onProgress({
        stage: progressStage,
        currentBlock: toBlock,
        targetBlock: toBlock,
        scannedBlocks: 1,
        totalBlocks: 1,
        percent: 100
      });
    }
    return cacheType === 'factory'
      ? scanCache.factoryLogs
      : cacheType === 'stream'
        ? scanCache.streamLogs
        : (logMap[cacheKey] || []);
  }

  const previousLogs = cacheType === 'factory'
    ? scanCache.factoryLogs
    : cacheType === 'stream'
      ? scanCache.streamLogs
      : (logMap[cacheKey] || []);

  // Replace cached logs in the re-scanned range rather than retaining events
  // from a possible short reorganization.
  let workingLogs = previousLogs.filter(log => Number(log.blockNumber) < scanFrom);
  let chunkSize = LOG_CHUNK_SIZE;
  let successfulChunksSincePersist = 0;
  const CACHE_PERSIST_INTERVAL_CHUNKS = 25;
  const totalBlocks = Math.max(1, toBlock - scanFrom + 1);

  if (typeof onProgress === 'function') {
    onProgress({
      stage: progressStage,
      currentBlock: scanFrom - 1,
      targetBlock: toBlock,
      scannedBlocks: 0,
      totalBlocks,
      percent: 0
    });
  }

  let cursor = scanFrom;
  while (cursor <= toBlock) {
    let endBlock = Math.min(cursor + chunkSize - 1, toBlock);
    let attempt = 0;
    let completed = false;

    while (!completed) {
  try {
    await waitForScannerRpcSlot();


   const logs = await provider.getLogs({
  address,
  fromBlock: cursor,
  toBlock: endBlock,
  topics
});

        workingLogs = mergeLogs(workingLogs, logs);
        completed = true;

        if (cacheType === 'factory') {
          scanCache.factoryLogs = workingLogs;
          scanCache.factoryCheckpoint = endBlock;
        } else if (cacheType === 'stream') {
          scanCache.streamLogs = workingLogs;
          scanCache.streamCheckpoint = endBlock;
        } else {
          scanCache.escrowLogs[cacheKey] = workingLogs;
          scanCache.escrowCheckpoints[cacheKey] = endBlock;
        }
        successfulChunksSincePersist += 1;
        if (successfulChunksSincePersist >= CACHE_PERSIST_INTERVAL_CHUNKS) {
          persistScanCache();
          successfulChunksSincePersist = 0;
        }

        if (typeof onProgress === 'function') {
          const scannedBlocks = Math.min(
            totalBlocks,
            Math.max(0, endBlock - scanFrom + 1)
          );
          onProgress({
            stage: progressStage,
            currentBlock: endBlock,
            targetBlock: toBlock,
            scannedBlocks,
            totalBlocks,
            percent: Math.min(100, Math.floor((scannedBlocks / totalBlocks) * 100))
          });
        }
      } catch (error) {
        const message = getRpcErrorMessage(error);

        if (isPrunedHistoryError(message)) {
          persistScanCache();
          throw new Error(
            'The configured Sepolia RPC cannot serve this historical log range (pruned history). Use an archive-capable Sepolia RPC endpoint in app/.env.'
          );
        }

        if (isRangeLimitError(message)) {
          if (chunkSize <= MIN_LOG_CHUNK_SIZE) {
            persistScanCache();
            throw new Error(
              `The Sepolia RPC rejected even a ${MIN_LOG_CHUNK_SIZE}-block log request at block ${cursor}. The provider may impose a response-size or address-filter limit; use another RPC endpoint or split the address query.`
            );
          }

          const previousChunkSize = chunkSize;
          const advertisedLimit = message.match(/(?:up to|max(?:imum)?(?: of)?)[^0-9]*(\d+)[^0-9]*block/i);
          const suggestedSize = advertisedLimit
            ? Number(advertisedLimit[1])
            : Math.floor(chunkSize / 2);
          chunkSize = Math.max(
            MIN_LOG_CHUNK_SIZE,
            Math.min(previousChunkSize - 1, suggestedSize)
          );
          console.warn(`PactChain RPC range limit: reducing log chunk from ${previousChunkSize} to ${chunkSize} blocks.`);
          endBlock = Math.min(cursor + chunkSize - 1, toBlock);
          attempt = 0;
          continue;
        }

        attempt += 1;
        if (attempt > 4) {
          persistScanCache();
          throw new Error(
            `Sepolia log scan failed for ${address} at blocks ${cursor}-${endBlock}: ${error.message || 'RPC request failed'}`
          );
        }

        const waitMs = isRateLimitError(message)
          ? Math.min(1500 * (2 ** (attempt - 1)), 12000)
          : Math.min(800 * attempt, 4000);
        console.warn(`PactChain RPC retry ${attempt}/4; waiting ${waitMs}ms.`);
        await delay(waitMs);
      }
    }

    cursor = endBlock + 1;
  }

  // Flush the final partial batch and guarantee the completed checkpoint is saved.
  persistScanCache();
  return workingLogs;
}

async function queryFilterInChunks(
  contract,
  filter,
  fromBlock = 0,
  toBlock = null,
  options = {}
) {
  const provider = contract.provider;
  const requestedEnd = toBlock === null
    ? await provider.getBlockNumber()
    : toBlock;
  if (requestedEnd < fromBlock) return [];

  const address = ethers.utils.getAddress(contract.address);
  const topics = filter.topics || [];
  const cacheKey = `${address.toLowerCase()}:${JSON.stringify(topics)}`;
  const logs = await scanIncrementalLogs({
    provider,
    address,
    topics,
    fromBlock,
    toBlock: requestedEnd,
    cacheType: address.toLowerCase() === FACTORY_V3_ADDRESS.toLowerCase()
      ? 'factory'
      : 'escrow',
    cacheKey,
    onProgress: options.onProgress,
    progressStage: options.progressStage || 'Scanning blockchain events'
  });

  return logs
    .filter(log => Number(log.blockNumber) >= fromBlock && Number(log.blockNumber) <= requestedEnd)
    .map(log => {
      const parsed = contract.interface.parseLog(log);
      return {
        ...log,
        args: parsed.args,
        event: parsed.name,
        eventSignature: parsed.signature
      };
    });
}

async function queryEscrowEventsInChunks(
  provider,
  escrowMetadata,
  topics,
  toBlock,
  onProgress
) {
  if (!escrowMetadata || escrowMetadata.size === 0) return [];

  const entries = [...escrowMetadata.values()]
    .filter(item => item && ethers.utils.isAddress(item.address))
    .map(item => ({
      ...item,
      address: ethers.utils.getAddress(item.address),
      blockNumber: Number(item.blockNumber)
    }))
    .sort((a, b) => a.blockNumber - b.blockNumber);

  if (entries.length !== escrowMetadata.size) {
    throw new Error('Factory history contains an invalid escrow address.');
  }

  if (entries.some(item =>
    !Number.isSafeInteger(item.blockNumber) || item.blockNumber < 0
  )) {
    throw new Error('Factory history contains an invalid escrow creation block.');
  }

  const allLogs = [];
  const topicFilter = [topics];

  // Scan each escrow separately. ethers v5 accepts one address string here;
  // passing an array causes INVALID_ARGUMENT ("invalid address or ENS name").
  // Each escrow has its own creation block and persistent checkpoint.
  for (let index = 0; index < entries.length; index += 1) {
    const escrow = entries[index];
    const cacheKey = `${escrow.address.toLowerCase()}:${JSON.stringify(topicFilter)}`;

    const logs = await scanIncrementalLogs({
      provider,
      address: escrow.address,
      topics: topicFilter,
      fromBlock: escrow.blockNumber,
      toBlock,
      cacheType: 'escrow',
      cacheKey,
      onProgress: progress => {
        if (typeof onProgress === 'function') {
          onProgress({
            ...progress,
            stage: `Scanning escrow activity (${index + 1}/${entries.length})`
          });
        }
      },
      progressStage: `Scanning escrow activity (${index + 1}/${entries.length})`
    });

    allLogs.push(...logs);
  }

  return mergeLogs([], allLogs);
}

// ==================================================
// UNIVERSAL WALLET DISCOVERY
// ==================================================

function identifyWallet(info = {}, provider) {
  const rdns = (info.rdns || '').toLowerCase();
  const name = (info.name || '').toLowerCase();

  if (rdns === 'io.metamask' || name.includes('metamask')) {
    return info.name || 'MetaMask';
  }

  if (
    rdns === 'com.trustwallet.app' ||
    name.includes('trust wallet')
  ) {
    return info.name || 'Trust Wallet';
  }

  if (rdns === 'io.rabby' || name.includes('rabby')) {
    return info.name || 'Rabby Wallet';
  }

  if (
    rdns.includes('coinbase') ||
    name.includes('coinbase')
  ) {
    return info.name || 'Coinbase Wallet';
  }

  if (name.includes('rainbow')) {
    return info.name || 'Rainbow';
  }

  if (name.includes('safe')) {
    return info.name || 'Safe Wallet';
  }

  if (provider?.isTrust || provider?.isTrustWallet) {
    return 'Trust Wallet';
  }

  if (provider?.isMetaMask) {
    return 'MetaMask';
  }

  return info.name || 'Injected Wallet';
}

function discoverWalletProviders() {
  return new Promise((resolve) => {
    const discovered = [];
    let finished = false;

    function addWallet(info = {}, provider) {
      if (
        !provider ||
        typeof provider.request !== 'function'
      ) {
        return;
      }

      if (
        discovered.some(
          (wallet) => wallet.provider === provider
        )
      ) {
        return;
      }

      const name = identifyWallet(info, provider);

      discovered.push({
        id:
          info.uuid ||
          `${name.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${discovered.length}`,
        name,
        rdns: info.rdns || '',
        icon: info.icon || '',
        provider
      });
    }

    function handleAnnouncement(event) {
      const detail = event.detail || {};

      if (detail.provider) {
        addWallet(detail.info || {}, detail.provider);
      }
    }

    function finishDiscovery() {
      if (finished) return;

      finished = true;

      window.removeEventListener(
        'eip6963:announceProvider',
        handleAnnouncement
      );

      const ethereum = window.ethereum;

      if (ethereum?.providers?.length) {
        ethereum.providers.forEach((provider) => {
          addWallet({}, provider);
        });
      }

      if (window.trustwallet?.request) {
        addWallet(
          {
            name: 'Trust Wallet',
            rdns: 'com.trustwallet.app'
          },
          window.trustwallet
        );
      }

      if (window.trustwallet?.ethereum?.request) {
        addWallet(
          {
            name: 'Trust Wallet',
            rdns: 'com.trustwallet.app'
          },
          window.trustwallet.ethereum
        );
      }

      if (ethereum?.request) {
        addWallet({}, ethereum);
      }

      resolve(discovered);
    }

    window.addEventListener(
      'eip6963:announceProvider',
      handleAnnouncement
    );

    window.dispatchEvent(
      new Event('eip6963:requestProvider')
    );

    setTimeout(finishDiscovery, 1500);
  });
}
// ==================================================
// COMBINED ESCROW + TRANSACTION HISTORY DISCOVERY
// ==================================================

async function discoverBlockchainData(onProgress) {
  onProgress?.({ stage: 'Connecting to Ethereum Sepolia', percent: 0 });
  const provider = getSepoliaProvider();

  await checkSepoliaNetwork(provider);

  const latestBlock = await provider.getBlockNumber();
  onProgress?.({
    stage: 'Preparing blockchain scan',
    percent: 0,
    currentBlock: FACTORY_DEPLOYMENT_BLOCK,
    targetBlock: latestBlock
  });

  const factory = new ethers.Contract(
    FACTORY_V3_ADDRESS,
    FactoryV3Artifact.abi,
    provider
  );

  // 1. Discover all deployed V3 escrows.
  const createdEvents = await queryFilterInChunks(
    factory,
    factory.filters.EscrowCreated(),
    FACTORY_DEPLOYMENT_BLOCK,
    latestBlock,
    {
      onProgress,
      progressStage: 'Discovering escrow deployments'
    }
  );

  // 2. Build a lookup of escrow metadata.
  const escrowMetadata = new Map();

  for (const event of createdEvents) {
    const args = event.args;
    const address = args.escrowAddress.toLowerCase();

    escrowMetadata.set(address, {
      address: args.escrowAddress,
      depositor: args.depositor,
      arbiter: args.arbiter,
      beneficiary: args.beneficiary,
      amount: args.amount.toString(),
      transactionHash: event.transactionHash,
      blockNumber: event.blockNumber,
      logIndex: event.logIndex
    });
  }


  // 3. Prepare the three event topics.
  const escrowInterface = new ethers.utils.Interface(
    EscrowV3Artifact.abi
  );

  const eventTypes = {
    [escrowInterface.getEventTopic('Approved').toLowerCase()]:
      'Payment Approved',

    [escrowInterface.getEventTopic('RefundRequested').toLowerCase()]:
      'Refund Requested',

    [escrowInterface.getEventTopic('Refunded').toLowerCase()]:
      'Refund Completed'
  };

  const eventTopics = Object.keys(eventTypes);

  // 4. Read all discovered escrow activity through one shared event stream.
  let escrowLogs = [];

if (escrowMetadata.size > 0) {
  escrowLogs = await queryEscrowEventsInChunks(
    provider,
    escrowMetadata,
    eventTopics,
    latestBlock,
    onProgress
  );
}

  // 5. Build the history from factory and escrow events.
  const historyItems = [];

  for (const event of createdEvents) {
    const args = event.args;

    historyItems.push({
      type: 'Escrow Created',
      version: 'V3',
      address: args.escrowAddress,
      depositor: args.depositor,
      beneficiary: args.beneficiary,
      arbiter: args.arbiter,
      amount: args.amount.toString(),
      transactionHash: event.transactionHash,
      blockNumber: event.blockNumber,
      logIndex: event.logIndex
    });
  }

  for (const log of escrowLogs) {
    const metadata = escrowMetadata.get(
      log.address.toLowerCase()
    );

    if (!metadata) continue;

    const topic = log.topics[0].toLowerCase();
    const eventType = eventTypes[topic];

    if (!eventType) continue;

    const parsedEvent = escrowInterface.parseLog(log);

    historyItems.push({
      type: eventType,
      version: 'V3',
      address: metadata.address,
      depositor: metadata.depositor,
      beneficiary: metadata.beneficiary,
      arbiter: metadata.arbiter,
      amount: parsedEvent.args.amount
        ? parsedEvent.args.amount.toString()
        : null,
      transactionHash: log.transactionHash,
      blockNumber: log.blockNumber,
      logIndex: log.logIndex
    });
  }

  onProgress?.({
    stage: 'Preparing transaction history and timestamps',
    percent: 0,
    currentBlock: latestBlock,
    targetBlock: latestBlock
  });

  // 6. Fetch and cache block timestamps BEFORE constructing escrows.
  // This ensures both escrow cards and transaction history have accurate
  // blockchain timestamps.

  const uniqueBlockNumbers = [
    ...new Set(historyItems.map(item => item.blockNumber))
  ];

  const blockCache = new Map();
  const missingBlockNumbers = [];

  for (const blockNumber of uniqueBlockNumbers) {
    const cachedTimestamp =
      scanCache.blockTimestamps?.[String(blockNumber)];

    if (
      Number.isFinite(Number(cachedTimestamp)) &&
      Number(cachedTimestamp) > 0
    ) {
      blockCache.set(blockNumber, {
        number: blockNumber,
        timestamp: Number(cachedTimestamp)
      });
    } else {
      missingBlockNumbers.push(blockNumber);
    }
  }

  onProgress?.({
    stage: 'Loading transaction timestamps',
    percent: 0,
    currentBlock: latestBlock,
    targetBlock: latestBlock
  });

  const fetchedBlocks = await mapWithConcurrency(
    missingBlockNumbers,
    4,
    async blockNumber => {
      const block = await provider.getBlock(blockNumber);

      if (block?.timestamp) {
        scanCache.blockTimestamps =
          scanCache.blockTimestamps || {};

        scanCache.blockTimestamps[String(blockNumber)] =
          block.timestamp;
      }

      return [blockNumber, block];
    },
    (completed, total) => onProgress?.({
      stage: 'Loading transaction timestamps',
      percent: total === 0 ? 100 : Math.floor((completed / total) * 100),
      currentBlock: latestBlock,
      targetBlock: latestBlock
    })
  );

  for (const [blockNumber, block] of fetchedBlocks) {
    blockCache.set(blockNumber, block);
  }

  if (fetchedBlocks.length > 0) {
    persistScanCache();
  }

  onProgress?.({
    stage: 'Loading escrow contract states',
    percent: 0,
    currentBlock: latestBlock,
    targetBlock: latestBlock
  });

  // 7. Read escrow state with bounded concurrency.
  async function mapWithConcurrency(items, limit, worker, onItemComplete) {
    const results = new Array(items.length);
    let nextIndex = 0;
    let completedCount = 0;

    if (items.length === 0) {
      onItemComplete?.(0, 0);
      return results;
    }

    async function runWorker() {
      while (true) {
        const index = nextIndex++;

        if (index >= items.length) return;

        results[index] = await worker(items[index], index);
        completedCount += 1;
        onItemComplete?.(completedCount, items.length);
      }
    }

    const workerCount = Math.min(
      Math.max(1, limit),
      items.length
    );

    await Promise.all(
      Array.from({ length: workerCount }, () => runWorker())
    );

    return results;
  }

  const escrowEntries = [...escrowMetadata.values()];

  const escrows = await mapWithConcurrency(
    escrowEntries,
    3,
    async metadata => {
      const escrow = new ethers.Contract(
        metadata.address,
        EscrowV3Artifact.abi,
        provider
      );

      const [
        isApproved,
        refundRequested,
        isRefunded,
        balance
      ] = await Promise.all([
        escrow.isApproved(),
        escrow.refundRequested(),
        escrow.isRefunded(),
        provider.getBalance(metadata.address)
      ]);

      const createdBlock = blockCache.get(metadata.blockNumber);

      return {
        address: metadata.address,
        depositor: metadata.depositor,
        arbiter: metadata.arbiter,
        beneficiary: metadata.beneficiary,
        value: metadata.amount,
        balance: balance.toString(),
        isApproved,
        refundRequested,
        isRefunded,
        version: 'V3',
        networkAvailable: true,
        createdBlockNumber: metadata.blockNumber,
        createdLogIndex: metadata.logIndex,
        createdTimestamp: createdBlock?.timestamp || null
      };
    },
    (completed, total) => onProgress?.({
      stage: 'Loading escrow contract states',
      percent: total === 0 ? 100 : Math.floor((completed / total) * 100),
      currentBlock: latestBlock,
      targetBlock: latestBlock
    })
  );

  // 8. Format transaction history.
  const completeHistory = historyItems.map(item => {
    const block = blockCache.get(item.blockNumber);

    const timestamp = block?.timestamp || null;

    return {
      ...item,
      timestamp,
      date: timestamp
        ? new Date(timestamp * 1000).toLocaleString('en-GB', {
            day: '2-digit',
            month: 'long',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: 'Africa/Lagos'
          })
        : 'Timestamp unavailable',
      amountETH: item.amount
        ? ethers.utils.formatEther(item.amount)
        : null
    };
  });

  completeHistory.sort(
    (a, b) =>
      b.blockNumber - a.blockNumber ||
      b.logIndex - a.logIndex
  );
  
  onProgress?.({
    stage: 'Blockchain data synchronised',
    percent: 100,
    currentBlock: latestBlock,
    targetBlock: latestBlock
  });

  return {
    escrows,
    history: completeHistory
  };
}
// ==================================================
// DATE AND TIME HELPERS (NIGERIA / WAT)
// ==================================================

function formatWATDateTime(timestamp) {
  if (!timestamp) return 'Timestamp unavailable';

  return new Date(timestamp * 1000).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone: 'Africa/Lagos'
  });
}

function getWATDateKey(timestamp) {
  if (!timestamp) return null;

  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date(timestamp * 1000));

  const year = parts.find(part => part.type === 'year').value;
  const month = parts.find(part => part.type === 'month').value;
  const day = parts.find(part => part.type === 'day').value;

  return `${year}-${month}-${day}`;
}

function matchesDateFilter(timestamp, filter, dateFrom, dateTo) {
  if (filter === 'all') return true;

  const dateKey = getWATDateKey(timestamp);

  if (!dateKey) return false;

  if (filter === 'today') {
    const today = getWATDateKey(Date.now() / 1000);
    return dateKey === today;
  }

  if (filter === 'month') {
    const today = getWATDateKey(Date.now() / 1000);
    return dateKey.slice(0, 7) === today.slice(0, 7);
  }

  if (filter === 'year') {
    const today = getWATDateKey(Date.now() / 1000);
    return dateKey.slice(0, 4) === today.slice(0, 4);
  }

  if (filter === 'custom') {
    if (dateFrom && dateKey < dateFrom) return false;
    if (dateTo && dateKey > dateTo) return false;
    return true;
  }

  return true;
}

// ==================================================
// TRANSACTION HISTORY
// ==================================================


function TransactionHistory({
  history,
  loading,
  onRefresh
}) {
  const [transactionSearch, setTransactionSearch] = useState('');
  const [transactionDateFilter, setTransactionDateFilter] = useState('all');
  const [transactionDateFrom, setTransactionDateFrom] = useState('');
  const [transactionDateTo, setTransactionDateTo] = useState('');

  const filteredHistory = history.filter((item) => {
    const query = transactionSearch.trim().toLowerCase();

    if (query) {
      const searchableFields = [
        item.type,
        item.version,
        item.address,
        item.depositor,
        item.beneficiary,
        item.arbiter,
        item.transactionHash,
        item.blockNumber,
        item.amountETH
      ];

      const matchesSearch = searchableFields.some((field) =>
        String(field ?? '').toLowerCase().includes(query)
      );

      if (!matchesSearch) return false;
    }

    return matchesDateFilter(
      item.timestamp,
      transactionDateFilter,
      transactionDateFrom,
      transactionDateTo
    );
  });

  const clearTransactionFilters = () => {
    setTransactionSearch('');
    setTransactionDateFilter('all');
    setTransactionDateFrom('');
    setTransactionDateTo('');
  };

  return (
    <section className="history-section">
      <div className="history-header-row">
        <details className="history-foldable">
          <summary className="history-summary">
            <div>
              <span className="eyebrow">
                BLOCKCHAIN ACTIVITY
              </span>

              <h2>PactChain Transaction History</h2>

              <p>
                {history.length} activity event
                {history.length === 1 ? '' : 's'} recorded on Sepolia V3.
              </p>
            </div>

            <span
              className="history-toggle-icon"
              aria-hidden="true"
            >
              +
            </span>
          </summary>

          <div className="history-content">
            <div className="transaction-filter-controls">
              <div className="transaction-search-group">
                <label htmlFor="transaction-search">
                  Search Transactions
                </label>

                <input
                  id="transaction-search"
                  type="text"
                  placeholder="Search hash, address, event, block or amount..."
                  value={transactionSearch}
                  onChange={(event) =>
                    setTransactionSearch(event.target.value)
                  }
                />
              </div>

              <div>
                <label htmlFor="transaction-date-filter">
                  Date Range
                </label>

                <select
                  id="transaction-date-filter"
                  value={transactionDateFilter}
                  onChange={(event) =>
                    setTransactionDateFilter(event.target.value)
                  }
                >
                  <option value="all">All Time</option>
                  <option value="today">Today</option>
                  <option value="month">This Month</option>
                  <option value="year">This Year</option>
                  <option value="custom">Custom Date Range</option>
                </select>
              </div>

              {transactionDateFilter === 'custom' && (
                <>
                  <div>
                    <label htmlFor="transaction-date-from">
                      From
                    </label>

                    <input
                      id="transaction-date-from"
                      type="date"
                      value={transactionDateFrom}
                      onChange={(event) =>
                        setTransactionDateFrom(event.target.value)
                      }
                    />
                  </div>

                  <div>
                    <label htmlFor="transaction-date-to">
                      To
                    </label>

                    <input
                      id="transaction-date-to"
                      type="date"
                      value={transactionDateTo}
                      min={transactionDateFrom || undefined}
                      onChange={(event) =>
                        setTransactionDateTo(event.target.value)
                      }
                    />
                  </div>
                </>
              )}

              <div className="transaction-filter-actions">
                <span>
                  Showing {filteredHistory.length} of {history.length} transactions
                </span>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={clearTransactionFilters}
                >
                  Clear Filters
                </button>
              </div>
            </div>

            {loading && history.length === 0 && (
              <p>Loading transaction history...</p>
            )}

            {!loading && history.length === 0 && (
              <p>No transactions found yet.</p>
            )}

            {filteredHistory.length === 0 && history.length > 0 && (
              <p>No transactions match your search or date filters.</p>
            )}

            {filteredHistory.map((item) => (
              <article
                className="history-item"
                key={`${item.transactionHash}-${item.logIndex}`}
              >
                <div className="history-title">
                  <h3>{item.type}</h3>

                  <span className="version-tag v3">
                    {item.version}
                  </span>
                </div>

                <p>{getActivityDescription(item)}</p>

                {item.amountETH !== null && (
                  <p>
                    <strong>Amount:</strong> {item.amountETH} ETH
                  </p>
                )}

                <p>
                  <strong>Contract:</strong>{' '}
                  <a
                    href={`${ETHERSCAN_BASE_URL}/address/${item.address}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {shortenAddress(item.address)}
                  </a>
                </p>

                <p>
                  <strong>Depositor:</strong>{' '}
                  {shortenAddress(item.depositor)}
                </p>

                <p>
                  <strong>Arbiter:</strong>{' '}
                  {shortenAddress(item.arbiter)}
                </p>

                <p>
                  <strong>Beneficiary:</strong>{' '}
                  {shortenAddress(item.beneficiary)}
                </p>

                <p>
                  <strong>Transaction Hash:</strong>
                </p>

                <a
                  className="transaction-hash"
                  href={`${ETHERSCAN_BASE_URL}/tx/${item.transactionHash}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {item.transactionHash}
                </a>

                <p>
                  <strong>Block:</strong> {item.blockNumber}
                </p>

                <p>
                  <strong>Date:</strong> {item.date}
                </p>
              </article>
            ))}
          </div>
        </details>

        <button
          type="button"
          className="secondary-button history-refresh"
          onClick={onRefresh}
          disabled={loading}
        >
          {loading ? 'Refreshing...' : 'Refresh History'}
        </button>
      </div>
    </section>
  );
}


// ==================================================
// MAIN APP
// ==================================================

function App() {
  const [escrows, setEscrows] = useState([]);
  const [history, setHistory] = useState([]);

  const [account, setAccount] = useState('');
  const [signer, setSigner] = useState(null);

  // PROFILE DISPLAY
  const [profileDisplayName, setProfileDisplayName] = useState('');
  const [profileAvatarUrl, setProfileAvatarUrl] = useState('');

  const [wallets, setWallets] = useState([]);
  const [selectedWallet, setSelectedWallet] = useState('');
  const [showWalletModal, setShowWalletModal] = useState(false);

  const [activeSection, setActiveSection] = useState('overview');
// ESCROW CONTRACT FILTERS
const [escrowView, setEscrowView] = useState('all');
const [statusFilter, setStatusFilter] = useState('all');
const [searchQuery, setSearchQuery] = useState('');
const [sortOrder, setSortOrder] = useState('newest');

const [roleFilter, setRoleFilter] = useState('all');
const [escrowDateFilter, setEscrowDateFilter] = useState('all');
const [escrowDateFrom, setEscrowDateFrom] = useState('');
const [escrowDateTo, setEscrowDateTo] = useState('');

  const [walletError, setWalletError] = useState('');
  const [historyError, setHistoryError] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingContracts, setLoadingContracts] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [scanProgress, setScanProgress] = useState({
    stage: 'Connecting to Sepolia',
    percent: 0,
    currentBlock: null,
    targetBlock: null
  });
  const [connectingWallet, setConnectingWallet] = useState(false);

  const walletProviderRef = useRef(null);
  const walletListenersRef = useRef(null);

  const [pendingActions, setPendingActions] = useState({});
  const pendingActionsRef = useRef(new Set());
  const blockchainRefreshPromiseRef = useRef(null);

  const [formData, setFormData] = useState({
    beneficiary: '',
    eth: ''
  });

  // ==================================================
  // GLOBAL DASHBOARD STATISTICS
  // ==================================================

  const completedPayments = escrows.filter(
    (escrow) => escrow.isApproved
  ).length;

  const completedRefunds = escrows.filter(
    (escrow) => escrow.isRefunded
  ).length;

  const awaitingDecisions = escrows.filter(
    (escrow) =>
      !escrow.isApproved &&
      !escrow.isRefunded &&
      ethers.BigNumber.from(escrow.balance || '0').gt(0)
  ).length;

  const totalEscrowValue = escrows.reduce(
    (total, escrow) =>
      total.add(
        ethers.BigNumber.from(escrow.value || '0')
      ),
    ethers.BigNumber.from('0')
  );

  const totalEscrowValueETH = formatETH(
    totalEscrowValue.toString()
  );

  // ==================================================
  // PERSONAL WALLET STATISTICS
  // ==================================================

  const normalizedAccount = account
    ? account.toLowerCase()
    : '';

  const myEscrows = normalizedAccount
    ? escrows.filter((escrow) => {
        const depositor = (escrow.depositor || '').toLowerCase();
        const beneficiary = (escrow.beneficiary || '').toLowerCase();

        return (
          depositor === normalizedAccount ||
          beneficiary === normalizedAccount
        );
      })
    : [];

  const myCreatedEscrows = myEscrows.filter(
    (escrow) =>
      (escrow.depositor || '').toLowerCase() === normalizedAccount
  );

const myReceivedEscrows = myEscrows.filter(
    (escrow) =>
      (escrow.beneficiary || '').toLowerCase() === normalizedAccount
  );

  const myDeposits = myCreatedEscrows.reduce(
    (total, escrow) =>
      total.add(
        ethers.BigNumber.from(escrow.value || '0')
      ),
    ethers.BigNumber.from('0')
  );

  const myRefunds = myCreatedEscrows
    .filter((escrow) => escrow.isRefunded)
    .reduce(
      (total, escrow) =>
        total.add(
          ethers.BigNumber.from(escrow.value || '0')
        ),
      ethers.BigNumber.from('0')
    );

  const myPaymentsReceived = myReceivedEscrows
    .filter((escrow) => escrow.isApproved)
    .reduce(
      (total, escrow) =>
        total.add(
          ethers.BigNumber.from(escrow.value || '0')
        ),
      ethers.BigNumber.from('0')
    );

  const myDepositsETH = formatETH(myDeposits.toString());
  const myRefundsETH = formatETH(myRefunds.toString());

  const myPaymentsReceivedETH = formatETH(
    myPaymentsReceived.toString()
  );

  // ==================================================
  // ESCROW CONTRACT FILTERING AND SORTING
  // ==================================================

 const filteredEscrows = escrows
  .filter((escrow) => {
    // 1. Agreement view: All or Mine
    if (escrowView === 'mine') {
      if (!normalizedAccount) return false;

      const depositor = (escrow.depositor || '').toLowerCase();
      const beneficiary = (escrow.beneficiary || '').toLowerCase();

      if (
        depositor !== normalizedAccount &&
        beneficiary !== normalizedAccount
      ) {
        return false;
      }
    }
    // 2. Role filter
   if (roleFilter !== 'all') {
  if (!normalizedAccount) return false;

  let roleAddress = '';

  if (roleFilter === 'depositor') {
    roleAddress = escrow.depositor || '';
  } else if (roleFilter === 'beneficiary') {
    roleAddress = escrow.beneficiary || '';
  } else if (roleFilter === 'arbiter') {
    roleAddress = escrow.arbiter || '';
  }

  if (
    roleAddress.trim().toLowerCase() !==
    normalizedAccount.trim().toLowerCase()
  ) {
    return false;
  }
}
    // 3. Status filter
    let escrowStatus = 'active';

    if (escrow.isRefunded) {
      escrowStatus = 'refunded';
    } else if (escrow.isApproved) {
      escrowStatus = 'released';
    } else if (escrow.refundRequested) {
      escrowStatus = 'refund-requested';
    }

    if (
      statusFilter !== 'all' &&
      statusFilter !== escrowStatus
    ) {
      return false;
    }

    // 4. Creation date filter
    if (
      !matchesDateFilter(
        escrow.createdTimestamp,
        escrowDateFilter,
        escrowDateFrom,
        escrowDateTo
      )
    ) {
      return false;
    }

    // 5. Search filter
    const query = searchQuery.trim().toLowerCase();

    if (query) {
      const searchableFields = [
        escrow.address,
        escrow.depositor,
        escrow.beneficiary,
        escrow.arbiter,
        escrow.createdBlockNumber,
        escrow.value
      ];

      const matches = searchableFields.some((field) =>
        String(field ?? '').toLowerCase().includes(query)
      );

      if (!matches) return false;
    }

    return true;
  })
  .sort((a, b) => {
    // 6. Amount sorting
    if (
      sortOrder === 'amount-high' ||
      sortOrder === 'amount-low'
    ) {
      const amountA = ethers.BigNumber.from(a.value || '0');
      const amountB = ethers.BigNumber.from(b.value || '0');

      if (amountA.eq(amountB)) return 0;

      if (sortOrder === 'amount-high') {
        return amountA.gt(amountB) ? -1 : 1;
      }

      return amountA.lt(amountB) ? -1 : 1;
    }

    // 7. Newest / oldest sorting
    const blockA = Number(a.createdBlockNumber || 0);
    const blockB = Number(b.createdBlockNumber || 0);

    const logA = Number(a.createdLogIndex || 0);
    const logB = Number(b.createdLogIndex || 0);

    const comparison = blockA - blockB || logA - logB;

    return sortOrder === 'newest'
      ? -comparison
      : comparison;
  });

  // ==================================================
  // INITIAL WALLET DISCOVERY
  // ==================================================

  useEffect(() => {
    let active = true;

    discoverWalletProviders()
      .then((foundWallets) => {
        if (active) {
          setWallets(foundWallets);
        }
      })
      .catch((error) => {
        console.error('Wallet discovery failed:', error);
      });

    return () => {
      active = false;
    };
  }, []);

  function updateForm(field, value) {
    setFormData((previous) => ({
      ...previous,
      [field]: value
    }));
  }

  async function runEscrowAction(address, label, action) {
    const key = address.toLowerCase();

    if (pendingActionsRef.current.has(key)) {
      return;
    }

    pendingActionsRef.current.add(key);

    setPendingActions((previous) => ({
      ...previous,
      [key]: label
    }));

    try {
      await action();
    } finally {
      pendingActionsRef.current.delete(key);

      setPendingActions((previous) => {
        const updated = { ...previous };
        delete updated[key];
        return updated;
      });
    }
  }
    // ==================================================
  // SUPABASE PROFILE SYNCHRONIZATION
  // ==================================================

  useEffect(() => {
    let active = true;

    async function loadUserProfile(user) {
      if (!user) {
        if (active) {
          setProfileDisplayName('');
          setProfileAvatarUrl('');
        }

        return;
      }

      const { data, error } = await supabase
        .from('profiles')
        .select('display_name, avatar_url')
        .eq('id', user.id)
        .maybeSingle();

      if (error) {
        console.error('Profile loading failed:', error);
        return;
      }

      if (!active) return;

      setProfileDisplayName(data?.display_name || '');
      setProfileAvatarUrl(data?.avatar_url || '');
    }

    supabase.auth.getUser()
      .then(({ data, error }) => {
        if (error) {
          console.error('Authentication check failed:', error);
          return;
        }

        return loadUserProfile(data.user);
      })
      .catch((error) => {
        console.error('Profile authentication check failed:', error);
      });

    const {
      data: { subscription }
    } = supabase.auth.onAuthStateChange((_event, session) => {
      // Defer the profile query until after the auth callback.
      Promise.resolve().then(() => {
        if (active) {
          loadUserProfile(session?.user || null);
        }
      });
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // ==================================================
  // WALLET CONNECTION
  // ==================================================

  async function connectWallet(wallet) {
    try {
      setConnectingWallet(true);
      setWalletError('');

      if (!wallet?.provider) {
        throw new Error(
          'Selected wallet provider is unavailable.'
        );
      }

      const injectedProvider = wallet.provider;

      const accounts = await injectedProvider.request({
        method: 'eth_requestAccounts'
      });

      if (!accounts || accounts.length === 0) {
        throw new Error(
          'No wallet account was returned.'
        );
      }

      const web3Provider = new ethers.providers.Web3Provider(
        injectedProvider,
        'any'
      );

      const selectedAccount = ethers.utils.getAddress(
        accounts[0]
      );

      const old = walletListenersRef.current;

      if (old?.provider?.removeListener) {
        old.provider.removeListener(
          'accountsChanged',
          old.accountsChanged
        );

        old.provider.removeListener(
          'chainChanged',
          old.chainChanged
        );
      }

      const accountsChanged = (newAccounts) => {
        if (!newAccounts || newAccounts.length === 0) {
          setAccount('');
          setSigner(null);
          setSelectedWallet('');

          setWalletError(
            'Wallet disconnected or account access was revoked.'
          );

          return;
        }

        try {
          const nextAccount = ethers.utils.getAddress(
            newAccounts[0]
          );

          setAccount(nextAccount);
          setSigner(web3Provider.getSigner(nextAccount));
          setWalletError('');
        } catch (error) {
          setWalletError(
            'The wallet returned an invalid account.'
          );
        }
      };

      const chainChanged = (chainId) => {
        const numericChainId = Number.parseInt(
          chainId,
          16
        );

        if (numericChainId !== SEPOLIA_CHAIN_ID) {
          setSigner(null);

          setWalletError(
            'Your wallet is not connected to Ethereum Sepolia. Switch to Sepolia Testnet (chain ID 11155111) to use PactChain.'
          );
        } else {
          setSigner(web3Provider.getSigner(selectedAccount));
          setWalletError('');
        }
      };

      if (injectedProvider.on) {
        injectedProvider.on(
          'accountsChanged',
          accountsChanged
        );

        injectedProvider.on(
          'chainChanged',
          chainChanged
        );
      }

      walletListenersRef.current = {
        provider: injectedProvider,
        accountsChanged,
        chainChanged
      };

      walletProviderRef.current = injectedProvider;

      setAccount(selectedAccount);
      setSigner(web3Provider.getSigner(selectedAccount));
      setSelectedWallet(wallet.name);

      const chainId = await injectedProvider.request({
        method: 'eth_chainId'
      });

      if (
        Number.parseInt(chainId, 16) !== SEPOLIA_CHAIN_ID
      ) {
        setSigner(null);

        setWalletError(
          'Wallet connected, but it is not on Ethereum Sepolia. Switch to Sepolia Testnet (chain ID 11155111) before creating or managing escrows.'
        );
      }

      console.log(
        `${wallet.name} connected:`,
        selectedAccount
      );

      return true;
    } catch (error) {
      console.error('Wallet connection failed:', error);

      setWalletError(
        error.code === 4001
          ? 'Wallet connection was rejected.'
          : error.message || 'Unable to connect wallet.'
      );

      return false;
    } finally {
      setConnectingWallet(false);
    }
  }

  function disconnectWallet() {
    const old = walletListenersRef.current;

    if (old?.provider?.removeListener) {
      old.provider.removeListener(
        'accountsChanged',
        old.accountsChanged
      );

      old.provider.removeListener(
        'chainChanged',
        old.chainChanged
      );
    }

    walletListenersRef.current = null;
    walletProviderRef.current = null;

    setAccount('');
    setSigner(null);
    setSelectedWallet('');
    setWalletError('');
  }

  useEffect(() => {
    return () => {
      const old = walletListenersRef.current;

      if (old?.provider?.removeListener) {
        old.provider.removeListener(
          'accountsChanged',
          old.accountsChanged
        );

        old.provider.removeListener(
          'chainChanged',
          old.chainChanged
        );
      }
    };
  }, []);
    async function openWalletSelector() {
    setWalletError('');
    setConnectingWallet(true);

    try {
      const foundWallets = await discoverWalletProviders();

      setWallets(foundWallets);
      setShowWalletModal(true);

      if (foundWallets.length === 0) {
        setWalletError(
          'No compatible browser wallets detected. Enable a wallet extension and refresh the page.'
        );
      }
    } catch (error) {
      console.error(error);

      setWalletError(
        'Unable to discover browser wallets.'
      );
    } finally {
      setConnectingWallet(false);
    }
  }

  // ==================================================
  // BLOCKCHAIN REFRESH
  // ==================================================

  const refreshBlockchainData = useCallback(async (options = {}) => {
    // React passes a click event to onClick handlers; only our live-sync
    // caller passes { silent: true }.
    const silent = options?.silent === true;
    if (blockchainRefreshPromiseRef.current) {
      return blockchainRefreshPromiseRef.current;
    }

    if (!silent) {
      setLoadingContracts(true);
      setLoadingHistory(true);
      setHistoryError('');
    }

    const refreshPromise = (async () => {
      let refreshSucceeded = false;

      try {
        if (!silent) {
          setScanProgress({
            stage: 'Connecting to Ethereum Sepolia',
            percent: 0,
            currentBlock: null,
            targetBlock: null
          });
        }

        const discovered = await discoverBlockchainData(progress => {
          setScanProgress(progress);
        });
        setEscrows(discovered.escrows);
        setHistory(discovered.history);
                refreshSucceeded = true;
        return discovered;
      } catch (error) {
        console.error('Blockchain refresh failed:', error);
        setHistoryError(
          error.message || 'Unable to load Sepolia blockchain data.'
        );
        setScanProgress(progress => ({
          ...progress,
          stage: 'Blockchain synchronisation failed',
          error: error.message || 'Unable to load Sepolia blockchain data.'
        }));
        return null;
      } finally {
        if (!silent) {
          setLoadingContracts(false);
          setLoadingHistory(false);
          if (refreshSucceeded) {
            setScanProgress(progress => ({
              ...progress,
              stage: 'Blockchain data synchronised',
              percent: 100
            }));
          }
        }
        blockchainRefreshPromiseRef.current = null;
      }
    })();

    blockchainRefreshPromiseRef.current = refreshPromise;
    return refreshPromise;
  }, []);

  useEffect(() => {
    let cancelled = false;
    let timerId;
    let lastSeenBlock = null;

    const initialLoad = async () => {
      await refreshBlockchainData();
      try {
        const provider = getSepoliaProvider();
        lastSeenBlock = await provider.getBlockNumber();
      } catch (error) {
        console.warn('PactChain live sync could not read latest block:', error);
      }
    };

    initialLoad();

    // Poll the Sepolia head rather than repeatedly rescanning on a timer.
    // When a new block arrives, the incremental scanner only fetches new logs
    // (plus the short reorg overlap). This makes events from other users show
    // up without requiring a manual browser refresh.
    timerId = window.setInterval(async () => {
      if (cancelled || blockchainRefreshPromiseRef.current) return;
      try {
        const provider = getSepoliaProvider();
        const currentBlock = await provider.getBlockNumber();
        if (lastSeenBlock === null) {
          lastSeenBlock = currentBlock;
          return;
        }
        if (currentBlock > lastSeenBlock) {
          lastSeenBlock = currentBlock;
          await refreshBlockchainData({ silent: true });
        }
      } catch (error) {
        console.warn('PactChain live synchronization check failed:', error);
      }
    }, LIVE_SYNC_INTERVAL_MS);

    return () => {
      cancelled = true;
      if (timerId) window.clearInterval(timerId);
    };
  }, [refreshBlockchainData]);

  // ==================================================
  // TARGETED RECEIPT UPDATES
  // ==================================================

  async function refreshOneEscrow(address) {
    const provider = getSepoliaProvider();

    const contract = new ethers.Contract(
      address,
      EscrowV3Artifact.abi,
      provider
    );

    const [
      isApproved,
      refundRequested,
      isRefunded,
      balance
    ] = await Promise.all([
      contract.isApproved(),
      contract.refundRequested(),
      contract.isRefunded(),
      provider.getBalance(address)
    ]);

    setEscrows((previous) =>
      previous.map((item) =>
        item.address.toLowerCase() === address.toLowerCase()
          ? {
              ...item,
              isApproved,
              refundRequested,
              isRefunded,
              balance: balance.toString(),
              networkAvailable: true
            }
          : item
      )
    );

    return {
      isApproved,
      refundRequested,
      isRefunded,
      balance
    };
  }

  async function addReceiptHistoryItem({
    receipt,
    address,
    type,
    eventName,
    abi,
    participants,
    fallbackAmount = null
  }) {
    const eventInterface = new ethers.utils.Interface(abi);

    let parsedEvent = null;
    let eventLog = null;

    for (const log of receipt.logs || []) {
      if (
        log.address.toLowerCase() !== address.toLowerCase()
      ) {
        continue;
      }

      try {
        const parsed = eventInterface.parseLog(log);

        if (parsed.name === eventName) {
          parsedEvent = parsed;
          eventLog = log;
          break;
        }
      } catch (error) {
        // Ignore logs emitted by other contracts.
      }
    }

    const provider = getSepoliaProvider();

    const block = await provider.getBlock(
      receipt.blockNumber
    );

    const timestamp = block
      ? block.timestamp
      : null;

    const rawAmount =
      parsedEvent?.args?.amount ?? fallbackAmount;

    const item = {
      type,
      version: 'V3',
      address,
      depositor: participants.depositor,
      beneficiary: participants.beneficiary,
      arbiter: participants.arbiter,
      amount:
        rawAmount == null
          ? null
          : rawAmount.toString(),
      amountETH:
        rawAmount == null
          ? null
          : ethers.utils.formatEther(rawAmount),
      transactionHash: receipt.transactionHash,
      blockNumber: receipt.blockNumber,
      logIndex: eventLog?.logIndex ?? 0,
      timestamp,
      date: timestamp
        ? new Date(timestamp * 1000).toLocaleString()
        : 'Timestamp unavailable'
    };

    setHistory((previous) => [
      item,
      ...previous.filter(
        (existing) =>
          existing.transactionHash !== item.transactionHash ||
          existing.logIndex !== item.logIndex
      )
    ].sort(
      (a, b) =>
        b.blockNumber - a.blockNumber ||
        b.logIndex - a.logIndex
    ));

    return item;
  }

  async function recordCreatedEscrow(receipt) {
    const factoryInterface = new ethers.utils.Interface(
      FactoryV3Artifact.abi
    );

    let createdEvent = null;
    let createdLog = null;

    for (const log of receipt.logs || []) {
      if (
        log.address.toLowerCase() !==
        FACTORY_V3_ADDRESS.toLowerCase()
      ) {
        continue;
      }

      try {
        const parsed = factoryInterface.parseLog(log);

        if (parsed.name === 'EscrowCreated') {
          createdEvent = parsed;
          createdLog = log;
          break;
        }
      } catch (error) {
        // Ignore unrelated logs.
      }
    }

    if (!createdEvent) {
      throw new Error(
        'The transaction was confirmed, but PactChain could not read its EscrowCreated event. Use Refresh Contracts to reload the dashboard.'
      );
    }

    const args = createdEvent.args;
    const address = args.escrowAddress;
    const provider = getSepoliaProvider();

    const contract = new ethers.Contract(
      address,
      EscrowV3Artifact.abi,
      provider
    );

    const [
      isApproved,
      refundRequested,
      isRefunded,
      balance,
      block
    ] = await Promise.all([
      contract.isApproved(),
      contract.refundRequested(),
      contract.isRefunded(),
      provider.getBalance(address),
      provider.getBlock(receipt.blockNumber)
    ]);

    const timestamp = block
      ? block.timestamp
      : null;

    const escrowCard = {
      address,
      depositor: args.depositor,
      arbiter: args.arbiter,
      beneficiary: args.beneficiary,
      value: args.amount.toString(),
      balance: balance.toString(),
      isApproved,
      refundRequested,
      isRefunded,
      version: 'V3',
      networkAvailable: true,
      createdBlockNumber: receipt.blockNumber,
      createdLogIndex: createdLog.logIndex,
      createdTimestamp: timestamp
    };

    setEscrows((previous) => [
      escrowCard,
      ...previous.filter(
        (item) =>
          item.address.toLowerCase() !== address.toLowerCase()
      )
    ]);

    const historyItem = {
      type: 'Escrow Created',
      version: 'V3',
      address,
      depositor: args.depositor,
      beneficiary: args.beneficiary,
      arbiter: args.arbiter,
      amount: args.amount.toString(),
      amountETH: ethers.utils.formatEther(args.amount),
      transactionHash: receipt.transactionHash,
      blockNumber: receipt.blockNumber,
      logIndex: createdLog.logIndex,
      timestamp,
      date: timestamp
        ? new Date(timestamp * 1000).toLocaleString()
        : 'Timestamp unavailable'
    };

    setHistory((previous) => [
      historyItem,
      ...previous.filter(
        (item) =>
          item.transactionHash !== historyItem.transactionHash ||
          item.logIndex !== historyItem.logIndex
      )
    ].sort(
      (a, b) =>
        b.blockNumber - a.blockNumber ||
        b.logIndex - a.logIndex
    ));
  }

  async function recordEscrowAction(
    address,
    receipt,
    eventName,
    type
  ) {
    const current = escrows.find(
      (item) =>
        item.address.toLowerCase() === address.toLowerCase()
    );

    if (!current) {
      throw new Error(
        'Transaction confirmed, but this escrow is not currently in the dashboard. Use Refresh Contracts to reload it.'
      );
    }

    await refreshOneEscrow(address);

    await addReceiptHistoryItem({
      receipt,
      address,
      type,
      eventName,
      abi: EscrowV3Artifact.abi,
      participants: current
    });
  }

  // ==================================================
  // CONFIRMED TRANSACTION SYNCHRONIZATION
  // ==================================================

  async function syncConfirmedTransaction(
    receipt,
    syncAction
  ) {
    try {
      await syncAction();

      console.log(
        'Dashboard synchronized for confirmed transaction:',
        receipt.transactionHash
      );

      return true;
    } catch (error) {
      console.error(
        'Transaction confirmed, but dashboard synchronization failed:',
        error
      );

      setWalletError(
        `Transaction confirmed on Sepolia, but the dashboard could not update. Your transaction is not considered failed. Transaction hash: ${receipt.transactionHash}. Use Refresh Contracts to synchronize.`
      );

      return false;
    }
  }

  // ==================================================
  // ARBITER VALIDATION
  // ==================================================

  async function getArbiterWallet(arbiterAddress) {
    if (!signer || !account) {
      throw new Error(
        'Connect the arbiter wallet first.'
      );
    }

    if (
      account.toLowerCase() !==
      arbiterAddress.toLowerCase()
    ) {
      throw new Error(
        `The connected ${selectedWallet || 'wallet'} account is not the arbiter. Expected: ${arbiterAddress}`
      );
    }

    await checkWalletNetwork(signer);

    return signer;
  }

  // ==================================================
  // CREATE V3 ESCROW
  // ==================================================

  async function newContract(event) {
    event.preventDefault();

    try {
      setWalletError('');

      if (!signer || !account) {
        throw new Error(
          'Please connect your wallet first.'
        );
      }

      await checkWalletNetwork(signer);

      const arbiter = PACTCHAIN_ARBITER_ADDRESS;

      const beneficiaryInput =
        formData.beneficiary.trim();

      const ethInput = formData.eth.trim();

      if (!ethers.utils.isAddress(beneficiaryInput)) {
        throw new Error(
          'Enter a valid beneficiary wallet address.'
        );
      }

      const beneficiary = ethers.utils.getAddress(
        beneficiaryInput
      );

      if (
        arbiter.toLowerCase() ===
        beneficiary.toLowerCase()
      ) {
        throw new Error(
          'The beneficiary cannot be the PactChain arbiter.'
        );
      }

      if (
        arbiter.toLowerCase() === account.toLowerCase()
      ) {
        throw new Error(
          'The PactChain arbiter wallet cannot create an escrow as the client. Connect a different client wallet.'
        );
      }

      if (
        beneficiary.toLowerCase() === account.toLowerCase()
      ) {
        throw new Error(
          'The client cannot be the beneficiary.'
        );
      }

      if (
        !ethInput ||
        !/^\d+(\.\d+)?$/.test(ethInput)
      ) {
        throw new Error(
          'Enter a valid deposit amount in ETH.'
        );
      }

      const value = ethers.utils.parseEther(ethInput);

      if (value.lte(0)) {
        throw new Error(
          'Deposit amount must be greater than zero.'
        );
      }

      setLoading(true);

      const factory = new ethers.Contract(
        FACTORY_V3_ADDRESS,
        FactoryV3Artifact.abi,
        signer
      );

      const transaction = await factory.createEscrow(
        arbiter,
        beneficiary,
        { value }
      );

      console.log(
        'PactChain Sepolia transaction:',
        transaction.hash
      );

      const receipt = await transaction.wait();

      setFormData({
        beneficiary: '',
        eth: ''
      });

      await syncConfirmedTransaction(receipt, () =>
        recordCreatedEscrow(receipt)
      );

      console.log(
        'PactChain Sepolia escrow transaction confirmed.'
      );
    } catch (error) {
      console.error(
        'Escrow creation failed:',
        error
      );

      setWalletError(
        error.reason ||
        error.message ||
        'Escrow creation failed.'
      );
    } finally {
      setLoading(false);
    }
  }

  // ==================================================
  // APPROVE PAYMENT
  // ==================================================

  async function handleApprove(address, arbiter) {
    try {
      setWalletError('');

      const arbiterSigner = await getArbiterWallet(
        arbiter
      );

      const contract = new ethers.Contract(
        address,
        EscrowV3Artifact.abi,
        arbiterSigner
      );

      const onChainArbiter = await contract.arbiter();

      if (
        onChainArbiter.toLowerCase() !==
        account.toLowerCase()
      ) {
        throw new Error(
          'Connected wallet does not match the arbiter.'
        );
      }

      if (await contract.isApproved()) {
        throw new Error(
          'This escrow has already been approved.'
        );
      }

      if (await contract.refundRequested()) {
        throw new Error(
          'This escrow has a pending refund request.'
        );
      }

      if (await contract.isRefunded()) {
        throw new Error(
          'This escrow has already been refunded.'
        );
      }

      const transaction = await contract.approve();

      console.log(
        'Payment approval submitted:',
        transaction.hash
      );

      const receipt = await transaction.wait();

      await syncConfirmedTransaction(receipt, () =>
        recordEscrowAction(
          address,
          receipt,
          'Approved',
          'Payment Approved'
        )
      );
    } catch (error) {
      console.error(
        'Approval failed:',
        error
      );

      setWalletError(
        error.reason ||
        error.message ||
        'Approval failed.'
      );
    }
  }

  // ==================================================
  // REQUEST REFUND
  // ==================================================

  async function handleRequestRefund(
    address,
    depositor
  ) {
    try {
      setWalletError('');

      if (!signer || !account) {
        throw new Error(
          'Connect your depositor wallet first.'
        );
      }

      if (
        account.toLowerCase() !==
        depositor.toLowerCase()
      ) {
        throw new Error(
          'Only the original depositor can request a refund.'
        );
      }

      await checkWalletNetwork(signer);

      const contract = new ethers.Contract(
        address,
        EscrowV3Artifact.abi,
        signer
      );

      const transaction = await contract.requestRefund();

      console.log(
        'Refund request submitted:',
        transaction.hash
      );

      const receipt = await transaction.wait();

      await syncConfirmedTransaction(receipt, () =>
        recordEscrowAction(
          address,
          receipt,
          'RefundRequested',
          'Refund Requested'
        )
      );
    } catch (error) {
      console.error(
        'Refund request failed:',
        error
      );

      setWalletError(
        error.reason ||
        error.message ||
        'Refund request failed.'
      );
    }
  }

  // ==================================================
  // APPROVE REFUND
  // ==================================================

  async function handleApproveRefund(address, arbiter) {
    try {
      setWalletError('');

      const arbiterSigner = await getArbiterWallet(
        arbiter
      );

      const contract = new ethers.Contract(
        address,
        EscrowV3Artifact.abi,
        arbiterSigner
      );

      const onChainArbiter = await contract.arbiter();

      if (
        onChainArbiter.toLowerCase() !==
        account.toLowerCase()
      ) {
        throw new Error(
          'Connected wallet does not match the contract arbiter.'
        );
      }

      if (!(await contract.refundRequested())) {
        throw new Error(
          'No refund request exists.'
        );
      }

      if (await contract.isRefunded()) {
        throw new Error(
          'This escrow has already been refunded.'
        );
      }

      const transaction = await contract.approveRefund();

      console.log(
        'Refund approval submitted:',
        transaction.hash
      );

      const receipt = await transaction.wait();

      await syncConfirmedTransaction(receipt, () =>
        recordEscrowAction(
          address,
          receipt,
          'Refunded',
          'Refund Completed'
        )
      );
    } catch (error) {
      console.error(
        'Refund approval failed:',
        error
      );

      setWalletError(
        error.reason ||
        error.message ||
        'Refund approval failed.'
      );
    }
  }

  // ==================================================
  // USER INTERFACE
  // ==================================================

  const navigationItems = [
    { id: 'overview', label: 'Overview', icon: '◫' },
    {
      id: 'marketplace',
      label: 'Marketplace',
      icon: '◇'
    },
    { id: 'escrow', label: 'Escrow Contracts', icon: '◇' },
    { id: 'transactions', label: 'Transactions', icon: '↗' },
    { id: 'profile', label: 'My Profile', icon: '◎' },
    { id: 'settings', label: 'Settings', icon: '⚙' }
  ];

  return (
    <main className="app-shell pact-dashboard">

      <header className="topbar">
        <a href="/" className="brand">
          <span className="brand-mark">P</span>
          <span>PactChain</span>
        </a>

        <div className="topbar-right">
          <span className="network-indicator">
            <span className="network-dot"></span>
            Sepolia Testnet
          </span>

          {account ? (
            <div className="topbar-user">
              {profileAvatarUrl ? (
                <img
                  src={profileAvatarUrl}
                  alt="Profile"
                  className="topbar-avatar"
                />
              ) : (
                <div className="topbar-avatar topbar-avatar-placeholder">
                  {getProfileInitials(profileDisplayName)}
                </div>
              )}

              <div className="topbar-user-details">
                {profileDisplayName && (
                  <span className="topbar-display-name">
                    {profileDisplayName}
                  </span>
                )}

                {account && (
                  <span className="topbar-account">
                    {shortenAddress(account)}
                  </span>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              className="primary-button"
              onClick={openWalletSelector}
              disabled={connectingWallet}
            >
              {connectingWallet ? 'Connecting...' : 'Connect Wallet'}
            </button>
          )}
        </div>
      </header>

      <div className="dashboard-layout">

        {/* SIDEBAR */}

        <aside className="dashboard-sidebar">
          <div className="sidebar-label">WORKSPACE</div>

          <nav className="sidebar-navigation">
            {navigationItems.map((item) => (
              <button
                type="button"
                key={item.id}
                className={
                  activeSection === item.id
                    ? 'sidebar-link active'
                    : 'sidebar-link'
                }
                onClick={() => setActiveSection(item.id)}
              >
                <span className="sidebar-icon">{item.icon}</span>
                {item.label}
              </button>
            ))}
          </nav>

          <div className="sidebar-bottom">
            <span className="sidebar-label">NETWORK</span>

            <div className="sidebar-network">
              <span className="network-dot"></span>
              {NETWORK_NAME}
            </div>

            <p>Chain ID: {SEPOLIA_CHAIN_ID}</p>
          </div>
        </aside>

        {/* MAIN CONTENT */}

        <div className="dashboard-main">

          {loadingContracts && (
            <div className="dashboard-content-panel" style={{ marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                <strong>{scanProgress.stage || 'Synchronising Sepolia data...'}</strong>
                <strong>{Number(scanProgress.percent || 0)}%</strong>
              </div>

              <div
                role="progressbar"
                aria-label="Sepolia blockchain synchronisation progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Number(scanProgress.percent || 0)}
                style={{ height: '8px', background: 'rgba(128,128,128,0.2)', borderRadius: '999px', overflow: 'hidden', marginTop: '9px' }}
              >
                <div
                  style={{
                    width: `${Math.max(0, Math.min(100, Number(scanProgress.percent || 0)))}%`,
                    height: '100%',
                    background: 'var(--primary-color, #4f46e5)',
                    borderRadius: '999px',
                    transition: 'width 250ms ease'
                  }}
                />
              </div>

              {scanProgress.currentBlock != null && (
                <small className="muted" style={{ display: 'block', marginTop: '7px' }}>
                  Processed through block {Number(scanProgress.currentBlock).toLocaleString()} of {Number(scanProgress.targetBlock).toLocaleString()}. This percentage tracks the current scanning stage; completed requests are cached.
                </small>
              )}
            </div>
          )}

          {walletError && (
            <div className="alert error-alert">
              <strong>Wallet notice:</strong> {walletError}
            </div>
          )}

          {scanProgress.error && (
            <div className="alert error-alert" role="alert">
              <strong>Blockchain synchronisation error:</strong>{' '}
              {scanProgress.error}
            </div>
          )}

          {/* OVERVIEW */}

          {activeSection === 'marketplace' && (
            <Marketplace />
          )}

          {activeSection === 'overview' && (
            <>
              <section className="dashboard-welcome">
                <div>
                  <span className="eyebrow">YOUR WORKSPACE</span>
                  <h1>Dashboard Overview</h1>

                  <p className="muted">
                    Monitor your escrow agreements and blockchain activity.
                  </p>
                </div>

                <button
                  type="button"
                  className="primary-button"
                  onClick={() => setActiveSection('escrow')}
                >
                  + Create Escrow
                </button>
              </section>

              {/* GLOBAL STATISTICS */}

              <section className="stats-grid">
                <article className="stat-card">
                  <span className="stat-label">Total Escrows</span>
                  <strong className="stat-value">{escrows.length}</strong>
                  <span className="stat-description">Recorded agreements</span>
                </article>

                <article className="stat-card">
                  <span className="stat-label">Awaiting Decision</span>
                  <strong className="stat-value">{awaitingDecisions}</strong>
                  <span className="stat-description">Awaiting resolution</span>
                </article>

                <article className="stat-card">
                  <span className="stat-label">Payments Released</span>
                  <strong className="stat-value">{completedPayments}</strong>
                  <span className="stat-description">Approved payments</span>
                </article>

                <article className="stat-card">
                  <span className="stat-label">Refunds Completed</span>
                  <strong className="stat-value">{completedRefunds}</strong>
                  <span className="stat-description">Completed refunds</span>
                </article>
              </section>

              <section className="overview-total">
                <div>
                  <span className="eyebrow">TOTAL ORIGINAL DEPOSITS</span>
                  <h3>{totalEscrowValueETH} ETH</h3>
                </div>

                <span className="overview-total-note">
                  Across {escrows.length} recorded agreements
                </span>
              </section>

              {/* PERSONAL WALLET SUMMARY */}

              <section className="dashboard-content-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">YOUR FINANCIAL ACTIVITY</span>
                    <h2>My Escrow Summary</h2>

                    <p className="muted">
                      Escrow activity associated with your connected wallet.
                    </p>
                  </div>

                  {account && (
                    <span className="version-tag v3">
                      Connected
                    </span>
                  )}
                </div>

                {!account ? (
                  <div className="empty-state">
                    <h3>Connect your wallet</h3>

                    <p>
                      Connect your wallet to view your created escrows,
                      deposits, refunds and payments received.
                    </p>
                                      <button
                      type="button"
                      className="primary-button"
                      onClick={openWalletSelector}
                      disabled={connectingWallet}
                    >
                      {connectingWallet ? 'Connecting...' : 'Connect Wallet'}
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="stats-grid">
                      <article className="stat-card">
                        <span className="stat-label">My Escrows</span>
                        <strong className="stat-value">
                          {myEscrows.length}
                        </strong>
                        <span className="stat-description">
                          Agreements involving you
                        </span>
                      </article>

                      <article className="stat-card">
                        <span className="stat-label">Created Escrows</span>
                        <strong className="stat-value">
                          {myCreatedEscrows.length}
                        </strong>
                        <span className="stat-description">
                          Agreements you funded
                        </span>
                      </article>

                      <article className="stat-card">
                        <span className="stat-label">My Deposits</span>
                        <strong className="stat-value">
                          {myDepositsETH} ETH
                        </strong>
                        <span className="stat-description">
                          Original deposits made
                        </span>
                      </article>

                      <article className="stat-card">
                        <span className="stat-label">Refunds Received</span>
                        <strong className="stat-value">
                          {myRefundsETH} ETH
                        </strong>
                        <span className="stat-description">
                          Completed refunds
                        </span>
                      </article>

                      <article className="stat-card">
                        <span className="stat-label">Payments Received</span>
                        <strong className="stat-value">
                          {myPaymentsReceivedETH} ETH
                        </strong>
                        <span className="stat-description">
                          Approved beneficiary payments
                        </span>
                      </article>
                    </div>

                    <p className="input-hint">
                      Wallet: {shortenAddress(account)}
                    </p>

                    <p className="input-hint">
                      These figures are calculated from the V3 escrow
                      contracts discovered on Sepolia. Deposits show
                      original funded amounts; refunds and payments show
                      completed escrow amounts.
                    </p>
                  </>
                )}
              </section>

              {/* PERSONAL ESCROW LIST */}

              {account && (
                <section className="dashboard-content-panel">
                  <div className="section-heading">
                    <div>
                      <span className="eyebrow">YOUR AGREEMENTS</span>
                      <h2>My Escrow Contracts</h2>

                      <p className="muted">
                        Escrows where your wallet is the depositor or beneficiary.
                      </p>
                    </div>

                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => setActiveSection('escrow')}
                    >
                      View All Contracts
                    </button>
                  </div>

                  {myEscrows.length === 0 ? (
                    <div className="empty-state">
                      <h3>No personal escrows found</h3>

                      <p>
                        Your wallet is not currently listed as the depositor
                        or beneficiary of any discovered V3 escrow.
                      </p>
                    </div>
                  ) : (
                    <div className="escrow-grid">
                      {myEscrows.map((escrow) => (
                        <EscrowCard
                          key={escrow.address}
                          {...escrow}
                          account={account}
                          pendingAction={
                            pendingActions[escrow.address.toLowerCase()] || ''
                          }
                          handleApprove={() =>
                            runEscrowAction(
                              escrow.address,
                              'Approval pending...',
                              () => handleApprove(
                                escrow.address,
                                escrow.arbiter
                              )
                            )
                          }
                          handleRequestRefund={() =>
                            runEscrowAction(
                              escrow.address,
                              'Refund request pending...',
                              () => handleRequestRefund(
                                escrow.address,
                                escrow.depositor
                              )
                            )
                          }
                          handleApproveRefund={() =>
                            runEscrowAction(
                              escrow.address,
                              'Refund approval pending...',
                              () => handleApproveRefund(
                                escrow.address,
                                escrow.arbiter
                              )
                            )
                          }
                        />
                      ))}
                    </div>
                  )}
                </section>
              )}

              {/* RECENT ACTIVITY */}

              <section className="dashboard-content-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">RECENT ACTIVITY</span>
                    <h2>Latest Transactions</h2>
                  </div>

                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => setActiveSection('transactions')}
                  >
                    View All
                  </button>
                </div>

                {history.length === 0 ? (
                  <div className="empty-state">
                    <h3>No activity yet</h3>
                    <p>
                      Your latest blockchain transactions will appear here.
                    </p>
                  </div>
                ) : (
                  <TransactionHistory
                    history={history.slice(0, 5)}
                    loading={loadingHistory}
                    onRefresh={refreshBlockchainData}
                  />
                )}
              </section>

                        {/* QUICK ACTIONS */}

              <section className="dashboard-content-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">QUICK ACTIONS</span>
                    <h2>Manage PactChain</h2>
                  </div>
                </div>

                <div className="quick-actions">
                  <button
                    type="button"
                    onClick={() => setActiveSection('escrow')}
                  >
                    <span>◇</span>
                    <strong>Create an escrow</strong>
                    <small>Start a new payment agreement</small>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSection('transactions')}
                  >
                    <span>↗</span>
                    <strong>View transactions</strong>
                    <small>Review blockchain activity</small>
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveSection('profile')}
                  >
                    <span>◎</span>
                    <strong>Update your profile</strong>
                    <small>Manage your professional details</small>
                  </button>
                </div>
              </section>
            </>
          )}

          {/* ESCROW CONTRACTS */}

          {activeSection === 'escrow' && (
            <>
              <section className="dashboard-welcome">
                <div>
                  <span className="eyebrow">AGREEMENT MANAGEMENT</span>
                  <h1>Escrow Contracts</h1>

                  <p className="muted">
                    Create and manage your on-chain escrow agreements.
                  </p>
                </div>

                <button
                  type="button"
                  className="secondary-button"
                  onClick={refreshBlockchainData}
                  disabled={loadingContracts}
                >
                  {loadingContracts ? 'Refreshing...' : 'Refresh Contracts'}
                </button>
              </section>

              <section className="panel create-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">NEW AGREEMENT</span>
                    <h2>Create V3 Escrow</h2>

                    <p className="muted">
                      The client deposits funds. The designated PactChain
                      arbiter handles payment approval and refunds.
                    </p>
                  </div>

                  <span className="version-tag v3">V3</span>
                </div>

                <form onSubmit={newContract} className="escrow-form">
                  <label>
                    Client Wallet Address

                    <input
                      type="text"
                      value={account || ''}
                      placeholder="Connect your wallet"
                      readOnly
                      disabled={!account}
                    />

                    <span className="input-hint">
                      Taken from your connected wallet.
                    </span>
                  </label>

                  <label>
                    PactChain Arbiter Address

                    <input
                      type="text"
                      value={PACTCHAIN_ARBITER_ADDRESS}
                      readOnly
                    />

                    <span className="input-hint">
                      Fixed PactChain arbiter.
                    </span>
                  </label>

                  <label>
                    Beneficiary Address

                    <input
                      type="text"
                      value={formData.beneficiary}
                      onChange={(event) =>
                        updateForm('beneficiary', event.target.value)
                      }
                      placeholder="0x..."
                      required
                    />
                  </label>

                  <label>
                    Deposit Amount (ETH)

                    <input
                      type="text"
                      inputMode="decimal"
                      value={formData.eth}
                      onChange={(event) =>
                        updateForm('eth', event.target.value)
                      }
                      placeholder="0.01"
                      required
                    />

                    <span className="input-hint">
                      Enter an amount in Sepolia test ETH.
                    </span>
                  </label>

                  <button
                    type="submit"
                    className="primary-button create-button"
                    disabled={
                      loading ||
                      !account ||
                      !signer ||
                      account.toLowerCase() ===
                        PACTCHAIN_ARBITER_ADDRESS.toLowerCase()
                    }
                  >
                    {loading ? 'Creating Escrow...' : 'Create V3 Escrow'}
                  </button>

                  {!account && (
                    <p className="input-hint">
                      Connect your client wallet before creating an escrow.
                    </p>
                  )}

                  {account &&
                    account.toLowerCase() ===
                      PACTCHAIN_ARBITER_ADDRESS.toLowerCase() && (
                      <p className="input-hint">
                        The arbiter wallet cannot create an escrow as the client.
                      </p>
                    )}

                  <p className="input-hint">
                    Sepolia is a test network. Test ETH has no real monetary value.
                  </p>
                </form>
              </section>

              {/* EXISTING ESCROW CONTRACTS */}

              <section className="dashboard-content-panel">
                <div className="section-heading">
                  <div>
                    <span className="eyebrow">ON-CHAIN AGREEMENTS</span>
                    <h2>Existing Contracts</h2>

                    <p className="muted">
                      Search, filter and manage PactChain V3 agreements discovered on Sepolia.
                    </p>
                  </div>
                </div>

                <div className="escrow-filter-controls">

                  <div className="escrow-filter-group">
                    <label htmlFor="escrow-view">
                      Agreement View
                    </label>

                    <select
                      id="escrow-view"
                      value={escrowView}
                      onChange={(event) => setEscrowView(event.target.value)}
                    >
                      <option value="all">All Escrows</option>
                      <option value="mine">My Escrows</option>
                    </select>
                  </div>

                  <div className="escrow-filter-group">
                    <label htmlFor="escrow-status">
                      Agreement Status
                    </label>

                    <select
                      id="escrow-status"
                      value={statusFilter}
                      onChange={(event) => setStatusFilter(event.target.value)}
                    >
                      <option value="all">All Statuses</option>
                      <option value="active">Active</option>
                      <option value="released">Payment Released</option>
                      <option value="refund-requested">Refund Requested</option>
                      <option value="refunded">Refunded</option>
                    </select>
                  </div>
<div className="escrow-filter-group">
  <label htmlFor="escrow-role">Wallet Role</label>

  <select
    id="escrow-role"
    value={roleFilter}
    onChange={(event) => setRoleFilter(event.target.value)}
  >
    <option value="all">All Roles</option>
    <option value="client">Client / Depositor</option>
    <option value="beneficiary">Beneficiary</option>
    <option value="arbiter">Arbiter</option>
  </select>
</div>
                 <div className="escrow-filter-group">
  <label htmlFor="escrow-sort">Sort By</label>

  <select
  id="escrow-sort"
  value={sortOrder}
  onChange={(e) => setSortOrder(e.target.value)}
>
  <option value="newest">Newest First</option>
  <option value="oldest">Oldest First</option>
  <option value="amount-high">Highest Amount</option>
  <option value="amount-low">Lowest Amount</option>
</select>
</div>

                  <div className="escrow-filter-group escrow-search-group">
                    <label htmlFor="escrow-search">
                      Search Agreements
                    </label>

                    <input
                      id="escrow-search"
                      type="text"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder="Search contract or wallet address..."
                    />
                  </div>
<div className="escrow-filter-group">
  <label htmlFor="escrow-date-filter">Creation Date</label>

  <select
    id="escrow-date-filter"
    value={escrowDateFilter}
    onChange={(event) => setEscrowDateFilter(event.target.value)}
  >
    <option value="all">All Time</option>
    <option value="today">Today</option>
    <option value="month">This Month</option>
    <option value="year">This Year</option>
    <option value="custom">Custom Date Range</option>
  </select>
</div>

{escrowDateFilter === 'custom' && (
  <>
    <div className="escrow-filter-group">
      <label htmlFor="escrow-date-from">From</label>

      <input
        id="escrow-date-from"
        type="date"
        value={escrowDateFrom}
        onChange={(event) => setEscrowDateFrom(event.target.value)}
      />
    </div>

    <div className="escrow-filter-group">
      <label htmlFor="escrow-date-to">To</label>

      <input
        id="escrow-date-to"
        type="date"
        value={escrowDateTo}
        min={escrowDateFrom || undefined}
        onChange={(event) => setEscrowDateTo(event.target.value)}
      />
    </div>
    <div className="escrow-filter-group">
  <label htmlFor="escrow-role">My Role</label>

  <select
    id="escrow-role"
    value={roleFilter}
    onChange={(e) => setRoleFilter(e.target.value)}
  >
    <option value="all">All Roles</option>
    <option value="depositor">Client (Depositor)</option>
    <option value="beneficiary">Provider (Beneficiary)</option>
    <option value="arbiter">Arbiter</option>
  </select>
</div>
<div className="escrow-filter-group">
  <label htmlFor="escrow-date-filter">Creation Date</label>

  <select
    id="escrow-date-filter"
    value={escrowDateFilter}
    onChange={(e) => setEscrowDateFilter(e.target.value)}
  >
    <option value="all">All Time</option>
    <option value="today">Today</option>
    <option value="month">This Month</option>
    <option value="year">This Year</option>
    <option value="custom">Custom Date Range</option>
  </select>
</div>

{escrowDateFilter === 'custom' && (
  <>
    <div className="escrow-filter-group">
      <label htmlFor="escrow-date-from">From</label>
      <input
        id="escrow-date-from"
        type="date"
        value={escrowDateFrom}
        onChange={(e) => setEscrowDateFrom(e.target.value)}
      />
    </div>

    <div className="escrow-filter-group">
      <label htmlFor="escrow-date-to">To</label>
      <input
        id="escrow-date-to"
        type="date"
        value={escrowDateTo}
        onChange={(e) => setEscrowDateTo(e.target.value)}
      />
    </div>
  </>
)}
  </>
)}
                </div>

                <div className="escrow-results-header">
                  <p className="muted">
                    Showing {filteredEscrows.length} of {escrows.length} agreements
                  </p>

                  <button
                    type="button"
                    className="secondary-button"
                  onClick={() => {
  setEscrowView('all');
  setStatusFilter('all');
  setSearchQuery('');
  setSortOrder('newest');
  setRoleFilter('all');
  setEscrowDateFilter('all');
  setEscrowDateFrom('');
  setEscrowDateTo('');
}}
                  >
                    Clear Filters
                  </button>
                </div>

                {loadingContracts && (
                  <p className="muted">
                    Discovering contracts on Sepolia...
                  </p>
                )}

                {!loadingContracts && escrows.length === 0 && (
                  <div className="empty-state">
                    <h3>No escrows found</h3>
                    <p>
                      Create your first escrow agreement to see it here.
                    </p>
                  </div>
                )}

                {!loadingContracts &&
                  escrows.length > 0 &&
                  filteredEscrows.length === 0 && (
                    <div className="empty-state">
                      <h3>No matching agreements</h3>

                      <p>
                        No escrow matches your selected filters or search.
                        Try changing your filters or clearing your search.
                      </p>

                      <button
                        type="button"
                        className="secondary-button"
              onClick={() => {
  setEscrowView('all');
  setStatusFilter('all');
  setSearchQuery('');
  setSortOrder('newest');

  setRoleFilter('all');
  setEscrowDateFilter('all');
  setEscrowDateFrom('');
  setEscrowDateTo('');
}}
                      >
                        Reset Filters
                      </button>
                    </div>
                  )}


              <div className="escrow-grid">
  {filteredEscrows.map((escrow) => (
    <div
      className="escrow-card-wrapper"
      key={escrow.address}
    >
      <p className="escrow-created-date">
        <strong>Created:</strong>{' '}
        {formatWATDateTime(escrow.createdTimestamp)}
      </p>

      <EscrowCard
        {...escrow}
        account={account}
        pendingAction={
          pendingActions[escrow.address.toLowerCase()] || ''
        }
        handleApprove={() =>
          runEscrowAction(
            escrow.address,
            'Approval pending...',
            () => handleApprove(
              escrow.address,
              escrow.arbiter
            )
          )
        }
        handleRequestRefund={() =>
          runEscrowAction(
            escrow.address,
            'Refund request pending...',
            () => handleRequestRefund(
              escrow.address,
              escrow.depositor
            )
          )
        }
        handleApproveRefund={() =>
          runEscrowAction(
            escrow.address,
            'Refund approval pending...',
            () => handleApproveRefund(
              escrow.address,
              escrow.arbiter
            )
          )
        }
      />
    </div>
  ))}
</div>
              </section>
            </>
          )}

          {/* TRANSACTIONS */}

          {activeSection === 'transactions' && (
            <>
              <section className="dashboard-welcome">
                <div>
                  <span className="eyebrow">BLOCKCHAIN ACTIVITY</span>
                  <h1>Transactions</h1>

                  <p className="muted">
                    Review transactions recorded on {NETWORK_NAME}.
                  </p>
                </div>
              </section>

              <TransactionHistory
                history={history}
                loading={loadingHistory}
                onRefresh={refreshBlockchainData}
              />

              {historyError && (
                <div className="alert error-alert">
                  Blockchain data error: {historyError}
                </div>
              )}
            </>
          )}

          {/* PROFILE */}

          {activeSection === 'profile' && (
            <>
              <section className="dashboard-welcome">
                <div>
                  <span className="eyebrow">ACCOUNT MANAGEMENT</span>
                  <h1>My Profile</h1>

                  <p className="muted">
                    Manage your professional identity on PactChain.
                  </p>
                </div>
              </section>

              <Profile
                account={account}
                onAvatarChange={setProfileAvatarUrl}
                onDisplayNameChange={setProfileDisplayName}
              />
            </>
          )}

          {/* SETTINGS */}

          {activeSection === 'settings' && (
            <>
              <section className="dashboard-welcome">
                <div>
                  <span className="eyebrow">ACCOUNT MANAGEMENT</span>
                  <h1>Settings</h1>

                  <p className="muted">
                    Account preferences and security.
                  </p>
                </div>
              </section>

              <section className="dashboard-content-panel">
                <h2>Wallet settings</h2>

                <p className="muted">
{account
                    ? `Connected wallet: ${account}`
                    : 'No wallet is currently connected.'}
                </p>

                <div className="wallet-buttons">
                  <button
                    type="button"
                    className="primary-button"
                    onClick={openWalletSelector}
                    disabled={connectingWallet}
                  >
                    {connectingWallet ? 'Discovering...' : 'Connect / Switch Wallet'}
                  </button>

                  {account && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={disconnectWallet}
                    >
                      Disconnect Wallet
                    </button>
                  )}
                </div>
              </section>

              <section className="dashboard-content-panel">
                <h2>Network information</h2>

             <p className="muted">Network: {NETWORK_NAME}</p>
<p className="muted">Chain ID: {SEPOLIA_CHAIN_ID}</p>

                <p className="muted">
                  Factory: {FACTORY_V3_ADDRESS}
                </p>

                <a
                  href={`${ETHERSCAN_BASE_URL}/address/${FACTORY_V3_ADDRESS}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  View PactChain Factory on Etherscan ↗
                </a>
              </section>
            </>
          )}
                  </div>
      </div>

      {/* WALLET SELECTION MODAL */}

      {showWalletModal && (
        <div
          className="wallet-modal-overlay"
          onClick={() => setShowWalletModal(false)}
        >
          <div
            className="wallet-modal"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="wallet-modal-header">
              <div>
                <span className="eyebrow">PACTCHAIN</span>
                <h2>Choose your wallet</h2>

                <p className="muted">
                  Select a compatible wallet detected in your browser.
                </p>
              </div>

              <button
                type="button"
                className="wallet-close"
                onClick={() => setShowWalletModal(false)}
                aria-label="Close wallet selection"
              >
                ×
              </button>
            </div>

            <div className="wallet-list">
              {wallets.map((wallet) => (
                <button
                  type="button"
                  key={wallet.id}
                  className="wallet-option"
                  disabled={connectingWallet}
                  onClick={async () => {
                    const connected = await connectWallet(wallet);

                    if (connected) {
                      setShowWalletModal(false);
                    }
                  }}
                >
                  {wallet.icon ? (
                    <img
                      src={wallet.icon}
                      alt=""
                      className="wallet-option-icon"
                    />
                  ) : (
                    <span className="wallet-option-icon-placeholder">
                      W
                    </span>
                  )}

                  <span className="wallet-option-name">
                    {wallet.name}
                  </span>

                  <span className="wallet-option-arrow">→</span>
                </button>
              ))}

              {wallets.length === 0 && (
                <p className="muted">
                  No compatible browser wallets detected. Enable a wallet
                  extension and try again.
                </p>
              )}
            </div>

            <p className="wallet-modal-footer">
              Only connect wallets you trust.
            </p>
          </div>
        </div>
      )}

      <footer className="footer">
        <p>PactChain — Secure agreements. Trusted payments.</p>
        <span>Sepolia Testnet · Chain ID 11155111</span>
      </footer>
    </main>
  );
}


export default App;  