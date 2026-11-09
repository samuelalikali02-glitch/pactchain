
import { ethers } from 'ethers';
import {
  useEffect,
  useState,
  useCallback,
  useRef
} from 'react';

import './App.css';

import FactoryV3Artifact from './artifacts/contracts/EscrowFactoryV3.sol/EscrowFactoryV3';
import EscrowV3Artifact from './artifacts/contracts/EscrowV3.sol/EscrowV3';

import EscrowCard from './Escrow';

// ==================================================
// SEPOLIA NETWORK CONFIGURATION
// ==================================================

const SEPOLIA_RPC = 'https://ethereum-sepolia-rpc.publicnode.com';
const SEPOLIA_CHAIN_ID = 11155111;

const LOG_CHUNK_SIZE = 40000;

const FACTORY_DEPLOYMENT_BLOCK = 12055904;

const FACTORY_V3_ADDRESS =
  '0x253445F6A239Bcad7bc638Cbf84c5Be8b1073ea0';

// Fixed PactChain arbiter wallet
const PACTCHAIN_ARBITER_ADDRESS = ethers.utils.getAddress(
  '0x183964F944622477BbFb7c89E5a1cD8Fe44B1bb1'
);

function getSepoliaProvider() {
  return new ethers.providers.JsonRpcProvider(SEPOLIA_RPC);
}

async function checkSepoliaNetwork(provider) {
  const network = await provider.getNetwork();

  if (network.chainId !== SEPOLIA_CHAIN_ID) {
    throw new Error(
      'The connected provider is not on Ethereum Sepolia.'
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
      'Please switch your wallet network to Sepolia Testnet (chain ID 11155111).'
    );
  }

  return network;
}

// ==================================================
// CHUNKED EVENT READING
// ==================================================

async function queryFilterInChunks(
  contract,
  filter,
  fromBlock = 0,
  toBlock = null
) {
  const provider = contract.provider;
  const requestedEnd =
    toBlock === null ? await provider.getBlockNumber() : toBlock;

  if (requestedEnd < fromBlock) return [];

  const allEvents = [];

  for (
    let startBlock = fromBlock;
    startBlock <= requestedEnd;
    startBlock += LOG_CHUNK_SIZE
  ) {
    const chunkEnd = Math.min(
      startBlock + LOG_CHUNK_SIZE - 1,
      requestedEnd
    );

    let endBlock = chunkEnd;
    let events = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        events = await contract.queryFilter(
          filter,
          startBlock,
          endBlock
        );
        break;
      } catch (error) {
        const errorMessage =
          error?.error?.message ||
          error?.data?.message ||
          error?.message ||
          '';

        const headMatch = errorMessage.match(
          /(?:current head block|head)\s*[:=]?\s*(\d+)/i
        );

        const isHeadError =
          /block range extends beyond current head block/i.test(errorMessage) ||
          /block .* greater than.*head/i.test(errorMessage);

        if (!isHeadError || attempt === 2) throw error;

        const rpcHead = headMatch
          ? Number(headMatch[1])
          : await provider.getBlockNumber();

        if (rpcHead < startBlock) {
          events = [];
          break;
        }

        endBlock = Math.min(endBlock, rpcHead);
      }
    }

    if (events) allEvents.push(...events);
    if (endBlock < chunkEnd) break;
  }

  return allEvents;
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

