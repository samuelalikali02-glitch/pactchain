
// scripts/deploy-factory.js

const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();

  console.log("Deploying PactChain EscrowFactory...");
  console.log("Deployer:", await deployer.getAddress());

  const EscrowFactory = await ethers.getContractFactory(
    "EscrowFactory"
  );

  const factory = await EscrowFactory.deploy();

  await factory.deployed();

  console.log("EscrowFactory deployed at:", factory.address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
