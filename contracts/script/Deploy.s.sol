// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {StocksOver, IERC20Like} from "../src/StocksOver.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockStockExchange} from "../src/mocks/MockStockExchange.sol";
import {TestUSDCFaucet} from "../src/mocks/TestUSDCFaucet.sol";
import {IStockExchange} from "../src/IStockExchange.sol";

/// Testnet deploy: test USDC, 24 test stock tokens priced at real Base prices from 2026-12-09, a fixed-price
/// test exchange, a USDC faucet and the game. Writes addresses to deployments/<chainId>.json.
///   forge script script/Deploy.s.sol --rpc-url $RPC_URL --private-key $PRIVATE_KEY --broadcast
contract Deploy is Script {
    function run() external {
        string[24] memory sym = [
            "AMC", "HIMS", "GME", //       Meme Alley
            "AAL", "RIVN", "UBER", //      On the Move
            "SOFI", "PYPL", "HOOD", //     Money Lane
            "SONY", "NFLX", "KO", //       Snack & Screen
            "ANT", "NVDA", "SPCX", //      Frontier
            "AMZN", "GOOGL", "MCD", //     Big Box
            "AAPL", "TSLA", "AMD", //      Gadget Row
            "MSFT", "META", "LLY" //       Penthouse
        ];
        string[24] memory nm = [
            "AMC Entertainment", "Hims & Hers", "GameStop",
            "American Airlines", "Rivian", "Uber",
            "SoFi", "PayPal", "Robinhood",
            "Sony", "Netflix", "Coca-Cola",
            "Anthropic", "NVIDIA", "SpaceX",
            "Amazon", "Alphabet", "McDonald's",
            "Apple", "Tesla", "AMD",
            "Microsoft", "Meta", "Eli Lilly"
        ];
        // USDC (6 decimals) per share
        uint256[24] memory px = [
            uint256(3_280_000), 14_090_000, 23_940_000,
            11_580_000, 11_920_000, 61_300_000,
            13_090_000, 57_290_000, 70_680_000,
            26_370_000, 59_150_000, 97_350_000,
            115_230_000, 131_210_000, 133_580_000,
            258_490_000, 283_430_000, 284_570_000,
            353_080_000, 357_590_000, 413_240_000,
            464_320_000, 657_020_000, 1_422_630_000
        ];
        uint256[8] memory groupPrices = [uint256(2e6), 3e6, 4e6, 5e6, 8e6, 10e6, 12e6, 15e6];
        uint256 cooldown = vm.envOr("ROLL_COOLDOWN", uint256(10));
        uint256 bankSeed = vm.envOr("BANK_SEED", uint256(500e6));

        vm.startBroadcast();
        address me = msg.sender;
        MockERC20 usdc = new MockERC20("StocksOver Test USDC", "tUSDC", 6);
        MockStockExchange ex = new MockStockExchange(usdc);
        usdc.setMinter(address(ex), true);
        TestUSDCFaucet faucet = new TestUSDCFaucet(usdc);
        usdc.setMinter(address(faucet), true);

        address[24] memory stocks;
        for (uint256 i = 0; i < 24; i++) {
            MockERC20 s = new MockERC20(string.concat("Test ", nm[i]), string.concat("t", sym[i]), 18);
            s.setMinter(address(ex), true);
            ex.setPrice(address(s), px[i]);
            stocks[i] = address(s);
        }

        StocksOver game = new StocksOver(IERC20Like(address(usdc)), IStockExchange(address(ex)), stocks, groupPrices, cooldown);
        usdc.mint(me, bankSeed);
        usdc.approve(address(game), bankSeed);
        game.fundBank(bankSeed);
        vm.stopBroadcast();

        string memory o = "d";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeUint(o, "deployBlock", block.number);
        vm.serializeAddress(o, "usdc", address(usdc));
        vm.serializeAddress(o, "exchange", address(ex));
        vm.serializeAddress(o, "faucet", address(faucet));
        vm.serializeAddress(o, "stocks", _arr(stocks));
        string memory json = vm.serializeAddress(o, "game", address(game));
        vm.writeJson(json, string.concat("deployments/", vm.toString(block.chainid), ".json"));
        console.log("game", address(game));
    }

    function _arr(address[24] memory a) internal pure returns (address[] memory out) {
        out = new address[](24);
        for (uint256 i = 0; i < 24; i++) out[i] = a[i];
    }
}
