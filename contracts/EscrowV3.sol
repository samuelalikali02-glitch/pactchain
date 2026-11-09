// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

contract EscrowV3 {
    address public arbiter;
    address public beneficiary;
    address public depositor;

    bool public isApproved;
    bool public refundRequested;
    bool public isRefunded;

    event Approved(uint256 amount);
    event RefundRequested(address indexed depositor);
    event Refunded(uint256 amount);

    constructor(
        address _arbiter,
        address _beneficiary,
        address _depositor
    ) payable {
        require(_arbiter != address(0), "Invalid arbiter");
        require(_beneficiary != address(0), "Invalid beneficiary");
        require(_depositor != address(0), "Invalid depositor");

        require(
            _arbiter != _beneficiary,
            "Arbiter and beneficiary must differ"
        );

        require(
            _arbiter != _depositor,
            "Arbiter and depositor must differ"
        );

        require(
            _beneficiary != _depositor,
            "Beneficiary and depositor must differ"
        );

        require(msg.value > 0, "Deposit required");

        arbiter = _arbiter;
        beneficiary = _beneficiary;
        depositor = _depositor;
    }

    function approve() external {
        require(msg.sender == arbiter, "Only arbiter");
        require(!isApproved, "Already approved");
        require(!isRefunded, "Already refunded");
        require(!refundRequested, "Refund already requested");

        // Update state before transferring ETH.
        isApproved = true;

        uint256 balance = address(this).balance;

        (bool sent, ) = payable(beneficiary).call{value: balance}("");

        require(sent, "Payment failed");

        emit Approved(balance);
    }

    function requestRefund() external {
        require(msg.sender == depositor, "Only depositor");
        require(!isApproved, "Already approved");
        require(!isRefunded, "Already refunded");
        require(!refundRequested, "Refund already requested");

        refundRequested = true;

        emit RefundRequested(depositor);
    }

    function approveRefund() external {
        require(msg.sender == arbiter, "Only arbiter");
        require(refundRequested, "No refund requested");
        require(!isApproved, "Already approved");
        require(!isRefunded, "Already refunded");

        // Update state before transferring ETH.
        isRefunded = true;

        uint256 balance = address(this).balance;

        (bool sent, ) = payable(depositor).call{value: balance}("");

        require(sent, "Refund failed");

        emit Refunded(balance);
    }
}