async function discoverBlockchainData() {
  const provider = getSepoliaProvider();
  await checkSepoliaNetwork(provider);

  // Get the chain head once and reuse it for every event query.
  const latestBlock = await provider.getBlockNumber();
  const factory = new ethers.Contract(
    FACTORY_V3_ADDRESS,
    FactoryV3Artifact.abi,
    provider
  );

  // Factory events are fetched only once for both dashboard sections.
  const createdEvents = await queryFilterInChunks(
    factory,
    factory.filters.EscrowCreated(),
    FACTORY_DEPLOYMENT_BLOCK,
    latestBlock
  );

  const escrowResults = await Promise.all(
    createdEvents.map(async (event) => {
      const args = event.args;
      const escrow = new ethers.Contract(
        args.escrowAddress,
        EscrowV3Artifact.abi,
        provider
      );

      const [isApproved, refundRequested, isRefunded, balance] =
        await Promise.all([
          escrow.isApproved(),
          escrow.refundRequested(),
          escrow.isRefunded(),
          provider.getBalance(args.escrowAddress)
        ]);

      const escrowCard = {
        address: args.escrowAddress,
        depositor: args.depositor,
        arbiter: args.arbiter,
        beneficiary: args.beneficiary,
        value: args.amount.toString(),
        balance: balance.toString(),
        isApproved,
        refundRequested,
        isRefunded,
        version: 'V3',
        networkAvailable: true
      };

      const eventGroups = [
        { filter: escrow.filters.Approved(), type: 'Payment Approved' },
        { filter: escrow.filters.RefundRequested(), type: 'Refund Requested' },
        { filter: escrow.filters.Refunded(), type: 'Refund Completed' }
      ];

      // Query the three event types concurrently for this escrow.
      const groupedEvents = await Promise.all(
        eventGroups.map(async (group) => ({
          type: group.type,
          events: await queryFilterInChunks(
            escrow,
            group.filter,
            event.blockNumber,
            latestBlock
          )
        }))
      );

      const createdHistoryItem = {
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
      };

      const activityItems = groupedEvents.flatMap((group) =>
        group.events.map((activity) => ({
          type: group.type,
          version: 'V3',
          address: args.escrowAddress,
          depositor: args.depositor,
          beneficiary: args.beneficiary,
          arbiter: args.arbiter,
          amount: activity.args.amount
            ? activity.args.amount.toString()
            : null,
          transactionHash: activity.transactionHash,
          blockNumber: activity.blockNumber,
          logIndex: activity.logIndex
        }))
      );

      return {
        escrow: escrowCard,
        history: [createdHistoryItem, ...activityItems]
      };
    })
  );

  const escrows = escrowResults.map((item) => item.escrow);
  const historyItems = escrowResults.flatMap((item) => item.history);

  // Cache block promises so events in the same block require one RPC call.
  const blockCache = new Map();
  const completeHistory = await Promise.all(
    historyItems.map(async (item) => {
      if (!blockCache.has(item.blockNumber)) {
        blockCache.set(
          item.blockNumber,
          provider.getBlock(item.blockNumber)
        );
      }

      const block = await blockCache.get(item.blockNumber);
      const timestamp = block ? block.timestamp : null;

      return {
        ...item,
        timestamp,
        date: timestamp
          ? new Date(timestamp * 1000).toLocaleString()
          : 'Timestamp unavailable',
        amountETH: item.amount
          ? ethers.utils.formatEther(item.amount)
          : null
      };
    })
  );

  completeHistory.sort(
    (a, b) =>
      b.blockNumber - a.blockNumber ||
      b.logIndex - a.logIndex
  );

  return { escrows, history: completeHistory };
}

// ==================================================
// GENERAL HELPERS
// ==================================================

