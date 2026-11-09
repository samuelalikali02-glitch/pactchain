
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
    const tx = await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    await tx.wait();

    const addresses = await factory.getEscrows();
    const latestAddress = addresses[addresses.length - 1];

    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    return EscrowV3.attach(latestAddress);
  }

  it("should create and record a V3 escrow", async function () {
    const escrow = await createEscrow();

    expect(await factory.getEscrowCount()).to.equal(1);
    expect(await factory.isEscrow(escrow.address)).to.equal(true);

    expect(await escrow.depositor()).to.equal(
      await depositor.getAddress()
    );

    expect(await escrow.beneficiary()).to.equal(
      await beneficiary.getAddress()
    );

    expect(await escrow.arbiter()).to.equal(
      await arbiter.getAddress()
    );

    const balance = await ethers.provider.getBalance(escrow.address);

    expect(balance.toString()).to.equal(deposit.toString());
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
    const firstEscrow = await createEscrow();
    const secondEscrow = await createEscrow();

    expect(firstEscrow.address).to.not.equal(secondEscrow.address);
    expect(await factory.getEscrowCount()).to.equal(2);
  });

  it("should support the complete refund workflow", async function () {
    const escrow = await createEscrow();

    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    expect(await escrow.isRefunded()).to.equal(true);

    const balance = await ethers.provider.getBalance(escrow.address);

    expect(balance.toString()).to.equal("0");
  });

  it("should support the complete payment workflow", async function () {
    const escrow = await createEscrow();

    await escrow.connect(arbiter).approve();

    expect(await escrow.isApproved()).to.equal(true);

    const balance = await ethers.provider.getBalance(escrow.address);

    expect(balance.toString()).to.equal("0");
  });

  it("should emit EscrowCreated with the correct event arguments", async function () {
    const tx = await factory.connect(depositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    const receipt = await tx.wait();

    const event = receipt.events.find(
      (item) => item.event === "EscrowCreated"
    );

    expect(event).to.not.equal(undefined);

    expect(event.args.escrowAddress).to.equal(
      await factory.escrows(0)
    );

    expect(event.args.depositor).to.equal(
      await depositor.getAddress()
    );

    expect(event.args.beneficiary).to.equal(
      await beneficiary.getAddress()
    );

    expect(event.args.arbiter).to.equal(
      await arbiter.getAddress()
    );

    expect(event.args.amount.toString()).to.equal(
      deposit.toString()
    );
  });

  it("should reject a zero arbiter address", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        ethers.constants.AddressZero,
        await beneficiary.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Invalid arbiter");
  });

  it("should reject a zero beneficiary address", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await arbiter.getAddress(),
        ethers.constants.AddressZero,
        { value: deposit }
      )
    ).to.be.revertedWith("Invalid beneficiary");
  });

  it("should reject identical arbiter and beneficiary addresses", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await arbiter.getAddress(),
        await arbiter.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Arbiter and beneficiary must differ");
  });

  it("should register each created escrow independently", async function () {
    const firstEscrow = await createEscrow();
    const secondEscrow = await createEscrow();

    const firstAddress = await factory.escrows(0);
    const secondAddress = await factory.escrows(1);

    expect(firstAddress).to.equal(firstEscrow.address);
    expect(secondAddress).to.equal(secondEscrow.address);
    expect(firstAddress).to.not.equal(secondAddress);

    expect(await factory.isEscrow(firstAddress)).to.equal(true);
    expect(await factory.isEscrow(secondAddress)).to.equal(true);
    expect(await factory.getEscrowCount()).to.equal(2);
  });

  it("should not register an escrow when creation fails", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await arbiter.getAddress(),
        await beneficiary.getAddress(),
        { value: 0 }
      )
    ).to.be.revertedWith("Deposit required");

    expect(await factory.getEscrowCount()).to.equal(0);
  });

  it("should not mark an ordinary wallet as an escrow", async function () {
    expect(
      await factory.isEscrow(await depositor.getAddress())
    ).to.equal(false);
  });
  
  // Additional factory security and isolation tests

  it("should return an empty escrow list before any creation", async function () {
    expect(await factory.getEscrowCount()).to.equal(0);
    expect(await factory.getEscrows()).to.deep.equal([]);
  });

  it("should not retain ETH after forwarding a deposit to an escrow", async function () {
    const escrow = await createEscrow();

    expect(
      await ethers.provider.getBalance(factory.address)
    ).to.equal(0);

    expect(
      await ethers.provider.getBalance(escrow.address)
    ).to.equal(deposit);
  });

  it("should allow different depositors to create independent escrows", async function () {
    const [, , , secondDepositor] = await ethers.getSigners();

    const firstEscrow = await createEscrow();

    const tx = await factory.connect(secondDepositor).createEscrow(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    await tx.wait();

    const addresses = await factory.getEscrows();

    const EscrowV3 = await ethers.getContractFactory("EscrowV3");
    const secondEscrow = EscrowV3.attach(addresses[1]);

    expect(await firstEscrow.depositor()).to.equal(
      await depositor.getAddress()
    );

    expect(await secondEscrow.depositor()).to.equal(
      await secondDepositor.getAddress()
    );

    expect(await factory.getEscrowCount()).to.equal(2);
    expect(await factory.isEscrow(firstEscrow.address)).to.equal(true);
    expect(await factory.isEscrow(secondEscrow.address)).to.equal(true);
  });

  it("should keep escrow balances independent when one escrow is paid", async function () {
    const firstEscrow = await createEscrow();
    const secondEscrow = await createEscrow();

    await firstEscrow.connect(arbiter).approve();

    expect(
      await ethers.provider.getBalance(firstEscrow.address)
    ).to.equal(0);

    expect(
      await ethers.provider.getBalance(secondEscrow.address)
    ).to.equal(deposit);

    expect(await secondEscrow.isApproved()).to.equal(false);
    expect(await firstEscrow.isApproved()).to.equal(true);
  });

  it("should keep escrow balances independent when one escrow is refunded", async function () {
    const firstEscrow = await createEscrow();
    const secondEscrow = await createEscrow();

    await firstEscrow.connect(depositor).requestRefund();
    await firstEscrow.connect(arbiter).approveRefund();

    expect(
      await ethers.provider.getBalance(firstEscrow.address)
    ).to.equal(0);

    expect(
      await ethers.provider.getBalance(secondEscrow.address)
    ).to.equal(deposit);

    expect(await secondEscrow.isRefunded()).to.equal(false);
    expect(await firstEscrow.isRefunded()).to.equal(true);
  });

  it("should leave the registry unchanged after invalid role creation", async function () {
    await expect(
      factory.connect(depositor).createEscrow(
        await depositor.getAddress(),
        await beneficiary.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Depositor cannot be arbiter");

    expect(await factory.getEscrowCount()).to.equal(0);
    expect(await factory.getEscrows()).to.deep.equal([]);
    expect(
      await factory.isEscrow(await depositor.getAddress())
    ).to.equal(false);
  });

});

