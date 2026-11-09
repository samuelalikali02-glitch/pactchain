
// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

import "./EscrowV2.sol";

contract EscrowFactory {
    address[] public escrows;

    mapping(address => bool) public isEscrow;

    event EscrowCreated(
        address indexed escrowAddress,
        address indexed depositor,
        address indexed beneficiary,
        address arbiter,
        uint256 amount
    );

    function createEscrow(
        address _arbiter,
        address _beneficiary
    ) external payable returns (address) {
        require(_arbiter != address(0), "Invalid arbiter");
        require(_beneficiary != address(0), "Invalid beneficiary");
        require(_arbiter != _beneficiary, "Arbiter and beneficiary must differ");
        require(msg.value > 0, "Deposit required");

        EscrowV2 newEscrow = new EscrowV2{value: msg.value}(
            _arbiter,
            _beneficiary,
            msg.sender
        );

        address escrowAddress = address(newEscrow);

        escrows.push(escrowAddress);
        isEscrow[escrowAddress] = true;

        emit EscrowCreated(
            escrowAddress,
            msg.sender,
            _beneficiary,
            _arbiter,
            msg.value
        );

        return escrowAddress;
    }

    function getEscrowCount() external view returns (uint256) {
        return escrows.length;
    }

    function getEscrows() external view returns (address[] memory) {
        return escrows;
    }
}
