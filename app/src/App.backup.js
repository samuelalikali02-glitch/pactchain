
import { ethers } from 'ethers';
import { useEffect, useState } from 'react';
import deploy from './deploy';
import Escrow from './Escrow';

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

      reject(
        new Error(
          'Trust Wallet provider not found. Please unlock Trust Wallet and refresh.'
        )
      );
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
  const approveTxn = await escrowContract
    .connect(signer)
    .approve();

  return await approveTxn.wait();
}

function App() {
  const [escrows, setEscrows] = useState([]);
  const [account, setAccount] = useState('');
  const [signer, setSigner] = useState(null);
  const [walletError, setWalletError] = useState('');
  const [loading, setLoading] = useState(false);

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

        const walletSigner = provider.getSigner(accounts[0]);

        setAccount(accounts[0]);
        setSigner(walletSigner);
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

  // Deploy a new escrow contract.
  async function newContract() {
    try {
      setWalletError('');

      if (!signer) {
        throw new Error('Please connect Trust Wallet first.');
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

      // Wait until deployment is mined.
      await escrowContract.deployed();

      const escrow = {
        address: escrowContract.address,
        arbiter,
        beneficiary,
        value: value.toString(),

        handleApprove: async () => {
          try {
            setWalletError('');

            // Connect to the local Hardhat blockchain.
            const localProvider =
              new ethers.providers.JsonRpcProvider(
                'http://127.0.0.1:8545'
              );

            // Confirm that Hardhat is running on chain ID 31337.
            const network = await localProvider.getNetwork();

            if (network.chainId !== 31337) {
              throw new Error(
                'Wrong local network. Expected Hardhat chain ID 31337.'
              );
            }

            // Check that the configured arbiter is an unlocked
            // Hardhat development account.
            const localAccounts =
              await localProvider.listAccounts();

            const matchingAccount = localAccounts.find(
              address =>
                address.toLowerCase() === arbiter.toLowerCase()
            );

            if (!matchingAccount) {
              throw new Error(
                'Arbiter account is not available on the local Hardhat node.'
              );
            }

            const arbiterSigner =
              localProvider.getSigner(matchingAccount);

            // Confirm that the contract has not already been approved.
            const currentContract = escrowContract.connect(
              localProvider
            );

            const alreadyApproved =
              await currentContract.isApproved();

            if (alreadyApproved) {
              throw new Error('This escrow has already been approved.');
            }

            // Approve using the actual arbiter account.
            const receipt = await approve(
              escrowContract,
              arbiterSigner
            );

            console.log('Escrow approved:', receipt);

            // Update the card after successful approval.
            const element = document.getElementById(
              escrowContract.address
            );

            if (element) {
              element.className = 'complete';
              element.innerText = "✓ It's been approved!";
            }

          } catch (error) {
            console.error('Approval failed:', error);
            setWalletError(error.message);
            throw error;
          }
        },
      };

      setEscrows(current => [...current, escrow]);

      document.getElementById('arbiter').value = '';
      document.getElementById('beneficiary').value = '';
      document.getElementById('wei').value = '';

      setWalletError('');

    } catch (error) {
      console.error('Escrow deployment failed:', error);
      setWalletError(error.message);

    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="contract">
        <h1>New Contract</h1>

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
        <h1>Existing Contracts</h1>

        <div id="container">
          {escrows.map(escrow => (
            <Escrow
              key={escrow.address}
              {...escrow}
            />
          ))}
        </div>
      </div>
    </>
  );
}

export default App;
