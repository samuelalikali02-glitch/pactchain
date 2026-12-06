# PactChain — Legacy Escrow DApp

> **Portfolio archive:** This repository contains an earlier PactChain implementation. It is retained to document an earlier stage of the project and is **not** the current PactChain architecture or production codebase.

PactChain is an Ethereum escrow application prototype built with Solidity, Hardhat, React and ethers.js. This version focuses on an ETH-only escrow flow on the Sepolia test network.

## What this version demonstrates

- A factory contract that creates individual escrow contracts.
- An escrow workflow with three distinct roles: depositor, beneficiary and arbiter.
- ETH deposits held by an escrow contract until the arbiter approves payment.
- A depositor-initiated refund request followed by arbiter approval.
- Contract events and a frontend event scanner for escrow activity.
- A React interface with wallet connection and Sepolia network checks.

The contracts in this archive are experimental portfolio code. They have not been represented as independently audited or production-ready. Do not use this version to hold real funds.

## Architecture

- **Smart contracts:** Solidity 0.8.17; `EscrowFactoryV3` deploys `EscrowV3` instances.
- **Development and tests:** Hardhat, ethers.js and Chai.
- **Frontend:** React, ethers.js and Reown AppKit.
- **Network:** Sepolia testnet (chain ID `11155111`).

The contract enforces separate depositor, beneficiary and arbiter roles. The arbiter can approve payment to the beneficiary or approve a refund after the depositor requests one.

## Repository layout

```text
contracts/       Solidity escrow and factory contracts
test/            Hardhat contract tests
scripts/         Sepolia deployment and wallet utility scripts
app/             React frontend
hardhat.config.js Hardhat and Sepolia configuration
```

## Run locally

Requirements: Node.js and npm.

1. Install root dependencies:

   ```bash
   npm install
   ```

2. Compile the contracts:

   ```bash
   npx hardhat compile
   ```

3. Run the contract tests:

   ```bash
   npx hardhat test
   ```

4. Install frontend dependencies and start the React app:

   ```bash
   cd app
   npm install
   npm start
   ```

The frontend runs at `http://localhost:3000` by default.

## Sepolia configuration

Copy `.env.example` to `.env` in the repository root and supply your own Sepolia RPC endpoint and a **dedicated test wallet private key**. Never commit `.env` or use a wallet that holds real assets.

Required variables:

- `SEPOLIA_RPC_URL`
- `SEPOLIA_PRIVATE_KEY`

The deployment scripts use these variables. Keep the private key local and funded only with Sepolia test ETH.

## Important scope and status

- This is an older, single-chain, ETH-only escrow implementation.
- It is separate from the redesigned PactChain architecture and its multi-rail payment direction.
- Sepolia is a test network; deployments and balances there are not real-world payment functionality.
- No independent security audit is claimed.
- The repository does not currently include a repository-wide license file. Individual Solidity source files declare SPDX identifiers; check the relevant source and third-party dependency licenses before reuse.

## Security

Please see [SECURITY.md](SECURITY.md) for responsible disclosure guidance.
