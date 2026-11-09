
import { ethers } from 'ethers';
import { useEffect, useState } from 'react';
import FactoryArtifact from './artifacts/contracts/EscrowFactory.sol/EscrowFactory';
import EscrowV2Artifact from './artifacts/contracts/EscrowV2.sol/EscrowV2';
import EscrowCard from './Escrow';

const LOCAL_RPC = 'http://127.0.0.1:8545';

const FACTORY_ADDRESS =
  '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512';

// Find the Trust Wallet browser provider.
async function getWalletProvider() {
  if (window.ethereum) {
    return window.ethereum;
  }

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      window.removeEventListener(
        'eip6963:announceProvider',
        handleAnnouncement
      );

      reject(new Error('Trust Wallet provider not found.'));
    }, 5000);

    function handleAnnouncement(event) {
      if (event.detail?.info?.rdns === 'com.trustwallet.app') {
        clearTimeout(timeout);

        window.removeEventListener(
          'eip6963:announceProvider',
          handleAnnouncement
        );

        resolve(event.detail.provider);
      }
    }

    window.addEventListener(
      'eip6963:announceProvider',
      handleAnnouncement
    );

    window.dispatchEvent(
      new Event('eip6963:requestProvider')
    );
  });
}

// Discover escrows directly from factory blockchain events.
async function discoverEscrows() {
  const provider = new ethers.providers.JsonRpcProvider(
    LOCAL_RPC
  );

  const network = await provider.getNetwork();

  if (network.chainId !== 31337) {
    throw new Error('Hardhat Local blockchain is unavailable.');
  }

  const factory = new ethers.Contract(
    FACTORY_ADDRESS,
    FactoryArtifact.abi,
    provider
  );

  const events = await factory.queryFilter(
    factory.filters.EscrowCreated(),
    0,
    'latest'
  );

  const discovered = await Promise.all(
    events.map(async (event) => {
      const {
        escrowAddress,
        depositor,
        beneficiary,
        arbiter,
        amount
      } = event.args;

      const escrow = new ethers.Contract(
        escrowAddress,
        EscrowV2Artifact.abi,
        provider
      );

      const [isApproved, balance] = await Promise.all([
        escrow.isApproved(),
        provider.getBalance(escrowAddress)
      ]);

      return {
        address: escrowAddress,
        depositor,
        arbiter,
        beneficiary,
        value: amount.toString(),
        balance: balance.toString(),
        isApproved,
        networkAvailable: true,
        chainId: 31337
      };
    })
  );

  // Remove duplicate addresses, if any.
  const uniqueEscrows = new Map();

  discovered.forEach((escrow) => {
    uniqueEscrows.set(
      escrow.address.toLowerCase(),
      escrow
    );
  });

  return Array.from(uniqueEscrows.values());
}

// Approve an escrow using the supplied signer.
async function approve(escrowContract, signer) {
  const transaction = await escrowContract
    .connect(signer)
    .approve();

  return await transaction.wait();
}

