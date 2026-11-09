// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

contract RejectingReceiver {
    receive() external payable {
        revert("ETH rejected");
    }
}