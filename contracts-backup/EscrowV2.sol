
// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

contract EscrowV2 {
    address public arbiter;
    address public beneficiary;
    address public depositor;

    bool public isApproved;

    event Approved(uint256 amount);

    constructor(
        address _arbiter,
        address _beneficiary,
        address _depositor
    ) payable {
        require(_arbiter != address(0), "Invalid arbiter");
        require(_beneficiary != address(0), "Invalid beneficiary");
        require(_depositor != address(0), "Invalid depositor");
        require(msg.value > 0, "Deposit required");

        arbiter = _arbiter;
        beneficiary = _beneficiary;
        depositor = _depositor;
    }

    function approve() external {
        require(msg.sender == arbiter, "Only arbiter");
        require(!isApproved, "Already approved");

        uint256 balance = address(this).balance;

        // Update state before transferring funds.
        isApproved = true;

        (bool sent, ) = payable(beneficiary).call{value: balance}("");

        require(sent, "Failed to send Ether");

        emit Approved(balance);
    }
}
