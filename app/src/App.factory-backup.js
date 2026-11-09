
import { ethers } from 'ethers';
import { useEffect, useState } from 'react';
import deploy from './deploy';
import EscrowArtifact from './artifacts/contracts/Escrow.sol/Escrow';
import EscrowCard from './Escrow';

const STORAGE_KEY = 'pactchain_escrows_31337';

const LOCAL_RPC = 'http://127.0.0.1:8545';

// Load saved contract records.
function loadSavedEscrows() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved ? JSON.parse(saved) : [];
  } catch (error) {
    console.error('Could not load saved contracts:', error);
    return [];
  }
}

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

// Approve an escrow using the supplied signer.
export async function approve(escrowContract, signer) {
  const transaction = await escrowContract
    .connect(signer)
    .approve();

  return await transaction.wait();
}

function App() {
  const [escrows, setEscrows] = useState(loadSavedEscrows);
  const [account, setAccount] = useState('');
  const [signer, setSigner] = useState(null);
  const [walletError, setWalletError] = useState('');
  const [loading, setLoading] = useState(false);

  // Save contract records whenever they change.
  useEffect(() => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(escrows)
    );
  }, [escrows]);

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

  // Refresh saved contract statuses from the blockchain.
  useEffect(() => {
    let cancelled = false;

    async function refreshContracts() {
      if (!escrows.length) return;

      try {
        const provider = new ethers.providers.JsonRpcProvider(
          LOCAL_RPC
        );

        const network = await provider.getNetwork();

        if (network.chainId !== 31337) return;

        const updatedEscrows = await Promise.all(
          escrows.map(async (savedEscrow) => {
            try {
              const contract = new ethers.Contract(
                savedEscrow.address,
                EscrowArtifact.abi,
                provider
              );

              const [isApproved, arbiter, beneficiary] =
                await Promise.all([
                  contract.isApproved(),
                  contract.arbiter(),
                  contract.beneficiary()
                ]);

              return {
                ...savedEscrow,
                isApproved,
                arbiter,
                beneficiary,
                networkAvailable: true
              };

            } catch (error) {
              console.error(
                'Could not refresh contract:',
                savedEscrow.address,
                error
              );

              return {
                ...savedEscrow,
                networkAvailable: false
              };
            }
          })
        );

        if (!cancelled) {
          setEscrows(updatedEscrows);
        }

      } catch (error) {
        console.error('Local blockchain unavailable:', error);
      }
    }

    refreshContracts();

    return () => {
      cancelled = true;
    };
  }, []);

  // Deploy a new escrow contract.
  async function newContract() {
    try {
      setWalletError('');

      if (!signer) {
        throw new Error('Please connect Trust Wallet first.');
      }

      const network = await signer.provider.getNetwork();

      if (network.chainId !== 31337) {
        throw new Error(
          'Please connect Trust Wallet to Hardhat Local (chain ID 31337).'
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
        throw new Error('Enter valid arbiter and beneficiary addresses.');
      }

      if (!weiInput || !/^\d+$/.test(weiInput)) {
        throw new Error('Enter a valid deposit amount in Wei.');
      }

      const value = ethers.BigNumber.from(weiInput);

      if (value.lte(0)) {
        throw new Error('Deposit amount must be greater than zero.');
      }

      setLoading(true);

      const escrowContract = await deploy(
        signer,
        arbiter,
        beneficiary,
        value
      );

      await escrowContract.deployed();

      const newEscrow = {
        address: escrowContract.address,
        arbiter,
        beneficiary,
        value: value.toString(),
        isApproved: false,
        networkAvailable: true,
        chainId: 31337
      };

      setEscrows(current => [
        ...current,
        newEscrow
      ]);

      document.getElementById('arbiter').value = '';
      document.getElementById('beneficiary').value = '';
      document.getElementById('wei').value = '';

      setWalletError('');

      console.log(
        'PactChain escrow deployed:',
        escrowContract.address
      );

    } catch (error) {
      console.error('Escrow deployment failed:', error);
      setWalletError(error.message);

    } finally {
      setLoading(false);
    }
  }

  // Approve a saved escrow using the local Hardhat arbiter.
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
        EscrowArtifact.abi,
        arbiterSigner
      );

      const alreadyApproved = await contract.isApproved();

      if (alreadyApproved) {
        setEscrows(current =>
          current.map(item =>
            item.address.toLowerCase() === address.toLowerCase()
              ? { ...item, isApproved: true }
              : item
          )
        );

        throw new Error('This escrow has already been approved.');
      }

      await approve(contract, arbiterSigner);

      setEscrows(current =>
        current.map(item =>
          item.address.toLowerCase() === address.toLowerCase()
            ? { ...item, isApproved: true }
            : item
        )
      );

      console.log('PactChain escrow approved:', address);

    } catch (error) {
      console.error('Approval failed:', error);
      setWalletError(error.message);
      throw error;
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
          onClick={newContract}
        >
          {loading ? 'Deploying...' : 'Deploy'}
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

        {escrows.length === 0 && (
          <p>No saved contracts yet.</p>
        )}
      </div>
    </>
  );
}

export default App;
