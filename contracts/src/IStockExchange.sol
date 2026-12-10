// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice What the game needs from a place that sells stock tokens for USDC.
/// Testnet: MockStockExchange (fixed prices). Mainnet later: an adapter around the 0x Swap API / DEX pools.
interface IStockExchange {
    /// Pulls `usdcIn` USDC from the caller and sends stock tokens to the caller. Returns stock amount.
    function buy(address stock, uint256 usdcIn) external returns (uint256 stockOut);

    /// Pulls `stockIn` stock tokens from the caller and sends USDC to the caller. Returns USDC amount.
    function sell(address stock, uint256 stockIn) external returns (uint256 usdcOut);
}
