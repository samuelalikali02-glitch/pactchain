
import { ethers } from 'ethers';
import {
  useEffect,
  useState,
  useCallback,
  useRef
} from 'react';

import './App.css';

import FactoryV2Artifact from './artifacts/contracts/EscrowFactory.sol/EscrowFactory';
import EscrowV2Artifact from './artifacts/contracts/EscrowV2.sol/EscrowV2';
import FactoryV3Artifact from './artifacts/contracts/EscrowFactoryV3.sol/EscrowFactoryV3';
import EscrowV3Artifact from './artifacts/contracts/EscrowV3.sol/EscrowV3';

import EscrowCard from './Escrow';

const LOCAL_RPC = 'http://127.0.0.1:8545';

const FACTORY_V2_ADDRESS =
  '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

const FACTORY_V3_ADDRESS =
  '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0';

// ==================================================
// UNIVERSAL WALLET DISCOVERY
// EIP-6963 + LEGACY INJECTED PROVIDERS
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
// LOCAL BLOCKCHAIN
// ==================================================

function getLocalProvider() {
  return new ethers.providers.JsonRpcProvider(LOCAL_RPC);
}

async function checkLocalNetwork(provider) {
  const network = await provider.getNetwork();

  if (network.chainId !== 31337) {
    throw new Error(
      'Hardhat Local blockchain is unavailable.'
    );
  }

  return network;
}

// ==================================================
// ESCROW DISCOVERY
// ==================================================

async function discoverFromFactory(
  provider,
  factoryAddress,
  factoryABI,
  escrowABI,
  version
) {
  const factory = new ethers.Contract(
    factoryAddress,
    factoryABI,
    provider
  );

  const events = await factory.queryFilter(
    factory.filters.EscrowCreated(),
    0,
    'latest'
  );

  return Promise.all(
    events.map(async (event) => {
      const {
        escrowAddress,
        depositor,
        beneficiary,
        arbiter,
        amount
      } = event.args;

      const contract = new ethers.Contract(
        escrowAddress,
        escrowABI,
        provider
      );

      const balancePromise =
        provider.getBalance(escrowAddress);

      if (version === 'V3') {
        const [
          isApproved,
          refundRequested,
          isRefunded,
          balance
        ] = await Promise.all([
          contract.isApproved(),
          contract.refundRequested(),
          contract.isRefunded(),
          balancePromise
        ]);

        return {
          address: escrowAddress,
          depositor,
          arbiter,
          beneficiary,
          value: amount.toString(),
          balance: balance.toString(),
          isApproved,
          refundRequested,
          isRefunded,
          version,
          networkAvailable: true
        };
      }

      const [isApproved, balance] = await Promise.all([
        contract.isApproved(),
        balancePromise
      ]);

      return {
        address: escrowAddress,
        depositor,
        arbiter,
        beneficiary,
        value: amount.toString(),
        balance: balance.toString(),
        isApproved,
        refundRequested: false,
        isRefunded: false,
        version,
        networkAvailable: true
      };
    })
  );
}

async function discoverEscrows() {
  const provider = getLocalProvider();

  await checkLocalNetwork(provider);

  const [v2Escrows, v3Escrows] = await Promise.all([
    discoverFromFactory(
      provider,
      FACTORY_V2_ADDRESS,
      FactoryV2Artifact.abi,
      EscrowV2Artifact.abi,
      'V2'
    ),
    discoverFromFactory(
      provider,
      FACTORY_V3_ADDRESS,
      FactoryV3Artifact.abi,
      EscrowV3Artifact.abi,
      'V3'
    )
  ]);

  const uniqueEscrows = new Map();

  [...v2Escrows, ...v3Escrows].forEach((escrow) => {
    uniqueEscrows.set(
      escrow.address.toLowerCase(),
      escrow
    );
  });

  return Array.from(uniqueEscrows.values());
}

// ==================================================
// TRANSACTION HISTORY DATA
// ==================================================

