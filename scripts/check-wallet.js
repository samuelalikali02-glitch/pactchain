const hre = require("hardhat");

async function main() {
  const [wallet] = await hre.ethers.getSigners();

  console.log("Connected to Sepolia");
  console.log("Wallet address:", wallet.address);

  const balance = await hre.ethers.provider.getBalance(wallet.address);

  console.log(
    "Wallet balance:",
    hre.ethers.utils.formatEther(balance),
    "Sepolia ETH"
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});