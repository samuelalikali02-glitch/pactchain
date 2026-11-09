
const { ethers } = require("hardhat");
const { expect } = require("chai");

describe("PactChain EscrowFactoryV3", function () {
  let factory;
  let depositor;
  let beneficiary;
  let arbiter;

  const deposit = ethers.utils.parseEther("1");

  beforeEach(async function () {
    [depositor, beneficiary, arbiter] = await ethers.getSigners();

    const Factory = await ethers.getContractFactory("EscrowFactoryV3");
    factory = await Factory.deploy();
    await factory.deployed();
  });

  async function createEscrow() {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const addresses = await factory.getEscrows();
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    return EscrowV3.attach(addresses[0]);
  }

  it("should create and record a V3 escrow", async function () {
    const escrow = await createEscrow();

    expect(await factory.getEscrowCount()).to.equal(1);
    expect(await factory.isEscrow(escrow.address)).to.equal(true);
    expect(await escrow.depositor()).to.equal(await depositor.getAddress());
  });

  it("should reject an empty deposit", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await arbiter.getAddress(),
        await beneficiary.getAddress(),
        { value: 0 }
      )
    ).to.be.revertedWith("Deposit required");
  });

  it("should reject the depositor as arbiter", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await depositor.getAddress(),
        await beneficiary.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Depositor cannot be arbiter");
  });

  it("should reject the depositor as beneficiary", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await arbiter.getAddress(),
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Depositor cannot be beneficiary");
  });

  it("should support multiple V3 escrows", async function () {
    await createEscrow();
    await createEscrow();

    expect(await factory.getEscrowCount()).to.equal(2);
  });

  it("should support the complete refund workflow", async function () {
    const escrow = await createEscrow();

    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    expect(await escrow.isRefunded()).to.equal(true);
    expect(await ethers.provider.getBalance(escrow.address)).to.equal(0);
  });

  it("should support the complete payment workflow", async function () {
    const escrow = await createEscrow();

    await escrow.connect(arbiter).approve();

    expect(await escrow.isApproved()).to.equal(true);
    expect(await ethers.provider.getBalance(escrow.address)).to.equal(0);
  });
});