function shortenAddress(address) {
  if (!address) return '';

  return `${address.slice(0, 8)}...${address.slice(-6)}`;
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
// TRANSACTION HISTORY
// ==================================================

function TransactionHistory({ history, loading, onRefresh }) {
  return (
    <section className="history-section">
      <div className="history-header-row">
        <details className="history-foldable">
          <summary className="history-summary">
            <div>
              <span className="eyebrow">BLOCKCHAIN ACTIVITY</span>

              <h2>PactChain Transaction History</h2>

              <p>
                {history.length} transaction
                {history.length === 1 ? '' : 's'} recorded on
                Sepolia V3.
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
            {loading && history.length === 0 && (
              <p>Loading transaction history...</p>
            )}

            {!loading && history.length === 0 && (
              <p>No transactions found yet.</p>
            )}

            {history.map((item) => (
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
                  <strong>Contract:</strong> {shortenAddress(item.address)}
                </p>

                <p>
                  <strong>Depositor:</strong> {shortenAddress(item.depositor)}
                </p>

                <p>
                  <strong>Arbiter:</strong> {shortenAddress(item.arbiter)}
                </p>

                <p>
                  <strong>Beneficiary:</strong> {shortenAddress(item.beneficiary)}
                </p>

                <p>
                  <strong>Transaction Hash:</strong>
                </p>

                <code className="transaction-hash">
                  {item.transactionHash}
                </code>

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

  const [wallets, setWallets] = useState([]);
  const [selectedWallet, setSelectedWallet] = useState('');
  const [showWalletModal, setShowWalletModal] = useState(false);

  const [walletError, setWalletError] = useState('');
  const [historyError, setHistoryError] = useState('');

  const [loading, setLoading] = useState(false);
  const [loadingContracts, setLoadingContracts] = useState(true);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [connectingWallet, setConnectingWallet] = useState(false);

  const walletProviderRef = useRef(null);
  const walletListenersRef = useRef(null);

  const [pendingActions, setPendingActions] = useState({});
  const pendingActionsRef = useRef(new Set());

  const [formData, setFormData] = useState({
    beneficiary: '',
    eth: ''
  });

  // Initial wallet discovery.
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

    if (pendingActionsRef.current.has(key)) return;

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
  // WALLET CONNECTION
  // ==================================================

  async function connectWallet(wallet) {
    try {
      setConnectingWallet(true);
      setWalletError('');

      if (!wallet?.provider) {
        throw new Error('Selected wallet provider is unavailable.');
      }

      const injectedProvider = wallet.provider;

      const accounts = await injectedProvider.request({
        method: 'eth_requestAccounts'
      });

      if (!accounts || accounts.length === 0) {
        throw new Error('No wallet account was returned.');
      }

      const web3Provider = new ethers.providers.Web3Provider(
        injectedProvider,
        'any'
      );

      const selectedAccount = ethers.utils.getAddress(accounts[0]);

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
          const nextAccount = ethers.utils.getAddress(newAccounts[0]);

          setAccount(nextAccount);
          setSigner(web3Provider.getSigner(nextAccount));
          setWalletError('');
        } catch (error) {
          setWalletError('The wallet returned an invalid account.');
        }
      };

      const chainChanged = (chainId) => {
        const numericChainId = Number.parseInt(chainId, 16);

        if (numericChainId !== SEPOLIA_CHAIN_ID) {
          setWalletError(
            'Your wallet is not connected to Sepolia. Switch to Sepolia Testnet (chain ID 11155111) to use PactChain.'
          );
        } else {
          setWalletError('');
        }
      };

      if (injectedProvider.on) {
        injectedProvider.on('accountsChanged', accountsChanged);
        injectedProvider.on('chainChanged', chainChanged);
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

      if (Number.parseInt(chainId, 16) !== SEPOLIA_CHAIN_ID) {
        setWalletError(
          'Wallet connected, but it is not on Sepolia. Switch to Sepolia Testnet (chain ID 11155111) before creating or managing escrows.'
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
      setWalletError('Unable to discover browser wallets.');
    } finally {
      setConnectingWallet(false);
    }
  }

  // ==================================================
  // BLOCKCHAIN REFRESH
  // ==================================================

  const refreshBlockchainData = useCallback(async () => {
    setLoadingContracts(true);
    setLoadingHistory(true);
    setHistoryError('');

    try {
      const discovered = await discoverBlockchainData();

      setEscrows(discovered.escrows);
      setHistory(discovered.history);
    } catch (error) {
      console.error('Blockchain refresh failed:', error);

      setHistoryError(
        error.message || 'Unable to load Sepolia blockchain data.'
      );
    } finally {
      setLoadingContracts(false);
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    refreshBlockchainData();
  }, [refreshBlockchainData]);

  // ==================================================
  // TARGETED RECEIPT UPDATES
  // ==================================================

  // Update only the escrow involved in a confirmed transaction. This avoids
  // rescanning every factory and escrow event after each user action.
  async function refreshOneEscrow(address) {
    const provider = getSepoliaProvider();
    const contract = new ethers.Contract(
      address,
      EscrowV3Artifact.abi,
      provider
    );

    const [isApproved, refundRequested, isRefunded, balance] =
      await Promise.all([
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

    return { isApproved, refundRequested, isRefunded, balance };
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
      if (log.address.toLowerCase() !== address.toLowerCase()) continue;

      try {
        const parsed = eventInterface.parseLog(log);
        if (parsed.name === eventName) {
          parsedEvent = parsed;
          eventLog = log;
          break;
        }
      } catch (error) {
        // Ignore logs emitted by other contracts in the same transaction.
      }
    }

    const provider = getSepoliaProvider();
    const block = await provider.getBlock(receipt.blockNumber);
    const timestamp = block ? block.timestamp : null;
    const rawAmount = parsedEvent?.args?.amount ?? fallbackAmount;

    const item = {
      type,
      version: 'V3',
      address,
      depositor: participants.depositor,
      beneficiary: participants.beneficiary,
      arbiter: participants.arbiter,
      amount: rawAmount == null ? null : rawAmount.toString(),
      amountETH: rawAmount == null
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
        b.blockNumber - a.blockNumber || b.logIndex - a.logIndex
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
      if (log.address.toLowerCase() !== FACTORY_V3_ADDRESS.toLowerCase()) {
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

    const [isApproved, refundRequested, isRefunded, balance, block] =
      await Promise.all([
        contract.isApproved(),
        contract.refundRequested(),
        contract.isRefunded(),
        provider.getBalance(address),
        provider.getBlock(receipt.blockNumber)
      ]);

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
      networkAvailable: true
    };

    setEscrows((previous) => [
      escrowCard,
      ...previous.filter(
        (item) => item.address.toLowerCase() !== address.toLowerCase()
      )
    ]);

    const timestamp = block ? block.timestamp : null;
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
        b.blockNumber - a.blockNumber || b.logIndex - a.logIndex
    ));
  }

  async function recordEscrowAction(address, receipt, eventName, type) {
    const current = escrows.find(
      (item) => item.address.toLowerCase() === address.toLowerCase()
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
  // ARBITER VALIDATION
  // ==================================================

  async function getArbiterWallet(arbiterAddress) {
    if (!signer || !account) {
      throw new Error('Connect the arbiter wallet first.');
    }

    if (
      account.toLowerCase() !== arbiterAddress.toLowerCase()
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
        throw new Error('Please connect your wallet first.');
      }

      await checkWalletNetwork(signer);

      // The arbiter is fixed by PactChain.
      const arbiter = PACTCHAIN_ARBITER_ADDRESS;

      const beneficiaryInput = formData.beneficiary.trim();
      const ethInput = formData.eth.trim();

      if (!ethers.utils.isAddress(beneficiaryInput)) {
        throw new Error(
          'Enter a valid beneficiary wallet address.'
        );
      }

      const beneficiary = ethers.utils.getAddress(beneficiaryInput);

      if (arbiter.toLowerCase() === beneficiary.toLowerCase()) {
        throw new Error(
          'The beneficiary cannot be the PactChain arbiter.'
        );
      }

      if (arbiter.toLowerCase() === account.toLowerCase()) {
        throw new Error(
          'The PactChain arbiter wallet cannot create an escrow as the client. Connect a different client wallet.'
        );
      }

      if (beneficiary.toLowerCase() === account.toLowerCase()) {
        throw new Error(
          'The client cannot be the beneficiary.'
        );
      }

      if (!ethInput || !/^\d+(\.\d+)?$/.test(ethInput)) {
        throw new Error('Enter a valid deposit amount in ETH.');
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

      await recordCreatedEscrow(receipt);

      console.log('PactChain Sepolia escrow created successfully.');
    } catch (error) {
      console.error('Escrow creation failed:', error);

      setWalletError(
        error.reason || error.message || 'Escrow creation failed.'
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

      const arbiterSigner = await getArbiterWallet(arbiter);

      const contract = new ethers.Contract(
        address,
        EscrowV3Artifact.abi,
        arbiterSigner
      );

      const onChainArbiter = await contract.arbiter();

      if (
        onChainArbiter.toLowerCase() !== account.toLowerCase()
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
      await recordEscrowAction(
        address,
        receipt,
        'Approved',
        'Payment Approved'
      );
    } catch (error) {
      console.error('Approval failed:', error);

      setWalletError(
        error.reason || error.message || 'Approval failed.'
      );
    }
  }

  // ==================================================
  // REQUEST REFUND
  // ==================================================

  async function handleRequestRefund(address, depositor) {
    try {
      setWalletError('');

      if (!signer || !account) {
        throw new Error(
          'Connect your depositor wallet first.'
        );
      }

      if (
        account.toLowerCase() !== depositor.toLowerCase()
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
      await recordEscrowAction(
        address,
        receipt,
        'RefundRequested',
        'Refund Requested'
      );
    } catch (error) {
      console.error('Refund request failed:', error);

      setWalletError(
        error.reason || error.message || 'Refund request failed.'
      );
    }
  }

  // ==================================================
  // APPROVE REFUND
  // ==================================================

  async function handleApproveRefund(address, arbiter) {
    try {
      setWalletError('');

      const arbiterSigner = await getArbiterWallet(arbiter);

      const contract = new ethers.Contract(
        address,
        EscrowV3Artifact.abi,
        arbiterSigner
      );

      const onChainArbiter = await contract.arbiter();

      if (
        onChainArbiter.toLowerCase() !== account.toLowerCase()
      ) {
        throw new Error(
          'Connected wallet does not match the contract arbiter.'
        );
      }

      if (!(await contract.refundRequested())) {
        throw new Error('No refund request exists.');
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
      await recordEscrowAction(
        address,
        receipt,
        'Refunded',
        'Refund Completed'
      );
    } catch (error) {
      console.error('Refund approval failed:', error);

      setWalletError(
        error.reason || error.message || 'Refund approval failed.'
      );
    }
  }

  // ==================================================
  // USER INTERFACE
  // ==================================================

  return (
    <main className="app-shell">

      <header className="topbar">
        <a href="/" className="brand">
          <span className="brand-mark">P</span>
          <span>PactChain</span>
        </a>

        <span className="tagline">
          Secure agreements. Trusted payments.
        </span>
      </header>

      <section className="hero">
        <span className="eyebrow">
          DECENTRALIZED ESCROW PLATFORM
        </span>

        <h1>
          Secure your agreements.
          <br />
          Release payments with confidence.
        </h1>

        <p>
          Create transparent payment agreements between clients,
          freelancers and service providers.
        </p>
      </section>

      {/* WALLET CONNECTION */}

      <section className="panel wallet-panel">
        <div>
          <span className="eyebrow">WALLET CONNECTION</span>

          <h2>
            {account
              ? 'Wallet connected'
              : 'Connect your wallet'}
          </h2>

          {account ? (
            <>
              <p className="muted">
                Connected with {selectedWallet}
              </p>

              <p className="wallet-address">{account}</p>
            </>
          ) : (
            <p className="muted">
              Connect using any compatible Ethereum wallet.
            </p>
          )}
        </div>

        <div className="wallet-buttons">
          {!account ? (
            <button
              type="button"
              className="primary-button"
              onClick={openWalletSelector}
              disabled={connectingWallet}
            >
              {connectingWallet
                ? 'Discovering wallets...'
                : 'Connect Wallet'}
            </button>
          ) : (
            <>
              <button
                type="button"
                className="secondary-button"
                onClick={openWalletSelector}
                disabled={connectingWallet}
              >
                Switch Wallet
              </button>

              <button
                type="button"
                className="secondary-button"
                onClick={disconnectWallet}
              >
                Disconnect
              </button>
            </>
          )}
        </div>
      </section>

      {walletError && (
        <div className="alert error-alert">
          <strong>Wallet notice:</strong> {walletError}
        </div>
      )}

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
                {'\u00D7'}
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

                  <span className="wallet-option-arrow">
                    {'\u2192'}
                  </span>
                </button>
              ))}

              {wallets.length === 0 && (
                <p className="muted">
                  No compatible browser wallets detected.
                  Enable a wallet extension and try again.
                </p>
              )}
            </div>

            <p className="wallet-modal-footer">
              Only connect wallets you trust.
            </p>
          </div>
        </div>
      )}

      {/* CREATE V3 ESCROW */}

      <section className="panel create-panel">
        <div className="section-heading">
          <div>
            <span className="eyebrow">NEW AGREEMENT</span>
            <h2>Create V3 Escrow</h2>

            <p className="muted">
              The client deposits funds. PactChain's designated arbiter
              handles payment approval and refunds.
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
              Automatically taken from your connected wallet.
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
              Fixed PactChain arbiter. This address cannot be changed.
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
              inputMode="numeric"
              value={formData.eth}
              onChange={(event) =>
                updateForm('eth', event.target.value)
              }
              placeholder="0.01"
              required
            />

            <span className="input-hint">
              Enter the amount in ETH, for example 0.01 ETH.
            </span>
          </label>

          <button
            type="submit"
            className="primary-button create-button"
            disabled={
              loading ||
              !account ||
              account.toLowerCase() ===
                PACTCHAIN_ARBITER_ADDRESS.toLowerCase()
            }
          >
            {loading
              ? 'Creating Escrow...'
              : 'Create V3 Escrow'}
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
                Connect a different wallet.
              </p>
            )}

          <p className="input-hint">
            PactChain is currently running on Sepolia Testnet.
            Only use test ETH; it has no real monetary value.
          </p>
        </form>
      </section>

      {/* EXISTING CONTRACTS */}

      <section className="contracts-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">ON-CHAIN AGREEMENTS</span>
            <h2>PactChain Contracts</h2>

            <p className="muted">
              Discovered from the PactChain V3 factory on Sepolia Testnet.
            </p>
          </div>

          <button
            type="button"
            className="secondary-button"
            onClick={refreshBlockchainData}
            disabled={loadingContracts}
          >
            {loadingContracts
              ? 'Loading...'
              : 'Refresh Contracts'}
          </button>
        </div>

        {loadingContracts && (
          <p className="muted">Discovering contracts on Sepolia...</p>
        )}

        {!loadingContracts && escrows.length === 0 && (
          <div className="empty-state">
            <h3>No escrows found</h3>
            <p>
              Create your first escrow agreement to see it here.
            </p>
          </div>
        )}

        <div className="escrow-grid">
          {escrows.map((escrow) => (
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
                  () =>
                    handleApprove(
                      escrow.address,
                      escrow.arbiter
                    )
                )
              }
              handleRequestRefund={() =>
                runEscrowAction(
                  escrow.address,
                  'Refund request pending...',
                  () =>
                    handleRequestRefund(
                      escrow.address,
                      escrow.depositor
                    )
                )
              }
              handleApproveRefund={() =>
                runEscrowAction(
                  escrow.address,
                  'Refund approval pending...',
                  () =>
                    handleApproveRefund(
                      escrow.address,
                      escrow.arbiter
                    )
                )
              }
            />
          ))}
        </div>
      </section>

      {/* TRANSACTION HISTORY */}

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

      <footer className="footer">
        <p>
          PactChain -Secure agreements. Trusted payments.
        </p>

        <span>
          Sepolia Testnet · Chain ID 11155111
        </span>
      </footer>
    </main>
  );
}

export default App;