async function discoverTransactionHistory() {
  const provider = getLocalProvider();

  await checkLocalNetwork(provider);

  const factories = [
    {
      address: FACTORY_V2_ADDRESS,
      abi: FactoryV2Artifact.abi,
      escrowABI: EscrowV2Artifact.abi,
      version: 'V2'
    },
    {
      address: FACTORY_V3_ADDRESS,
      abi: FactoryV3Artifact.abi,
      escrowABI: EscrowV3Artifact.abi,
      version: 'V3'
    }
  ];

  const history = [];

  for (const factoryInfo of factories) {
    const factory = new ethers.Contract(
      factoryInfo.address,
      factoryInfo.abi,
      provider
    );

    const createdEvents = await factory.queryFilter(
      factory.filters.EscrowCreated(),
      0,
      'latest'
    );

    for (const event of createdEvents) {
      const args = event.args;

      history.push({
        type: 'Escrow Created',
        version: factoryInfo.version,
        address: args.escrowAddress,
        depositor: args.depositor,
        beneficiary: args.beneficiary,
        arbiter: args.arbiter,
        amount: args.amount.toString(),
        transactionHash: event.transactionHash,
        blockNumber: event.blockNumber,
        logIndex: event.logIndex
      });

      const escrow = new ethers.Contract(
        args.escrowAddress,
        factoryInfo.escrowABI,
        provider
      );

      const eventGroups = [
        {
          filter: escrow.filters.Approved(),
          type: 'Payment Approved'
        }
      ];

      if (factoryInfo.version === 'V3') {
        eventGroups.push(
          {
            filter: escrow.filters.RefundRequested(),
            type: 'Refund Requested'
          },
          {
            filter: escrow.filters.Refunded(),
            type: 'Refund Completed'
          }
        );
      }

      for (const group of eventGroups) {
        const events = await escrow.queryFilter(
          group.filter,
          0,
          'latest'
        );

        for (const activity of events) {
          const activityArgs = activity.args;

          history.push({
            type: group.type,
            version: factoryInfo.version,
            address: args.escrowAddress,
            depositor: args.depositor,
            beneficiary: args.beneficiary,
            arbiter: args.arbiter,
            amount: activityArgs.amount
              ? activityArgs.amount.toString()
              : null,
            transactionHash: activity.transactionHash,
            blockNumber: activity.blockNumber,
            logIndex: activity.logIndex
          });
        }
      }
    }
  }

  const blockCache = new Map();

  const completeHistory = await Promise.all(
    history.map(async (item) => {
      let block = blockCache.get(item.blockNumber);

      if (!blockCache.has(item.blockNumber)) {
        block = await provider.getBlock(item.blockNumber);
        blockCache.set(item.blockNumber, block);
      }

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

  return completeHistory;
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
// FOLDABLE TRANSACTION HISTORY COMPONENT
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
                {history.length === 1 ? '' : 's'} recorded across
                your V2 and V3 contracts.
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

                  <span
                    className={`version-tag ${item.version.toLowerCase()}`}
                  >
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
    arbiter: '',
    beneficiary: '',
    wei: ''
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

      const chainChanged = () => {
        setWalletError(
          'Wallet network changed. Select Hardhat Local (31337).'
        );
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
      const [discovered, discoveredHistory] = await Promise.all([
        discoverEscrows(),
        discoverTransactionHistory()
      ]);

      setEscrows(discovered);
      setHistory(discoveredHistory);
    } catch (error) {
      console.error('Blockchain refresh failed:', error);
      setHistoryError(error.message);
    } finally {
      setLoadingContracts(false);
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    refreshBlockchainData();
  }, [refreshBlockchainData]);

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

    const network = await signer.provider.getNetwork();

    if (network.chainId !== 31337) {
      throw new Error('Connect to Hardhat Local (31337).');
    }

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

      const network = await signer.provider.getNetwork();

      if (network.chainId !== 31337) {
        throw new Error(
          'Connect your wallet to Hardhat Local (31337).'
        );
      }

      const arbiterInput = formData.arbiter.trim();
      const beneficiaryInput = formData.beneficiary.trim();
      const weiInput = formData.wei.trim();

      if (
        !ethers.utils.isAddress(arbiterInput) ||
        !ethers.utils.isAddress(beneficiaryInput)
      ) {
        throw new Error(
          'Enter valid arbiter and beneficiary addresses.'
        );
      }

      const arbiter = ethers.utils.getAddress(arbiterInput);
      const beneficiary = ethers.utils.getAddress(beneficiaryInput);

      if (arbiter.toLowerCase() === beneficiary.toLowerCase()) {
        throw new Error(
          'Arbiter and beneficiary must be different.'
        );
      }

      if (arbiter.toLowerCase() === account.toLowerCase()) {
        throw new Error('Depositor cannot be the arbiter.');
      }

      if (beneficiary.toLowerCase() === account.toLowerCase()) {
        throw new Error('Depositor cannot be the beneficiary.');
      }

      if (!weiInput || !/^\d+$/.test(weiInput)) {
        throw new Error(
          'Enter a valid deposit amount in Wei.'
        );
      }

      const value = ethers.BigNumber.from(weiInput);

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
        'PactChain V3 transaction:',
        transaction.hash
      );

      await transaction.wait();

      setFormData({
        arbiter: '',
        beneficiary: '',
        wei: ''
      });

      await refreshBlockchainData();

      console.log('PactChain escrow created successfully.');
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

  async function handleApprove(address, arbiter, version) {
    try {
      setWalletError('');

      const arbiterSigner = await getArbiterWallet(arbiter);

      const abi =
        version === 'V3'
          ? EscrowV3Artifact.abi
          : EscrowV2Artifact.abi;

      const contract = new ethers.Contract(
        address,
        abi,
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

      if (version === 'V3') {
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
      }

      const transaction = await contract.approve();

      console.log(
        'Payment approval submitted:',
        transaction.hash
      );

      await transaction.wait();
      await refreshBlockchainData();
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

      const network = await signer.provider.getNetwork();

      if (network.chainId !== 31337) {
        throw new Error(
          'Connect to Hardhat Local (31337).'
        );
      }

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

      await transaction.wait();
      await refreshBlockchainData();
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

      await transaction.wait();
      await refreshBlockchainData();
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
          <strong>Error:</strong> {walletError}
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

                  <span className="wallet-option-arrow">
                    →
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
              Specify the arbiter, beneficiary and deposit amount.
            </p>
          </div>

          <span className="version-tag v3">V3</span>
        </div>

        <form onSubmit={newContract} className="escrow-form">
          <label>
            Arbiter Address

            <input
              type="text"
              value={formData.arbiter}
              onChange={(event) =>
                updateForm('arbiter', event.target.value)
              }
              placeholder="0x..."
              required
            />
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
            Deposit Amount (in Wei)

            <input
              type="text"
              inputMode="numeric"
              value={formData.wei}
              onChange={(event) =>
                updateForm('wei', event.target.value)
              }
              placeholder="10000000000000000"
              required
            />

            <span className="input-hint">
              Example: 10000000000000000 Wei = 0.01 ETH
            </span>
          </label>

          <button
            type="submit"
            className="primary-button create-button"
            disabled={loading || !account}
          >
            {loading
              ? 'Creating Escrow...'
              : 'Create V3 Escrow'}
          </button>

          {!account && (
            <p className="input-hint">
              Connect your wallet before creating an escrow.
            </p>
          )}
        </form>
      </section>

      {/* EXISTING CONTRACTS */}

      <section className="contracts-section">
        <div className="section-heading">
          <div>
            <span className="eyebrow">ON-CHAIN AGREEMENTS</span>
            <h2>PactChain Contracts</h2>

            <p className="muted">
              Discovered from your local Hardhat blockchain.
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
          <p className="muted">Discovering contracts...</p>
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
                      escrow.arbiter,
                      escrow.version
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

      {/* FOLDABLE TRANSACTION HISTORY */}

      <TransactionHistory
        history={history}
        loading={loadingHistory}
        onRefresh={refreshBlockchainData}
      />

      {historyError && (
        <div className="alert error-alert">
          History error: {historyError}
        </div>
      )}

      <footer className="footer">
        <p>
          PactChain · Secure agreements. Trusted payments.
        </p>

        <span>
          Local development environment · Hardhat 31337
        </span>
      </footer>
    </main>
  );
}

export default App;
