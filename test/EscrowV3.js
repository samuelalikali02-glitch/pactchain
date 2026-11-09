
const { ethers } = require("hardhat");
const { expect } = require("chai");

describe("PactChain EscrowV3", function () {
  let escrow;
  let depositor;
  let beneficiary;
  let arbiter;

  const deposit = ethers.utils.parseEther("1");

  beforeEach(async function () {
    [depositor, beneficiary, arbiter] = await ethers.getSigners();

    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    escrow = await EscrowV3.connect(depositor).deploy(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      await depositor.getAddress(),
      { value: deposit }
    );

    await escrow.deployed();
  });

  // Initial funding

  it("should accept the initial deposit", async function () {
    expect(await ethers.provider.getBalance(escrow.address))
      .to.equal(deposit);
  });

  // Constructor validation

  it("should reject a zero arbiter address", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        ethers.constants.AddressZero,
        await beneficiary.getAddress(),
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Invalid arbiter");
  });

  it("should reject a zero beneficiary address", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await arbiter.getAddress(),
        ethers.constants.AddressZero,
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Invalid beneficiary");
  });

  it("should reject a zero depositor address", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await arbiter.getAddress(),
        await beneficiary.getAddress(),
        ethers.constants.AddressZero,
        { value: deposit }
      )
    ).to.be.revertedWith("Invalid depositor");
  });

  it("should reject the same arbiter and beneficiary", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await arbiter.getAddress(),
        await arbiter.getAddress(),
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Arbiter and beneficiary must differ");
  });

  it("should reject the depositor as arbiter during direct deployment", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await depositor.getAddress(),
        await beneficiary.getAddress(),
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Arbiter and depositor must differ");
  });

  it("should reject the depositor as beneficiary during direct deployment", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await arbiter.getAddress(),
        await depositor.getAddress(),
        await depositor.getAddress(),
        { value: deposit }
      )
    ).to.be.revertedWith("Beneficiary and depositor must differ");
  });

  // Refund workflow

  it("should allow only the depositor to request a refund", async function () {
    await expect(
      escrow.connect(beneficiary).requestRefund()
    ).to.be.revertedWith("Only depositor");

    await escrow.connect(depositor).requestRefund();

    expect(await escrow.refundRequested()).to.equal(true);
  });

  it("should allow the arbiter to approve a refund", async function () {
    await escrow.connect(depositor).requestRefund();

    const before = await ethers.provider.getBalance(
      await depositor.getAddress()
    );

    await escrow.connect(arbiter).approveRefund();

    const after = await ethers.provider.getBalance(
      await depositor.getAddress()
    );

    expect(after.sub(before)).to.equal(deposit);
    expect(await escrow.isRefunded()).to.equal(true);
  });

  it("should reject a refund approval without a request", async function () {
    await expect(
      escrow.connect(arbiter).approveRefund()
    ).to.be.revertedWith("No refund requested");
  });

  it("should prevent approval after a refund request", async function () {
    await escrow.connect(depositor).requestRefund();

    await expect(
      escrow.connect(arbiter).approve()
    ).to.be.revertedWith("Refund already requested");
  });

  it("should prevent refunds after payment approval", async function () {
    await escrow.connect(arbiter).approve();

    await expect(
      escrow.connect(depositor).requestRefund()
    ).to.be.revertedWith("Already approved");
  });

  it("should prevent a second refund", async function () {
    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    await expect(
      escrow.connect(arbiter).approveRefund()
    ).to.be.revertedWith("Already refunded");
  });

  // Failed ETH transfer protection

  it("should preserve escrow state and funds if the beneficiary rejects ETH", async function () {
    const RejectingReceiver = await ethers.getContractFactory(
      "RejectingReceiver"
    );

    const rejectingReceiver = await RejectingReceiver.deploy();
    await rejectingReceiver.deployed();

    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    const rejectingEscrow = await EscrowV3.connect(depositor).deploy(
      await arbiter.getAddress(),
      rejectingReceiver.address,
      await depositor.getAddress(),
      { value: deposit }
    );

    await rejectingEscrow.deployed();

    await expect(
      rejectingEscrow.connect(arbiter).approve()
    ).to.be.revertedWith("Payment failed");

    expect(await rejectingEscrow.isApproved()).to.equal(false);

    expect(
      await ethers.provider.getBalance(rejectingEscrow.address)
    ).to.equal(deposit);
  });

  it("should preserve refund state and funds if the depositor rejects ETH", async function () {
    const RejectingDepositor = await ethers.getContractFactory(
      "RejectingDepositor"
    );

    const rejectingDepositor = await RejectingDepositor.deploy(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    await rejectingDepositor.deployed();

    const rejectingEscrow = await ethers.getContractAt(
      "EscrowV3",
      await rejectingDepositor.escrow()
    );

    await rejectingDepositor.requestRefund();

    await expect(
      rejectingEscrow.connect(arbiter).approveRefund()
    ).to.be.revertedWith("Refund failed");

    expect(await rejectingEscrow.refundRequested()).to.equal(true);
    expect(await rejectingEscrow.isRefunded()).to.equal(false);

    expect(
      await ethers.provider.getBalance(rejectingEscrow.address)
    ).to.equal(deposit);
  });

  // Reentrancy attempts

  it("should prevent a depositor from requesting another refund during refund transfer", async function () {
    const ReentrantDepositor = await ethers.getContractFactory(
      "ReentrantDepositor"
    );

    const maliciousDepositor = await ReentrantDepositor.deploy(
      await arbiter.getAddress(),
      await beneficiary.getAddress(),
      { value: deposit }
    );

    await maliciousDepositor.deployed();

    const maliciousEscrow = await ethers.getContractAt(
      "EscrowV3",
      await maliciousDepositor.escrow()
    );

    await maliciousDepositor.requestRefund();

    await maliciousEscrow.connect(arbiter).approveRefund();

    expect(
      await maliciousDepositor.refundReentrySucceeded()
    ).to.equal(false);

    expect(await maliciousEscrow.isRefunded()).to.equal(true);

    expect(
      await ethers.provider.getBalance(maliciousEscrow.address)
    ).to.equal(0);
  });

  it("should prevent a beneficiary from making unauthorized reentrant calls during payment", async function () {
    const ReentrantBeneficiary = await ethers.getContractFactory(
      "ReentrantBeneficiary"
    );

    const maliciousBeneficiary = await ReentrantBeneficiary.deploy();
    await maliciousBeneficiary.deployed();

    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    const maliciousEscrow = await EscrowV3.connect(depositor).deploy(
      await arbiter.getAddress(),
      maliciousBeneficiary.address,
      await depositor.getAddress(),
      { value: deposit }
    );

    await maliciousEscrow.deployed();

    await maliciousBeneficiary.setEscrow(maliciousEscrow.address);

    await maliciousEscrow.connect(arbiter).approve();

    expect(
      await maliciousBeneficiary.approveReentrySucceeded()
    ).to.equal(false);

    expect(
      await maliciousBeneficiary.refundReentrySucceeded()
    ).to.equal(false);

    expect(await maliciousEscrow.isApproved()).to.equal(true);

    expect(
      await ethers.provider.getBalance(maliciousEscrow.address)
    ).to.equal(0);
  });

  // Additional security tests

  it("should reject payment approval from a non-arbiter", async function () {
    await expect(
      escrow.connect(beneficiary).approve()
    ).to.be.revertedWith("Only arbiter");
  });

  it("should reject payment approval from the depositor", async function () {
    await expect(
      escrow.connect(depositor).approve()
    ).to.be.revertedWith("Only arbiter");
  });

  it("should reject refund approval from a non-arbiter", async function () {
    await escrow.connect(depositor).requestRefund();

    await expect(
      escrow.connect(beneficiary).approveRefund()
    ).to.be.revertedWith("Only arbiter");
  });

  it("should reject refund requests from the arbiter", async function () {
    await expect(
      escrow.connect(arbiter).requestRefund()
    ).to.be.revertedWith("Only depositor");
  });

  it("should prevent a second payment approval", async function () {
    await escrow.connect(arbiter).approve();

    await expect(
      escrow.connect(arbiter).approve()
    ).to.be.revertedWith("Already approved");
  });

  it("should prevent the depositor from requesting a refund twice", async function () {
    await escrow.connect(depositor).requestRefund();

    await expect(
      escrow.connect(depositor).requestRefund()
    ).to.be.revertedWith("Refund already requested");
  });

  it("should reject an escrow with a zero ETH deposit", async function () {
    const EscrowV3 = await ethers.getContractFactory("EscrowV3");

    await expect(
      EscrowV3.deploy(
        await arbiter.getAddress(),
        await beneficiary.getAddress(),
        await depositor.getAddress(),
        { value: 0 }
      )
    ).to.be.revertedWith("Deposit required");
  });
  
  // Payment and refund event verification

  it("should emit Approved with the exact payment amount", async function () {
    await expect(
      escrow.connect(arbiter).approve()
    )
      .to.emit(escrow, "Approved")
      .withArgs(deposit);
  });

  it("should emit RefundRequested with the depositor address", async function () {
    await expect(
      escrow.connect(depositor).requestRefund()
    )
      .to.emit(escrow, "RefundRequested")
      .withArgs(await depositor.getAddress());
  });

  it("should emit Refunded with the exact refund amount", async function () {
    await escrow.connect(depositor).requestRefund();

    await expect(
      escrow.connect(arbiter).approveRefund()
    )
      .to.emit(escrow, "Refunded")
      .withArgs(deposit);
  });

  // Final balance verification

  it("should leave zero ETH in escrow after successful payment", async function () {
    await escrow.connect(arbiter).approve();

    expect(
      await ethers.provider.getBalance(escrow.address)
    ).to.equal(0);
  });

  it("should leave zero ETH in escrow after successful refund", async function () {
    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    expect(
      await ethers.provider.getBalance(escrow.address)
    ).to.equal(0);
  });

  it("should transfer the exact deposit to the beneficiary", async function () {
    const beneficiaryAddress = await beneficiary.getAddress();

    const balanceBefore = await ethers.provider.getBalance(
      beneficiaryAddress
    );

    await escrow.connect(arbiter).approve();

    const balanceAfter = await ethers.provider.getBalance(
      beneficiaryAddress
    );

    expect(balanceAfter.sub(balanceBefore)).to.equal(deposit);
  });

  // Final state verification

  it("should set the correct state after successful payment", async function () {
    await escrow.connect(arbiter).approve();

    expect(await escrow.isApproved()).to.equal(true);
    expect(await escrow.refundRequested()).to.equal(false);
    expect(await escrow.isRefunded()).to.equal(false);
  });

  it("should set the correct state after successful refund", async function () {
    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    expect(await escrow.isApproved()).to.equal(false);
    expect(await escrow.refundRequested()).to.equal(true);
    expect(await escrow.isRefunded()).to.equal(true);
  });

  // Post-completion protection

  it("should reject all further payment and refund actions after payment", async function () {
    await escrow.connect(arbiter).approve();

    await expect(
      escrow.connect(arbiter).approve()
    ).to.be.revertedWith("Already approved");

    await expect(
      escrow.connect(depositor).requestRefund()
    ).to.be.revertedWith("Already approved");

    await expect(
      escrow.connect(arbiter).approveRefund()
    ).to.be.revertedWith("No refund requested");
  });

  it("should reject all further payment and refund actions after refund", async function () {
    await escrow.connect(depositor).requestRefund();
    await escrow.connect(arbiter).approveRefund();

    await expect(
      escrow.connect(arbiter).approve()
    ).to.be.revertedWith("Already refunded");

    await expect(
      escrow.connect(depositor).requestRefund()
    ).to.be.revertedWith("Already refunded");

    await expect(
      escrow.connect(arbiter).approveRefund()
    ).to.be.revertedWith("Already refunded");
  });

});
