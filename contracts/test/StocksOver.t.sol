// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {StocksOver, IERC20Like} from "../src/StocksOver.sol";
import {MockERC20} from "../src/mocks/MockERC20.sol";
import {MockStockExchange} from "../src/mocks/MockStockExchange.sol";
import {IStockExchange} from "../src/IStockExchange.sol";
import {TestUSDCFaucet, IDepositFor} from "../src/mocks/TestUSDCFaucet.sol";

/// Test harness: lets tests place players and force dice/cards without fighting randomness.
contract StocksOverHarness is StocksOver {
    constructor(IERC20Like u, IStockExchange e, address[24] memory s, uint256[8] memory g)
        StocksOver(u, e, s, g, 0)
    {}

    function hPlace(address who, uint8 pos) external {
        players[who].pos = pos;
    }

    function hLand(address who) external {
        _land(who, 0);
    }

    function hCard(address who, uint8 card) external {
        Player storage p = players[who];
        if (card == CARD_HOT_TIP) _bankPays(p, who, CARD_CASH);
        else if (card == CARD_SEC_FINE) _playerPaysBank(p, who, CARD_CASH);
        else if (card == CARD_DIVIDEND) _bankPays(p, who, PER_TILE * p.tilesOwned);
        else if (card == CARD_UPKEEP) _playerPaysBank(p, who, PER_TILE * p.tilesOwned);
    }

    function hWheel(address who, uint8 slot) external {
        Player storage p = players[who];
        int256 a = wheelSlot(slot);
        if (a > 0) _bankPays(p, who, uint256(a));
        else if (a < 0) _playerPaysBank(p, who, uint256(-a));
    }
}

