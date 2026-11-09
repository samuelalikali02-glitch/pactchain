
const { ethers } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();

  console.log("Deploying PactChain EscrowFactoryV3...");
  console.log("Deployer:", await deployer.getAddress());

  const Factory = await ethers.getContractFactory("EscrowFactoryV3");

  const factory = await Factory.deploy();
  await factory.deployed();

  console.log("EscrowFactoryV3 deployed at:", factory.address);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
