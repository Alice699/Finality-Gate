// SPDX-License-Identifier: UNLICENSED
pragma solidity 0.8.30;

/// @notice A no-custody registry for synthetic orders. Does not move funds or verify finality.
contract FinalityGate {
    error EmptyOrderId();
    error EmptyAmount();
    error DuplicateOrder();

    mapping(address merchant => mapping(bytes32 orderId => uint96 amount)) public recordedAmount;

    event OrderRecorded(address indexed merchant, bytes32 indexed orderId, uint96 amount);

    /// @dev Order references are scoped to msg.sender. Do not put customer data on-chain.
    function record(bytes32 orderId, uint96 amount) external {
        if (orderId == bytes32(0)) revert EmptyOrderId();
        if (amount == 0) revert EmptyAmount();
        if (recordedAmount[msg.sender][orderId] != 0) revert DuplicateOrder();

        recordedAmount[msg.sender][orderId] = amount;
        emit OrderRecorded(msg.sender, orderId, amount);
    }
}