contract StocksOverTest is Test {
    MockERC20 usdc;
    MockStockExchange ex;
    StocksOverHarness game;
    MockERC20[24] stocks;
    address alice = address(0xA11CE);
    address bob = address(0xB0B);
    address carol = address(0xCA201);

    uint256[8] groupPrices = [uint256(2e6), 3e6, 4e6, 5e6, 8e6, 10e6, 12e6, 15e6];

    function setUp() public {
        vm.warp(1_765_000_000);
        usdc = new MockERC20("Test USDC", "USDC", 6);
        ex = new MockStockExchange(usdc);
        usdc.setMinter(address(ex), true);
        address[24] memory addrs;
        for (uint256 i = 0; i < 24; i++) {
            stocks[i] = new MockERC20("Stock", "STK", 8);
            stocks[i].setMinter(address(ex), true);
            ex.setPrice(address(stocks[i]), 100e6); // $100 per share
            addrs[i] = address(stocks[i]);
        }
        game = new StocksOverHarness(IERC20Like(address(usdc)), IStockExchange(address(ex)), addrs, groupPrices);
        usdc.mint(address(this), 1000e6);
        usdc.approve(address(game), type(uint256).max);
        game.fundBank(100e6);
        _join(alice, 50e6);
        _join(bob, 50e6);
        _join(carol, 50e6);
    }

    function _join(address who, uint256 amt) internal {
        usdc.mint(who, amt);
        vm.startPrank(who);
        usdc.approve(address(game), type(uint256).max);
        game.deposit(amt);
        vm.stopPrank();
    }

    function _bal(address who) internal view returns (uint256) {
        return game.getPlayer(who).balance;
    }

    function _buyAt(address who, uint8 sq) internal {
        game.hPlace(who, sq);
        game.hLand(who);
        vm.prank(who);
        game.buy();
    }

    /// Commit a roll, seal the block with a chosen hash, reveal it.
    function _rollReveal(address who, bytes32 h) internal {
        vm.prank(who);
        game.roll();
        uint256 b = vm.getBlockNumber();
        vm.setBlockhash(b, h);
        vm.roll(b + 1);
        game.reveal(who);
    }

    /// Sum of player balances + bank must equal the USDC held by the game (stock purchases leave it).
    function _checkBooks() internal view {
        uint256 sum = game.bank();
        address[3] memory ps = [alice, bob, carol];
        for (uint256 i = 0; i < 3; i++) sum += _bal(ps[i]);
        assertEq(usdc.balanceOf(address(game)), sum, "books");
    }

    // ------------------------------------------------------------ board

    function test_layout() public view {
        assertEq(uint8(game.kindOf(0)), uint8(StocksOver.Kind.Start));
        assertEq(uint8(game.kindOf(8)), uint8(StocksOver.Kind.Wheel));
        assertEq(uint8(game.kindOf(16)), uint8(StocksOver.Kind.Safe));
        assertEq(uint8(game.kindOf(24)), uint8(StocksOver.Kind.Fly));
        for (uint8 r = 4; r < 32; r += 8) assertEq(uint8(game.kindOf(r)), uint8(StocksOver.Kind.Rumor));
        assertEq(game.getTile(1).basePrice, 2e6); // AMC group
        assertEq(game.getTile(31).basePrice, 15e6); // LLY group
        assertEq(game.getTile(1).stock, address(stocks[0]));
        assertEq(game.getTile(31).stock, address(stocks[23]));
    }

    function test_nextMondayIsMonday() public view {
        uint256 m = game.nextMonday(vm.getBlockTimestamp());
        assertGt(m, vm.getBlockTimestamp());
        assertLe(m - vm.getBlockTimestamp(), 7 days);
        assertEq(((m / 1 days) + 4) % 7, 1); // day-of-week where 0 = Sunday
    }

    // ------------------------------------------------------------ buy / rent / takeover

    function test_buyTileBuysStock() public {
        _buyAt(alice, 13); // SONY group, $5
        StocksOver.Tile memory t = game.getTile(13);
        assertEq(t.owner, alice);
        assertEq(t.stockAmount, 5e6 * 1e8 / 100e6); // 0.05 share at $100
        assertEq(stocks[9].balanceOf(address(game)), t.stockAmount);
        assertEq(_bal(alice), 45e6);
        assertEq(game.getPlayer(alice).tilesOwned, 1);
        _checkBooks();
    }

    function test_tollBuysStockThenTakeover() public {
        _buyAt(alice, 18); // NVDA, $8, stock at $100/share (8 decimals)
        game.hPlace(bob, 18);
        game.hLand(bob);
        // toll = 25% of $8 = $2 -> 0.02 share; bob gets 80%, alice 20%, straight to wallets
        assertEq(_bal(bob), 48e6, "toll 25%");
        assertEq(_bal(alice), 42e6, "owner gets stock, not cash");
        assertEq(stocks[13].balanceOf(bob), 1.6e6);
        assertEq(stocks[13].balanceOf(alice), 0.4e6);
        assertEq(game.getPlayer(bob).stockValue, 1.6e6);
        assertEq(game.getPlayer(alice).stockValue, 8e6 + 0.4e6);
        assertEq(uint8(game.getPlayer(bob).pending), uint8(StocksOver.Pending.Takeover));
        _checkBooks();

        uint256 bankBefore = game.bank();
        vm.prank(bob);
        game.takeover();
        StocksOver.Tile memory t = game.getTile(18);
        assertEq(t.owner, bob);
        assertEq(t.price, 8e6, "price stays: it always matches the stock inside");
        assertEq(t.stockAmount, 8e6, "bob's money bought fresh stock");
        assertEq(_bal(bob), 48e6 - 9.6e6, "takeover costs 120%");
        assertEq(_bal(alice), 42e6 + 0.8e6, "alice gets 10% in cash");
        assertEq(stocks[13].balanceOf(alice), 8e6 + 0.4e6, "and walks away with her stock");
        assertEq(game.bank() - bankBefore, 0.8e6, "bank keeps 10%");
        assertEq(game.getPlayer(bob).stockValue, 1.6e6 + 8e6);
        _checkBooks();

        game.hPlace(carol, 18);
        game.hLand(carol);
        vm.prank(carol);
        game.takeover();
        assertEq(stocks[13].balanceOf(bob), 1.6e6 + 0.4e6 + 8e6, "toll share + owner cut + tile stock");
        _checkBooks();
    }

    function test_ownTileNothingHappens() public {
        _buyAt(alice, 1);
        uint256 b = _bal(alice);
        game.hPlace(alice, 1);
        game.hLand(alice);
        assertEq(_bal(alice), b);
        assertEq(uint8(game.getPlayer(alice).pending), 0);
    }

    // ------------------------------------------------------------ cannot pay

    function test_cannotPayRentHandsTileToOwner() public {
        _buyAt(alice, 31); // LLY $15, rent $1.50
        _buyAt(bob, 1); // AMC $2
        uint256 w1 = _bal(bob) - 1e6;
        vm.prank(bob);
        game.withdraw(w1); // bob keeps $1
        game.hPlace(bob, 31);
        game.hLand(bob);
        assertEq(uint8(game.getPlayer(bob).pending), uint8(StocksOver.Pending.RentDebt));
        vm.prank(bob);
        vm.expectRevert("settle debt first");
        game.roll();
        vm.prank(bob);
        game.settleRentWithTile(1);
        assertEq(game.getTile(1).owner, alice, "whole tile goes to the owner");
        assertEq(_bal(bob), 1e6, "no cash taken");
        assertEq(game.getPlayer(alice).tilesOwned, 2);
        assertEq(uint8(game.getPlayer(bob).pending), 0);
        _checkBooks();
    }

    function test_cannotPayRentNoTilesBusts() public {
        _buyAt(alice, 31);
        uint256 w2 = _bal(bob) - 1e6;
        vm.prank(bob);
        game.withdraw(w2);
        uint256 a = _bal(alice);
        game.hPlace(bob, 31);
        game.hLand(bob);
        assertEq(_bal(bob), 0);
        assertEq(_bal(alice), a + 1e6, "everything goes to the owner");
        assertTrue(game.getPlayer(bob).out);
        vm.prank(bob);
        vm.expectRevert("out: deposit again");
        game.roll();
        vm.prank(bob);
        game.deposit(1e6); // bob still holds the withdrawn USDC
        assertFalse(game.getPlayer(bob).out);
        _checkBooks();
    }

    function test_fineSellsTileToBank() public {
        _buyAt(bob, 13); // $5 of stock
        uint256 w3 = _bal(bob) - 0.2e6;
        vm.prank(bob);
        game.withdraw(w3); // $0.20 left
        game.hCard(bob, 1); // SEC Fine $0.50
        assertEq(uint8(game.getPlayer(bob).pending), uint8(StocksOver.Pending.BankDebt));
        uint256 bank0 = game.bank();
        vm.prank(bob);
        game.settleBankDebtWithTile(13);
        StocksOver.Tile memory t = game.getTile(13);
        assertEq(t.owner, address(0), "tile is free again");
        assertEq(t.price, t.basePrice);
        assertEq(t.stockAmount, 0);
        assertEq(_bal(bob), 0.2e6 + 5e6 - 0.5e6, "sale proceeds cover the fine");
        assertEq(game.bank() - bank0, 0.5e6);
        _checkBooks();
    }

    function test_fineNoTilesBustsToBank() public {
        uint256 w4 = _bal(carol) - 0.3e6;
        vm.prank(carol);
        game.withdraw(w4);
        uint256 bank0 = game.bank();
        game.hWheel(carol, 6); // -$1
        assertTrue(game.getPlayer(carol).out);
        assertEq(game.bank() - bank0, 0.3e6);
        _checkBooks();
    }

    // ------------------------------------------------------------ cards and wheel

    function test_cardsMoveMoneyWithBank() public {
        _buyAt(alice, 1);
        _buyAt(alice, 2);
        uint256 b = _bal(alice);
        game.hCard(alice, 0);
        assertEq(_bal(alice), b + 0.5e6, "hot tip");
        game.hCard(alice, 1);
        assertEq(_bal(alice), b, "sec fine");
        game.hCard(alice, 2);
        assertEq(_bal(alice), b + 0.2e6, "dividend 0.10 x 2 tiles");
        game.hCard(alice, 3);
        assertEq(_bal(alice), b, "upkeep 0.10 x 2 tiles");
        _checkBooks();
    }

    function test_wheelSlots() public {
        uint256 b = _bal(alice);
        game.hWheel(alice, 0);
        assertEq(_bal(alice), b + 1e6);
        game.hWheel(alice, 3);
        assertEq(_bal(alice), b + 1e6);
        game.hWheel(alice, 5);
        assertEq(_bal(alice), b + 0.5e6);
        _checkBooks();
    }

    function test_bankNeverGoesNegative() public {
        game.withdrawBank(game.bank() - 0.1e6, address(this));
        uint256 b = _bal(alice);
        game.hWheel(alice, 0); // wants +$1, bank has $0.10
        assertEq(_bal(alice), b + 0.1e6);
        assertEq(game.bank(), 0);
        _checkBooks();
    }

    // ------------------------------------------------------------ fly anywhere

    function test_flyOnlyToCompanies() public {
        game.hPlace(alice, 24);
        game.hLand(alice);
        assertEq(uint8(game.getPlayer(alice).pending), uint8(StocksOver.Pending.Fly));
        vm.startPrank(alice);
        vm.expectRevert("company tiles only");
        game.fly(16);
        vm.expectRevert("company tiles only");
        game.fly(4);
        vm.expectRevert("company tiles only");
        game.fly(0);
        uint256 b = _bal(alice);
        game.fly(31);
        vm.stopPrank();
        assertEq(_bal(alice), b - 0.25e6);
        assertEq(game.getPlayer(alice).pos, 31);
        assertEq(uint8(game.getPlayer(alice).pending), uint8(StocksOver.Pending.Buy), "landing works normally");
        _checkBooks();
    }

    function test_flyStayCostsNothing() public {
        game.hPlace(alice, 24);
        game.hLand(alice);
        uint256 b = _bal(alice);
        vm.prank(alice);
        game.pass();
        assertEq(_bal(alice), b);
    }

    function test_flyToOwnedTilePaysRent() public {
        _buyAt(bob, 29); // MSFT $15
        game.hPlace(alice, 24);
        game.hLand(alice);
        uint256 b = _bal(alice);
        vm.prank(alice);
        game.fly(29);
        assertEq(_bal(alice), b - 0.25e6 - 3.75e6, "fly fee + 25% toll");
        _checkBooks();
    }

    // ------------------------------------------------------------ rolling

    function test_rollMovesAndCooldown() public {
        game.setRollCooldown(30);
        _rollReveal(alice, keccak256("a"));
        uint8 pos = game.getPlayer(alice).pos;
        assertGe(pos, 2);
        assertLe(pos, 12);
        vm.prank(alice);
        vm.expectRevert("cooldown");
        game.roll();
        vm.warp(vm.getBlockTimestamp() + 30);
        _rollReveal(alice, keccak256("b"));
    }

    function test_rollIsCommitThenReveal() public {
        vm.prank(alice);
        game.roll();
        assertEq(game.getPlayer(alice).pos, 0, "nothing moves on commit");
        vm.expectRevert("wait a block");
        game.reveal(alice);
        vm.prank(alice);
        vm.expectRevert("reveal first");
        game.roll();
        vm.prank(alice);
        vm.expectRevert("roll in progress");
        game.withdraw(1); // can't run away from a bad roll
        uint256 b = vm.getBlockNumber();
        vm.setBlockhash(b, keccak256("x"));
        vm.roll(b + 1);
        vm.prank(carol); // anyone can reveal
        game.reveal(alice);
        assertGt(game.getPlayer(alice).pos, 0);
        assertEq(game.getPlayer(alice).rollBlock, 0);
    }

    function test_unrevealedRollIsForfeited() public {
        vm.prank(alice);
        game.roll();
        vm.roll(vm.getBlockNumber() + 300);
        game.reveal(alice);
        assertEq(game.getPlayer(alice).pos, 0, "no move");
        assertEq(game.rollsLeft(alice), 29, "roll used up");
    }

    function test_dailyRollEnergy() public {
        uint256 i;
        while (game.rollsLeft(alice) > 0 || game.getPlayer(alice).bonusRoll) {
            if (game.getPlayer(alice).pending == StocksOver.Pending.RentDebt) {
                vm.prank(alice);
                game.payDebt();
            }
            _rollReveal(alice, keccak256(abi.encode(i++)));
        }
        assertGe(i, 30);
        if (game.getPlayer(alice).pending == StocksOver.Pending.RentDebt) {
            vm.prank(alice);
            game.payDebt();
        }
        vm.prank(alice);
        vm.expectRevert("no rolls left today");
        game.roll();
        vm.warp(vm.getBlockTimestamp() + 1 days);
        assertEq(game.rollsLeft(alice), 30, "refills each UTC day");
    }

    function test_salaryForPassingStart() public {
        game.hPlace(alice, 31); // any roll of 2..12 passes START
        vm.prank(alice);
        game.roll();
        vm.setBlockhash(vm.getBlockNumber(), keccak256("s"));
        vm.roll(vm.getBlockNumber() + 1);
        vm.expectEmit(true, false, false, true);
        emit StocksOver.Salary(alice, 0.5e6);
        game.reveal(alice);
        _checkBooks();
    }

    function test_manyRandomRollsKeepBooks() public {
        address[3] memory ps = [alice, bob, carol];
        for (uint256 i = 0; i < 300; i++) {
            address who = ps[i % 3];
            vm.prevrandao(bytes32(uint256(keccak256(abi.encode(i)))));
            StocksOver.Player memory p = game.getPlayer(who);
            if (p.out) usdc.mint(who, 20e6);
            vm.startPrank(who);
            if (p.out) {
                game.deposit(20e6);
            } else if (p.pending == StocksOver.Pending.RentDebt) {
                game.settleRentWithTile(_anyTileOf(who));
            } else if (p.pending == StocksOver.Pending.BankDebt) {
                game.settleBankDebtWithTile(_anyTileOf(who));
            } else if (p.pending == StocksOver.Pending.Buy && game.getTile(p.pendingTile).owner == address(0) && p.balance >= game.getTile(p.pendingTile).price) {
                game.buy();
            } else if (p.pending == StocksOver.Pending.Takeover && i % 2 == 0 && game.getTile(p.pendingTile).owner != who && game.getTile(p.pendingTile).owner != address(0) && p.balance >= game.getTile(p.pendingTile).price * 12 / 10) {
                game.takeover();
            } else if (p.pending == StocksOver.Pending.Fly && p.balance >= 0.25e6) {
                game.fly(uint8(1 + (i % 3)));
            } else if (game.rollsLeft(who) > 0 || p.bonusRoll) {
                game.roll();
                vm.stopPrank();
                vm.setBlockhash(vm.getBlockNumber(), keccak256(abi.encode("h", i)));
                vm.roll(vm.getBlockNumber() + 1);
                vm.startPrank(who);
                game.reveal(who);
            }
            vm.stopPrank();
            _checkBooks();
        }
    }

    function _anyTileOf(address who) internal view returns (uint8) {
        for (uint8 i = 0; i < 32; i++) if (game.getTile(i).owner == who) return i;
        revert("no tile");
    }

    // ------------------------------------------------------------ weekly reset

    function test_mondayResetReturnsStock() public {
        _buyAt(alice, 18);
        game.hPlace(bob, 18);
        game.hLand(bob);
        vm.prank(bob);
        game.takeover();
        uint256 amt = game.getTile(18).stockAmount;
        vm.expectRevert("not yet");
        game.resetSeason();
        vm.warp(game.seasonEnd());
        game.resetSeason();
        StocksOver.Tile memory t = game.getTile(18);
        assertEq(t.owner, address(0));
        assertEq(t.price, 8e6, "back to starting price");
        assertEq(stocks[13].balanceOf(bob), amt + 1.6e6, "owner keeps the tile stock (plus the toll stock bought earlier)");
        assertEq(game.getPlayer(bob).tilesOwned, 0);
        assertEq(game.season(), 2);
        _checkBooks();
    }

    function test_staleTakeoverOfferRejected() public {
        _buyAt(alice, 18);
        game.hPlace(bob, 18);
        game.hLand(bob); // bob pays alice rent, gets a takeover offer
        game.hPlace(carol, 18);
        game.hLand(carol);
        vm.prank(carol);
        game.takeover(); // carol takes it first
        vm.prank(bob);
        vm.expectRevert("owner changed");
        game.takeover();
    }

    function test_payDebtInCashAfterDeposit() public {
        _buyAt(alice, 31);
        _buyAt(bob, 1);
        uint256 w = _bal(bob) - 1e6;
        vm.prank(bob);
        game.withdraw(w);
        game.hPlace(bob, 31);
        game.hLand(bob);
        uint256 a = _bal(alice);
        vm.startPrank(bob);
        game.deposit(5e6);
        game.payDebt();
        vm.stopPrank();
        assertEq(_bal(alice), a, "owner is paid in stock");
        assertEq(stocks[23].balanceOf(alice), 0.75e6, "20% of $3.75 of LLY");
        assertEq(_bal(bob), 1e6 + 5e6 - 3.75e6);
        assertEq(game.getTile(1).owner, bob, "kept the tile");
        assertEq(uint8(game.getPlayer(bob).pending), uint8(StocksOver.Pending.Takeover), "paid up: may take over now");
        _checkBooks();
    }

    // ------------------------------------------------------------ quick play

    function test_sessionKeyPlaysForPlayer() public {
        address key = address(0x5E55);
        vm.deal(alice, 1 ether);
        vm.prank(alice);
        game.startSession{value: 0.001 ether}(key, uint64(vm.getBlockTimestamp() + 1 days), "alice");
        assertEq(key.balance, 0.001 ether, "gas forwarded");
        assertEq(game.nameOf(alice), "alice");
        game.setRollCooldown(0);
        vm.prank(key);
        game.roll();
        assertGt(game.getPlayer(alice).lastRoll, 0, "rolled for alice");
        assertFalse(game.getPlayer(key).joined, "key is not a player");
        // landing on a free tile, the key can buy for alice
        game.hPlace(alice, 13);
        game.hLand(alice);
        vm.prank(key);
        game.buy();
        assertEq(game.getTile(13).owner, alice);
        // the key can never withdraw alice's money
        vm.prank(key);
        vm.expectRevert("balance");
        game.withdraw(1);
        _checkBooks();
    }

    function test_sessionExpiresAndCanEnd() public {
        address key = address(0x5E55);
        vm.prank(alice);
        game.startSession(key, uint64(vm.getBlockTimestamp() + 1 hours), "");
        vm.warp(vm.getBlockTimestamp() + 2 hours);
        vm.prank(key);
        vm.expectRevert("session expired");
        game.roll();
        vm.prank(alice);
        game.startSession(key, uint64(vm.getBlockTimestamp() + 1 hours), "");
        vm.prank(alice);
        game.endSession();
        vm.prank(key);
        vm.expectRevert("deposit first");
        game.roll();
    }

    function test_sessionRules() public {
        vm.prank(alice);
        vm.expectRevert("key is a player");
        game.startSession(bob, uint64(vm.getBlockTimestamp() + 1 hours), "");
        vm.prank(alice);
        vm.expectRevert("expiry");
        game.startSession(address(0x5E55), uint64(vm.getBlockTimestamp() + 8 days), "");
        vm.prank(alice);
        game.startSession(address(0x5E55), uint64(vm.getBlockTimestamp() + 1 hours), "");
        vm.prank(bob);
        vm.expectRevert("key taken");
        game.startSession(address(0x5E55), uint64(vm.getBlockTimestamp() + 1 hours), "");
    }

    function test_faucetDepositsStraightToTable() public {
        TestUSDCFaucet f = new TestUSDCFaucet(usdc);
        usdc.setMinter(address(f), true);
        address dave = address(0xDA5E);
        vm.prank(dave);
        f.claimAndDeposit(IDepositFor(address(game)));
        assertEq(game.getPlayer(dave).balance, 100e6);
        vm.prank(dave);
        vm.expectRevert(bytes("wait"));
        f.claimAndDeposit(IDepositFor(address(game)));
    }

    function test_withdrawBlockedWhileInDebt() public {
        _buyAt(alice, 31);
        _buyAt(bob, 1);
        uint256 w5 = _bal(bob) - 1e6;
        vm.prank(bob);
        game.withdraw(w5);
        game.hPlace(bob, 31);
        game.hLand(bob);
        vm.prank(bob);
        vm.expectRevert("settle debt first");
        game.withdraw(1);
    }

    /// Every dollar a player puts in either stays as balance or comes back as stock (or went to the bank via
    /// fees/fines). Player value received + balances + bank == deposits, at purchase prices.
    function test_allMoneyBecomesStock() public {
        address[3] memory ps = [alice, bob, carol];
        for (uint256 i = 0; i < 200; i++) {
            address who = ps[i % 3];
            StocksOver.Player memory p = game.getPlayer(who);
            vm.startPrank(who);
            if (p.out || p.pending == StocksOver.Pending.RentDebt || p.pending == StocksOver.Pending.BankDebt) { vm.stopPrank(); continue; }
            if (p.pending == StocksOver.Pending.Buy && game.getTile(p.pendingTile).owner == address(0) && p.balance >= game.getTile(p.pendingTile).price) game.buy();
            else if (p.pending == StocksOver.Pending.Buy) game.pass();
            else if (p.pending == StocksOver.Pending.Takeover && i % 3 == 0 && p.balance >= game.getTile(p.pendingTile).price * 12 / 10 && game.getTile(p.pendingTile).owner == p.creditor) game.takeover();
            else if (p.pending == StocksOver.Pending.Fly) game.pass();
            else if (game.rollsLeft(who) > 0 || p.bonusRoll) {
                game.roll();
                vm.stopPrank();
                vm.setBlockhash(vm.getBlockNumber(), keccak256(abi.encode("e", i)));
                vm.roll(vm.getBlockNumber() + 1);
                vm.startPrank(who);
                game.reveal(who);
            }
            vm.stopPrank();
        }
        int256 net;
        assertGe(game.bank(), 0);
        uint256 value;
        for (uint256 i = 0; i < 3; i++) {
            StocksOver.Player memory p = game.getPlayer(ps[i]);
            net += p.netIn - int256(p.balance); // dollars that left the table
            value += p.stockValue;
        }
        // players as a group: every dollar that left their tables became stock or went to the bank
        assertGt(value, 0);
        assertApproxEqAbs(uint256(net), value + game.bank() - 100e6, 100, "dollars out == stock in + bank");
    }

    function test_sectorSetDoublesOwnerCut() public {
        // squares 1,2,3 are the first sector; 5,6,7 the second
        uint8[3] memory q = game.sectorSquares(6);
        assertEq(q[0], 5); assertEq(q[1], 6); assertEq(q[2], 7);
        q = game.sectorSquares(31);
        assertEq(q[0], 29); assertEq(q[1], 30); assertEq(q[2], 31);
        _buyAt(alice, 1);
        _buyAt(alice, 2);
        assertFalse(game.ownsSet(alice, 1));
        _buyAt(alice, 3);
        assertTrue(game.ownsSet(alice, 1));
        game.hPlace(bob, 1); // AMC $2 -> toll $0.50 -> 0.005 share = 0.5e6 units
        game.hLand(bob);
        assertEq(stocks[0].balanceOf(alice), 0.2e6, "40% cut with the full sector");
        assertEq(stocks[0].balanceOf(bob), 0.3e6);
        _checkBooks();
    }
}