function App() {
  const [escrows, setEscrows] = useState([]);
  const [account, setAccount] = useState('');
  const [signer, setSigner] = useState(null);
  const [walletError, setWalletError] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingContracts, setLoadingContracts] = useState(true);

  // Connect Trust Wallet.
  useEffect(() => {
    let cancelled = false;

    async function connectWallet() {
      try {
        const injectedProvider = await getWalletProvider();

        if (cancelled) return;

        const provider = new ethers.providers.Web3Provider(
          injectedProvider,
          'any'
        );

        const accounts = await provider.send(
          'eth_requestAccounts',
          []
        );

        if (cancelled) return;

        if (!accounts.length) {
          throw new Error('No wallet account was returned.');
        }

        setAccount(accounts[0]);
        setSigner(provider.getSigner(accounts[0]));
        setWalletError('');

      } catch (error) {
        console.error('Wallet connection failed:', error);

        if (!cancelled) {
          setWalletError(error.message);
        }
      }
    }

    connectWallet();

    return () => {
      cancelled = true;
    };
  }, []);

  // Discover contracts from blockchain events on page load.
  useEffect(() => {
    let cancelled = false;

    async function loadContracts() {
      try {
        setLoadingContracts(true);

        const discovered = await discoverEscrows();

        if (!cancelled) {
          setEscrows(discovered);
        }

      } catch (error) {
        console.error('Contract discovery failed:', error);

        if (!cancelled) {
          setWalletError(
            'Could not discover contracts: ' + error.message
          );
        }

      } finally {
        if (!cancelled) {
          setLoadingContracts(false);
        }
      }
    }

    loadContracts();

    return () => {
      cancelled = true;
    };
  }, []);

  // Create a new escrow through the factory.
  async function newContract() {
    try {
      setWalletError('');

      if (!signer) {
        throw new Error('Please connect Trust Wallet first.');
      }

      const network = await signer.provider.getNetwork();

      if (network.chainId !== 31337) {
        throw new Error(
          'Connect Trust Wallet to Hardhat Local (chain ID 31337).'
        );
      }

      const beneficiary = document
        .getElementById('beneficiary')
        .value.trim();

      const arbiter = document
        .getElementById('arbiter')
        .value.trim();

      const weiInput = document
        .getElementById('wei')
        .value.trim();

      if (
        !ethers.utils.isAddress(arbiter) ||
        !ethers.utils.isAddress(beneficiary)
      ) {
        throw new Error(
          'Enter valid arbiter and beneficiary addresses.'
        );
      }

      if (
        arbiter.toLowerCase() === beneficiary.toLowerCase()
      ) {
        throw new Error(
          'Arbiter and beneficiary must be different.'
        );
      }

      if (!weiInput || !/^\d+$/.test(weiInput)) {
        throw new Error('Enter a valid deposit amount in Wei.');
      }

      const value = ethers.BigNumber.from(weiInput);

      if (value.lte(0)) {
        throw new Error(
          'Deposit amount must be greater than zero.'
        );
      }

      setLoading(true);

      const factory = new ethers.Contract(
        FACTORY_ADDRESS,
        FactoryArtifact.abi,
        signer
      );

      const transaction = await factory.createEscrow(
        arbiter,
        beneficiary,
        { value }
      );

      console.log(
        'PactChain factory transaction:',
        transaction.hash
      );

      await transaction.wait();

      // Read the newly created escrow from factory events.
      const discovered = await discoverEscrows();

      setEscrows(discovered);

      document.getElementById('arbiter').value = '';
      document.getElementById('beneficiary').value = '';
      document.getElementById('wei').value = '';

      console.log(
        'PactChain contracts discovered:',
        discovered
      );

    } catch (error) {
      console.error('Escrow creation failed:', error);
      setWalletError(
        error.reason || error.message || 'Escrow creation failed.'
      );

    } finally {
      setLoading(false);
    }
  }

  // Approve an escrow using the local Hardhat arbiter.
  async function handleApprove(address, arbiter) {
    try {
      setWalletError('');

      const provider = new ethers.providers.JsonRpcProvider(
        LOCAL_RPC
      );

      const network = await provider.getNetwork();

      if (network.chainId !== 31337) {
        throw new Error('Hardhat Local network is unavailable.');
      }

      const accounts = await provider.listAccounts();

      const matchingAccount = accounts.find(
        item => item.toLowerCase() === arbiter.toLowerCase()
      );

      if (!matchingAccount) {
        throw new Error(
          'The arbiter is not an unlocked Hardhat test account.'
        );
      }

      const arbiterSigner = provider.getSigner(matchingAccount);

      const contract = new ethers.Contract(
        address,
        EscrowV2Artifact.abi,
        arbiterSigner
      );

      const alreadyApproved = await contract.isApproved();

      if (alreadyApproved) {
        throw new Error('This escrow has already been approved.');
      }

      await approve(contract, arbiterSigner);

      // Refresh from blockchain events and contract state.
      const discovered = await discoverEscrows();

      setEscrows(discovered);

      console.log('PactChain escrow approved:', address);

    } catch (error) {
      console.error('Approval failed:', error);

      setWalletError(
        error.reason || error.message || 'Approval failed.'
      );
    }
  }

  return (
    <>
      <div className="contract">
        <h1>PactChain</h1>
        <h2>New Contract</h2>

        <p>
          {account
            ? `Connected: ${account}`
            : 'Connecting to Trust Wallet...'}
        </p>

        {walletError && (
          <p style={{ color: 'red' }}>
            Error: {walletError}
          </p>
        )}

        <label>
          Arbiter Address
          <input type="text" id="arbiter" />
        </label>

        <label>
          Beneficiary Address
          <input type="text" id="beneficiary" />
        </label>

        <label>
          Deposit Amount (in Wei)
          <input type="text" id="wei" />
        </label>

        <div
          className="button"
          id="deploy"
          onClick={loading ? undefined : newContract}
        >
          {loading ? 'Creating Escrow...' : 'Create Escrow'}
        </div>
      </div>

      <div className="existing-contracts">
        <h1>PactChain Contracts</h1>

        <div id="container">
          {escrows.map(escrow => (
            <EscrowCard
              key={escrow.address}
              {...escrow}
              handleApprove={() =>
                handleApprove(
                  escrow.address,
                  escrow.arbiter
                )
              }
            />
          ))}
        </div>

        {loadingContracts && (
          <p>Discovering contracts from blockchain...</p>
        )}

        {!loadingContracts && escrows.length === 0 && (
          <p>No blockchain contracts found yet.</p>
        )}
      </div>
    </>
  );
}

export default App;
