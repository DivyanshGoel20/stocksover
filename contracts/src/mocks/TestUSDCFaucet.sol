// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";

/// @notice Hands out test USDC so testers can play. One claim per address per cooldown.
contract TestUSDCFaucet {
    MockERC20 public immutable usdc;
    uint256 public constant AMOUNT = 100e6; // $100 test USDC
    uint256 public constant COOLDOWN = 1 hours;
    mapping(address => uint256) public lastClaim;

    event Claimed(address indexed who, uint256 amount);

    constructor(MockERC20 usdc_) {
        usdc = usdc_;
    }

    function claim() external {
        require(block.timestamp >= lastClaim[msg.sender] + COOLDOWN || lastClaim[msg.sender] == 0, "wait");
        lastClaim[msg.sender] = block.timestamp;
        usdc.mint(msg.sender, AMOUNT);
        emit Claimed(msg.sender, AMOUNT);
    }
}
