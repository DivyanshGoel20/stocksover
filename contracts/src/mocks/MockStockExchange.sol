// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";
import {IStockExchange} from "../IStockExchange.sol";

/// @notice Testnet stand-in for a real stock DEX. Sells and buys back test stock tokens at a fixed price
/// set by the admin (taken from real Base prices on 2026-12-09). It must be a minter of USDC and every stock.
contract MockStockExchange is IStockExchange {
    MockERC20 public immutable usdc;
    address public admin;

    /// USDC (6 decimals) for one whole stock token (10 ** stock decimals units).
    mapping(address => uint256) public priceOf;

    event PriceSet(address indexed stock, uint256 price);
    event Bought(address indexed buyer, address indexed stock, uint256 usdcIn, uint256 stockOut);
    event Sold(address indexed seller, address indexed stock, uint256 stockIn, uint256 usdcOut);

    constructor(MockERC20 usdc_) {
        usdc = usdc_;
        admin = msg.sender;
    }

    function setPrice(address stock, uint256 price) external {
        require(msg.sender == admin, "not admin");
        require(price > 0, "price");
        priceOf[stock] = price;
        emit PriceSet(stock, price);
    }

    function buy(address stock, uint256 usdcIn) external returns (uint256 stockOut) {
        uint256 price = priceOf[stock];
        require(price > 0, "unknown stock");
        uint256 one = 10 ** MockERC20(stock).decimals();
        stockOut = (usdcIn * one) / price;
        require(stockOut > 0, "too small");
        usdc.transferFrom(msg.sender, address(this), usdcIn);
        usdc.burn(address(this), usdcIn);
        MockERC20(stock).mint(msg.sender, stockOut);
        emit Bought(msg.sender, stock, usdcIn, stockOut);
    }

    function sell(address stock, uint256 stockIn) external returns (uint256 usdcOut) {
        uint256 price = priceOf[stock];
        require(price > 0, "unknown stock");
        uint256 one = 10 ** MockERC20(stock).decimals();
        usdcOut = (stockIn * price) / one;
        MockERC20(stock).transferFrom(msg.sender, address(this), stockIn);
        MockERC20(stock).burn(address(this), stockIn);
        usdc.mint(msg.sender, usdcOut);
        emit Sold(msg.sender, stock, stockIn, usdcOut);
    }
}
