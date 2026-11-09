
const { ethers } = require("hardhat");
const { expect } = require("chai");

describe("PactChain EscrowFactory", function () {
  let factory;
  let depositor;
  let beneficiary;
  let arbiter;

  const deposit = ethers.utils.parseEther("1");

  beforeEach(async function () {
    [depositor, beneficiary, arbiter] = await ethers.getSigners();

    const EscrowFactory = await ethers.getContractFactory(
      "EscrowFactory"
    );

    factory = await EscrowFactory.deploy();
    await factory.deployed();
  });

  it("should create a new escrow", async function () {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    expect(await factory.getEscrowCount()).to.equal(1);
  });

  it("should record the escrow address on-chain", async function () {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const addresses = await factory.getEscrows();

    expect(addresses.length).to.equal(1);
    expect(await factory.isEscrow(addresses[0])).to.equal(true);
  });

  it("should record the correct depositor, arbiter and beneficiary", async function () {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const addresses = await factory.getEscrows();

    const EscrowV2 = await ethers.getContractFactory("EscrowV2");
    const escrow = EscrowV2.attach(addresses[0]);

    expect(await escrow.depositor()).to.equal(
      await depositor.getAddress()
    );

    expect(await escrow.arbiter()).to.equal(
      await arbiter.getAddress()
    );

    expect(await escrow.beneficiary()).to.equal(
      await beneficiary.getAddress()
    );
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

  it("should reject an unauthorized approval", async function () {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const addresses = await factory.getEscrows();

    const EscrowV2 = await ethers.getContractFactory("EscrowV2");
    const escrow = EscrowV2.attach(addresses[0]);

    await expect(
      escrow.connect(beneficiary).approve()
    ).to.be.revertedWith("Only arbiter");
  });

  it("should release funds after arbiter approval", async function () {
    await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const addresses = await factory.getEscrows();

    const EscrowV2 = await ethers.getContractFactory("EscrowV2");
    const escrow = EscrowV2.attach(addresses[0]);

    const before = await ethers.provider.getBalance(
      await beneficiary.getAddress()
    );

    await escrow.connect(arbiter).approve();

    const after = await ethers.provider.getBalance(
      await beneficiary.getAddress()
    );

    expect(after.sub(before)).to.equal(deposit);
    expect(await escrow.isApproved()).to.equal(true);
  });
});
