
// SPDX-License-Identifier: MIT
pragma solidity 0.8.17;

import "../EscrowV3.sol";

// A depositor contract that rejects incoming ETH.
contract RejectingDepositor {
    EscrowV3 public escrow;

    constructor(
        address _arbiter,
        address _beneficiary
    ) payable {
        escrow = new EscrowV3{value: msg.value}(
            _arbiter,
            _beneficiary,
            address(this)
        );
    }

    function requestRefund() external {
        escrow.requestRefund();
    }

    receive() external payable {
        revert("ETH rejected");
    }
}

// A malicious depositor that attempts to request another
// refund while receiving an approved refund.
contract ReentrantDepositor {
    EscrowV3 public escrow;

    bool public refundReentrySucceeded;

    constructor(
        address _arbiter,
        address _beneficiary
    ) payable {
        escrow = new EscrowV3{value: msg.value}(
            _arbiter,
            _beneficiary,
            address(this)
        );
    }

    function requestRefund() external {
        escrow.requestRefund();
    }

    receive() external payable {
        (refundReentrySucceeded, ) = address(escrow).call(
            abi.encodeWithSelector(EscrowV3.requestRefund.selector)
        );
    }
}

// A beneficiary that attempts unauthorized calls during payment.
contract ReentrantBeneficiary {
    address public escrowAddress;

    bool public approveReentrySucceeded;
    bool public refundReentrySucceeded;

    function setEscrow(address _escrow) external {
        escrowAddress = _escrow;
    }

    receive() external payable {
        (approveReentrySucceeded, ) = escrowAddress.call(
            abi.encodeWithSelector(EscrowV3.approve.selector)
        );

        (refundReentrySucceeded, ) = escrowAddress.call(
            abi.encodeWithSelector(EscrowV3.requestRefund.selector)
        );
    }
}
